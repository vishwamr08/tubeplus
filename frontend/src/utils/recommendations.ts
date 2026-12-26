import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import type { ImportedWatchHistorySummary, VideoItem } from '../types';
import { getCachedHistoryPersonalization } from './historyDb';
import {
  getCachedSubscriptions,
  getIDBValue,
  listLocalRecommendationFeedback,
  normalizeScope,
  setIDBValue,
} from './indexedDb';
import { localStore } from './localStore';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'about', 'into',
  'how', 'why', 'what', 'when', 'where', 'best', 'new', 'video', 'videos', 'official',
  'full', 'part', 'live', 'shorts', 'short', 'youtube', 'episode', 'watch', 'watched',
  '2023', '2024', '2025', '2026',
]);

const TOPIC_CLUSTERS: Record<string, string[]> = {
  programming: ['coding', 'software', 'developer', 'engineering', 'algorithm', 'backend', 'frontend', 'golang', 'python', 'javascript', 'typescript', 'react', 'rust', 'java', 'cpp', 'api', 'database', 'docker', 'kubernetes', 'git', 'linux', 'systems'],
  coding: ['programming', 'software', 'developer', 'code', 'algorithm', 'python', 'javascript', 'typescript', 'golang', 'rust'],
  golang: ['programming', 'backend', 'concurrency', 'microservices', 'systems', 'api', 'software', 'docker', 'kubernetes'],
  python: ['programming', 'coding', 'django', 'flask', 'fastapi', 'machine', 'learning', 'data', 'science', 'automation'],
  javascript: ['typescript', 'react', 'nodejs', 'frontend', 'webdev', 'programming', 'coding', 'css', 'html'],
  typescript: ['javascript', 'react', 'nodejs', 'frontend', 'webdev', 'programming', 'coding'],
  react: ['javascript', 'typescript', 'frontend', 'nextjs', 'webdev', 'hooks', 'programming'],
  kubernetes: ['docker', 'devops', 'cloud', 'microservices', 'linux', 'programming', 'systems'],
  docker: ['kubernetes', 'devops', 'containers', 'cloud', 'linux', 'backend'],
  education: ['tutorial', 'course', 'lecture', 'explained', 'learning', 'science', 'physics', 'math', 'mathematics', 'history', 'biology', 'chemistry', 'documentary', 'university', 'academy', 'guide', 'lesson'],
  tutorial: ['guide', 'course', 'education', 'learn', 'learning', 'walkthrough', 'lesson', 'explained'],
  science: ['physics', 'space', 'astronomy', 'biology', 'chemistry', 'math', 'education', 'documentary', 'quantum', 'research', 'explained'],
  physics: ['science', 'quantum', 'space', 'astronomy', 'math', 'education', 'explained'],
  technology: ['tech', 'software', 'hardware', 'ai', 'programming', 'computer', 'engineering', 'gadgets', 'linux'],
  gaming: ['gameplay', 'esports', 'walkthrough', 'review', 'minecraft', 'speedrun', 'gamer'],
  music: ['song', 'album', 'concert', 'guitar', 'piano', 'audio', 'mix', 'acoustic', 'beats'],
  finance: ['investing', 'stocks', 'economics', 'market', 'money', 'business', 'crypto'],
  fitness: ['workout', 'training', 'health', 'exercise', 'gym', 'running', 'nutrition'],
  cooking: ['recipe', 'food', 'kitchen', 'baking', 'chef', 'meal'],
};

const SHORT_HASHTAG_RE = /#shorts?\b/i;
const MAX_SHOWN_IDS = 300;
const SHOWN_TTL_MS = 24 * 60 * 60 * 1000;

export interface RecommendationWeights {
  likedSimilarity: number;   // 0.30
  historySimilarity: number; // 0.25
  preferredChannels: number; // 0.15
  topicCategory: number;     // 0.15
  recentBehavior: number;    // 0.10
  freshness: number;         // 0.05
}

export const DEFAULT_RECOMMENDATION_WEIGHTS: RecommendationWeights = {
  historySimilarity: 0.30,
  preferredChannels: 0.25,
  likedSimilarity: 0.20,
  recentBehavior: 0.15,
  topicCategory: 0.10,
  freshness: 0.00,
};

export interface ScoreBreakdown {
  likedSimilarity: number;
  historySimilarity: number;
  preferredChannels: number;
  topicCategory: number;
  recentBehavior: number;
  freshness: number;
  total: number;
}

