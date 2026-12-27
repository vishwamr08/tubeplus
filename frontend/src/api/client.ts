import type {
  AIAssistantReply,
  AuthResponse,
  CategoryItem,
  ChannelDetail,
  CommentItem,
  CommentsResponse,
  CreatorDashboard,
  NotificationItem,
  PaginatedVideosResponse,
  DownloadMetadataItem,
  Playlist,
  RecommendationFeedbackItem,
  RecommendationsResponse,
  SearchHistoryItem,
  SearchResponse,
  SourceHealth,
  SourcesStatus,
  UserPreferences,
  UserProfile,
  VideoItem,
  VideoSummaryResponse,
  YouTubeAccountDetails,
  YouTubeConnection,
  YouTubeLikedVideosResponse,
  YouTubeSubscriptionsFeedResponse,
  ImportedWatchHistorySummary,
  HistoryRecoveryReport,
  HistorySourcesResponse,
  HistoryYouTubeSyncStatus,
  TakeoutImportJob,
  TakeoutImportStatusRecord,
  TakeoutMetadataStatus,
} from '../types';

import { ENABLE_YOUTUBE_HISTORY_IMPORT } from '../config/features';
import { getOAuthRedirectOrigin, isNativeApp } from '../native/capacitor';
import { loadDeviceSettings, saveDeviceSettings } from '../utils/settings';
import { localStore } from '../utils/localStore';
import {
  addLocalRecommendationFeedback,
  enqueueSyncOp,
  getHistoryTombstones,
  listLocalRecommendationFeedback,
  listSyncOps,
  removeLocalRecommendationFeedback,
  replaceLocalRecommendationFeedback,
  replaceSyncOps,
  setCachedCategories,
  type SyncOutboxOp,
} from '../utils/indexedDb';

export function getLocalUserScope(): string {
  try {
    const tok = getStoredToken();
    if (!tok) return 'guest';
    const parts = tok.split('.');
    if (parts.length !== 3) return 'guest';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(b64)) as { uid?: string; sub?: string };
    return parsed.uid || parsed.sub || 'guest';
  } catch {
    return 'guest';
  }
}

function stubVideo(id: string): VideoItem {
  return {
    id,
    sourceType: id.startsWith('own_') ? 'own' : 'youtube',
    sourceId: id.replace(/^(yt_|own_)/, ''),
    title: 'Saved video',
    description: '',
    channelId: '',
    channelName: 'TubePlus',
    channelAvatar: '',
    category: '',
    thumbnailUrl: id.startsWith('yt_') ? `https://i.ytimg.com/vi/${id.slice(3)}/hqdefault.jpg` : '',
    durationSeconds: 0,
    viewsCount: 0,
    likesCount: 0,
    publishedAt: new Date().toISOString(),
    playbackMethod: id.startsWith('own_') ? 'hls' : 'youtube_iframe',
    isShort: false,
    downloadable: false,
    status: 'ready',
  };
}

function isStubVideo(v?: VideoItem): boolean {
  return !v || !v.title || v.title === 'Saved video' || v.channelName === 'YouTube';
}

function mergeVideos(primary: VideoItem[], secondary: VideoItem[]): VideoItem[] {
  const byId = new Map<string, VideoItem>();
  const order: string[] = [];
  for (const list of [primary, secondary]) {
    for (const v of list) {
      if (!v?.id) continue;
      const existing = byId.get(v.id);
      if (!existing) {
        byId.set(v.id, v);
        order.push(v.id);
      } else if (isStubVideo(existing) && !isStubVideo(v)) {
        byId.set(v.id, { ...existing, ...v });
      }
    }
  }
  return order.map((id) => byId.get(id)!);
}

export const BACKEND_URL_STORAGE_KEY = 'tubeplus_backend_url';
export const TOKEN_STORAGE_KEY = 'tubeplus_auth_token';
export const YT_SYNC_TOKEN_STORAGE_KEY = 'tubeplus_yt_sync_token';
export const PRODUCTION_BACKEND_URL = 'https://tubeplus-backend.onrender.com';

