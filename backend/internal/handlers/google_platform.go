package handlers

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func (s *Server) primaryFrontendOrigin(r *http.Request) string {
	origin := strings.TrimRight(r.URL.Query().Get("redirectOrigin"), "/")
	if origin != "" {
		for _, allowed := range s.Cfg.FrontendOrigins {
			if allowed == "*" || strings.TrimRight(allowed, "/") == origin {
				return origin
			}
		}
	}
	if len(s.Cfg.FrontendOrigins) > 0 && s.Cfg.FrontendOrigins[0] != "*" {
		return strings.TrimRight(s.Cfg.FrontendOrigins[0], "/")
	}
	return "http://localhost:5173"
}

func (s *Server) setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     "tubeplus_token",
		Value:    token,
		Path:     "/",
		MaxAge:   int(s.Cfg.JWTTTL.Seconds()),
		HttpOnly: true,
		Secure:   s.Cfg.Env == "production",
		SameSite: http.SameSiteLaxMode,
	})
}

func (s *Server) Logout(w http.ResponseWriter, _ *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "tubeplus_token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   s.Cfg.Env == "production",
		SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GoogleAuthURL(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || !s.Google.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google OAuth is not configured on backend",
		})
		return
	}
	authURL, _, err := s.Google.CreateGoogleSignInURL(s.primaryFrontendOrigin(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true,
		"authUrl": authURL,
	})
}

func (s *Server) GoogleAuthCallback(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || !s.Google.Enabled() {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth not configured")
		return
	}
	if oauthErr := r.URL.Query().Get("error"); oauthErr != "" {
		http.Redirect(w, r, s.primaryFrontendOrigin(r)+"/auth/callback?error="+url.QueryEscape(oauthErr), http.StatusFound)
		return
	}
	state := r.URL.Query().Get("state")
	code := r.URL.Query().Get("code")
	if state == "" || code == "" {
		writeErr(w, http.StatusBadRequest, "missing state or code")
		return
	}
	pending, err := s.Google.ConsumeState(state, "google_login")
	if err != nil {
		http.Redirect(w, r, s.primaryFrontendOrigin(r)+"/auth/callback?error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}

	tokRes, err := s.Google.ExchangeCode(r.Context(), code, pending.CodeVerifier, s.Google.GoogleRedirectURI)
	if err != nil || tokRes.IDToken == "" {
		http.Redirect(w, r, pending.FrontendBase+"/auth/callback?error="+url.QueryEscape("Google token exchange failed"), http.StatusFound)
		return
	}
	idClaims, err := s.Google.VerifyGoogleIDToken(r.Context(), tokRes.IDToken)
	if err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/auth/callback?error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	user, err := auth.ResolveOrLinkUser(r.Context(), s.Store, idClaims)
	if err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/auth/callback?error="+url.QueryEscape("failed linking Google account"), http.StatusFound)
		return
	}
	jwtTok, err := auth.GenerateJWT(s.Cfg.JWTSecret, user.ID, user.Username, user.Email, user.Role, s.Cfg.JWTTTL)
	if err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/auth/callback?error="+url.QueryEscape("session creation failed"), http.StatusFound)
		return
	}

	s.setSessionCookie(w, jwtTok)
	oneTimeCode := s.Google.CreateOneTimeCode(jwtTok, *user)
	http.Redirect(w, r, pending.FrontendBase+"/auth/callback?code="+url.QueryEscape(oneTimeCode), http.StatusFound)
}

func (s *Server) ExchangeOAuthCode(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth not configured")
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Code) == "" {
		writeErr(w, http.StatusBadRequest, "code is required")
		return
	}
	tok, user, err := s.Google.ConsumeOneTimeCode(req.Code)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return
	}
	s.setSessionCookie(w, tok)
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "user": user})
}

func (s *Server) YouTubeConnectURL(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if s.Google == nil || !s.Google.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google OAuth credentials are not configured on backend",
		})
		return
	}
	authURL, _, err := s.Google.CreateYouTubeConnectURL(claims.UserID, s.primaryFrontendOrigin(r))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true,
		"authUrl": authURL,
	})
}

