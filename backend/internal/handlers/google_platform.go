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
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func (s *Server) primaryFrontendOrigin(r *http.Request) string {
	origin := strings.TrimRight(r.URL.Query().Get("redirectOrigin"), "/")
	if origin != "" {
		if origin == "com.tubeplus.app://app" || origin == "com.tubeplus.app:/oauth2redirect" {
			return origin
		}
		for _, allowed := range s.Cfg.FrontendOrigins {
			if allowed == "*" || strings.TrimRight(allowed, "/") == origin {
				return origin
			}
		}
	}
	if len(s.Cfg.FrontendOrigins) > 0 && s.Cfg.FrontendOrigins[0] != "*" {
		return strings.TrimRight(s.Cfg.FrontendOrigins[0], "/")
	}
	if s.Cfg != nil && s.Cfg.Env == "production" {
		return "https://tubeplus-frontend.onrender.com"
	}
	return "http://localhost:5173"
}

func isValidProductionRedirectURI(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || !strings.EqualFold(u.Scheme, "https") || u.Host == "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host != "localhost" && host != "127.0.0.1" && host != "::1"
}

func (s *Server) setSessionCookie(w http.ResponseWriter, token string) {
	sameSite := http.SameSiteLaxMode
	if s.Cfg.Env == "production" {
		sameSite = http.SameSiteNoneMode
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "tubeplus_token",
		Value:    token,
		Path:     "/",
		MaxAge:   int(s.Cfg.JWTTTL.Seconds()),
		HttpOnly: true,
		Secure:   s.Cfg.Env == "production",
		SameSite: sameSite,
	})
}

