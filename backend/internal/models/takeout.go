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
