package state

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func (s *EphemeralStore) UpsertDownload(_ context.Context, d models.DownloadRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d.UserID == "" || d.VideoID == "" {
		return nil
	}
	if s.downloads == nil {
		s.downloads = make(map[string]map[string]models.DownloadRecord)
	}
	if s.downloads[d.UserID] == nil {
		s.downloads[d.UserID] = make(map[string]models.DownloadRecord)
	}
	now := time.Now().UTC()
	if d.ID == "" {
		if cur, ok := s.downloads[d.UserID][d.VideoID]; ok && cur.ID != "" {
			d.ID = cur.ID
		} else {
			d.ID = uuid.NewString()
		}
	}
	if d.DownloadedAt.IsZero() {
		d.DownloadedAt = now
	}
	d.UpdatedAt = now
	s.downloads[d.UserID][d.VideoID] = d
	s.triggerAsyncSnapshotLocked()
	return nil
}

func (s *EphemeralStore) ListDownloads(_ context.Context, userID string) ([]models.DownloadRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	m := s.downloads[userID]
	out := make([]models.DownloadRecord, 0, len(m))
	for _, rec := range m {
		out = append(out, rec)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].DownloadedAt.After(out[j].DownloadedAt)
	})
	return out, nil
}

func (s *EphemeralStore) DeleteDownload(_ context.Context, userID, videoID string) error {
	s.mu.Lock()
	changed := false
	if s.downloads[userID] != nil {
		if _, ok := s.downloads[userID][videoID]; ok {
			delete(s.downloads[userID], videoID)
			s.markSnapshotDirtyLocked()
			changed = true
		}
	}
	s.mu.Unlock()
	if changed {
		s.triggerAsyncSnapshot()
	}
	return nil
}

func (s *EphemeralStore) SaveRecommendationFeedback(_ context.Context, fb models.RecommendationFeedback) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if fb.UserID == "" || (fb.FeedbackType != "not_interested" && fb.FeedbackType != "dont_recommend_channel") {
		return nil
	}
	if fb.ID == "" {
		fb.ID = uuid.NewString()
	}
	if fb.CreatedAt.IsZero() {
		fb.CreatedAt = time.Now().UTC()
	}
	items := s.recFeedback[fb.UserID]
	for _, existing := range items {
		if existing.FeedbackType == fb.FeedbackType && existing.VideoID == fb.VideoID && existing.ChannelID == fb.ChannelID {
			return nil
		}
	}
	s.recFeedback[fb.UserID] = append(items, fb)
	return nil
}

func (s *EphemeralStore) ListRecommendationFeedback(_ context.Context, userID string) ([]models.RecommendationFeedback, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src := s.recFeedback[userID]
	out := make([]models.RecommendationFeedback, len(src))
	copy(out, src)
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.After(out[j].CreatedAt)
	})
	return out, nil
}

func (s *EphemeralStore) DeleteRecommendationFeedback(_ context.Context, userID, videoID, channelID, feedbackType string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.recFeedback[userID]
	if len(items) == 0 {
		return nil
	}
	kept := make([]models.RecommendationFeedback, 0, len(items))
	for _, it := range items {
		if (feedbackType == "" || it.FeedbackType == feedbackType) &&
			(videoID == "" || it.VideoID == videoID) &&
			(channelID == "" || it.ChannelID == channelID) {
			continue
		}
		kept = append(kept, it)
	}
	s.recFeedback[userID] = kept
	return nil
}

func (s *EphemeralStore) DeleteSearchHistoryItem(_ context.Context, userID, idOrQuery string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := s.searchHistory[userID]
	if len(items) == 0 {
		return nil
	}
	needle := strings.TrimSpace(idOrQuery)
	kept := make([]models.SearchHistoryItem, 0, len(items))
	for _, it := range items {
		if it.ID == needle || strings.EqualFold(strings.TrimSpace(it.Query), needle) {
			continue
		}
		kept = append(kept, it)
	}
	s.searchHistory[userID] = kept
	return nil
}
