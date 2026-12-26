package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

type GoogleIDClaims struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
	Nonce         string `json:"nonce"`
	jwt.RegisteredClaims
}

type oauthPendingState struct {
	Purpose      string
	CodeVerifier string
	Nonce        string
	RedirectURI  string
	UserID       string
	FrontendBase string
	ExpiresAt    time.Time
}

type oneTimeSession struct {
	Token                 string
	User                  models.UserProfile
	YouTubeConn           *models.YouTubeConnection
	YouTubePermissionNote string
	ExpiresAt             time.Time
}

type inflightTokenRefresh struct {
	done chan struct{}
	res  *TokenExchangeResult
	err  error
}

type GoogleService struct {
	ClientID                   string
	ClientSecret               string
	AndroidClientID            string
	GoogleRedirectURI          string
	YouTubeRedirectURI         string
	DataPortabilityEnabled     bool
	DataPortabilityRedirectURI string
	DataPortabilityBaseURL     string
	AuthEndpoint               string
	TokenEndpoint              string
	RevocationEndpoint         string
	JWKSEndpoint               string
	YouTubeAPIURL              string
	YouTubeAPIBase             string
	HTTP                       *http.Client
	cache                      *cache.Cache
	logger                     *slog.Logger

	mu        sync.Mutex
	states    map[string]oauthPendingState
	otCodes   map[string]oneTimeSession
	jwksCache map[string]*rsa.PublicKey
	jwksExp   time.Time

	refreshMu       sync.Mutex
	refreshInflight map[string]*inflightTokenRefresh
}

