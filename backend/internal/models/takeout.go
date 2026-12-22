package models

import "time"

type ImportedWatchHistoryEntry struct {
	ID                 string    `json:"id"`
	EventKey           string    `json:"eventKey,omitempty"`
	VideoID            string    `json:"videoId"`
	SourceID           string    `json:"sourceId"`
	Title              string    `json:"title"`
	VideoURL           string    `json:"videoUrl"`
	ChannelName        string    `json:"channelName"`
	ChannelURL         string    `json:"channelUrl,omitempty"`
	ChannelID          string    `json:"channelId,omitempty"`
	WatchedAt          time.Time `json:"watchedAt"`
	ImportedAt         time.Time `json:"importedAt"`
	DateLabel          string    `json:"dateLabel,omitempty"`
	Availability       string    `json:"availability,omitempty"`       // available | unavailable | deleted | private
	TimestampPrecision string    `json:"timestampPrecision,omitempty"` // exact | date | section | unknown
	RecoveryRunID      string    `json:"recoveryRunId,omitempty"`
	Source             string    `json:"source"`
}

type ImportedWatchHistoryRecord struct {
	Source       string                      `json:"source"`
	ImportedAt   time.Time                   `json:"importedAt"`
	TotalParsed  int                         `json:"totalParsed,omitempty"`
	SkippedCount int                         `json:"skippedCount,omitempty"`
	SourceEntry  string                      `json:"sourceEntry,omitempty"`
	Entries      []ImportedWatchHistoryEntry `json:"entries"`
}

type ImportedWatchHistorySummary struct {
	Source           string                      `json:"source"`
	ImportedAt       *time.Time                  `json:"importedAt,omitempty"`
	Count            int                         `json:"count"`
	UniqueVideos     int                         `json:"uniqueVideos,omitempty"`
	RepeatedViews    int                         `json:"repeatedViews,omitempty"`
	UnavailableCount int                         `json:"unavailableCount,omitempty"`
	DeletedCount     int                         `json:"deletedCount,omitempty"`
	PrivateCount     int                         `json:"privateCount,omitempty"`
	TotalParsed      int                         `json:"totalParsed,omitempty"`
	SkippedCount     int                         `json:"skippedCount,omitempty"`
	SourceEntry      string                      `json:"sourceEntry,omitempty"`
	PersistenceMode  string                      `json:"persistenceMode,omitempty"`
	TotalMatched     int                         `json:"totalMatched,omitempty"`
	Offset           int                         `json:"offset,omitempty"`
	NextOffset       int                         `json:"nextOffset,omitempty"`
	HasMore          bool                        `json:"hasMore,omitempty"`
	Items            []ImportedWatchHistoryEntry `json:"items"`
	TopChannels      []string                    `json:"topChannels,omitempty"`
	TopTopics        []string                    `json:"topTopics,omitempty"`
	LatestReport     *HistoryRecoveryReport      `json:"latestReport,omitempty"`
}

type HistoryRecoveryReport struct {
	RunID             string     `json:"runId"`
	Source            string     `json:"source"` // chrome_extension | google_takeout | recovery_json
	Status            string     `json:"status"` // in_progress | paused | completed | failed
	StartedAt         time.Time  `json:"startedAt"`
	UpdatedAt         time.Time  `json:"updatedAt"`
	CompletedAt       *time.Time `json:"completedAt,omitempty"`
	BatchesReceived   int        `json:"batchesReceived"`
	LastBatchIndex    int        `json:"lastBatchIndex"`
	TotalReceived     int        `json:"totalReceived"`
	NewEventsAdded    int        `json:"newEventsAdded"`
	DuplicatesSkipped int        `json:"duplicatesSkipped"`
	RepeatedViewsKept int        `json:"repeatedViewsKept"`
	UnavailableCount  int        `json:"unavailableCount"`
	DeletedCount      int        `json:"deletedCount"`
	PrivateCount      int        `json:"privateCount"`
	MissingTimeCount  int        `json:"missingTimeCount"`
	TotalStoredEvents int        `json:"totalStoredEvents"`
	UniqueVideos      int        `json:"uniqueVideos"`
	EarliestWatchedAt *time.Time `json:"earliestWatchedAt,omitempty"`
	LatestWatchedAt   *time.Time `json:"latestWatchedAt,omitempty"`
	ResumeCursor      string     `json:"resumeCursor,omitempty"`
	PersistenceMode   string     `json:"persistenceMode,omitempty"`
	Note              string     `json:"note,omitempty"`
}

