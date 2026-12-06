package playlists

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type Service struct {
	store database.Store
}

func NewService(store database.Store) *Service {
	return &Service{store: store}
}

func (s *Service) Create(ctx context.Context, userID, title, description string, isPublic bool) (*models.Playlist, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, errors.New("playlist title is required")
	}
	return s.store.CreatePlaylist(ctx, models.Playlist{
		ID:          uuid.NewString(),
		UserID:      userID,
		Title:       title,
		Description: strings.TrimSpace(description),
		IsPublic:    isPublic,
	})
}

func (s *Service) ListMine(ctx context.Context, userID string) ([]models.Playlist, error) {
	return s.store.ListUserPlaylists(ctx, userID)
}

func (s *Service) Get(ctx context.Context, playlistID string) (*models.Playlist, error) {
	return s.store.GetPlaylist(ctx, playlistID)
}

func (s *Service) AddItem(ctx context.Context, userID, playlistID, videoID string) error {
	if videoID == "" {
		return errors.New("videoId is required")
	}
	return s.store.AddPlaylistItem(ctx, userID, playlistID, videoID)
}

func (s *Service) RemoveItem(ctx context.Context, userID, playlistID, videoID string) error {
	return s.store.RemovePlaylistItem(ctx, userID, playlistID, videoID)
}
