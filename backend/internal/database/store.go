package database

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
	ToggleLike(ctx context.Context, userID, videoID string) (liked bool, likesCount int64, err error)
	ListLikedVideos(ctx context.Context, userID string) ([]models.Video, error)

	// Comments
	ListComments(ctx context.Context, videoID string) ([]models.Comment, error)
	AddComment(ctx context.Context, c models.Comment) error

	// History & Watch Later
	RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error
	ListWatchHistory(ctx context.Context, userID string) ([]models.Video, error)
	ClearWatchHistory(ctx context.Context, userID string) error
	ToggleWatchLater(ctx context.Context, userID, videoID string) (saved bool, err error)
	ListWatchLater(ctx context.Context, userID string) ([]models.Video, error)

	// Playlists
	CreatePlaylist(ctx context.Context, pl models.Playlist) (*models.Playlist, error)
	ListUserPlaylists(ctx context.Context, userID string) ([]models.Playlist, error)
	GetPlaylist(ctx context.Context, playlistID string) (*models.Playlist, error)
	AddPlaylistItem(ctx context.Context, userID, playlistID, videoID string) error
	RemovePlaylistItem(ctx context.Context, userID, playlistID, videoID string) error

	// Watch Together Sessions
	SaveWatchSession(ctx context.Context, state models.WatchSyncState) error
	GetWatchSession(ctx context.Context, roomCode string) (*models.WatchSyncState, error)

	// Discovery Source Health
	SaveSourceHealth(ctx context.Context, h models.SourceHealth) error
	ListSourceHealth(ctx context.Context) ([]models.SourceHealth, error)
}
