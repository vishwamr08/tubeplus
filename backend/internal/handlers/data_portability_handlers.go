package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

const dpConnCookieName = "tubeplus_dp_conn"

type dpCookiePayload struct {
	UserID       string     `json:"u"`
	Scope        string     `json:"sc,omitempty"`
	AccessType   string     `json:"atp,omitempty"`
	ConnectedAt  time.Time  `json:"ca"`
	LastJobID    string     `json:"lj,omitempty"`
	LastJobState string     `json:"ljs,omitempty"`
	LastSyncedAt *time.Time `json:"ls,omitempty"`
	AccessToken  string     `json:"at,omitempty"`
	RefreshToken string     `json:"rt,omitempty"`
	TokenExpiry  time.Time  `json:"te"`
}

func (s *Server) setDataPortabilityCookie(w http.ResponseWriter, conn models.DataPortabilityConnection) {
	if w == nil || conn.UserID == "" {
		return
	}
	raw, err := json.Marshal(dpCookiePayload{
		UserID:       conn.UserID,
		Scope:        conn.Scope,
		AccessType:   conn.AccessType,
		ConnectedAt:  conn.ConnectedAt,
		LastJobID:    conn.LastJobID,
		LastJobState: conn.LastJobState,
		LastSyncedAt: conn.LastSyncedAt,
		AccessToken:  conn.AccessToken,
		RefreshToken: conn.RefreshToken,
		TokenExpiry:  conn.TokenExpiry,
	})
	if err != nil {
		return
	}
	enc, err := auth.EncryptToken(auth.DeriveTokenKey(s.tokenEncryptionSecret()), string(raw))
	if err != nil || enc == "" {
		return
	}
	sameSite, secure := s.cookieSameSiteSecure()
	http.SetCookie(w, &http.Cookie{
		Name:     dpConnCookieName,
		Value:    enc,
		Path:     "/",
		MaxAge:   30 * 86400,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
}

func (s *Server) clearDataPortabilityCookie(w http.ResponseWriter) {
	if w == nil {
		return
	}
	sameSite, secure := s.cookieSameSiteSecure()
	http.SetCookie(w, &http.Cookie{
		Name:     dpConnCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
}

func (s *Server) resolveDataPortabilityConnection(r *http.Request, userID string) (*models.DataPortabilityConnection, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, auth.ErrNotFound
	}
	ctx := context.Background()
	if r != nil {
		ctx = r.Context()
	}
	if ep, ok := s.recoveryStore(); ok {
		if c, err := ep.GetDataPortabilityConnection(ctx, userID); err == nil && c != nil {
			return c, nil
		}
	}
	if r == nil {
		return nil, auth.ErrNotFound
	}
	cookie, err := r.Cookie(dpConnCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return nil, auth.ErrNotFound
	}
	plain, err := auth.DecryptToken(auth.DeriveTokenKey(s.tokenEncryptionSecret()), cookie.Value)
	if err != nil {
		return nil, auth.ErrNotFound
	}
	var payload dpCookiePayload
	if err := json.Unmarshal([]byte(plain), &payload); err != nil || payload.UserID != userID {
		return nil, auth.ErrNotFound
	}
	conn := &models.DataPortabilityConnection{
		UserID:       payload.UserID,
		Scope:        payload.Scope,
		AccessType:   payload.AccessType,
		ConnectedAt:  payload.ConnectedAt,
		LastJobID:    payload.LastJobID,
		LastJobState: payload.LastJobState,
		LastSyncedAt: payload.LastSyncedAt,
		AccessToken:  payload.AccessToken,
		RefreshToken: payload.RefreshToken,
		TokenExpiry:  payload.TokenExpiry,
	}
	if ep, ok := s.recoveryStore(); ok {
		_ = ep.SaveDataPortabilityConnection(ctx, *conn)
	}
	return conn, nil
}

func (s *Server) persistDataPortabilityConnection(ctx context.Context, w http.ResponseWriter, conn models.DataPortabilityConnection) {
	if ep, ok := s.recoveryStore(); ok {
		_ = ep.SaveDataPortabilityConnection(ctx, conn)
	}
	s.setDataPortabilityCookie(w, conn)
}

// GetHistorySources returns an honest, verified matrix of every historical watch-history source
// investigated for TubePlus (official APIs, account storage, local tracking, and fallback exports).
func (s *Server) GetHistorySources(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	now := time.Now().UTC()
	nowISO := now.Format(time.RFC3339)

	ytConn, _ := s.resolveYouTubeConnection(r, claims.UserID)
	dpConn, _ := s.resolveDataPortabilityConnection(r, claims.UserID)
	localHist, _ := s.Store.ListWatchHistory(r.Context(), claims.UserID)
	var importedCount int
	if config.EnableYouTubeHistoryImport {
		if imp, err := s.Store.GetImportedHistory(r.Context(), claims.UserID, 1); err == nil && imp != nil {
			importedCount = imp.Count
		}
	}

	ytConnected := ytConn != nil
	hasReadScope := ytConn != nil && auth.HasYouTubeReadScope(ytConn.Scope)
	var grantedScopes []string
	if ytConn != nil {
		grantedScopes = auth.ListGrantedScopes(ytConn.Scope)
	}
	dpEnabled := s.Google != nil && s.Google.DataPortabilityEnabled
	dpConnected := dpConn != nil

	dpStatus := "requires_approval"
	dpReason := "Google Data Portability API (dataportability.myactivity.youtube) requires separate OAuth approval, is restricted to EEA, UK, and Switzerland, and is not enabled on this deployment."
	if dpEnabled && dpConnected {
		dpStatus = "available"
		dpReason = "Authorized separately via Google Data Portability API (myactivity.youtube). Archives run asynchronously and include original timestamps."
	} else if dpEnabled {
		dpStatus = "not_connected"
		dpReason = "Enabled for EEA/UK/Switzerland accounts. Requires a separate Google Data Portability consent step (Google forbids mixing dataportability.* scopes with youtube.readonly)."
	}

	sources := []models.HistorySourceCapability{
		{
			ID:                    "tubeplus_playback",
			Name:                  "TubePlus In-App Playback",
			Category:              "local_playback",
			AuthSupported:         true,
			HistoricalAccessible:  true,
			PaginationSupported:   true,
			TimestampsAvailable:   true,
			SuitableForThirdParty: true,
			Status:                "available",
			ItemCount:             len(localHist),
			Reason:                "Automatically records videos and Shorts watched inside TubePlus (start, progress, duration, completion, repeated sessions) locally in IndexedDB and synced to your account.",
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "tubeplus_stored_imports",
			Name:                  "Previously Authorized Stored Datasets",
			Category:              "account_storage",
			AuthSupported:         true,
			HistoricalAccessible:  importedCount > 0,
			PaginationSupported:   true,
			TimestampsAvailable:   true,
			SuitableForThirdParty: true,
			Status:                ternaryStr(importedCount > 0, "available", "not_connected"),
			ItemCount:             importedCount,
			Reason:                ternaryStr(importedCount > 0, "Previously imported history datasets already stored on your TubePlus account are automatically recovered into local IndexedDB.", "No previously uploaded history dataset is stored on this TubePlus account."),
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "youtube_data_api_watch_history",
			Name:                  "YouTube Data API v3 (watchHistory / HL)",
			Category:              "unavailable_api",
			AuthSupported:         true,
			HistoricalAccessible:  false,
			PaginationSupported:   false,
			TimestampsAvailable:   false,
			SuitableForThirdParty: false,
			Status:                "unavailable",
			Reason:                "Google deprecated and disabled programmatic access to private watch history (relatedPlaylists.watchHistory / HL) in 2016. Standard youtube.readonly OAuth tokens never return watch history.",
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "youtube_data_api_signals",
			Name:                  "YouTube Data API v3 (Likes & Subscriptions)",
			Category:              "official_api",
			AuthSupported:         true,
			HistoricalAccessible:  false,
			PaginationSupported:   true,
			TimestampsAvailable:   false,
			SuitableForThirdParty: true,
			Status:                ternaryStr(hasReadScope, "available", "not_connected"),
			Reason:                "Provides liked videos (up to 1,000) and subscriptions (up to 1,000) for personalized recommendations only. Not labeled or imported as watch history because YouTube does not expose watch timestamps here.",
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "google_data_portability",
			Name:                  "Google Data Portability API (myactivity.youtube)",
			Category:              "official_api",
			AuthSupported:         true,
			HistoricalAccessible:  dpEnabled,
			PaginationSupported:   false,
			TimestampsAvailable:   true,
			SuitableForThirdParty: false,
			Status:                dpStatus,
			RequiresSeparateOAuth: true,
			RegionRestriction:     "EEA, UK, and Switzerland only",
			Reason:                dpReason,
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "google_my_activity_web",
			Name:                  "Google My Activity Interface",
			Category:              "unavailable_api",
			AuthSupported:         false,
			HistoricalAccessible:  false,
			PaginationSupported:   false,
			TimestampsAvailable:   false,
			SuitableForThirdParty: false,
			Status:                "unavailable",
			Reason:                "Google does not provide a public REST API for My Activity. Scraping private pages or extracting session cookies is disallowed.",
			LastCheckedAt:         nowISO,
		},
		{
			ID:                    "google_takeout_fallback",
			Name:                  "Google Takeout Export (Optional Fallback)",
			Category:              "manual_fallback",
			AuthSupported:         false,
			HistoricalAccessible:  true,
			PaginationSupported:   false,
			TimestampsAvailable:   true,
			SuitableForThirdParty: true,
			Status:                "manual_fallback",
			Reason:                "Full historical coverage including original timestamps and repeated watches, but requires manual user download from takeout.google.com. Available strictly as an optional fallback.",
			LastCheckedAt:         nowISO,
		},
	}

	resp := models.HistorySourcesResponse{
		GoogleAuthenticated:       claims.GoogleSub != "",
		GoogleEmail:               claims.Email,
		YouTubeConnected:          ytConnected,
		YouTubeHasReadScope:       hasReadScope,
		GrantedScopes:             grantedScopes,
		DataPortabilityEnabled:    dpEnabled,
		DataPortabilityConnected:  dpConnected,
		ExternalYouTubeObservable: false,
		ExternalYouTubeNote:       "A standalone web app cannot observe future watches performed on youtube.com outside TubePlus because browser same-origin policy and Google APIs do not expose live YouTube playback activity.",
		CheckedAt:                 now,
		Sources:                   sources,
	}
	if ytConn != nil {
		resp.YouTubeChannelTitle = ytConn.ChannelTitle
		resp.YouTubeChannelID = ytConn.ChannelID
	}
	if dpConn != nil {
		resp.DataPortabilityLastJobID = dpConn.LastJobID
		resp.DataPortabilityLastJobState = dpConn.LastJobState
	}
	writeJSON(w, http.StatusOK, resp)
}

func ternaryStr(cond bool, a, b string) string {
	if cond {
		return a
	}
	return b
}

// DataPortabilityAuthURL returns an optional separate OAuth consent URL for Google Data Portability API.
func (s *Server) DataPortabilityAuthURL(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if s.Google == nil || !s.Google.Enabled() || !s.Google.DataPortabilityEnabled {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   "Google Data Portability API is not enabled on this deployment (requires approved Google Cloud access and is limited to EEA, UK, and Switzerland).",
		})
		return
	}
	authURL, _, err := s.Google.CreateDataPortabilityAuthURL(claims.UserID, s.primaryFrontendOrigin(r), "")
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"error":   err.Error(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true,
		"authUrl": authURL,
	})
}