func NewGoogleService(clientID, clientSecret, googleRedirectURI, youtubeRedirectURI string) *GoogleService {
	return &GoogleService{
		ClientID:               strings.TrimSpace(clientID),
		ClientSecret:           strings.TrimSpace(clientSecret),
		GoogleRedirectURI:      strings.TrimSpace(googleRedirectURI),
		YouTubeRedirectURI:     strings.TrimSpace(youtubeRedirectURI),
		AuthEndpoint:           "https://accounts.google.com/o/oauth2/v2/auth",
		TokenEndpoint:          "https://oauth2.googleapis.com/token",
		RevocationEndpoint:     "https://oauth2.googleapis.com/revoke",
		DataPortabilityBaseURL: "https://dataportability.googleapis.com/v1",
		JWKSEndpoint:           "https://www.googleapis.com/oauth2/v3/certs",
		YouTubeAPIURL:          "https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true",
		YouTubeAPIBase:         "https://www.googleapis.com/youtube/v3",
		HTTP: &http.Client{
			Timeout: 10 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        32,
				MaxIdleConnsPerHost: 16,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		states:          make(map[string]oauthPendingState),
		otCodes:         make(map[string]oneTimeSession),
		jwksCache:       make(map[string]*rsa.PublicKey),
		refreshInflight: make(map[string]*inflightTokenRefresh),
	}
}

func (g *GoogleService) SetCache(c *cache.Cache) {
	g.cache = c
}

func (g *GoogleService) SetLogger(l *slog.Logger) {
	g.logger = l
}

func (g *GoogleService) InvalidateUserCache(userID string) {
	if g.cache == nil || userID == "" {
		return
	}
	for _, prefix := range []string{"yt:act:", "yt:subs:", "yt:subfeed:", "yt:details:", "yt:liked:", "yt:homefy:"} {
		g.cache.DeletePrefix(prefix + userID)
	}
}

func (g *GoogleService) InvalidateUserHomeCache(userID string) {
	if g.cache == nil || userID == "" {
		return
	}
	g.cache.DeletePrefix("yt:homefy:" + userID)
}

func (g *GoogleService) SetAndroidClientID(id string) {
	g.AndroidClientID = strings.TrimSpace(id)
}

func (g *GoogleService) SetDataPortability(enabled bool, redirectURI string) {
	g.DataPortabilityEnabled = enabled
	g.DataPortabilityRedirectURI = strings.TrimRight(strings.TrimSpace(redirectURI), "/")
}

// ListGrantedScopes splits a space-delimited OAuth scope string into deduplicated clean entries.
func ListGrantedScopes(scope string) []string {
	parts := strings.Fields(strings.TrimSpace(scope))
	if len(parts) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(parts))
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

// RevokeToken calls Google's official OAuth 2.0 revocation endpoint so the user's grant is invalidated remotely.
func (g *GoogleService) RevokeToken(ctx context.Context, token string) error {
	tok := strings.TrimSpace(token)
	if tok == "" {
		return errors.New("empty token")
	}
	endpoint := strings.TrimSpace(g.RevocationEndpoint)
	if endpoint == "" {
		endpoint = "https://oauth2.googleapis.com/revoke"
	}
	form := url.Values{}
	form.Set("token", tok)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("google token revocation returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func (g *GoogleService) Enabled() bool {
	return g.ClientID != "" && g.ClientSecret != ""
}

func randomURLToken(numBytes int) string {
	b := make([]byte, numBytes)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func pkceS256Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (g *GoogleService) CreateGoogleSignInURL(frontendBase string) (string, string, error) {
	return g.CreateGoogleSignInURLWithRedirect(frontendBase, "")
}

func (g *GoogleService) CreateGoogleSignInURLWithRedirect(frontendBase, overrideRedirectURI string) (string, string, error) {
	if !g.Enabled() {
		return "", "", errors.New("Google OAuth is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)")
	}
	redirectURI := strings.TrimRight(strings.TrimSpace(overrideRedirectURI), "/")
	if redirectURI == "" {
		redirectURI = strings.TrimRight(strings.TrimSpace(g.GoogleRedirectURI), "/")
	}
	if redirectURI == "" {
		return "", "", errors.New("Google OAuth redirect URI is not configured")
	}
	state := randomURLToken(24)
	verifier := randomURLToken(32)
	nonce := randomURLToken(16)
	g.saveState(state, oauthPendingState{
		Purpose:      "google_login",
		CodeVerifier: verifier,
		Nonce:        nonce,
		RedirectURI:  redirectURI,
		FrontendBase: frontendBase,
		ExpiresAt:    time.Now().Add(10 * time.Minute),
	})

	q := url.Values{}
	q.Set("client_id", g.ClientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile https://www.googleapis.com/auth/youtube.readonly")
	q.Set("access_type", "offline")
	q.Set("include_granted_scopes", "true")
	q.Set("state", state)
	q.Set("nonce", nonce)
	q.Set("code_challenge", pkceS256Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	q.Set("prompt", "select_account consent")
	return g.AuthEndpoint + "?" + q.Encode(), state, nil
}

func (g *GoogleService) CreateYouTubeConnectURL(userID, frontendBase string) (string, string, error) {
	return g.CreateYouTubeConnectURLWithRedirect(userID, frontendBase, "")
}

func (g *GoogleService) CreateYouTubeConnectURLWithRedirect(userID, frontendBase, overrideRedirectURI string) (string, string, error) {
	if !g.Enabled() {
		return "", "", errors.New("Google OAuth is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)")
	}
	if userID == "" {
		return "", "", errors.New("authenticated user required")
	}
	redirectURI := strings.TrimRight(strings.TrimSpace(overrideRedirectURI), "/")
	if redirectURI == "" {
		redirectURI = strings.TrimRight(strings.TrimSpace(g.YouTubeRedirectURI), "/")
	}
	if redirectURI == "" {
		redirectURI = strings.TrimRight(strings.TrimSpace(g.GoogleRedirectURI), "/")
	}
	state := randomURLToken(24)
	verifier := randomURLToken(32)
	g.saveState(state, oauthPendingState{
		Purpose:      "youtube_connect",
		CodeVerifier: verifier,
		RedirectURI:  redirectURI,
		UserID:       userID,
		FrontendBase: frontendBase,
		ExpiresAt:    time.Now().Add(10 * time.Minute),
	})

	q := url.Values{}
	q.Set("client_id", g.ClientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "https://www.googleapis.com/auth/youtube.readonly")
	q.Set("access_type", "offline")
	q.Set("state", state)
	q.Set("code_challenge", pkceS256Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	q.Set("prompt", "select_account consent")
	return g.AuthEndpoint + "?" + q.Encode(), state, nil
}

func (g *GoogleService) saveState(state string, entry oauthPendingState) {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	for k, v := range g.states {
		if now.After(v.ExpiresAt) {
			delete(g.states, k)
		}
	}
	g.states[state] = entry
}

func (g *GoogleService) PeekStateFrontendBase(state string) string {
	if state == "" {
		return ""
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if entry, ok := g.states[state]; ok {
		return entry.FrontendBase
	}
	return ""
}

func (g *GoogleService) PeekStatePurpose(state string) string {
	if state == "" {
		return ""
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if entry, ok := g.states[state]; ok {
		return entry.Purpose
	}
	return ""
}

func (g *GoogleService) ConsumeState(state, expectedPurpose string) (oauthPendingState, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	entry, ok := g.states[state]
	if !ok {
		return oauthPendingState{}, errors.New("invalid or expired OAuth state")
	}
	delete(g.states, state)
	if time.Now().After(entry.ExpiresAt) {
		return oauthPendingState{}, errors.New("expired OAuth state")
	}
	if entry.Purpose != expectedPurpose {
		return oauthPendingState{}, errors.New("OAuth state purpose mismatch")
	}
	return entry, nil
}

func (g *GoogleService) CreateOneTimeCode(token string, user models.UserProfile) string {
	return g.CreateOneTimeCodeWithYouTube(token, user, nil, "")
}

func (g *GoogleService) CreateOneTimeCodeWithYouTube(token string, user models.UserProfile, ytConn *models.YouTubeConnection, ytNote string) string {
	code := randomURLToken(24)
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	for k, v := range g.otCodes {
		if now.After(v.ExpiresAt) {
			delete(g.otCodes, k)
		}
	}
	var connCopy *models.YouTubeConnection
	if ytConn != nil {
		c := *ytConn
		connCopy = &c
	}
	g.otCodes[code] = oneTimeSession{
		Token:                 token,
		User:                  user,
		YouTubeConn:           connCopy,
		YouTubePermissionNote: ytNote,
		ExpiresAt:             now.Add(2 * time.Minute),
	}
	return code
}

func (g *GoogleService) ConsumeOneTimeCode(code string) (string, models.UserProfile, error) {
	tok, user, _, _, err := g.ConsumeOneTimeCodeFull(code)
	return tok, user, err
}

func (g *GoogleService) ConsumeOneTimeCodeFull(code string) (string, models.UserProfile, *models.YouTubeConnection, string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	sess, ok := g.otCodes[code]
	if !ok {
		return "", models.UserProfile{}, nil, "", errors.New("invalid or expired session exchange code")
	}
	delete(g.otCodes, code)
	if time.Now().After(sess.ExpiresAt) {
		return "", models.UserProfile{}, nil, "", errors.New("session exchange code expired")
	}
	return sess.Token, sess.User, sess.YouTubeConn, sess.YouTubePermissionNote, nil
}

type TokenExchangeResult struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Scope        string `json:"scope"`
	IDToken      string `json:"id_token"`
	TokenType    string `json:"token_type"`
}

func (g *GoogleService) ExchangeCode(ctx context.Context, code, codeVerifier, redirectURI string) (*TokenExchangeResult, error) {
	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", g.ClientID)
	form.Set("client_secret", g.ClientSecret)
	if redirectURI != "" {
		form.Set("redirect_uri", redirectURI)
	}
	form.Set("grant_type", "authorization_code")
	if codeVerifier != "" {
		form.Set("code_verifier", codeVerifier)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.TokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		var gErr struct {
			Error       string `json:"error"`
			Description string `json:"error_description"`
		}
		if json.Unmarshal(errBody, &gErr) == nil && gErr.Error != "" {
			return nil, fmt.Errorf("google token exchange failed (%d): %s", resp.StatusCode, gErr.Error)
		}
		return nil, fmt.Errorf("google token exchange failed (%d)", resp.StatusCode)
	}
	var res TokenExchangeResult
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (g *GoogleService) VerifyGoogleIDToken(ctx context.Context, idToken string) (*GoogleIDClaims, error) {
	if g.ClientID == "" && g.AndroidClientID == "" {
		return nil, errors.New("GOOGLE_CLIENT_ID not configured")
	}
	var allowedAud []string
	if g.ClientID != "" {
		allowedAud = append(allowedAud, g.ClientID)
	}
	if g.AndroidClientID != "" && g.AndroidClientID != g.ClientID {
		allowedAud = append(allowedAud, g.AndroidClientID)
	}
	tok, err := jwt.ParseWithClaims(idToken, &GoogleIDClaims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodRSA); !ok {
			return nil, fmt.Errorf("unexpected Google ID token signing method: %v", t.Header["alg"])
		}
		kid, _ := t.Header["kid"].(string)
		if kid == "" {
			return nil, errors.New("missing kid header in Google ID token")
		}
		return g.getPublicKey(ctx, kid)
	}, jwt.WithExpirationRequired())
	if err != nil {
		return nil, fmt.Errorf("google ID token verification failed: %w", err)
	}
	claims, ok := tok.Claims.(*GoogleIDClaims)
	if !ok || !tok.Valid {
		return nil, errors.New("invalid Google ID token claims")
	}
	audMatch := false
	for _, allowed := range allowedAud {
		for _, actual := range claims.Audience {
			if actual == allowed {
				audMatch = true
				break
			}
		}
	}
	if !audMatch {
		return nil, errors.New("Google ID token audience mismatch")
	}
	if claims.Issuer != "https://accounts.google.com" && claims.Issuer != "accounts.google.com" {
		return nil, fmt.Errorf("untrusted Google issuer: %s", claims.Issuer)
	}
	if claims.Sub == "" || claims.Email == "" || !claims.EmailVerified {
		return nil, errors.New("Google account must have a verified email address")
	}
	return claims, nil
}

func (g *GoogleService) getPublicKey(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	g.mu.Lock()
	if time.Now().Before(g.jwksExp) {
		if key, ok := g.jwksCache[kid]; ok {
			g.mu.Unlock()
			return key, nil
		}
	}
	g.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.JWKSEndpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("failed fetching Google JWKS (%d)", resp.StatusCode)
	}
	var jwks struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			Alg string `json:"alg"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&jwks); err != nil {
		return nil, err
	}
	parsed := make(map[string]*rsa.PublicKey)
	for _, k := range jwks.Keys {
		if k.Kty != "RSA" || k.N == "" || k.E == "" {
			continue
		}
		nb, errN := base64.RawURLEncoding.DecodeString(k.N)
		eb, errE := base64.RawURLEncoding.DecodeString(k.E)
		if errN != nil || errE != nil {
			continue
		}
		var eInt int
		for _, b := range eb {
			eInt = eInt<<8 + int(b)
		}
		parsed[k.Kid] = &rsa.PublicKey{
			N: new(big.Int).SetBytes(nb),
			E: eInt,
		}
	}

	g.mu.Lock()
	g.jwksCache = parsed
	g.jwksExp = time.Now().Add(1 * time.Hour)
	key, ok := g.jwksCache[kid]
	g.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("Google JWKS key %q not found", kid)
	}
	return key, nil
}

// ResolveOrLinkUser finds an existing TubePlus account by Google Sub or verified Email (linking without duplicates), or creates a new deterministic stateless user.
func ResolveOrLinkUser(ctx context.Context, store state.Store, claims *GoogleIDClaims) (*models.UserProfile, error) {
	if u, err := store.GetUserByGoogleSub(ctx, claims.Sub); err == nil {
		return u, nil
	}
	if existing, err := store.GetUserByEmail(ctx, claims.Email); err == nil {
		return store.LinkGoogleAccount(ctx, existing.ID, claims.Sub, claims.Picture, claims.Name)
	}

	baseUser := strings.Split(strings.ToLower(claims.Email), "@")[0]
	baseUser = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' {
			return r
		}
		return '_'
	}, baseUser)
	if baseUser == "" {
		baseUser = "user"
	}
	deterministicID := uuid.NewSHA1(uuid.NameSpaceOID, []byte("tubeplus:google:"+claims.Sub)).String()
	username := fmt.Sprintf("%s_%s", baseUser, deterministicID[:4])
	display := strings.TrimSpace(claims.Name)
	if display == "" {
		display = baseUser
	}
	user := models.UserProfile{
		ID:           deterministicID,
		Username:     username,
		Email:        strings.ToLower(claims.Email),
		DisplayName:  display,
		AvatarURL:    claims.Picture,
		Role:         "user",
		GoogleSub:    claims.Sub,
		AuthProvider: "google",
		CreatedAt:    time.Now().UTC(),
	}
	if err := store.CreateUser(ctx, user); err != nil {
		return nil, err
	}
	return &user, nil
}

// FetchAuthorizedYouTubeChannel fetches the authenticated user's own YouTube channel using youtube.readonly scope.
func (g *GoogleService) FetchAuthorizedYouTubeChannel(ctx context.Context, userID string, tok *TokenExchangeResult) (*models.YouTubeConnection, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.YouTubeAPIURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("youtube channels mine=true failed (%d)", resp.StatusCode)
	}
	var payload struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				CustomURL   string `json:"customUrl"`
				Thumbnails  struct {
					High    struct{ URL string } `json:"high"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			Statistics struct {
				SubscriberCount       string `json:"subscriberCount"`
				HiddenSubscriberCount bool   `json:"hiddenSubscriberCount"`
				ViewCount             string `json:"viewCount"`
				VideoCount            string `json:"videoCount"`
			} `json:"statistics"`
			ContentDetails struct {
				RelatedPlaylists struct {
					Uploads string `json:"uploads"`
					Likes   string `json:"likes"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	if len(payload.Items) == 0 {
		return nil, errors.New("no YouTube channel found on this Google account")
	}
	ch := payload.Items[0]
	var subs int64
	if !ch.Statistics.HiddenSubscriberCount {
		subs, _ = strconv.ParseInt(ch.Statistics.SubscriberCount, 10, 64)
	}
	views, _ := strconv.ParseInt(ch.Statistics.ViewCount, 10, 64)
	vids, _ := strconv.ParseInt(ch.Statistics.VideoCount, 10, 64)
	thumb := ch.Snippet.Thumbnails.High.URL
	if thumb == "" {
		thumb = ch.Snippet.Thumbnails.Default.URL
	}
	var available []models.Channel
	if len(payload.Items) > 1 {
		for _, item := range payload.Items {
			avThumb := item.Snippet.Thumbnails.High.URL
			if avThumb == "" {
				avThumb = item.Snippet.Thumbnails.Default.URL
			}
			var avSubs int64
			if !item.Statistics.HiddenSubscriberCount {
				avSubs, _ = strconv.ParseInt(item.Statistics.SubscriberCount, 10, 64)
			}
			avVids, _ := strconv.ParseInt(item.Statistics.VideoCount, 10, 64)
			available = append(available, models.Channel{
				ID:               "yt_" + item.ID,
				SourceType:       models.SourceYouTube,
				SourceID:         item.ID,
				Name:             item.Snippet.Title,
				Handle:           item.Snippet.CustomURL,
				Description:      item.Snippet.Description,
				AvatarURL:        avThumb,
				SubscribersCount: avSubs,
				VideosCount:      avVids,
			})
		}
	}
	now := time.Now().UTC()
	expiry := now.Add(time.Duration(tok.ExpiresIn) * time.Second)
	return &models.YouTubeConnection{
		UserID:                userID,
		ChannelID:             ch.ID,
		ChannelTitle:          ch.Snippet.Title,
		ChannelHandle:         ch.Snippet.CustomURL,
		Description:           ch.Snippet.Description,
		ThumbnailURL:          thumb,
		SubscriberCount:       subs,
		HiddenSubscriberCount: ch.Statistics.HiddenSubscriberCount,
		ViewCount:             views,
		VideoCount:            vids,
		UploadsPlaylistID:     ch.ContentDetails.RelatedPlaylists.Uploads,
		LikesPlaylistID:       ch.ContentDetails.RelatedPlaylists.Likes,
		AvailableChannels:     available,
		LastSyncedAt:          &now,
		Scope:                 tok.Scope,
		ConnectedAt:           now,
		AccessToken:           tok.AccessToken,
		RefreshToken:          tok.RefreshToken,
		TokenExpiry:           expiry,
	}, nil
}

// SelectYouTubeChannel switches the active channel among the channels exposed by the authorized Google OAuth token.
func (g *GoogleService) SelectYouTubeChannel(ctx context.Context, conn *models.YouTubeConnection, targetChannelID string) (*models.YouTubeConnection, error) {
	if conn == nil {
		return nil, ErrYouTubeUnauthorized
	}
	rawID := strings.TrimPrefix(strings.TrimSpace(targetChannelID), "yt_")
	if rawID == "" {
		return nil, errors.New("channelId is required")
	}
	accessTok, updatedConn, err := g.EnsureValidAccessToken(ctx, conn)
	if err != nil {
		return nil, err
	}
	if updatedConn != nil {
		conn = updatedConn
	}
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	var chResp struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				CustomURL   string `json:"customUrl"`
				Thumbnails  struct {
					High    struct{ URL string } `json:"high"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			Statistics struct {
				SubscriberCount       string `json:"subscriberCount"`
				HiddenSubscriberCount bool   `json:"hiddenSubscriberCount"`
				ViewCount             string `json:"viewCount"`
				VideoCount            string `json:"videoCount"`
			} `json:"statistics"`
			ContentDetails struct {
				RelatedPlaylists struct {
					Uploads string `json:"uploads"`
					Likes   string `json:"likes"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if _, err := g.ytGetJSON(ctx, accessTok, base+"/channels?part=snippet,contentDetails,statistics&mine=true", &chResp); err != nil {
		return nil, err
	}
	for _, ch := range chResp.Items {
		if ch.ID != rawID {
			continue
		}
		var subs int64
		if !ch.Statistics.HiddenSubscriberCount {
			subs, _ = strconv.ParseInt(ch.Statistics.SubscriberCount, 10, 64)
		}
		views, _ := strconv.ParseInt(ch.Statistics.ViewCount, 10, 64)
		vids, _ := strconv.ParseInt(ch.Statistics.VideoCount, 10, 64)
		thumb := ch.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = ch.Snippet.Thumbnails.Default.URL
		}
		now := time.Now().UTC()
		cpy := *conn
		cpy.ChannelID = ch.ID
		cpy.ChannelTitle = ch.Snippet.Title
		cpy.ChannelHandle = ch.Snippet.CustomURL
		cpy.Description = ch.Snippet.Description
		if thumb != "" {
			cpy.ThumbnailURL = thumb
		}
		cpy.SubscriberCount = subs
		cpy.HiddenSubscriberCount = ch.Statistics.HiddenSubscriberCount
		cpy.ViewCount = views
		cpy.VideoCount = vids
		cpy.UploadsPlaylistID = ch.ContentDetails.RelatedPlaylists.Uploads
		cpy.LikesPlaylistID = ch.ContentDetails.RelatedPlaylists.Likes
		cpy.LastSyncedAt = &now
		return &cpy, nil
	}
	return nil, errors.New("requested YouTube channel is not authorized on this Google account")
}

// RefreshYouTubeToken refreshes an expired access token using the stored Google OAuth refresh_token.
func (g *GoogleService) RefreshYouTubeToken(ctx context.Context, refreshToken string) (*TokenExchangeResult, error) {
	if !g.Enabled() {
		return nil, errors.New("Google OAuth is not configured")
	}
	if strings.TrimSpace(refreshToken) == "" {
		return nil, errors.New("missing refresh token; please reconnect your YouTube account")
	}
	form := url.Values{}
	form.Set("client_id", g.ClientID)
	form.Set("client_secret", g.ClientSecret)
	form.Set("refresh_token", refreshToken)
	form.Set("grant_type", "refresh_token")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.TokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, errors.New("Google token refresh request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("YouTube OAuth token refresh failed (%d); reconnect required", resp.StatusCode)
	}
	var res TokenExchangeResult
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return nil, err
	}
	if res.RefreshToken == "" {
		res.RefreshToken = refreshToken
	}
	return &res, nil
}

func (g *GoogleService) ytGetJSON(ctx context.Context, accessToken, endpoint string, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return resp.StatusCode, fmt.Errorf("youtube API HTTP %d", resp.StatusCode)
	}
	return resp.StatusCode, json.NewDecoder(resp.Body).Decode(out)
}

// FetchAuthorizedYouTubeDetails loads channel stats, uploads, playlists, and subscriptions using youtube.readonly scope.
func (g *GoogleService) FetchAuthorizedYouTubeDetails(ctx context.Context, conn *models.YouTubeConnection) (*models.YouTubeAccountDetails, *models.YouTubeConnection, error) {
	return g.FetchAuthorizedYouTubeDetailsWithRefresh(ctx, conn, false)
}

// FetchAuthorizedYouTubeDetailsWithRefresh loads channel stats, uploads, paginated playlists, and subscriptions concurrently.
func (g *GoogleService) FetchAuthorizedYouTubeDetailsWithRefresh(ctx context.Context, conn *models.YouTubeConnection, forceRefresh bool) (*models.YouTubeAccountDetails, *models.YouTubeConnection, error) {
	if conn == nil {
		return &models.YouTubeAccountDetails{Connected: false}, nil, nil
	}
	if !HasYouTubeReadScope(conn.Scope) {
		return &models.YouTubeAccountDetails{
			Connected:       true,
			Channel:         conn,
			Videos:          []models.Video{},
			Playlists:       []models.Playlist{},
			Subscriptions:   []models.Channel{},
			MissingScope:    true,
			ReconnectNeeded: true,
			PermissionNotes: []string{"Read-only YouTube permission (youtube.readonly) was not granted during Google sign-in. Re-authorize to sync your playlists, liked videos, and subscriptions."},
			SyncStatus: map[string]models.AccountSyncCategoryStatus{
				"subscriptions": {Status: "missing_scope", Message: "Requires read-only channel access"},
				"playlists":     {Status: "missing_scope", Message: "Requires read-only channel access"},
				"likedVideos":   {Status: "missing_scope", Message: "Requires read-only channel access"},
				"watchHistory":  {Status: "local_only", Message: "Tracked across your TubePlus sessions"},
				"savedVideos":   {Status: "local_only", Message: "Saved across your TubePlus sessions"},
			},
		}, nil, nil
	}

	detailsCacheKey := "yt:details:" + conn.UserID + ":" + conn.ChannelID
	if !forceRefresh && g.cache != nil && conn.UserID != "" {
		if cached, ok := g.cache.Get(detailsCacheKey); ok {
			if det, ok := cached.(models.YouTubeAccountDetails); ok {
				cp := det
				return &cp, nil, nil
			}
		}
	}

	accessTok, updatedConn, tokErr := g.EnsureValidAccessToken(ctx, conn)
	if tokErr != nil {
		return &models.YouTubeAccountDetails{
			Connected:       true,
			Channel:         conn,
			Videos:          []models.Video{},
			Playlists:       []models.Playlist{},
			Subscriptions:   []models.Channel{},
			PermissionNotes: []string{"Your Google session token expired or was revoked. Sign in again to refresh synced data."},
			ReconnectNeeded: true,
		}, nil, nil
	}
	if updatedConn != nil {
		conn = updatedConn
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	nowSync := time.Now().UTC()
	details := &models.YouTubeAccountDetails{
		Connected:     true,
		Channel:       conn,
		Videos:        []models.Video{},
		LikedVideos:   []models.Video{},
		Playlists:     []models.Playlist{},
		Subscriptions: []models.Channel{},
		LastSyncedAt:  &nowSync,
		SyncStatus: map[string]models.AccountSyncCategoryStatus{
			"watchHistory": {Status: "unavailable", Message: "Google deprecated YouTube Data API v3 watchHistory (HL) in 2016. Private watch history is not exposed by youtube.readonly; TubePlus tracks in-app playback locally and checks authorized Data Portability / fallback imports."},
			"savedVideos":  {Status: "unavailable", Message: "YouTube Data API v3 restricts external access to private Watch Later (WL); TubePlus maintains your Watch Later list across sessions."},
		},
	}

	// 1. Refresh channels.list?part=snippet,contentDetails,statistics&mine=true
	var chResp struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				CustomURL   string `json:"customUrl"`
				Thumbnails  struct {
					High    struct{ URL string } `json:"high"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			Statistics struct {
				SubscriberCount       string `json:"subscriberCount"`
				HiddenSubscriberCount bool   `json:"hiddenSubscriberCount"`
				ViewCount             string `json:"viewCount"`
				VideoCount            string `json:"videoCount"`
			} `json:"statistics"`
			ContentDetails struct {
				RelatedPlaylists struct {
					Uploads      string `json:"uploads"`
					Likes        string `json:"likes"`
					WatchLater   string `json:"watchLater"`
					WatchHistory string `json:"watchHistory"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	status, err := g.ytGetJSON(ctx, accessTok, base+"/channels?part=snippet,contentDetails,statistics&mine=true", &chResp)
	if status == 401 {
		details.ReconnectNeeded = true
		details.PermissionNotes = append(details.PermissionNotes, "Authorization expired or revoked (HTTP 401). Please sign in with Google again.")
		return details, updatedConn, nil
	}
	uploadsPlaylistID := conn.UploadsPlaylistID
	var watchHistoryPL, watchLaterPL string
	if err == nil && len(chResp.Items) > 0 {
		ch := chResp.Items[0]
		for _, candidate := range chResp.Items {
			if conn.ChannelID != "" && candidate.ID == conn.ChannelID {
				ch = candidate
				break
			}
		}
		var subs int64
		if !ch.Statistics.HiddenSubscriberCount {
			subs, _ = strconv.ParseInt(ch.Statistics.SubscriberCount, 10, 64)
		}
		views, _ := strconv.ParseInt(ch.Statistics.ViewCount, 10, 64)
		vids, _ := strconv.ParseInt(ch.Statistics.VideoCount, 10, 64)
		thumb := ch.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = ch.Snippet.Thumbnails.Default.URL
		}
		cpy := *conn
		cpy.ChannelID = ch.ID
		cpy.ChannelTitle = ch.Snippet.Title
		cpy.ChannelHandle = ch.Snippet.CustomURL
		cpy.Description = ch.Snippet.Description
		if thumb != "" {
			cpy.ThumbnailURL = thumb
		}
		cpy.SubscriberCount = subs
		cpy.HiddenSubscriberCount = ch.Statistics.HiddenSubscriberCount
		cpy.ViewCount = views
		cpy.VideoCount = vids
		if ch.ContentDetails.RelatedPlaylists.Uploads != "" {
			cpy.UploadsPlaylistID = ch.ContentDetails.RelatedPlaylists.Uploads
			uploadsPlaylistID = ch.ContentDetails.RelatedPlaylists.Uploads
		}
		if ch.ContentDetails.RelatedPlaylists.Likes != "" {
			cpy.LikesPlaylistID = ch.ContentDetails.RelatedPlaylists.Likes
		}
		watchHistoryPL = strings.TrimSpace(ch.ContentDetails.RelatedPlaylists.WatchHistory)
		watchLaterPL = strings.TrimSpace(ch.ContentDetails.RelatedPlaylists.WatchLater)
		now := time.Now().UTC()
		cpy.LastSyncedAt = &now
		updatedConn = &cpy
		details.Channel = &cpy
		details.LastSyncedAt = &now
		details.SyncStatus["profile"] = models.AccountSyncCategoryStatus{
			Status:  "synced",
			Count:   1,
			Message: "Channel & profile metadata synced via YouTube Data API v3.",
		}
	} else if err == nil && len(chResp.Items) == 0 {
		details.PermissionNotes = append(details.PermissionNotes, "This Google account does not have an active channel.")
		details.SyncStatus["profile"] = models.AccountSyncCategoryStatus{
			Status:  "unavailable",
			Message: "No active YouTube channel found on this Google account.",
		}
	}

	var mu sync.Mutex
	var wg sync.WaitGroup

	// 2. Fetch uploaded videos via playlistItems.list on uploads playlist (+ shared mapVideoItems enrichment)
	if uploadsPlaylistID != "" {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var piResp struct {
				Items []struct {
					Snippet struct {
						ResourceID struct {
							VideoID string `json:"videoId"`
						} `json:"resourceId"`
					} `json:"snippet"`
				} `json:"items"`
			}
			if st, pErr := g.ytGetJSON(ctx, accessTok, base+"/playlistItems?part=snippet&maxResults=20&playlistId="+url.QueryEscape(uploadsPlaylistID), &piResp); pErr == nil {
				ids := make([]string, 0, len(piResp.Items))
				for _, it := range piResp.Items {
					if it.Snippet.ResourceID.VideoID != "" {
						ids = append(ids, it.Snippet.ResourceID.VideoID)
					}
				}
				if len(ids) > 0 {
					if vids, vErr := g.enrichVideosInternal(ctx, accessTok, ids, nil, nil, "Your upload", false, false); vErr == nil && len(vids) > 0 {
						mu.Lock()
						details.Videos = vids
						details.SyncStatus["uploads"] = models.AccountSyncCategoryStatus{
							Status: "synced",
							Count:  len(vids),
						}
						mu.Unlock()
						return
					}
				}
				mu.Lock()
				details.SyncStatus["uploads"] = models.AccountSyncCategoryStatus{
					Status: "synced",
					Count:  0,
				}
				mu.Unlock()
			} else if st == 403 {
				mu.Lock()
				details.PermissionNotes = append(details.PermissionNotes, "Permissions prevented reading uploaded videos.")
				details.SyncStatus["uploads"] = models.AccountSyncCategoryStatus{
					Status:  "missing_scope",
					Message: "Permissions prevented reading uploaded videos.",
				}
				mu.Unlock()
			}
		}()
	} else {
		details.SyncStatus["uploads"] = models.AccountSyncCategoryStatus{
			Status:  "unavailable",
			Message: "No uploads playlist available for this channel.",
		}
	}

	// 3. Fetch user's playlists via paginated playlists.list?mine=true (up to 5 pages x 50 = 250)
	wg.Add(1)
	go func() {
		defer wg.Done()
		var allPls []models.Playlist
		seenPl := make(map[string]bool)
		plPageTok := ""
		var plStatus int
		var plErr error
		for pg := 0; pg < 5; pg++ {
			var plResp struct {
				NextPageToken string `json:"nextPageToken"`
				Items         []struct {
					ID      string `json:"id"`
					Snippet struct {
						Title       string `json:"title"`
						Description string `json:"description"`
						PublishedAt string `json:"publishedAt"`
						Thumbnails  struct {
							High   struct{ URL string } `json:"high"`
							Medium struct{ URL string } `json:"medium"`
						} `json:"thumbnails"`
					} `json:"snippet"`
					ContentDetails struct {
						ItemCount int `json:"itemCount"`
					} `json:"contentDetails"`
				} `json:"items"`
			}
			ep := base + "/playlists?part=snippet,contentDetails&mine=true&maxResults=50"
			if plPageTok != "" {
				ep += "&pageToken=" + url.QueryEscape(plPageTok)
			}
			st, pErr := g.ytGetJSON(ctx, accessTok, ep, &plResp)
			if pErr != nil {
				plStatus = st
				plErr = pErr
				break
			}
			for _, it := range plResp.Items {
				if it.ID == "" || seenPl[it.ID] {
					continue
				}
				seenPl[it.ID] = true
				thumb := it.Snippet.Thumbnails.High.URL
				if thumb == "" {
					thumb = it.Snippet.Thumbnails.Medium.URL
				}
				pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
				allPls = append(allPls, models.Playlist{
					ID:           "ytpl_" + it.ID,
					UserID:       conn.UserID,
					Title:        it.Snippet.Title,
					Description:  it.Snippet.Description,
					IsPublic:     true,
					ThumbnailURL: thumb,
					ItemCount:    it.ContentDetails.ItemCount,
					CreatedAt:    pub,
					UpdatedAt:    pub,
				})
			}
			if plResp.NextPageToken == "" || plResp.NextPageToken == plPageTok {
				break
			}
			plPageTok = plResp.NextPageToken
		}
		mu.Lock()
		if len(allPls) > 0 || plErr == nil {
			details.Playlists = allPls
			details.SyncStatus["playlists"] = models.AccountSyncCategoryStatus{
				Status: "synced",
				Count:  len(allPls),
			}
		} else if plStatus == 403 {
			details.PermissionNotes = append(details.PermissionNotes, "Account permissions prevented reading playlists.")
			details.SyncStatus["playlists"] = models.AccountSyncCategoryStatus{
				Status:  "missing_scope",
				Message: "Read-only permission required to load account playlists.",
			}
		} else {
			details.SyncStatus["playlists"] = models.AccountSyncCategoryStatus{
				Status:  "error",
				Message: "Unable to load account playlists right now.",
			}
		}
		mu.Unlock()
	}()

	// 4. Fetch all user's subscriptions via paginated subscriptions.list?mine=true&maxResults=50
	wg.Add(1)
	go func() {
		defer wg.Done()
		subPage, sErr := g.FetchAllYouTubeSubscriptions(ctx, accessTok, conn.UserID, "", "relevance", forceRefresh)
		mu.Lock()
		if sErr == nil && subPage != nil {
			details.Subscriptions = subPage.Channels
			details.SyncStatus["subscriptions"] = models.AccountSyncCategoryStatus{
				Status: "synced",
				Count:  len(subPage.Channels),
			}
		} else if sErr != nil && errors.Is(sErr, ErrYouTubeForbiddenScope) {
			details.PermissionNotes = append(details.PermissionNotes, "Account permissions prevented listing subscriptions.")
			details.SyncStatus["subscriptions"] = models.AccountSyncCategoryStatus{
				Status:  "missing_scope",
				Message: "Subscription listing requires read-only permission.",
			}
		} else if sErr != nil {
			details.SyncStatus["subscriptions"] = models.AccountSyncCategoryStatus{
				Status:  "error",
				Message: "Unable to load subscriptions right now.",
			}
		}
		mu.Unlock()
	}()

	// 5. Fetch initial page of liked videos so account details include liked videos & sync status
	wg.Add(1)
	go func() {
		defer wg.Done()
		activeConn := conn
		if updatedConn != nil {
			activeConn = updatedConn
		}
		likedRes, lErr := g.FetchYouTubeLikedVideos(ctx, activeConn, accessTok, "", 16, forceRefresh)
		mu.Lock()
		if lErr == nil && likedRes != nil && likedRes.ScopeOK {
			details.LikedVideos = likedRes.Items
			cnt := int(likedRes.Total)
			if cnt < len(likedRes.Items) {
				cnt = len(likedRes.Items)
			}
			details.SyncStatus["likedVideos"] = models.AccountSyncCategoryStatus{
				Status: "synced",
				Count:  cnt,
			}
		} else if likedRes != nil && !likedRes.ScopeOK {
			details.SyncStatus["likedVideos"] = models.AccountSyncCategoryStatus{
				Status:  "missing_scope",
				Message: likedRes.ErrorMessage,
			}
		} else if lErr != nil {
			details.SyncStatus["likedVideos"] = models.AccountSyncCategoryStatus{
				Status:  "error",
				Message: "Unable to load liked videos right now.",
			}
		}
		mu.Unlock()
	}()

	wg.Wait()

	// 6. Probe official YouTube Data API v3 relatedPlaylists.watchHistory & watchLater (WL) honestly.
	// Watch-history probing is gated by config.EnableYouTubeHistoryImport while deferred.
	if config.EnableYouTubeHistoryImport {
		if watchHistoryPL != "" {
			whVids, _, whSt, whErr := g.fetchOAuthPlaylistItems(ctx, accessTok, watchHistoryPL, "", 2, "YouTube Watch History API")
			if whErr == nil && len(whVids) > 0 {
				details.WatchHistory = whVids
				details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
					Status:  "synced",
					Count:   len(whVids),
					Message: fmt.Sprintf("Synced %d videos from YouTube Data API relatedPlaylists.watchHistory (%s).", len(whVids), watchHistoryPL),
				}
			} else {
				details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
					Status:  "unavailable",
					Message: fmt.Sprintf("YouTube Data API v3 deprecated watchHistory (%s, HTTP %d, 0 accessible items). Private YouTube watch history is not exposed via Data API v3.", watchHistoryPL, whSt),
				}
			}
		} else {
			details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
				Status:  "unavailable",
				Message: "Official YouTube Data API v3 returned no accessible relatedPlaylists.watchHistory items (deprecated in 2016; private YouTube watch history is not exposed via youtube.readonly).",
			}
		}
	} else {
		details.SyncStatus["watchHistory"] = models.AccountSyncCategoryStatus{
			Status:  "local_only",
			Message: "Tracked in TubePlus watch history.",
		}
	}

	probeWL := watchLaterPL
	if probeWL == "" {
		probeWL = "WL"
	}
	wlVids, _, wlSt, wlErr := g.fetchOAuthPlaylistItems(ctx, accessTok, probeWL, "", 2, "YouTube Watch Later")
	if wlErr == nil && len(wlVids) > 0 {
		details.WatchLater = wlVids
		details.SyncStatus["savedVideos"] = models.AccountSyncCategoryStatus{
			Status:  "synced",
			Count:   len(wlVids),
			Message: fmt.Sprintf("Synced %d Watch Later items via YouTube Data API v3.", len(wlVids)),
		}
	} else {
		details.SyncStatus["savedVideos"] = models.AccountSyncCategoryStatus{
			Status:  "unavailable",
			Message: fmt.Sprintf("YouTube Data API v3 restricts external reads of Watch Later (%s, HTTP %d); TubePlus maintains your Watch Later list across sessions.", probeWL, wlSt),
		}
	}

	if g.cache != nil && conn.UserID != "" {
		g.cache.Set(detailsCacheKey, *details, 3*time.Minute)
	}
	return details, updatedConn, nil
}

func (g *GoogleService) fetchOAuthPlaylistItems(
	ctx context.Context,
	accessTok string,
	playlistID string,
	startPageToken string,
	maxPages int,
	reason string,
) ([]models.Video, string, int, error) {
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	if maxPages <= 0 {
		maxPages = 1
	}
	var allIDs []string
	seenIDs := make(map[string]bool)
	publishedOverrides := make(map[string]time.Time)
	pageTok := strings.TrimSpace(startPageToken)
	nextPageToken := ""
	lastStatus := 0

	for pg := 0; pg < maxPages; pg++ {
		var piResp struct {
			NextPageToken string `json:"nextPageToken"`
			Items         []struct {
				Snippet struct {
					PublishedAt string `json:"publishedAt"`
					ResourceID  struct {
						VideoID string `json:"videoId"`
					} `json:"resourceId"`
				} `json:"snippet"`
			} `json:"items"`
		}
		ep := base + "/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=" + url.QueryEscape(playlistID)
		if pageTok != "" {
			ep += "&pageToken=" + url.QueryEscape(pageTok)
		}
		st, err := g.ytGetJSON(ctx, accessTok, ep, &piResp)
		lastStatus = st
		if err != nil {
			if len(allIDs) == 0 {
				return nil, "", lastStatus, err
			}
			break
		}
		for _, it := range piResp.Items {
			vid := strings.TrimSpace(it.Snippet.ResourceID.VideoID)
			if vid == "" || seenIDs[vid] {
				continue
			}
			seenIDs[vid] = true
			allIDs = append(allIDs, vid)
			if ts, pErr := time.Parse(time.RFC3339, it.Snippet.PublishedAt); pErr == nil {
				publishedOverrides[vid] = ts
			}
		}
		nextPageToken = piResp.NextPageToken
		if nextPageToken == "" || nextPageToken == pageTok {
			break
		}
		pageTok = nextPageToken
	}

	if len(allIDs) == 0 {
		return nil, nextPageToken, lastStatus, nil
	}
	vids, err := g.enrichVideosInternal(ctx, accessTok, allIDs, nil, nil, reason, false, false)
	if err != nil {
		return nil, nextPageToken, lastStatus, err
	}
	for i := range vids {
		if ts, ok := publishedOverrides[vids[i].SourceID]; ok {
			wat := ts.UTC()
			vids[i].WatchedAt = &wat
		}
	}
	return vids, nextPageToken, lastStatus, nil
}

// FetchPlaylistPagedWithOAuth fetches a YouTube playlist using the authenticated user's OAuth token,
// enabling playback and full metadata for private/unlisted user playlists as well as public playlists.
func (g *GoogleService) FetchPlaylistPagedWithOAuth(
	ctx context.Context,
	conn *models.YouTubeConnection,
	ytPlaylistID string,
	pageToken string,
) (*models.Playlist, *models.YouTubeConnection, error) {
	if !g.Enabled() || conn == nil || strings.TrimSpace(conn.AccessToken) == "" {
		return nil, conn, errors.New("youtube oauth unavailable")
	}
	accessTok, updatedConn, err := g.EnsureValidAccessToken(ctx, conn)
	if err != nil {
		return nil, conn, err
	}
	rawID := strings.TrimPrefix(strings.TrimSpace(ytPlaylistID), "ytpl_")
	if rawID == "" {
		return nil, updatedConn, errors.New("invalid playlist id")
	}
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	var plMeta struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				PublishedAt string `json:"publishedAt"`
				Thumbnails  struct {
					High   struct{ URL string } `json:"high"`
					Medium struct{ URL string } `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				ItemCount int `json:"itemCount"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	st, metaErr := g.ytGetJSON(ctx, accessTok, base+"/playlists?part=snippet,contentDetails&id="+url.QueryEscape(rawID), &plMeta)
	if st == 401 && updatedConn != nil && updatedConn.RefreshToken != "" {
		// Force token refresh once on 401
		expired := *updatedConn
		expired.TokenExpiry = time.Now().Add(-time.Minute)
		if tok2, conn2, rErr := g.EnsureValidAccessToken(ctx, &expired); rErr == nil {
			accessTok = tok2
			updatedConn = conn2
			_, metaErr = g.ytGetJSON(ctx, accessTok, base+"/playlists?part=snippet,contentDetails&id="+url.QueryEscape(rawID), &plMeta)
		}
	}
	if metaErr != nil || len(plMeta.Items) == 0 {
		return nil, updatedConn, errors.New("playlist not accessible with oauth")
	}
	meta := plMeta.Items[0]
	vids, nextTok, _, itemsErr := g.fetchOAuthPlaylistItems(ctx, accessTok, rawID, pageToken, 1, "Playlist item")
	if itemsErr != nil {
		return nil, updatedConn, itemsErr
	}
	thumb := meta.Snippet.Thumbnails.High.URL
	if thumb == "" {
		thumb = meta.Snippet.Thumbnails.Medium.URL
	}
	pub, _ := time.Parse(time.RFC3339, meta.Snippet.PublishedAt)
	return &models.Playlist{
		ID:            "ytpl_" + meta.ID,
		Title:         meta.Snippet.Title,
		Description:   meta.Snippet.Description,
		IsPublic:      true,
		ThumbnailURL:  thumb,
		ItemCount:     meta.ContentDetails.ItemCount,
		NextPageToken: nextTok,
		Items:         vids,
		CreatedAt:     pub,
		UpdatedAt:     pub,
	}, updatedConn, nil
}
