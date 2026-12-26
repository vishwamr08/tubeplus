package handlers

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func hashTokenHex(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// UpdateProfile updates the authenticated user's display name, username, avatar URL, and bio.
func (s *Server) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		DisplayName string `json:"displayName"`
		Username    string `json:"username"`
		AvatarURL   string `json:"avatarUrl"`
		Bio         string `json:"bio"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid profile payload")
		return
	}
	u, err := s.Store.UpdateUserProfile(r.Context(), claims.UserID, req.DisplayName, req.Username, req.AvatarURL, req.Bio)
	if err != nil {
		if errors.Is(err, state.ErrConflict) {
			writeErr(w, http.StatusConflict, "username is already taken")
			return
		}
		writeErr(w, http.StatusBadRequest, "failed updating profile")
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// ChangePassword lets an authenticated user change or set their password.
func (s *Server) ChangePassword(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := decodeJSON(r, &req); err != nil || len(req.NewPassword) < 6 {
		writeErr(w, http.StatusBadRequest, "newPassword must be at least 6 characters")
		return
	}
	u, err := s.Store.GetUserByID(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "user not found")
		return
	}
	if u.PasswordHash != "" && !auth.CheckPassword(u.PasswordHash, req.CurrentPassword) {
		writeErr(w, http.StatusUnauthorized, "current password is incorrect")
		return
	}
	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.UpdateUserPassword(r.Context(), claims.UserID, hash); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed updating password")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// DeleteAccount deletes the authenticated user account, attempts remote OAuth token revocation, and clears session cookies.
func (s *Server) DeleteAccount(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if s.Google != nil {
		revCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		if conn, err := s.resolveYouTubeConnection(r, claims.UserID); err == nil && conn != nil {
			tok := strings.TrimSpace(conn.RefreshToken)
			if tok == "" {
				tok = strings.TrimSpace(conn.AccessToken)
			}
			if tok != "" {
				_ = s.Google.RevokeToken(revCtx, tok)
			}
		}
		if dpConn, err := s.resolveDataPortabilityConnection(r, claims.UserID); err == nil && dpConn != nil {
			if dpConn.AccessToken != "" {
				_ = s.Google.ResetDataPortabilityAuthorization(revCtx, dpConn.AccessToken)
			}
			tok := strings.TrimSpace(dpConn.RefreshToken)
			if tok == "" {
				tok = strings.TrimSpace(dpConn.AccessToken)
			}
			if tok != "" {
				_ = s.Google.RevokeToken(revCtx, tok)
			}
		}
		cancel()
		s.Google.InvalidateUserCache(claims.UserID)
	}
	if err := s.Store.DeleteUserAccount(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed deleting account")
		return
	}
	s.clearDataPortabilityCookie(w)
	s.Logout(w, r)
}

// ForgotPassword creates a short-lived hashed password reset token.
func (s *Server) ForgotPassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if err := decodeJSON(r, &req); err != nil || !strings.Contains(req.Email, "@") {
		writeErr(w, http.StatusBadRequest, "valid email is required")
		return
	}
	u, err := s.Store.GetUserByEmail(r.Context(), req.Email)
	if err != nil {
		// Return non-enumerating success response in production
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"message": "If an account exists for that email, reset instructions have been prepared.",
		})
		return
	}
	rawBytes := make([]byte, 16)
	_, _ = rand.Read(rawBytes)
	rawToken := hex.EncodeToString(rawBytes)
	exp := time.Now().Add(15 * time.Minute).Unix()
	_ = s.Store.CreatePasswordReset(r.Context(), u.ID, hashTokenHex(rawToken), exp)

	out := map[string]any{
		"ok":      true,
		"message": "If an account exists for that email, reset instructions have been prepared.",
	}
	if s.Cfg.Env != "production" {
		// Exposed only outside production because no external SMTP relay is configured by default
		out["devResetToken"] = rawToken
	}
	writeJSON(w, http.StatusOK, out)
}

// ResetPassword validates a reset token and updates the user's password hash.
func (s *Server) ResetPassword(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token       string `json:"token"`
		NewPassword string `json:"newPassword"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Token) == "" || len(req.NewPassword) < 6 {
		writeErr(w, http.StatusBadRequest, "valid token and >=6 char newPassword required")
		return
	}
	userID, err := s.Store.ConsumePasswordReset(r.Context(), hashTokenHex(strings.TrimSpace(req.Token)))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid or expired password reset token")
		return
	}
	hash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.UpdateUserPassword(r.Context(), userID, hash); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed resetting password")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// GetYouTubeAccountDetails fetches live connected channel details, uploads, playlists, and subscriptions.
