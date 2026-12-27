package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func (s *Server) currentStorageMode() string {
	if _, ok := s.Store.(*state.PostgresStore); ok {
		return "postgresql"
	}
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		return s.ObjStorage.Mode()
	}
	return "ephemeral"
}

func (s *Server) recoveryStore() (*state.EphemeralStore, bool) {
	switch st := s.Store.(type) {
	case *state.EphemeralStore:
		return st, true
	case *state.PostgresStore:
		return st.EphemeralStore, st.EphemeralStore != nil
	default:
		return nil, false
	}
}

// StartHistoryRecovery starts or resumes a user-authorized batched watch-history recovery session.
func (s *Server) StartHistoryRecovery(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ep, ok := s.recoveryStore()
	if !ok {
		writeErr(w, http.StatusNotImplemented, "recovery store unavailable")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	var req models.HistoryRecoveryStartRequest
	_ = decodeJSON(r, &req)
	report, err := ep.StartOrResumeRecovery(r.Context(), claims.UserID, req)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	report.PersistenceMode = s.currentStorageMode()
	if s.Logger != nil {
		s.Logger.Info("history_recovery_started",
			"run_id", report.RunID,
			"source", report.Source,
			"storage_mode", report.PersistenceMode,
		)
	}
	writeJSON(w, http.StatusOK, report)
}

// ImportHistoryRecoveryBatch idempotently ingests a batch of up to 500 recovered watch-history events,
// preserving repeated views and original timestamps while deduplicating identical source events.
func (s *Server) ImportHistoryRecoveryBatch(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ep, ok := s.recoveryStore()
	if !ok {
		writeErr(w, http.StatusNotImplemented, "recovery store unavailable")
		return
	}
	start := time.Now()
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	r.Body = http.MaxBytesReader(w, r.Body, 10<<20) // 10 MiB per batch

	var req models.HistoryRecoveryBatchRequest
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid recovery batch JSON payload")
		return
	}
	if len(req.Entries) > state.MaxRecoveryBatchSize {
		writeErr(w, http.StatusBadRequest, "batch exceeds maximum size of 500 entries")
		return
	}
	report, err := ep.MergeImportedHistoryBatch(r.Context(), claims.UserID, req)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	report.PersistenceMode = s.currentStorageMode()
	s.invalidateUserHomeCache(claims.UserID)
	if s.Logger != nil {
		s.Logger.Info("history_recovery_batch",
			"run_id", report.RunID,
			"source", report.Source,
			"batch_index", req.BatchIndex,
			"received", len(req.Entries),
			"added_total", report.NewEventsAdded,
			"dups_total", report.DuplicatesSkipped,
			"repeated_kept", report.RepeatedViewsKept,
			"is_final", req.IsFinal,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	}
	writeJSON(w, http.StatusOK, report)
}

// CompleteHistoryRecovery finalizes, pauses, or marks failed an active recovery session.
func (s *Server) CompleteHistoryRecovery(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ep, ok := s.recoveryStore()
	if !ok {
		writeErr(w, http.StatusNotImplemented, "recovery store unavailable")
		return
	}
	var req models.HistoryRecoveryCompleteRequest
	_ = decodeJSON(r, &req)
	report, err := ep.CompleteRecovery(r.Context(), claims.UserID, req)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	report.PersistenceMode = s.currentStorageMode()
	writeJSON(w, http.StatusOK, report)
}

// GetHistoryRecoveryReport returns the latest watch-history recovery report for the authenticated user.
func (s *Server) GetHistoryRecoveryReport(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !config.EnableYouTubeHistoryImport {
		writeJSON(w, http.StatusOK, map[string]any{"report": nil, "enabled": false})
		return
	}
	ep, ok := s.recoveryStore()
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"report": nil, "enabled": true})
		return
	}
	report, err := ep.GetLatestRecoveryReport(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading recovery report")
		return
	}
	if report != nil {
		report.PersistenceMode = s.currentStorageMode()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"report":          report,
		"enabled":         true,
		"persistenceMode": s.currentStorageMode(),
	})
}

// ImportRecoveryJSON imports a Chrome-extension-exported recovery JSON file in server-side batches.
func (s *Server) ImportRecoveryJSON(w http.ResponseWriter, r *http.Request) {
	if !config.EnableYouTubeHistoryImport {
		writeErr(w, http.StatusServiceUnavailable, "YouTube watch-history import is temporarily disabled")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	ep, ok := s.recoveryStore()
	if !ok {
		writeErr(w, http.StatusNotImplemented, "recovery store unavailable")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	r.Body = http.MaxBytesReader(w, r.Body, 100<<20)

	var payload struct {
		RunID   string                      `json:"runId"`
		Source  string                      `json:"source"`
		Entries []models.RecoveryEventInput `json:"entries"`
		Items   []models.RecoveryEventInput `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid recovery JSON file")
		return
	}
	all := payload.Entries
	if len(all) == 0 {
		all = payload.Items
	}
	if len(all) == 0 {
		writeErr(w, http.StatusBadRequest, "recovery JSON contains no history entries")
		return
	}
	source := strings.TrimSpace(payload.Source)
	if source == "" {
		source = "recovery_json"
	}
	rep, err := ep.StartOrResumeRecovery(r.Context(), claims.UserID, models.HistoryRecoveryStartRequest{
		RunID:  payload.RunID,
		Source: source,
	})
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	batchIdx := 0
	for start := 0; start < len(all); start += state.MaxRecoveryBatchSize {
		end := start + state.MaxRecoveryBatchSize
		if end > len(all) {
			end = len(all)
		}
		isFinal := end == len(all)
		rep, err = ep.MergeImportedHistoryBatch(r.Context(), claims.UserID, models.HistoryRecoveryBatchRequest{
			RunID:      rep.RunID,
			Source:     source,
			BatchIndex: batchIdx,
			IsFinal:    isFinal,
			Entries:    all[start:end],
		})
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		batchIdx++
	}
	rep.PersistenceMode = s.currentStorageMode()
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, rep)
}
