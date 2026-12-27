package state

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const MaxRecoveryBatchSize = 500

// DetectVideoAvailability classifies video availability honestly from title/status/id without fabricating metadata.
// IMPORTANT: Never mark an entry unavailable solely because rawVideoID is empty; callers decide whether to skip
// non-video HTML cells (empty right-aligned divs, "Products:" captions) or preserve genuine removed placeholders.
func DetectVideoAvailability(rawVideoID, title, explicit string) string {
	switch strings.ToLower(strings.TrimSpace(explicit)) {
	case "deleted", "private", "unavailable", "available":
		return strings.ToLower(strings.TrimSpace(explicit))
	}
	t := strings.ToLower(strings.TrimSpace(title))
	if t == "" {
		return "available"
	}
	if t == "[deleted video]" ||
		t == "deleted video" ||
		strings.Contains(t, "[deleted video]") ||
		strings.Contains(t, "this video has been deleted") ||
		strings.Contains(t, "watched a deleted video") {
		return "deleted"
	}
	if t == "[private video]" ||
		t == "private video" ||
		strings.Contains(t, "[private video]") ||
		strings.Contains(t, "this video is private") ||
		strings.Contains(t, "watched a private video") {
		return "private"
	}
	if t == "[unavailable video]" ||
		t == "unavailable video" ||
		t == "video unavailable" ||
		t == "unavailable" ||
		strings.Contains(t, "[unavailable video]") ||
		strings.Contains(t, "this video is unavailable") ||
		strings.Contains(t, "this video is no longer available") ||
		strings.Contains(t, "watched a video that has been removed") ||
		strings.Contains(t, "a video that has been removed") ||
		strings.Contains(t, "video has been removed by the uploader") {
		return "unavailable"
	}
	return "available"
}

func computeRecoveryEventKey(source, videoID, watchedAtKey, dateLabel, availability, explicit string) string {
	if exp := strings.TrimSpace(explicit); exp != "" {
		sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(source)) + "|exp|" + exp))
		return "evt_" + hex.EncodeToString(sum[:8])
	}
	raw := strings.Join([]string{
		strings.ToLower(strings.TrimSpace(source)),
		strings.TrimSpace(videoID),
		strings.TrimSpace(watchedAtKey),
		strings.ToLower(strings.TrimSpace(dateLabel)),
		strings.ToLower(strings.TrimSpace(availability)),
	}, "|")
	sum := sha256.Sum256([]byte(raw))
	return "evt_" + hex.EncodeToString(sum[:8])
}

func entryCanonicalEventKey(e models.ImportedWatchHistoryEntry) string {
	if e.EventKey != "" {
		return e.EventKey
	}
	tsKey := ""
	if !e.WatchedAt.IsZero() {
		tsKey = e.WatchedAt.UTC().Format(time.RFC3339)
	}
	return computeRecoveryEventKey(e.Source, e.VideoID, tsKey, e.DateLabel, e.Availability, "")
}

func applyStatsToReport(report *models.HistoryRecoveryReport, stats importedHistoryCachedStats) {
	report.TotalStoredEvents = stats.entryCount
	report.UniqueVideos = stats.uniqueVideos
	report.RepeatedViewsKept = maxInt(0, stats.entryCount-stats.uniqueVideos)
	report.UnavailableCount = stats.unavailableCount
	report.DeletedCount = stats.deletedCount
	report.PrivateCount = stats.privateCount
	report.MissingTimeCount = stats.missingTimeCount
	report.EarliestWatchedAt = stats.earliest
	report.LatestWatchedAt = stats.latest
}

