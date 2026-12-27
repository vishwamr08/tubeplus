package handlers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/metadata"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

const (
	maxTakeoutUploadBytes = 200 << 20 // 200 MiB
	takeoutBatchSize      = 500
	takeoutStagingSubdir  = "takeout_staging"
)

var (
	metaRecoveryMu      sync.Mutex
	metaRecoveryRunning = make(map[string]bool)
	takeoutJobsMu       sync.Mutex
	takeoutJobsRunning  = make(map[string]bool)
)

func (s *Server) takeoutStore() (state.TakeoutPersistenceStore, bool) {
	ts, ok := s.Store.(state.TakeoutPersistenceStore)
	return ts, ok
}

func (s *Server) persistenceModeLabel() string {
	if _, ok := s.Store.(*state.PostgresStore); ok {
		return "postgresql"
	}
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		return s.ObjStorage.Mode()
	}
	return "ephemeral"
}

func (s *Server) metadataResolver() *metadata.Resolver {
	if s.Meta != nil {
		return s.Meta
	}
	var cs metadata.CacheStore
	if ts, ok := s.takeoutStore(); ok {
		cs = ts
	}
	return metadata.NewResolver(metadata.Config{
		YT:    s.YT,
		IT:    s.IT,
		Cache: cs,
	})
}

func (s *Server) takeoutStagingDir() string {
	base := "./storage"
	if s.Cfg != nil && strings.TrimSpace(s.Cfg.MediaStorageDir) != "" {
		base = s.Cfg.MediaStorageDir
	}
	return filepath.Join(base, takeoutStagingSubdir)
}

func isAllowedTakeoutFilename(name string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(name)))
	switch ext {
	case ".json", ".html", ".htm", ".zip":
		return true
	case "":
		return true // allow magic-byte sniffing for extensionless uploads
	default:
		return false
	}
}

func detectTakeoutContentValid(filePath, filename string) error {
	f, err := os.Open(filePath)
	if err != nil {
		return errors.New("unable to open uploaded file")
	}
	defer f.Close()
	var head [64]byte
	n, _ := f.Read(head[:])
	if n == 0 {
		return errors.New("takeout file is empty")
	}
	isZipMagic := n >= 4 && head[0] == 'P' && head[1] == 'K' &&
		((head[2] == 0x03 && head[3] == 0x04) ||
			(head[2] == 0x05 && head[3] == 0x06) ||
			(head[2] == 0x07 && head[3] == 0x08))
	if isZipMagic {
		return nil
	}
	ext := strings.ToLower(filepath.Ext(filename))
	if ext == ".zip" && !isZipMagic {
		return errors.New("file has .zip extension but is not a valid ZIP archive")
	}
	// Strip UTF-8 BOM
	slice := head[:n]
	if len(slice) >= 3 && slice[0] == 0xEF && slice[1] == 0xBB && slice[2] == 0xBF {
		slice = slice[3:]
	}
	trimmed := strings.TrimSpace(string(slice))
	if trimmed == "" {
		return errors.New("takeout file contains no readable content")
	}
	if strings.HasPrefix(trimmed, "[") || strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "<") {
		return nil
	}
	if ext == ".json" || ext == ".html" || ext == ".htm" {
		return nil
	}
	return errors.New("unsupported Takeout file type; upload watch-history.json, watch-history.html, or a Google Takeout .zip archive")
}

// GetTakeoutImportStatus returns the authoritative account-specific Takeout import state
// so the frontend never relies on localStorage as source of truth for one-time onboarding.
func (s *Server) GetTakeoutImportStatus(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ts, ok := s.takeoutStore()
	if !ok {
		writeJSON(w, http.StatusOK, models.TakeoutImportStatusRecord{
			UserID:          claims.UserID,
			GoogleSub:       claims.GoogleSub,
			Status:          models.TakeoutStateNotImported,
			ImportVersion:   1,
			PersistenceMode: s.persistenceModeLabel(),
		})
		return
	}
	st, err := ts.GetTakeoutImportStatus(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading Takeout import status")
		return
	}
	st.PersistenceMode = s.persistenceModeLabel()
	if st.GoogleSub == "" && claims.GoogleSub != "" {
		st.GoogleSub = claims.GoogleSub
	}
	// Trigger background metadata recovery automatically on status fetch when pending records exist
	if st.MetadataPending > 0 {
		s.launchBackgroundMetadataRecovery(claims.UserID, 100)
	}
	writeJSON(w, http.StatusOK, st)
}