export interface UserInterestProfile {
  scope: string;
  hasSignals: boolean;
  hasLiked: boolean;
  hasHistory: boolean;
  hasChannels: boolean;
  hasTopics: boolean;
  hasRecent: boolean;
  categoryWeights: Map<string, number>;
  channelWeights: Map<string, number>;
  channelNameWeights: Map<string, number>;
  subscribedChannelIds: Set<string>;
  likedTokens: Map<string, number>;
  likedCategories: Map<string, number>;
  likedChannelIds: Map<string, number>;
  likedChannelNames: Map<string, number>;
  historyTokens: Map<string, number>;
  historyCategories: Map<string, number>;
  historyChannelIds: Map<string, number>;
  historyChannelNames: Map<string, number>;
  recentTokens: Map<string, number>;
  recentChannelIds: Map<string, number>;
  recentCategories: Map<string, number>;
  recentTopVideo: VideoItem | null;
  topicWeights: Map<string, number>;
  skippedTopicPenalties: Map<string, number>;
  completedVideoIds: Set<string>;
  unfinishedVideos: VideoItem[];
  recentVideoIds: Set<string>;
  importedVideoIds: Set<string>;
  hiddenVideoIds: Set<string>;
  hiddenChannelIds: Set<string>;
  normalizedWeights: RecommendationWeights;
}

export interface HomeFeedSections {
  continueWatching: VideoItem[];
  fromChannels: VideoItem[];
  becauseYouWatched: { anchorTitle: string; items: VideoItem[] } | null;
  basedOnLikes: VideoItem[];
  recommended: VideoItem[];
}

interface ShownEntry {
  id: string;
  at: number;
}

/**
 * Authoritative Shorts classification matching backend `models.IsShortVideo`.
 * Never classifies every short-duration video as a Short on duration alone.
 */