function normalizeBuildBase(raw: string | undefined, defaultScheme: 'https' | 'wss'): string {
  const trimmed = (raw || '').trim().replace(/\/$/, '');
  if (!trimmed) return '';
  if (/^[a-z]+:\/\//i.test(trimmed)) return trimmed;
  return `${defaultScheme}://${trimmed}`;
}

const BUILD_API_BASE = normalizeBuildBase(import.meta.env.VITE_API_BASE_URL as string | undefined, 'https');

export function getApiBaseUrl(): string {
  try {
    const custom = localStorage.getItem(BACKEND_URL_STORAGE_KEY)?.trim().replace(/\/$/, '');
    if (custom && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(custom)) {
      return custom;
    }
  } catch {
    // ignore storage errors
  }
  if (BUILD_API_BASE) {
    return BUILD_API_BASE;
  }
  if (isNativeApp()) {
    return PRODUCTION_BACKEND_URL;
  }
  return '';
}

export function setCustomBackendUrl(url: string | null): void {
  const cleaned = (url || '').trim().replace(/\/$/, '');
  if (!cleaned) {
    localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
    return;
  }
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(cleaned)) {
    throw new Error('Production backend URL must start with https://');
  }
  localStorage.setItem(BACKEND_URL_STORAGE_KEY, cleaned);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function getStoredYouTubeSyncToken(): string | null {
  try {
    return localStorage.getItem(YT_SYNC_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredYouTubeSyncToken(token: string | null): void {
  try {
    if (token && token !== 'clear') {
      localStorage.setItem(YT_SYNC_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(YT_SYNC_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

const inflightGets = new Map<string, Promise<unknown>>();
const inflightOAuthExchanges = new Map<string, Promise<AuthResponse>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  if (init.signal) {
    init.signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const token = getStoredToken();
  const apiBase = getApiBaseUrl();
  if (isNativeApp() && !apiBase) {
    throw new ApiError(
      'No HTTPS backend server URL is configured for the Android app. Configure your deployed backend URL in Settings or build with VITE_API_BASE_URL.',
      0
    );
  }

  const dedupeKey = method === 'GET' && !init.signal ? `${apiBase}${path}::${token || ''}` : '';
  if (dedupeKey && inflightGets.has(dedupeKey)) {
    return inflightGets.get(dedupeKey) as Promise<T>;
  }

  const exec = async (): Promise<T> => {
    const headers = new Headers(init.headers);
    if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const ytSyncToken = getStoredYouTubeSyncToken();
    if (ytSyncToken && !headers.has('X-TubePlus-YT-Token')) {
      headers.set('X-TubePlus-YT-Token', ytSyncToken);
    }

    const maxAttempts = method === 'GET' ? 3 : 1;
    const isTakeoutUpload =
      path.startsWith('/api/user/history/import-takeout') ||
      path.startsWith('/api/user/history/takeout/upload') ||
      path.startsWith('/api/user/history/recovery/import-json');
    const timeoutMs = isTakeoutUpload
      ? 180000
      : path.startsWith('/api/home') || path.startsWith('/api/health')
      ? 35000
      : 20000;

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        await sleep(350 * Math.pow(2, attempt - 1));
      }
      let res: Response;
      try {
        res = await fetchWithTimeout(`${apiBase}${path}`, {
          ...init,
          credentials: 'include',
          headers,
        }, timeoutMs);
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const detail = isAbort ? 'request timed out' : err instanceof Error ? err.message : 'network error';
        lastErr = new ApiError(
          isAbort
            ? isTakeoutUpload
              ? 'Takeout upload timed out after 3 minutes. Try a smaller archive containing only watch-history.json or watch-history.html.'
              : 'Connection timed out. Please try again.'
            : 'Unable to connect right now. Check your network and try again.',
          0
        );
        if (err instanceof TypeError && detail.includes('Failed to parse URL')) {
          throw lastErr;
        }
        if (attempt + 1 < maxAttempts) continue;
        throw lastErr;
      }

      if (!res.ok) {
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < maxAttempts) {
          continue;
        }
        let message =
          res.status === 429
            ? 'More videos will be available soon. Please try again later.'
            : res.status >= 500
            ? 'Service is temporarily unavailable. Please try again shortly.'
            : 'Something went wrong. Please try again.';
        try {
          const errData = (await res.json()) as { error?: string; message?: string; code?: string };
          if (errData.code === 'quota_exceeded' || res.status === 429) {
            message = 'More videos will be available soon. Please try again later.';
          } else {
            message = errData.error || errData.message || message;
          }
        } catch {
          // ignore non-json error body
        }
        if (
          res.status === 401 &&
          token &&
          !path.startsWith('/api/auth/login') &&
          !path.startsWith('/api/auth/register') &&
          !path.startsWith('/api/auth/oauth/exchange') &&
          !path.startsWith('/api/auth/google/token')
        ) {
          setStoredToken(null);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('tubeplus-auth-expired'));
          }
        }
        throw new ApiError(message, res.status);
      }

      const headerYtToken = res.headers?.get?.('X-TubePlus-YT-Token');
      if (headerYtToken === 'clear') {
        setStoredYouTubeSyncToken(null);
      } else if (headerYtToken) {
        setStoredYouTubeSyncToken(headerYtToken);
      }

      if (res.status === 204) {
        return undefined as T;
      }
      const parsed = (await res.json()) as T;
      if (
        parsed &&
        typeof parsed === 'object' &&
        'youtubeSyncToken' in parsed &&
        typeof (parsed as { youtubeSyncToken?: unknown }).youtubeSyncToken === 'string'
      ) {
        const bodyYtToken = (parsed as { youtubeSyncToken: string }).youtubeSyncToken;
        if (bodyYtToken) {
          setStoredYouTubeSyncToken(bodyYtToken);
        }
      }
      return parsed;
    }
    throw lastErr || new ApiError('Request failed', 0);
  };

  const promise = exec();
  if (dedupeKey) {
    inflightGets.set(dedupeKey, promise);
    promise.finally(() => inflightGets.delete(dedupeKey)).catch(() => {});
  }
  return promise;
}

export const api = {
  health: () => request<{ status: string; version: string; storage?: string; sources?: SourcesStatus }>('/api/health'),

  getHome: (
    params: {
      category?: string;
      sort?: string;
      shorts?: boolean;
      page?: number;
      pageToken?: string;
      limit?: number;
      refresh?: boolean;
      topics?: string[];
      exclude?: string[];
      signal?: AbortSignal;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.sort) qs.set('sort', params.sort);
    if (params.shorts) qs.set('shorts', 'true');
    if (params.page) qs.set('page', String(params.page));
    if (params.pageToken) qs.set('pageToken', params.pageToken);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.refresh) qs.set('refresh', 'true');
    if (params.topics && params.topics.length > 0) qs.set('topics', params.topics.slice(0, 3).join(','));
    if (params.exclude && params.exclude.length > 0) qs.set('exclude', params.exclude.slice(0, 80).join(','));
    const q = qs.toString();
    return request<PaginatedVideosResponse>(`/api/home${q ? `?${q}` : ''}`, { signal: params.signal });
  },

  getShorts: (params: { category?: string; pageToken?: string; limit?: number; exclude?: string[]; signal?: AbortSignal } = {}) => {
    const qs = new URLSearchParams({ shorts: 'true' });
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.pageToken) qs.set('pageToken', params.pageToken);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.exclude && params.exclude.length > 0) qs.set('exclude', params.exclude.slice(0, 80).join(','));
    return request<PaginatedVideosResponse>(`/api/home?${qs.toString()}`, { signal: params.signal });
  },

  getCategories: async (signal?: AbortSignal) => {
    const res = await request<{ items: CategoryItem[] }>('/api/categories', { signal });
    if (res.items?.length) setCachedCategories(res.items);
    return res;
  },

  search: (params: {
    q: string;
    category?: string;
    sort?: string;
    duration?: string;
    uploadDate?: string;
    type?: string;
    pageToken?: string;
    embeddable?: boolean;
    ai?: boolean;
    maxResults?: number;
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams({ q: params.q });
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.sort) qs.set('sort', params.sort);
    if (params.duration && params.duration !== 'all') qs.set('duration', params.duration);
    if (params.uploadDate && params.uploadDate !== 'any') qs.set('uploadDate', params.uploadDate);
    if (params.type && params.type !== 'all') qs.set('type', params.type);
    if (params.pageToken) qs.set('pageToken', params.pageToken);
    if (params.embeddable) qs.set('embeddable', 'true');
    if (params.ai) qs.set('ai', 'true');
    if (params.maxResults) qs.set('maxResults', String(params.maxResults));
    if (params.q.trim()) {
      localStore.recordSearchQuery(params.q, 'youtube', getLocalUserScope());
    }
    return request<SearchResponse>(`/api/search?${qs.toString()}`, { signal: params.signal });
  },

  searchYouTube: (params: {
    q: string;
    pageToken?: string;
    category?: string;
    sort?: string;
    duration?: string;
    uploadDate?: string;
    type?: string;
    embeddable?: boolean;
    ai?: boolean;
    maxResults?: number;
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams({ q: params.q });
    if (params.pageToken) qs.set('pageToken', params.pageToken);
    if (params.category && params.category !== 'All') qs.set('category', params.category);
    if (params.sort) qs.set('sort', params.sort);
    if (params.duration && params.duration !== 'all') qs.set('duration', params.duration);
    if (params.uploadDate && params.uploadDate !== 'any') qs.set('uploadDate', params.uploadDate);
    if (params.type && params.type !== 'all') qs.set('type', params.type);
    if (params.embeddable) qs.set('embeddable', 'true');
    if (params.ai) qs.set('ai', 'true');
    if (params.maxResults) qs.set('maxResults', String(params.maxResults));
    if (params.q.trim()) {
      localStore.recordSearchQuery(params.q, 'youtube', getLocalUserScope());
    }
    return request<SearchResponse>(`/api/youtube/search?${qs.toString()}`, { signal: params.signal });
  },

  getVideo: (id: string, signal?: AbortSignal) =>
    request<VideoItem>(`/api/videos/${encodeURIComponent(id)}`, { signal }),

  getRelatedVideos: (id: string, pageToken?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams();
    if (pageToken) qs.set('pageToken', pageToken);
    const q = qs.toString();
    return request<{ items: VideoItem[]; nextPageToken?: string; hasMore?: boolean }>(
      `/api/videos/${encodeURIComponent(id)}/related${q ? `?${q}` : ''}`,
      { signal }
    );
  },

  getComments: (id: string, sort: 'newest' | 'top' = 'newest', pageToken?: string, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ sort });
    if (pageToken) qs.set('pageToken', pageToken);
    return request<CommentsResponse>(`/api/videos/${encodeURIComponent(id)}/comments?${qs.toString()}`, { signal });
  },

  addComment: (id: string, content: string, parentId?: string) =>
    request<CommentItem>(`/api/videos/${encodeURIComponent(id)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content, parentId }),
    }),

  updateComment: (commentId: string, content: string) =>
    request<CommentItem>(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }),

  deleteComment: (commentId: string) =>
    request<{ ok: boolean }>(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    }),

  toggleCommentLike: (commentId: string) =>
    request<{ liked: boolean; likesCount: number }>(`/api/comments/${encodeURIComponent(commentId)}/like`, {
      method: 'POST',
    }),

  reportComment: (commentId: string) =>
    request<{ reported: boolean }>(`/api/comments/${encodeURIComponent(commentId)}/report`, {
      method: 'POST',
    }),

  toggleLike: async (id: string, video?: VideoItem) => {
    const scope = getLocalUserScope();
    if (!getStoredToken()) {
      const liked = localStore.toggleLikedVideo(video || stubVideo(id), scope);
      return { liked, likesCount: liked ? 1 : 0 };
    }
    const res = await request<{ liked: boolean; likesCount: number }>(`/api/videos/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      body: video ? JSON.stringify({ video }) : undefined,
    });
    const current = localStore.listLikedVideos(scope);
    const hasLocal = current.some((v) => v.id === id);
    if (res.liked !== hasLocal) {
      localStore.toggleLikedVideo(video || stubVideo(id), scope);
    }
    return res;
  },

  toggleDislike: (id: string) =>
    request<{ disliked: boolean; likesCount: number; dislikesCount: number }>(
      `/api/videos/${encodeURIComponent(id)}/dislike`,
      { method: 'POST' }
    ),

  summarizeVideo: (id: string) =>
    request<VideoSummaryResponse>(`/api/videos/${encodeURIComponent(id)}/summarize`, {
      method: 'POST',
    }),

  getChannel: (id: string, opts?: { tab?: string; pageToken?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.tab) qs.set('tab', opts.tab);
    if (opts?.pageToken) qs.set('pageToken', opts.pageToken);
    const q = qs.toString();
    return request<ChannelDetail>(`/api/channels/${encodeURIComponent(id)}${q ? `?${q}` : ''}`);
  },

  toggleSubscribe: (channelId: string, channelMeta?: { name?: string; avatarUrl?: string; sourceType?: string }) =>
    request<{ subscribed: boolean; subscribersCount: number }>(
      `/api/channels/${encodeURIComponent(channelId)}/subscribe`,
      {
        method: 'POST',
        body: JSON.stringify(channelMeta || {}),
      }
    ),

  getPlaylist: (id: string, pageToken?: string) => {
    if (id.startsWith('localpl_')) {
      const found = localStore.getPlaylist(id, getLocalUserScope());
      if (found) return Promise.resolve(found);
    }
    const qs = new URLSearchParams();
    if (pageToken) qs.set('pageToken', pageToken);
    const q = qs.toString();
    return request<Playlist>(`/api/playlists/${encodeURIComponent(id)}${q ? `?${q}` : ''}`);
  },

  register: (payload: { username: string; email: string; password: string; displayName?: string }) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () => {
    setStoredYouTubeSyncToken(null);
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getGoogleAuthUrl: () =>
    request<{ enabled: boolean; authUrl?: string; error?: string }>(
      `/api/auth/google/url?redirectOrigin=${encodeURIComponent(getOAuthRedirectOrigin())}`
    ),

  exchangeOAuthCode: (code: string) => {
    const trimmed = code.trim();
    const existing = inflightOAuthExchanges.get(trimmed);
    if (existing) return existing;
    const req = request<AuthResponse>('/api/auth/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ code: trimmed }),
    }).finally(() => {
      // Keep resolved result briefly? Only deduplicate concurrent calls; clear on settle.
      setTimeout(() => inflightOAuthExchanges.delete(trimmed), 10000);
    });
    req.catch(() => {});
    inflightOAuthExchanges.set(trimmed, req);
    return req;
  },

  loginWithGoogleIdToken: (idToken: string, serverAuthCode?: string) =>
    request<AuthResponse>('/api/auth/google/token', {
      method: 'POST',
      body: JSON.stringify(serverAuthCode ? { idToken, serverAuthCode } : { idToken }),
    }),

  refreshSession: () =>
    request<AuthResponse>('/api/auth/refresh', {
      method: 'POST',
    }),

  getDownloadOptions: (videoId: string) =>
    request<{
      downloadable: boolean;
      reason?: string;
      options: Array<{
        quality: string;
        label: string;
        url: string;
        mimeType?: string;
        fileSizeBytes?: number;
        width?: number;
        height?: number;
        isOriginal: boolean;
      }>;
    }>(`/api/media/${encodeURIComponent(videoId)}/download-options`),

  getYouTubeAccount: () =>
    request<{
      connected: boolean;
      googleLinked?: boolean;
      hasReadScope?: boolean;
      grantedScopes?: string[];
      tokenExpired?: boolean;
      channel?: YouTubeConnection;
    }>('/api/youtube/account'),

  disconnectYouTube: () =>
    request<{ ok: boolean; remoteRevoked?: boolean }>('/api/youtube/connect', {
      method: 'DELETE',
    }),

  getYouTubeAccountDetails: (params: { refresh?: boolean } = {}) =>
    request<YouTubeAccountDetails>(`/api/youtube/account/details${params.refresh ? '?refresh=true' : ''}`),

  getYouTubeSubscriptionsFeed: (
    params: {
      q?: string;
      channelId?: string;
      page?: number;
      limit?: number;
      subSort?: 'relevance' | 'alphabetical' | 'recent';
      subPageToken?: string;
      refresh?: boolean;
      channelsOnly?: boolean;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.channelId) qs.set('channelId', params.channelId);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.subSort) qs.set('subSort', params.subSort);
    if (params.subPageToken) qs.set('subPageToken', params.subPageToken);
    if (params.refresh) qs.set('refresh', 'true');
    if (params.channelsOnly) qs.set('channelsOnly', 'true');
    const q = qs.toString();
    return request<YouTubeSubscriptionsFeedResponse>(`/api/youtube/subscriptions/feed${q ? `?${q}` : ''}`);
  },

  getYouTubeLikedVideos: async (params: { pageToken?: string; limit?: number; refresh?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (params.pageToken) qs.set('pageToken', params.pageToken);
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.refresh) qs.set('refresh', 'true');
    const q = qs.toString();
    const res = await request<YouTubeLikedVideosResponse>(`/api/youtube/liked${q ? `?${q}` : ''}`);
    if (!params.pageToken && res.items?.length) {
      try {
        const { setIDBValue } = await import('../utils/indexedDb');
        setIDBValue(`ytLikedCache::${getLocalUserScope()}`, {
          items: res.items.slice(0, 60),
          updatedAt: Date.now(),
        });
      } catch {
        // ignore cache errors
      }
    }
    return res;
  },

  refreshYouTubeAccount: () => request<YouTubeAccountDetails>('/api/youtube/refresh', { method: 'POST' }),

  selectYouTubeChannel: (channelId: string) =>
    request<{ connected: boolean; channel?: YouTubeConnection }>('/api/youtube/channel/select', {
      method: 'POST',
      body: JSON.stringify({ channelId }),
    }),

  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string; devResetToken?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),

  getProfile: () => request<UserProfile>('/api/user/profile'),

  updateProfile: (payload: { displayName?: string; username?: string; avatarUrl?: string; bio?: string }) =>
    request<UserProfile>('/api/user/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/user/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  deleteAccount: () => request<{ ok: boolean }>('/api/user/account', { method: 'DELETE' }),

  getPreferences: () => request<UserPreferences>('/api/user/preferences'),

  savePreferences: (prefs: UserPreferences) =>
    request<UserPreferences>('/api/user/preferences', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }),

  getSourcesHealth: () =>
    request<{ sources: SourceHealth[]; sourcesActive: SourcesStatus; storageMode: string; syncMinutes: number }>(
      '/api/sources/health'
    ),

  triggerDiscoverySync: () => request<{ ok: boolean; startedAt: string }>('/api/discovery/sync', { method: 'POST' }),

  getHistory: async () => {
    const scope = getLocalUserScope();
    const localItems = localStore.listWatchHistory(scope);
    if (!getStoredToken()) return { items: localItems };
    try {
      const remote = await request<{ items: VideoItem[] }>('/api/user/history');
      const tomb = getHistoryTombstones(scope);
      const clearedAtMs = tomb.clearedAt ? Date.parse(tomb.clearedAt) : 0;
      const remoteFiltered = (remote.items || []).filter((item) => {
        if (!item?.id) return false;
        const itemMs = item.watchedAt ? Date.parse(item.watchedAt) : 0;
        if (clearedAtMs > 0 && itemMs > 0 && itemMs <= clearedAtMs) return false;
        const remAt = tomb.removedIds[item.id];
        if (remAt && (!itemMs || itemMs <= Date.parse(remAt))) return false;
        return true;
      });
      if (remoteFiltered.length > 0) {
        localStore.mergeRemoteWatchHistory(remoteFiltered, scope);
      }
      const byId = new Map<string, VideoItem>();
      for (const item of [...localStore.listWatchHistory(scope), ...remoteFiltered]) {
        const cur = byId.get(item.id);
        if (!cur) {
          byId.set(item.id, item);
        } else {
          const curTs = cur.watchedAt ? Date.parse(cur.watchedAt) : 0;
          const nextTs = item.watchedAt ? Date.parse(item.watchedAt) : 0;
          const winner = nextTs > curTs ? { ...cur, ...item } : { ...item, ...cur };
          // Preserve highest saved playback position if timestamps tie or video isn't completed yet
          const bestPos =
            nextTs > curTs
              ? item.watchProgressSeconds ?? cur.watchProgressSeconds
              : Math.max(cur.watchProgressSeconds || 0, item.watchProgressSeconds || 0);
          winner.watchProgressSeconds = bestPos;
          winner.completed = Boolean(cur.completed || item.completed);
          winner.completionPercent = Math.max(cur.completionPercent || 0, item.completionPercent || 0);
          byId.set(item.id, winner);
        }
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => Date.parse(b.watchedAt || '') - Date.parse(a.watchedAt || '')
      );
      return { items: merged };
    } catch {
      return { items: localItems };
    }
  },

  recordHistory: async (payload: {
    videoId: string;
    positionSeconds: number;
    watchedDurationSeconds?: number;
    durationSeconds?: number;
    completed?: boolean;
    video?: VideoItem;
    keepalive?: boolean;
  }) => {
    const settings = loadDeviceSettings();
    if (settings.historyPaused) {
      return { ok: true, paused: true };
    }
    const scope = getLocalUserScope();
    const recordLocally = () => {
      localStore.recordWatchHistory(
        payload.video || stubVideo(payload.videoId),
        payload.positionSeconds,
        Boolean(payload.completed),
        scope,
        {
          watchedDurationSeconds: payload.watchedDurationSeconds,
          durationSeconds: payload.durationSeconds,
        }
      );
    };
    // Always persist locally immediately so progress survives refresh/tab-close instantly
    recordLocally();
    if (!getStoredToken()) {
      return { ok: true, paused: false };
    }
    const bodyPayload = {
      videoId: payload.videoId,
      positionSeconds: payload.positionSeconds,
      watchedDurationSeconds: payload.watchedDurationSeconds || 0,
      durationSeconds: payload.durationSeconds || payload.video?.durationSeconds || 0,
      completed: Boolean(payload.completed),
      video: payload.video,
    };
    try {
      const res = await request<{ ok: boolean; paused?: boolean }>('/api/user/history', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
        keepalive: payload.keepalive ? true : undefined,
      });
      if (res.paused) {
        saveDeviceSettings({ historyPaused: true });
      }
      return res;
    } catch {
      enqueueSyncOp(scope, 'history_upsert', `hist_upsert::${payload.videoId}`, bodyPayload);
      return { ok: true };
    }
  },

  clearHistory: async () => {
    const scope = getLocalUserScope();
    localStore.clearWatchHistory(scope);
    if (!getStoredToken()) {
      return { ok: true };
    }
    try {
      return await request<{ ok: boolean }>('/api/user/history', {
        method: 'DELETE',
      });
    } catch {
      enqueueSyncOp(scope, 'history_clear', 'hist_clear', {});
      return { ok: true };
    }
  },

  deleteHistoryItem: async (videoId: string) => {
    const scope = getLocalUserScope();
    localStore.removeWatchHistoryItem(videoId, scope);
    if (!getStoredToken()) {
      return { ok: true };
    }
    try {
      return await request<{ ok: boolean }>(`/api/user/history/${encodeURIComponent(videoId)}`, {
        method: 'DELETE',
      });
    } catch {
      enqueueSyncOp(scope, 'history_delete', `hist_delete::${videoId}`, { videoId });
      return { ok: true };
    }
  },

  importTakeoutHistory: async (payload: { file?: File; content?: string; filename?: string }) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      throw new ApiError('YouTube watch-history import is temporarily disabled.', 503);
    }
    if (payload.file) {
      const fd = new FormData();
      fd.append('file', payload.file);
      return request<ImportedWatchHistorySummary>('/api/user/history/import-takeout?preserveRepeated=true', {
        method: 'POST',
        body: fd,
      });
    }
    return request<ImportedWatchHistorySummary>('/api/user/history/import-takeout?preserveRepeated=true', {
      method: 'POST',
      body: JSON.stringify({ content: payload.content || '', filename: payload.filename || 'watch-history.json' }),
    });
  },

  getTakeoutStatus: async () =>
    request<TakeoutImportStatusRecord>('/api/user/history/takeout/status'),

  uploadTakeoutFile: async (file: File) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      throw new ApiError('YouTube watch-history import is temporarily disabled.', 503);
    }
    const fd = new FormData();
    fd.append('file', file);
    return request<{ job: TakeoutImportJob; status: TakeoutImportStatusRecord; persistenceMode?: string }>(
      '/api/user/history/takeout/upload',
      {
        method: 'POST',
        body: fd,
      },
    );
  },

  getTakeoutJob: async (jobId: string) =>
    request<TakeoutImportJob>(`/api/user/history/takeout/jobs/${encodeURIComponent(jobId)}`),

  resumeTakeoutJob: async (jobId: string) =>
    request<TakeoutImportJob>(`/api/user/history/takeout/jobs/${encodeURIComponent(jobId)}/resume`, {
      method: 'POST',
    }),

  getMetadataStatus: async () =>
    request<TakeoutMetadataStatus>('/api/user/history/metadata/status'),

  triggerMetadataRecovery: async (opts: { sync?: boolean; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.sync) qs.set('sync', 'true');
    if (opts.limit) qs.set('limit', String(opts.limit));
    const q = qs.toString();
    return request<{ started?: boolean; processed?: number; recovered?: number; unavailable?: number }>(
      `/api/user/history/metadata/recover${q ? `?${q}` : ''}`,
      { method: 'POST' },
    );
  },

  getImportedHistory: async (
    opts: number | { limit?: number; offset?: number; q?: string; type?: string; date?: string } = 100,
  ) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return { source: 'google_takeout', count: 0, items: [] } as ImportedWatchHistorySummary;
    }
    const params = typeof opts === 'number' ? { limit: opts } : opts;
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 100));
    if (params.offset && params.offset > 0) qs.set('offset', String(params.offset));
    if (params.q && params.q.trim()) qs.set('q', params.q.trim());
    if (params.type && params.type !== 'all') qs.set('type', params.type);
    if (params.date && params.date !== 'all') qs.set('date', params.date);
    return request<ImportedWatchHistorySummary>(`/api/user/history/imports?${qs.toString()}`);
  },

  deleteImportedHistoryItem: async (videoId: string) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return { ok: true };
    }
    return request<{ ok: boolean }>(`/api/user/history/imports/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  clearImportedHistory: async () => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return { ok: true };
    }
    return request<{ ok: boolean }>('/api/user/history/imports', { method: 'DELETE' });
  },

  getHistoryYouTubeStatus: async () => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return {
        connected: false,
        apiWatchHistoryAvailable: false,
        apiWatchHistoryStatus: 'disabled',
        apiWatchHistoryReason: '',
        apiWatchHistoryItems: [],
        apiWatchLaterAvailable: false,
        apiWatchLaterItems: [],
        nativeCount: 0,
        takeoutCount: 0,
        checkedAt: new Date().toISOString(),
      } as HistoryYouTubeSyncStatus;
    }
    return request<HistoryYouTubeSyncStatus>('/api/user/history/youtube-status');
  },

  refreshHistorySync: async () => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return {
        connected: false,
        apiWatchHistoryAvailable: false,
        apiWatchHistoryStatus: 'disabled',
        apiWatchHistoryReason: '',
        apiWatchHistoryItems: [],
        apiWatchLaterAvailable: false,
        apiWatchLaterItems: [],
        nativeCount: 0,
        takeoutCount: 0,
        checkedAt: new Date().toISOString(),
      } as HistoryYouTubeSyncStatus;
    }
    return request<HistoryYouTubeSyncStatus>('/api/user/history/refresh', { method: 'POST' });
  },

  getHistorySources: async () =>
    request<HistorySourcesResponse>('/api/user/history/sources'),

  getDataPortabilityAuthUrl: async () =>
    request<{ enabled: boolean; authUrl?: string; error?: string }>(
      `/api/auth/google/data-portability/url?redirectOrigin=${encodeURIComponent(getOAuthRedirectOrigin())}`,
    ),

  startDataPortabilitySync: async () =>
    request<{
      enabled: boolean;
      connected?: boolean;
      reconnectNeeded?: boolean;
      archiveJobId?: string;
      accessType?: string;
      state: string;
      reason?: string;
    }>('/api/user/history/data-portability/sync', { method: 'POST' }),

  getDataPortabilityStatus: async (jobId: string) =>
    request<{
      archiveJobId: string;
      state: string;
      imported: number;
      skipped?: number;
      entries?: ImportedWatchHistorySummary['items'];
      hasMore?: boolean;
    }>(`/api/user/history/data-portability/status/${encodeURIComponent(jobId)}`),

  disconnectDataPortability: async () =>
    request<{ ok: boolean; remoteRevoked?: boolean }>('/api/user/history/data-portability', { method: 'DELETE' }),

  getHistoryRecoveryReport: async () => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      return { report: null, enabled: false } as { report: HistoryRecoveryReport | null; enabled: boolean; persistenceMode?: string };
    }
    return request<{ report: HistoryRecoveryReport | null; enabled: boolean; persistenceMode?: string }>(
      '/api/user/history/recovery/report',
    );
  },

  importRecoveryBatch: async (payload: {
    runId: string;
    source: string;
    batchIndex: number;
    resumeCursor?: string;
    isFinal?: boolean;
    entries: Array<Record<string, unknown>>;
  }) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      throw new ApiError('YouTube watch-history import is temporarily disabled.', 503);
    }
    return request<HistoryRecoveryReport>('/api/user/history/recovery/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  startRecoverySession: async (payload: { runId?: string; source?: string; resumeCursor?: string }) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      throw new ApiError('YouTube watch-history import is temporarily disabled.', 503);
    }
    return request<HistoryRecoveryReport>('/api/user/history/recovery/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importRecoveryJSON: async (payload: {
    runId?: string;
    source?: string;
    entries: Array<Record<string, unknown>>;
  }) => {
    if (!ENABLE_YOUTUBE_HISTORY_IMPORT) {
      throw new ApiError('YouTube watch-history import is temporarily disabled.', 503);
    }
    return request<HistoryRecoveryReport>('/api/user/history/recovery/import-json', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getSearchHistory: async () => {
    const scope = getLocalUserScope();
    const localItems: SearchHistoryItem[] = localStore.listSearchHistory(scope).map((s) => ({
      id: s.id,
      query: s.query,
      source: s.source || 'youtube',
      searchedAt: s.createdAt,
    }));
    if (!getStoredToken()) return { items: localItems };
    try {
      const remote = await request<{ items: SearchHistoryItem[] }>('/api/search/history');
      const seen = new Set<string>();
      const merged: SearchHistoryItem[] = [];
      for (const item of [...localItems, ...(remote.items || [])]) {
        const key = item.query.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
      return { items: merged };
    } catch {
      return { items: localItems };
    }
  },

  clearSearchHistory: async () => {
    localStore.clearSearchHistory(getLocalUserScope());
    if (!getStoredToken()) return { ok: true };
    try {
      return await request<{ ok: boolean }>('/api/search/history', { method: 'DELETE' });
    } catch {
      return { ok: true };
    }
  },

  deleteSearchHistoryItem: async (idOrQuery: string) => {
    const scope = getLocalUserScope();
    localStore.removeSearchHistoryItem(idOrQuery, scope);
    if (!getStoredToken()) return { ok: true };
    try {
      return await request<{ ok: boolean }>(`/api/search/history/${encodeURIComponent(idOrQuery)}`, {
        method: 'DELETE',
      });
    } catch {
      return { ok: true };
    }
  },

  getDownloads: async () => {
    if (!getStoredToken()) return { items: [] as DownloadMetadataItem[] };
    return request<{ items: DownloadMetadataItem[] }>('/api/user/downloads');
  },

  upsertDownloadRecord: async (payload: {
    videoId: string;
    title: string;
    description?: string;
    channelId?: string;
    channelName?: string;
    thumbnailUrl?: string;
    durationSeconds?: number;
    sourceType: VideoItem['sourceType'];
    quality: string;
    mimeType?: string;
    filename?: string;
    fileSizeBytes: number;
    bytesDownloaded?: number;
    progress?: number;
    status: DownloadMetadataItem['status'];
    errorMessage?: string;
    localFileUri?: string;
    video?: VideoItem;
  }) => {
    if (!getStoredToken()) return { ok: false };
    return request<{ ok: boolean; record: DownloadMetadataItem }>('/api/user/downloads', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteDownloadRecord: async (videoId: string) => {
    if (!getStoredToken()) return { ok: true };
    return request<{ ok: boolean }>(`/api/user/downloads/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
    });
  },

  getRecommendationFeedback: async () => {
    const scope = getLocalUserScope();
    const localItems = listLocalRecommendationFeedback(scope);
    if (!getStoredToken()) return { items: localItems };
    try {
      const remote = await request<{ items: RecommendationFeedbackItem[] }>('/api/recommendations/feedback');
      if (remote.items?.length) {
        replaceLocalRecommendationFeedback(scope, remote.items);
      }
      return { items: listLocalRecommendationFeedback(scope) };
    } catch {
      return { items: localItems };
    }
  },

  saveRecommendationFeedback: async (payload: {
    videoId?: string;
    channelId?: string;
    feedbackType: 'not_interested' | 'dont_recommend_channel';
    reason?: string;
  }) => {
    const scope = getLocalUserScope();
    const localSaved = addLocalRecommendationFeedback(scope, payload);
    if (!getStoredToken()) return { ok: true, feedback: localSaved };
    try {
      return await request<{ ok: boolean; feedback: RecommendationFeedbackItem }>('/api/recommendations/feedback', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch {
      return { ok: true, feedback: localSaved };
    }
  },

  deleteRecommendationFeedback: async (params: {
    videoId?: string;
    channelId?: string;
    feedbackType?: string;
  }) => {
    const scope = getLocalUserScope();
    removeLocalRecommendationFeedback(scope, params);
    if (!getStoredToken()) return { ok: true };
    const qs = new URLSearchParams();
    if (params.videoId) qs.set('videoId', params.videoId);
    if (params.channelId) qs.set('channelId', params.channelId);
    if (params.feedbackType) qs.set('feedbackType', params.feedbackType);
    try {
      return await request<{ ok: boolean }>(`/api/recommendations/feedback?${qs.toString()}`, {
        method: 'DELETE',
      });
    } catch {
      return { ok: true };
    }
  },

  getSearchSuggestions: (q: string, signal?: AbortSignal) =>
    request<{ items: string[] }>(`/api/search/suggestions?q=${encodeURIComponent(q)}`, { signal }),

  getPlaylists: async () => {
    const scope = getLocalUserScope();
    const localPls = localStore.listPlaylists(scope);
    if (!getStoredToken()) return { items: localPls };
    const remote = await request<{ items: Playlist[] }>('/api/user/playlists');
    const remoteItems = remote.items || [];
    for (const pl of remoteItems) {
      localStore.upsertRemotePlaylist(pl, scope);
    }
    const mergedById = new Map<string, Playlist>();
    for (const pl of [...remoteItems, ...localPls]) {
      const existing = mergedById.get(pl.id);
      if (!existing || ((pl.items?.length || pl.itemCount || 0) > (existing.items?.length || existing.itemCount || 0))) {
        mergedById.set(pl.id, pl);
      }
    }
    return { items: Array.from(mergedById.values()) };
  },

  createPlaylist: async (payload: { title: string; description?: string; isPublic?: boolean }) => {
    const scope = getLocalUserScope();
    if (getStoredToken()) {
      try {
        const created = await request<Playlist>('/api/user/playlists', {
          method: 'POST',
          body: JSON.stringify({
            title: payload.title,
            description: payload.description || '',
            isPublic: payload.isPublic ?? true,
          }),
        });
        localStore.upsertRemotePlaylist(created, scope);
        return created;
      } catch {
        // Fallback to local playlist if backend temporarily unavailable
      }
    }
    return localStore.createPlaylist(payload.title, payload.description, payload.isPublic, scope);
  },

  updatePlaylist: async (id: string, payload: { title: string; description?: string; isPublic: boolean }) => {
    const scope = getLocalUserScope();
    if (id.startsWith('localpl_')) {
      const updated = localStore.updatePlaylist(id, payload, scope);
      if (updated) return updated;
    }
    const updated = await request<Playlist>(`/api/playlists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    localStore.upsertRemotePlaylist(updated, scope);
    return updated;
  },

  deletePlaylist: async (id: string) => {
    const scope = getLocalUserScope();
    if (id.startsWith('localpl_')) {
      localStore.deletePlaylist(id, scope);
      return { ok: true };
    }
    const res = await request<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    localStore.deletePlaylist(id, scope);
    return res;
  },

  reorderPlaylist: async (id: string, videoIds: string[]) => {
    const scope = getLocalUserScope();
    if (id.startsWith('localpl_')) {
      localStore.reorderPlaylist(id, videoIds, scope);
      return { ok: true };
    }
    const res = await request<{ ok: boolean }>(`/api/playlists/${encodeURIComponent(id)}/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ videoIds }),
    });
    localStore.reorderPlaylist(id, videoIds, scope);
    return res;
  },

  getNotifications: () => request<{ items: NotificationItem[]; unreadCount: number }>('/api/notifications'),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),

  markAllNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  deleteNotification: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getCreatorDashboard: () => request<CreatorDashboard>('/api/creator/dashboard'),

  updateCreatorVideo: (
    id: string,
    payload: { title: string; description: string; category: string; tags: string[]; isPublic: boolean; status: string }
  ) =>
    request<VideoItem>(`/api/creator/videos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteCreatorVideo: (id: string) =>
    request<{ ok: boolean }>(`/api/creator/videos/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addToPlaylist: async (playlistId: string, videoId: string, video?: VideoItem) => {
    const scope = getLocalUserScope();
    if (playlistId.startsWith('localpl_') || !getStoredToken()) {
      const ok = localStore.addVideoToPlaylist(playlistId, video || stubVideo(videoId), scope);
      return { ok };
    }
    const res = await request<{ ok: boolean }>(`/api/user/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      body: JSON.stringify({ videoId, video }),
    });
    localStore.addVideoToPlaylist(playlistId, video || stubVideo(videoId), scope);
    return res;
  },

  removeFromPlaylist: async (playlistId: string, videoId: string) => {
    const scope = getLocalUserScope();
    if (playlistId.startsWith('localpl_') || !getStoredToken()) {
      localStore.removeVideoFromPlaylist(playlistId, videoId, scope);
      return { ok: true };
    }
    const res = await request<{ ok: boolean }>(
      `/api/user/playlists/${encodeURIComponent(playlistId)}/items/${encodeURIComponent(videoId)}`,
      { method: 'DELETE' }
    );
    localStore.removeVideoFromPlaylist(playlistId, videoId, scope);
    return res;
  },

  getWatchLater: async () => {
    const scope = getLocalUserScope();
    const localItems = localStore.listWatchLater(scope);
    if (!getStoredToken()) return { items: localItems };
    const remote = await request<{ items: VideoItem[] }>('/api/user/watch-later');
    if (remote.items?.length) {
      localStore.mergeRemoteWatchLater(remote.items, scope);
    }
    return { items: mergeVideos(localStore.listWatchLater(scope), remote.items || []) };
  },

  toggleWatchLater: async (videoId: string, video?: VideoItem) => {
    const scope = getLocalUserScope();
    const saved = localStore.toggleWatchLater(video || stubVideo(videoId), scope);
    if (getStoredToken()) {
      try {
        const res = await request<{ saved: boolean }>('/api/user/watch-later', {
          method: 'POST',
          body: JSON.stringify({ videoId, video }),
        });
        return { saved: res.saved };
      } catch {
        return { saved };
      }
    }
    return { saved };
  },

  getLikedVideos: async () => {
    const scope = getLocalUserScope();
    const localItems = localStore.listLikedVideos(scope);
    if (!getStoredToken()) return { items: localItems };
    const remote = await request<{ items: VideoItem[] }>('/api/user/liked');
    return { items: mergeVideos(remote.items || [], localItems) };
  },

  getSubscriptions: (params: { channelsOnly?: boolean } = {}) =>
    request<{ channels: ChannelDetail[]; videos: VideoItem[] }>(
      `/api/user/subscriptions${params.channelsOnly ? '?channelsOnly=true' : ''}`
    ),

  getMyVideos: () => request<{ items: VideoItem[] }>('/api/user/videos'),

  getRecommendations: (videoId?: string) =>
    request<RecommendationsResponse>(
      `/api/recommendations${videoId ? `?videoId=${encodeURIComponent(videoId)}` : ''}`
    ),

  aiAssistant: (message: string) =>
    request<AIAssistantReply>('/api/ai/assistant', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  uploadMedia: (formData: FormData) =>
    request<VideoItem>('/api/media/upload', {
      method: 'POST',
      body: formData,
    }),

  uploadMediaWithProgress: (formData: FormData, onProgress?: (pct: number) => void): Promise<VideoItem> =>
    new Promise((resolve, reject) => {
      const apiBase = getApiBaseUrl();
      if (isNativeApp() && !apiBase) {
        reject(
          new ApiError(
            'No HTTPS backend server URL is configured for the Android app. Configure your deployed backend URL in Settings or build with VITE_API_BASE_URL.',
            0
          )
        );
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${apiBase}/api/media/upload`);
      xhr.withCredentials = true;
      const token = getStoredToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as VideoItem);
          } catch {
            reject(new ApiError('Invalid upload response from server', xhr.status));
          }
          return;
        }
        let msg = `Upload failed (HTTP ${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText) as { error?: string; message?: string };
          msg = parsed.error || parsed.message || msg;
        } catch {
          // keep fallback error
        }
        reject(new ApiError(msg, xhr.status));
      };
      xhr.onerror = () => reject(new ApiError('Upload interrupted due to network error', 0));
      xhr.onabort = () => reject(new ApiError('Upload was aborted before completion', 0));
      xhr.send(formData);
    }),

  createWatchRoom: (payload: { videoId: string; sourceType: string; sourceId: string; videoTitle: string }) =>
    request<{ roomCode: string }>('/api/watch-together/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitFeedback: (payload: { category: string; message: string; appVersion?: string; platform?: string }) =>
    request<{ ok: boolean; id: string }>('/api/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export function getWatchTogetherWsUrl(roomCode: string): string {
  const token = getStoredToken() || '';
  const explicitWs = normalizeBuildBase(import.meta.env.VITE_WS_BASE_URL as string | undefined, 'wss');
  if (explicitWs) {
    return `${explicitWs}/api/ws/watch-together?room=${encodeURIComponent(roomCode)}&token=${encodeURIComponent(token)}`;
  }
  const apiBase = getApiBaseUrl();
  if (apiBase) {
    const wsBase = apiBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}/api/ws/watch-together?room=${encodeURIComponent(roomCode)}&token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/ws/watch-together?room=${encodeURIComponent(roomCode)}&token=${encodeURIComponent(token)}`;
}