// UploadTakeoutAsync stages an uploaded Takeout JSON, HTML, or ZIP archive safely to disk
// and processes it incrementally in the background with batch checkpoints and metadata recovery.
func (s *Server) UploadTakeoutAsync(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ts, ok := s.takeoutStore()
	if !ok {
		writeErr(w, http.StatusInternalServerError, "persistent Takeout store unavailable")
		return
	}

	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	r.Body = http.MaxBytesReader(w, r.Body, maxTakeoutUploadBytes)

	if err := os.MkdirAll(s.takeoutStagingDir(), 0o700); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed preparing upload staging directory")
		return
	}

	jobID := "toj_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	stagedPath := filepath.Join(s.takeoutStagingDir(), jobID+".upload")
	var filename string
	var uploadBytes int64

	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.Contains(ct, "multipart/form-data") {
		mr, err := r.MultipartReader()
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
				return
			}
			writeErr(w, http.StatusBadRequest, "invalid multipart upload payload")
			return
		}
		foundFile := false
		for {
			part, pErr := mr.NextPart()
			if pErr == io.EOF {
				break
			}
			if pErr != nil {
				var maxErr *http.MaxBytesError
				if errors.As(pErr, &maxErr) {
					writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
					return
				}
				writeErr(w, http.StatusBadRequest, "failed reading multipart upload stream")
				return
			}
			if part.FormName() != "file" {
				_ = part.Close()
				continue
			}
			filename = filepath.Base(strings.TrimSpace(part.FileName()))
			if !isAllowedTakeoutFilename(filename) {
				_ = part.Close()
				writeErr(w, http.StatusBadRequest, "unsupported file type; upload watch-history.json, watch-history.html, or a .zip archive")
				return
			}
			outF, err := os.OpenFile(stagedPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
			if err != nil {
				_ = part.Close()
				writeErr(w, http.StatusInternalServerError, "failed staging upload file")
				return
			}
			written, copyErr := io.Copy(outF, io.LimitReader(part, maxTakeoutUploadBytes+1))
			_ = outF.Close()
			_ = part.Close()
			uploadBytes = written
			if copyErr != nil {
				_ = os.Remove(stagedPath)
				var maxErr *http.MaxBytesError
				if errors.As(copyErr, &maxErr) {
					writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
					return
				}
				writeErr(w, http.StatusBadRequest, "failed reading Takeout file stream")
				return
			}
			if written > maxTakeoutUploadBytes {
				_ = os.Remove(stagedPath)
				writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
				return
			}
			foundFile = true
			break
		}
		if !foundFile {
			writeErr(w, http.StatusBadRequest, "multipart field 'file' is required")
			return
		}
	} else {
		var req struct {
			Content  string `json:"content"`
			Filename string `json:"filename"`
		}
		if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
			writeErr(w, http.StatusBadRequest, "content or multipart file is required")
			return
		}
		filename = filepath.Base(strings.TrimSpace(req.Filename))
		if filename == "" || filename == "." {
			filename = "watch-history.json"
		}
		if !isAllowedTakeoutFilename(filename) {
			writeErr(w, http.StatusBadRequest, "unsupported file type; upload watch-history.json, watch-history.html, or a .zip archive")
			return
		}
		raw := []byte(req.Content)
		uploadBytes = int64(len(raw))
		if err := os.WriteFile(stagedPath, raw, 0o600); err != nil {
			writeErr(w, http.StatusInternalServerError, "failed staging upload payload")
			return
		}
	}

	if err := detectTakeoutContentValid(stagedPath, filename); err != nil {
		_ = os.Remove(stagedPath)
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	prevStatus, _ := ts.GetTakeoutImportStatus(r.Context(), claims.UserID)
	isIncremental := prevStatus != nil && (prevStatus.InitialCompletedAt != nil || prevStatus.TotalStoredRecords > 0)
	version := 1
	if prevStatus != nil && prevStatus.ImportVersion > 0 {
		version = prevStatus.ImportVersion
		if isIncremental {
			version++
		}
	}

	now := time.Now().UTC()
	job := models.TakeoutImportJob{
		JobID:              jobID,
		UserID:             claims.UserID,
		GoogleSub:          claims.GoogleSub,
		Filename:           filename,
		FileSizeBytes:      uploadBytes,
		StagedFilePath:     stagedPath,
		Status:             models.TakeoutStateUploadPending,
		Phase:              "uploaded",
		LastCompletedBatch: -1,
		ImportVersion:      version,
		IsIncremental:      isIncremental,
		StartedAt:          now,
		UpdatedAt:          now,
	}
	if err := ts.SaveTakeoutImportJob(r.Context(), job); err != nil {
		_ = os.Remove(stagedPath)
		writeErr(w, http.StatusInternalServerError, "failed saving import job")
		return
	}

	st := models.TakeoutImportStatusRecord{
		UserID:        claims.UserID,
		GoogleSub:     claims.GoogleSub,
		Status:        models.TakeoutStateUploadPending,
		ActiveJobID:   jobID,
		ImportVersion: version,
		UpdatedAt:     now,
	}
	if prevStatus != nil {
		st.InitialCompletedAt = prevStatus.InitialCompletedAt
		st.LastSuccessfulImportAt = prevStatus.LastSuccessfulImportAt
		// Keep previous completed state intact during incremental uploads so refresh never re-prompts
		if isIncremental && prevStatus.Status == models.TakeoutStateCompleted {
			st.Status = models.TakeoutStateCompleted
		}
	}
	_ = ts.SaveTakeoutImportStatus(r.Context(), st)

	s.launchTakeoutJobWorker(claims.UserID, jobID)

	writeJSON(w, http.StatusAccepted, map[string]any{
		"job":             job,
		"status":          st,
		"persistenceMode": s.persistenceModeLabel(),
	})
}

