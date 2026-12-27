import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type { ImportedWatchHistoryEntry, ImportedWatchHistorySummary } from '../types';

const MAX_ZIP_NESTING = 2;
const MAX_EXTRACTED_BYTES = 512 * 1024 * 1024; // 512 MiB guard
const MAX_IMPORT_ENTRIES = 250_000;
const STREAM_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB slice reads
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

const WRAPPER_ARRAY_KEYS = new Set([
  'items',
  'history',
  'entries',
  'videos',
  'records',
  'watchhistory',
  'watch_history',
]);

export interface StreamTakeoutProgress {
  stage: 'reading' | 'decompressing' | 'parsing' | 'saving' | 'syncing' | 'done' | 'paused' | 'cancelled';
  bytesRead: number;
  totalBytes: number;
  parsedCount: number;
  uniqueCount: number;
  repeatedCount: number;
  skippedCount: number;
  savedCount: number;
  syncedCount: number;
  sourceEntry?: string;
  format?: 'html' | 'json';
}

export interface StreamTakeoutBatchMeta {
  bytesRead: number;
  totalBytes: number;
  parsedCount: number;
  skippedCount: number;
  sourceEntry: string;
  format: 'html' | 'json';
}

export interface StreamTakeoutOptions {
  startByteOffset?: number;
  preserveRepeated?: boolean;
  batchSize?: number;
  signal?: AbortSignal;
  onProgress?: (p: StreamTakeoutProgress) => void;
  onBatch?: (entries: ImportedWatchHistoryEntry[], meta: StreamTakeoutBatchMeta) => Promise<void>;
}