// DataPortabilityCallback exchanges the separate Data Portability OAuth code and stores encrypted credentials.
func (s *Server) DataPortabilityCallback(w http.ResponseWriter, r *http.Request) {
	if s.Google == nil || !s.Google.Enabled() {
		writeErr(w, http.StatusServiceUnavailable, "Google OAuth not configured")
		return
	}
	stateKey := r.URL.Query().Get("state")
	fallbackOrigin := s.Google.PeekStateFrontendBase(stateKey)
	if fallbackOrigin == "" {
		fallbackOrigin = s.primaryFrontendOrigin(r)
	}
	if oauthErr := r.URL.Query().Get("error"); oauthErr != "" {
		_, _ = s.Google.ConsumeState(stateKey, "data_portability")
		http.Redirect(w, r, fallbackOrigin+"/history?dp_error="+url.QueryEscape(oauthErr), http.StatusFound)
		return
	}
	code := r.URL.Query().Get("code")
	if stateKey == "" || code == "" {
		http.Redirect(w, r, fallbackOrigin+"/history?dp_error="+url.QueryEscape("Data Portability authorization did not return a code."), http.StatusFound)
		return
	}
	pending, err := s.Google.ConsumeState(stateKey, "data_portability")
	if err != nil {
		http.Redirect(w, r, fallbackOrigin+"/history?dp_error="+url.QueryEscape(err.Error()), http.StatusFound)
		return
	}
	frontendBase := pending.FrontendBase
	if frontendBase == "" {
		frontendBase = fallbackOrigin
	}
	redirectURI := pending.RedirectURI
	if redirectURI == "" {
		redirectURI = s.Google.DataPortabilityRedirectURI
	}
	tokRes, err := s.Google.ExchangeCode(r.Context(), code, pending.CodeVerifier, redirectURI)
	if err != nil || tokRes.AccessToken == "" {
		http.Redirect(w, r, frontendBase+"/history?dp_error="+url.QueryEscape("Data Portability token exchange failed"), http.StatusFound)
		return
	}
	now := time.Now().UTC()
	conn := models.DataPortabilityConnection{
		UserID:       pending.UserID,
		Scope:        tokRes.Scope,
		ConnectedAt:  now,
		AccessToken:  tokRes.AccessToken,
		RefreshToken: tokRes.RefreshToken,
		TokenExpiry:  now.Add(time.Duration(tokRes.ExpiresIn) * time.Second),
	}
	s.persistDataPortabilityConnection(r.Context(), w, conn)
	http.Redirect(w, r, frontendBase+"/history?dp=connected", http.StatusFound)
}

