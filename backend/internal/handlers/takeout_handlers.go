package handlers

import (
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"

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
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	r.Body = http.MaxBytesReader(w, r.Body, maxTakeoutUploadBytes)

	var entries []models.ImportedWatchHistoryEntry
	var totalParsed int
	var parseErr error

	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.Contains(ct, "multipart/form-data") {
		mr, err := r.MultipartReader()
		if err != nil {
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
				writeErr(w, http.StatusBadRequest, "failed reading multipart stream")
				return
			}
			if part.FormName() != "file" {
				_ = part.Close()
				continue
			}
			filename = part.FileName()
			written, copyErr := io.Copy(tmp, io.LimitReader(part, maxTakeoutUploadBytes+1))
			_ = part.Close()
			if copyErr != nil {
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
		entries, totalParsed, parseErr = state.ParseGoogleTakeoutFile(tmpPath, filename)
	} else {
		var req struct {
			Content  string `json:"content"`
			Filename string `json:"filename"`
		}
		if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
			writeErr(w, http.StatusBadRequest, "content or multipart file is required")
			return
		}
		rawBytes := []byte(req.Content)
		entries, totalParsed, parseErr = state.ParseGoogleTakeoutStream(strings.NewReader(req.Content), int64(len(rawBytes)), req.Filename)
	}

	if parseErr != nil {
		writeErr(w, http.StatusBadRequest, parseErr.Error())
		return
	}
	if err := s.Store.SaveImportedHistoryWithMeta(r.Context(), claims.UserID, "google_takeout", entries, totalParsed); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving imported watch history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)

	summary, err := s.Store.QueryImportedHistory(r.Context(), claims.UserID, "", "all", "all", 0, 100)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported summary")
		return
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
