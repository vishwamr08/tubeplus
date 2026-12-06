export type SourceType = 'youtube' | 'peertube' | 'own';

export interface VideoItem {
  id: string;
  sourceType: SourceType;
  sourceId: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  durationSeconds: number;
  viewsCount: number;
  likesCount: number;
  publishedAt: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  channelHandle?: string;
  subscribersCount?: number;
  category: string;
  isShort: boolean;
  hlsUrl?: string;
  mp4Url?: string;
  streamUrl?: string;
  embedUrl?: string;
  captionsUrl?: string;
  downloadable: boolean;
  status: string;
  transcript?: string;
  tags?: string[];
  watchProgressSeconds?: number;
  likedByMe?: boolean;
  inWatchLater?: boolean;
  subscribedToChannel?: boolean;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
}

export interface ChannelDetail {
  id: string;
  sourceType: SourceType;
  sourceId: string;
  name: string;
  handle: string;
  description: string;
  avatarUrl: string;
  bannerUrl: string;
  subscribersCount: number;
  videosCount: number;
  subscribedByMe?: boolean;
  videos: VideoItem[];
  playlists: Playlist[];
}

export interface Playlist {
  id: string;
  userId: string;
  title: string;
  description: string;
  isPublic: boolean;
  thumbnailUrl?: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
  items?: VideoItem[];
}

export interface CommentItem {
  id: string;
  videoId: string;
  userId: string;
  authorName: string;
  authorAvatar: string;
  content: string;
  likesCount: number;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  role: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
}

export interface PaginatedVideosResponse {
  items: VideoItem[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  sourcesActive?: {
    youtube: boolean;
    peertube: boolean;
    own: boolean;
    groq: boolean;
  };
}

export interface SearchResponse extends PaginatedVideosResponse {
  query: string;
  enhancedQuery?: string;
  aiUsed: boolean;
  channels: ChannelDetail[];
}

export interface RecommendationsResponse {
  items: VideoItem[];
  reason: string;
  aiPowered: boolean;
}

export interface WatchRoomParticipant {
  userId: string;
  displayName: string;
  avatarUrl: string;
  isHost: boolean;
}

export interface WatchSyncState {
  roomCode: string;
  hostUserId: string;
  videoId: string;
  sourceType: SourceType;
  sourceId: string;
  videoTitle: string;
  positionMs: number;
  anchorMs: number;
  isPlaying: boolean;
  playbackRate: number;
  participants: WatchRoomParticipant[];
}

export interface AIAssistantReply {
  reply: string;
  suggestedQuery?: string;
  videos: VideoItem[];
  aiPowered: boolean;
}

export interface VideoSummaryResponse {
  videoId: string;
  summary: string;
  keyPoints: string[];
  authorized: boolean;
  aiPowered: boolean;
}