// StartDataPortabilitySync initiates a new Google Data Portability myactivity.youtube archive export.
func (s *Server) StartDataPortabilitySync(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if s.Google == nil || !s.Google.DataPortabilityEnabled {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": false,
			"state":   "unavailable",
			"reason":  "Google Data Portability API is not enabled on this deployment.",
		})
		return
	}
	conn, err := s.resolveDataPortabilityConnection(r, claims.UserID)
	if err != nil || conn == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled":   true,
			"connected": false,
			"state":     "not_connected",
			"reason":    "Separate Google Data Portability consent is required.",
		})
		return
	}
	accessTok, updated, tokErr := s.Google.EnsureValidDataPortabilityToken(r.Context(), conn)
	if tokErr != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled":         true,
			"connected":       true,
			"reconnectNeeded": true,
			"state":           "token_expired",
			"reason":          "Data Portability authorization expired or was revoked.",
		})
		return
	}
	if updated != nil {
		conn = updated
	}
	initRes, initErr := s.Google.InitiateYouTubeActivityArchive(r.Context(), accessTok)
	if initErr != nil {
		if errors.Is(initErr, auth.ErrYouTubeUnauthorized) || errors.Is(initErr, auth.ErrYouTubeForbiddenScope) {
			writeJSON(w, http.StatusOK, map[string]any{
				"enabled":         true,
				"connected":       true,
				"reconnectNeeded": true,
				"state":           "missing_scope",
				"reason":          initErr.Error(),
			})
			return
		}
		writeErr(w, http.StatusBadGateway, initErr.Error())
		return
	}
	conn.AccessType = initRes.AccessType
	conn.LastJobID = initRes.ArchiveJobID
	conn.LastJobState = "IN_PROGRESS"
	s.persistDataPortabilityConnection(r.Context(), w, *conn)

	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":      true,
		"connected":    true,
		"archiveJobId": initRes.ArchiveJobID,
		"accessType":   initRes.AccessType,
		"state":        "IN_PROGRESS",
	})
}