export interface StreamTakeoutResult {
  totalParsed: number;
  uniqueCount: number;
  repeatedCount: number;
  skippedCount: number;
  sourceEntry: string;
  format: 'html' | 'json';
  bytesRead: number;
  totalBytes: number;
  aborted: boolean;
  topChannels: string[];
  sampleItems: ImportedWatchHistoryEntry[];
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function stableTakeoutHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function extractTakeoutVideoId(rawUrl?: string, depth = 0): string {
  if (!rawUrl || depth > 2) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    if (host.includes('google.') && u.pathname.startsWith('/url')) {
      const target = u.searchParams.get('q') || u.searchParams.get('url');
      if (target) return extractTakeoutVideoId(target, depth + 1);
    }
    const isYT =
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host.endsWith('.youtu.be') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube-nocookie.com');
    if (!isYT) return '';
    if (u.pathname.startsWith('/attribution_link')) {
      const inner = u.searchParams.get('u');
      if (inner) return extractTakeoutVideoId(`https://www.youtube.com${inner}`, depth + 1);
    }
    const parts = u.pathname.split('/').filter(Boolean);
    const first = (parts[0] || '').toLowerCase();
    if (
      first === 'channel' ||
      first === 'playlist' ||
      first === 'user' ||
      first === 'c' ||
      first === 'feed' ||
      first === 'results' ||
      first.startsWith('@')
    ) {
      return '';
    }
    const vParam = u.searchParams.get('v')?.trim();
    if (vParam && VIDEO_ID_RE.test(vParam)) return vParam;
    if ((host === 'youtu.be' || host.endsWith('.youtu.be')) && parts[0] && VIDEO_ID_RE.test(parts[0])) {
      return parts[0];
    }
    if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'v') &&
      VIDEO_ID_RE.test(parts[1])
    ) {
      return parts[1];
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function extractTakeoutPlaylistId(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const list = u.searchParams.get('list')?.trim() || '';
    if (list.length >= 6 && list.length <= 64) return list;
  } catch {
    // ignore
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

/**
 * Classifies availability strictly from known YouTube placeholder phrases.
 * NEVER returns 'unavailable' solely because rawId is empty — callers decide whether to skip
 * empty/caption HTML cells or non-video JSON records!
 */
function detectAvailability(title: string): 'available' | 'deleted' | 'private' | 'unavailable' {
  const t = (title || '').trim().toLowerCase();
  if (!t) return 'available';
  if (
    t === '[deleted video]' ||
    t === 'deleted video' ||
    t.includes('[deleted video]') ||
    t.includes('this video has been deleted') ||
    t.includes('watched a deleted video')
  ) {
    return 'deleted';
  }
  if (
    t === '[private video]' ||
    t === 'private video' ||
    t.includes('[private video]') ||
    t.includes('this video is private') ||
    t.includes('watched a private video')
  ) {
    return 'private';
  }
  if (
    t === '[unavailable video]' ||
    t === 'unavailable video' ||
    t === 'video unavailable' ||
    t === 'unavailable' ||
    t.includes('[unavailable video]') ||
    t.includes('this video is unavailable') ||
    t.includes('this video is no longer available') ||
    t.includes('watched a video that has been removed') ||
    t.includes('a video that has been removed') ||
    t.includes('video has been removed by the uploader')
  ) {
    return 'unavailable';
  }
  return 'available';
}

function looksLikeURL(s: string): boolean {
  const l = s.trim().toLowerCase();
  return l.startsWith('https://') || l.startsWith('http://');
}

function isPlaceholderOrUrlTitle(s: string): boolean {
  const l = (s || '').trim().toLowerCase();
  return (
    !l ||
    l === 'unavailable' ||
    l === '[unavailable video]' ||
    l === 'unavailable video' ||
    l === '[deleted video]' ||
    l === '[private video]' ||
    l.startsWith('watched a video that has been removed') ||
    looksLikeURL(l)
  );
}

function cleanTitle(raw?: string): string {
  const t = (raw || '')
    .trim()
    .replace(/^(?:Watched|Viewed)\s+/i, '')
    .trim();
  return t;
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
    .replace(/&nbsp;/gi, ' ')
    .replace(/&emsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : '';
    });
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function normalizeEntryPath(name: string): string {
  return name.replace(/\\/g, '/').trim().replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function isUnsafeZipPath(name: string): boolean {
  const norm = normalizeEntryPath(name);
  if (norm.includes('\0')) return true;
  return norm.split('/').some((seg) => seg === '..');
}

function isIgnoredZipMetadata(normLower: string): boolean {
  if (normLower.startsWith('__macosx/') || normLower.includes('/__macosx/')) return true;
  const parts = normLower.split('/');
  const base = parts[parts.length - 1] || '';
  return base.startsWith('._') || base === '.ds_store';
}

function scoreTakeoutEntryName(rawName: string): number {
  if (isUnsafeZipPath(rawName)) return 0;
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

// ASCII case-insensitive substring search — O(N) without allocating lowercased copies of 164 MB strings!
function indexOfASCIIFold(haystack: string, lowerNeedle: string, fromIndex = 0): number {
  const nLen = lowerNeedle.length;
  if (nLen === 0) return fromIndex;
  const hLen = haystack.length;
  if (hLen - fromIndex < nLen) return -1;
  const firstCode = lowerNeedle.charCodeAt(0);
  const limit = hLen - nLen;

  for (let i = fromIndex; i <= limit; i++) {
    let c = haystack.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    if (c !== firstCode) continue;
    let match = true;
    for (let j = 1; j < nLen; j++) {
      let hc = haystack.charCodeAt(i + j);
      if (hc >= 65 && hc <= 90) hc += 32;
      if (hc !== lowerNeedle.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return -1;
}

function findNextContentCellOpen(str: string, fromIndex: number): { tagStart: number; bodyStart: number } {
  let pos = fromIndex;
  const len = str.length;
  while (pos < len) {
    const start = indexOfASCIIFold(str, '<div', pos);
    if (start < 0) return { tagStart: -1, bodyStart: -1 };
    const afterName = start + 4;
    if (afterName < len) {
      const ch = str.charCodeAt(afterName);
      if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13 && ch !== 62) {
        pos = afterName;
        continue;
      }
    }
    const gt = str.indexOf('>', afterName);
    if (gt < 0) {
      return { tagStart: start, bodyStart: -1 };
    }
    const tagSlice = str.slice(start, gt + 1);
    if (indexOfASCIIFold(tagSlice, 'class') >= 0 && indexOfASCIIFold(tagSlice, 'content-cell') >= 0) {
      return { tagStart: start, bodyStart: gt + 1 };
    }
    pos = gt + 1;
  }
  return { tagStart: -1, bodyStart: -1 };
}

// Tracks nested <div> depth so a cell containing inner <div> tags is never truncated early.
function findMatchingDivClose(str: string, bodyStart: number): number {
  let depth = 1;
  let pos = bodyStart;
  const len = str.length;
  while (pos < len) {
    const openIdx = indexOfASCIIFold(str, '<div', pos);
    const closeIdx = indexOfASCIIFold(str, '</div>', pos);
    if (closeIdx < 0) return -1;
    if (openIdx >= 0 && openIdx < closeIdx) {
      const after = openIdx + 4;
      if (after < len) {
        const ch = str.charCodeAt(after);
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 62) {
          depth++;
        }
      }
      pos = after;
      continue;
    }
    depth--;
    if (depth === 0) return closeIdx;
    pos = closeIdx + 6;
  }
  return -1;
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
  view: DataView,
  bufLen: number,
  extraStart: number,
  extraLen: number,
  entry: ZipCandidateEntry,
): void {
  let pos = extraStart;
  const end = Math.min(bufLen, extraStart + extraLen);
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

async function readZipDirectory(blob: Blob, depth = 0): Promise<{
  candidates: ZipCandidateEntry[];
  nestedZips: ZipCandidateEntry[];
}> {
  const fileSize = blob.size;
  const tailSize = Math.min(fileSize, 65557);
  const tailBuf = new Uint8Array(await blob.slice(fileSize - tailSize, fileSize).arrayBuffer());
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

  let eocdRel = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdRel = i;
      break;
    }
  }
  if (eocdRel < 0) {
    throw new Error('Invalid or corrupted ZIP archive: central directory missing.');
  }

  let totalEntries = tailView.getUint16(eocdRel + 10, true);
  let cdOffset = tailView.getUint32(eocdRel + 16, true);
  let cdSize = tailView.getUint32(eocdRel + 12, true);

  if ((totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) && eocdRel >= 20) {
    const locOff = eocdRel - 20;
    if (tailView.getUint32(locOff, true) === 0x07064b50) {
      const z64EocdOff = readUint64AsNumber(tailView, locOff + 8);
      if (z64EocdOff >= 0 && z64EocdOff + 56 <= fileSize) {
        const zBuf = new Uint8Array(await blob.slice(z64EocdOff, z64EocdOff + 56).arrayBuffer());
        const zView = new DataView(zBuf.buffer, zBuf.byteOffset, zBuf.byteLength);
        if (zView.getUint32(0, true) === 0x06064b50) {
          totalEntries = readUint64AsNumber(zView, 32);
          cdSize = readUint64AsNumber(zView, 40);
          cdOffset = readUint64AsNumber(zView, 48);
        }
      }
    }
  }

  if (cdOffset < 0 || cdOffset >= fileSize) {
    throw new Error('Invalid ZIP archive: central directory offset out of range.');
  }
  const cdEnd = Math.min(fileSize, cdSize > 0 ? cdOffset + cdSize : fileSize);
  const cdBuf = new Uint8Array(await blob.slice(cdOffset, cdEnd).arrayBuffer());
  const view = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength);

  const td = new TextDecoder('utf-8');
  const candidates: ZipCandidateEntry[] = [];
  const nestedZips: ZipCandidateEntry[] = [];

  let off = 0;
  for (let i = 0; i < totalEntries && off + 46 <= cdBuf.length; i++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const flags = view.getUint16(off + 8, true);
    const method = view.getUint16(off + 10, true);
    const compSize = view.getUint32(off + 20, true);
    const uncompSize = view.getUint32(off + 24, true);
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    const localHdrOff = view.getUint32(off + 42, true);
    const name = td.decode(cdBuf.subarray(off + 46, off + 46 + nameLen));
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
      parseZipExtra64(view, cdBuf.length, off + 46 + nameLen, extraLen, entry);
    }

    if (!normLower.endsWith('/') && !isIgnoredZipMetadata(normLower) && !isUnsafeZipPath(name)) {
      if (entry.score > 0) {
        candidates.push(entry);
      } else if (depth < MAX_ZIP_NESTING && normLower.endsWith('.zip')) {
        nestedZips.push(entry);
      }
    }
    off += 46 + nameLen + extraLen + commentLen;
  }

  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.uncompSize - a.uncompSize));
  return { candidates, nestedZips };
}