func (s *Server) GetYouTubeAccountDetails(w http.ResponseWriter, r *http.Request) {
	s.serveYouTubeAccountDetails(w, r, r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1")
}

func (s *Server) serveYouTubeAccountDetails(w http.ResponseWriter, r *http.Request, forceRefresh bool) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	conn, err := s.resolveYouTubeConnection(r, claims.UserID)
	if err != nil || conn == nil {
		writeJSON(w, http.StatusOK, models.YouTubeAccountDetails{
			Connected:     false,
			Videos:        []models.Video{},
			Playlists:     []models.Playlist{},
			Subscriptions: []models.Channel{},
			SyncStatus: map[string]models.AccountSyncCategoryStatus{
				"watchHistory": {Status: "local_only", Message: "Saved across your TubePlus sessions"},
				"savedVideos":  {Status: "local_only", Message: "Saved across your TubePlus sessions"},
			},
		})
		return
	}
	if s.Google == nil {
		writeJSON(w, http.StatusOK, models.YouTubeAccountDetails{
			Connected:     true,
			Channel:       conn,
			Videos:        []models.Video{},
			Playlists:     []models.Playlist{},
			Subscriptions: []models.Channel{},
		})
		return
	}
	if forceRefresh {
		s.Google.InvalidateUserCache(claims.UserID)
	}
	details, updatedConn, fetchErr := s.Google.FetchAuthorizedYouTubeDetailsWithRefresh(r.Context(), conn, forceRefresh)
	if fetchErr != nil {
		writeErr(w, http.StatusBadGateway, fetchErr.Error())
		return
	}
	if updatedConn != nil {
		_ = s.Store.SaveYouTubeConnection(r.Context(), *updatedConn)
		s.setYouTubeConnectionCookie(w, *updatedConn)
	}
	if s.Store != nil && details != nil {
		if details.SyncStatus == nil {
			details.SyncStatus = make(map[string]models.AccountSyncCategoryStatus)
		}
		apiProbeStatus := details.SyncStatus["watchHistory"]
		localHist, _ := s.Store.ListWatchHistory(r.Context(), claims.UserID)
		localCount := len(localHist)
		if !config.EnableYouTubeHistoryImport {
			details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
				Status:  "local_only",
				Count:   localCount,
				Message: "Tracked in TubePlus watch history.",
			}
		} else {
			impHist, _ := s.Store.GetImportedHistory(r.Context(), claims.UserID, 1)
			impCount := 0
			var impDateStr string
			if impHist != nil && impHist.Count > 0 {
				impCount = impHist.Count
				if impHist.ImportedAt != nil {
					impDateStr = impHist.ImportedAt.Format("2006-01-02")
				}
			}
			if len(details.WatchHistory) > 0 {
				details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
					Status:  "synced",
					Count:   len(details.WatchHistory) + localCount + impCount,
					Message: apiProbeStatus.Message,
				}
			} else if impCount > 0 {
				details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
					Status:  "synced",
					Count:   localCount + impCount,
					Message: fmt.Sprintf("TubePlus (%d) + Google Takeout (%d, %s). %s", localCount, impCount, impDateStr, apiProbeStatus.Message),
				}
			} else if localCount > 0 {
				details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
					Status:  "local_only",
					Count:   localCount,
					Message: fmt.Sprintf("TubePlus history (%d). %s", localCount, apiProbeStatus.Message),
				}
			} else if apiProbeStatus.Message != "" {
				details.SyncStatus["watchHistory"] = apiProbeStatus
			}
		}
	}
	writeJSON(w, http.StatusOK, details)
}

// RefreshYouTubeAccount refreshes the stored OAuth token (if needed), clears user caches, and returns fresh channel/playlist/subscription data.
func (s *Server) RefreshYouTubeAccount(w http.ResponseWriter, r *http.Request) {
	s.serveYouTubeAccountDetails(w, r, true)
}

