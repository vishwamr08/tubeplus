package models

import "time"

// TakeoutImportState represents the persistent, account-specific YouTube Takeout import lifecycle.
type TakeoutImportState string

const (
	TakeoutStateNotImported        TakeoutImportState = "NOT_IMPORTED"
	TakeoutStateUploadPending      TakeoutImportState = "UPLOAD_PENDING"
	TakeoutStateProcessing         TakeoutImportState = "PROCESSING"
	TakeoutStateCompleted          TakeoutImportState = "COMPLETED"
	TakeoutStatePartiallyCompleted TakeoutImportState = "PARTIALLY_COMPLETED"
	TakeoutStateFailed             TakeoutImportState = "FAILED"
)

// MetadataRecoveryStatus tracks whether a history record's real YouTube metadata has been recovered.
const (
	MetadataStatusPending     = "pending"
	MetadataStatusResolved    = "resolved"
	MetadataStatusUnavailable = "unavailable"
	MetadataStatusFailed      = "failed"
)

type ImportedWatchHistoryEntry struct {
	ID                    string     `json:"id"`
	EventKey              string     `json:"eventKey,omitempty"`
	VideoID               string     `json:"videoId"`
	SourceID              string     `json:"sourceId"`
	Title                 string     `json:"title"`
	OriginalTitle         string     `json:"originalTitle,omitempty"`
	VideoURL              string     `json:"videoUrl"`
	ThumbnailURL          string     `json:"thumbnailUrl,omitempty"`
	ChannelName           string     `json:"channelName"`
	ChannelURL            string     `json:"channelUrl,omitempty"`
	ChannelID             string     `json:"channelId,omitempty"`
	ChannelAvatar         string     `json:"channelAvatar,omitempty"`
	PlaylistID            string     `json:"playlistId,omitempty"`
	PlaylistTitle         string     `json:"playlistTitle,omitempty"`
	DurationSeconds       int        `json:"durationSeconds,omitempty"`
	IsShort               bool       `json:"isShort,omitempty"`
	WatchedAt             time.Time  `json:"watchedAt"`
	ImportedAt            time.Time  `json:"importedAt"`
	CreatedAt             time.Time  `json:"createdAt,omitempty"`
	UpdatedAt             time.Time  `json:"updatedAt,omitempty"`
	DateLabel             string     `json:"dateLabel,omitempty"`
	Availability          string     `json:"availability,omitempty"`       // available | unavailable | deleted | private
	TimestampPrecision    string     `json:"timestampPrecision,omitempty"` // exact | date | section | unknown
	MetadataStatus        string     `json:"metadataStatus,omitempty"`     // pending | resolved | unavailable | failed
	MetadataAttempts      int        `json:"metadataAttempts,omitempty"`
	MetadataLastAttemptAt *time.Time `json:"metadataLastAttemptAt,omitempty"`
	MetadataError         string     `json:"metadataError,omitempty"`
	ImportBatchID         string     `json:"importBatchId,omitempty"`
	RecoveryRunID         string     `json:"recoveryRunId,omitempty"`
	Source                string     `json:"source"`
}

// TakeoutImportStatusRecord is the persistent backend/DB source of truth for whether an account
// has completed its initial Google Takeout import.
type TakeoutImportStatusRecord struct {
	UserID                  string             `json:"userId"`
	GoogleSub               string             `json:"googleSub,omitempty"`
	Status                  TakeoutImportState `json:"status"`
	InitialCompletedAt      *time.Time         `json:"initialCompletedAt,omitempty"`
	LastSuccessfulImportAt  *time.Time         `json:"lastSuccessfulImportAt,omitempty"`
	ActiveJobID             string             `json:"activeJobId,omitempty"`
	TotalRecordsDetected    int                `json:"totalRecordsDetected"`
	ValidVideoRecords       int                `json:"validVideoRecords"`
	SuccessfullyImported    int                `json:"successfullyImported"`
	FailedRecords           int                `json:"failedRecords"`
	DuplicateRecordsSkipped int                `json:"duplicateRecordsSkipped"`
	MetadataRecovered       int                `json:"metadataRecovered"`
	MetadataUnavailable     int                `json:"metadataUnavailable"`
	MetadataPending         int                `json:"metadataPending"`
	TotalStoredRecords      int                `json:"totalStoredRecords"`
	ProcessingCheckpoint    string             `json:"processingCheckpoint,omitempty"`
	ImportVersion           int                `json:"importVersion"`
	LastError               string             `json:"lastError,omitempty"`
	PersistenceMode         string             `json:"persistenceMode,omitempty"`
	LatestJob               *TakeoutImportJob  `json:"latestJob,omitempty"`
	CreatedAt               time.Time          `json:"createdAt"`
	UpdatedAt               time.Time          `json:"updatedAt"`
}

