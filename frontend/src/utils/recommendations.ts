import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type { ImportedWatchHistorySummary, VideoItem } from '../types';
import {
  getCachedSubscriptions,
  getIDBValue,
  listLocalRecommendationFeedback,
  normalizeScope,
} from './indexedDb';
import { localStore } from './localStore';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'about', 'into',
  'how', 'why', 'what', 'when', 'where', 'best', 'new', 'video', 'official',
  'full', 'part', 'live', 'shorts', 'youtube', 'episode', '2024', '2025', '2026',
]);

export interface UserInterestProfile {
  scope: string;
  hasSignals: boolean;
  categoryWeights: Map<string, number>;
  channelWeights: Map<string, number>;
  topicWeights: Map<string, number>;
  completedVideoIds: Set<string>;
  recentVideoIds: Set<string>;
  hiddenVideoIds: Set<string>;
  hiddenChannelIds: Set<string>;
}

function tokenizeTopic(text?: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !STOP_WORDS.has(tok));
}

function addWeight(map: Map<string, number>, key: string | undefined, amount: number): void {
  const clean = (key || '').trim().toLowerCase();
  if (!clean || amount <= 0) return;
  map.set(clean, (map.get(clean) || 0) + amount);
}

export function normalizeThumbFingerprint(url?: string): string {
  if (!url) return '';
  const ytMatch = /\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//i.exec(url);
  if (ytMatch?.[1]) return `yt:${ytMatch[1]}`;
  return url.trim().toLowerCase().replace(/\?.*$/, '');
}