// GetTakeoutImportJob returns live progress and report metrics for an account-owned import job.
func (s *Server) GetTakeoutImportJob(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ts, ok := s.takeoutStore()
	if !ok {
		writeErr(w, http.StatusNotFound, "job not found")
		return
	}
	jobID := strings.TrimSpace(chi.URLParam(r, "jobId"))
	job, err := ts.GetTakeoutImportJob(r.Context(), claims.UserID, jobID)
	if err != nil || job == nil {
		writeErr(w, http.StatusNotFound, "import job not found")
		return
	}
	writeJSON(w, http.StatusOK, job)
}

// ResumeTakeoutImportJob resumes an interrupted or partially completed import from its last saved batch.
func (s *Server) ResumeTakeoutImportJob(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ts, ok := s.takeoutStore()
	if !ok {
		writeErr(w, http.StatusNotFound, "job not found")
		return
	}
	jobID := strings.TrimSpace(chi.URLParam(r, "jobId"))
	job, err := ts.GetTakeoutImportJob(r.Context(), claims.UserID, jobID)
	if err != nil || job == nil {
		writeErr(w, http.StatusNotFound, "import job not found")
		return
	}
	if job.StagedFilePath == "" {
		writeErr(w, http.StatusConflict, "staged upload file is no longer retained; upload the file again (already-saved records will be preserved and skipped)")
		return
	}
	if _, statErr := os.Stat(job.StagedFilePath); statErr != nil {
		writeErr(w, http.StatusConflict, "staged upload file is no longer available on disk; upload the file again (already-saved records will be skipped)")
		return
	}
	s.launchTakeoutJobWorker(claims.UserID, jobID)
	writeJSON(w, http.StatusAccepted, job)
}

// ResumePendingTakeoutJobs restarts any unfinished staged import jobs after server restart.
func (s *Server) ResumePendingTakeoutJobs(ctx context.Context) {
	ts, ok := s.takeoutStore()
	if !ok {
		return
	}
	jobs, err := ts.ListResumableTakeoutJobs(ctx)
	if err != nil {
		return
	}
	for _, j := range jobs {
		if j.StagedFilePath != "" {
			if _, statErr := os.Stat(j.StagedFilePath); statErr == nil {
				s.launchTakeoutJobWorker(j.UserID, j.JobID)
			}
		}
	}
}

func (s *Server) launchTakeoutJobWorker(userID, jobID string) {
	takeoutJobsMu.Lock()
	if takeoutJobsRunning[jobID] {
		takeoutJobsMu.Unlock()
		return
	}
	takeoutJobsRunning[jobID] = true
	takeoutJobsMu.Unlock()

	go func() {
		defer func() {
			takeoutJobsMu.Lock()
			delete(takeoutJobsRunning, jobID)
			takeoutJobsMu.Unlock()
		}()
		s.runTakeoutJob(context.Background(), userID, jobID)
	}()
}