func recomputeReportStatsLocked(report *models.HistoryRecoveryReport, entries []models.ImportedWatchHistoryEntry) {
	applyStatsToReport(report, computeImportedStatsLocked(entries))
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// StartOrResumeRecovery initializes a new recovery run or returns an existing run for resumption.
func (s *EphemeralStore) StartOrResumeRecovery(_ context.Context, userID string, req models.HistoryRecoveryStartRequest) (*models.HistoryRecoveryReport, error) {
	if userID == "" {
		return nil, errors.New("userId is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.recoveryReports == nil {
		s.recoveryReports = make(map[string]models.HistoryRecoveryReport)
	}
	now := time.Now().UTC()
	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = "tubeplus_account"
	}
	if req.RunID != "" {
		if existing, ok := s.recoveryReports[userID]; ok && existing.RunID == req.RunID {
			if existing.Status == "paused" || existing.Status == "failed" {
				existing.Status = "in_progress"
			}
			if req.ResumeCursor != "" {
				existing.ResumeCursor = req.ResumeCursor
			}
			existing.UpdatedAt = now
			recomputeReportStatsLocked(&existing, s.importedHistory[userID].Entries)
			s.recoveryReports[userID] = existing
			cp := existing
			return &cp, nil
		}
	}
	runID := strings.TrimSpace(req.RunID)
	if runID == "" {
		runID = "rec_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	}
	report := models.HistoryRecoveryReport{
		RunID:          runID,
		Source:         source,
		Status:         "in_progress",
		StartedAt:      now,
		UpdatedAt:      now,
		LastBatchIndex: -1,
		ResumeCursor:   strings.TrimSpace(req.ResumeCursor),
	}
	recomputeReportStatsLocked(&report, s.importedHistory[userID].Entries)
	s.recoveryReports[userID] = report
	cp := report
	return &cp, nil
}

// MergeImportedHistoryBatch idempotently merges a recovery batch into imported history,
// deduplicating only identical source events while preserving repeated views & original timestamps.
func (s *EphemeralStore) MergeImportedHistoryBatch(_ context.Context, userID string, req models.HistoryRecoveryBatchRequest) (*models.HistoryRecoveryReport, error) {
	if userID == "" {
		return nil, errors.New("userId is required")
	}
	if len(req.Entries) > MaxRecoveryBatchSize {
		return nil, fmt.Errorf("batch exceeds maximum size of %d entries", MaxRecoveryBatchSize)
	}
	s.mu.Lock()
	if s.importedHistory == nil {
		s.importedHistory = make(map[string]models.ImportedWatchHistoryRecord)
	}
	if s.recoveryReports == nil {
		s.recoveryReports = make(map[string]models.HistoryRecoveryReport)
	}
	now := time.Now().UTC()
	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = "tubeplus_account"
	}
	runID := strings.TrimSpace(req.RunID)
	if runID == "" {
		if existing, ok := s.recoveryReports[userID]; ok && existing.RunID != "" {
			runID = existing.RunID
		} else {
			runID = "rec_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
		}
	}

	report, hasReport := s.recoveryReports[userID]
	if !hasReport || report.RunID != runID {
		report = models.HistoryRecoveryReport{
			RunID:          runID,
			Source:         source,
			Status:         "in_progress",
			StartedAt:      now,
			UpdatedAt:      now,
			LastBatchIndex: -1,
		}
	}
	if source != "" {
		report.Source = source
	}

	rec := s.importedHistory[userID]
	if s.importedKeys == nil {
		s.importedKeys = make(map[string]map[string]struct{})
	}
	existingKeys, hasKeyCache := s.importedKeys[userID]
	if !hasKeyCache {
		existingKeys = make(map[string]struct{}, len(rec.Entries)+len(req.Entries))
		for _, e := range rec.Entries {
			existingKeys[entryCanonicalEventKey(e)] = struct{}{}
		}
		s.importedKeys[userID] = existingKeys
	}

	added := 0
	dups := 0
	needsSort := false
	lastIdxTime := time.Time{}
	hasEntries := len(rec.Entries) > 0
	if hasEntries {
		lastIdxTime = rec.Entries[len(rec.Entries)-1].WatchedAt
	}
	for _, in := range req.Entries {
		vURL := strings.TrimSpace(in.VideoURL)
		rawID := strings.TrimPrefix(strings.TrimSpace(in.VideoID), "yt_")
		if rawID == "" {
			rawID = strings.TrimSpace(in.SourceID)
		}
		if rawID == "" && vURL != "" {
			rawID = extractTakeoutVideoID(vURL)
		}
		title := cleanTakeoutTitle(in.Title)
		avail := DetectVideoAvailability(rawID, title, in.Availability)

		// Skip rows that have neither a video ID nor an unavailable/deleted/private status label
		if rawID == "" && avail == "available" {
			dups++
			continue
		}
		if title == "" {
			switch avail {
			case "deleted":
				title = "[Deleted video]"
			case "private":
				title = "[Private video]"
			case "unavailable":
				title = "[Unavailable video]"
			default:
				dups++
				continue
			}
		}

		videoID := ""
		if rawID != "" {
			videoID = "yt_" + rawID
		} else {
			sum := sha256.Sum256([]byte(avail + "|" + title + "|" + strings.TrimSpace(in.DateLabel) + "|" + strings.TrimSpace(in.EventKey)))
			rawID = "missing_" + hex.EncodeToString(sum[:5])
			videoID = "yt_" + rawID
		}
		if vURL == "" && !strings.HasPrefix(rawID, "missing_") {
			vURL = "https://www.youtube.com/watch?v=" + rawID
		}

		// Parse timestamp strictly without fabricating exact watch times
		var watchedAt time.Time
		precision := strings.ToLower(strings.TrimSpace(in.TimestampPrecision))
		if ts := parseAnyTakeoutTime(in.WatchedAt); !ts.IsZero() {
			watchedAt = ts
			if precision == "" {
				precision = "exact"
			}
		} else if ts := parseAnyTakeoutTime(in.DateLabel); !ts.IsZero() {
			watchedAt = ts
			if precision == "" {
				precision = "date"
			}
		} else if precision == "" {
			if strings.TrimSpace(in.DateLabel) != "" {
				precision = "section"
			} else {
				precision = "unknown"
			}
		}

		watchedAtKey := ""
		if !watchedAt.IsZero() {
			watchedAtKey = watchedAt.UTC().Format(time.RFC3339)
		}
		eventKey := computeRecoveryEventKey(source, videoID, watchedAtKey, in.DateLabel, avail, in.EventKey)
		if _, exists := existingKeys[eventKey]; exists {
			dups++
			continue
		}
		existingKeys[eventKey] = struct{}{}

		chURL := strings.TrimSpace(in.ChannelURL)
		chID := strings.TrimSpace(in.ChannelID)
		if chID == "" && chURL != "" {
			chID = extractTakeoutChannelID(chURL)
		}
		thumbURL := strings.TrimSpace(in.ThumbnailURL)
		if thumbURL == "" && !strings.HasPrefix(rawID, "missing_") && rawID != "" {
			thumbURL = "https://i.ytimg.com/vi/" + rawID + "/hqdefault.jpg"
		}
		playlistID := strings.TrimSpace(in.PlaylistID)
		if playlistID == "" && vURL != "" {
			playlistID = extractTakeoutPlaylistID(vURL)
		}
		metaStatus := strings.TrimSpace(in.MetadataStatus)
		if metaStatus == "" {
			if strings.HasPrefix(rawID, "missing_") || avail != "available" {
				metaStatus = models.MetadataStatusUnavailable
			} else if !isPlaceholderEntryTitle(title) && strings.TrimSpace(in.ChannelName) != "" {
				metaStatus = models.MetadataStatusResolved
			} else {
				metaStatus = models.MetadataStatusPending
			}
		}
		origTitle := strings.TrimSpace(in.OriginalTitle)
		if origTitle == "" {
			origTitle = strings.TrimSpace(in.Title)
		}
		isShort := in.IsShort || strings.Contains(strings.ToLower(vURL), "/shorts/") || strings.Contains(strings.ToLower(title), "#shorts")

		rec.Entries = append(rec.Entries, models.ImportedWatchHistoryEntry{
			ID:                 eventKey,
			EventKey:           eventKey,
			VideoID:            videoID,
			SourceID:           rawID,
			Title:              title,
			OriginalTitle:      origTitle,
			VideoURL:           vURL,
			ThumbnailURL:       thumbURL,
			ChannelName:        strings.TrimSpace(in.ChannelName),
			ChannelURL:         chURL,
			ChannelID:          chID,
			PlaylistID:         playlistID,
			PlaylistTitle:      strings.TrimSpace(in.PlaylistTitle),
			IsShort:            isShort,
			WatchedAt:          watchedAt,
			ImportedAt:         now,
			CreatedAt:          now,
			UpdatedAt:          now,
			DateLabel:          strings.TrimSpace(in.DateLabel),
			Availability:       avail,
			TimestampPrecision: precision,
			MetadataStatus:     metaStatus,
			RecoveryRunID:      runID,
			Source:             source,
		})
		if hasEntries && !needsSort {
			if (!watchedAt.IsZero() && lastIdxTime.IsZero()) || (!watchedAt.IsZero() && !lastIdxTime.IsZero() && watchedAt.After(lastIdxTime)) {
				needsSort = true
			}
		}
		hasEntries = true
		lastIdxTime = watchedAt
		added++
		if len(rec.Entries) >= maxImportedHistoryEntries {
			break
		}
	}

	if added > 0 && needsSort {
		sort.SliceStable(rec.Entries, func(i, j int) bool {
			if rec.Entries[i].WatchedAt.IsZero() != rec.Entries[j].WatchedAt.IsZero() {
				return !rec.Entries[i].WatchedAt.IsZero()
			}
			return rec.Entries[i].WatchedAt.After(rec.Entries[j].WatchedAt)
		})
	}
	rec.Source = source
	rec.ImportedAt = now
	rec.TotalParsed = maxInt(rec.TotalParsed+len(req.Entries), len(rec.Entries))
	s.importedHistory[userID] = rec
	if s.importedStats == nil {
		s.importedStats = make(map[string]importedHistoryCachedStats)
	}
	if added > 0 && (req.IsFinal || len(rec.Entries) <= 10000 || req.BatchIndex%10 == 0) {
		s.importedStats[userID] = computeImportedStatsLocked(rec.Entries)
	} else if added > 0 {
		delete(s.importedStats, userID)
	}
	s.markSnapshotDirtyLocked()

	report.BatchesReceived++
	if req.BatchIndex > report.LastBatchIndex {
		report.LastBatchIndex = req.BatchIndex
	}
	report.TotalReceived += len(req.Entries)
	report.NewEventsAdded += added
	report.DuplicatesSkipped += dups
	if req.ResumeCursor != "" {
		report.ResumeCursor = req.ResumeCursor
	}
	report.UpdatedAt = now
	if req.IsFinal {
		report.Status = "completed"
		doneAt := now
		report.CompletedAt = &doneAt
	} else {
		report.Status = "in_progress"
	}
	if stats, ok := s.importedStats[userID]; ok && stats.entryCount == len(rec.Entries) {
		applyStatsToReport(&report, stats)
	} else {
		report.TotalStoredEvents = len(rec.Entries)
	}
	s.recoveryReports[userID] = report
	cp := report
	s.mu.Unlock()

	if added > 0 || req.IsFinal {
		s.triggerAsyncSnapshot()
	}
	return &cp, nil
}

// CompleteRecovery marks the active recovery session completed, paused, or failed and returns the report.
func (s *EphemeralStore) CompleteRecovery(_ context.Context, userID string, req models.HistoryRecoveryCompleteRequest) (*models.HistoryRecoveryReport, error) {
	if userID == "" {
		return nil, errors.New("userId is required")
	}
	s.mu.Lock()
	if s.recoveryReports == nil {
		s.recoveryReports = make(map[string]models.HistoryRecoveryReport)
	}
	now := time.Now().UTC()
	report, ok := s.recoveryReports[userID]
	if !ok {
		report = models.HistoryRecoveryReport{
			RunID:     strings.TrimSpace(req.RunID),
			Source:    "tubeplus_account",
			StartedAt: now,
		}
		if report.RunID == "" {
			report.RunID = "rec_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
		}
	}
	st := strings.ToLower(strings.TrimSpace(req.Status))
	switch st {
	case "paused", "failed", "completed":
		report.Status = st
	default:
		report.Status = "completed"
	}
	if req.ResumeCursor != "" {
		report.ResumeCursor = req.ResumeCursor
	}
	if req.Note != "" {
		report.Note = strings.TrimSpace(req.Note)
	}
	report.UpdatedAt = now
	if report.Status == "completed" {
		doneAt := now
		report.CompletedAt = &doneAt
	}
	recomputeReportStatsLocked(&report, s.importedHistory[userID].Entries)
	s.recoveryReports[userID] = report
	cp := report
	s.mu.Unlock()

	s.triggerAsyncSnapshot()
	return &cp, nil
}

// GetLatestRecoveryReport returns the authenticated user's most recent watch-history recovery report.
func (s *EphemeralStore) GetLatestRecoveryReport(_ context.Context, userID string) (*models.HistoryRecoveryReport, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.recoveryReports == nil {
		return nil, nil
	}
	report, ok := s.recoveryReports[userID]
	if !ok {
		return nil, nil
	}
	recomputeReportStatsLocked(&report, s.importedHistory[userID].Entries)
	cp := report
	return &cp, nil
}

// SaveDataPortabilityConnection stores an optional Google Data Portability connection (separate from YouTube readonly).
func (s *EphemeralStore) SaveDataPortabilityConnection(_ context.Context, conn models.DataPortabilityConnection) error {
	if conn.UserID == "" {
		return errors.New("userId is required")
	}
	s.mu.Lock()
	if s.dpConnections == nil {
		s.dpConnections = make(map[string]models.DataPortabilityConnection)
	}
	s.dpConnections[conn.UserID] = conn
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

// GetDataPortabilityConnection returns the stored Google Data Portability connection for a user if present.
func (s *EphemeralStore) GetDataPortabilityConnection(_ context.Context, userID string) (*models.DataPortabilityConnection, error) {
	if userID == "" {
		return nil, ErrNotFound
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.dpConnections == nil {
		return nil, ErrNotFound
	}
	c, ok := s.dpConnections[userID]
	if !ok {
		return nil, ErrNotFound
	}
	cp := c
	return &cp, nil
}

// DeleteDataPortabilityConnection removes the stored Google Data Portability connection for a user.
func (s *EphemeralStore) DeleteDataPortabilityConnection(_ context.Context, userID string) error {
	s.mu.Lock()
	if s.dpConnections != nil {
		delete(s.dpConnections, userID)
	}
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}