let flushingOutbox = false;
let outboxListenersAttached = false;

export async function flushSyncOutbox(): Promise<{ flushed: number; remaining: number }> {
  if (flushingOutbox || !getStoredToken()) return { flushed: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { flushed: 0, remaining: listSyncOps(getLocalUserScope()).length };
  }
  const scope = getLocalUserScope();
  const ops = listSyncOps(scope);
  if (ops.length === 0) return { flushed: 0, remaining: 0 };

  flushingOutbox = true;
  let flushed = 0;
  const remaining: SyncOutboxOp[] = [];
  try {
    for (const op of ops) {
      try {
        switch (op.type) {
          case 'history_upsert':
            await request('/api/user/history', {
              method: 'POST',
              body: JSON.stringify(op.payload),
            });
            break;
          case 'history_delete': {
            const p = op.payload as { videoId: string };
            await request(`/api/user/history/${encodeURIComponent(p.videoId)}`, { method: 'DELETE' });
            break;
          }
          case 'history_clear':
            await request('/api/user/history', { method: 'DELETE' });
            break;
          case 'import_delete': {
            const p = op.payload as { videoId: string };
            await request(`/api/user/history/imports/${encodeURIComponent(p.videoId)}`, { method: 'DELETE' });
            break;
          }
          case 'import_clear':
            await request('/api/user/history/imports', { method: 'DELETE' });
            break;
          case 'download_upsert':
            await request('/api/user/downloads', {
              method: 'POST',
              body: JSON.stringify(op.payload),
            });
            break;
          case 'download_delete': {
            const p = op.payload as { videoId: string };
            await request(`/api/user/downloads/${encodeURIComponent(p.videoId)}`, { method: 'DELETE' });
            break;
          }
        }
        flushed++;
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          // Drop permanently invalid requests so they don't wedge the outbox
          continue;
        }
        if (op.attempts < 10) {
          remaining.push({ ...op, attempts: op.attempts + 1, updatedAt: new Date().toISOString() });
        }
      }
    }
    replaceSyncOps(scope, remaining);
  } finally {
    flushingOutbox = false;
  }
  return { flushed, remaining: remaining.length };
}

export function initSyncOutboxListeners(): () => void {
  if (typeof window === 'undefined' || outboxListenersAttached) return () => {};
  outboxListenersAttached = true;
  const trigger = () => {
    void flushSyncOutbox();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') trigger();
  };
  window.addEventListener('online', trigger);
  document.addEventListener('visibilitychange', onVisibility);
  window.setTimeout(trigger, 1500);
  return () => {
    window.removeEventListener('online', trigger);
    document.removeEventListener('visibilitychange', onVisibility);
    outboxListenersAttached = false;
  };
}