async function openZipEntryStream(
  blob: Blob,
  entry: ZipCandidateEntry,
): Promise<{ stream: ReadableStream<Uint8Array>; expectedBytes: number }> {
  if ((entry.flags & 0x1) !== 0) {
    throw new Error('ZIP archive entry is password-protected or encrypted.');
  }
  const lOff = entry.localHdrOff;
  if (lOff < 0 || lOff + 30 > blob.size) {
    throw new Error('Invalid or corrupted local ZIP file header.');
  }
  const lHdrBuf = new Uint8Array(await blob.slice(lOff, lOff + 30).arrayBuffer());
  const lView = new DataView(lHdrBuf.buffer, lHdrBuf.byteOffset, lHdrBuf.byteLength);
  if (lView.getUint32(0, true) !== 0x04034b50) {
    throw new Error('Invalid or corrupted local ZIP file header.');
  }
  const lNameLen = lView.getUint16(26, true);
  const lExtraLen = lView.getUint16(28, true);
  const dataStart = lOff + 30 + lNameLen + lExtraLen;
  if (dataStart > blob.size || dataStart + entry.compSize > blob.size) {
    throw new Error('ZIP archive appears truncated or corrupted.');
  }
  const compBlob = blob.slice(dataStart, dataStart + entry.compSize);
  const rawStream = await createBlobTextStream(compBlob, 0);

  if (entry.method === 0) {
    return { stream: rawStream, expectedBytes: entry.uncompSize || entry.compSize };
  }
  if (entry.method === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error(
        'Browser DecompressionStream is unavailable; please upload the extracted watch-history.json or watch-history.html file.',
      );
    }
    const ds = new DecompressionStream('deflate-raw');
    return {
      stream: rawStream.pipeThrough(ds),
      expectedBytes: entry.uncompSize || entry.compSize * 4,
    };
  }
  throw new Error(
    `Unsupported ZIP compression method (${entry.method}). Please upload watch-history.json or watch-history.html.`,
  );
}

function parseAnyTimestamp(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1_000_000_000_000 ? raw : raw * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime()) && ms >= Date.UTC(2005, 0, 1)) return d.toISOString();
    return null;
  }
  if (typeof raw !== 'string') return null;
  let cleaned = raw
    .replace(/\u202f/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.\s/gi, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/^\d{10,13}$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isFinite(n) && n > 0) {
      const ms = n > 1_000_000_000_000 ? n : n * 1000;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime()) && ms >= Date.UTC(2005, 0, 1)) return d.toISOString();
    }
    return null;
  }

  // Handle numeric slash/dot dates (2026/12/27 10:47:12 or 27/12/2026, 10:47:12 AM IST)
  const slashMatch = /^(\d{1,4})[/.](\d{1,2})[/.](\d{1,4})(?:[,\s]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)(?:\s*(.+))?)?$/.exec(cleaned);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const p3 = Number(slashMatch[3]);
    let year = 0;
    let month = 0;
    let day = 0;
    if (p1 >= 2005) {
      year = p1; month = p2; day = p3;
    } else if (p3 >= 2005) {
      year = p3;
      if (p1 > 12) { day = p1; month = p2; }
      else if (p2 > 12) { month = p1; day = p2; }
      else { day = p1; month = p2; }
    }
    if (year >= 2005 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      cleaned = `${monthNames[month - 1]} ${day}, ${year}${slashMatch[4] ? `, ${slashMatch[4]}` : ''}${slashMatch[5] ? ` ${slashMatch[5]}` : ''}`;
    }
  }

  const normalized = cleaned
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase())
    .replace(/\bIST$/i, 'GMT+05:30')
    .replace(/\b(GMT|UTC)([+-])(\d):(\d{2})\b/i, '$1$20$3:$4')
    .replace(/\b(GMT|UTC)([+-])(\d{2})(\d{2})\b/i, '$1$2$3:$4')
    .replace(
      /\b(GMT|UTC)([+-])(\d{1,2})$/i,
      (_, tz: string, sign: string, hr: string) => `${tz}${sign}${hr.padStart(2, '0')}:00`,
    );
  const ms = Date.parse(normalized);
  if (Number.isFinite(ms) && ms >= Date.UTC(2005, 0, 1)) {
    return new Date(ms).toISOString();
  }
  return null;
}

function buildCanonicalEventKey(
  rawId: string,
  parsedTimeIso: string | null,
  originalTitle: string,
  channelName: string,
  availability: string,
  preserveRepeated: boolean,
): string {
  if (!preserveRepeated) {
    return `takeout_${rawId}`;
  }
  if (parsedTimeIso) {
    // Normalize to UTC second so JSON ms timestamps and HTML second timestamps match cleanly
    const secIso = parsedTimeIso.replace(/\.\d{3}Z$/, 'Z');
    return `evt_${stableTakeoutHash(`google_takeout|yt_${rawId}|${secIso}`)}`;
  }
  return `evt_${stableTakeoutHash(
    `google_takeout|yt_${rawId}|${originalTitle.trim().toLowerCase()}|${channelName.trim().toLowerCase()}|${availability}`,
  )}`;
}