func (s *Server) runTakeoutJob(ctx context.Context, userID, jobID string) {
	ts, ok := s.takeoutStore()
	if !ok {
		return
	}
	job, err := ts.GetTakeoutImportJob(ctx, userID, jobID)
	if err != nil || job == nil {
		return
	}
	start := time.Now()
	if job.StartedAt.IsZero() {
		job.StartedAt = start
	}
	resumeAfterBatch := job.LastCompletedBatch
	job.Status = models.TakeoutStateProcessing
	job.Phase = "validating"
	job.LastError = ""
	_ = ts.SaveTakeoutImportJob(ctx, *job)

	prevStatus, _ := ts.GetTakeoutImportStatus(ctx, userID)
	updateStatus := func(newState models.TakeoutImportState) {
		now := time.Now().UTC()
		st := models.TakeoutImportStatusRecord{
			UserID:                  userID,
			GoogleSub:               job.GoogleSub,
			Status:                  newState,
			ActiveJobID:             job.JobID,
			TotalRecordsDetected:    job.TotalRecordsDetected,
			ValidVideoRecords:       job.ValidVideoRecords,
			SuccessfullyImported:    job.SuccessfullyImported,
			FailedRecords:           job.FailedRecords,
			DuplicateRecordsSkipped: job.ExistingRecordsSkipped,
			MetadataRecovered:       job.MetadataRecovered,
			MetadataUnavailable:     job.MetadataUnavailable,
			ProcessingCheckpoint:    job.ProcessingCheckpoint,
			ImportVersion:           job.ImportVersion,
			LastError:               job.LastError,
			UpdatedAt:               now,
		}
		if prevStatus != nil {
			st.InitialCompletedAt = prevStatus.InitialCompletedAt
			st.LastSuccessfulImportAt = prevStatus.LastSuccessfulImportAt
			if prevStatus.InitialCompletedAt != nil && newState != models.TakeoutStateCompleted && job.IsIncremental {
				// Never downgrade an already-completed initial import on a later incremental upload failure
				st.Status = models.TakeoutStateCompleted
			}
		}
		if newState == models.TakeoutStateCompleted || newState == models.TakeoutStatePartiallyCompleted {
			if st.InitialCompletedAt == nil && newState == models.TakeoutStateCompleted {
				tc := now
				st.InitialCompletedAt = &tc
			}
			tc := now
			st.LastSuccessfulImportAt = &tc
		}
		_ = ts.SaveTakeoutImportStatus(ctx, st)
	}
	updateStatus(models.TakeoutStateProcessing)

	if err := detectTakeoutContentValid(job.StagedFilePath, job.Filename); err != nil {
		job.Status = models.TakeoutStateFailed
		job.Phase = "failed"
		job.LastError = err.Error()
		job.DurationMs = time.Since(job.StartedAt).Milliseconds()
		_ = ts.SaveTakeoutImportJob(ctx, *job)
		updateStatus(models.TakeoutStateFailed)
		_ = os.Remove(job.StagedFilePath)
		job.StagedFilePath = ""
		_ = ts.SaveTakeoutImportJob(ctx, *job)
		return
	}

	job.Phase = "parsing"
	_ = ts.SaveTakeoutImportJob(ctx, *job)

	batchIdx := -1
	resolver := s.metadataResolver()
	metaRecoveredTotal := job.MetadataRecovered
	metaUnavailTotal := job.MetadataUnavailable
	addedTotal := job.SuccessfullyImported
	skippedTotal := job.ExistingRecordsSkipped
	failedTotal := job.FailedRecords
	processedTotal := job.RecordsProcessed

	// Stream-parse file in batches with checkpoint skipping for safe crash recovery
	streamMeta, parseErr := state.StreamParseTakeoutFile(
		job.StagedFilePath,
		job.Filename,
		takeoutBatchSize,
		true,
		func(batch []models.ImportedWatchHistoryEntry, meta state.TakeoutStreamMeta) error {
			batchIdx++
			job.SourceEntry = filepath.Base(meta.SourceEntry)
			job.FileFormat = meta.Format
			job.TotalRecordsDetected = meta.TotalParsed + meta.SkippedCount
			job.ValidVideoRecords = meta.TotalParsed
			if batchIdx <= resumeAfterBatch {
				return nil
			}

			job.Phase = "recovering_metadata"
			_ = ts.SaveTakeoutImportJob(ctx, *job)

			// Recover metadata only for valid IDs missing title / channel / thumbnail
			needIDs := make([]string, 0, len(batch))
			for _, e := range batch {
				if strings.HasPrefix(e.SourceID, "missing_") || e.SourceID == "" {
					continue
				}
				if metadata.IsPlaceholderTitle(e.Title) || strings.TrimSpace(e.ChannelName) == "" || strings.TrimSpace(e.ThumbnailURL) == "" {
					needIDs = append(needIDs, e.SourceID)
				}
			}
			if len(needIDs) > 0 && len(needIDs) <= 250 {
				metaCtx, cancel := context.WithTimeout(ctx, 25*time.Second)
				resolvedMap := resolver.ResolveBatch(metaCtx, needIDs)
				cancel()
				for i := range batch {
					if m, ok := resolvedMap[batch[i].VideoID]; ok {
						if metadata.ApplyMetadataToEntry(&batch[i], m) {
							metaRecoveredTotal++
						} else if m.MetadataStatus == models.MetadataStatusUnavailable {
							metaUnavailTotal++
						}
					}
				}
			}

			job.Phase = "saving"
			var upsertErr error
			var added, updated, skipped int
			for attempt := 0; attempt < 3; attempt++ {
				added, updated, skipped, upsertErr = ts.UpsertImportedHistoryBatch(ctx, userID, job.JobID, batch)
				if upsertErr == nil {
					break
				}
				time.Sleep(time.Duration(200*(attempt+1)) * time.Millisecond)
			}
			if upsertErr != nil {
				failedTotal += len(batch)
				job.FailedRecords = failedTotal
				job.LastError = fmt.Sprintf("batch %d persistence failed: %v", batchIdx, upsertErr)
				job.Status = models.TakeoutStatePartiallyCompleted
				job.Phase = "partially_completed"
				job.DurationMs = time.Since(job.StartedAt).Milliseconds()
				_ = ts.SaveTakeoutImportJob(ctx, *job)
				return upsertErr
			}

			addedTotal += added + updated
			skippedTotal += skipped
			processedTotal += len(batch)
			job.RecordsProcessed = processedTotal
			job.SuccessfullyImported = addedTotal
			job.ExistingRecordsSkipped = skippedTotal
			job.MetadataRecovered = metaRecoveredTotal
			job.MetadataUnavailable = metaUnavailTotal
			job.LastCompletedBatch = batchIdx
			job.ProcessingCheckpoint = fmt.Sprintf("batch:%d:processed:%d", batchIdx, processedTotal)
			job.DurationMs = time.Since(job.StartedAt).Milliseconds()
			_ = ts.SaveTakeoutImportJob(ctx, *job)
			updateStatus(models.TakeoutStateProcessing)
			return nil
		},
	)

	now := time.Now().UTC()
	if parseErr != nil {
		if job.SuccessfullyImported > 0 {
			job.Status = models.TakeoutStatePartiallyCompleted
			job.Phase = "partially_completed"
		} else {
			job.Status = models.TakeoutStateFailed
			job.Phase = "failed"
		}
		job.LastError = parseErr.Error()
		job.DurationMs = time.Since(job.StartedAt).Milliseconds()
		_ = ts.SaveTakeoutImportJob(ctx, *job)
		updateStatus(job.Status)
		// Keep staged file for retryable partially_completed DB failures; clean up corrupt parse errors
		if job.FailedRecords == 0 && job.SuccessfullyImported == 0 {
			_ = os.Remove(job.StagedFilePath)
			job.StagedFilePath = ""
			_ = ts.SaveTakeoutImportJob(ctx, *job)
		}
		return
	}

	if streamMeta != nil {
		job.SourceEntry = filepath.Base(streamMeta.SourceEntry)
		job.FileFormat = streamMeta.Format
		job.TotalRecordsDetected = streamMeta.TotalParsed + streamMeta.SkippedCount
		job.ValidVideoRecords = streamMeta.TotalParsed
	}
	job.DurationMs = time.Since(job.StartedAt).Milliseconds()
	job.CompletedAt = &now
	if job.FailedRecords > 0 {
		job.Status = models.TakeoutStatePartiallyCompleted
		job.Phase = "partially_completed"
	} else {
		job.Status = models.TakeoutStateCompleted
		job.Phase = "completed"
		// Remove staged file only after successful persistent commit!
		_ = os.Remove(job.StagedFilePath)
		job.StagedFilePath = ""
	}
	job.ProcessingCheckpoint = "completed"
	_ = ts.SaveTakeoutImportJob(ctx, *job)
	updateStatus(job.Status)
	s.invalidateUserHomeCache(userID)

	// Continue recovering metadata for larger imports in background batches
	s.launchBackgroundMetadataRecovery(userID, 250)

	if s.Logger != nil {
		s.Logger.Info("takeout_job_finished",
			"job_id", job.JobID,
			"status", job.Status,
			"format", job.FileFormat,
			"detected", job.TotalRecordsDetected,
			"valid", job.ValidVideoRecords,
			"imported", job.SuccessfullyImported,
			"skipped", job.ExistingRecordsSkipped,
			"meta_recovered", job.MetadataRecovered,
			"meta_unavailable", job.MetadataUnavailable,
			"failed", job.FailedRecords,
			"duration_ms", job.DurationMs,
		)
	}
}