// GetHistoryYouTubeStatus returns real YouTube OAuth watch-history / Watch Later probe telemetry alongside TubePlus & Takeout counts.
func (s *Server) GetHistoryYouTubeStatus(w http.ResponseWriter, r *http.Request) {
	s.serveHistoryYouTubeStatus(w, r, false)
}

// RefreshHistorySync triggers a live OAuth refresh against YouTube Data API v3 and returns updated history sync status & accessible videos.
func (s *Server) RefreshHistorySync(w http.ResponseWriter, r *http.Request) {
	s.serveHistoryYouTubeStatus(w, r, true)
}

func (s *Server) serveHistoryYouTubeStatus(w http.ResponseWriter, r *http.Request, forceRefresh bool) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	localHist, _ := s.Store.ListWatchHistory(r.Context(), claims.UserID)
	if !config.EnableYouTubeHistoryImport {
		writeJSON(w, http.StatusOK, map[string]any{
			"connected":                false,
			"apiWatchHistoryAvailable": false,
			"apiWatchHistoryStatus":    "disabled",
			"apiWatchHistoryReason":    "",
			"apiWatchHistoryItems":     []models.Video{},
			"apiWatchLaterAvailable":   false,
			"apiWatchLaterItems":       []models.Video{},
			"nativeCount":              len(localHist),
			"takeoutCount":             0,
			"checkedAt":                time.Now().UTC(),
		})
		return
	}
	impHist, _ := s.Store.GetImportedHistory(r.Context(), claims.UserID, 1)
	impCount := 0
	var impAt any
	if impHist != nil {
		impCount = impHist.Count
		impAt = impHist.ImportedAt
	}

	conn, _ := s.resolveYouTubeConnection(r, claims.UserID)
	if conn == nil || s.Google == nil || !s.Google.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{
			"connected":                false,
			"apiWatchHistoryAvailable": false,
			"apiWatchHistoryStatus":    "disconnected",
			"apiWatchHistoryReason":    "No connected Google/YouTube OAuth session. TubePlus records local playback and accepts Google Takeout imports.",
			"apiWatchLaterAvailable":   false,
			"apiWatchHistoryItems":     []models.Video{},
			"apiWatchLaterItems":       []models.Video{},
			"nativeCount":              len(localHist),
			"takeoutCount":             impCount,
			"takeoutImportedAt":        impAt,
			"checkedAt":                time.Now().UTC(),
		})
		return
	}

	if forceRefresh {
		s.Google.InvalidateUserCache(claims.UserID)
	}
	details, updatedConn, err := s.Google.FetchAuthorizedYouTubeDetailsWithRefresh(r.Context(), conn, forceRefresh)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "failed probing YouTube Data API v3")
		return
	}
	if updatedConn != nil {
		_ = s.Store.SaveYouTubeConnection(r.Context(), *updatedConn)
		s.setYouTubeConnectionCookie(w, *updatedConn)
	}
	whStatus := details.SyncStatus["watchHistory"]
	wlStatus := details.SyncStatus["savedVideos"]
	plStatus := details.SyncStatus["playlists"]
	apiWH := details.WatchHistory
	if apiWH == nil {
		apiWH = []models.Video{}
	}
	apiWL := details.WatchLater
	if apiWL == nil {
		apiWL = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"connected":                details.Connected,
		"channelTitle":             conn.ChannelTitle,
		"channelHandle":            conn.ChannelHandle,
		"reconnectNeeded":          details.ReconnectNeeded,
		"missingScope":             details.MissingScope,
		"apiWatchHistoryAvailable": len(apiWH) > 0,
		"apiWatchHistoryStatus":    whStatus.Status,
		"apiWatchHistoryReason":    whStatus.Message,
		"apiWatchHistoryItems":     apiWH,
		"apiWatchLaterAvailable":   len(apiWL) > 0,
		"apiWatchLaterStatus":      wlStatus.Status,
		"apiWatchLaterReason":      wlStatus.Message,
		"apiWatchLaterItems":       apiWL,
		"playlistsCount":           plStatus.Count,
		"nativeCount":              len(localHist),
		"takeoutCount":             impCount,
		"takeoutImportedAt":        impAt,
		"checkedAt":                time.Now().UTC(),
	})
}

