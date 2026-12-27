export type SourceType = 'youtube' | 'peertube' | 'archive' | 'wikimedia' | 'own';

export interface MediaMetadata {
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  fps?: number;
  bitrateKbps?: number;
  sampleRate?: number;
  channels?: number;
}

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
  dislikesCount?: number;
  commentsCount?: number;
  publishedAt: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  channelHandle?: string;
  subscribersCount?: number;
  hiddenSubscriberCount?: boolean;
  category: string;
  isShort: boolean;
  isLive?: boolean;
  isPublic?: boolean;
  hlsUrl?: string;
  mp4Url?: string;
  streamUrl?: string;
  embedUrl?: string;
  captionsUrl?: string;
  sourceUrl?: string;
  license?: string;
  licenseUrl?: string;
  attribution?: string;
  playbackMethod?: string;
  availabilityStatus?: string;
  mediaMetadata?: MediaMetadata;
  downloadable: boolean;
  status: string;
  transcript?: string;
  tags?: string[];
  watchProgressSeconds?: number;
  watchDurationSeconds?: number;
  completionPercent?: number;
  watchedAt?: string;
  completed?: boolean;
  likedByMe?: boolean;
  dislikedByMe?: boolean;
  inWatchLater?: boolean;
  subscribedToChannel?: boolean;
  personalizedReason?: string;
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
  hiddenSubscriberCount?: boolean;
  viewCount?: number;
  videosCount: number;
  subscribedByMe?: boolean;
  videos: VideoItem[];
  playlists: Playlist[];
  nextPageToken?: string;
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
  nextPageToken?: string;
}

export interface CommentItem {
  id: string;
  videoId: string;
  userId: string;
  parentId?: string;
  authorName: string;
  authorAvatar: string;
  content: string;
  likesCount: number;
  likedByMe?: boolean;
  reportedCount?: number;
  createdAt: string;
  updatedAt?: string;
  replies?: CommentItem[];
}

export interface CommentsResponse {
  items: CommentItem[];
  nextPageToken?: string;
  disabled?: boolean;
  reason?: string;
  source?: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  isRead: boolean;
  createdAt: string;
}

export interface SearchHistoryItem {
  id: string;
  query: string;
  source: string;
  searchedAt: string;
}

export interface CreatorDashboard {
  totalVideos: number;
  totalViews: number;
  totalLikes: number;
  totalWatchTimeSeconds: number;
  videos: VideoItem[];
}

export interface YouTubeActivityCheck {
  supported: boolean;
  statusCode: number;
  itemCount: number;
  activityTypes?: string[];
  nextPageToken?: string;
  error?: string;
  note?: string;
}

export interface YouTubeSubscriptionsFeedResponse {
  connected: boolean;
  channel?: YouTubeConnection;
  channels: ChannelDetail[];
  items: VideoItem[];
  page: number;
  limit: number;
  total: number;
  totalChannels: number;
  hasMore: boolean;
  nextPageToken?: string;
  nextSubPageToken?: string;
  hasMoreChannels?: boolean;
  subSort?: string;
  source: string;
  activityCheck?: YouTubeActivityCheck;
  permissionNotes?: string[];
  quotaLimited?: boolean;
  reconnectNeeded?: boolean;
  errorCode?: string;
  errorMessage?: string;
  maxReachableNote?: string;
}

export interface YouTubeLikedVideosResponse {
  connected: boolean;
  channel?: YouTubeConnection;
  items: VideoItem[];
  total: number;
  nextPageToken?: string;
  hasMore: boolean;
  method: string;
  likesPlaylistId?: string;
  scopeOk: boolean;
  reconnectNeeded?: boolean;
  quotaLimited?: boolean;
  errorCode?: string;
  errorMessage?: string;
  source: string;
  maxReachableNote?: string;
}

export interface AccountSyncCategoryStatus {
  status: 'synced' | 'missing_scope' | 'unavailable' | 'local_only' | 'error';
  message?: string;
  count?: number;
}

export interface YouTubeAccountDetails {
  connected: boolean;
  channel?: YouTubeConnection;
  videos: VideoItem[];
  likedVideos?: VideoItem[];
  playlists: Playlist[];
  subscriptions: ChannelDetail[];
  activityCheck?: YouTubeActivityCheck;
  permissionNotes?: string[];
  reconnectNeeded?: boolean;
  missingScope?: boolean;
  lastSyncedAt?: string;
  syncStatus?: Record<string, AccountSyncCategoryStatus>;
}

export type TakeoutImportState =
  | 'NOT_IMPORTED'
  | 'UPLOAD_PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'PARTIALLY_COMPLETED'
  | 'FAILED';