// TakeoutImportJob tracks one Takeout upload/import execution including checkpoints and report stats.
type TakeoutImportJob struct {
	JobID                  string             `json:"jobId"`
	UserID                 string             `json:"userId"`
	GoogleSub              string             `json:"googleSub,omitempty"`
	Filename               string             `json:"filename"`
	SourceEntry            string             `json:"sourceEntry,omitempty"`
	FileFormat             string             `json:"fileFormat,omitempty"`
	FileSizeBytes          int64              `json:"fileSizeBytes"`
	StagedFilePath         string             `json:"-"`
	Status                 TakeoutImportState `json:"status"`
	Phase                  string             `json:"phase"` // uploaded | validating | parsing | saving | recovering_metadata | completed | partially_completed | failed
	TotalRecordsDetected   int                `json:"totalRecordsDetected"`
	ValidVideoRecords      int                `json:"validVideoRecords"`
	RecordsProcessed       int                `json:"recordsProcessed"`
	SuccessfullyImported   int                `json:"successfullyImported"`
	ExistingRecordsSkipped int                `json:"existingRecordsSkipped"`
	MetadataRecovered      int                `json:"metadataRecovered"`
	MetadataUnavailable    int                `json:"metadataUnavailable"`
	FailedRecords          int                `json:"failedRecords"`
	LastCompletedBatch     int                `json:"lastCompletedBatch"`
	ProcessingCheckpoint   string             `json:"processingCheckpoint,omitempty"`
	ImportVersion          int                `json:"importVersion"`
	IsIncremental          bool               `json:"isIncremental"`
	DurationMs             int64              `json:"durationMs"`
	LastError              string             `json:"lastError,omitempty"`
	StartedAt              time.Time          `json:"startedAt"`
	UpdatedAt              time.Time          `json:"updatedAt"`
	CompletedAt            *time.Time         `json:"completedAt,omitempty"`
	CanResume              bool               `json:"canResume,omitempty"`
}