// GetMetadataRecoveryStatus returns counts of pending/resolved/unavailable metadata entries for the user.
func (s *Server) GetMetadataRecoveryStatus(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ts, ok := s.takeoutStore()
	if !ok {
		writeJSON(w, http.StatusOK, models.TakeoutMetadataStatus{})
		return
	}
	st, err := ts.GetMetadataStatus(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading metadata recovery status")
		return
	}
	metaRecoveryMu.Lock()
	st.Running = metaRecoveryRunning[claims.UserID]
	metaRecoveryMu.Unlock()
	writeJSON(w, http.StatusOK, st)
}

// TriggerMetadataRecovery kicks off (or executes synchronously when ?sync=true) batched metadata recovery
// for history entries missing title, channel, or thumbnail.
func (s *Server) TriggerMetadataRecovery(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 250 {
		limit = 100
	}
	if r.URL.Query().Get("sync") == "true" || r.URL.Query().Get("sync") == "1" {
		recovered, unavailable, processed := s.runMetadataRecoveryBatch(r.Context(), claims.UserID, limit)
		writeJSON(w, http.StatusOK, map[string]any{
			"processed":   processed,
			"recovered":   recovered,
			"unavailable": unavailable,
		})
		return
	}
	s.launchBackgroundMetadataRecovery(claims.UserID, limit)
	writeJSON(w, http.StatusAccepted, map[string]any{"started": true, "limit": limit})
}

