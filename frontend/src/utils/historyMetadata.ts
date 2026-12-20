import { api } from '../api/client';
import {
  getCachedVideoMetadata,
  updateVideoMetadataInHistory,
  type LocalWatchEvent,
} from './historyDb';
import { formatDurationBadge } from './historyDates';

const inFlight = new Set<string>();

/**
 * Progressively enriches public metadata (duration, channel avatar, thumbnail, channelId)
 * for visible available YouTube history entries without overwriting historical watch events
 * or fabricating missing fields. Respects offline state and caches hits in IndexedDB.
 */
export async function enrichMissingHistoryMetadata(
  events: LocalWatchEvent[],
  maxLookups = 12,
): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 0;
  }

  const uniqueTargets = new Map<string, LocalWatchEvent>();
  for (const ev of events) {
    if (uniqueTargets.size >= maxLookups) break;
    if (ev.availability !== 'available') continue;
    if (!ev.sourceId || ev.sourceId.startsWith('missing_')) continue;
    if (inFlight.has(ev.videoId)) continue;
    const needsMeta = !ev.durationSeconds || !ev.channelAvatar || !ev.channelName || !ev.thumbnailUrl;
    if (!needsMeta) continue;
    uniqueTargets.set(ev.videoId, ev);
  }

  let enriched = 0;
  for (const [videoId, ev] of uniqueTargets) {
    const cached = await getCachedVideoMetadata(videoId);
    if (cached && (cached.durationSeconds || cached.channelAvatar || cached.channelName)) {
      await updateVideoMetadataInHistory(videoId, cached);
      enriched++;
      continue;
    }

    inFlight.add(videoId);
    try {
      const video = await api.getVideo(videoId);
      if (video && video.id) {
        await updateVideoMetadataInHistory(videoId, {
          sourceId: ev.sourceId,
          title: video.title || undefined,
          thumbnailUrl: video.thumbnailUrl || undefined,
          channelName: video.channelName || undefined,
          channelId: video.channelId || undefined,
          channelAvatar: video.channelAvatar || undefined,
          durationSeconds: video.durationSeconds || undefined,
          durationText: video.durationSeconds ? formatDurationBadge(video.durationSeconds) : undefined,
          isShort: video.isShort,
        });
        enriched++;
      }
    } catch {
      // Preserve extracted DOM metadata when offline or API lookup fails
    } finally {
      inFlight.delete(videoId);
    }
  }
  return enriched;
}
