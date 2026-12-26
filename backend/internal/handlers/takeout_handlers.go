package handlers

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

const maxTakeoutUploadBytes = 200 << 20 // 200 MiB (supports full unzipped watch-history.html or .zip)

// ImportTakeoutHistory parses a user-supplied Google Takeout watch-history JSON, HTML, or ZIP export
// and stores it against the authenticated user account separately from TubePlus playback history.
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

	storageMode := "ephemeral"
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		storageMode = s.ObjStorage.Mode()
	}

	var parseRes *state.TakeoutParseResult
	var parseErr error
	var uploadBytes int64
	var filenameExt string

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
				if s.Logger != nil {
					s.Logger.Warn("takeout_import_failed", "stage", "multipart_read", "error", pErr.Error())
				}
				writeErr(w, http.StatusBadRequest, "failed reading multipart upload stream")
				return
			}
			if part.FormName() != "file" {
				_ = part.Close()
				continue
			}
			filename = part.FileName()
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
				if s.Logger != nil {
					s.Logger.Warn("takeout_import_failed", "stage", "file_copy", "ext", filenameExt, "bytes", written, "error", copyErr.Error())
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
		preserveRepeated := r.URL.Query().Get("preserveRepeated") == "true" || r.URL.Query().Get("preserveRepeated") == "1"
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
		preserveRepeated := r.URL.Query().Get("preserveRepeated") == "true" || r.URL.Query().Get("preserveRepeated") == "1"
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
	if err := s.Store.SaveImportedHistoryWithMeta(r.Context(), claims.UserID, "google_takeout", parseRes.Entries, parseRes.TotalParsed); err != nil {
		if s.Logger != nil {
			s.Logger.Error("takeout_import_failed", "stage", "store_save", "error", err.Error())
		}
		writeErr(w, http.StatusInternalServerError, "failed saving imported watch history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)

	summary, err := s.Store.QueryImportedHistory(r.Context(), claims.UserID, "", "all", "all", 0, 100)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported summary")
		return
	}
	summary.SkippedCount = parseRes.SkippedCount
	summary.SourceEntry = filepath.Base(parseRes.SourceEntry)
	summary.PersistenceMode = storageMode
	if s.Logger != nil {
		s.Logger.Info("takeout_import_succeeded",
			"ext", filenameExt,
			"upload_bytes", uploadBytes,
			"is_zip", parseRes.IsZIP,
			"format", parseRes.Format,
			"source_entry_ext", strings.ToLower(filepath.Ext(parseRes.SourceEntry)),
			"total_parsed", parseRes.TotalParsed,
			"deduped", len(parseRes.Entries),
			"skipped", parseRes.SkippedCount,
			"storage_mode", storageMode,
			"duration_ms", time.Since(start).Milliseconds(),
		)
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
