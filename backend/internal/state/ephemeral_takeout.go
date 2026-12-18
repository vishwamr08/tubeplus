package state

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func (s *EphemeralStore) SaveImportedHistory(_ context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if userID == "" {
		return nil
	}
	if source == "" {
		source = "google_takeout"
	}
	if s.importedHistory == nil {
		s.importedHistory = make(map[string]models.ImportedWatchHistoryRecord)
	}
	now := time.Now().UTC()
	copied := make([]models.ImportedWatchHistoryEntry, len(entries))
	copy(copied, entries)
	for i := range copied {
		copied[i].Source = source
		if copied[i].ImportedAt.IsZero() {
			copied[i].ImportedAt = now
		}
	}
	s.importedHistory[userID] = models.ImportedWatchHistoryRecord{
		Source:     source,
		ImportedAt: now,
		Entries:    copied,
	}
	return nil
}

func (s *EphemeralStore) GetImportedHistory(_ context.Context, userID string, limit int) (*models.ImportedWatchHistorySummary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rec, ok := s.importedHistory[userID]
	if !ok || len(rec.Entries) == 0 {
		return &models.ImportedWatchHistorySummary{
			Source: "google_takeout",
			Count:  0,
			Items:  []models.ImportedWatchHistoryEntry{},
		}, nil
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > len(rec.Entries) {
		limit = len(rec.Entries)
	}
	items := make([]models.ImportedWatchHistoryEntry, limit)
	copy(items, rec.Entries[:limit])

	chFreq := make(map[string]int)
	for _, e := range rec.Entries {
		if ch := strings.TrimSpace(e.ChannelName); ch != "" {
			chFreq[ch]++
		}
	}
	type chCount struct {
		name  string
		count int
	}
	chList := make([]chCount, 0, len(chFreq))
	for name, cnt := range chFreq {
		chList = append(chList, chCount{name: name, count: cnt})
	}
	sort.Slice(chList, func(i, j int) bool {
		if chList[i].count != chList[j].count {
			return chList[i].count > chList[j].count
		}
		return chList[i].name < chList[j].name
	})
	topChannels := make([]string, 0, 8)
	for i := 0; i < len(chList) && i < 8; i++ {
		topChannels = append(topChannels, chList[i].name)
	}

	importedAt := rec.ImportedAt
	return &models.ImportedWatchHistorySummary{
		Source:      rec.Source,
		ImportedAt:  &importedAt,
		Count:       len(rec.Entries),
		Items:       items,
		TopChannels: topChannels,
	}, nil
}

func (s *EphemeralStore) ClearImportedHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.importedHistory != nil {
		delete(s.importedHistory, userID)
	}
	return nil
}
