package models

import "time"

type SourceType string

const (
	SourceYouTube   SourceType = "youtube"
	SourcePeerTube  SourceType = "peertube"
	SourceArchive   SourceType = "archive"
	SourceWikimedia SourceType = "wikimedia"
	SourceOwn       SourceType = "own"
)

type UserProfile struct {
	ID           string    `json:"id"`
	Username     string    `json:"username"`
	Email        string    `json:"email"`
	PasswordHash string    `json:"-"`
	DisplayName  string    `json:"displayName"`
	AvatarURL    string    `json:"avatarUrl"`
	Bio          string    `json:"bio,omitempty"`
	Role         string    `json:"role"`
	GoogleSub    string    `json:"googleSub,omitempty"`
	AuthProvider string    `json:"authProvider"`
	CreatedAt    time.Time `json:"createdAt"`
}

type YouTubeConnection struct {
	UserID                string     `json:"userId"`
	ChannelID             string     `json:"channelId"`
	ChannelTitle          string     `json:"channelTitle"`
	ChannelHandle         string     `json:"channelHandle"`
	Description           string     `json:"description"`
	ThumbnailURL          string     `json:"thumbnailUrl"`
	SubscriberCount       int64      `json:"subscriberCount"`
	HiddenSubscriberCount bool       `json:"hiddenSubscriberCount,omitempty"`
	ViewCount             int64      `json:"viewCount,omitempty"`
	VideoCount            int64      `json:"videoCount"`
	UploadsPlaylistID     string     `json:"uploadsPlaylistId,omitempty"`
	LikesPlaylistID       string     `json:"likesPlaylistId,omitempty"`
	AvailableChannels     []Channel  `json:"availableChannels,omitempty"`
	LastSyncedAt          *time.Time `json:"lastSyncedAt,omitempty"`
	Scope                 string     `json:"scope"`
	ConnectedAt           time.Time  `json:"connectedAt"`
	AccessToken           string     `json:"-"`
	RefreshToken          string     `json:"-"`
	TokenExpiry           time.Time  `json:"-"`
}

type UserPreferences struct {
	UserID                   string   `json:"userId"`
	Theme                    string   `json:"theme"`
	PreferredCategories      []string `json:"preferredCategories"`
	PreferredSources         []string `json:"preferredSources"`
	AIPersonalizationEnable  bool     `json:"aiPersonalizationEnabled"`
	AutoplayEnabled          bool     `json:"autoplayEnabled"`
	PictureInPictureEnabled  bool     `json:"pipEnabled"`
	DefaultPlaybackQuality   string   `json:"defaultQuality"`
	DownloadQuality          string   `json:"downloadQuality"`
	DataSaverEnabled         bool     `json:"dataSaverEnabled"`
	Language                 string   `json:"language"`
	PrivacyPublicPlaylists   bool     `json:"privacyPublicPlaylists"`
	PrivacyShowSubscriptions bool     `json:"privacyShowSubscriptions"`
	NotifyComments           bool     `json:"notifyComments"`
	NotifySubscriptions      bool     `json:"notifySubscriptions"`
	NotifyUploads            bool     `json:"notifyUploads"`
	HistoryPaused            bool     `json:"historyPaused"`
}

type Category struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
}

type Channel struct {
	ID                    string     `json:"id"`
	OwnerUserID           string     `json:"ownerUserId,omitempty"`
	SourceType            SourceType `json:"sourceType"`
	SourceID              string     `json:"sourceId"`
	Name                  string     `json:"name"`
	Handle                string     `json:"handle"`
	Description           string     `json:"description"`
	AvatarURL             string     `json:"avatarUrl"`
	BannerURL             string     `json:"bannerUrl"`
	SubscribersCount      int64      `json:"subscribersCount"`
	HiddenSubscriberCount bool       `json:"hiddenSubscriberCount,omitempty"`
	ViewCount             int64      `json:"viewCount,omitempty"`
	VideosCount           int64      `json:"videosCount"`
	SubscribedByMe        bool       `json:"subscribedByMe,omitempty"`
	Videos                []Video    `json:"videos,omitempty"`
	Playlists             []Playlist `json:"playlists,omitempty"`
	NextPageToken         string     `json:"nextPageToken,omitempty"`
}