export interface TakeoutImportJob {
  jobId: string;
  userId: string;
  googleSub?: string;
  filename: string;
  sourceEntry?: string;
  fileFormat?: string;
  fileSizeBytes: number;
  status: TakeoutImportState;
  phase: 'uploaded' | 'validating' | 'parsing' | 'saving' | 'recovering_metadata' | 'completed' | 'partially_completed' | 'failed' | string;
  totalRecordsDetected: number;
  validVideoRecords: number;
  recordsProcessed: number;
  successfullyImported: number;
  existingRecordsSkipped: number;
  metadataRecovered: number;
  metadataUnavailable: number;
  failedRecords: number;
  lastCompletedBatch: number;
  processingCheckpoint?: string;
  importVersion: number;
  isIncremental: boolean;
  durationMs: number;
  lastError?: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  canResume?: boolean;
}

export interface TakeoutImportStatusRecord {
  userId: string;
  googleSub?: string;
  status: TakeoutImportState;
  initialCompletedAt?: string;
  lastSuccessfulImportAt?: string;
  activeJobId?: string;
  totalRecordsDetected: number;
  validVideoRecords: number;
  successfullyImported: number;
  failedRecords: number;
  duplicateRecordsSkipped: number;
  metadataRecovered: number;
  metadataUnavailable: number;
  metadataPending: number;
  totalStoredRecords: number;
  processingCheckpoint?: string;
  importVersion: number;
  lastError?: string;
  persistenceMode?: string;
  latestJob?: TakeoutImportJob | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TakeoutMetadataStatus {
  total: number;
  pending: number;
  resolved: number;
  unavailable: number;
  failed: number;
  running: boolean;
}

export interface ImportedWatchHistoryEntry {
  id: string;
  eventKey?: string;
  videoId: string;
  sourceId: string;
  title: string;
  originalTitle?: string;
  videoUrl: string;
  thumbnailUrl?: string;
  channelName: string;
  channelUrl?: string;
  channelId?: string;
  channelAvatar?: string;
  playlistId?: string;
  playlistTitle?: string;
  durationSeconds?: number;
  isShort?: boolean;
  watchedAt: string;
  importedAt: string;
  dateLabel?: string;
  availability?: 'available' | 'unavailable' | 'deleted' | 'private' | string;
  timestampPrecision?: 'exact' | 'date' | 'section' | 'unknown' | string;
  metadataStatus?: 'pending' | 'resolved' | 'unavailable' | 'failed' | string;
  recoveryRunId?: string;
  source: string;
}

export interface HistoryRecoveryReport {
  runId: string;
  source: string;
  status: 'in_progress' | 'paused' | 'completed' | 'failed' | string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  batchesReceived: number;
  lastBatchIndex: number;
  totalReceived: number;
  newEventsAdded: number;
  duplicatesSkipped: number;
  repeatedViewsKept: number;
  unavailableCount: number;
  deletedCount: number;
  privateCount: number;
  missingTimeCount: number;
  totalStoredEvents: number;
  uniqueVideos: number;
  earliestWatchedAt?: string;
  latestWatchedAt?: string;
  resumeCursor?: string;
  persistenceMode?: string;
  note?: string;
}

export interface ImportedWatchHistorySummary {
  source: string;
  importedAt?: string;
  count: number;
  uniqueVideos?: number;
  repeatedViews?: number;
  unavailableCount?: number;
  deletedCount?: number;
  privateCount?: number;
  totalParsed?: number;
  skippedCount?: number;
  newEventsAdded?: number;
  duplicatesSkipped?: number;
  metadataPending?: number;
  metadataResolved?: number;
  sourceEntry?: string;
  persistenceMode?: string;
  totalMatched?: number;
  offset?: number;
  nextOffset?: number;
  hasMore?: boolean;
  items: ImportedWatchHistoryEntry[];
  topChannels?: string[];
  topTopics?: string[];
  latestReport?: HistoryRecoveryReport | null;
  importStatus?: TakeoutImportStatusRecord | null;
}

export interface HistoryYouTubeSyncStatus {
  connected: boolean;
  channelTitle?: string;
  channelHandle?: string;
  reconnectNeeded?: boolean;
  missingScope?: boolean;
  apiWatchHistoryAvailable: boolean;
  apiWatchHistoryStatus: string;
  apiWatchHistoryReason: string;
  apiWatchHistoryItems: VideoItem[];
  apiWatchLaterAvailable: boolean;
  apiWatchLaterStatus?: string;
  apiWatchLaterReason?: string;
  apiWatchLaterItems: VideoItem[];
  playlistsCount?: number;
  nativeCount: number;
  takeoutCount: number;
  takeoutImportedAt?: string;
  checkedAt: string;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  bio?: string;
  role: string;
  googleSub?: string;
  authProvider?: string;
  createdAt: string;
}

export interface YouTubeConnection {
  userId: string;
  channelId: string;
  channelTitle: string;
  channelHandle: string;
  description: string;
  thumbnailUrl: string;
  subscriberCount: number;
  hiddenSubscriberCount?: boolean;
  viewCount?: number;
  videoCount: number;
  uploadsPlaylistId?: string;
  likesPlaylistId?: string;
  availableChannels?: ChannelDetail[];
  scope: string;
  connectedAt: string;
  lastSyncedAt?: string;
}

export interface UserPreferences {
  userId: string;
  theme: 'dark' | 'light';
  preferredCategories: string[];
  preferredSources: string[];
  aiPersonalizationEnabled: boolean;
  autoplayEnabled: boolean;
  pipEnabled?: boolean;
  defaultQuality?: string;
  downloadQuality?: string;
  dataSaverEnabled?: boolean;
  language?: string;
  privacyPublicPlaylists?: boolean;
  privacyShowSubscriptions?: boolean;
  notifyComments?: boolean;
  notifySubscriptions?: boolean;
  notifyUploads?: boolean;
  historyPaused?: boolean;
}

export interface HistorySourceCapability {
  id: string;
  name: string;
  category: 'official_api' | 'account_storage' | 'local_playback' | 'manual_fallback' | 'unavailable_api' | string;
  authSupported: boolean;
  historicalAccessible: boolean;
  paginationSupported: boolean;
  timestampsAvailable: boolean;
  suitableForThirdParty: boolean;
  status: 'available' | 'synced' | 'partial' | 'unavailable' | 'manual_fallback' | 'requires_approval' | 'not_connected' | string;
  requiresSeparateOAuth?: boolean;
  regionRestriction?: string;
  itemCount?: number;
  reason: string;
  lastCheckedAt: string;
}

export interface HistorySourcesResponse {
  googleAuthenticated: boolean;
  googleEmail?: string;
  youtubeConnected: boolean;
  youtubeChannelTitle?: string;
  youtubeChannelId?: string;
  youtubeHasReadScope: boolean;
  grantedScopes?: string[];
  dataPortabilityEnabled: boolean;
  dataPortabilityConnected: boolean;
  dataPortabilityLastJobId?: string;
  dataPortabilityLastJobState?: string;
  externalYouTubeObservable: boolean;
  externalYouTubeNote: string;
  checkedAt: string;
  sources: HistorySourceCapability[];
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
  youtubeConnected?: boolean;
  youtubeHasReadScope?: boolean;
  grantedScopes?: string[];
  youtubeChannel?: YouTubeConnection;
  youtubePermissionNote?: string;
  youtubeSyncToken?: string;
}

export interface SourcesStatus {
  youtube: boolean;
  peertube: boolean;
  archive?: boolean;
  wikimedia?: boolean;
  own: boolean;
  groq: boolean;
  google?: boolean;
}

export interface SourceHealth {
  source: SourceType;
  enabled: boolean;
  healthy: boolean;
  itemCount: number;
  lastSyncAt?: string;
  lastError?: string;
}

export interface PaginatedVideosResponse {
  items: VideoItem[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  nextPageToken?: string;
  prevPageToken?: string;
  source?: string;
  sourcesActive?: SourcesStatus;
  personalized?: boolean;
  isFallback?: boolean;
  feedSource?: string;
  channelTitle?: string;
  activityCheck?: YouTubeActivityCheck;
  failedSources?: string[];
  endOfFeed?: boolean;
  feedBreakdown?: Record<string, number>;
}

export interface SearchResponse extends PaginatedVideosResponse {
  query: string;
  enhancedQuery?: string;
  aiUsed?: boolean;
  channels: ChannelDetail[];
  playlists?: Playlist[];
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

export interface AudioDSPSettings {
  gain: number;      // 0.0 to 2.0 (1.0 unity)
  bassDb: number;    // -12 to +12 dB
  midDb: number;     // -12 to +12 dB
  trebleDb: number;  // -12 to +12 dB
  pan: number;       // -1.0 (L) to +1.0 (R)
}

export interface MediaDiagnosticsSnapshot {
  videoId: string;
  title: string;
  sourceType: SourceType | 'none';
  playbackMethod: string;
  updatedAt: string;
  audio: {
    source: string;
    codec: string;
    bitrate: string;
    sampleRate: string;
    channels: string;
    decoder: string;
    pcmFormat: string;
    resampler: string;
    dspConfig: string;
    bufferStatus: string;
    outputDevice: string;
  };
  video: {
    source: string;
    container: string;
    codec: string;
    resolution: string;
    frameRate: string;
    bitrate: string;
    selectedQuality: string;
    bufferHealth: string;
    droppedFrames: string;
    decoder: string;
  };
}

export interface DownloadMetadataItem {
  id: string;
  userId: string;
  videoId: string;
  title: string;
  description?: string;
  channelId?: string;
  channelName?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  sourceType: SourceType;
  quality: string;
  mimeType?: string;
  filename?: string;
  fileSizeBytes: number;
  bytesDownloaded?: number;
  progress?: number;
  status: 'queued' | 'completed' | 'failed' | 'cancelled' | 'paused' | 'downloading';
  errorMessage?: string;
  localFileUri?: string;
  downloadedAt: string;
  updatedAt?: string;
}

export interface RecommendationFeedbackItem {
  id: string;
  userId: string;
  videoId?: string;
  channelId?: string;
  feedbackType: 'not_interested' | 'dont_recommend_channel';
  reason?: string;
  createdAt: string;
}
