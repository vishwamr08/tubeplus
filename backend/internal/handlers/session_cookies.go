package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const ytConnCookieName = "tubeplus_yt_conn"
const ytSyncHeaderName = "X-TubePlus-YT-Token"

func (s *Server) encodeYouTubeConnectionToken(conn models.YouTubeConnection) string {
	if conn.UserID == "" || conn.ChannelID == "" {
		return ""
	}
	payload := ytCookiePayload{
		UserID:                conn.UserID,
		ChannelID:             conn.ChannelID,
		ChannelTitle:          conn.ChannelTitle,
		ChannelHandle:         conn.ChannelHandle,
		ThumbnailURL:          conn.ThumbnailURL,
		SubscriberCount:       conn.SubscriberCount,
		HiddenSubscriberCount: conn.HiddenSubscriberCount,
		ViewCount:             conn.ViewCount,
		VideoCount:            conn.VideoCount,
		UploadsPlaylistID:     conn.UploadsPlaylistID,
		LikesPlaylistID:       conn.LikesPlaylistID,
		Scope:                 conn.Scope,
		ConnectedAt:           conn.ConnectedAt,
		LastSyncedAt:          conn.LastSyncedAt,
		AccessToken:           conn.AccessToken,
		RefreshToken:          conn.RefreshToken,
		TokenExpiry:           conn.TokenExpiry,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return ""
	}
	key := auth.DeriveTokenKey(s.tokenEncryptionSecret())
	enc, err := auth.EncryptToken(key, string(raw))
	if err != nil {
		return ""
	}
	return enc
}

func (s *Server) decodeYouTubeConnectionToken(rawToken, expectedUserID string) (*models.YouTubeConnection, error) {
	if strings.TrimSpace(rawToken) == "" {
		return nil, auth.ErrNotFound
	}
	key := auth.DeriveTokenKey(s.tokenEncryptionSecret())
	plain, err := auth.DecryptToken(key, rawToken)
	if err != nil {
		return nil, auth.ErrNotFound
	}
	var payload ytCookiePayload
	if err := json.Unmarshal([]byte(plain), &payload); err != nil {
		return nil, auth.ErrNotFound
	}
	if payload.UserID != expectedUserID || payload.ChannelID == "" {
		return nil, auth.ErrNotFound
	}
	return &models.YouTubeConnection{
		UserID:                payload.UserID,
		ChannelID:             payload.ChannelID,
		ChannelTitle:          payload.ChannelTitle,
		ChannelHandle:         payload.ChannelHandle,
		ThumbnailURL:          payload.ThumbnailURL,
		SubscriberCount:       payload.SubscriberCount,
		HiddenSubscriberCount: payload.HiddenSubscriberCount,
		ViewCount:             payload.ViewCount,
		VideoCount:            payload.VideoCount,
		UploadsPlaylistID:     payload.UploadsPlaylistID,
		LikesPlaylistID:       payload.LikesPlaylistID,
		Scope:                 payload.Scope,
		ConnectedAt:           payload.ConnectedAt,
		LastSyncedAt:          payload.LastSyncedAt,
		AccessToken:           payload.AccessToken,
		RefreshToken:          payload.RefreshToken,
		TokenExpiry:           payload.TokenExpiry,
	}, nil
}

type ytCookiePayload struct {
	UserID                string     `json:"u"`
	ChannelID             string     `json:"c"`
	ChannelTitle          string     `json:"t"`
	ChannelHandle         string     `json:"h,omitempty"`
	ThumbnailURL          string     `json:"img,omitempty"`
	SubscriberCount       int64      `json:"sub,omitempty"`
	HiddenSubscriberCount bool       `json:"hsub,omitempty"`
	ViewCount             int64      `json:"vw,omitempty"`
	VideoCount            int64      `json:"vc,omitempty"`
	UploadsPlaylistID     string     `json:"up,omitempty"`
	LikesPlaylistID       string     `json:"lp,omitempty"`
	Scope                 string     `json:"sc,omitempty"`
	ConnectedAt           time.Time  `json:"ca"`
	LastSyncedAt          *time.Time `json:"ls,omitempty"`
	AccessToken           string     `json:"at,omitempty"`
	RefreshToken          string     `json:"rt,omitempty"`
	TokenExpiry           time.Time  `json:"te"`
}