interface RawTakeoutRow {
  header?: string;
  title?: string;
  titleUrl?: string;
  time?: string | number;
  timestamp?: string | number;
  subtitles?: Array<{ name?: string; url?: string } | string> | { name?: string; url?: string } | string;
  products?: string[];
  videoId?: string;
  channel?: string;
  channelName?: string;
  channelUrl?: string;
  channelId?: string;
  playlistId?: string;
  playlistTitle?: string;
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

function isYouTubeProductArray(products?: string[]): boolean {
  if (!Array.isArray(products) || products.length === 0) return true;
  return products.some((p) => typeof p === 'string' && p.toLowerCase().includes('youtube'));
}

function convertRawJsonRow(
  row: RawTakeoutRow,
  nowIso: string,
  preserveRepeated: boolean,
): ImportedWatchHistoryEntry | null {
  if (!row || typeof row !== 'object') return null;
  if (row.header && !row.header.toLowerCase().includes('youtube')) return null;
  if (!isYouTubeProductArray(row.products)) return null;

  let vUrl = (row.titleUrl || row.videoUrl || row.url || '').trim();
  const rawTitle = (row.title || '').trim();
  const cleanedTitle = cleanTitle(rawTitle);
  const candidateVideoId = (row.videoId || '').trim().replace(/^yt_/, '');
  let rawId = candidateVideoId && VIDEO_ID_RE.test(candidateVideoId) ? candidateVideoId : extractTakeoutVideoId(vUrl);
  if (!rawId && looksLikeURL(cleanedTitle)) {
    rawId = extractTakeoutVideoId(cleanedTitle);
    if (!vUrl && rawId) vUrl = cleanedTitle;
  }

  const avail = detectAvailability(rawTitle);
  // Skip non-video entries (e.g. "Visited YouTube", "Searched for...") that lack a video ID and aren't genuine removed placeholders
  if (!rawId && avail === 'available') return null;

  let title = cleanedTitle;
  if (!title) {
    if (rawTitle && !/^(?:watched|viewed)$/i.test(rawTitle)) {
      title = rawTitle;
    } else {
      title =
        avail === 'deleted'
          ? '[Deleted video]'
          : avail === 'private'
          ? '[Private video]'
          : '[Unavailable video]';
    }
  }

  const parsedTime =
    parseAnyTimestamp(row.time) ||
    parseAnyTimestamp(row.watchedAt) ||
    parseAnyTimestamp(row.watched_at) ||
    parseAnyTimestamp(row.timestamp);

  const effectiveRawId =
    rawId || `missing_${stableTakeoutHash(`${avail}|${rawTitle}|${parsedTime || ''}`).slice(0, 10)}`;
  const sub = extractSubtitleFirst(row.subtitles);
  const chName = (row.channelName || row.channel || sub.name || '').trim();
  const chUrl = (row.channelUrl || sub.url || '').trim();
  const chId = (row.channelId || extractTakeoutChannelId(chUrl)).trim();
  const finalUrl = vUrl || (rawId ? `https://www.youtube.com/watch?v=${rawId}` : '');
  const playlistId = (row.playlistId || extractTakeoutPlaylistId(finalUrl)).trim();
  const thumbnailUrl = rawId ? `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg` : '';
  const metadataStatus = !rawId
    ? 'unavailable'
    : !isPlaceholderOrUrlTitle(title) && chName
    ? 'resolved'
    : 'pending';
  const eventKey = buildCanonicalEventKey(effectiveRawId, parsedTime, rawTitle, chName, avail, preserveRepeated);

  return {
    id: eventKey,
    eventKey,
    videoId: `yt_${effectiveRawId}`,
    sourceId: effectiveRawId,
    title,
    originalTitle: rawTitle,
    videoUrl: finalUrl,
    thumbnailUrl,
    channelName: chName,
    channelUrl: chUrl,
    channelId: chId,
    playlistId: playlistId || undefined,
    playlistTitle: (row.playlistTitle || '').trim() || undefined,
    isShort: finalUrl.toLowerCase().includes('/shorts/') || title.toLowerCase().includes('#shorts'),
    // NEVER fabricate watchedAt from nowIso when timestamp is missing/unparseable!
    watchedAt: parsedTime || '',
    importedAt: nowIso,
    availability: avail,
    timestampPrecision: parsedTime ? 'exact' : 'unknown',
    metadataStatus,
    source: 'google_takeout',
  };
}

const HTML_LINK_RE = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>(.*?)<\/a>/gis;
const HTML_TAG_RE = /<[^>]+>/g;
const HTML_BR_RE = /<(?:br\s*\/?|\/p|\/div|\/li)>/gi;

function isBoilerplateHtmlCell(plain: string): boolean {
  const trimmed = plain.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('products:') || lower.includes('why is this here?')) return true;
  if (lower.startsWith('details:') && !lower.includes('watched')) return true;
  return false;
}