// ToggleDislike toggles a TubePlus-native dislike reaction on a video.
func (s *Server) ToggleDislike(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	var meta struct {
		Video *models.Video `json:"video"`
	}
	_ = decodeJSON(r, &meta)
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), id, claims.UserID, meta.Video)
	disliked, likes, dislikes, err := s.Store.ToggleDislike(r.Context(), claims.UserID, id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]any{
		"disliked":      disliked,
		"likesCount":    likes,
		"dislikesCount": dislikes,
	})
}

func (s *Server) UpdateCommentHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	cid := chi.URLParam(r, "commentId")
	var req struct {
		Content string `json:"content"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
		writeErr(w, http.StatusBadRequest, "comment content required")
		return
	}
	c, err := s.Store.UpdateComment(r.Context(), claims.UserID, cid, req.Content)
	if err != nil {
		status := http.StatusForbidden
		if errors.Is(err, state.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) DeleteCommentHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	cid := chi.URLParam(r, "commentId")
	if err := s.Store.DeleteComment(r.Context(), claims.UserID, cid); err != nil {
		status := http.StatusForbidden
		if errors.Is(err, state.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) ToggleCommentLikeHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	cid := chi.URLParam(r, "commentId")
	liked, count, err := s.Store.ToggleCommentLike(r.Context(), claims.UserID, cid)
	if err != nil {
		writeErr(w, http.StatusNotFound, "comment not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"liked": liked, "likesCount": count})
}

func (s *Server) ReportCommentHandler(w http.ResponseWriter, r *http.Request) {
	cid := chi.URLParam(r, "commentId")
	if err := s.Store.ReportComment(r.Context(), cid); err != nil {
		writeErr(w, http.StatusNotFound, "comment not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"reported": true})
}

func (s *Server) UpdatePlaylistHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	plID := chi.URLParam(r, "id")
	var req struct {
		Title       string `json:"title"`
		Description string `json:"description"`
		IsPublic    bool   `json:"isPublic"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Title) == "" {
		writeErr(w, http.StatusBadRequest, "playlist title required")
		return
	}
	pl, err := s.Store.UpdatePlaylist(r.Context(), claims.UserID, plID, req.Title, req.Description, req.IsPublic)
	if err != nil {
		writeErr(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, pl)
}

func (s *Server) DeletePlaylistHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	plID := chi.URLParam(r, "id")
	if err := s.Store.DeletePlaylist(r.Context(), claims.UserID, plID); err != nil {
		writeErr(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) ReorderPlaylistHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	plID := chi.URLParam(r, "id")
	var req struct {
		VideoIDs []string `json:"videoIds"`
	}
	if err := decodeJSON(r, &req); err != nil || len(req.VideoIDs) == 0 {
		writeErr(w, http.StatusBadRequest, "videoIds array is required")
		return
	}
	if err := s.Store.ReorderPlaylistItems(r.Context(), claims.UserID, plID, req.VideoIDs); err != nil {
		writeErr(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) DeleteHistoryItemHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	vidID := chi.URLParam(r, "videoId")
	if err := s.Store.DeleteWatchHistoryItem(r.Context(), claims.UserID, vidID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed removing history item")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) ListNotificationsHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, unread, err := s.Store.ListNotifications(r.Context(), claims.UserID, 30)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading notifications")
		return
	}
	if items == nil {
		items = []models.Notification{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "unreadCount": unread})
}

