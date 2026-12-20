import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type { ImportedWatchHistoryEntry, ImportedWatchHistorySummary } from '../types';

const MAX_ZIP_NESTING = 2;
const MAX_EXTRACTED_BYTES = 256 * 1024 * 1024; // 256 MiB browser safety cap

function extractTakeoutVideoId(rawUrl?: string, depth = 0): string {
  if (!rawUrl || depth > 2) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    // Unwrap Google redirect URLs
    if (host.includes('google.') && u.pathname.startsWith('/url')) {
      const target = u.searchParams.get('q') || u.searchParams.get('url');
      if (target) return extractTakeoutVideoId(target, depth + 1);
    }
    if (!host.includes('youtube.com') && !host.includes('youtu.be')) return '';
    // Unwrap YouTube attribution links
    if (u.pathname.startsWith('/attribution_link')) {
      const inner = u.searchParams.get('u');
      if (inner) return extractTakeoutVideoId(`https://www.youtube.com${inner}`, depth + 1);
    }
    const vParam = u.searchParams.get('v')?.trim();
    if (vParam && vParam.length >= 6 && vParam.length <= 20) return vParam;
    const parts = u.pathname.split('/').filter(Boolean);
    if (host.includes('youtu.be') && parts[0]?.length >= 6 && parts[0]?.length <= 20) return parts[0];
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v') &&
      parts[1]?.length >= 6 &&
      parts[1]?.length <= 20
    ) {
      return parts[1];
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function extractTakeoutChannelId(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'channel' && parts[1]?.startsWith('UC')) {
      return `yt_${parts[1]}`;
    }
  } catch {
    // ignore
  }
  return '';
}

function cleanTitle(raw?: string): string {
  return (raw || '')
    .trim()
    .replace(/^(?:Watched|Viewed)\s+/i, '')
    .replace(/^Watched a video that has been removed/i, '')
    .trim();
}