type MediaMetadata struct {
	Container   string  `json:"container,omitempty"`
	VideoCodec  string  `json:"videoCodec,omitempty"`
	AudioCodec  string  `json:"audioCodec,omitempty"`
	Width       int     `json:"width,omitempty"`
	Height      int     `json:"height,omitempty"`
	FPS         float64 `json:"fps,omitempty"`
	BitrateKbps int     `json:"bitrateKbps,omitempty"`
	SampleRate  int     `json:"sampleRate,omitempty"`
	Channels    int     `json:"channels,omitempty"`
}

type Video struct {
	ID                    string         `json:"id"`
	OwnerUserID           string         `json:"ownerUserId,omitempty"`
	SourceType            SourceType     `json:"sourceType"`
	SourceID              string         `json:"sourceId"`
	Title                 string         `json:"title"`
	Description           string         `json:"description"`
	ThumbnailURL          string         `json:"thumbnailUrl"`
	DurationSeconds       int            `json:"durationSeconds"`
	ViewsCount            int64          `json:"viewsCount"`
	LikesCount            int64          `json:"likesCount"`
	DislikesCount         int64          `json:"dislikesCount"`
	PublishedAt           time.Time      `json:"publishedAt"`
	ChannelID             string         `json:"channelId"`
	ChannelName           string         `json:"channelName"`
	ChannelAvatar         string         `json:"channelAvatar"`
	ChannelHandle         string         `json:"channelHandle,omitempty"`
	SubscribersCount      int64          `json:"subscribersCount,omitempty"`
	HiddenSubscriberCount bool           `json:"hiddenSubscriberCount,omitempty"`
	Category              string         `json:"category"`
	IsShort               bool           `json:"isShort"`
	IsLive                bool           `json:"isLive,omitempty"`
	IsPublic              bool           `json:"isPublic"`
	HLSURL                string         `json:"hlsUrl,omitempty"`
	MP4URL                string         `json:"mp4Url,omitempty"`
	StreamURL             string         `json:"streamUrl,omitempty"`
	EmbedURL              string         `json:"embedUrl,omitempty"`
	CaptionsURL           string         `json:"captionsUrl,omitempty"`
	SourceURL             string         `json:"sourceUrl,omitempty"`
	License               string         `json:"license,omitempty"`
	LicenseURL            string         `json:"licenseUrl,omitempty"`
	Attribution           string         `json:"attribution,omitempty"`
	PlaybackMethod        string         `json:"playbackMethod,omitempty"`
	AvailabilityStatus    string         `json:"availabilityStatus,omitempty"`
	MediaMetadata         *MediaMetadata `json:"mediaMetadata,omitempty"`
	Downloadable          bool           `json:"downloadable"`
	Status                string         `json:"status"`
	Transcript            string         `json:"transcript,omitempty"`
	Tags                  []string       `json:"tags,omitempty"`
	WatchProgressSeconds  int            `json:"watchProgressSeconds,omitempty"`
	WatchDurationSeconds  int            `json:"watchDurationSeconds,omitempty"`
	CompletionPercent     float64        `json:"completionPercent,omitempty"`
	WatchedAt             *time.Time     `json:"watchedAt,omitempty"`
	Completed             bool           `json:"completed,omitempty"`
	LikedByMe             bool           `json:"likedByMe,omitempty"`
	DislikedByMe          bool           `json:"dislikedByMe,omitempty"`
	InWatchLater          bool           `json:"inWatchLater,omitempty"`
	SubscribedToChannel   bool           `json:"subscribedToChannel,omitempty"`
	PersonalizedReason    string         `json:"personalizedReason,omitempty"`
	LocalFilePath         string         `json:"-"`
	LocalHLSDir           string         `json:"-"`
	LocalThumbPath        string         `json:"-"`
	MimeType              string         `json:"-"`
}

