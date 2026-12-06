package history

import (
	"context"
	"errors"

	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type Service struct {
	store database.Store
}

func NewService(store database.Store) *Service {
	return &Service{store: store}
}

func (s *Service) Record(ctx context.Context, userID, videoID string, positionSeconds int, completed bool) error {
	if videoID == "" {
		return errors.New("videoId is required")
	}
	if positionSeconds < 0 {
		positionSeconds = 0
	}
	return s.store.RecordWatchHistory(ctx, userID, videoID, positionSeconds, completed)
}

func (s *Service) List(ctx context.Context, userID string) ([]models.Video, error) {
	return s.store.ListWatchHistory(ctx, userID)
}

func (s *Service) Clear(ctx context.Context, userID string) error {
	return s.store.ClearWatchHistory(ctx, userID)
}