// GetDataPortabilityStatus polls a Data Portability archive job and, once COMPLETE, downloads
// and parses the official YouTube activity export into the user's account history store.
func (s *Server) GetDataPortabilityStatus(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	jobID := strings.TrimSpace(chi.URLParam(r, "jobId"))
	if jobID == "" {
		writeErr(w, http.StatusBadRequest, "jobId is required")
		return
	}
	conn, err := s.resolveDataPortabilityConnection(r, claims.UserID)
	if err != nil || conn == nil || s.Google == nil {
		writeErr(w, http.StatusNotFound, "no active Data Portability authorization found")
		return
	}
	accessTok, updated, tokErr := s.Google.EnsureValidDataPortabilityToken(r.Context(), conn)
	if tokErr != nil {
		writeErr(w, http.StatusUnauthorized, "Data Portability authorization expired")
		return
	}
	if updated != nil {
		conn = updated
	}
	jobState, stErr := s.Google.GetPortabilityArchiveState(r.Context(), accessTok, jobID)
	if stErr != nil {
		writeErr(w, http.StatusBadGateway, stErr.Error())
		return
	}
	conn.LastJobID = jobID
	conn.LastJobState = jobState.State
	if jobState.State != "COMPLETE" || len(jobState.URLs) == 0 {
		s.persistDataPortabilityConnection(r.Context(), w, *conn)
		writeJSON(w, http.StatusOK, map[string]any{
			"archiveJobId": jobID,
			"state":        jobState.State,
			"imported":     0,
		})
		return
	}

	ep, _ := s.recoveryStore()
	totalImported := 0
	totalSkipped := 0
	var returnedEntries []models.ImportedWatchHistoryEntry
	for _, signedURL := range jobState.URLs {
		tmp, tmpErr := os.CreateTemp("", "tubeplus-dp-*.zip")
		if tmpErr != nil {
			writeErr(w, http.StatusInternalServerError, "failed creating temporary archive file")
			return
		}
		tmpPath := tmp.Name()
		_ = tmp.Close()
		func() {
			defer func() { _ = os.Remove(tmpPath) }()
			if _, dlErr := s.Google.DownloadPortabilityArchive(r.Context(), signedURL, tmpPath); dlErr != nil {
				return
			}
			parsed, pErr := state.ParseGoogleTakeoutFileEvents(tmpPath, "portability-archive.zip")
			if pErr != nil || parsed == nil || len(parsed.Entries) == 0 {
				return
			}
			totalSkipped += parsed.SkippedCount
			for i := range parsed.Entries {
				parsed.Entries[i].Source = "google_data_portability"
			}
			if ep != nil {
				batchInputs := make([]models.RecoveryEventInput, 0, len(parsed.Entries))
				for _, e := range parsed.Entries {
					watchedISO := ""
					if !e.WatchedAt.IsZero() {
						watchedISO = e.WatchedAt.UTC().Format(time.RFC3339)
					}
					batchInputs = append(batchInputs, models.RecoveryEventInput{
						EventKey:           e.EventKey,
						VideoID:            e.VideoID,
						SourceID:           e.SourceID,
						Title:              e.Title,
						VideoURL:           e.VideoURL,
						ChannelName:        e.ChannelName,
						ChannelURL:         e.ChannelURL,
						ChannelID:          e.ChannelID,
						WatchedAt:          watchedISO,
						DateLabel:          e.DateLabel,
						Availability:       e.Availability,
						TimestampPrecision: e.TimestampPrecision,
					})
				}
				for start := 0; start < len(batchInputs); start += state.MaxRecoveryBatchSize {
					end := start + state.MaxRecoveryBatchSize
					if end > len(batchInputs) {
						end = len(batchInputs)
					}
					_, _ = ep.MergeImportedHistoryBatch(r.Context(), claims.UserID, models.HistoryRecoveryBatchRequest{
						RunID:      "dp_" + jobID,
						Source:     "google_data_portability",
						BatchIndex: start / state.MaxRecoveryBatchSize,
						IsFinal:    end == len(batchInputs),
						Entries:    batchInputs[start:end],
					})
				}
			}
			totalImported += len(parsed.Entries)
			if len(returnedEntries) < 2000 {
				rem := 2000 - len(returnedEntries)
				if rem > len(parsed.Entries) {
					rem = len(parsed.Entries)
				}
				returnedEntries = append(returnedEntries, parsed.Entries[:rem]...)
			}
		}()
	}

	now := time.Now().UTC()
	conn.LastSyncedAt = &now
	s.persistDataPortabilityConnection(r.Context(), w, *conn)
	s.invalidateUserHomeCache(claims.UserID)

	writeJSON(w, http.StatusOK, map[string]any{
		"archiveJobId": jobID,
		"state":        "COMPLETE",
		"imported":     totalImported,
		"skipped":      totalSkipped,
		"entries":      returnedEntries,
		"hasMore":      totalImported > len(returnedEntries),
	})
}

// DisconnectDataPortability resets the Data Portability authorization remotely when possible and clears local credentials.
func (s *Server) DisconnectDataPortability(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.UserID == "" {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	remoteRevoked := false
	if conn, err := s.resolveDataPortabilityConnection(r, claims.UserID); err == nil && conn != nil && s.Google != nil {
		if conn.AccessToken != "" {
			if s.Google.ResetDataPortabilityAuthorization(r.Context(), conn.AccessToken) == nil {
				remoteRevoked = true
			}
		}
		if !remoteRevoked {
			tok := conn.RefreshToken
			if tok == "" {
				tok = conn.AccessToken
			}
			if tok != "" && s.Google.RevokeToken(r.Context(), tok) == nil {
				remoteRevoked = true
			}
		}
	}
	if ep, ok := s.recoveryStore(); ok {
		_ = ep.DeleteDataPortabilityConnection(r.Context(), claims.UserID)
	}
	s.clearDataPortabilityCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "remoteRevoked": remoteRevoked})
}
