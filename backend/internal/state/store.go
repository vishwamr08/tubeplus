package state

import (
	"context"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type Store interface {
	Close()
	Ping(ctx context.Context) error

	// Users, Google Identity & Preferences
	CreateUser(ctx context.Context, user models.UserProfile) error
	GetUserByEmail(ctx context.Context, email string) (*models.UserProfile, error)
	GetUserByID(ctx context.Context, id string) (*models.UserProfile, error)
	GetUserByGoogleSub(ctx context.Context, googleSub string) (*models.UserProfile, error)
	LinkGoogleAccount(ctx context.Context, userID, googleSub, avatarURL, displayName string) (*models.UserProfile, error)
	UpdateUserProfile(ctx context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error)
	UpdateUserPassword(ctx context.Context, userID, passwordHash string) error
	DeleteUserAccount(ctx context.Context, userID string) error
	CreatePasswordReset(ctx context.Context, userID, tokenHash string, expiresAt int64) error
	ConsumePasswordReset(ctx context.Context, tokenHash string) (string, error)
	GetUserPreferences(ctx context.Context, userID string) (*models.UserPreferences, error)
	SaveUserPreferences(ctx context.Context, prefs models.UserPreferences) error

	// Separate YouTube Channel OAuth Connection
	SaveYouTubeConnection(ctx context.Context, conn models.YouTubeConnection) error
	GetYouTubeConnection(ctx context.Context, userID string) (*models.YouTubeConnection, error)
	DeleteYouTubeConnection(ctx context.Context, userID string) error

	// Categories
	ListCategories(ctx context.Context) ([]models.Category, error)

	// Channels
	UpsertChannel(ctx context.Context, ch models.Channel) error
	GetChannel(ctx context.Context, id string, userID string) (*models.Channel, error)
	ToggleSubscription(ctx context.Context, userID string, ch models.Channel) (subscribed bool, count int64, err error)
	ListSubscriptions(ctx context.Context, userID string) ([]models.Channel, []models.Video, error)

	// Videos & Multi-Source Catalogue
	UpsertVideo(ctx context.Context, v models.Video) error
	GetVideo(ctx context.Context, id string, userID string) (*models.Video, error)
	ListVideos(ctx context.Context, category string, source string, shortsOnly bool, userID string) ([]models.Video, error)
	ListUserVideos(ctx context.Context, userID string) ([]models.Video, error)
	UpdateVideoMetadata(ctx context.Context, userID, videoID, title, description, category string, tags []string, isPublic bool, status string) (*models.Video, error)
	DeleteUserVideo(ctx context.Context, userID, videoID string) error
	ToggleLike(ctx context.Context, userID, videoID string) (liked bool, likesCount int64, err error)
	ToggleDislike(ctx context.Context, userID, videoID string) (disliked bool, likesCount, dislikesCount int64, err error)
	ListLikedVideos(ctx context.Context, userID string) ([]models.Video, error)

	// Comments
	ListComments(ctx context.Context, videoID, userID string) ([]models.Comment, error)
	AddComment(ctx context.Context, c models.Comment) error
	UpdateComment(ctx context.Context, userID, commentID, content string) (*models.Comment, error)
	DeleteComment(ctx context.Context, userID, commentID string) error
	ToggleCommentLike(ctx context.Context, userID, commentID string) (liked bool, count int64, err error)
	ReportComment(ctx context.Context, commentID string) error

	// History & Watch Later
	RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error
	RecordWatchHistoryWithStats(ctx context.Context, userID, videoID string, positionSec, watchedDurationSec, durationSec int, completed bool) error
	ListWatchHistory(ctx context.Context, userID string) ([]models.Video, error)
	DeleteWatchHistoryItem(ctx context.Context, userID, videoID string) error
	ClearWatchHistory(ctx context.Context, userID string) error
	SaveImportedHistory(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry) error
	SaveImportedHistoryWithMeta(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry, totalParsed int) error
	GetImportedHistory(ctx context.Context, userID string, limit int) (*models.ImportedWatchHistorySummary, error)
	QueryImportedHistory(ctx context.Context, userID, query, kind, dateGroup string, offset, limit int) (*models.ImportedWatchHistorySummary, error)
	DeleteImportedHistoryItem(ctx context.Context, userID, videoID string) error
	ClearImportedHistory(ctx context.Context, userID string) error
	ToggleWatchLater(ctx context.Context, userID, videoID string) (saved bool, err error)
	ListWatchLater(ctx context.Context, userID string) ([]models.Video, error)

	// Downloads & Recommendation Feedback
	UpsertDownload(ctx context.Context, d models.DownloadRecord) error
	ListDownloads(ctx context.Context, userID string) ([]models.DownloadRecord, error)
	DeleteDownload(ctx context.Context, userID, videoID string) error
	SaveRecommendationFeedback(ctx context.Context, fb models.RecommendationFeedback) error
	ListRecommendationFeedback(ctx context.Context, userID string) ([]models.RecommendationFeedback, error)
	DeleteRecommendationFeedback(ctx context.Context, userID, videoID, channelID, feedbackType string) error
	DeleteSearchHistoryItem(ctx context.Context, userID, idOrQuery string) error

	// Playlists
	CreatePlaylist(ctx context.Context, pl models.Playlist) (*models.Playlist, error)
	ListUserPlaylists(ctx context.Context, userID string) ([]models.Playlist, error)
	GetPlaylist(ctx context.Context, playlistID string) (*models.Playlist, error)
	UpdatePlaylist(ctx context.Context, userID, playlistID, title, description string, isPublic bool) (*models.Playlist, error)
	DeletePlaylist(ctx context.Context, userID, playlistID string) error
	AddPlaylistItem(ctx context.Context, userID, playlistID, videoID string) error
	RemovePlaylistItem(ctx context.Context, userID, playlistID, videoID string) error
	ReorderPlaylistItems(ctx context.Context, userID, playlistID string, videoIDs []string) error

	// Notifications & Search History
	CreateNotification(ctx context.Context, n models.Notification) error
	ListNotifications(ctx context.Context, userID string, limit int) ([]models.Notification, int, error)
	MarkNotificationRead(ctx context.Context, userID, notifID string) error
	MarkAllNotificationsRead(ctx context.Context, userID string) error
	DeleteNotification(ctx context.Context, userID, notifID string) error
	RecordSearchQuery(ctx context.Context, userID, query, source string) error
	ListSearchHistory(ctx context.Context, userID string, limit int) ([]models.SearchHistoryItem, error)
	ClearSearchHistory(ctx context.Context, userID string) error

	// Creator Analytics
	GetCreatorDashboard(ctx context.Context, userID string) (*models.CreatorDashboard, error)

	// Watch Together Sessions
	SaveWatchSession(ctx context.Context, state models.WatchSyncState) error
	GetWatchSession(ctx context.Context, roomCode string) (*models.WatchSyncState, error)

	// Discovery Source Health
	SaveSourceHealth(ctx context.Context, h models.SourceHealth) error
	ListSourceHealth(ctx context.Context) ([]models.SourceHealth, error)

	// User Feedback
	SaveFeedback(ctx context.Context, fb models.FeedbackItem) error
}

// TakeoutPersistenceStore is implemented by EphemeralStore and PostgresStore for
// account-specific one-time Takeout import status, resumable jobs, incremental upserts,
// and persistent video metadata recovery caching.
type TakeoutPersistenceStore interface {
	UpsertImportedHistoryBatch(ctx context.Context, userID, batchID string, entries []models.ImportedWatchHistoryEntry) (added int, updated int, skipped int, err error)
	GetTakeoutImportStatus(ctx context.Context, userID string) (*models.TakeoutImportStatusRecord, error)
	SaveTakeoutImportStatus(ctx context.Context, status models.TakeoutImportStatusRecord) error
	SaveTakeoutImportJob(ctx context.Context, job models.TakeoutImportJob) error
	GetTakeoutImportJob(ctx context.Context, userID, jobID string) (*models.TakeoutImportJob, error)
	GetLatestTakeoutImportJob(ctx context.Context, userID string) (*models.TakeoutImportJob, error)
	ListResumableTakeoutJobs(ctx context.Context) ([]models.TakeoutImportJob, error)
	GetPendingMetadataEntries(ctx context.Context, userID string, maxAttempts, limit int) ([]models.ImportedWatchHistoryEntry, error)
	ApplyMetadataUpdates(ctx context.Context, userID string, entries []models.ImportedWatchHistoryEntry) (int, error)
	GetMetadataCacheBatch(ctx context.Context, videoIDs []string) (map[string]models.TakeoutMetadataCacheEntry, error)
	PutMetadataCacheBatch(ctx context.Context, entries []models.TakeoutMetadataCacheEntry) error
	GetMetadataStatus(ctx context.Context, userID string) (*models.TakeoutMetadataStatus, error)
}
