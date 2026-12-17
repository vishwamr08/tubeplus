package models

import "time"

// DownloadRecord stores cross-session metadata for legitimately downloaded videos.
type DownloadRecord struct {
	ID            string     `json:"id"`
	UserID        string     `json:"userId"`
	VideoID       string     `json:"videoId"`
	Title         string     `json:"title"`
	ChannelID     string     `json:"channelId,omitempty"`
	ChannelName   string     `json:"channelName,omitempty"`
	ThumbnailURL  string     `json:"thumbnailUrl,omitempty"`
	SourceType    SourceType `json:"sourceType"`
	Quality       string     `json:"quality"`
	MimeType      string     `json:"mimeType,omitempty"`
	FileSizeBytes int64      `json:"fileSizeBytes"`
	Status        string     `json:"status"` // completed, failed, cancelled, paused, downloading
	ErrorMessage  string     `json:"errorMessage,omitempty"`
	LocalFileURI  string     `json:"localFileUri,omitempty"`
	DownloadedAt  time.Time  `json:"downloadedAt"`
	UpdatedAt     time.Time  `json:"updatedAt,omitempty"`
}

// RecommendationFeedback captures explicit user signals ("Not interested", "Don't recommend channel").
type RecommendationFeedback struct {
	ID           string    `json:"id"`
	UserID       string    `json:"userId"`
	VideoID      string    `json:"videoId,omitempty"`
	ChannelID    string    `json:"channelId,omitempty"`
	FeedbackType string    `json:"feedbackType"` // not_interested | dont_recommend_channel
	Reason       string    `json:"reason,omitempty"`
	CreatedAt    time.Time `json:"createdAt"`
}
