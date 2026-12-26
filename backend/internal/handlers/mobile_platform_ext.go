package handlers

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

// ensureAuthenticatedUserProfile guarantees that a valid JWT identity has a corresponding
// profile record in state.Store before user-scoped mutations execute.
func (s *Server) ensureAuthenticatedUserProfile(ctx context.Context, claims *auth.Claims) {
	if s == nil || s.Store == nil || claims == nil || strings.TrimSpace(claims.UserID) == "" {
		return
	}
	if u, err := s.Store.GetUserByID(ctx, claims.UserID); err == nil && u != nil {
		return
	}
	username := strings.TrimSpace(claims.Username)
	if username == "" {
		username = "user_" + strings.ReplaceAll(claims.UserID, "-", "")
		if len(username) > 16 {
			username = username[:16]
		}
	}
	email := strings.TrimSpace(claims.Email)
	if email == "" {
		email = username + "@tubeplus.local"
	}
	displayName := strings.TrimSpace(claims.DisplayName)
	if displayName == "" {
		displayName = username
	}
	provider := strings.TrimSpace(claims.AuthProvider)
	if provider == "" {
		provider = "email"
	}
	role := strings.TrimSpace(claims.Role)
	if role == "" {
		role = "user"
	}
	_ = s.Store.CreateUser(ctx, models.UserProfile{
		ID:           claims.UserID,
		Username:     username,
		Email:        email,
		DisplayName:  displayName,
		AvatarURL:    strings.TrimSpace(claims.AvatarURL),
		Role:         role,
		GoogleSub:    strings.TrimSpace(claims.GoogleSub),
		AuthProvider: provider,
		CreatedAt:    time.Now().UTC(),
	})
}