func (s *Server) cookieSameSiteSecure() (http.SameSite, bool) {
	if s.Cfg != nil && s.Cfg.Env == "production" {
		return http.SameSiteNoneMode, true
	}
	return http.SameSiteLaxMode, false
}

func (s *Server) tokenEncryptionSecret() string {
	if s.Cfg == nil {
		return ""
	}
	if strings.TrimSpace(s.Cfg.TokenEncryptionKey) != "" {
		return s.Cfg.TokenEncryptionKey
	}
	return s.Cfg.JWTSecret
}

func (s *Server) issueUserJWT(u models.UserProfile) (string, error) {
	return auth.GenerateUserJWT(s.Cfg.JWTSecret, auth.Claims{
		UserID:       u.ID,
		Username:     u.Username,
		Email:        u.Email,
		Role:         u.Role,
		DisplayName:  u.DisplayName,
		AvatarURL:    u.AvatarURL,
		GoogleSub:    u.GoogleSub,
		AuthProvider: u.AuthProvider,
	}, s.Cfg.JWTTTL)
}

func profileFromClaims(c auth.Claims) models.UserProfile {
	displayName := c.DisplayName
	if strings.TrimSpace(displayName) == "" {
		displayName = c.Username
	}
	provider := c.AuthProvider
	if strings.TrimSpace(provider) == "" {
		if c.GoogleSub != "" {
			provider = "google"
		} else {
			provider = "local"
		}
	}
	return models.UserProfile{
		ID:           c.UserID,
		Username:     c.Username,
		Email:        c.Email,
		DisplayName:  displayName,
		AvatarURL:    c.AvatarURL,
		Role:         c.Role,
		GoogleSub:    c.GoogleSub,
		AuthProvider: provider,
		CreatedAt:    time.Now().UTC(),
	}
}

func (s *Server) setYouTubeConnectionCookie(w http.ResponseWriter, conn models.YouTubeConnection) {
	if w == nil || conn.UserID == "" || conn.ChannelID == "" {
		return
	}
	enc := s.encodeYouTubeConnectionToken(conn)
	if enc == "" {
		return
	}
	w.Header().Set(ytSyncHeaderName, enc)
	sameSite, secure := s.cookieSameSiteSecure()
	http.SetCookie(w, &http.Cookie{
		Name:     ytConnCookieName,
		Value:    enc,
		Path:     "/",
		MaxAge:   30 * 86400,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
}

func (s *Server) clearYouTubeConnectionCookie(w http.ResponseWriter) {
	if w == nil {
		return
	}
	w.Header().Set(ytSyncHeaderName, "clear")
	sameSite, secure := s.cookieSameSiteSecure()
	http.SetCookie(w, &http.Cookie{
		Name:     ytConnCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
	})
}

func (s *Server) resolveYouTubeConnection(r *http.Request, userID string) (*models.YouTubeConnection, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, auth.ErrNotFound
	}
	ctx := context.Background()
	if r != nil {
		ctx = r.Context()
	}
	if s.Store != nil {
		if conn, err := s.Store.GetYouTubeConnection(ctx, userID); err == nil && conn != nil {
			return conn, nil
		}
	}
	if r == nil {
		return nil, auth.ErrNotFound
	}
	if hdrTok := strings.TrimSpace(r.Header.Get(ytSyncHeaderName)); hdrTok != "" {
		if conn, err := s.decodeYouTubeConnectionToken(hdrTok, userID); err == nil && conn != nil {
			if s.Store != nil {
				_ = s.Store.SaveYouTubeConnection(ctx, *conn)
			}
			return conn, nil
		}
	}
	c, err := r.Cookie(ytConnCookieName)
	if err != nil || strings.TrimSpace(c.Value) == "" {
		return nil, auth.ErrNotFound
	}
	conn, err := s.decodeYouTubeConnectionToken(c.Value, userID)
	if err != nil || conn == nil {
		return nil, auth.ErrNotFound
	}
	if s.Store != nil {
		_ = s.Store.SaveYouTubeConnection(ctx, *conn)
	}
	return conn, nil
}

func (s *Server) persistYouTubeConnection(ctx context.Context, w http.ResponseWriter, conn models.YouTubeConnection) {
	if s.Store != nil {
		_ = s.Store.SaveYouTubeConnection(ctx, conn)
	}
	s.setYouTubeConnectionCookie(w, conn)
}
