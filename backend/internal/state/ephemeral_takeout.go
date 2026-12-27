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

// SaveImportedHistoryWithMeta incrementally merges imported history without wiping existing records.
func (s *EphemeralStore) SaveImportedHistoryWithMeta(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry, totalParsed int) error {
	if userID == "" {
		return nil
	}
	if source == "" {
		source = "google_takeout"
	}
	now := time.Now().UTC()
	normalized := make([]models.ImportedWatchHistoryEntry, len(entries))
	copy(normalized, entries)
	for i := range normalized {
		normalized[i].Source = source
		if normalized[i].ImportedAt.IsZero() {
			normalized[i].ImportedAt = now
		}
		if normalized[i].CreatedAt.IsZero() {
			normalized[i].CreatedAt = now
		}
		if normalized[i].UpdatedAt.IsZero() {
			normalized[i].UpdatedAt = now
		}
	}
	_, _, _, err := s.UpsertImportedHistoryBatch(ctx, userID, "", normalized)
	if err != nil {
		return err
	}
	s.mu.Lock()
	rec := s.importedHistory[userID]
	if totalParsed > rec.TotalParsed {
		rec.TotalParsed = totalParsed
	} else if rec.TotalParsed < len(rec.Entries) {
		rec.TotalParsed = len(rec.Entries)
	}
	rec.Source = source
	rec.ImportedAt = now
	s.importedHistory[userID] = rec
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func isPlaceholderEntryTitle(title string) bool {
	l := strings.ToLower(strings.TrimSpace(title))
	return l == "" ||
		l == "unavailable" ||
		l == "[unavailable video]" ||
		l == "unavailable video" ||
		l == "video unavailable" ||
		l == "[deleted video]" ||
		l == "[private video]" ||
		strings.HasPrefix(l, "watched a video that has been removed") ||
		strings.HasPrefix(l, "https://www.youtube.com/") ||
		strings.HasPrefix(l, "https://youtu.be/") ||
		strings.HasPrefix(l, "http://www.youtube.com/")
}

func canonicalImportedDedupeKey(e models.ImportedWatchHistoryEntry) string {
	if strings.TrimSpace(e.EventKey) != "" {
		return strings.TrimSpace(e.EventKey)
	}
	return computeTakeoutEventKey(e.SourceID, e.WatchedAt, e.OriginalTitle, e.ChannelName, e.DateLabel, e.Availability)
}

func mergeEntryMissingFields(dst *models.ImportedWatchHistoryEntry, incoming models.ImportedWatchHistoryEntry, now time.Time) bool {
	changed := false
	if isPlaceholderEntryTitle(dst.Title) && !isPlaceholderEntryTitle(incoming.Title) {
		if dst.OriginalTitle == "" {
			dst.OriginalTitle = dst.Title
		}
		dst.Title = incoming.Title
		changed = true
	}
	if dst.OriginalTitle == "" && incoming.OriginalTitle != "" {
		dst.OriginalTitle = incoming.OriginalTitle
		changed = true
	}
	if dst.ChannelName == "" && incoming.ChannelName != "" {
		dst.ChannelName = incoming.ChannelName
		changed = true
	}
	if dst.ChannelURL == "" && incoming.ChannelURL != "" {
		dst.ChannelURL = incoming.ChannelURL
		changed = true
	}
	if dst.ChannelID == "" && incoming.ChannelID != "" {
		dst.ChannelID = incoming.ChannelID
		changed = true
	}
	if dst.ChannelAvatar == "" && incoming.ChannelAvatar != "" {
		dst.ChannelAvatar = incoming.ChannelAvatar
		changed = true
	}
	if dst.ThumbnailURL == "" && incoming.ThumbnailURL != "" {
		dst.ThumbnailURL = incoming.ThumbnailURL
		changed = true
	}
	if dst.PlaylistID == "" && incoming.PlaylistID != "" {
		dst.PlaylistID = incoming.PlaylistID
		changed = true
	}
	if dst.PlaylistTitle == "" && incoming.PlaylistTitle != "" {
		dst.PlaylistTitle = incoming.PlaylistTitle
		changed = true
	}
	if dst.DurationSeconds == 0 && incoming.DurationSeconds > 0 {
		dst.DurationSeconds = incoming.DurationSeconds
		changed = true
	}
	if !dst.IsShort && incoming.IsShort {
		dst.IsShort = true
		changed = true
	}
	if dst.WatchedAt.IsZero() && !incoming.WatchedAt.IsZero() {
		dst.WatchedAt = incoming.WatchedAt
		dst.TimestampPrecision = incoming.TimestampPrecision
		changed = true
	}
	if dst.MetadataStatus != models.MetadataStatusResolved && incoming.MetadataStatus == models.MetadataStatusResolved {
		dst.MetadataStatus = incoming.MetadataStatus
		dst.Availability = "available"
		dst.MetadataError = ""
		changed = true
	}
	if changed {
		dst.UpdatedAt = now
	}
	return changed
}

// UpsertImportedHistoryBatch idempotently merges a batch into an account's history using
// (userID, eventKey) — derived from (videoID, original watched timestamp) — preserving repeated
// viewing sessions while skipping exact duplicates and upgrading missing metadata.
func (s *EphemeralStore) UpsertImportedHistoryBatch(_ context.Context, userID, batchID string, entries []models.ImportedWatchHistoryEntry) (added int, updated int, skipped int, err error) {
	if userID == "" {
		return 0, 0, 0, nil
	}
	if len(entries) == 0 {
		return 0, 0, 0, nil
	}
	s.mu.Lock()
	if s.importedHistory == nil {
		s.importedHistory = make(map[string]models.ImportedWatchHistoryRecord)
	}
	if s.importedKeys == nil {
		s.importedKeys = make(map[string]map[string]struct{})
	}
	rec := s.importedHistory[userID]
	now := time.Now().UTC()

	// Build index map for fast duplicate lookup & missing-metadata upgrade
	idxByKey := make(map[string]int, len(rec.Entries))
	keySet := make(map[string]struct{}, len(rec.Entries)+len(entries))
	for i, existing := range rec.Entries {
		k := canonicalImportedDedupeKey(existing)
		idxByKey[k] = i
		keySet[k] = struct{}{}
	}

	for _, incoming := range entries {
		if incoming.VideoID == "" && incoming.SourceID == "" {
			skipped++
			continue
		}
		if incoming.SourceID == "" {
			incoming.SourceID = strings.TrimPrefix(incoming.VideoID, "yt_")
		}
		if incoming.VideoID == "" {
			incoming.VideoID = "yt_" + incoming.SourceID
		}
		k := canonicalImportedDedupeKey(incoming)
		incoming.EventKey = k
		if incoming.ID == "" {
			incoming.ID = k
		}
		if incoming.Source == "" {
			incoming.Source = "google_takeout"
		}
		if incoming.ImportedAt.IsZero() {
			incoming.ImportedAt = now
		}
		if incoming.CreatedAt.IsZero() {
			incoming.CreatedAt = now
		}
		if incoming.UpdatedAt.IsZero() {
			incoming.UpdatedAt = now
		}
		if batchID != "" {
			incoming.ImportBatchID = batchID
		}
		if incoming.MetadataStatus == "" {
			if strings.HasPrefix(incoming.SourceID, "missing_") {
				incoming.MetadataStatus = models.MetadataStatusUnavailable
			} else if !isPlaceholderEntryTitle(incoming.Title) && incoming.ChannelName != "" {
				incoming.MetadataStatus = models.MetadataStatusResolved
			} else {
				incoming.MetadataStatus = models.MetadataStatusPending
			}
		}

		if existingIdx, exists := idxByKey[k]; exists {
			if mergeEntryMissingFields(&rec.Entries[existingIdx], incoming, now) {
				updated++
			} else {
				skipped++
			}
			continue
		}
		idxByKey[k] = len(rec.Entries)
		keySet[k] = struct{}{}
		rec.Entries = append(rec.Entries, incoming)
		added++
		if len(rec.Entries) >= maxImportedHistoryEntries {
			break
		}
	}

	if added > 0 {
		sort.SliceStable(rec.Entries, func(i, j int) bool {
			iz := rec.Entries[i].WatchedAt.IsZero()
			jz := rec.Entries[j].WatchedAt.IsZero()
			if iz != jz {
				return !iz
			}
			return rec.Entries[i].WatchedAt.After(rec.Entries[j].WatchedAt)
		})
	}
	if rec.Source == "" {
		rec.Source = "google_takeout"
	}
	rec.ImportedAt = now
	if rec.TotalParsed < len(rec.Entries) {
		rec.TotalParsed = len(rec.Entries)
	}
	s.importedHistory[userID] = rec
	s.importedKeys[userID] = keySet
	if s.importedStats == nil {
		s.importedStats = make(map[string]importedHistoryCachedStats)
	}
	if added > 0 || updated > 0 {
		s.importedStats[userID] = computeImportedStatsLocked(rec.Entries)
		s.markSnapshotDirtyLocked()
	}
	s.mu.Unlock()
	if added > 0 || updated > 0 {
		s.triggerAsyncSnapshot()
	}
	return added, updated, skipped, nil
}

func (s *EphemeralStore) GetTakeoutImportStatus(_ context.Context, userID string) (*models.TakeoutImportStatusRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rec, ok := s.takeoutStatuses[userID]
	if !ok {
		entries := s.importedHistory[userID].Entries
		now := time.Now().UTC()
		out := models.TakeoutImportStatusRecord{
			UserID:             userID,
			Status:             models.TakeoutStateNotImported,
			TotalStoredRecords: len(entries),
			ImportVersion:      1,
			CreatedAt:          now,
			UpdatedAt:          now,
		}
		if len(entries) > 0 {
			out.Status = models.TakeoutStateCompleted
			out.SuccessfullyImported = len(entries)
			t := s.importedHistory[userID].ImportedAt
			if !t.IsZero() {
				tc := t
				out.InitialCompletedAt = &tc
				out.LastSuccessfulImportAt = &tc
			}
		}
		return &out, nil
	}
	cp := rec
	cp.TotalStoredRecords = len(s.importedHistory[userID].Entries)
	pending := 0
	for _, e := range s.importedHistory[userID].Entries {
		if !strings.HasPrefix(e.SourceID, "missing_") &&
			(e.MetadataStatus == "" || e.MetadataStatus == models.MetadataStatusPending ||
				(e.MetadataStatus == models.MetadataStatusFailed && e.MetadataAttempts < 3)) {
			pending++
		}
	}
	cp.MetadataPending = pending
	if cp.ActiveJobID != "" {
		if job, jok := s.takeoutJobs[cp.ActiveJobID]; jok && job.UserID == userID {
			jc := job
			cp.LatestJob = &jc
		}
	}
	return &cp, nil
}

func (s *EphemeralStore) SaveTakeoutImportStatus(_ context.Context, status models.TakeoutImportStatusRecord) error {
	if status.UserID == "" {
		return nil
	}
	s.mu.Lock()
	if s.takeoutStatuses == nil {
		s.takeoutStatuses = make(map[string]models.TakeoutImportStatusRecord)
	}
	now := time.Now().UTC()
	if status.CreatedAt.IsZero() {
		if prev, ok := s.takeoutStatuses[status.UserID]; ok && !prev.CreatedAt.IsZero() {
			status.CreatedAt = prev.CreatedAt
		} else {
			status.CreatedAt = now
		}
	}
	status.UpdatedAt = now
	s.takeoutStatuses[status.UserID] = status
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) SaveTakeoutImportJob(_ context.Context, job models.TakeoutImportJob) error {
	if job.JobID == "" || job.UserID == "" {
		return nil
	}
	s.mu.Lock()
	if s.takeoutJobs == nil {
		s.takeoutJobs = make(map[string]models.TakeoutImportJob)
	}
	now := time.Now().UTC()
	if job.StartedAt.IsZero() {
		job.StartedAt = now
	}
	job.UpdatedAt = now
	s.takeoutJobs[job.JobID] = job
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) GetTakeoutImportJob(_ context.Context, userID, jobID string) (*models.TakeoutImportJob, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	job, ok := s.takeoutJobs[jobID]
	if !ok || job.UserID != userID {
		return nil, ErrNotFound
	}
	cp := job
	cp.CanResume = job.StagedFilePath != "" && (job.Status == models.TakeoutStateProcessing || job.Status == models.TakeoutStatePartiallyCompleted || job.Status == models.TakeoutStateFailed)
	return &cp, nil
}

func (s *EphemeralStore) GetLatestTakeoutImportJob(_ context.Context, userID string) (*models.TakeoutImportJob, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var best *models.TakeoutImportJob
	for _, job := range s.takeoutJobs {
		if job.UserID != userID {
			continue
		}
		if best == nil || job.UpdatedAt.After(best.UpdatedAt) {
			jc := job
			jc.CanResume = jc.StagedFilePath != "" && (jc.Status == models.TakeoutStateProcessing || jc.Status == models.TakeoutStatePartiallyCompleted || jc.Status == models.TakeoutStateFailed)
			best = &jc
		}
	}
	return best, nil
}

func (s *EphemeralStore) ListResumableTakeoutJobs(_ context.Context) ([]models.TakeoutImportJob, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []models.TakeoutImportJob
	for _, job := range s.takeoutJobs {
		if job.StagedFilePath != "" && (job.Status == models.TakeoutStateUploadPending || job.Status == models.TakeoutStateProcessing) {
			out = append(out, job)
		}
	}
	return out, nil
}

func (s *EphemeralStore) GetPendingMetadataEntries(_ context.Context, userID string, maxAttempts, limit int) ([]models.ImportedWatchHistoryEntry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rec, ok := s.importedHistory[userID]
	if !ok || len(rec.Entries) == 0 {
		return nil, nil
	}
	if maxAttempts <= 0 {
		maxAttempts = 3
	}
	if limit <= 0 {
		limit = 100
	}
	out := make([]models.ImportedWatchHistoryEntry, 0, minInt(limit, len(rec.Entries)))
	seenVideo := make(map[string]struct{}, limit)
	for _, e := range rec.Entries {
		if strings.HasPrefix(e.SourceID, "missing_") || e.SourceID == "" {
			continue
		}
		needsMeta := isPlaceholderEntryTitle(e.Title) ||
			strings.TrimSpace(e.ChannelName) == "" ||
			strings.TrimSpace(e.ThumbnailURL) == ""
		if !needsMeta && e.MetadataStatus == models.MetadataStatusResolved {
			continue
		}
		if e.MetadataStatus == models.MetadataStatusUnavailable {
			continue
		}
		if e.MetadataAttempts >= maxAttempts {
			continue
		}
		if _, dup := seenVideo[e.VideoID]; dup {
			continue
		}
		seenVideo[e.VideoID] = struct{}{}
		out = append(out, e)
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (s *EphemeralStore) ApplyMetadataUpdates(_ context.Context, userID string, updates []models.ImportedWatchHistoryEntry) (int, error) {
	if len(updates) == 0 {
		return 0, nil
	}
	byVideo := make(map[string]models.ImportedWatchHistoryEntry, len(updates))
	for _, u := range updates {
		if u.VideoID != "" {
			byVideo[u.VideoID] = u
		}
	}
	s.mu.Lock()
	rec, ok := s.importedHistory[userID]
	if !ok {
		s.mu.Unlock()
		return 0, nil
	}
	changed := 0
	now := time.Now().UTC()
	for i := range rec.Entries {
		u, found := byVideo[rec.Entries[i].VideoID]
		if !found {
			continue
		}
		e := &rec.Entries[i]
		if u.Title != "" && isPlaceholderEntryTitle(e.Title) && !isPlaceholderEntryTitle(u.Title) {
			if e.OriginalTitle == "" {
				e.OriginalTitle = e.Title
			}
			e.Title = u.Title
		}
		if u.ChannelName != "" && strings.TrimSpace(e.ChannelName) == "" {
			e.ChannelName = u.ChannelName
		}
		if u.ChannelID != "" && strings.TrimSpace(e.ChannelID) == "" {
			e.ChannelID = u.ChannelID
		}
		if u.ChannelURL != "" && strings.TrimSpace(e.ChannelURL) == "" {
			e.ChannelURL = u.ChannelURL
		}
		if u.ChannelAvatar != "" && strings.TrimSpace(e.ChannelAvatar) == "" {
			e.ChannelAvatar = u.ChannelAvatar
		}
		if u.ThumbnailURL != "" && strings.TrimSpace(e.ThumbnailURL) == "" {
			e.ThumbnailURL = u.ThumbnailURL
		}
		if u.DurationSeconds > 0 && e.DurationSeconds == 0 {
			e.DurationSeconds = u.DurationSeconds
		}
		if u.IsShort && !e.IsShort {
			e.IsShort = true
		}
		if u.Availability != "" {
			e.Availability = u.Availability
		}
		if u.MetadataStatus != "" {
			e.MetadataStatus = u.MetadataStatus
		}
		e.MetadataAttempts = u.MetadataAttempts
		e.MetadataLastAttemptAt = u.MetadataLastAttemptAt
		e.MetadataError = u.MetadataError
		e.UpdatedAt = now
		changed++
	}
	if changed > 0 {
		s.importedHistory[userID] = rec
		s.importedStats[userID] = computeImportedStatsLocked(rec.Entries)
		s.markSnapshotDirtyLocked()
	}
	s.mu.Unlock()
	if changed > 0 {
		s.triggerAsyncSnapshot()
	}
	return changed, nil
}

func (s *EphemeralStore) GetMetadataCacheBatch(_ context.Context, videoIDs []string) (map[string]models.TakeoutMetadataCacheEntry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string]models.TakeoutMetadataCacheEntry, len(videoIDs))
	for _, id := range videoIDs {
		if entry, ok := s.metadataCache[id]; ok {
			out[id] = entry
		}
	}
	return out, nil
}

func (s *EphemeralStore) PutMetadataCacheBatch(_ context.Context, entries []models.TakeoutMetadataCacheEntry) error {
	if len(entries) == 0 {
		return nil
	}
	s.mu.Lock()
	if s.metadataCache == nil {
		s.metadataCache = make(map[string]models.TakeoutMetadataCacheEntry)
	}
	for _, e := range entries {
		if e.VideoID != "" {
			s.metadataCache[e.VideoID] = e
		}
	}
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) GetMetadataStatus(_ context.Context, userID string) (*models.TakeoutMetadataStatus, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	rec := s.importedHistory[userID]
	st := &models.TakeoutMetadataStatus{Total: len(rec.Entries)}
	for _, e := range rec.Entries {
		switch e.MetadataStatus {
		case models.MetadataStatusResolved:
			st.Resolved++
		case models.MetadataStatusUnavailable:
			st.Unavailable++
		case models.MetadataStatusFailed:
			st.Failed++
		default:
			st.Pending++
		}
	}
	return st, nil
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
				isShort := e.IsShort || strings.Contains(strings.ToLower(e.VideoURL), "/shorts/") || strings.Contains(strings.ToLower(e.Title), "#shorts")
				if k == "shorts" && !isShort {
					continue
				}
				if k == "videos" && isShort {
					continue
				}
			}
			if d != "" && d != "all" {
				if e.WatchedAt.IsZero() {
					if d != "older" {
						continue
					}
				} else {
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
	metaPending := 0
	metaResolved := 0
	for _, e := range rec.Entries {
		if e.MetadataStatus == models.MetadataStatusResolved {
			metaResolved++
		} else if !strings.HasPrefix(e.SourceID, "missing_") && e.MetadataStatus != models.MetadataStatusUnavailable {
			metaPending++
		}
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
		MetadataPending:  metaPending,
		MetadataResolved: metaResolved,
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