type RecoveryEventInput struct {
	EventKey           string `json:"eventKey,omitempty"`
	VideoID            string `json:"videoId,omitempty"`
	SourceID           string `json:"sourceId,omitempty"`
	Title              string `json:"title,omitempty"`
	VideoURL           string `json:"videoUrl,omitempty"`
	ChannelName        string `json:"channelName,omitempty"`
	ChannelURL         string `json:"channelUrl,omitempty"`
	ChannelID          string `json:"channelId,omitempty"`
	WatchedAt          string `json:"watchedAt,omitempty"`
	DateLabel          string `json:"dateLabel,omitempty"`
	Availability       string `json:"availability,omitempty"`
	TimestampPrecision string `json:"timestampPrecision,omitempty"`
}

type HistoryRecoveryStartRequest struct {
	RunID        string `json:"runId,omitempty"`
	Source       string `json:"source,omitempty"`
	ResumeCursor string `json:"resumeCursor,omitempty"`
}

type HistoryRecoveryBatchRequest struct {
	RunID        string               `json:"runId"`
	Source       string               `json:"source,omitempty"`
	BatchIndex   int                  `json:"batchIndex"`
	ResumeCursor string               `json:"resumeCursor,omitempty"`
	IsFinal      bool                 `json:"isFinal,omitempty"`
	Entries      []RecoveryEventInput `json:"entries"`
}

type HistoryRecoveryCompleteRequest struct {
	RunID        string `json:"runId"`
	Status       string `json:"status,omitempty"` // completed | paused | failed
	ResumeCursor string `json:"resumeCursor,omitempty"`
	Note         string `json:"note,omitempty"`
}

// DataPortabilityConnection stores an optional, separately authorized Google Data Portability OAuth grant
// for EEA/UK/Switzerland users on approved Google Cloud projects. Tokens are never serialized in API JSON.
type DataPortabilityConnection struct {
	UserID       string     `json:"userId"`
	Scope        string     `json:"scope"`
	AccessType   string     `json:"accessType,omitempty"` // one_time | time_based
	ConnectedAt  time.Time  `json:"connectedAt"`
	LastJobID    string     `json:"lastJobId,omitempty"`
	LastJobState string     `json:"lastJobState,omitempty"`
	LastSyncedAt *time.Time `json:"lastSyncedAt,omitempty"`
	AccessToken  string     `json:"-"`
	RefreshToken string     `json:"-"`
	TokenExpiry  time.Time  `json:"-"`
}

// HistorySourceCapability describes the real, verified status of one historical data source.
type HistorySourceCapability struct {
	ID                     string `json:"id"`
	Name                   string `json:"name"`
	Category               string `json:"category"` // official_api | account_storage | local_playback | manual_fallback | unavailable_api
	AuthSupported          bool   `json:"authSupported"`
	HistoricalAccessible   bool   `json:"historicalAccessible"`
	PaginationSupported    bool   `json:"paginationSupported"`
	TimestampsAvailable    bool   `json:"timestampsAvailable"`
	SuitableForThirdParty  bool   `json:"suitableForThirdParty"`
	Status                 string `json:"status"` // available | synced | partial | unavailable | manual_fallback | requires_approval | not_connected
	RequiresSeparateOAuth  bool   `json:"requiresSeparateOAuth,omitempty"`
	RegionRestriction      string `json:"regionRestriction,omitempty"`
	ItemCount              int    `json:"itemCount,omitempty"`
	Reason                 string `json:"reason"`
	LastCheckedAt          string `json:"lastCheckedAt"`
}

// HistorySourcesResponse reports all investigated historical watch-history sources honestly.
type HistorySourcesResponse struct {
	GoogleAuthenticated         bool                      `json:"googleAuthenticated"`
	GoogleEmail                 string                    `json:"googleEmail,omitempty"`
	YouTubeConnected            bool                      `json:"youtubeConnected"`
	YouTubeChannelTitle         string                    `json:"youtubeChannelTitle,omitempty"`
	YouTubeChannelID            string                    `json:"youtubeChannelId,omitempty"`
	YouTubeHasReadScope         bool                      `json:"youtubeHasReadScope"`
	GrantedScopes               []string                  `json:"grantedScopes,omitempty"`
	DataPortabilityEnabled      bool                      `json:"dataPortabilityEnabled"`
	DataPortabilityConnected    bool                      `json:"dataPortabilityConnected"`
	DataPortabilityLastJobID    string                    `json:"dataPortabilityLastJobId,omitempty"`
	DataPortabilityLastJobState string                    `json:"dataPortabilityLastJobState,omitempty"`
	ExternalYouTubeObservable   bool                      `json:"externalYouTubeObservable"`
	ExternalYouTubeNote         string                    `json:"externalYouTubeNote"`
	CheckedAt                   time.Time                 `json:"checkedAt"`
	Sources                     []HistorySourceCapability `json:"sources"`
}