func (s *Server) launchBackgroundMetadataRecovery(userID string, limit int) {
	if userID == "" {
		return
	}
	metaRecoveryMu.Lock()
	if metaRecoveryRunning[userID] {
		metaRecoveryMu.Unlock()
		return
	}
	metaRecoveryRunning[userID] = true
	metaRecoveryMu.Unlock()

	go func() {
		defer func() {
			metaRecoveryMu.Lock()
			delete(metaRecoveryRunning, userID)
			metaRecoveryMu.Unlock()
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		s.runMetadataRecoveryBatch(ctx, userID, limit)
	}()
}

func (s *Server) runMetadataRecoveryBatch(ctx context.Context, userID string, limit int) (recovered, unavailable, processed int) {
	ts, ok := s.takeoutStore()
	if !ok {
		return 0, 0, 0
	}
	pending, err := ts.GetPendingMetadataEntries(ctx, userID, metadata.MaxMetadataAttempts, limit)
	if err != nil || len(pending) == 0 {
		return 0, 0, 0
	}
	rawIDs := make([]string, 0, len(pending))
	for _, e := range pending {
		if raw := metadata.NormalizeRawYouTubeID(e.SourceID); raw != "" {
			rawIDs = append(rawIDs, raw)
		}
	}
	if len(rawIDs) == 0 {
		return 0, 0, 0
	}
	resolvedMap := s.metadataResolver().ResolveBatch(ctx, rawIDs)
	updates := make([]models.ImportedWatchHistoryEntry, 0, len(pending))
	for i := range pending {
		e := pending[i]
		m, found := resolvedMap[e.VideoID]
		if !found {
			continue
		}
		processed++
		if metadata.ApplyMetadataToEntry(&e, m) {
			recovered++
		} else if m.MetadataStatus == models.MetadataStatusUnavailable {
			unavailable++
		}
		updates = append(updates, e)
	}
	if len(updates) > 0 {
		_, _ = ts.ApplyMetadataUpdates(ctx, userID, updates)
		s.invalidateUserHomeCache(userID)
	}
	return recovered, unavailable, processed
}

// ImportTakeoutHistory parses a user-supplied Google Takeout watch-history JSON, HTML, or ZIP export
// and incrementally merges it against the authenticated user account without wiping previous history.
func (s *Server) ImportTakeoutHistory(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	start := time.Now()
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	r.Body = http.MaxBytesReader(w, r.Body, maxTakeoutUploadBytes)

	storageMode := s.persistenceModeLabel()

	var parseRes *state.TakeoutParseResult
	var parseErr error
	var uploadBytes int64
	var filenameExt string

	preserveRepeated := true
	if rawParam := strings.TrimSpace(r.URL.Query().Get("preserveRepeated")); rawParam == "false" || rawParam == "0" {
		preserveRepeated = false
	}

	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.Contains(ct, "multipart/form-data") {
		mr, err := r.MultipartReader()
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
				return
			}
			writeErr(w, http.StatusBadRequest, "invalid multipart upload payload")
			return
		}
		tmp, err := os.CreateTemp("", "tubeplus-takeout-*")
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "failed creating temporary upload file")
			return
		}
		tmpPath := tmp.Name()
		defer func() {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}()

		var filename string
		foundFile := false
		for {
			part, pErr := mr.NextPart()
			if pErr == io.EOF {
				break
			}
			if pErr != nil {
				var maxErr *http.MaxBytesError
				if errors.As(pErr, &maxErr) {
					writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
					return
				}
				writeErr(w, http.StatusBadRequest, "failed reading multipart upload stream")
				return
			}
			if part.FormName() != "file" {
				_ = part.Close()
				continue
			}
			filename = part.FileName()
			if !isAllowedTakeoutFilename(filename) {
				_ = part.Close()
				writeErr(w, http.StatusBadRequest, "unsupported file type; upload watch-history.json, watch-history.html, or a .zip archive")
				return
			}
			filenameExt = strings.ToLower(filepath.Ext(filename))
			written, copyErr := io.Copy(tmp, io.LimitReader(part, maxTakeoutUploadBytes+1))
			_ = part.Close()
			uploadBytes = written
			if copyErr != nil {
				var maxErr *http.MaxBytesError
				if errors.As(copyErr, &maxErr) {
					writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
					return
				}
				writeErr(w, http.StatusBadRequest, "failed reading Takeout file stream")
				return
			}
			if written > maxTakeoutUploadBytes {
				writeErr(w, http.StatusRequestEntityTooLarge, "Takeout file must be under 200 MB")
				return
			}
			foundFile = true
			break
		}
		if !foundFile {
			writeErr(w, http.StatusBadRequest, "multipart field 'file' is required")
			return
		}
		_ = tmp.Close()
		parseRes, parseErr = state.ParseGoogleTakeoutFileDetailedWithOptions(tmpPath, filename, preserveRepeated)
	} else {
		var req struct {
			Content  string `json:"content"`
			Filename string `json:"filename"`
		}
		if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeErr(w, http.StatusRequestEntityTooLarge, "Takeout payload must be under 200 MB")
				return
			}
			writeErr(w, http.StatusBadRequest, "content or multipart file is required")
			return
		}
		rawBytes := []byte(req.Content)
		uploadBytes = int64(len(rawBytes))
		filenameExt = strings.ToLower(filepath.Ext(req.Filename))
		parseRes, parseErr = state.ParseGoogleTakeoutStreamDetailedWithOptions(strings.NewReader(req.Content), uploadBytes, req.Filename, preserveRepeated)
	}

	if parseErr != nil {
		if s.Logger != nil {
			s.Logger.Warn("takeout_import_failed",
				"stage", "parse",
				"ext", filenameExt,
				"upload_bytes", uploadBytes,
				"duration_ms", time.Since(start).Milliseconds(),
				"error", parseErr.Error(),
			)
		}
		writeErr(w, http.StatusBadRequest, parseErr.Error())
		return
	}

	// Recover metadata synchronously for small uploads missing metadata (when under 50 items)
	// and asynchronously for larger exports.
	if len(parseRes.Entries) > 0 && len(parseRes.Entries) <= 50 {
		needIDs := make([]string, 0, len(parseRes.Entries))
		for _, e := range parseRes.Entries {
			if !strings.HasPrefix(e.SourceID, "missing_") &&
				(metadata.IsPlaceholderTitle(e.Title) || strings.TrimSpace(e.ChannelName) == "" || strings.TrimSpace(e.ThumbnailURL) == "") {
				needIDs = append(needIDs, e.SourceID)
			}
		}
		if len(needIDs) > 0 {
			metaCtx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
			resolvedMap := s.metadataResolver().ResolveBatch(metaCtx, needIDs)
			cancel()
			for i := range parseRes.Entries {
				if m, ok := resolvedMap[parseRes.Entries[i].VideoID]; ok {
					metadata.ApplyMetadataToEntry(&parseRes.Entries[i], m)
				}
			}
		}
	}

	var added, updated, skipped int
	if ts, ok := s.takeoutStore(); ok {
		var upsertErr error
		added, updated, skipped, upsertErr = ts.UpsertImportedHistoryBatch(r.Context(), claims.UserID, "", parseRes.Entries)
		if upsertErr != nil {
			writeErr(w, http.StatusInternalServerError, "failed saving imported watch history")
			return
		}
		now := time.Now().UTC()
		prev, _ := ts.GetTakeoutImportStatus(r.Context(), claims.UserID)
		st := models.TakeoutImportStatusRecord{
			UserID:                  claims.UserID,
			GoogleSub:               claims.GoogleSub,
			Status:                  models.TakeoutStateCompleted,
			LastSuccessfulImportAt:  &now,
			TotalRecordsDetected:    parseRes.TotalParsed + parseRes.SkippedCount,
			ValidVideoRecords:       parseRes.TotalParsed,
			SuccessfullyImported:    added + updated,
			DuplicateRecordsSkipped: skipped,
			ProcessingCheckpoint:    "completed",
			ImportVersion:           1,
			UpdatedAt:               now,
		}
		if prev != nil && prev.InitialCompletedAt != nil {
			st.InitialCompletedAt = prev.InitialCompletedAt
			st.ImportVersion = prev.ImportVersion + 1
		} else {
			st.InitialCompletedAt = &now
		}
		_ = ts.SaveTakeoutImportStatus(r.Context(), st)
		s.launchBackgroundMetadataRecovery(claims.UserID, 100)
	} else if err := s.Store.SaveImportedHistoryWithMeta(r.Context(), claims.UserID, "google_takeout", parseRes.Entries, parseRes.TotalParsed); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving imported watch history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)

	summary, err := s.Store.QueryImportedHistory(r.Context(), claims.UserID, "", "all", "all", 0, 100)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported summary")
		return
	}
	summary.TotalParsed = parseRes.TotalParsed
	summary.SkippedCount = parseRes.SkippedCount
	summary.NewEventsAdded = added + updated
	summary.DuplicatesSkipped = skipped
	summary.SourceEntry = filepath.Base(parseRes.SourceEntry)
	summary.PersistenceMode = storageMode
	if ts, ok := s.takeoutStore(); ok {
		if st, sErr := ts.GetTakeoutImportStatus(r.Context(), claims.UserID); sErr == nil {
			st.PersistenceMode = storageMode
			summary.ImportStatus = st
		}
	}
	writeJSON(w, http.StatusOK, summary)
}