type Playlist struct {
	ID            string    `json:"id"`
	UserID        string    `json:"userId"`
	Title         string    `json:"title"`
	Description   string    `json:"description"`
	IsPublic      bool      `json:"isPublic"`
	ThumbnailURL  string    `json:"thumbnailUrl,omitempty"`
	ItemCount     int       `json:"itemCount"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
	Items         []Video   `json:"items,omitempty"`
	NextPageToken string    `json:"nextPageToken,omitempty"`
}

type Comment struct {
	ID            string    `json:"id"`
	VideoID       string    `json:"videoId"`
	UserID        string    `json:"userId"`
	ParentID      string    `json:"parentId,omitempty"`
	AuthorName    string    `json:"authorName"`
	AuthorAvatar  string    `json:"authorAvatar"`
	Content       string    `json:"content"`
	LikesCount    int64     `json:"likesCount"`
	LikedByMe     bool      `json:"likedByMe,omitempty"`
	ReportedCount int       `json:"reportedCount,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt,omitempty"`
	Replies       []Comment `json:"replies,omitempty"`
}

type CommentsResponse struct {
	Items         []Comment `json:"items"`
	NextPageToken string    `json:"nextPageToken,omitempty"`
	Disabled      bool      `json:"disabled,omitempty"`
	Reason        string    `json:"reason,omitempty"`
	Source        string    `json:"source,omitempty"`
}

type Notification struct {
	ID        string    `json:"id"`
	UserID    string    `json:"userId"`
	Type      string    `json:"type"`
	Title     string    `json:"title"`
	Message   string    `json:"message"`
	Link      string    `json:"link,omitempty"`
	IsRead    bool      `json:"isRead"`
	CreatedAt time.Time `json:"createdAt"`
}

type SearchHistoryItem struct {
	ID         string    `json:"id"`
	Query      string    `json:"query"`
	Source     string    `json:"source"`
	SearchedAt time.Time `json:"searchedAt"`
}

type CreatorDashboard struct {
	TotalVideos           int64   `json:"totalVideos"`
	TotalViews            int64   `json:"totalViews"`
	TotalLikes            int64   `json:"totalLikes"`
	TotalWatchTimeSeconds int64   `json:"totalWatchTimeSeconds"`
	Videos                []Video `json:"videos"`
}

type YouTubeActivityCheck struct {
	Supported     bool     `json:"supported"`
	StatusCode    int      `json:"statusCode"`
	ItemCount     int      `json:"itemCount"`
	ActivityTypes []string `json:"activityTypes,omitempty"`
	NextPageToken string   `json:"nextPageToken,omitempty"`
	Error         string   `json:"error,omitempty"`
	Note          string   `json:"note,omitempty"`
}

type YouTubeLikedVideosResponse struct {
	Connected        bool               `json:"connected"`
	Channel          *YouTubeConnection `json:"channel,omitempty"`
	Items            []Video            `json:"items"`
	Total            int64              `json:"total"`
	NextPageToken    string             `json:"nextPageToken,omitempty"`
	HasMore          bool               `json:"hasMore"`
	Method           string             `json:"method"`
	LikesPlaylistID  string             `json:"likesPlaylistId,omitempty"`
	ScopeOK          bool               `json:"scopeOk"`
	MaxReachableNote string             `json:"maxReachableNote,omitempty"`
	ErrorCode        string             `json:"errorCode,omitempty"`
	ErrorMessage     string             `json:"errorMessage,omitempty"`
	ReconnectNeeded  bool               `json:"reconnectNeeded,omitempty"`
	QuotaLimited     bool               `json:"quotaLimited,omitempty"`
	Source           string             `json:"source"`
}

type YouTubeSubscriptionsFeedResponse struct {
	Connected        bool                  `json:"connected"`
	Channel          *YouTubeConnection    `json:"channel,omitempty"`
	Channels         []Channel             `json:"channels"`
	Items            []Video               `json:"items"`
	Page             int                   `json:"page"`
	Limit            int                   `json:"limit"`
	Total            int                   `json:"total"`
	TotalChannels    int                   `json:"totalChannels"`
	HasMore          bool                  `json:"hasMore"`
	NextPageToken    string                `json:"nextPageToken,omitempty"`
	NextSubPageToken string                `json:"nextSubPageToken,omitempty"`
	HasMoreChannels  bool                  `json:"hasMoreChannels,omitempty"`
	SubSort          string                `json:"subSort,omitempty"`
	Source           string                `json:"source"`
	ActivityCheck    *YouTubeActivityCheck `json:"activityCheck,omitempty"`
	PermissionNotes  []string              `json:"permissionNotes,omitempty"`
	MaxReachableNote string                `json:"maxReachableNote,omitempty"`
	ErrorCode        string                `json:"errorCode,omitempty"`
	ErrorMessage     string                `json:"errorMessage,omitempty"`
	QuotaLimited     bool                  `json:"quotaLimited,omitempty"`
	ReconnectNeeded  bool                  `json:"reconnectNeeded,omitempty"`
}

type AccountSyncCategoryStatus struct {
	Status  string `json:"status"` // synced, missing_scope, unavailable, local_only, error
	Message string `json:"message,omitempty"`
	Count   int    `json:"count,omitempty"`
}

type YouTubeAccountDetails struct {
	Connected       bool                                 `json:"connected"`
	Channel         *YouTubeConnection                   `json:"channel,omitempty"`
	Videos          []Video                              `json:"videos"`
	LikedVideos     []Video                              `json:"likedVideos,omitempty"`
	WatchHistory    []Video                              `json:"watchHistory,omitempty"`
	WatchLater      []Video                              `json:"watchLater,omitempty"`
	Playlists       []Playlist                           `json:"playlists"`
	Subscriptions   []Channel                            `json:"subscriptions"`
	ActivityCheck   *YouTubeActivityCheck                `json:"activityCheck,omitempty"`
	PermissionNotes []string                             `json:"permissionNotes,omitempty"`
	ReconnectNeeded bool                                 `json:"reconnectNeeded,omitempty"`
	MissingScope    bool                                 `json:"missingScope,omitempty"`
	LastSyncedAt    *time.Time                           `json:"lastSyncedAt,omitempty"`
	SyncStatus      map[string]AccountSyncCategoryStatus `json:"syncStatus,omitempty"`
}

type WatchHistoryEntry struct {
	VideoID                string    `json:"videoId"`
	PositionSeconds        int       `json:"positionSeconds"`
	WatchedDurationSeconds int       `json:"watchedDurationSeconds,omitempty"`
	DurationSeconds        int       `json:"durationSeconds,omitempty"`
	CompletionPercent      float64   `json:"completionPercent,omitempty"`
	WatchCount             int       `json:"watchCount,omitempty"`
	Completed              bool      `json:"completed"`
	WatchedAt              time.Time `json:"watchedAt"`
}

type SourcesStatus struct {
	YouTube   bool `json:"youtube"`
	PeerTube  bool `json:"peertube"`
	Archive   bool `json:"archive"`
	Wikimedia bool `json:"wikimedia"`
	Own       bool `json:"own"`
	Groq      bool `json:"groq"`
	Google    bool `json:"google"`
	InnerTube bool `json:"innertube,omitempty"`
}

type SourceHealth struct {
	Source     SourceType `json:"source"`
	Enabled    bool       `json:"enabled"`
	Healthy    bool       `json:"healthy"`
	ItemCount  int        `json:"itemCount"`
	LastSyncAt *time.Time `json:"lastSyncAt,omitempty"`
	LastError  string     `json:"lastError,omitempty"`
}

type PaginatedVideos struct {
	Items         []Video               `json:"items"`
	Page          int                   `json:"page"`
	Limit         int                   `json:"limit"`
	Total         int                   `json:"total"`
	HasMore       bool                  `json:"hasMore"`
	NextPageToken string                `json:"nextPageToken,omitempty"`
	PrevPageToken string                `json:"prevPageToken,omitempty"`
	SourcesActive SourcesStatus         `json:"sourcesActive"`
	Personalized  bool                  `json:"personalized,omitempty"`
	IsFallback    bool                  `json:"isFallback,omitempty"`
	FeedSource    string                `json:"feedSource,omitempty"`
	ChannelTitle  string                `json:"channelTitle,omitempty"`
	ActivityCheck *YouTubeActivityCheck `json:"activityCheck,omitempty"`
	FailedSources []string              `json:"failedSources,omitempty"`
	EndOfFeed     bool                  `json:"endOfFeed,omitempty"`
	FeedBreakdown map[string]int        `json:"feedBreakdown,omitempty"`
}

type SearchResult struct {
	PaginatedVideos
	Query         string     `json:"query"`
	EnhancedQuery string     `json:"enhancedQuery,omitempty"`
	AIUsed        bool       `json:"aiUsed"`
	Channels      []Channel  `json:"channels"`
	Playlists     []Playlist `json:"playlists,omitempty"`
}

type WatchRoomParticipant struct {
	UserID      string `json:"userId"`
	DisplayName string `json:"displayName"`
	AvatarURL   string `json:"avatarUrl"`
	IsHost      bool   `json:"isHost"`
}

type WatchSyncState struct {
	RoomCode     string                 `json:"roomCode"`
	HostUserID   string                 `json:"hostUserId"`
	VideoID      string                 `json:"videoId"`
	SourceType   SourceType             `json:"sourceType"`
	SourceID     string                 `json:"sourceId"`
	VideoTitle   string                 `json:"videoTitle"`
	PositionMs   int64                  `json:"positionMs"`
	AnchorMs     int64                  `json:"anchorMs"`
	IsPlaying    bool                   `json:"isPlaying"`
	PlaybackRate float64                `json:"playbackRate"`
	Participants []WatchRoomParticipant `json:"participants"`
}

type RecommendationsResult struct {
	Items     []Video `json:"items"`
	Reason    string  `json:"reason"`
	AIPowered bool    `json:"aiPowered"`
}

type AIAssistantReply struct {
	Reply          string  `json:"reply"`
	SuggestedQuery string  `json:"suggestedQuery,omitempty"`
	Videos         []Video `json:"videos"`
	AIPowered      bool    `json:"aiPowered"`
}

type VideoSummaryResult struct {
	VideoID    string   `json:"videoId"`
	Summary    string   `json:"summary"`
	KeyPoints  []string `json:"keyPoints"`
	Authorized bool     `json:"authorized"`
	AIPowered  bool     `json:"aiPowered"`
}

type DownloadOption struct {
	Quality       string `json:"quality"`
	Label         string `json:"label"`
	URL           string `json:"url"`
	MimeType      string `json:"mimeType,omitempty"`
	FileSizeBytes int64  `json:"fileSizeBytes,omitempty"`
	Width         int    `json:"width,omitempty"`
	Height        int    `json:"height,omitempty"`
	IsOriginal    bool   `json:"isOriginal"`
}

type DownloadOptionsResponse struct {
	Downloadable bool             `json:"downloadable"`
	Reason       string           `json:"reason,omitempty"`
	Options      []DownloadOption `json:"options"`
}

type FeedbackItem struct {
	ID         string    `json:"id"`
	UserID     string    `json:"userId,omitempty"`
	Category   string    `json:"category"`
	Message    string    `json:"message"`
	AppVersion string    `json:"appVersion"`
	Platform   string    `json:"platform"`
	CreatedAt  time.Time `json:"createdAt"`
}

type CachedHomePool struct {
	Items           []Video               `json:"items"`
	ActivityCheck   *YouTubeActivityCheck `json:"activityCheck,omitempty"`
	FailedSources   []string              `json:"failedSources,omitempty"`
	Breakdown       map[string]int        `json:"breakdown,omitempty"`
	DiscoveryCursor string                `json:"discoveryCursor,omitempty"`
}