function decodeHtmlEntitiesQuick(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeEntryPath(name: string): string {
  return name.replace(/\\/g, '/').trim().replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function isIgnoredZipMetadata(normLower: string): boolean {
  if (normLower.startsWith('__macosx/') || normLower.includes('/__macosx/')) return true;
  const parts = normLower.split('/');
  const base = parts[parts.length - 1] || '';
  return base.startsWith('._') || base === '.ds_store';
}

function scoreTakeoutEntryName(rawName: string): number {
  const norm = normalizeEntryPath(rawName);
  const l = norm.toLowerCase();
  if (isIgnoredZipMetadata(l)) return 0;
  const parts = l.split('/');
  const base = parts[parts.length - 1] || '';
  const dotIdx = base.lastIndexOf('.');
  const ext = dotIdx >= 0 ? base.slice(dotIdx) : '';
  if (ext !== '.json' && ext !== '.html' && ext !== '.htm') return 0;

  if (
    base.includes('search-history') ||
    base.includes('search_history') ||
    base.includes('subscription') ||
    base.includes('playlist') ||
    base.includes('comment') ||
    base.includes('live chat')
  ) {
    return 0;
  }

  if (base === 'tubeplus-watch-history.json') return 100;
  if (['watch-history.json', 'watch_history.json', 'watch history.json', 'watchhistory.json'].includes(base)) return 96;
  if (
    [
      'watch-history.html',
      'watch-history.htm',
      'watch_history.html',
      'watch history.html',
      'watchhistory.html',
    ].includes(base)
  ) {
    return 92;
  }
  if (
    base.includes('watch-history') ||
    base.includes('watch_history') ||
    base.includes('watch history') ||
    base.includes('watchhistory')
  ) {
    return ext === '.json' ? 86 : 82;
  }
  if (l.includes('my activity/youtube') || l.includes('myactivity/youtube')) {
    if (base.includes('myactivity') || base.includes('my activity')) {
      return ext === '.json' ? 88 : 84;
    }
  }
  if (l.includes('youtube') && l.includes('history')) {
    return ext === '.json' ? 74 : 70;
  }
  return 0;
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const low = view.getUint32(offset, true);
  const high = view.getUint32(offset + 4, true);
  return high * 0x1_0000_0000 + low;
}

function hasZipMagicBytes(buf: Uint8Array): boolean {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return false;
  return (
    (buf[2] === 0x03 && buf[3] === 0x04) ||
    (buf[2] === 0x05 && buf[3] === 0x06) ||
    (buf[2] === 0x07 && buf[3] === 0x08)
  );
}

interface ZipCandidateEntry {
  name: string;
  score: number;
  method: number;
  flags: number;
  compSize: number;
  uncompSize: number;
  localHdrOff: number;
}

function parseZipExtra64(
  buf: Uint8Array,
  view: DataView,
  extraStart: number,
  extraLen: number,
  entry: ZipCandidateEntry,
): void {
  let pos = extraStart;
  const end = Math.min(buf.length, extraStart + extraLen);
  while (pos + 4 <= end) {
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    pos += 4;
    if (pos + dataSize > end) break;
    if (headerId === 0x0001) {
      let zPos = pos;
      if (entry.uncompSize === 0xffffffff && zPos + 8 <= pos + dataSize) {
        entry.uncompSize = readUint64AsNumber(view, zPos);
        zPos += 8;
      }
      if (entry.compSize === 0xffffffff && zPos + 8 <= pos + dataSize) {
        entry.compSize = readUint64AsNumber(view, zPos);
        zPos += 8;
      }
      if (entry.localHdrOff === 0xffffffff && zPos + 8 <= pos + dataSize) {
        entry.localHdrOff = readUint64AsNumber(view, zPos);
      }
      break;
    }
    pos += dataSize;
  }
}

async function inflateZipEntryBytes(buf: Uint8Array, view: DataView, entry: ZipCandidateEntry): Promise<Uint8Array> {
  if ((entry.flags & 0x1) !== 0) {
    throw new Error('ZIP archive entry is password-protected or encrypted.');
  }
  const lOff = entry.localHdrOff;
  if (lOff < 0 || lOff + 30 > buf.length || view.getUint32(lOff, true) !== 0x04034b50) {
    throw new Error('Invalid or corrupted local ZIP file header.');
  }
  const lNameLen = view.getUint16(lOff + 26, true);
  const lExtraLen = view.getUint16(lOff + 28, true);
  const dataStart = lOff + 30 + lNameLen + lExtraLen;
  if (dataStart > buf.length || dataStart + entry.compSize > buf.length) {
    throw new Error('ZIP archive appears truncated or corrupted.');
  }
  const compressed = buf.subarray(dataStart, dataStart + entry.compSize);

  if (entry.method === 0) {
    if (compressed.length > MAX_EXTRACTED_BYTES) {
      throw new Error('Extracted watch-history file exceeds 256 MB browser safety limit.');
    }
    return compressed;
  }
  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser DecompressionStream is unavailable; please sign in for server extraction or upload the extracted JSON/HTML file.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([compressed]).stream().pipeThrough(ds);
    const outBuf = new Uint8Array(await new Response(stream).arrayBuffer());
    if (outBuf.length > MAX_EXTRACTED_BYTES) {
      throw new Error('Extracted watch-history file exceeds 256 MB browser safety limit.');
    }
    return outBuf;
  }
  throw new Error(`Unsupported ZIP compression method (${entry.method}). Please upload watch-history.json or watch-history.html.`);
}

async function extractTakeoutFromZipBytes(
  buf: Uint8Array,
  depth = 0,
): Promise<{ text: string; name: string }> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minOff = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid or corrupted ZIP archive: central directory missing.');
  }

  let totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  // Handle ZIP64 End of Central Directory Locator (0x07064b50) & Record (0x06064b50)
  if ((totalEntries === 0xffff || cdOffset === 0xffffffff) && eocdOffset >= 20) {
    const locOff = eocdOffset - 20;
    if (view.getUint32(locOff, true) === 0x07064b50) {
      const z64EocdOff = readUint64AsNumber(view, locOff + 8);
      if (z64EocdOff >= 0 && z64EocdOff + 56 <= buf.length && view.getUint32(z64EocdOff, true) === 0x06064b50) {
        totalEntries = readUint64AsNumber(view, z64EocdOff + 32);
        cdOffset = readUint64AsNumber(view, z64EocdOff + 48);
      }
    }
  }

  if (cdOffset < 0 || cdOffset >= buf.length) {
    throw new Error('Invalid ZIP archive: central directory offset out of range.');
  }

  const td = new TextDecoder('utf-8');
  const candidates: ZipCandidateEntry[] = [];
  const nestedZips: ZipCandidateEntry[] = [];

  let off = cdOffset;
  for (let i = 0; i < totalEntries && off + 46 <= buf.length; i++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const flags = view.getUint16(off + 8, true);
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const uncompSize = view.getUint32(off + 24, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localHdrOff = view.getUint32(off + 42, true);
    const name = td.decode(buf.subarray(off + 46, off + 46 + nameLen));
    const normLower = normalizeEntryPath(name).toLowerCase();

    const entry: ZipCandidateEntry = {
      name,
      score: scoreTakeoutEntryName(name),
      method,
      flags,
      compSize,
      uncompSize,
      localHdrOff,
    };
    if (extraLen > 0) {
      parseZipExtra64(buf, view, off + 46 + nameLen, extraLen, entry);
    }

    if (!normLower.endsWith('/') && !isIgnoredZipMetadata(normLower)) {
      if (entry.score > 0) {
        candidates.push(entry);
      } else if (depth < MAX_ZIP_NESTING && normLower.endsWith('.zip')) {
        nestedZips.push(entry);
      }
    }
    off += 46 + nameLen + extraLen + commentLen;
  }

  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.uncompSize - a.uncompSize));

  let lastErr: Error | null = null;
  for (const cand of candidates) {
    try {
      const bytes = await inflateZipEntryBytes(buf, view, cand);
      return { text: td.decode(bytes), name: cand.name };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error('Failed extracting entry from ZIP archive.');
    }
  }

  if (depth < MAX_ZIP_NESTING) {
    for (const nz of nestedZips) {
      try {
        const innerBytes = await inflateZipEntryBytes(buf, view, nz);
        return await extractTakeoutFromZipBytes(innerBytes, depth + 1);
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Failed reading nested ZIP archive.');
      }
    }
  }

  if (lastErr) throw lastErr;
  throw new Error(
    'ZIP archive does not contain a YouTube watch history file (expected watch-history.json, watch-history.html, tubeplus-watch-history.json, or My Activity/YouTube/MyActivity.json).',
  );
}