function parseContentCellHtml(
  cellHtml: string,
  nowIso: string,
  preserveRepeated: boolean,
): ImportedWatchHistoryEntry | null {
  HTML_LINK_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  let videoIdx = -1;
  let vUrl = '';
  let rawId = '';
  let title = '';
  let origTitle = '';
  let chUrl = '';
  let chName = '';
  let linkIndex = 0;

  if (indexOfASCIIFold(cellHtml, '<a') >= 0) {
    while ((m = HTML_LINK_RE.exec(cellHtml)) !== null) {
      const href = m[1] || m[2] || '';
      const candUrl = decodeHtmlEntitiesQuick(href.trim());
      const linkText = decodeHtmlEntitiesQuick((m[3] || '').replace(HTML_TAG_RE, '')).trim();
      if (videoIdx < 0) {
        const candId = extractTakeoutVideoId(candUrl);
        if (candId) {
          videoIdx = linkIndex;
          vUrl = candUrl;
          rawId = candId;
          origTitle = linkText;
          const cleaned = cleanTitle(linkText);
          if (cleaned) {
            title = cleaned;
          } else if (linkText) {
            title = linkText;
          } else {
            const av = detectAvailability(linkText);
            title = av === 'deleted' ? '[Deleted video]' : av === 'private' ? '[Private video]' : '[Unavailable video]';
          }
        }
      } else if (!chName && !chUrl) {
        const lowerCand = candUrl.toLowerCase();
        if (lowerCand.includes('myactivity.google.com') || lowerCand.includes('support.google.com')) {
          linkIndex++;
          continue;
        }
        if (linkText || candUrl) {
          chUrl = candUrl;
          chName = linkText;
          break;
        }
      }
      linkIndex++;
    }
  }

  const plain = decodeHtmlEntitiesQuick(cellHtml.replace(HTML_BR_RE, '\n').replace(HTML_TAG_RE, ' '));
  let avail: 'available' | 'deleted' | 'private' | 'unavailable';
  if (videoIdx < 0) {
    // Skip empty right-aligned cells and "Products: / Why is this here?" caption cells cleanly!
    if (isBoilerplateHtmlCell(plain)) return null;
    avail = detectAvailability(plain);
    if (avail === 'available') return null;
    origTitle = plain.split('\n').map((s) => s.trim()).find(Boolean) || '';
    title =
      avail === 'deleted'
        ? '[Deleted video]'
        : avail === 'private'
        ? '[Private video]'
        : plain.toLowerCase().includes('watched a video that has been removed')
        ? 'Watched a video that has been removed'
        : '[Unavailable video]';
  } else {
    avail = detectAvailability(title);
  }

  let parsedTime: string | null = null;
  const lines = plain.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i].trim();
    if (!ln) continue;
    const iso = parseAnyTimestamp(ln);
    if (iso) {
      parsedTime = iso;
      break;
    }
  }

  const effectiveRawId =
    rawId || `missing_${stableTakeoutHash(`${avail}|${origTitle}|${parsedTime || ''}`).slice(0, 10)}`;
  const finalUrl = rawId ? vUrl : '';
  const playlistId = finalUrl ? extractTakeoutPlaylistId(finalUrl) : '';
  const thumbnailUrl = rawId ? `https://i.ytimg.com/vi/${rawId}/hqdefault.jpg` : '';
  const metadataStatus = !rawId
    ? 'unavailable'
    : !isPlaceholderOrUrlTitle(title) && chName
    ? 'resolved'
    : 'pending';
  const eventKey = buildCanonicalEventKey(effectiveRawId, parsedTime, origTitle || title, chName, avail, preserveRepeated);

  return {
    id: eventKey,
    eventKey,
    videoId: `yt_${effectiveRawId}`,
    sourceId: effectiveRawId,
    title,
    originalTitle: origTitle || title,
    videoUrl: finalUrl,
    thumbnailUrl,
    channelName: chName,
    channelUrl: chUrl,
    channelId: extractTakeoutChannelId(chUrl),
    playlistId: playlistId || undefined,
    isShort: finalUrl.toLowerCase().includes('/shorts/') || title.toLowerCase().includes('#shorts'),
    // NEVER fabricate watchedAt from nowIso when timestamp is missing/unparseable!
    watchedAt: parsedTime || '',
    importedAt: nowIso,
    availability: avail,
    timestampPrecision: parsedTime ? 'exact' : 'unknown',
    metadataStatus,
    source: 'google_takeout',
  };
}

async function createBlobTextStream(blob: Blob, startOffset = 0): Promise<ReadableStream<Uint8Array>> {
  const sliced = startOffset > 0 ? blob.slice(startOffset) : blob;
  if (typeof sliced.stream === 'function') {
    return sliced.stream();
  }
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let off = 0;
      while (off < sliced.size) {
        const end = Math.min(sliced.size, off + STREAM_CHUNK_BYTES);
        const chunk = new Uint8Array(await sliced.slice(off, end).arrayBuffer());
        controller.enqueue(chunk);
        off = end;
      }
      controller.close();
    },
  });
}