func (s *Server) YouTubeConnectCallback(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || !s.Google.Enabled() {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth not configured")
		return
	}
	if oauthErr := r.URL.Query().Get("error"); oauthErr != "" {
		http.Redirect(w, r, s.primaryFrontendOrigin(r)+"/profile?yt_error="+url.QueryEscape(oauthErr), http.StatusFound)
		return
	}
	state := r.URL.Query().Get("state")
	code := r.URL.Query().Get("code")
	pending, err := s.Google.ConsumeState(state, "youtube_connect")
	if err != nil {
		http.Redirect(w, r, s.primaryFrontendOrigin(r)+"/profile?yt_error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	tokRes, err := s.Google.ExchangeCode(r.Context(), code, pending.CodeVerifier, s.Google.YouTubeRedirectURI)
	if err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/profile?yt_error="+url.QueryEscape("YouTube OAuth token exchange failed"), http.StatusFound)
		return
	}
	conn, err := s.Google.FetchAuthorizedYouTubeChannel(r.Context(), pending.UserID, tokRes)
	if err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/profile?yt_error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	if err := s.Store.SaveYouTubeConnection(r.Context(), *conn); err != nil {
		http.Redirect(w, r, pending.FrontendBase+"/profile?yt_error="+url.QueryEscape("failed saving YouTube channel"), http.StatusFound)
		return
	}
	http.Redirect(w, r, pending.FrontendBase+"/profile?yt=connected", http.StatusFound)
}

func (s *Server) GetYouTubeAccount(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	conn, err := s.Store.GetYouTubeConnection(r.Context(), claims.UserID)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"connected": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": true,
		"channel":   conn,
	})
}

func (s *Server) DisconnectYouTube(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if err := s.Store.DeleteYouTubeConnection(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed disconnecting YouTube channel")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GetPreferences(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	prefs, err := s.Store.GetUserPreferences(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading preferences")
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) SavePreferences(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req models.UserPreferences
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid preferences payload")
		return
	}
	req.UserID = claims.UserID
	if req.Theme != "light" {
		req.Theme = "dark"
	}
	if err := s.Store.SaveUserPreferences(r.Context(), req); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving preferences")
		return
	}
	writeJSON(w, http.StatusOK, req)
}

func (s *Server) SourcesHealth(w http.ResponseWriter, r *http.Request) {
	items, _ := s.Store.ListSourceHealth(r.Context())
	if items == nil {
		items = []models.SourceHealth{}
	}
	storageMode := "local"
	if s.ObjStorage != nil {
		storageMode = s.ObjStorage.Mode()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"sources":       items,
		"sourcesActive": s.sourcesStatus(),
		"storageMode":   storageMode,
		"syncMinutes":   s.Cfg.DiscoverySyncMinutes,
	})
}

func (s *Server) TriggerDiscoverySync(w http.ResponseWriter, r *http.Request) {
	if s.Scheduler == nil {
		writeErr(w, http.StatusServiceUnavailable, "discovery scheduler not configured")
		return
	}
	go s.Scheduler.RunOnce(context.Background())
	writeJSON(w, http.StatusAccepted, map[string]any{
		"ok":        true,
		"startedAt": time.Now().UTC(),
	})
}

func (s *Server) YouTubeSearch(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeErr(w, http.StatusBadRequest, "query parameter q is required")
		return
	}
	if len(q) > 200 {
		writeErr(w, http.StatusBadRequest, "query parameter q is too long")
		return
	}
	if s.YT == nil || !s.YT.Enabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": "YouTube Data API v3 is unavailable: YOUTUBE_API_KEY is not configured on backend",
			"code":  "youtube_not_configured",
		})
		return
	}

	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	categoryID := strings.TrimSpace(r.URL.Query().Get("category"))
	if strings.EqualFold(categoryID, "All") {
		categoryID = ""
	}
	maxResults, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}
	if uid := currentUserID(r); uid != "" {
		_ = s.Store.RecordSearchQuery(ctx, uid, q, "youtube")
	}

	res, err := s.YT.Search(ctx, q, categoryID, pageToken, maxResults)
	if err != nil {
		status := http.StatusBadGateway
		code := "youtube_api_error"
		switch {
		case errors.Is(err, youtube.ErrQuotaExceeded):
			status = http.StatusTooManyRequests
			code = "quota_exceeded"
		case errors.Is(err, youtube.ErrTimeout):
			status = http.StatusGatewayTimeout
			code = "youtube_timeout"
		case errors.Is(err, youtube.ErrAPIKeyRejected):
			status = http.StatusBadGateway
			code = "youtube_key_rejected"
		case errors.Is(err, youtube.ErrInvalidRequest):
			status = http.StatusBadRequest
			code = "invalid_query"
		}
		writeJSON(w, status, map[string]string{
			"error": err.Error(),
			"code":  code,
		})
		return
	}

	items := make([]models.Video, 0, len(res.Videos))
	for i := range res.Videos {
		v := res.Videos[i]
		_ = s.Store.UpsertVideo(ctx, v)
		s.Streaming.SignVideoURLs(&v)
		items = append(items, v)
	}
	channels := res.Channels
	if channels == nil {
		channels = []models.Channel{}
	}

	total := int(res.TotalResults)
	if total < len(items) {
		total = len(items)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"items":         items,
		"channels":      channels,
		"query":         q,
		"page":          1,
		"limit":         maxResults,
		"total":         total,
		"hasMore":       res.NextPageToken != "",
		"nextPageToken": res.NextPageToken,
		"prevPageToken": res.PrevPageToken,
		"source":        "youtube",
	})
}
