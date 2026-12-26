package state

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func (s *EphemeralStore) SaveImportedHistory(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry) error {
	return s.SaveImportedHistoryWithMeta(ctx, userID, source, entries, len(entries))
}

func (s *EphemeralStore) SaveImportedHistoryWithMeta(_ context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry, totalParsed int) error {
	s.mu.Lock()
	if userID == "" {
		s.mu.Unlock()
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
	if totalParsed < len(copied) {
		totalParsed = len(copied)
	}
	s.importedHistory[userID] = models.ImportedWatchHistoryRecord{
		Source:      source,
		ImportedAt:  now,
		TotalParsed: totalParsed,
		Entries:     copied,
	}
	if s.importedKeys != nil {
		delete(s.importedKeys, userID)
	}
	if s.importedStats != nil {
		s.importedStats[userID] = computeImportedStatsLocked(copied)
	}
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func computeImportedStatsLocked(entries []models.ImportedWatchHistoryEntry) importedHistoryCachedStats {
	chFreq := make(map[string]int)
	sampleLimit := len(entries)
	if sampleLimit > 15000 {
		sampleLimit = 15000
	}
	for _, e := range entries[:sampleLimit] {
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

	seenVideos := make(map[string]struct{}, len(entries))
	unavailCount := 0
	deletedCount := 0
	privateCount := 0
	missingTime := 0
	var earliest *time.Time
	var latest *time.Time
	for _, e := range entries {
		if e.VideoID != "" {
			seenVideos[e.VideoID] = struct{}{}
		}
		switch DetectVideoAvailability(e.SourceID, e.Title, e.Availability) {
		case "deleted":
			deletedCount++
		case "private":
			privateCount++
		case "unavailable":
			unavailCount++
		}
		if e.TimestampPrecision == "unknown" || e.WatchedAt.IsZero() {
			missingTime++
		} else {
			t := e.WatchedAt.UTC()
			if earliest == nil || t.Before(*earliest) {
				tc := t
				earliest = &tc
			}
			if latest == nil || t.After(*latest) {
				tc := t
				latest = &tc
			}
		}
	}
	return importedHistoryCachedStats{
		uniqueVideos:     len(seenVideos),
		unavailableCount: unavailCount,
		deletedCount:     deletedCount,
		privateCount:     privateCount,
		missingTimeCount: missingTime,
		earliest:         earliest,
		latest:           latest,
		topChannels:      topChannels,
		entryCount:       len(entries),
	}
}

func (s *EphemeralStore) GetImportedHistory(ctx context.Context, userID string, limit int) (*models.ImportedWatchHistorySummary, error) {
	return s.QueryImportedHistory(ctx, userID, "", "all", "all", 0, limit)
}

func (s *EphemeralStore) QueryImportedHistory(_ context.Context, userID, query, kind, dateGroup string, offset, limit int) (*models.ImportedWatchHistorySummary, error) {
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
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	if offset < 0 {
		offset = 0
	}

	q := strings.ToLower(strings.TrimSpace(query))
	k := strings.ToLower(strings.TrimSpace(kind))
	d := strings.ToLower(strings.TrimSpace(dateGroup))
	now := time.Now()
	startOfToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	startOfYesterday := startOfToday.AddDate(0, 0, -1)
	startOfWeek := startOfToday.AddDate(0, 0, -7)
	startOfMonth := startOfToday.AddDate(0, 0, -30)

	isUnfiltered := q == "" && (k == "" || k == "all") && (d == "" || d == "all")
	var items []models.ImportedWatchHistoryEntry
	totalMatched := 0

	if isUnfiltered {
		totalMatched = len(rec.Entries)
		if offset < totalMatched {
			end := offset + limit
			if end > totalMatched {
				end = totalMatched
			}
			items = make([]models.ImportedWatchHistoryEntry, end-offset)
			copy(items, rec.Entries[offset:end])
		} else {
			items = []models.ImportedWatchHistoryEntry{}
		}
	} else {
		items = make([]models.ImportedWatchHistoryEntry, 0, limit)
		for _, e := range rec.Entries {
			if q != "" {
				if !strings.Contains(strings.ToLower(e.Title), q) &&
					!strings.Contains(strings.ToLower(e.ChannelName), q) &&
					!strings.Contains(strings.ToLower(e.VideoID), q) {
					continue
				}
			}
			if k == "shorts" || k == "videos" {
				isShort := strings.Contains(strings.ToLower(e.VideoURL), "/shorts/") || strings.Contains(strings.ToLower(e.Title), "#shorts")
				if k == "shorts" && !isShort {
					continue
				}
				if k == "videos" && isShort {
					continue
				}
			}
			if d != "" && d != "all" {
				wt := e.WatchedAt.In(now.Location())
				switch d {
				case "today":
					if wt.Before(startOfToday) {
						continue
					}
				case "yesterday":
					if wt.Before(startOfYesterday) || !wt.Before(startOfToday) {
						continue
					}
				case "week":
					if wt.Before(startOfWeek) {
						continue
					}
				case "month":
					if wt.Before(startOfMonth) {
						continue
					}
				case "older":
					if !wt.Before(startOfMonth) {
						continue
					}
				}
			}
			if totalMatched >= offset && len(items) < limit {
				items = append(items, e)
			}
			totalMatched++
		}
	}

	importedAt := rec.ImportedAt
	nextOffset := offset + len(items)
	hasMore := nextOffset < totalMatched
	totalParsed := rec.TotalParsed
	if totalParsed < len(rec.Entries) {
		totalParsed = len(rec.Entries)
	}
	stats, hasStats := s.importedStats[userID]
	if !hasStats || stats.entryCount != len(rec.Entries) {
		stats = computeImportedStatsLocked(rec.Entries)
	}
	var latestRep *models.HistoryRecoveryReport
	if s.recoveryReports != nil {
		if rep, exists := s.recoveryReports[userID]; exists {
			rc := rep
			applyStatsToReport(&rc, stats)
			latestRep = &rc
		}
	}
	topCh := stats.topChannels
	if topCh == nil {
		topCh = []string{}
	}
	return &models.ImportedWatchHistorySummary{
		Source:           rec.Source,
		ImportedAt:       &importedAt,
		Count:            len(rec.Entries),
		UniqueVideos:     stats.uniqueVideos,
		RepeatedViews:    maxInt(0, len(rec.Entries)-stats.uniqueVideos),
		UnavailableCount: stats.unavailableCount,
		DeletedCount:     stats.deletedCount,
		PrivateCount:     stats.privateCount,
		TotalParsed:      totalParsed,
		TotalMatched:     totalMatched,
		Offset:           offset,
		NextOffset:       nextOffset,
		HasMore:          hasMore,
		Items:            items,
		TopChannels:      topCh,
		LatestReport:     latestRep,
	}, nil
}

func (s *EphemeralStore) DeleteImportedHistoryItem(_ context.Context, userID, videoID string) error {
	s.mu.Lock()
	if s.importedHistory != nil {
		if rec, ok := s.importedHistory[userID]; ok {
			trimmedID := strings.TrimSpace(videoID)
			rawTarget := strings.TrimPrefix(trimmedID, "yt_")
			filtered := make([]models.ImportedWatchHistoryEntry, 0, len(rec.Entries))
			for _, e := range rec.Entries {
				if e.EventKey == trimmedID || e.ID == trimmedID || e.VideoID == trimmedID || (rawTarget != "" && e.SourceID == rawTarget) {
					continue
				}
				filtered = append(filtered, e)
			}
			rec.Entries = filtered
			s.importedHistory[userID] = rec
			if s.importedKeys != nil {
				delete(s.importedKeys, userID)
			}
			if s.importedStats != nil {
				s.importedStats[userID] = computeImportedStatsLocked(filtered)
			}
			s.markSnapshotDirtyLocked()
		}
	}
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) ClearImportedHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	if s.importedHistory != nil {
		delete(s.importedHistory, userID)
	}
	if s.importedKeys != nil {
		delete(s.importedKeys, userID)
	}
	if s.importedStats != nil {
		delete(s.importedStats, userID)
	}
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}