// TakeoutMetadataCacheEntry stores resolved metadata for a YouTube video ID so repeated imports
// and multiple accounts never re-fetch already-resolved videos.
type TakeoutMetadataCacheEntry struct {
	VideoID         string    `json:"videoId"`
	Title           string    `json:"title"`
	ChannelName     string    `json:"channelName"`
	ChannelID       string    `json:"channelId,omitempty"`
	ChannelURL      string    `json:"channelUrl,omitempty"`
	ChannelAvatar   string    `json:"channelAvatar,omitempty"`
	ThumbnailURL    string    `json:"thumbnailUrl,omitempty"`
	DurationSeconds int       `json:"durationSeconds,omitempty"`
	IsShort         bool      `json:"isShort,omitempty"`
	Availability    string    `json:"availability"`
	MetadataStatus  string    `json:"metadataStatus"` // resolved | unavailable | pending | failed
	Provider        string    `json:"provider,omitempty"`
	Attempts        int       `json:"attempts"`
	LastError       string    `json:"lastError,omitempty"`
	ExpiresAt       time.Time `json:"expiresAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

// TakeoutMetadataStatus summarizes background metadata recovery progress for an account.
type TakeoutMetadataStatus struct {
	Total       int  `json:"total"`
	Pending     int  `json:"pending"`
	Resolved    int  `json:"resolved"`
	Unavailable int  `json:"unavailable"`
	Failed      int  `json:"failed"`
	Running     bool `json:"running"`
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
	Source            string                      `json:"source"`
	ImportedAt        *time.Time                  `json:"importedAt,omitempty"`
	Count             int                         `json:"count"`
	UniqueVideos      int                         `json:"uniqueVideos,omitempty"`
	RepeatedViews     int                         `json:"repeatedViews,omitempty"`
	UnavailableCount  int                         `json:"unavailableCount,omitempty"`
	DeletedCount      int                         `json:"deletedCount,omitempty"`
	PrivateCount      int                         `json:"privateCount,omitempty"`
	TotalParsed       int                         `json:"totalParsed,omitempty"`
	SkippedCount      int                         `json:"skippedCount,omitempty"`
	NewEventsAdded    int                         `json:"newEventsAdded,omitempty"`
	DuplicatesSkipped int                         `json:"duplicatesSkipped,omitempty"`
	MetadataPending   int                         `json:"metadataPending,omitempty"`
	MetadataResolved  int                         `json:"metadataResolved,omitempty"`
	SourceEntry       string                      `json:"sourceEntry,omitempty"`
	PersistenceMode   string                      `json:"persistenceMode,omitempty"`
	TotalMatched      int                         `json:"totalMatched,omitempty"`
	Offset            int                         `json:"offset,omitempty"`
	NextOffset        int                         `json:"nextOffset,omitempty"`
	HasMore           bool                        `json:"hasMore,omitempty"`
	Items             []ImportedWatchHistoryEntry `json:"items"`
	TopChannels       []string                    `json:"topChannels,omitempty"`
	TopTopics         []string                    `json:"topTopics,omitempty"`
	LatestReport      *HistoryRecoveryReport      `json:"latestReport,omitempty"`
	ImportStatus      *TakeoutImportStatusRecord  `json:"importStatus,omitempty"`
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
	OriginalTitle      string `json:"originalTitle,omitempty"`
	VideoURL           string `json:"videoUrl,omitempty"`
	ThumbnailURL       string `json:"thumbnailUrl,omitempty"`
	ChannelName        string `json:"channelName,omitempty"`
	ChannelURL         string `json:"channelUrl,omitempty"`
	ChannelID          string `json:"channelId,omitempty"`
	PlaylistID         string `json:"playlistId,omitempty"`
	PlaylistTitle      string `json:"playlistTitle,omitempty"`
	WatchedAt          string `json:"watchedAt,omitempty"`
	DateLabel          string `json:"dateLabel,omitempty"`
	Availability       string `json:"availability,omitempty"`
	TimestampPrecision string `json:"timestampPrecision,omitempty"`
	MetadataStatus     string `json:"metadataStatus,omitempty"`
	IsShort            bool   `json:"isShort,omitempty"`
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
	ID                    string `json:"id"`
	Name                  string `json:"name"`
	Category              string `json:"category"` // official_api | account_storage | local_playback | manual_fallback | unavailable_api
	AuthSupported         bool   `json:"authSupported"`
	HistoricalAccessible  bool   `json:"historicalAccessible"`
	PaginationSupported   bool   `json:"paginationSupported"`
	TimestampsAvailable   bool   `json:"timestampsAvailable"`
	SuitableForThirdParty bool   `json:"suitableForThirdParty"`
	Status                string `json:"status"` // available | synced | partial | unavailable | manual_fallback | requires_approval | not_connected
	RequiresSeparateOAuth bool   `json:"requiresSeparateOAuth,omitempty"`
	RegionRestriction     string `json:"regionRestriction,omitempty"`
	ItemCount             int    `json:"itemCount,omitempty"`
	Reason                string `json:"reason"`
	LastCheckedAt         string `json:"lastCheckedAt"`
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