func (s *Server) Logout(w http.ResponseWriter, _ *http.Request) {
	sameSite, secure := s.cookieSameSiteSecure()
	http.SetCookie(w, &http.Cookie{
		Name:     "tubeplus_token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
	s.clearYouTubeConnectionCookie(w)
	s.clearDataPortabilityCookie(w)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GoogleAuthURL(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || !s.Google.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google sign-in is currently unavailable.",
		})
		return
	}
	if s.Cfg != nil && s.Cfg.Env == "production" && !isValidProductionRedirectURI(s.Google.GoogleRedirectURI) {
		if s.Logger != nil {
			s.Logger.Error("google_oauth_invalid_redirect_uri")
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google sign-in is currently unavailable.",
		})
		return
	}
	authURL, _, err := s.Google.CreateGoogleSignInURL(s.primaryFrontendOrigin(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "Unable to start Google sign-in.")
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
	state := r.URL.Query().Get("state")
	if s.Google.PeekStatePurpose(state) == "youtube_connect" {
		s.completeYouTubeCallback(w, r, s.Google.YouTubeRedirectURI)
		return
	}
	fallbackOrigin := s.Google.PeekStateFrontendBase(state)
	if fallbackOrigin == "" {
		fallbackOrigin = s.primaryFrontendOrigin(r)
	}
	if oauthErr := r.URL.Query().Get("error"); oauthErr != "" {
		_, _ = s.Google.ConsumeState(state, "google_login")
		errMsg := oauthErr
		if desc := strings.TrimSpace(r.URL.Query().Get("error_description")); desc != "" && oauthErr != "access_denied" {
			errMsg = oauthErr + ": " + desc
		}
		http.Redirect(w, r, fallbackOrigin+"/auth/callback?error="+url.QueryEscape(errMsg), http.StatusFound)
		return
	}
	code := r.URL.Query().Get("code")
	if state == "" || code == "" {
		http.Redirect(w, r, fallbackOrigin+"/auth/callback?error="+url.QueryEscape("Google sign-in did not return an authorization code. Please try again."), http.StatusFound)
		return
	}
	pending, err := s.Google.ConsumeState(state, "google_login")
	if err != nil {
		http.Redirect(w, r, fallbackOrigin+"/auth/callback?error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	redirectURI := pending.RedirectURI
	if redirectURI == "" {
		redirectURI = s.Google.GoogleRedirectURI
	}

	frontendBase := pending.FrontendBase
	if frontendBase == "" {
		frontendBase = fallbackOrigin
	}

	tokRes, err := s.Google.ExchangeCode(r.Context(), code, pending.CodeVerifier, redirectURI)
	if err != nil || tokRes.IDToken == "" {
		if s.Logger != nil {
			s.Logger.Warn("google_oauth_token_exchange_failed", "error", err, "has_id_token", tokRes != nil && tokRes.IDToken != "")
		}
		http.Redirect(w, r, frontendBase+"/auth/callback?error="+url.QueryEscape("Google token exchange failed"), http.StatusFound)
		return
	}
	idClaims, err := s.Google.VerifyGoogleIDToken(r.Context(), tokRes.IDToken)
	if err != nil {
		http.Redirect(w, r, frontendBase+"/auth/callback?error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	if pending.Nonce != "" && idClaims.Nonce != pending.Nonce {
		http.Redirect(w, r, frontendBase+"/auth/callback?error="+url.QueryEscape("Google OAuth nonce mismatch"), http.StatusFound)
		return
	}
	user, err := auth.ResolveOrLinkUser(r.Context(), s.Store, idClaims)
	if err != nil {
		http.Redirect(w, r, frontendBase+"/auth/callback?error="+url.QueryEscape("failed linking Google account"), http.StatusFound)
		return
	}
	jwtTok, err := s.issueUserJWT(*user)
	if err != nil {
		http.Redirect(w, r, frontendBase+"/auth/callback?error="+url.QueryEscape("session creation failed"), http.StatusFound)
		return
	}

	s.setSessionCookie(w, jwtTok)

	var ytConn *models.YouTubeConnection
	var ytNote string
	if tokRes.AccessToken != "" {
		if tokRes.Scope == "" || auth.HasYouTubeReadScope(tokRes.Scope) {
			if fetchedConn, ytErr := s.Google.FetchAuthorizedYouTubeChannel(r.Context(), user.ID, tokRes); ytErr == nil && fetchedConn != nil {
				ytConn = fetchedConn
				s.persistYouTubeConnection(r.Context(), w, *fetchedConn)
				s.Google.InvalidateUserCache(user.ID)
			} else if ytErr != nil {
				if s.Logger != nil {
					s.Logger.Info("google_login_youtube_channel_unavailable", "user_id", user.ID, "error", ytErr)
				}
				ytNote = ytErr.Error()
			}
		} else {
			ytNote = "YouTube read-only permission was not granted during Google sign-in. Sign in with Google again and allow YouTube access to load your subscriptions and liked videos."
		}
	}

	oneTimeCode := s.Google.CreateOneTimeCodeWithYouTube(jwtTok, *user, ytConn, ytNote)
	http.Redirect(w, r, frontendBase+"/auth/callback?code="+url.QueryEscape(oneTimeCode), http.StatusFound)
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
	tok, user, ytConn, ytNote, err := s.Google.ConsumeOneTimeCodeFull(req.Code)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return
	}
	if ytConn == nil && s.Store != nil {
		if existing, cErr := s.Store.GetYouTubeConnection(r.Context(), user.ID); cErr == nil && existing != nil {
			ytConn = existing
		}
	}
	s.setSessionCookie(w, tok)
	if ytConn != nil {
		s.setYouTubeConnectionCookie(w, *ytConn)
	}
	resp := map[string]any{
		"token":               tok,
		"user":                user,
		"youtubeConnected":    ytConn != nil,
		"youtubeHasReadScope": ytConn != nil && auth.HasYouTubeReadScope(ytConn.Scope),
	}
	if ytConn != nil {
		resp["youtubeChannel"] = ytConn
		resp["grantedScopes"] = auth.ListGrantedScopes(ytConn.Scope)
		if syncTok := s.encodeYouTubeConnectionToken(*ytConn); syncTok != "" {
			resp["youtubeSyncToken"] = syncTok
		}
	}
	if ytNote != "" {
		resp["youtubePermissionNote"] = ytNote
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) GoogleIDTokenLogin(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || (s.Google.ClientID == "" && s.Google.AndroidClientID == "") {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth is not configured on backend")
		return
	}
	var req struct {
		IDToken            string `json:"idToken"`
		ServerAuthCode     string `json:"serverAuthCode"`
		YouTubeAccessToken string `json:"youtubeAccessToken"`
		Scope              string `json:"scope"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.IDToken) == "" {
		writeErr(w, http.StatusBadRequest, "idToken is required")
		return
	}
	idClaims, err := s.Google.VerifyGoogleIDToken(r.Context(), strings.TrimSpace(req.IDToken))
	if err != nil {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return
	}
	user, err := auth.ResolveOrLinkUser(r.Context(), s.Store, idClaims)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed linking Google account")
		return
	}
	jwtTok, err := s.issueUserJWT(*user)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "session creation failed")
		return
	}
	s.setSessionCookie(w, jwtTok)

	var ytConn *models.YouTubeConnection
	var ytNote string
	if code := strings.TrimSpace(req.ServerAuthCode); code != "" && s.Google.Enabled() {
		if tokRes, exErr := s.Google.ExchangeCode(r.Context(), code, "", ""); exErr == nil && tokRes != nil && tokRes.AccessToken != "" {
			if tokRes.Scope == "" || auth.HasYouTubeReadScope(tokRes.Scope) {
				if fetchedConn, ytErr := s.Google.FetchAuthorizedYouTubeChannel(r.Context(), user.ID, tokRes); ytErr == nil && fetchedConn != nil {
					ytConn = fetchedConn
					s.persistYouTubeConnection(r.Context(), w, *fetchedConn)
					s.Google.InvalidateUserCache(user.ID)
				} else if ytErr != nil {
					ytNote = ytErr.Error()
				}
			} else {
				ytNote = "YouTube read-only permission was not granted during Google sign-in. Sign in with Google again and allow YouTube access."
			}
		} else if exErr != nil {
			ytNote = "Additional Google consent is required to sync your YouTube account."
		}
	} else if accessTok := strings.TrimSpace(req.YouTubeAccessToken); accessTok != "" {
		if req.Scope == "" || auth.HasYouTubeReadScope(req.Scope) {
			tokRes := &auth.TokenExchangeResult{AccessToken: accessTok, Scope: req.Scope, ExpiresIn: 3600}
			if fetchedConn, ytErr := s.Google.FetchAuthorizedYouTubeChannel(r.Context(), user.ID, tokRes); ytErr == nil && fetchedConn != nil {
				ytConn = fetchedConn
				s.persistYouTubeConnection(r.Context(), w, *fetchedConn)
				s.Google.InvalidateUserCache(user.ID)
			} else if ytErr != nil {
				ytNote = ytErr.Error()
			}
		} else {
			ytNote = "YouTube read-only permission was not granted during Google sign-in."
		}
	}
	if ytConn == nil && s.Store != nil {
		if existing, cErr := s.Store.GetYouTubeConnection(r.Context(), user.ID); cErr == nil && existing != nil {
			ytConn = existing
			s.setYouTubeConnectionCookie(w, *existing)
		}
	}

	resp := map[string]any{
		"token":               jwtTok,
		"user":                user,
		"youtubeConnected":    ytConn != nil,
		"youtubeHasReadScope": ytConn != nil && auth.HasYouTubeReadScope(ytConn.Scope),
	}
	if ytConn != nil {
		s.setYouTubeConnectionCookie(w, *ytConn)
		resp["youtubeChannel"] = ytConn
		resp["grantedScopes"] = auth.ListGrantedScopes(ytConn.Scope)
		if syncTok := s.encodeYouTubeConnectionToken(*ytConn); syncTok != "" {
			resp["youtubeSyncToken"] = syncTok
		}
	}
	if ytNote != "" {
		resp["youtubePermissionNote"] = ytNote
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) RefreshSession(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var resolvedUser models.UserProfile
	if u, err := s.Store.GetUserByID(r.Context(), claims.UserID); err == nil && u != nil {
		resolvedUser = *u
	} else if errors.Is(err, state.ErrDeleted) {
		writeErr(w, http.StatusUnauthorized, "user session invalid")
		return
	} else {
		resolvedUser = profileFromClaims(*claims)
		_ = s.Store.CreateUser(r.Context(), resolvedUser)
	}
	jwtTok, err := s.issueUserJWT(resolvedUser)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "session refresh failed")
		return
	}
	s.setSessionCookie(w, jwtTok)
	resp := map[string]any{"token": jwtTok, "user": resolvedUser}
	if conn, cErr := s.resolveYouTubeConnection(r, resolvedUser.ID); cErr == nil && conn != nil {
		s.setYouTubeConnectionCookie(w, *conn)
		resp["youtubeConnected"] = true
		resp["youtubeChannel"] = conn
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) YouTubeConnectURL(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if s.Google == nil || !s.Google.Enabled() {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google account connection is currently unavailable.",
		})
		return
	}
	ytRedirectURI := s.Google.YouTubeRedirectURI
	if ytRedirectURI == "" {
		ytRedirectURI = s.Google.GoogleRedirectURI
	}
	if s.Cfg != nil && s.Cfg.Env == "production" && !isValidProductionRedirectURI(ytRedirectURI) {
		if s.Logger != nil {
			s.Logger.Error("youtube_oauth_invalid_redirect_uri")
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google account connection is currently unavailable.",
		})
		return
	}
	authURL, _, err := s.Google.CreateYouTubeConnectURL(claims.UserID, s.primaryFrontendOrigin(r))
	if err != nil {
		writeErr(w, http.StatusBadRequest, "Unable to start YouTube account connection.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true,
		"authUrl": authURL,
	})
}

func (s *Server) YouTubeConnectCallback(w http.ResponseWriter, r *http.Request) {
	s.completeYouTubeCallback(w, r, s.Google.YouTubeRedirectURI)
}

func (s *Server) completeYouTubeCallback(w http.ResponseWriter, r *http.Request, redirectURI string) {
	if s.Google == nil || !s.Google.Enabled() {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth not configured")
		return
	}
	if strings.TrimSpace(redirectURI) == "" {
		redirectURI = s.Google.GoogleRedirectURI
	}
	state := r.URL.Query().Get("state")
	fallbackOrigin := s.Google.PeekStateFrontendBase(state)
	if fallbackOrigin == "" {
		fallbackOrigin = s.primaryFrontendOrigin(r)
	}
	if oauthErr := r.URL.Query().Get("error"); oauthErr != "" {
		_, _ = s.Google.ConsumeState(state, "youtube_connect")
		errMsg := oauthErr
		if desc := strings.TrimSpace(r.URL.Query().Get("error_description")); desc != "" && oauthErr != "access_denied" {
			errMsg = oauthErr + ": " + desc
		}
		http.Redirect(w, r, fallbackOrigin+"/profile?yt_error="+url.QueryEscape(errMsg), http.StatusFound)
		return
	}
	code := r.URL.Query().Get("code")
	if state == "" || code == "" {
		http.Redirect(w, r, fallbackOrigin+"/profile?yt_error="+url.QueryEscape("YouTube authorization did not return a code. Please try again."), http.StatusFound)
		return
	}
	pending, err := s.Google.ConsumeState(state, "youtube_connect")
	if err != nil {
		http.Redirect(w, r, fallbackOrigin+"/profile?yt_error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	frontendBase := pending.FrontendBase
	if frontendBase == "" {
		frontendBase = fallbackOrigin
	}
	if pending.RedirectURI != "" {
		redirectURI = pending.RedirectURI
	}
	tokRes, err := s.Google.ExchangeCode(r.Context(), code, pending.CodeVerifier, redirectURI)
	if err != nil {
		if s.Logger != nil {
			s.Logger.Warn("youtube_oauth_token_exchange_failed", "error", err)
		}
		http.Redirect(w, r, frontendBase+"/profile?yt_error="+url.QueryEscape("YouTube OAuth token exchange failed"), http.StatusFound)
		return
	}
	if tokRes.Scope != "" && !auth.HasYouTubeReadScope(tokRes.Scope) {
		http.Redirect(w, r, frontendBase+"/profile?yt_error="+url.QueryEscape("YouTube read permission was not granted. Please allow YouTube access on the Google consent screen."), http.StatusFound)
		return
	}
	conn, err := s.Google.FetchAuthorizedYouTubeChannel(r.Context(), pending.UserID, tokRes)
	if err != nil {
		http.Redirect(w, r, frontendBase+"/profile?yt_error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	s.persistYouTubeConnection(r.Context(), w, *conn)
	s.Google.InvalidateUserCache(pending.UserID)
	http.Redirect(w, r, frontendBase+"/profile?yt=connected", http.StatusFound)
}

func (s *Server) GetYouTubeAccount(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	googleLinked := claims != nil && claims.GoogleSub != ""
	conn, err := s.resolveYouTubeConnection(r, claims.UserID)
	if err != nil || conn == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"connected":     false,
			"googleLinked":  googleLinked,
			"hasReadScope":  false,
			"grantedScopes": []string{},
		})
		return
	}
	tokenExpired := !conn.TokenExpiry.IsZero() && time.Now().UTC().After(conn.TokenExpiry) && strings.TrimSpace(conn.RefreshToken) == ""
	s.setYouTubeConnectionCookie(w, *conn)
	writeJSON(w, http.StatusOK, map[string]any{
		"connected":     true,
		"googleLinked":  googleLinked,
		"hasReadScope":  auth.HasYouTubeReadScope(conn.Scope),
		"grantedScopes": auth.ListGrantedScopes(conn.Scope),
		"tokenExpired":  tokenExpired,
		"channel":       conn,
	})
}

func (s *Server) DisconnectYouTube(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	remoteRevoked := false
	if s.Google != nil {
		if conn, err := s.resolveYouTubeConnection(r, claims.UserID); err == nil && conn != nil {
			tok := strings.TrimSpace(conn.RefreshToken)
			if tok == "" {
				tok = strings.TrimSpace(conn.AccessToken)
			}
			if tok != "" {
				revCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
				if s.Google.RevokeToken(revCtx, tok) == nil {
					remoteRevoked = true
				}
				cancel()
			}
		}
		s.Google.InvalidateUserCache(claims.UserID)
	}
	_ = s.Store.DeleteYouTubeConnection(r.Context(), claims.UserID)
	s.clearYouTubeConnectionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "remoteRevoked": remoteRevoked})
}

func (s *Server) SelectYouTubeChannel(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		ChannelID string `json:"channelId"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.ChannelID) == "" {
		writeErr(w, http.StatusBadRequest, "channelId is required")
		return
	}
	conn, err := s.resolveYouTubeConnection(r, claims.UserID)
	if err != nil || conn == nil || s.Google == nil {
		writeErr(w, http.StatusNotFound, "no authorized YouTube account found")
		return
	}
	updated, err := s.Google.SelectYouTubeChannel(r.Context(), conn, req.ChannelID)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.persistYouTubeConnection(r.Context(), w, *updated)
	s.Google.InvalidateUserCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": true,
		"channel":   updated,
	})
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
	if strings.TrimSpace(req.DefaultPlaybackQuality) == "" {
		req.DefaultPlaybackQuality = "auto"
	}
	if strings.TrimSpace(req.DownloadQuality) == "" {
		req.DownloadQuality = "720p"
	}
	if strings.TrimSpace(req.Language) != "en" {
		req.Language = "en"
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	if err := s.Store.SaveUserPreferences(r.Context(), req); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed saving preferences")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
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

func (s *Server) TriggerDiscoverySync(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"mode":      "stateless",
		"startedAt": time.Now().UTC(),
		"message":   "Stateless YouTube API discovery runs on demand without a background database sync scheduler.",
	})
}

func (s *Server) ytSearchService() *search.YouTubeSearchService {
	if s.YouTubeSearchSvc != nil {
		return s.YouTubeSearchSvc
	}
	return search.NewYouTubeSearchService(s.Store, s.YT, s.AI)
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
	if !s.ytSearchService().Enabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": "Video discovery is temporarily unavailable. Please try again later.",
			"code":  "youtube_not_configured",
		})
		return
	}

	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	if strings.EqualFold(category, "All") {
		category = ""
	}
	sortBy := strings.TrimSpace(r.URL.Query().Get("sort"))
	duration := strings.TrimSpace(r.URL.Query().Get("duration"))
	uploadDate := strings.TrimSpace(r.URL.Query().Get("uploadDate"))
	searchType := strings.TrimSpace(r.URL.Query().Get("type"))
	embeddable := r.URL.Query().Get("embeddable") == "true"
	useAI := r.URL.Query().Get("ai") == "true"
	maxResults, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}

	res, err := s.ytSearchService().Search(ctx, search.YouTubeQueryParams{
		Query:      q,
		Category:   category,
		Sort:       sortBy,
		Duration:   duration,
		UploadDate: uploadDate,
		Type:       searchType,
		PageToken:  pageToken,
		Embeddable: embeddable,
		UseAI:      useAI,
		MaxResults: maxResults,
		UserID:     currentUserID(r),
	})
	if err != nil {
		status := http.StatusBadGateway
		code := "youtube_api_error"
		switch {
		case errors.Is(err, youtube.ErrNotConfigured):
			status = http.StatusServiceUnavailable
			code = "youtube_not_configured"
			writeJSON(w, status, map[string]string{
				"error": "Video discovery is temporarily unavailable. Please try again later.",
				"code":  code,
			})
			return
		case errors.Is(err, youtube.ErrQuotaExceeded):
			status = http.StatusTooManyRequests
			code = "quota_exceeded"
			writeJSON(w, status, map[string]string{
				"error": "More videos will be available soon. Please try again later.",
				"code":  code,
			})
			return
		case errors.Is(err, youtube.ErrTimeout):
			status = http.StatusGatewayTimeout
			code = "youtube_timeout"
			writeJSON(w, status, map[string]string{
				"error": "Loading took too long. Please try again.",
				"code":  code,
			})
			return
		case errors.Is(err, youtube.ErrAPIKeyRejected):
			status = http.StatusBadGateway
			code = "youtube_key_rejected"
			writeJSON(w, status, map[string]string{
				"error": "Couldn't load videos right now. Please try again later.",
				"code":  code,
			})
			return
		case errors.Is(err, youtube.ErrInvalidRequest):
			status = http.StatusBadRequest
			code = "invalid_query"
			writeJSON(w, status, map[string]string{
				"error": "Please enter a valid search term.",
				"code":  code,
			})
			return
		}
		writeJSON(w, status, map[string]string{
			"error": "Couldn't load videos. Tap to retry.",
			"code":  code,
		})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"items":         res.Items,
		"channels":      res.Channels,
		"playlists":     res.Playlists,
		"query":         res.Query,
		"enhancedQuery": res.EnhancedQuery,
		"aiUsed":        res.AIUsed,
		"page":          res.Page,
		"limit":         res.Limit,
		"total":         res.Total,
		"hasMore":       res.HasMore,
		"nextPageToken": res.NextPageToken,
		"prevPageToken": res.PrevPageToken,
		"source":        "youtube",
	})
}