export function buildUserInterestProfile(userId?: string | null): UserInterestProfile {
  const scope = normalizeScope(userId);
  const categoryWeights = new Map<string, number>();
  const channelWeights = new Map<string, number>();
  const topicWeights = new Map<string, number>();
  const completedVideoIds = new Set<string>();
  const recentVideoIds = new Set<string>();
  const hiddenVideoIds = new Set<string>();
  const hiddenChannelIds = new Set<string>();

  const now = Date.now();
  const history = localStore.listWatchHistory(scope);
  const likes = localStore.listLikedVideos(scope);
  const watchLater = localStore.listWatchLater(scope);
  const searches = localStore.listSearchHistory(scope);
  const subsCache = getCachedSubscriptions(scope);
  const takeoutSummary = ENABLE_YOUTUBE_HISTORY_IMPORT
    ? getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${scope}`)
    : undefined;
  const feedback = listLocalRecommendationFeedback(scope);

  for (const fb of feedback) {
    if (fb.feedbackType === 'not_interested' && fb.videoId) {
      hiddenVideoIds.add(fb.videoId);
    } else if (fb.feedbackType === 'dont_recommend_channel' && fb.channelId) {
      hiddenChannelIds.add(fb.channelId.toLowerCase());
    }
  }

  for (let i = 0; i < history.length && i < 60; i++) {
    const v = history[i];
    const watchedAtMs = v.watchedAt ? Date.parse(v.watchedAt) : now;
    const ageHours = Math.max(0, (now - watchedAtMs) / 3_600_000);
    const recencyFactor = Math.exp(-ageHours / 96);
    const completion = typeof v.completionPercent === 'number' ? v.completionPercent : v.completed ? 100 : 25;
    const engagementWeight = (0.5 + Math.min(1.5, completion / 75)) * (0.4 + 0.6 * recencyFactor);

    if (v.completed || completion >= 88) {
      completedVideoIds.add(v.id);
    }
    if (i < 20) {
      recentVideoIds.add(v.id);
    }

    addWeight(categoryWeights, v.category, engagementWeight * 2.0);
    addWeight(channelWeights, v.channelId || v.channelName, engagementWeight * 2.2);
    for (const tok of tokenizeTopic(v.title)) {
      addWeight(topicWeights, tok, engagementWeight * 0.9);
    }
    for (const tag of v.tags || []) {
      addWeight(topicWeights, tag, engagementWeight * 1.1);
    }
  }

  for (const v of likes.slice(0, 40)) {
    addWeight(categoryWeights, v.category, 2.4);
    addWeight(channelWeights, v.channelId || v.channelName, 2.6);
    for (const tok of tokenizeTopic(v.title)) {
      addWeight(topicWeights, tok, 1.1);
    }
  }

  for (const v of watchLater.slice(0, 30)) {
    addWeight(categoryWeights, v.category, 1.4);
    addWeight(channelWeights, v.channelId || v.channelName, 1.5);
    for (const tok of tokenizeTopic(v.title)) {
      addWeight(topicWeights, tok, 0.8);
    }
  }

  if (subsCache?.channels) {
    for (const ch of subsCache.channels) {
      addWeight(channelWeights, ch.id || ch.name, 3.0);
      addWeight(channelWeights, ch.name, 2.5);
    }
  }

  if (takeoutSummary?.items?.length) {
    for (let i = 0; i < takeoutSummary.items.length && i < 120; i++) {
      const th = takeoutSummary.items[i];
      if (th.videoId) recentVideoIds.add(th.videoId);
      const decay = Math.max(0.3, 1.3 - i * 0.01);
      addWeight(channelWeights, th.channelId || th.channelName, decay * 1.3);
      addWeight(channelWeights, th.channelName, decay * 1.1);
      for (const tok of tokenizeTopic(th.title)) {
        addWeight(topicWeights, tok, decay * 0.65);
      }
    }
  }

  for (let i = 0; i < searches.length && i < 20; i++) {
    const s = searches[i];
    const searchRecency = Math.max(0.35, 1.5 - i * 0.08);
    for (const tok of tokenizeTopic(s.query)) {
      addWeight(topicWeights, tok, searchRecency * 1.8);
    }
  }

  const hasSignals =
    history.length > 0 ||
    likes.length > 0 ||
    searches.length > 0 ||
    watchLater.length > 0 ||
    Boolean(subsCache?.channels?.length) ||
    Boolean(takeoutSummary?.items?.length);

  return {
    scope,
    hasSignals,
    categoryWeights,
    channelWeights,
    topicWeights,
    completedVideoIds,
    recentVideoIds,
    hiddenVideoIds,
    hiddenChannelIds,
  };
}

function scoreCandidate(v: VideoItem, profile: UserInterestProfile, now: number): number {
  let score = 0;

  // 1. User interest & watch/search topic match
  const catKey = (v.category || '').trim().toLowerCase();
  if (catKey) {
    score += Math.min(18, (profile.categoryWeights.get(catKey) || 0) * 2.2);
  }
  const chKey = (v.channelId || v.channelName || '').trim().toLowerCase();
  const chNameKey = (v.channelName || '').trim().toLowerCase();
  score += Math.min(
    20,
    Math.max(profile.channelWeights.get(chKey) || 0, profile.channelWeights.get(chNameKey) || 0) * 2.5
  );

  let topicScore = 0;
  for (const tok of tokenizeTopic(v.title)) {
    topicScore += profile.topicWeights.get(tok) || 0;
  }
  for (const tag of v.tags || []) {
    topicScore += (profile.topicWeights.get(tag.toLowerCase()) || 0) * 1.1;
  }
  score += Math.min(24, topicScore * 1.6);

  // 2. Popularity & engagement ratio
  const views = Math.max(0, v.viewsCount || 0);
  const likes = Math.max(0, v.likesCount || 0);
  if (views > 0) {
    score += Math.min(10, Math.log10(views + 10) * 1.35);
    const likeRatio = likes / Math.max(100, views);
    score += Math.min(4, likeRatio * 60);
  }

  // 3. Freshness boost
  if (v.publishedAt) {
    const pubMs = Date.parse(v.publishedAt);
    if (Number.isFinite(pubMs)) {
      const ageDays = Math.max(0, (now - pubMs) / 86_400_000);
      score += Math.max(0, 12 * Math.exp(-ageDays / 14));
    }
  }

  // 4. Down-rank already watched videos (unless partially watched short gap)
  if (profile.completedVideoIds.has(v.id)) {
    score -= 40;
  } else if (profile.recentVideoIds.has(v.id)) {
    score -= 14;
  }

  return score;
}

/**
 * Filter feedback-hidden entries, deduplicate thumbnails/titles/IDs, and enforce channel & topic diversity.
 */
export function rankAndDiversifyHomeFeed(
  rawItems: VideoItem[],
  profile: UserInterestProfile,
  opts: { rerank?: boolean; maxConsecutiveCategory?: number; maxPerChannelWindow?: number } = {}
): VideoItem[] {
  const { rerank = true, maxConsecutiveCategory = 2, maxPerChannelWindow = 2 } = opts;
  const now = Date.now();

  const seenIds = new Set<string>();
  const seenSourceIds = new Set<string>();
  const seenThumbs = new Set<string>();
  const seenTitles = new Set<string>();
  const filtered: VideoItem[] = [];

  for (const item of rawItems) {
    if (!item?.id || item.sourceType !== 'youtube') continue;
    if (profile.hiddenVideoIds.has(item.id)) continue;
    const chId = (item.channelId || '').toLowerCase();
    const chName = (item.channelName || '').toLowerCase();
    if ((chId && profile.hiddenChannelIds.has(chId)) || (chName && profile.hiddenChannelIds.has(chName))) {
      continue;
    }

    const srcKey = item.sourceId ? item.sourceId.trim() : '';
    const thumbKey = normalizeThumbFingerprint(item.thumbnailUrl);
    const titleKey = (item.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const ytThumbMatch = thumbKey.startsWith('yt:') ? thumbKey.slice(3) : '';
    const shouldCheckThumb = Boolean(thumbKey && (!ytThumbMatch || !srcKey || ytThumbMatch === srcKey));

    if (seenIds.has(item.id)) continue;
    if (srcKey && seenSourceIds.has(srcKey)) continue;
    if (shouldCheckThumb && seenThumbs.has(thumbKey)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;

    seenIds.add(item.id);
    if (srcKey) seenSourceIds.add(srcKey);
    if (shouldCheckThumb) seenThumbs.add(thumbKey);
    if (titleKey) seenTitles.add(titleKey);
    filtered.push(item);
  }

  // Re-score within each slice while preserving discovery balance
  const candidates =
    rerank && profile.hasSignals
      ? filtered
          .map((v, idx) => ({
            v,
            score: scoreCandidate(v, profile, now) - idx * 0.25,
          }))
          .sort((a, b) => b.score - a.score)
          .map((x) => x.v)
      : filtered;

  // Enforce diversity: avoid consecutive videos from same channel or excessive repetition in rolling window
  const result: VideoItem[] = [];
  const deferred: VideoItem[] = [];
  const windowChannelCount = new Map<string, number>();

  for (const v of candidates) {
    const chKey = (v.channelId || v.channelName || '').toLowerCase();
    const catKey = (v.category || '').toLowerCase();
    const lastCh = result.length > 0 ? (result[result.length - 1].channelId || result[result.length - 1].channelName || '').toLowerCase() : '';

    let consecutiveCat = 0;
    if (catKey) {
      for (let i = result.length - 1; i >= 0 && i >= result.length - maxConsecutiveCategory; i--) {
        if ((result[i].category || '').toLowerCase() === catKey) consecutiveCat++;
        else break;
      }
    }

    const chCount = chKey ? windowChannelCount.get(chKey) || 0 : 0;
    const isTopWindow = result.length < 18;
    const violatesChannel = Boolean(chKey) && ((lastCh === chKey) || (isTopWindow && chCount >= maxPerChannelWindow));
    const violatesCategory = consecutiveCat >= maxConsecutiveCategory;

    if (violatesChannel || violatesCategory) {
      deferred.push(v);
      continue;
    }

    result.push(v);
    if (chKey) windowChannelCount.set(chKey, chCount + 1);
  }

  // Re-insert deferred items at the earliest position without adjacent same-channel cards
  for (const v of deferred) {
    const chKey = (v.channelId || v.channelName || '').toLowerCase();
    if (!chKey || result.length < 2) {
      result.push(v);
      continue;
    }
    const lastCh = (result[result.length - 1].channelId || result[result.length - 1].channelName || '').toLowerCase();
    if (lastCh !== chKey) {
      result.push(v);
      continue;
    }
    let inserted = false;
    for (let i = result.length - 1; i >= 1; i--) {
      const prevCh = (result[i - 1].channelId || result[i - 1].channelName || '').toLowerCase();
      const nextCh = (result[i].channelId || result[i].channelName || '').toLowerCase();
      if (prevCh !== chKey && nextCh !== chKey) {
        result.splice(i, 0, v);
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      result.push(v);
    }
  }

  return result;
}