async function streamParseHTML(
  byteStream: ReadableStream<Uint8Array>,
  meta: {
    sourceEntry: string;
    totalBytes: number;
    startByteOffset: number;
    preserveRepeated: boolean;
    batchSize: number;
    signal?: AbortSignal;
    onProgress?: StreamTakeoutOptions['onProgress'];
    onBatch?: StreamTakeoutOptions['onBatch'];
  },
): Promise<StreamTakeoutResult> {
  const reader = byteStream.getReader();
  const td = new TextDecoder('utf-8');
  const nowIso = new Date().toISOString();

  let carry = '';
  let bytesRead = meta.startByteOffset;
  let parsedCount = 0;
  let skippedCount = 0;
  let repeatedCount = 0;
  let aborted = false;
  let batch: ImportedWatchHistoryEntry[] = [];
  const seenVideos = new Set<string>();
  const seenEventKeys = new Set<string>();
  const chFreq = new Map<string, number>();
  const sampleItems: ImportedWatchHistoryEntry[] = [];

  const flushBatch = async (force = false) => {
    if (batch.length === 0 || (!force && batch.length < meta.batchSize)) return;
    const toFlush = batch;
    batch = [];
    if (meta.onBatch) {
      await meta.onBatch(toFlush, {
        bytesRead,
        totalBytes: meta.totalBytes,
        parsedCount,
        skippedCount,
        sourceEntry: meta.sourceEntry,
        format: 'html',
      });
    }
    meta.onProgress?.({
      stage: 'parsing',
      bytesRead,
      totalBytes: meta.totalBytes,
      parsedCount,
      uniqueCount: seenVideos.size,
      repeatedCount,
      skippedCount,
      savedCount: seenEventKeys.size,
      syncedCount: 0,
      sourceEntry: meta.sourceEntry,
      format: 'html',
    });
    await yieldToEventLoop();
  };

  const handleCell = async (cellHtml: string) => {
    if (parsedCount >= MAX_IMPORT_ENTRIES) return;
    const entry = parseContentCellHtml(cellHtml, nowIso, meta.preserveRepeated);
    if (!entry) {
      skippedCount++;
      return;
    }
    parsedCount++;
    const key = meta.preserveRepeated ? entry.eventKey || entry.id : entry.videoId;
    if (seenEventKeys.has(key)) {
      repeatedCount++;
      if (!meta.preserveRepeated) return;
    } else {
      seenEventKeys.add(key);
    }
    if (!seenVideos.has(entry.videoId)) {
      seenVideos.add(entry.videoId);
    } else if (meta.preserveRepeated) {
      repeatedCount++;
    }
    if (entry.channelName && seenVideos.size <= 15000) {
      chFreq.set(entry.channelName, (chFreq.get(entry.channelName) || 0) + 1);
    }
    if (sampleItems.length < 200) {
      sampleItems.push(entry);
    }
    batch.push(entry);
    if (batch.length >= meta.batchSize) {
      await flushBatch(true);
    }
  };

  let lastProgressAt = 0;
  try {
    while (true) {
      if (meta.signal?.aborted) {
        aborted = true;
        break;
      }
      const { done, value } = await reader.read();
      if (value && value.byteLength > 0) {
        bytesRead += value.byteLength;
        carry += td.decode(value, { stream: !done });
        if (bytesRead - value.byteLength === 0 && carry.charCodeAt(0) === 0xfeff) {
          carry = carry.slice(1);
        }
      } else if (done) {
        carry += td.decode();
      }

      let cursor = 0;
      const len = carry.length;
      while (cursor < len && parsedCount < MAX_IMPORT_ENTRIES) {
        const { tagStart, bodyStart } = findNextContentCellOpen(carry, cursor);
        if (tagStart < 0) {
          cursor = done ? len : Math.max(cursor, len - 512);
          break;
        }
        if (bodyStart < 0) {
          cursor = done ? len : tagStart;
          break;
        }
        const closeIdx = findMatchingDivClose(carry, bodyStart);
        if (closeIdx < 0) {
          if (done || len - tagStart > 2 * 1024 * 1024) {
            await handleCell(carry.slice(bodyStart));
            cursor = len;
          } else {
            cursor = tagStart;
          }
          break;
        }
        await handleCell(carry.slice(bodyStart, closeIdx));
        cursor = closeIdx + 6;
      }

      if (cursor > 0) {
        carry = carry.slice(cursor);
      }

      const now = Date.now();
      if (now - lastProgressAt >= 120) {
        lastProgressAt = now;
        meta.onProgress?.({
          stage: 'parsing',
          bytesRead,
          totalBytes: meta.totalBytes,
          parsedCount,
          uniqueCount: seenVideos.size,
          repeatedCount,
          skippedCount,
          savedCount: parsedCount,
          syncedCount: 0,
          sourceEntry: meta.sourceEntry,
          format: 'html',
        });
        await yieldToEventLoop();
      }

      if (done || parsedCount >= MAX_IMPORT_ENTRIES) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
  }

  if (!aborted) {
    await flushBatch(true);
  }

  const topChannels = Array.from(chFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name]) => name);

  return {
    totalParsed: parsedCount,
    uniqueCount: seenVideos.size,
    repeatedCount,
    skippedCount,
    sourceEntry: meta.sourceEntry,
    format: 'html',
    bytesRead,
    totalBytes: meta.totalBytes,
    aborted,
    topChannels,
    sampleItems,
  };
}

