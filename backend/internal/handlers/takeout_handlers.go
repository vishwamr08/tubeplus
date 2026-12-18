package handlers

import (
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

const maxTakeoutUploadBytes = 25 << 20 // 25 MiB

// ImportTakeoutHistory parses a user-supplied Google Takeout watch-history.json or watch-history.html export
// and stores it separately from TubePlus-recorded playback history.
func (s *Server) ImportTakeoutHistory(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)

	var rawBytes []byte
	var filename string
	ct := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.Contains(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(maxTakeoutUploadBytes); err != nil {
			writeErr(w, http.StatusBadRequest, "Takeout file must be under 25 MB")
			return
		}
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeErr(w, http.StatusBadRequest, "multipart field 'file' is required")
			return
		}
		defer file.Close()
		if hdr != nil {
			filename = hdr.Filename
		}
		data, err := io.ReadAll(io.LimitReader(file, maxTakeoutUploadBytes+1))
		if err != nil || len(data) > maxTakeoutUploadBytes {
			writeErr(w, http.StatusBadRequest, "failed reading Takeout upload (max 25 MB)")
			return
		}
		rawBytes = data
	} else {
		var req struct {
			Content  string `json:"content"`
			Filename string `json:"filename"`
		}
		if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
			writeErr(w, http.StatusBadRequest, "content or multipart file is required")
			return
		}
		rawBytes = []byte(req.Content)
		filename = req.Filename
	}

	entries, err := state.ParseGoogleTakeoutHistory(rawBytes, filename)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.SaveImportedHistory(r.Context(), claims.UserID, "google_takeout", entries); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving imported watch history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)

	summary, err := s.Store.GetImportedHistory(r.Context(), claims.UserID, 100)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported summary")
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

// GetImportedHistory returns previously imported Google Takeout watch history summary and recent entries.
func (s *Server) GetImportedHistory(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	summary, err := s.Store.GetImportedHistory(r.Context(), claims.UserID, limit)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading imported history")
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

// ClearImportedHistory deletes imported Google Takeout history without removing TubePlus-recorded history.
func (s *Server) ClearImportedHistory(w http.ResponseWriter, r *http.Request) {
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
