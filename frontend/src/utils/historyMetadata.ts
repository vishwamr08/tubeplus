import { api } from '../api/client';
import {
  getCachedVideoMetadata,
  updateVideoMetadataInHistory,
  type LocalWatchEvent,
} from './historyDb';
import { formatDurationBadge } from './historyDates';

const inFlight = new Set<string>();
const attemptedMissingFill = new Set<string>();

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
    if (inFlight.has(ev.videoId) || attemptedMissingFill.has(ev.videoId)) continue;
    const needsMeta = !ev.durationSeconds || !ev.channelAvatar || !ev.channelName || !ev.thumbnailUrl;
    if (!needsMeta) continue;
    uniqueTargets.set(ev.videoId, ev);
  }

  const addsMissingField = (
    ev: LocalWatchEvent,
    cand: { durationSeconds?: number; channelAvatar?: string; channelName?: string; thumbnailUrl?: string },
  ) =>
    Boolean(
      (!ev.durationSeconds && cand.durationSeconds) ||
        (!ev.channelAvatar && cand.channelAvatar) ||
        (!ev.channelName && cand.channelName) ||
        (!ev.thumbnailUrl && cand.thumbnailUrl),
    );

  let enriched = 0;
  for (const [videoId, ev] of uniqueTargets) {
    const cached = await getCachedVideoMetadata(videoId);
    if (cached) {
      if (addsMissingField(ev, cached)) {
        await updateVideoMetadataInHistory(videoId, cached);
        enriched++;
      } else {
        attemptedMissingFill.add(videoId);
      }
      continue;
    }

    inFlight.add(videoId);
    attemptedMissingFill.add(videoId);
    try {
      const video = await api.getVideo(videoId);
      if (video && video.id) {
        const meta = {
          sourceId: ev.sourceId,
          title: video.title || undefined,
          thumbnailUrl: video.thumbnailUrl || undefined,
          channelName: video.channelName || undefined,
          channelId: video.channelId || undefined,
          channelAvatar: video.channelAvatar || undefined,
          durationSeconds: video.durationSeconds || undefined,
          durationText: video.durationSeconds ? formatDurationBadge(video.durationSeconds) : undefined,
          isShort: video.isShort,
        };
        if (addsMissingField(ev, meta)) {
          await updateVideoMetadataInHistory(videoId, meta);
          enriched++;
        }
      }
    } catch {
      // Preserve extracted DOM metadata when offline or API lookup fails
    } finally {
      inFlight.delete(videoId);
    }
  }
  return enriched;
}