func (s *Server) ListDownloadsHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, err := s.Store.ListDownloads(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading downloads")
		return
	}
	if items == nil {
		items = []models.DownloadRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) UpsertDownloadHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		VideoID         string            `json:"videoId"`
		Title           string            `json:"title"`
		Description     string            `json:"description"`
		ChannelID       string            `json:"channelId"`
		ChannelName     string            `json:"channelName"`
		ThumbnailURL    string            `json:"thumbnailUrl"`
		DurationSeconds int               `json:"durationSeconds"`
		SourceType      models.SourceType `json:"sourceType"`
		Quality         string            `json:"quality"`
		MimeType        string            `json:"mimeType"`
		Filename        string            `json:"filename"`
		FileSizeBytes   int64             `json:"fileSizeBytes"`
		BytesDownloaded int64             `json:"bytesDownloaded"`
		Progress        int               `json:"progress"`
		Status          string            `json:"status"`
		ErrorMessage    string            `json:"errorMessage"`
		LocalFileURI    string            `json:"localFileUri"`
		Video           *models.Video     `json:"video"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid download payload")
		return
	}
	req.VideoID = strings.TrimSpace(req.VideoID)
	if req.VideoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required")
		return
	}
	if strings.HasPrefix(req.VideoID, "yt_") || req.SourceType == models.SourceYouTube {
		writeErr(w, http.StatusForbidden, "External YouTube videos cannot be downloaded offline")
		return
	}
	switch req.Status {
	case "", "completed", "downloading", "queued", "failed", "cancelled", "paused":
	default:
		writeErr(w, http.StatusBadRequest, "invalid download status")
		return
	}
	if req.Status == "" {
		req.Status = "completed"
	}
	if req.Progress < 0 {
		req.Progress = 0
	}
	if req.Progress > 100 {
		req.Progress = 100
	}
	if req.Status == "completed" && req.Progress == 0 {
		req.Progress = 100
	}
	if strings.TrimSpace(req.Quality) == "" {
		req.Quality = "original"
	}
	if req.SourceType == "" {
		req.SourceType = models.SourceOwn
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), req.VideoID, claims.UserID, req.Video)

	now := time.Now().UTC()
	rec := models.DownloadRecord{
		ID:              uuid.NewString(),
		UserID:          claims.UserID,
		VideoID:         req.VideoID,
		Title:           strings.TrimSpace(req.Title),
		Description:     strings.TrimSpace(req.Description),
		ChannelID:       strings.TrimSpace(req.ChannelID),
		ChannelName:     strings.TrimSpace(req.ChannelName),
		ThumbnailURL:    strings.TrimSpace(req.ThumbnailURL),
		DurationSeconds: req.DurationSeconds,
		SourceType:      req.SourceType,
		Quality:         strings.TrimSpace(req.Quality),
		MimeType:        strings.TrimSpace(req.MimeType),
		Filename:        strings.TrimSpace(req.Filename),
		FileSizeBytes:   req.FileSizeBytes,
		BytesDownloaded: req.BytesDownloaded,
		Progress:        req.Progress,
		Status:          req.Status,
		ErrorMessage:    strings.TrimSpace(req.ErrorMessage),
		LocalFileURI:    strings.TrimSpace(req.LocalFileURI),
		DownloadedAt:    now,
		UpdatedAt:       now,
	}
	if err := s.Store.UpsertDownload(r.Context(), rec); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving download metadata")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "record": rec})
}

func (s *Server) DeleteDownloadHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	videoID := strings.TrimSpace(chi.URLParam(r, "videoId"))
	if videoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required")
		return
	}
	if err := s.Store.DeleteDownload(r.Context(), claims.UserID, videoID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed removing download")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GetRecommendationFeedbackHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, err := s.Store.ListRecommendationFeedback(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading recommendation feedback")
		return
	}
	if items == nil {
		items = []models.RecommendationFeedback{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) SaveRecommendationFeedbackHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		VideoID      string `json:"videoId"`
		ChannelID    string `json:"channelId"`
		FeedbackType string `json:"feedbackType"`
		Reason       string `json:"reason"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid feedback payload")
		return
	}
	req.VideoID = strings.TrimSpace(req.VideoID)
	req.ChannelID = strings.TrimSpace(req.ChannelID)
	req.FeedbackType = strings.TrimSpace(req.FeedbackType)
	if req.FeedbackType != "not_interested" && req.FeedbackType != "dont_recommend_channel" {
		writeErr(w, http.StatusBadRequest, "feedbackType must be not_interested or dont_recommend_channel")
		return
	}
	if req.FeedbackType == "not_interested" && req.VideoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required for not_interested")
		return
	}
	if req.FeedbackType == "dont_recommend_channel" && req.ChannelID == "" {
		writeErr(w, http.StatusBadRequest, "channelId is required for dont_recommend_channel")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	fb := models.RecommendationFeedback{
		ID:           uuid.NewString(),
		UserID:       claims.UserID,
		VideoID:      req.VideoID,
		ChannelID:    req.ChannelID,
		FeedbackType: req.FeedbackType,
		Reason:       strings.TrimSpace(req.Reason),
		CreatedAt:    time.Now().UTC(),
	}
	if err := s.Store.SaveRecommendationFeedback(r.Context(), fb); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving recommendation feedback")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "feedback": fb})
}

func (s *Server) DeleteRecommendationFeedbackHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	videoID := strings.TrimSpace(r.URL.Query().Get("videoId"))
	channelID := strings.TrimSpace(r.URL.Query().Get("channelId"))
	feedbackType := strings.TrimSpace(r.URL.Query().Get("feedbackType"))
	if videoID == "" && channelID == "" && feedbackType == "" {
		writeErr(w, http.StatusBadRequest, "videoId, channelId, or feedbackType filter is required")
		return
	}
	if err := s.Store.DeleteRecommendationFeedback(r.Context(), claims.UserID, videoID, channelID, feedbackType); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed deleting recommendation feedback")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) DeleteSearchHistoryItemHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	idOrQuery := strings.TrimSpace(chi.URLParam(r, "id"))
	if idOrQuery == "" {
		idOrQuery = strings.TrimSpace(r.URL.Query().Get("q"))
	}
	if idOrQuery == "" {
		writeErr(w, http.StatusBadRequest, "search item id or query is required")
		return
	}
	if err := s.Store.DeleteSearchHistoryItem(r.Context(), claims.UserID, idOrQuery); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed removing search history item")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