func (s *Server) MarkNotificationReadHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	nid := chi.URLParam(r, "id")
	if err := s.Store.MarkNotificationRead(r.Context(), claims.UserID, nid); err != nil {
		writeErr(w, http.StatusNotFound, "notification not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) MarkAllNotificationsReadHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if err := s.Store.MarkAllNotificationsRead(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed updating notifications")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) DeleteNotificationHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	nid := chi.URLParam(r, "id")
	if err := s.Store.DeleteNotification(r.Context(), claims.UserID, nid); err != nil {
		writeErr(w, http.StatusNotFound, "notification not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GetSearchHistoryHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, err := s.Store.ListSearchHistory(r.Context(), claims.UserID, 15)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading search history")
		return
	}
	if items == nil {
		items = []models.SearchHistoryItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) ClearSearchHistoryHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if err := s.Store.ClearSearchHistory(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed clearing search history")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// SearchSuggestions returns autocomplete terms from user search history and catalog titles/tags.
func (s *Server) SearchSuggestionsHandler(w http.ResponseWriter, r *http.Request) {
	prefix := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	userID := currentUserID(r)
	var out []string
	seen := make(map[string]bool)
	addSuggestion := func(text string) {
		t := strings.TrimSpace(text)
		key := strings.ToLower(t)
		if t == "" || seen[key] {
			return
		}
		if prefix != "" && !strings.Contains(key, prefix) {
			return
		}
		seen[key] = true
		out = append(out, t)
	}

	if userID != "" {
		if hist, err := s.Store.ListSearchHistory(r.Context(), userID, 15); err == nil {
			for _, h := range hist {
				addSuggestion(h.Query)
			}
		}
	}
	if prefix != "" && s.IT != nil && s.IT.Enabled() {
		if items, err := s.IT.Suggestions(r.Context(), prefix); err == nil {
			for _, item := range items {
				addSuggestion(item)
				if len(out) >= 12 {
					break
				}
			}
		}
	}
	if prefix != "" && len(out) < 10 {
		if vids, err := s.Store.ListVideos(r.Context(), "", "", false, userID); err == nil {
			sort.Slice(vids, func(i, j int) bool { return vids[i].ViewsCount > vids[j].ViewsCount })
			for _, v := range vids {
				addSuggestion(v.Title)
				for _, tag := range v.Tags {
					addSuggestion(tag)
				}
				if len(out) >= 10 {
					break
				}
			}
		}
	}
	if len(out) > 10 {
		out = out[:10]
	}
	if out == nil {
		out = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) GetCreatorDashboardHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	dash, err := s.Store.GetCreatorDashboard(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading creator dashboard")
		return
	}
	for i := range dash.Videos {
		s.Streaming.SignVideoURLs(&dash.Videos[i])
	}
	writeJSON(w, http.StatusOK, dash)
}

func (s *Server) UpdateCreatorVideoHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	var req struct {
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Category    string   `json:"category"`
		Tags        []string `json:"tags"`
		IsPublic    bool     `json:"isPublic"`
		Status      string   `json:"status"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid video update payload")
		return
	}
	v, err := s.Store.UpdateVideoMetadata(r.Context(), claims.UserID, id, req.Title, req.Description, req.Category, req.Tags, req.IsPublic, req.Status)
	if err != nil {
		status := http.StatusForbidden
		if errors.Is(err, state.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	s.Streaming.SignVideoURLs(v)
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) DeleteCreatorVideoHandler(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	if err := s.Store.DeleteUserVideo(r.Context(), claims.UserID, id); err != nil {
		status := http.StatusForbidden
		if errors.Is(err, state.ErrNotFound) {
			status = http.StatusNotFound
		}
		writeErr(w, status, err.Error())
		return
	}
	// Clean up local media artifacts if present
	if s.Cfg != nil && s.Cfg.MediaStorageDir != "" {
		if orig, err := s.Streaming.ResolveOriginalFile(id); err == nil {
			_ = os.Remove(orig)
		}
		_ = os.RemoveAll(filepath.Join(s.Cfg.MediaStorageDir, "hls", id))
		_ = os.Remove(filepath.Join(s.Cfg.MediaStorageDir, "thumbs", id+".jpg"))
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// SubmitFeedback stores user-submitted feedback, bug reports, or feature requests.
func (s *Server) SubmitFeedback(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Category   string `json:"category"`
		Message    string `json:"message"`
		AppVersion string `json:"appVersion"`
		Platform   string `json:"platform"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid feedback payload")
		return
	}
	msg := strings.TrimSpace(req.Message)
	if len(msg) < 5 || len(msg) > 2000 {
		writeErr(w, http.StatusBadRequest, "feedback message must be between 5 and 2000 characters")
		return
	}
	cat := strings.TrimSpace(req.Category)
	if cat == "" {
		cat = "general"
	}
	ver := strings.TrimSpace(req.AppVersion)
	if ver == "" {
		ver = "1.0.0"
	}
	plat := strings.TrimSpace(req.Platform)
	if plat == "" {
		plat = "web"
	}
	fb := models.FeedbackItem{
		ID:         uuid.NewString(),
		UserID:     currentUserID(r),
		Category:   cat,
		Message:    msg,
		AppVersion: ver,
		Platform:   plat,
		CreatedAt:  time.Now().UTC(),
	}
	if err := s.Store.SaveFeedback(r.Context(), fb); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving feedback")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"ok": true, "id": fb.ID})
}