async function streamParseJSON(
  byteStream: ReadableStream<Uint8Array>,
  meta: {
    sourceEntry: string;
    totalBytes: number;
    startByteOffset: number;
    preserveRepeated: boolean;
    batchSize: number;
    signal?: AbortSignal;
    onProgress?: StreamTakeoutOptions['onProgress'];
    onBatch?: StreamTakeoutOptions['onBatch'];
  },
): Promise<StreamTakeoutResult> {
  const reader = byteStream.getReader();
  const td = new TextDecoder('utf-8');
  const nowIso = new Date().toISOString();

  let carry = '';
  let bytesRead = meta.startByteOffset;
  let parsedCount = 0;
  let skippedCount = 0;
  let repeatedCount = 0;
  let aborted = false;
  let rootKind: 'unknown' | 'array' | 'object' = 'unknown';
  let inTargetArray = false;
  let sawArray = false;
  let parseErrorCount = 0;
  let inString = false;
  let escapeNext = false;
  let depth = 0;
  let objStart = -1;
  let lastKeyStart = -1;
  let currentTopKey = '';
  let expectWrapperValue = false;
  let skippingNonTargetDepth = 0;
  let rawHead = '';
  let batch: ImportedWatchHistoryEntry[] = [];
  const seenVideos = new Set<string>();
  const seenEventKeys = new Set<string>();
  const chFreq = new Map<string, number>();
  const sampleItems: ImportedWatchHistoryEntry[] = [];

  const flushBatch = async (force = false) => {
    if (batch.length === 0 || (!force && batch.length < meta.batchSize)) return;
    const toFlush = batch;
    batch = [];
    if (meta.onBatch) {
      await meta.onBatch(toFlush, {
        bytesRead,
        totalBytes: meta.totalBytes,
        parsedCount,
        skippedCount,
        sourceEntry: meta.sourceEntry,
        format: 'json',
      });
    }
    meta.onProgress?.({
      stage: 'parsing',
      bytesRead,
      totalBytes: meta.totalBytes,
      parsedCount,
      uniqueCount: seenVideos.size,
      repeatedCount,
      skippedCount,
      savedCount: parsedCount,
      syncedCount: 0,
      sourceEntry: meta.sourceEntry,
      format: 'json',
    });
    await yieldToEventLoop();
  };

  const handleRowObject = async (rawObj: string) => {
    if (parsedCount >= MAX_IMPORT_ENTRIES) return;
    let parsed: RawTakeoutRow;
    try {
      parsed = JSON.parse(rawObj) as RawTakeoutRow;
    } catch {
      parseErrorCount++;
      skippedCount++;
      return;
    }
    const entry = convertRawJsonRow(parsed, nowIso, meta.preserveRepeated);
    if (!entry) {
      skippedCount++;
      return;
    }
    parsedCount++;
    const key = meta.preserveRepeated ? entry.eventKey || entry.id : entry.videoId;
    if (seenEventKeys.has(key)) {
      repeatedCount++;
      if (!meta.preserveRepeated) return;
    } else {
      seenEventKeys.add(key);
    }
    if (!seenVideos.has(entry.videoId)) {
      seenVideos.add(entry.videoId);
    } else if (meta.preserveRepeated) {
      repeatedCount++;
    }
    if (entry.channelName && seenVideos.size <= 15000) {
      chFreq.set(entry.channelName, (chFreq.get(entry.channelName) || 0) + 1);
    }
    if (sampleItems.length < 200) {
      sampleItems.push(entry);
    }
    batch.push(entry);
    if (batch.length >= meta.batchSize) {
      await flushBatch(true);
    }
  };

  try {
    while (true) {
      if (meta.signal?.aborted) {
        aborted = true;
        break;
      }
      const { done, value } = await reader.read();
      if (value && value.byteLength > 0) {
        bytesRead += value.byteLength;
        const chunkText = td.decode(value, { stream: !done });
        carry += chunkText;
        if (bytesRead - value.byteLength === 0) {
          carry = stripUtf8Bom(carry);
        }
        if (!sawArray && rawHead.length < 64 * 1024) {
          rawHead += chunkText.slice(0, 64 * 1024 - rawHead.length);
        }
      } else if (done) {
        carry += td.decode();
      }

      let consumeUpTo = 0;
      for (let i = 0; i < carry.length && parsedCount < MAX_IMPORT_ENTRIES; i++) {
        const ch = carry.charCodeAt(i);
        if (rootKind === 'unknown') {
          if (ch === 32 || ch === 9 || ch === 10 || ch === 13) continue;
          if (ch === 91) { // '['
            rootKind = 'array';
            inTargetArray = true;
            sawArray = true;
            consumeUpTo = i + 1;
            continue;
          }
          if (ch === 123) { // '{'
            rootKind = 'object';
            consumeUpTo = i + 1;
            continue;
          }
          parseErrorCount++;
          break;
        }

        if (inString) {
          if (escapeNext) {
            escapeNext = false;
          } else if (ch === 92) {
            escapeNext = true;
          } else if (ch === 34) {
            inString = false;
            if (rootKind === 'object' && !inTargetArray && skippingNonTargetDepth === 0 && !expectWrapperValue && lastKeyStart >= 0) {
              currentTopKey = carry.slice(lastKeyStart, i).toLowerCase().trim();
              lastKeyStart = -1;
            }
          }
          continue;
        }

        if (!inTargetArray && rootKind === 'object') {
          if (skippingNonTargetDepth > 0) {
            if (ch === 34) inString = true;
            else if (ch === 91 || ch === 123) skippingNonTargetDepth++;
            else if (ch === 93 || ch === 125) {
              skippingNonTargetDepth--;
              if (skippingNonTargetDepth === 0) consumeUpTo = i + 1;
            }
            continue;
          }
          if (ch === 34) {
            inString = true;
            if (!expectWrapperValue) lastKeyStart = i + 1;
          } else if (ch === 58) { // ':'
            expectWrapperValue = true;
          } else if (ch === 91) { // '['
            if (expectWrapperValue && WRAPPER_ARRAY_KEYS.has(currentTopKey)) {
              inTargetArray = true;
              sawArray = true;
              expectWrapperValue = false;
              consumeUpTo = i + 1;
            } else {
              skippingNonTargetDepth = 1;
              expectWrapperValue = false;
            }
          } else if (ch === 123) { // '{'
            skippingNonTargetDepth = 1;
            expectWrapperValue = false;
          } else if (ch === 44) { // ','
            expectWrapperValue = false;
            currentTopKey = '';
            consumeUpTo = i + 1;
          }
          continue;
        }

        if (ch === 34) {
          inString = true;
        } else if (ch === 123) { // '{'
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === 125) { // '}'
          if (depth > 0) {
            depth--;
            if (depth === 0 && objStart >= 0) {
              const rawObj = carry.slice(objStart, i + 1);
              objStart = -1;
              consumeUpTo = i + 1;
              await handleRowObject(rawObj);
            }
          }
        } else if (ch === 93 && depth === 0) { // ']'
          inTargetArray = false;
          expectWrapperValue = false;
          currentTopKey = '';
          consumeUpTo = i + 1;
        }
      }

      if (objStart >= 0) {
        carry = carry.slice(objStart);
        objStart = 0;
      } else if (lastKeyStart >= 0) {
        carry = carry.slice(lastKeyStart - 1);
        lastKeyStart = 1;
      } else if (consumeUpTo > 0) {
        carry = carry.slice(consumeUpTo);
      }

      if (done || parsedCount >= MAX_IMPORT_ENTRIES) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }

  if (!aborted) {
    await flushBatch(true);
  }

  if (parsedCount === 0 && !aborted) {
    if (parseErrorCount > 0 || depth > 0 || inString || inTargetArray) {
      throw new Error('Invalid JSON format in Google Takeout watch history file.');
    }
    if (!sawArray && rawHead.trim().length > 0) {
      try {
        JSON.parse(stripUtf8Bom(rawHead));
      } catch {
        throw new Error('Invalid JSON format in Google Takeout watch history file.');
      }
    }
    throw new Error(
      skippedCount > 0
        ? `No valid YouTube watch history entries found (${skippedCount} entries skipped).`
        : 'No YouTube watch history entries found in JSON file.',
    );
  }

  const topChannels = Array.from(chFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name]) => name);

  return {
    totalParsed: parsedCount,
    uniqueCount: seenVideos.size,
    repeatedCount,
    skippedCount,
    sourceEntry: meta.sourceEntry,
    format: 'json',
    bytesRead,
    totalBytes: meta.totalBytes,
    aborted,
    topChannels,
    sampleItems,
  };
}

