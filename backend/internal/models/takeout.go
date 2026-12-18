package models

import "time"

type ImportedWatchHistoryEntry struct {
	ID          string    `json:"id"`
	VideoID     string    `json:"videoId"`
	SourceID    string    `json:"sourceId"`
	Title       string    `json:"title"`
	VideoURL    string    `json:"videoUrl"`
	ChannelName string    `json:"channelName"`
	ChannelURL  string    `json:"channelUrl,omitempty"`
	ChannelID   string    `json:"channelId,omitempty"`
	WatchedAt   time.Time `json:"watchedAt"`
	ImportedAt  time.Time `json:"importedAt"`
	Source      string    `json:"source"`
}

type ImportedWatchHistoryRecord struct {
	Source     string                      `json:"source"`
	ImportedAt time.Time                   `json:"importedAt"`
	Entries    []ImportedWatchHistoryEntry `json:"entries"`
}

type ImportedWatchHistorySummary struct {
	Source      string                      `json:"source"`
	ImportedAt  *time.Time                  `json:"importedAt,omitempty"`
	Count       int                         `json:"count"`
	Items       []ImportedWatchHistoryEntry `json:"items"`
	TopChannels []string                    `json:"topChannels,omitempty"`
	TopTopics   []string                    `json:"topTopics,omitempty"`
}
