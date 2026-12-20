import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type { ImportedWatchHistoryEntry, ImportedWatchHistorySummary } from '../types';

function extractTakeoutVideoId(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    if (!host.includes('youtube.com') && !host.includes('youtu.be')) return '';
    const vParam = u.searchParams.get('v')?.trim();
    if (vParam && vParam.length >= 6 && vParam.length <= 20) return vParam;
    const parts = u.pathname.split('/').filter(Boolean);
    if (host.includes('youtu.be') && parts[0]?.length >= 6) return parts[0];
    if (parts.length >= 2 && (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed') && parts[1]?.length >= 6) {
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
    .replace(/^Watched\s+/i, '')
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
    .replace(/&#x27;/gi, "'");
}

async function extractTakeoutTextFromZip(file: File): Promise<{ text: string; name: string }> {
  const buf = new Uint8Array(await file.arrayBuffer());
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
    throw new Error('Invalid ZIP archive: central directory missing.');
  }
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const td = new TextDecoder('utf-8');

  const scoreName = (name: string): number => {
    const l = name.toLowerCase();
    if (l.endsWith('/tubeplus-watch-history.json') || l === 'tubeplus-watch-history.json') return 100;
    if (l.endsWith('/watch-history.json') || l === 'watch-history.json') return 95;
    if (l.endsWith('/watch-history.html') || l === 'watch-history.html') return 90;
    if (l.includes('watch-history') && (l.endsWith('.json') || l.endsWith('.html') || l.endsWith('.htm'))) return 75;
    return 0;
  };

  let best: { name: string; score: number; method: number; compSize: number; localHdrOff: number } | null = null;
  let off = cdOffset;
  for (let i = 0; i < totalEntries && off + 46 <= buf.length; i++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localHdrOff = view.getUint32(off + 42, true);
    const name = td.decode(buf.subarray(off + 46, off + 46 + nameLen));
    const sc = scoreName(name);
    if (sc > (best?.score || 0)) {
      best = { name, score: sc, method, compSize, localHdrOff };
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  if (!best) {
    throw new Error('ZIP archive does not contain watch-history.json, tubeplus-watch-history.json, or watch-history.html.');
  }

  const lOff = best.localHdrOff;
  if (view.getUint32(lOff, true) !== 0x04034b50) {
    throw new Error('Invalid local ZIP file header.');
  }
  const lNameLen = view.getUint16(lOff + 26, true);
  const lExtraLen = view.getUint16(lOff + 28, true);
  const dataStart = lOff + 30 + lNameLen + lExtraLen;
  const compressed = buf.subarray(dataStart, dataStart + best.compSize);

  if (best.method === 0) {
    return { text: td.decode(compressed), name: best.name };
  }
  if (best.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Browser DecompressionStream is unavailable; please upload the extracted JSON/HTML file or sign in for server extraction.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([compressed]).stream().pipeThrough(ds);
    const outText = await new Response(stream).text();
    return { text: outText, name: best.name };
  }
  throw new Error('Unsupported ZIP compression method; please upload watch-history.json or watch-history.html.');
}

interface RawTakeoutRow {
  header?: string;
  title?: string;
  titleUrl?: string;
  time?: string;
  subtitles?: Array<{ name?: string; url?: string }>;
  videoId?: string;
  channel?: string;
  channelName?: string;
  channelUrl?: string;
  channelId?: string;
  watchedAt?: string;
  url?: string;
  videoUrl?: string;
}

export async function parseGoogleTakeoutFile(file: File): Promise<ImportedWatchHistorySummary> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
    throw new Error('YouTube watch-history import is temporarily disabled.');
  }
  let text: string;
  let effectiveName = file.name;
  if (file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed') {
    const extracted = await extractTakeoutTextFromZip(file);
    text = extracted.text;
    effectiveName = extracted.name;
  } else {
    text = await file.text();
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Takeout file is empty.');
  }
  const nowIso = new Date().toISOString();
  const rawEntries: ImportedWatchHistoryEntry[] = [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{') || effectiveName.toLowerCase().endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON in Google Takeout watch-history.json');
    }
    const rows: RawTakeoutRow[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
        ? ((parsed as { items: RawTakeoutRow[] }).items)
        : (() => {
            throw new Error('Expected JSON array or { items: [...] } in watch history file');
          })();

    for (const row of rows) {
      if (row.header && !row.header.toLowerCase().includes('youtube')) continue;
      const vUrl = (row.titleUrl || row.videoUrl || row.url || '').trim();
      const rawId = (row.videoId || '').trim().replace(/^yt_/, '') || extractTakeoutVideoId(vUrl);
      const title = cleanTitle(row.title);
      if (!rawId || rawId.length < 6 || !title) continue;
      const chName = (row.channelName || row.channel || row.subtitles?.[0]?.name || '').trim();
      const chUrl = (row.channelUrl || row.subtitles?.[0]?.url || '').trim();
      const chId = (row.channelId || extractTakeoutChannelId(chUrl)).trim();
      const rawTime = row.time || row.watchedAt;
      const watchedAt = rawTime && !Number.isNaN(Date.parse(rawTime)) ? new Date(rawTime).toISOString() : nowIso;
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
    // Chunked streaming HTML scan (avoids 160MB DOMParser overhead)
    const marker = '<div class="content-cell';
    let pos = 0;
    while (true) {
      const start = trimmed.indexOf(marker, pos);
      if (start < 0) break;
      const gt = trimmed.indexOf('>', start);
      const end = trimmed.indexOf('</div>', gt > start ? gt : start);
      if (gt < 0 || end < 0) break;
      pos = end + 6;
      const cellHtml = trimmed.slice(gt + 1, end);
      const aMatches = Array.from(cellHtml.matchAll(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gis));
      if (aMatches.length === 0) continue;
      const vUrl = decodeHtmlEntitiesQuick(aMatches[0][1].trim());
      const rawId = extractTakeoutVideoId(vUrl);
      const title = cleanTitle(decodeHtmlEntitiesQuick(aMatches[0][2].replace(/<[^>]+>/g, '')));
      if (!rawId || !title) continue;
      const chUrl = aMatches[1] ? decodeHtmlEntitiesQuick(aMatches[1][1].trim()) : '';
      const chName = aMatches[1] ? decodeHtmlEntitiesQuick(aMatches[1][2].replace(/<[^>]+>/g, '')).trim() : '';

      const lines = decodeHtmlEntitiesQuick(cellHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      let watchedAt = nowIso;
      for (const ln of lines.slice(1)) {
        const normalizedLn = ln
          .replace(/\u202f/g, ' ')
          .replace(/\bIST$/i, 'GMT+05:30')
          .replace(/\b(GMT|UTC)([+-])(\d):(\d{2})\b/i, '$1$20$3:$4');
        const parsedMs = Date.parse(normalizedLn);
        if (Number.isFinite(parsedMs)) {
          watchedAt = new Date(parsedMs).toISOString();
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
    throw new Error('No YouTube watch history entries found in this Takeout file.');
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
    totalMatched: deduped.length,
    offset: 0,
    nextOffset: Math.min(deduped.length, 500),
    hasMore: deduped.length > 500,
    items: deduped,
    topChannels,
  };
}