async function resolveBlobSource(
  blob: Blob,
  filename: string,
  depth = 0,
): Promise<{ stream: ReadableStream<Uint8Array>; entryName: string; format: 'html' | 'json'; totalBytes: number }> {
  const lower = filename.toLowerCase();
  const isZipExt = lower.endsWith('.zip');
  const headBytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const isZipMagic = hasZipMagicBytes(headBytes);

  if (isZipExt || isZipMagic) {
    const { candidates, nestedZips } = await readZipDirectory(blob, depth);
    let lastErr: Error | null = null;
    for (const cand of candidates) {
      try {
        const opened = await openZipEntryStream(blob, cand);
        const normName = normalizeEntryPath(cand.name).split('/').pop() || cand.name;
        const fmt: 'html' | 'json' = normName.toLowerCase().endsWith('.json') ? 'json' : 'html';
        return {
          stream: opened.stream,
          entryName: normName,
          format: fmt,
          totalBytes: Math.min(opened.expectedBytes || blob.size, MAX_EXTRACTED_BYTES),
        };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Failed opening ZIP entry.');
      }
    }
    if (depth < MAX_ZIP_NESTING) {
      for (const nz of nestedZips) {
        try {
          const opened = await openZipEntryStream(blob, nz);
          const innerBuf = await new Response(opened.stream).arrayBuffer();
          return await resolveBlobSource(new Blob([innerBuf]), nz.name, depth + 1);
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error('Failed opening nested ZIP.');
        }
      }
    }
    if (lastErr) throw lastErr;
    throw new Error(
      'ZIP archive does not contain a YouTube watch history file (expected watch-history.json, watch-history.html, tubeplus-watch-history.json, or My Activity/YouTube/MyActivity.json).',
    );
  }

  const headText = stripUtf8Bom(new TextDecoder('utf-8').decode(headBytes)).trimStart();
  const looksLikeJson = headText.startsWith('[') || headText.startsWith('{');
  const looksLikeHtml = headText.startsWith('<');
  const format: 'html' | 'json' = looksLikeJson || (!looksLikeHtml && lower.endsWith('.json')) ? 'json' : 'html';
  return {
    stream: await createBlobTextStream(blob, 0),
    entryName: normalizeEntryPath(filename).split('/').pop() || filename,
    format,
    totalBytes: blob.size,
  };
}

export async function streamParseGoogleTakeoutFile(
  file: File,
  options: StreamTakeoutOptions = {},
): Promise<StreamTakeoutResult> {
  if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
    throw new Error('YouTube watch-history import is temporarily disabled.');
  }
  if (!file || file.size === 0) {
    throw new Error('Selected Takeout file is empty.');
  }

  const startOffset = Math.max(0, options.startByteOffset || 0);
  const preserveRepeated = options.preserveRepeated ?? true;
  const batchSize = Math.max(100, Math.min(2500, options.batchSize || 1000));

  let byteStream: ReadableStream<Uint8Array>;
  let entryName = normalizeEntryPath(file.name).split('/').pop() || file.name;
  let format: 'html' | 'json' = file.name.toLowerCase().endsWith('.json') ? 'json' : 'html';
  let totalBytes = file.size;

  if (startOffset > 0 && !file.name.toLowerCase().endsWith('.zip')) {
    const headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    const headText = stripUtf8Bom(new TextDecoder('utf-8').decode(headBytes)).trimStart();
    format = headText.startsWith('[') || headText.startsWith('{') || file.name.toLowerCase().endsWith('.json') ? 'json' : 'html';
    byteStream = await createBlobTextStream(file, startOffset);
  } else {
    const resolved = await resolveBlobSource(file, file.name);
    byteStream = resolved.stream;
    entryName = resolved.entryName;
    format = resolved.format;
    totalBytes = resolved.totalBytes;
  }

  const commonMeta = {
    sourceEntry: entryName,
    totalBytes,
    startByteOffset: startOffset,
    preserveRepeated,
    batchSize,
    signal: options.signal,
    onProgress: options.onProgress,
    onBatch: options.onBatch,
  };

  if (format === 'json') {
    return streamParseJSON(byteStream, commonMeta);
  }
  return streamParseHTML(byteStream, commonMeta);
}

/**
 * Backwards-compatible wrapper returning a summary with parsed entries (uses streaming parser internally).
 */
export async function parseGoogleTakeoutFile(file: File): Promise<ImportedWatchHistorySummary> {
  const collected: ImportedWatchHistoryEntry[] = [];
  const res = await streamParseGoogleTakeoutFile(file, {
    preserveRepeated: false,
    batchSize: 1000,
    onBatch: async (batch) => {
      for (const e of batch) {
        if (collected.length < MAX_IMPORT_ENTRIES) {
          collected.push(e);
        }
      }
    },
  });
  if (collected.length === 0) {
    const suffix = res.skippedCount > 0 ? ` (${res.skippedCount} entries skipped)` : '';
    throw new Error(`No YouTube watch history entries found in this Takeout file${suffix}.`);
  }
  collected.sort((a, b) => {
    const am = a.watchedAt ? Date.parse(a.watchedAt) || 0 : 0;
    const bm = b.watchedAt ? Date.parse(b.watchedAt) || 0 : 0;
    return bm - am;
  });
  return {
    source: 'google_takeout',
    importedAt: new Date().toISOString(),
    count: collected.length,
    uniqueVideos: res.uniqueCount,
    repeatedViews: res.repeatedCount,
    totalParsed: res.totalParsed,
    skippedCount: res.skippedCount,
    sourceEntry: res.sourceEntry,
    totalMatched: collected.length,
    offset: 0,
    nextOffset: Math.min(collected.length, 500),
    hasMore: collected.length > 500,
    items: collected,
    topChannels: res.topChannels,
  };
}