// GetImportedHistory returns previously imported Google Takeout watch history summary and paginated/filtered entries.
func (s *Server) GetImportedHistory(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !config.EnableYouTubeHistoryImport {
		writeJSON(w, http.StatusOK, models.ImportedWatchHistorySummary{
			Source: "google_takeout",
			Count:  0,
			Items:  []models.ImportedWatchHistoryEntry{},
		})
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	kind := strings.TrimSpace(r.URL.Query().Get("type"))
	dateGroup := strings.TrimSpace(r.URL.Query().Get("date"))

	summary, err := s.Store.QueryImportedHistory(r.Context(), claims.UserID, q, kind, dateGroup, offset, limit)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported history")
		return
	}
	summary.PersistenceMode = s.persistenceModeLabel()
	if ts, ok := s.takeoutStore(); ok {
		if st, sErr := ts.GetTakeoutImportStatus(r.Context(), claims.UserID); sErr == nil {
			st.PersistenceMode = s.persistenceModeLabel()
			summary.ImportStatus = st
		}
	}
	writeJSON(w, http.StatusOK, summary)
}

// DeleteImportedHistoryItem removes a single imported Takeout watch history video from the authenticated user's account.
func (s *Server) DeleteImportedHistoryItem(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	vidID := strings.TrimSpace(chi.URLParam(r, "videoId"))
	if vidID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required")
		return
	}
	if err := s.Store.DeleteImportedHistoryItem(r.Context(), claims.UserID, vidID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed removing imported history item")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// ClearImportedHistory deletes imported Google Takeout history without removing TubePlus-recorded history.
func (s *Server) ClearImportedHistory(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if err := s.Store.ClearImportedHistory(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed clearing imported history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