function parseAnyTimestamp(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1_000_000_000_000 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/\u202f/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/^\d{10,13}$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isFinite(n) && n > 0) {
      const ms = n > 1_000_000_000_000 ? n : n * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
  }
  // Normalize IST, lowercase am/pm, and single-digit GMT/UTC offsets
  const normalized = cleaned
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase())
    .replace(/\bIST$/i, 'GMT+05:30')
    .replace(/\b(GMT|UTC)([+-])(\d):(\d{2})\b/i, '$1$20$3:$4')
    .replace(/\b(GMT|UTC)([+-])(\d{1,2})$/i, (_, tz: string, sign: string, hr: string) => `${tz}${sign}${hr.padStart(2, '0')}:00`);
  const ms = Date.parse(normalized);
  if (Number.isFinite(ms)) {
    return new Date(ms).toISOString();
  }
  return null;
}

interface RawTakeoutRow {
  header?: string;
  title?: string;
  titleUrl?: string;
  time?: string | number;
  timestamp?: string | number;
  subtitles?: Array<{ name?: string; url?: string } | string> | { name?: string; url?: string } | string;
  videoId?: string;
  channel?: string;
  channelName?: string;
  channelUrl?: string;
  channelId?: string;
  watchedAt?: string | number;
  watched_at?: string | number;
  url?: string;
  videoUrl?: string;
}

function extractSubtitleFirst(sub: RawTakeoutRow['subtitles']): { name: string; url: string } {
  if (!sub) return { name: '', url: '' };
  if (typeof sub === 'string') return { name: sub.trim(), url: '' };
  if (Array.isArray(sub)) {
    if (sub.length === 0) return { name: '', url: '' };
    const first = sub[0];
    if (typeof first === 'string') return { name: first.trim(), url: '' };
    if (first && typeof first === 'object') {
      return { name: (first.name || '').trim(), url: (first.url || '').trim() };
    }
    return { name: '', url: '' };
  }
  return { name: (sub.name || '').trim(), url: (sub.url || '').trim() };
}

