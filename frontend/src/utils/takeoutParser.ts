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

export async function parseGoogleTakeoutFile(file: File): Promise<ImportedWatchHistorySummary> {
  const text = await file.text();
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Takeout file is empty.');
  }
  const nowIso = new Date().toISOString();
  const rawEntries: ImportedWatchHistoryEntry[] = [];

  if (trimmed.startsWith('[') || file.name.toLowerCase().endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON in Google Takeout watch-history.json');
    }
    if (!Array.isArray(parsed)) {
      throw new Error('Expected JSON array in watch-history.json');
    }
    for (const row of parsed as Array<{
      header?: string;
      title?: string;
      titleUrl?: string;
      time?: string;
      subtitles?: Array<{ name?: string; url?: string }>;
    }>) {
      if (row.header && !row.header.toLowerCase().includes('youtube')) continue;
      const sourceId = extractTakeoutVideoId(row.titleUrl);
      const title = cleanTitle(row.title);
      if (!sourceId || !title) continue;
      const chName = row.subtitles?.[0]?.name?.trim() || '';
      const chUrl = row.subtitles?.[0]?.url?.trim() || '';
      const watchedAt = row.time && !Number.isNaN(Date.parse(row.time)) ? new Date(row.time).toISOString() : nowIso;
      rawEntries.push({
        id: `takeout_${sourceId}`,
        videoId: `yt_${sourceId}`,
        sourceId,
        title,
        videoUrl: row.titleUrl?.trim() || `https://www.youtube.com/watch?v=${sourceId}`,
        channelName: chName,
        channelUrl: chUrl,
        channelId: extractTakeoutChannelId(chUrl),
        watchedAt,
        importedAt: nowIso,
        source: 'google_takeout',
      });
    }
  } else if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(trimmed, 'text/html');
    const cells = Array.from(doc.querySelectorAll('.content-cell'));
    for (const cell of cells) {
      const links = Array.from(cell.querySelectorAll('a'));
      if (links.length === 0) continue;
      const vUrl = links[0].getAttribute('href') || '';
      const sourceId = extractTakeoutVideoId(vUrl);
      const title = cleanTitle(links[0].textContent || '');
      if (!sourceId || !title) continue;
      const chUrl = links[1]?.getAttribute('href') || '';
      const chName = links[1]?.textContent?.trim() || '';
      rawEntries.push({
        id: `takeout_${sourceId}`,
        videoId: `yt_${sourceId}`,
        sourceId,
        title,
        videoUrl: vUrl,
        channelName: chName,
        channelUrl: chUrl,
        channelId: extractTakeoutChannelId(chUrl),
        watchedAt: nowIso,
        importedAt: nowIso,
        source: 'google_takeout',
      });
    }
  }

  rawEntries.sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt));
  const seen = new Set<string>();
  const deduped: ImportedWatchHistoryEntry[] = [];
  const chFreq = new Map<string, number>();
  for (const e of rawEntries) {
    if (seen.has(e.videoId)) continue;
    seen.add(e.videoId);
    deduped.push(e);
    if (e.channelName) {
      chFreq.set(e.channelName, (chFreq.get(e.channelName) || 0) + 1);
    }
    if (deduped.length >= 2000) break;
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
    items: deduped,
    topChannels,
  };
}