export function hasShortsMetadata(v?: Partial<VideoItem> | null): boolean {
  if (!v || v.isLive) return false;
  if ((v.category || '').trim().toLowerCase() === 'shorts') return true;
  if (v.sourceUrl && v.sourceUrl.toLowerCase().includes('/shorts/')) return true;
  if (Array.isArray(v.tags)) {
    for (const tag of v.tags) {
      const clean = (tag || '').trim().toLowerCase().replace(/^#/, '');
      if (clean === 'shorts' || clean === 'short' || clean === 'youtubeshorts') {
        return true;
      }
    }
  }
  if (SHORT_HASHTAG_RE.test(v.title || '') || SHORT_HASHTAG_RE.test(v.description || '')) {
    return true;
  }
  return false;
}

export function isShortVideo(v?: Partial<VideoItem> | null): boolean {
  if (!v || v.isLive) return false;
  if (v.isShort) return true;
  if ((v.category || '').trim().toLowerCase() === 'shorts') return true;
  if (v.sourceUrl && v.sourceUrl.toLowerCase().includes('/shorts/')) return true;
  const dur = Number(v.durationSeconds || 0);
  if (hasShortsMetadata(v) && (dur === 0 || dur <= 180)) return true;
  return false;
}

export function isValidPlayableVideo(v?: Partial<VideoItem> | null): boolean {
  if (!v || !v.id || !v.id.trim()) return false;
  const title = (v.title || '').trim();
  if (!title || title.toLowerCase() === 'deleted video' || title.toLowerCase() === 'private video') {
    return false;
  }
  const avail = (v.availabilityStatus || '').trim().toLowerCase();
  if (avail === 'private' || avail === 'deleted' || avail === 'unavailable' || avail === 'blocked') {
    return false;
  }
  const thumb = (v.thumbnailUrl || '').trim();
  if (!thumb) return false;
  if (!thumb.startsWith('http://') && !thumb.startsWith('https://') && !thumb.startsWith('/')) {
    return false;
  }
  return true;
}

function extractVideoText(v: Pick<VideoItem, 'title' | 'description' | 'tags'>): string {
  const title = (v.title || '').trim();
  const desc = (v.description || '').trim().slice(0, 240);
  let out = title;
  if (desc && desc.toLowerCase() !== title.toLowerCase()) {
    out += ' ' + desc;
  }
  if (Array.isArray(v.tags) && v.tags.length > 0) {
    out += ' ' + v.tags.join(' ');
  }
  return out;
}

function tokenizeTopic(text?: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const raw = text
    .toLowerCase()
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .split(/[^a-z0-9]+/);
  const out: string[] = [];
  for (const tok of raw) {
    const keep =
      tok.length >= 3 ||
      tok === 'go' ||
      tok === 'ai' ||
      tok === 'ml' ||
      tok === 'js' ||
      tok === 'ts' ||
      tok === 'db' ||
      tok === 'os' ||
      tok === 'ui' ||
      tok === 'ux';
    if (keep && !STOP_WORDS.has(tok) && !seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

function addWeight(map: Map<string, number>, key: string | undefined, amount: number): void {
  const clean = (key || '').trim().toLowerCase();
  if (!clean || amount <= 0) return;
  map.set(clean, (map.get(clean) || 0) + amount);
}

function addTokenWithExpansion(map: Map<string, number>, tok: string, amount: number): void {
  addWeight(map, tok, amount);
  const related = TOPIC_CLUSTERS[tok];
  if (related) {
    const relAmt = amount * 0.35;
    for (const r of related) {
      addWeight(map, r, relAmt);
    }
  }
}

export function normalizeThumbFingerprint(url?: string): string {
  if (!url) return '';
  const ytMatch = /\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//i.exec(url);
  if (ytMatch?.[1]) return `yt:${ytMatch[1]}`;
  return url.trim().toLowerCase().replace(/\?.*$/, '');
}

export function normalizeWeights(
  base: RecommendationWeights,
  flags: { hasLiked: boolean; hasHistory: boolean; hasChannels: boolean; hasTopics: boolean; hasRecent: boolean }
): RecommendationWeights {
  let total = base.freshness;
  if (flags.hasLiked) total += base.likedSimilarity;
  if (flags.hasHistory) total += base.historySimilarity;
  if (flags.hasChannels) total += base.preferredChannels;
  if (flags.hasTopics) total += base.topicCategory;
  if (flags.hasRecent) total += base.recentBehavior;
  if (total <= 0) return { ...base };
  return {
    likedSimilarity: flags.hasLiked ? base.likedSimilarity / total : 0,
    historySimilarity: flags.hasHistory ? base.historySimilarity / total : 0,
    preferredChannels: flags.hasChannels ? base.preferredChannels / total : 0,
    topicCategory: flags.hasTopics ? base.topicCategory / total : 0,
    recentBehavior: flags.hasRecent ? base.recentBehavior / total : 0,
    freshness: base.freshness / total,
  };
}

// Persistent per-user, per-pipeline shown video tracking inside existing IndexedDB store (no duplicate DB).
function shownStorageKey(userId: string | null | undefined, pipeline: 'normal' | 'shorts'): string {
  const scope = normalizeScope(userId);
  return pipeline === 'shorts' ? `shown_shorts::${scope}` : `shown_recs::${scope}`;
}

export function getShownVideoIds(userId?: string | null, pipeline: 'normal' | 'shorts' = 'normal'): string[] {
  const raw = getIDBValue<ShownEntry[]>(shownStorageKey(userId, pipeline)) || [];
  const cutoff = Date.now() - SHOWN_TTL_MS;
  return raw.filter((e) => e && e.id && e.at >= cutoff).map((e) => e.id);
}

export function recordShownVideos(
  userId: string | null | undefined,
  videoIds: string[],
  pipeline: 'normal' | 'shorts' = 'normal'
): void {
  if (!videoIds.length) return;
  const key = shownStorageKey(userId, pipeline);
  const now = Date.now();
  const cutoff = now - SHOWN_TTL_MS;
  const existing = (getIDBValue<ShownEntry[]>(key) || []).filter((e) => e && e.id && e.at >= cutoff);
  const seen = new Set(existing.map((e) => e.id));
  for (const id of videoIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    existing.push({ id, at: now });
  }
  const bounded = existing.length > MAX_SHOWN_IDS ? existing.slice(existing.length - MAX_SHOWN_IDS) : existing;
  setIDBValue(key, bounded);
}

export function clearShownVideos(userId?: string | null, pipeline: 'normal' | 'shorts' = 'normal'): void {
  setIDBValue(shownStorageKey(userId, pipeline), []);
}

// Per-user, per-pipeline skipped topic counters stored separately so Shorts skips never pollute normal Home feed ranking.
function skippedTopicsKey(userId?: string | null, shortsOnly = false): string {
  const scope = normalizeScope(userId);
  return shortsOnly ? `skipped_shorts_topics::${scope}` : `skipped_topics::${scope}`;
}

export function recordSkippedTopic(topic: string, userId?: string | null, shortsOnly = false): void {
  const tokens = tokenizeTopic(topic);
  if (tokens.length === 0) return;
  const key = skippedTopicsKey(userId, shortsOnly);
  const map = { ...(getIDBValue<Record<string, number>>(key) || {}) };
  for (const tok of tokens) {
    map[tok] = Math.min(10, (map[tok] || 0) + 1);
  }
  setIDBValue(key, map);
}

export function recordSkippedShortTopic(topic: string, userId?: string | null): void {
  recordSkippedTopic(topic, userId, true);
}

export function buildUserInterestProfile(
  userId?: string | null,
  opts: { shortsOnly?: boolean; weights?: RecommendationWeights } = {}
): UserInterestProfile {
  const { shortsOnly = false, weights = DEFAULT_RECOMMENDATION_WEIGHTS } = opts;
  const scope = normalizeScope(userId);

  const categoryWeights = new Map<string, number>();
  const channelWeights = new Map<string, number>();
  const channelNameWeights = new Map<string, number>();
  const subscribedChannelIds = new Set<string>();
  const likedTokens = new Map<string, number>();
  const likedCategories = new Map<string, number>();
  const likedChannelIds = new Map<string, number>();
  const likedChannelNames = new Map<string, number>();
  const historyTokens = new Map<string, number>();
  const historyCategories = new Map<string, number>();
  const historyChannelIds = new Map<string, number>();
  const historyChannelNames = new Map<string, number>();
  const recentTokens = new Map<string, number>();
  const recentChannelIds = new Map<string, number>();
  const recentCategories = new Map<string, number>();
  const topicWeights = new Map<string, number>();
  const skippedTopicPenalties = new Map<string, number>();
  const completedVideoIds = new Set<string>();
  const unfinishedVideos: VideoItem[] = [];
  const recentVideoIds = new Set<string>();
  const importedVideoIds = new Set<string>();
  const hiddenVideoIds = new Set<string>();
  const hiddenChannelIds = new Set<string>();
  let recentTopVideo: VideoItem | null = null;

  const now = Date.now();
  const matchPipeline = (v: VideoItem) => (shortsOnly ? isShortVideo(v) : !isShortVideo(v));

  const history = localStore.listWatchHistory(scope).filter(matchPipeline);
  const localLikes = localStore.listLikedVideos(scope).filter(matchPipeline);
  const ytLikedCache = getIDBValue<{ items?: VideoItem[] }>(`ytLikedCache::${scope}`);
  const ytLikes = (ytLikedCache?.items || []).filter(matchPipeline);
  const seenLikeIds = new Set<string>();
  const likes: VideoItem[] = [];
  for (const lv of [...localLikes, ...ytLikes]) {
    if (!lv?.id || seenLikeIds.has(lv.id)) continue;
    seenLikeIds.add(lv.id);
    likes.push(lv);
  }
  const watchLater = localStore.listWatchLater(scope).filter(matchPipeline);
  const searches = localStore.listSearchHistory(scope);
  const subsCache = getCachedSubscriptions(scope);
  const takeoutSummary = !shortsOnly && ENABLE_YOUTUBE_HISTORY_IMPORT
    ? getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${scope}`)
    : undefined;
  const v2HistorySnap = getCachedHistoryPersonalization(scope === 'guest' ? 'guest' : `acct_${scope}`);
  const v2Events = v2HistorySnap ? (shortsOnly ? v2HistorySnap.shortEvents : v2HistorySnap.normalEvents) : [];
  const feedback = listLocalRecommendationFeedback(scope);
  const persistedSkips = getIDBValue<Record<string, number>>(skippedTopicsKey(scope, shortsOnly)) || {};

  for (const [tok, count] of Object.entries(persistedSkips)) {
    if (count > 0) addWeight(skippedTopicPenalties, tok, count * 0.18);
  }

  for (const fb of feedback) {
    if (fb.feedbackType === 'not_interested' && fb.videoId) {
      hiddenVideoIds.add(fb.videoId);
    } else if (fb.feedbackType === 'dont_recommend_channel' && fb.channelId) {
      hiddenChannelIds.add(fb.channelId.toLowerCase());
    }
  }

  // 1. Liked videos
  for (let i = 0; i < likes.length && i < 60; i++) {
    const v = likes[i];
    const recency = Math.max(0.45, 1.0 - i * 0.015);
    const w = 1.4 * recency;
    const cat = (v.category || '').trim().toLowerCase();
    if (cat && cat !== 'trending') {
      addWeight(likedCategories, cat, w);
      addWeight(categoryWeights, cat, w * 1.4);
    }
    addWeight(likedChannelIds, v.channelId, w);
    addWeight(channelWeights, v.channelId, w * 2.2);
    addWeight(likedChannelNames, v.channelName, w);
    addWeight(channelNameWeights, v.channelName, w * 1.8);
    for (const tok of tokenizeTopic(extractVideoText(v))) {
      addTokenWithExpansion(likedTokens, tok, w);
      addTokenWithExpansion(topicWeights, tok, w * 1.2);
    }
  }

  // 2. Local watch history (with completion & skip detection)
  for (let i = 0; i < history.length && i < 80; i++) {
    const v = history[i];
    const watchedAtMs = v.watchedAt ? Date.parse(v.watchedAt) : now;
    const ageDays = Number.isFinite(watchedAtMs) ? Math.max(0, (now - watchedAtMs) / 86_400_000) : 0;
    const recency = Math.max(0.25, Math.exp(-ageDays / 14));
    const completion = typeof v.completionPercent === 'number' ? v.completionPercent : v.completed ? 100 : 25;
    const isCompleted = Boolean(v.completed || completion >= 85);
    const isSkipped = !isCompleted && completion > 0 && completion < 10 && (v.durationSeconds || 0) >= 60;

    if (isCompleted) {
      completedVideoIds.add(v.id);
    } else if (completion >= 5 && completion < 85 && isValidPlayableVideo(v) && !shortsOnly) {
      unfinishedVideos.push(v);
    }
    if (i < 25) {
      recentVideoIds.add(v.id);
    }

    if (isSkipped || v.dislikedByMe) {
      for (const tok of tokenizeTopic(extractVideoText(v))) {
        addWeight(skippedTopicPenalties, tok, v.dislikedByMe ? 0.35 : 0.22);
      }
      addWeight(skippedTopicPenalties, v.category, v.dislikedByMe ? 0.2 : 0.12);
      continue;
    }

    const engMult = isCompleted || completion >= 80 || (v.watchDurationSeconds || 0) >= 180 ? 1.8 : completion >= 35 ? 1.25 : 1.0;
    const prevChCount = v.channelId ? (historyChannelIds.get(v.channelId.trim().toLowerCase()) || 0) : 0;
    const repeatBoost = prevChCount > 0 ? Math.min(1.6, 1 + 0.12 * prevChCount) : 1;
    const w = engMult * recency * repeatBoost;
    const cat = (v.category || '').trim().toLowerCase();
    if (cat && cat !== 'trending') {
      addWeight(historyCategories, cat, w);
      addWeight(categoryWeights, cat, w * 1.1);
    }
    addWeight(historyChannelIds, v.channelId, w);
    addWeight(channelWeights, v.channelId, w * 1.8);
    addWeight(historyChannelNames, v.channelName, w);
    addWeight(channelNameWeights, v.channelName, w * 1.4);
    for (const tok of tokenizeTopic(extractVideoText(v))) {
      addTokenWithExpansion(historyTokens, tok, w);
      addTokenWithExpansion(topicWeights, tok, w * 0.95);
    }

    if (i < 10 && engMult >= 1.0) {
      if (!recentTopVideo && v.title?.trim()) recentTopVideo = v;
      const rw = Math.max(0.4, 1.3 - i * 0.1) * engMult;
      if (cat && cat !== 'trending') addWeight(recentCategories, cat, rw);
      addWeight(recentChannelIds, v.channelId, rw);
      for (const tok of tokenizeTopic(extractVideoText(v))) {
        addTokenWithExpansion(recentTokens, tok, rw);
      }
    }
  }

  // 3. Watch later
  for (const v of watchLater.slice(0, 30)) {
    const cat = (v.category || '').trim().toLowerCase();
    if (cat && cat !== 'trending') addWeight(categoryWeights, cat, 0.9);
    addWeight(channelWeights, v.channelId, 1.1);
    for (const tok of tokenizeTopic(v.title)) {
      addTokenWithExpansion(topicWeights, tok, 0.7);
    }
  }

  // 4. Subscriptions
  if (subsCache?.channels) {
    for (const ch of subsCache.channels) {
      if (ch.id) {
        subscribedChannelIds.add(ch.id.toLowerCase());
        addWeight(channelWeights, ch.id, 5.0);
      }
      if (ch.name) {
        addWeight(channelNameWeights, ch.name, 2.5);
      }
    }
  }

  // 5. Imported YouTube watch history (normal pipeline only)
  if (takeoutSummary?.items?.length) {
    for (let i = 0; i < takeoutSummary.items.length && i < 150; i++) {
      const th = takeoutSummary.items[i];
      if (th.videoId) importedVideoIds.add(th.videoId);
      const decay = Math.max(0.2, 1.0 - i * 0.006);
      const w = 0.9 * decay;
      addWeight(historyChannelIds, th.channelId, w);
      addWeight(channelWeights, th.channelId, w * 1.3);
      addWeight(historyChannelNames, th.channelName, w);
      addWeight(channelNameWeights, th.channelName, w * 1.15);
      for (const tok of tokenizeTopic(th.title)) {
        addTokenWithExpansion(historyTokens, tok, w * 0.85);
        addTokenWithExpansion(topicWeights, tok, w * 0.7);
      }
      if (i < 8) {
        const rw = Math.max(0.3, 0.9 - i * 0.08);
        for (const tok of tokenizeTopic(th.title)) {
          addTokenWithExpansion(recentTokens, tok, rw * 0.7);
        }
      }
    }
  }

  // 5b. Recovered & locally tracked watch history from tubeplus_watch_history_v2 (strictly Shorts-separated)
  if (v2Events.length > 0) {
    const seenV2 = new Set<string>();
    for (let i = 0; i < v2Events.length && i < 150; i++) {
      const ev = v2Events[i];
      if (!ev.videoId || ev.availability !== 'available') continue;
      if (seenV2.has(ev.videoId)) continue;
      seenV2.add(ev.videoId);
      importedVideoIds.add(ev.videoId);
      const ageDays = ev.watchedAtMs > 0 ? Math.max(0, (now - ev.watchedAtMs) / 86_400_000) : 30;
      const recency = Math.max(0.25, Math.exp(-ageDays / 21));
      const engMult = ev.completed || (ev.completionPercent || 0) >= 80 ? 1.6 : ev.source === 'tubeplus' ? 1.2 : 1.0;
      const w = engMult * recency;
      addWeight(historyChannelIds, ev.channelId, w);
      addWeight(channelWeights, ev.channelId, w * 1.45);
      addWeight(historyChannelNames, ev.channelName, w);
      addWeight(channelNameWeights, ev.channelName, w * 1.25);
      for (const tok of tokenizeTopic(ev.title)) {
        addTokenWithExpansion(historyTokens, tok, w * 0.9);
        addTokenWithExpansion(topicWeights, tok, w * 0.8);
      }
      if (i < 8) {
        if (!recentTopVideo && ev.title?.trim() && !ev.title.startsWith('[')) {
          recentTopVideo = {
            id: ev.videoId,
            sourceType: ev.videoId.startsWith('own_') ? 'own' : 'youtube',
            sourceId: ev.sourceId,
            title: ev.title,
            description: '',
            thumbnailUrl: ev.thumbnailUrl,
            durationSeconds: ev.durationSeconds,
            viewsCount: 0,
            likesCount: 0,
            publishedAt: ev.watchedAt || new Date().toISOString(),
            channelId: ev.channelId,
            channelName: ev.channelName,
            channelAvatar: ev.channelAvatar,
            category: '',
            isShort: Boolean(ev.isShort),
            downloadable: false,
            status: 'ready',
          };
        }
        const rw = Math.max(0.3, 1.0 - i * 0.08) * recency;
        for (const tok of tokenizeTopic(ev.title)) {
          addTokenWithExpansion(recentTokens, tok, rw * 0.75);
        }
      }
    }
  }

  // 6. Search history
  for (let i = 0; i < searches.length && i < 20; i++) {
    const s = searches[i];
    const sw = Math.max(0.4, 1.5 - i * 0.12);
    for (const tok of tokenizeTopic(s.query)) {
      addTokenWithExpansion(topicWeights, tok, sw * 1.2);
      addTokenWithExpansion(recentTokens, tok, sw * 0.9);
    }
  }

  const hasLiked = likedTokens.size > 0 || likedCategories.size > 0 || likedChannelIds.size > 0 || likedChannelNames.size > 0;
  const hasHistory = historyTokens.size > 0 || historyCategories.size > 0 || historyChannelIds.size > 0 || historyChannelNames.size > 0;
  const hasChannels = channelWeights.size > 0 || channelNameWeights.size > 0 || subscribedChannelIds.size > 0;
  const hasTopics = topicWeights.size > 0 || categoryWeights.size > 0;
  const hasRecent = recentTokens.size > 0 || recentChannelIds.size > 0 || recentCategories.size > 0;
  const hasSignals = hasLiked || hasHistory || hasChannels || hasTopics || hasRecent;

  return {
    scope,
    hasSignals,
    hasLiked,
    hasHistory,
    hasChannels,
    hasTopics,
    hasRecent,
    categoryWeights,
    channelWeights,
    channelNameWeights,
    subscribedChannelIds,
    likedTokens,
    likedCategories,
    likedChannelIds,
    likedChannelNames,
    historyTokens,
    historyCategories,
    historyChannelIds,
    historyChannelNames,
    recentTokens,
    recentChannelIds,
    recentCategories,
    recentTopVideo,
    topicWeights,
    skippedTopicPenalties,
    completedVideoIds,
    unfinishedVideos: unfinishedVideos.slice(0, 12),
    recentVideoIds,
    importedVideoIds,
    hiddenVideoIds,
    hiddenChannelIds,
    normalizedWeights: normalizeWeights(weights, { hasLiked, hasHistory, hasChannels, hasTopics, hasRecent }),
  };
}

export function buildShortsInterestProfile(userId?: string | null): UserInterestProfile {
  return buildUserInterestProfile(userId, { shortsOnly: true });
}

function tokenOverlap(tokens: string[], weights: Map<string, number>): number {
  if (tokens.length === 0 || weights.size === 0) return 0;
  let sum = 0;
  for (const tok of tokens) {
    sum += weights.get(tok) || 0;
  }
  if (sum <= 0) return 0;
  return Math.min(1, sum / (sum + 2.8));
}

export function scoreCandidateWithBreakdown(
  v: VideoItem,
  profile: UserInterestProfile,
  now = Date.now()
): ScoreBreakdown {
  const toks = tokenizeTopic(extractVideoText(v));
  const cat = (v.category || '').trim().toLowerCase();
  const cid = (v.channelId || '').trim().toLowerCase();
  const cname = (v.channelName || '').trim().toLowerCase();

  // 1. Liked similarity
  const likedTok = tokenOverlap(toks, profile.likedTokens);
  const likedCatVal = cat && cat !== 'trending' ? profile.likedCategories.get(cat) || 0 : 0;
  const likedCat = likedCatVal > 0 ? Math.min(1, likedCatVal / (likedCatVal + 1.5)) : 0;
  const likedChVal = Math.max(cid ? profile.likedChannelIds.get(cid) || 0 : 0, cname ? profile.likedChannelNames.get(cname) || 0 : 0);
  const likedCh = likedChVal > 0 ? Math.min(1, likedChVal / (likedChVal + 1.0)) : 0;
  const likedSim = Math.min(1, likedTok * 0.50 + likedCat * 0.25 + likedCh * 0.40);

  // 2. History similarity
  const histTok = tokenOverlap(toks, profile.historyTokens);
  const histCatVal = cat && cat !== 'trending' ? profile.historyCategories.get(cat) || 0 : 0;
  const histCat = histCatVal > 0 ? Math.min(1, histCatVal / (histCatVal + 1.8)) : 0;
  const histChVal = Math.max(cid ? profile.historyChannelIds.get(cid) || 0 : 0, cname ? profile.historyChannelNames.get(cname) || 0 : 0);
  const histCh = histChVal > 0 ? Math.min(1, histChVal / (histChVal + 1.2)) : 0;
  const histSim = Math.min(1, histTok * 0.50 + histCat * 0.25 + histCh * 0.35);

  // 3. Preferred channels
  let chanScore = cid && profile.subscribedChannelIds.has(cid) ? 0.65 : 0;
  const cw = cid ? profile.channelWeights.get(cid) || 0 : 0;
  const cnw = cname ? profile.channelNameWeights.get(cname) || 0 : 0;
  if (cw > 0) chanScore += Math.min(0.55, (cw / (cw + 2.5)) * 0.55);
  else if (cnw > 0) chanScore += Math.min(0.45, (cnw / (cnw + 2.5)) * 0.45);
  chanScore = Math.min(1, chanScore);

  // 4. Topic / category preferences
  const topicSim = tokenOverlap(toks, profile.topicWeights);
  const catVal = cat && cat !== 'trending' ? profile.categoryWeights.get(cat) || 0 : 0;
  const catSim = catVal > 0 ? Math.min(1, catVal / (catVal + 2.0)) : 0;
  const topicCat = Math.min(1, topicSim * 0.65 + catSim * 0.35);

  // 5. Recent viewing behaviour
  const recentTok = tokenOverlap(toks, profile.recentTokens);
  const recentChVal = cid ? profile.recentChannelIds.get(cid) || 0 : 0;
  const recentCh = recentChVal > 0 ? Math.min(1, recentChVal / (recentChVal + 1.5)) : 0;
  const recentCatVal = cat && cat !== 'trending' ? profile.recentCategories.get(cat) || 0 : 0;
  const recentCat = recentCatVal > 0 ? Math.min(1, recentCatVal / (recentCatVal + 1.5)) : 0;
  const recentBeh = Math.min(1, recentTok * 0.55 + recentCh * 0.30 + recentCat * 0.25);

  // 6. Freshness
  let fresh = 0.15;
  if (v.publishedAt) {
    const pubMs = Date.parse(v.publishedAt);
    if (Number.isFinite(pubMs)) {
      const ageDays = Math.max(0, (now - pubMs) / 86_400_000);
      fresh = Math.exp(-ageDays / 14);
    }
  }

  const w = profile.normalizedWeights;
  const bd: ScoreBreakdown = {
    likedSimilarity: likedSim * w.likedSimilarity * 100,
    historySimilarity: histSim * w.historySimilarity * 100,
    preferredChannels: chanScore * w.preferredChannels * 100,
    topicCategory: topicCat * w.topicCategory * 100,
    recentBehavior: recentBeh * w.recentBehavior * 100,
    freshness: fresh * w.freshness * 100,
    total: 0,
  };
  let total =
    bd.likedSimilarity +
    bd.historySimilarity +
    bd.preferredChannels +
    bd.topicCategory +
    bd.recentBehavior +
    bd.freshness;

  const relevant = likedSim > 0.05 || histSim > 0.05 || chanScore > 0.05 || topicCat > 0.05 || recentBeh > 0.05;
  if (w.freshness === 0 && relevant) {
    const freshBoost = fresh * 6.0;
    bd.freshness = freshBoost;
    total += freshBoost;
  }

  // Apply skipped topic penalty
  let skipPen = 0;
  for (const tok of toks) skipPen += profile.skippedTopicPenalties.get(tok) || 0;
  if (cat) skipPen += profile.skippedTopicPenalties.get(cat) || 0;
  if (skipPen > 0) {
    total *= Math.max(0.25, 1 - Math.min(0.75, skipPen));
  }

  // Quality tiebreaker only when relevant
  if (relevant && (v.viewsCount || 0) > 0) {
    total += Math.min(2.5, Math.log10((v.viewsCount || 0) + 1) * 0.32);
  }

  if (v.dislikedByMe) {
    total -= 120;
  }

  // Penalize already completed/watched videos
  if (profile.completedVideoIds.has(v.id)) {
    total -= 55;
  } else if (profile.importedVideoIds.has(v.id)) {
    total -= 35;
  } else if (profile.recentVideoIds.has(v.id)) {
    const isUnfinished = profile.unfinishedVideos.some((u) => u.id === v.id);
    total -= isUnfinished ? 4 : 18;
  }

  bd.total = total;
  return bd;
}

/**
 * Filter feedback-hidden entries, strictly remove Shorts (unless shortsOnly=true),
 * validate playable metadata & thumbnails, deduplicate, score, and enforce diversity.
 */
export function rankAndDiversifyHomeFeed(
  rawItems: VideoItem[],
  profile: UserInterestProfile,
  opts: { rerank?: boolean; maxConsecutiveCategory?: number; maxPerChannelWindow?: number; shortsOnly?: boolean } = {}
): VideoItem[] {
  const { rerank = true, maxConsecutiveCategory = 2, maxPerChannelWindow = 2, shortsOnly = false } = opts;
  const now = Date.now();

  const seenIds = new Set<string>();
  const seenSourceIds = new Set<string>();
  const seenThumbs = new Set<string>();
  const seenTitles = new Set<string>();
  const filtered: VideoItem[] = [];

  for (const item of rawItems) {
    if (!isValidPlayableVideo(item)) continue;
    if (item.sourceType !== 'youtube') continue;
    if (!shortsOnly && isShortVideo(item)) continue;
    if (shortsOnly && !isShortVideo(item)) continue;
    if (item.dislikedByMe) continue;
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

  const candidates =
    rerank && profile.hasSignals
      ? filtered
          .map((v, idx) => ({
            v,
            score: scoreCandidateWithBreakdown(v, profile, now).total - idx * 0.15,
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
    const violatesChannel = Boolean(chKey) && (lastCh === chKey || (isTopWindow && chCount >= maxPerChannelWindow));
    const violatesCategory = consecutiveCat >= maxConsecutiveCategory;

    if (violatesChannel || violatesCategory) {
      deferred.push(v);
      continue;
    }

    result.push(v);
    if (chKey) windowChannelCount.set(chKey, chCount + 1);
  }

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
    if (!inserted) result.push(v);
  }

  return result;
}

/**
 * Organizes ranked non-Short Home Feed videos into clean, conditional YouTube-style sections.
 * Videos are placed without duplication across sections.
 */
export function buildHomeFeedSections(
  videos: VideoItem[],
  profile: UserInterestProfile
): HomeFeedSections {
  const used = new Set<string>();
  const continueWatching: VideoItem[] = [];
  for (const uv of profile.unfinishedVideos) {
    if (isShortVideo(uv) || !isValidPlayableVideo(uv) || profile.hiddenVideoIds.has(uv.id)) continue;
    if (used.has(uv.id)) continue;
    used.add(uv.id);
    continueWatching.push({ ...uv, personalizedReason: 'Continue watching' });
    if (continueWatching.length >= 6) break;
  }

  if (!profile.hasSignals) {
    return {
      continueWatching,
      fromChannels: [],
      becauseYouWatched: null,
      basedOnLikes: [],
      recommended: videos.filter((v) => !used.has(v.id)),
    };
  }

  const fromChannels: VideoItem[] = [];
  const basedOnLikes: VideoItem[] = [];
  const becauseItems: VideoItem[] = [];
  const recommended: VideoItem[] = [];

  for (const v of videos) {
    if (used.has(v.id)) continue;
    const reason = (v.personalizedReason || '').toLowerCase();
    const cid = (v.channelId || '').toLowerCase();
    const isSubOrWatchedCh =
      cid && (profile.subscribedChannelIds.has(cid) || (profile.channelWeights.get(cid) || 0) >= 2.0);

    if (fromChannels.length < 4 && (isSubOrWatchedCh || reason.includes('subscription') || reason.includes('channels you watch'))) {
      used.add(v.id);
      fromChannels.push(v);
    } else if (basedOnLikes.length < 4 && reason.includes('liked')) {
      used.add(v.id);
      basedOnLikes.push(v);
    } else if (becauseItems.length < 4 && profile.recentTopVideo && (reason.includes('because you watched') || reason.includes('watch history'))) {
      used.add(v.id);
      becauseItems.push(v);
    } else {
      recommended.push(v);
    }
  }

  // Only surface specialized shelves when they have at least 2 relevant items so the page stays crisp.
  if (fromChannels.length < 2) {
    recommended.unshift(...fromChannels);
    fromChannels.length = 0;
  }
  if (basedOnLikes.length < 2) {
    recommended.unshift(...basedOnLikes);
    basedOnLikes.length = 0;
  }
  if (becauseItems.length < 2) {
    recommended.unshift(...becauseItems);
    becauseItems.length = 0;
  }

  return {
    continueWatching,
    fromChannels,
    becauseYouWatched:
      becauseItems.length >= 2 && profile.recentTopVideo?.title
        ? { anchorTitle: profile.recentTopVideo.title, items: becauseItems }
        : null,
    basedOnLikes,
    recommended,
  };
}