function extractWrapperRows(parsed: unknown): RawTakeoutRow[] | null {
  if (Array.isArray(parsed)) return parsed as RawTakeoutRow[];
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const allowedKeys = ['items', 'history', 'entries', 'videos', 'records', 'watchhistory', 'watch_history'];
    for (const key of Object.keys(obj)) {
      if (allowedKeys.includes(key.toLowerCase()) && Array.isArray(obj[key])) {
        return obj[key] as RawTakeoutRow[];
      }
    }
  }
  return null;
}

export async function parseGoogleTakeoutFile(file: File): Promise<ImportedWatchHistorySummary> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
    throw new Error('YouTube watch-history import is temporarily disabled.');
  }
  if (!file || file.size === 0) {
    throw new Error('Selected Takeout file is empty.');
  }

  let text: string;
  let effectiveName = file.name;
  const lowerFileName = file.name.toLowerCase();
  const isZipExtOrMime =
    lowerFileName.endsWith('.zip') ||
    file.type === 'application/zip' ||
    file.type === 'application/x-zip-compressed';
  let isZipMagic = false;
  if (!isZipExtOrMime) {
    const headBytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    isZipMagic = hasZipMagicBytes(headBytes);
  }

  if (isZipExtOrMime || isZipMagic) {
    const rawBuf = new Uint8Array(await file.arrayBuffer());
    const extracted = await extractTakeoutFromZipBytes(rawBuf);
    text = extracted.text;
    effectiveName = extracted.name;
  } else {
    text = await file.text();
  }

  const trimmed = stripUtf8Bom(text).trim();
  if (!trimmed) {
    throw new Error('Takeout file is empty.');
  }
  const nowIso = new Date().toISOString();
  const rawEntries: ImportedWatchHistoryEntry[] = [];
  let skippedCount = 0;

  const looksLikeJson = trimmed.startsWith('[') || trimmed.startsWith('{');
  const looksLikeHtml = trimmed.startsWith('<');
  if (looksLikeJson || (!looksLikeHtml && effectiveName.toLowerCase().endsWith('.json'))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON in Google Takeout watch history file.');
    }
    const rows = extractWrapperRows(parsed);
    if (!rows) {
      throw new Error('Expected a JSON array or an object containing an items/history array.');
    }

    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        skippedCount++;
        continue;
      }
      if (row.header && !row.header.toLowerCase().includes('youtube')) {
        skippedCount++;
        continue;
      }
      const vUrl = (row.titleUrl || row.videoUrl || row.url || '').trim();
      const rawId = (row.videoId || '').trim().replace(/^yt_/, '') || extractTakeoutVideoId(vUrl);
      const title = cleanTitle(row.title);
      if (!rawId || rawId.length < 6 || !title) {
        skippedCount++;
        continue;
      }
      const sub = extractSubtitleFirst(row.subtitles);
      const chName = (row.channelName || row.channel || sub.name || '').trim();
      const chUrl = (row.channelUrl || sub.url || '').trim();
      const chId = (row.channelId || extractTakeoutChannelId(chUrl)).trim();
      const watchedAt =
        parseAnyTimestamp(row.time) ||
        parseAnyTimestamp(row.watchedAt) ||
        parseAnyTimestamp(row.watched_at) ||
        parseAnyTimestamp(row.timestamp) ||
        nowIso;
      rawEntries.push({
        id: `takeout_${rawId}`,
        videoId: `yt_${rawId}`,
        sourceId: rawId,
        title,
        videoUrl: vUrl || `https://www.youtube.com/watch?v=${rawId}`,
        channelName: chName,
        channelUrl: chUrl,
        channelId: chId,
        watchedAt,
        importedAt: nowIso,
        source: 'google_takeout',
      });
    }
  } else {
    // Chunked regex scan over content-cell blocks (handles single/double quotes and case variations)
    const divRe = /<div\b[^>]*\bclass\s*=\s*(?:"[^"]*\bcontent-cell\b[^"]*"|'[^']*\bcontent-cell\b[^']*')[^>]*>/gi;
    const linkRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>(.*?)<\/a>/gis;
    let m: RegExpExecArray | null;
    while ((m = divRe.exec(trimmed)) !== null) {
      const bodyStart = m.index + m[0].length;
      const closeIdx = trimmed.toLowerCase().indexOf('</div>', bodyStart);
      const cellHtml = closeIdx >= 0 ? trimmed.slice(bodyStart, closeIdx) : trimmed.slice(bodyStart);
      if (closeIdx >= 0) {
        divRe.lastIndex = closeIdx + 6;
      }

      const aMatches = Array.from(cellHtml.matchAll(linkRe));
      if (aMatches.length === 0) continue;

      let videoIdx = -1;
      let vUrl = '';
      let rawId = '';
      let title = '';
      for (let i = 0; i < aMatches.length; i++) {
        const href = aMatches[i][1] || aMatches[i][2] || '';
        const candUrl = decodeHtmlEntitiesQuick(href.trim());
        const candId = extractTakeoutVideoId(candUrl);
        if (!candId) continue;
        const candTitle = cleanTitle(decodeHtmlEntitiesQuick((aMatches[i][3] || '').replace(/<[^>]+>/g, '')));
        if (!candTitle) continue;
        videoIdx = i;
        vUrl = candUrl;
        rawId = candId;
        title = candTitle;
        break;
      }
      if (videoIdx < 0) {
        skippedCount++;
        continue;
      }

      let chUrl = '';
      let chName = '';
      for (let i = videoIdx + 1; i < aMatches.length; i++) {
        const href = aMatches[i][1] || aMatches[i][2] || '';
        const candUrl = decodeHtmlEntitiesQuick(href.trim());
        const candName = decodeHtmlEntitiesQuick((aMatches[i][3] || '').replace(/<[^>]+>/g, '')).trim();
        if (candName || candUrl) {
          chUrl = candUrl;
          chName = candName;
          break;
        }
      }

      const lines = decodeHtmlEntitiesQuick(cellHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      let watchedAt = nowIso;
      for (const ln of lines) {
        const parsedIso = parseAnyTimestamp(ln);
        if (parsedIso) {
          watchedAt = parsedIso;
          break;
        }
      }
      rawEntries.push({
        id: `takeout_${rawId}`,
        videoId: `yt_${rawId}`,
        sourceId: rawId,
        title,
        videoUrl: vUrl,
        channelName: chName,
        channelUrl: chUrl,
        channelId: extractTakeoutChannelId(chUrl),
        watchedAt,
        importedAt: nowIso,
        source: 'google_takeout',
      });
      if (closeIdx < 0) break;
    }
  }

  const totalParsed = rawEntries.length;
  rawEntries.sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt));
  const seen = new Set<string>();
  const deduped: ImportedWatchHistoryEntry[] = [];
  const chFreq = new Map<string, number>();
  for (const e of rawEntries) {
    if (seen.has(e.videoId)) continue;
    seen.add(e.videoId);
    deduped.push(e);
    if (e.channelName && deduped.length <= 15000) {
      chFreq.set(e.channelName, (chFreq.get(e.channelName) || 0) + 1);
    }
    if (deduped.length >= 250000) break;
  }
  if (deduped.length === 0) {
    const suffix = skippedCount > 0 ? ` (${skippedCount} entries skipped)` : '';
    throw new Error(`No YouTube watch history entries found in this Takeout file${suffix}.`);
  }
  const topChannels = Array.from(chFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name]) => name);

  return {
    source: 'google_takeout',
    importedAt: nowIso,
    count: deduped.length,
    totalParsed,
    skippedCount,
    sourceEntry: normalizeEntryPath(effectiveName).split('/').pop(),
    totalMatched: deduped.length,
    offset: 0,
    nextOffset: Math.min(deduped.length, 500),
    hasMore: deduped.length > 500,
    items: deduped,
    topChannels,
  };
}
