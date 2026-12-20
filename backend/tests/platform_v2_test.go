package tests

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/handlers"
	"github.com/vishwamr08/tubeplus/backend/internal/media"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/storage"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func newFullTestServer(t *testing.T, ytKey string) (*httptest.Server, *handlers.Server) {
	t.Helper()
	tmpDir := t.TempDir()
	cfg := &config.Config{
		Port:                 "0",
		Env:                  "development",
		FrontendOrigins:      []string{"http://localhost:5173"},
		JWTSecret:            "test-jwt-secret-key-at-least-32-chars",
		MediaSigningSecret:   "test-media-secret-key-at-least-32-chars",
		JWTTTL:               24 * time.Hour,
		GoogleClientID:       "test-google-client-id.apps.googleusercontent.com",
		GoogleClientSecret:   "test-google-client-secret",
		GoogleRedirectURI:    "http://localhost/api/auth/google/callback",
		YouTubeRedirectURI:   "http://localhost/api/youtube/connect/callback",
		YouTubeAPIKey:        ytKey,
		DiscoverySyncMinutes: 30,
		MediaStorageDir:      tmpDir,
		MaxUploadBytes:       10 * 1024 * 1024,
		FFmpegPath:           "ffmpeg",
		FFprobePath:          "ffprobe",
		SignedURLTTL:         time.Hour,
		CacheTTL:             time.Minute,
		RateLimitRPS:         100,
		RateLimitBurst:       200,
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	store := state.NewEphemeralStore()
	c := cache.New(cfg.CacheTTL)
	googleSvc := auth.NewGoogleService(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.GoogleRedirectURI, cfg.YouTubeRedirectURI)
	googleSvc.SetCache(c)
	yt := youtube.NewClient(cfg.YouTubeAPIKey, c)
	obj := storage.NewFromConfig(cfg)
	streamSvc := streaming.NewService(cfg)
	pipe := media.NewPipeline(cfg, store, logger, obj)
	ai := recommendations.NewService("", "", c)
	searchSvc := search.NewService(store, yt, nil, ai, streamSvc)
	ytSearchSvc := search.NewYouTubeSearchService(store, yt, ai)
	hub := websocket.NewHub(store, logger, cfg.FrontendOrigins)

	srv := &handlers.Server{
		Cfg:              cfg,
		Store:            store,
		Logger:           logger,
		Google:           googleSvc,
		YT:               yt,
		ObjStorage:       obj,
		Media:            pipe,
		Streaming:        streamSvc,
		AI:               ai,
		SearchSvc:        searchSvc,
		YouTubeSearchSvc: ytSearchSvc,
		Hub:              hub,
	}
	ts := httptest.NewServer(srv.Router())
	t.Cleanup(ts.Close)
	return ts, srv
}

func TestGoogleOAuthPKCEAndAccountLinkingNoDuplicate(t *testing.T) {
	ts, srv := newFullTestServer(t, "")

	// Generate RSA test key for mock Google JWKS + OIDC ID token
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa generate failed: %v", err)
	}
	const kid = "test-google-kid-1"
	nB64 := base64.RawURLEncoding.EncodeToString(privKey.PublicKey.N.Bytes())
	eB64 := base64.RawURLEncoding.EncodeToString(big.NewInt(int64(privKey.PublicKey.E)).Bytes())

	signIDToken := func(issuer, sub, email, nonce string, verified bool, exp time.Time) string {
		claims := auth.GoogleIDClaims{
			Sub:           sub,
			Email:         email,
			EmailVerified: verified,
			Name:          "Linked Google User",
			Picture:       "https://lh3.googleusercontent.com/avatar.png",
			Nonce:         nonce,
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    issuer,
				Audience:  jwt.ClaimStrings{srv.Cfg.GoogleClientID},
				ExpiresAt: jwt.NewNumericDate(exp),
				IssuedAt:  jwt.NewNumericDate(time.Now()),
			},
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = kid
		signed, _ := tok.SignedString(privKey)
		return signed
	}

	var nextNonce, nextSub, nextEmail string
	mockGoogle := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/certs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"keys": []map[string]string{
					{"kid": kid, "kty": "RSA", "alg": "RS256", "n": nB64, "e": eB64},
				},
			})
		case "/token":
			_ = r.ParseForm()
			if r.Form.Get("code_verifier") == "" {
				http.Error(w, "missing pkce code_verifier", http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "mock-access-token",
				"expires_in":   3600,
				"id_token":     signIDToken("https://accounts.google.com", nextSub, nextEmail, nextNonce, true, time.Now().Add(time.Hour)),
				"token_type":   "Bearer",
			})
		}
	}))
	defer mockGoogle.Close()

	srv.Google.JWKSEndpoint = mockGoogle.URL + "/certs"
	srv.Google.TokenEndpoint = mockGoogle.URL + "/token"

	// Pre-create local TubePlus account with same email to verify linking without duplicate accounts
	_, existingUser := registerUser(t, ts.URL, "shareduser", "shared@example.com", "secret123")

	// Reject untrusted issuer & expired Google ID token directly
	badIss := signIDToken("https://evil.example.com", "google-sub-123456", "shared@example.com", "", true, time.Now().Add(time.Hour))
	if _, err := srv.Google.VerifyGoogleIDToken(context.Background(), badIss); err == nil {
		t.Fatal("expected untrusted issuer to fail Google ID token verification")
	}
	expiredID := signIDToken("https://accounts.google.com", "google-sub-123456", "shared@example.com", "", true, time.Now().Add(-5*time.Minute))
	if _, err := srv.Google.VerifyGoogleIDToken(context.Background(), expiredID); err == nil {
		t.Fatal("expected expired Google ID token to fail verification")
	}

	// Step 1: Request Google Auth URL
	urlResp, err := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=http://localhost:5173")
	if err != nil || urlResp.StatusCode != http.StatusOK {
		t.Fatalf("google url failed: %v / %d", err, urlResp.StatusCode)
	}
	var urlOut struct {
		Enabled bool   `json:"enabled"`
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(urlResp.Body).Decode(&urlOut)
	urlResp.Body.Close()
	if !urlOut.Enabled || !strings.Contains(urlOut.AuthURL, "code_challenge_method=S256") {
		t.Fatalf("expected PKCE Google auth URL, got %+v", urlOut)
	}
	if !strings.Contains(urlOut.AuthURL, "youtube.readonly") {
		t.Fatalf("expected unified Google Sign-In URL to request youtube.readonly scope, got %s", urlOut.AuthURL)
	}
	parsedAuthURL, _ := url.Parse(urlOut.AuthURL)
	state := parsedAuthURL.Query().Get("state")
	nextNonce = parsedAuthURL.Query().Get("nonce")
	nextSub = "google-sub-123456"
	nextEmail = "shared@example.com"

	// Step 2: Simulate callback without following redirect to localhost:5173
	noRedirectClient := &http.Client{
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	cbResp, err := noRedirectClient.Get(ts.URL + "/api/auth/google/callback?state=" + url.QueryEscape(state) + "&code=mock-auth-code")
	if err != nil {
		t.Fatalf("callback failed: %v", err)
	}
	cbResp.Body.Close()
	loc := cbResp.Header.Get("Location")
	if cbResp.StatusCode != http.StatusFound || !strings.Contains(loc, "/auth/callback?code=") {
		t.Fatalf("expected redirect to /auth/callback?code=..., got %d (%s)", cbResp.StatusCode, loc)
	}
	locURL, _ := url.Parse(loc)
	oneTimeCode := locURL.Query().Get("code")

	// Step 3: Exchange one-time code for JWT & linked profile
	exResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/auth/oauth/exchange", "", map[string]string{"code": oneTimeCode}))
	if err != nil || exResp.StatusCode != http.StatusOK {
		t.Fatalf("oauth exchange failed: %v / %d", err, exResp.StatusCode)
	}
	var exOut struct {
		Token string             `json:"token"`
		User  models.UserProfile `json:"user"`
	}
	_ = json.NewDecoder(exResp.Body).Decode(&exOut)
	exResp.Body.Close()

	if exOut.User.ID != existingUser.ID {
		t.Fatalf("expected Google login to link to existing account %s without duplicating, got %s", existingUser.ID, exOut.User.ID)
	}
	if exOut.User.GoogleSub != "google-sub-123456" {
		t.Fatalf("expected linked googleSub, got %q", exOut.User.GoogleSub)
	}

	// Step 4: Verify one-time exchange code cannot be replayed
	replayResp, _ := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/auth/oauth/exchange", "", map[string]string{"code": oneTimeCode}))
	replayResp.Body.Close()
	if replayResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on replayed exchange code, got %d", replayResp.StatusCode)
	}

	// Step 5: Verify invalid state & cancelled OAuth redirect cleanly with error
	badStateResp, _ := noRedirectClient.Get(ts.URL + "/api/auth/google/callback?state=tampered&code=mock")
	badStateResp.Body.Close()
	if !strings.Contains(badStateResp.Header.Get("Location"), "error=") {
		t.Fatalf("expected error redirect on tampered state, got %s", badStateResp.Header.Get("Location"))
	}
	cancelResp, _ := noRedirectClient.Get(ts.URL + "/api/auth/google/callback?error=access_denied")
	cancelResp.Body.Close()
	if !strings.Contains(cancelResp.Header.Get("Location"), "error=access_denied") {
		t.Fatalf("expected access_denied redirect, got %s", cancelResp.Header.Get("Location"))
	}

	// Step 6: Verify mismatched OIDC nonce is rejected
	u2Resp, _ := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=http://localhost:5173")
	var u2Out struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(u2Resp.Body).Decode(&u2Out)
	u2Resp.Body.Close()
	u2Parsed, _ := url.Parse(u2Out.AuthURL)
	nextNonce = "wrong-nonce"
	badNonceResp, _ := noRedirectClient.Get(ts.URL + "/api/auth/google/callback?state=" + url.QueryEscape(u2Parsed.Query().Get("state")) + "&code=mock")
	badNonceResp.Body.Close()
	if !strings.Contains(badNonceResp.Header.Get("Location"), "nonce") {
		t.Fatalf("expected nonce mismatch redirect, got %s", badNonceResp.Header.Get("Location"))
	}

	// Step 7: Verify brand-new Google user registration + Google-only email login rejection
	u3Resp, _ := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=http://localhost:5173")
	var u3Out struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(u3Resp.Body).Decode(&u3Out)
	u3Resp.Body.Close()
	u3Parsed, _ := url.Parse(u3Out.AuthURL)
	nextNonce = u3Parsed.Query().Get("nonce")
	nextSub = "google-new-sub-999"
	nextEmail = "brandnewgoogle@example.com"
	cb3Resp, _ := noRedirectClient.Get(ts.URL + "/api/auth/google/callback?state=" + url.QueryEscape(u3Parsed.Query().Get("state")) + "&code=mock3")
	cb3Resp.Body.Close()
	loc3, _ := url.Parse(cb3Resp.Header.Get("Location"))
	ex3Resp, _ := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/auth/oauth/exchange", "", map[string]string{"code": loc3.Query().Get("code")}))
	var ex3Out struct {
		Token string             `json:"token"`
		User  models.UserProfile `json:"user"`
	}
	_ = json.NewDecoder(ex3Resp.Body).Decode(&ex3Out)
	ex3Resp.Body.Close()
	if ex3Resp.StatusCode != http.StatusOK || ex3Out.User.Email != "brandnewgoogle@example.com" {
		t.Fatalf("expected brand-new Google user registration, got %d (%+v)", ex3Resp.StatusCode, ex3Out)
	}
	passLoginResp, _ := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/auth/login", "", map[string]string{
		"email":    "brandnewgoogle@example.com",
		"password": "anypassword123",
	}))
	passLoginResp.Body.Close()
	if passLoginResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 when Google-only account tries password login, got %d", passLoginResp.StatusCode)
	}
}

func TestUnifiedGoogleLoginAutoConnectsYouTubeAndSelectsBrandAccount(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa generate failed: %v", err)
	}
	const kid = "test-unified-kid-1"
	nB64 := base64.RawURLEncoding.EncodeToString(privKey.PublicKey.N.Bytes())
	eB64 := base64.RawURLEncoding.EncodeToString(big.NewInt(int64(privKey.PublicKey.E)).Bytes())

	var nextNonce string
	mockGoogle := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/certs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"keys": []map[string]string{
					{"kid": kid, "kty": "RSA", "alg": "RS256", "n": nB64, "e": eB64},
				},
			})
		case "/token":
			claims := auth.GoogleIDClaims{
				Sub:           "unified-sub-777",
				Email:         "unified@example.com",
				EmailVerified: true,
				Name:          "Unified User",
				Picture:       "https://lh3.googleusercontent.com/u.png",
				Nonce:         nextNonce,
				RegisteredClaims: jwt.RegisteredClaims{
					Issuer:    "https://accounts.google.com",
					Audience:  jwt.ClaimStrings{srv.Cfg.GoogleClientID},
					ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
					IssuedAt:  jwt.NewNumericDate(time.Now()),
				},
			}
			tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
			tok.Header["kid"] = kid
			signed, _ := tok.SignedString(privKey)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token":  "secret-unified-yt-access",
				"refresh_token": "secret-unified-yt-refresh",
				"expires_in":    3600,
				"scope":         "openid email profile https://www.googleapis.com/auth/youtube.readonly",
				"id_token":      signed,
				"token_type":    "Bearer",
			})
		case "/channels":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "UC_MAIN_1",
						"snippet": map[string]any{
							"title":     "Personal Channel",
							"customUrl": "@personal",
						},
						"statistics": map[string]string{"subscriberCount": "10", "videoCount": "2"},
					},
					{
						"id": "UC_BRAND_2",
						"snippet": map[string]any{
							"title":     "Brand Channel",
							"customUrl": "@brand",
						},
						"statistics": map[string]string{"subscriberCount": "5000", "videoCount": "80"},
					},
				},
			})
		}
	}))
	defer mockGoogle.Close()
	srv.Google.JWKSEndpoint = mockGoogle.URL + "/certs"
	srv.Google.TokenEndpoint = mockGoogle.URL + "/token"
	srv.Google.YouTubeAPIURL = mockGoogle.URL + "/channels"
	srv.Google.YouTubeAPIBase = mockGoogle.URL

	uResp, _ := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=http://localhost:5173")
	var uOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(uResp.Body).Decode(&uOut)
	uResp.Body.Close()
	parsed, _ := url.Parse(uOut.AuthURL)
	nextNonce = parsed.Query().Get("nonce")

	noRedirect := &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
	cbResp, err := noRedirect.Get(ts.URL + "/api/auth/google/callback?state=" + url.QueryEscape(parsed.Query().Get("state")) + "&code=unified-code")
	if err != nil {
		t.Fatalf("callback failed: %v", err)
	}
	loc := cbResp.Header.Get("Location")
	cbResp.Body.Close()
	locURL, _ := url.Parse(loc)

	exResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/auth/oauth/exchange", "", map[string]string{"code": locURL.Query().Get("code")}))
	if err != nil || exResp.StatusCode != http.StatusOK {
		t.Fatalf("exchange failed: %v / %d", err, exResp.StatusCode)
	}
	exBytes, _ := io.ReadAll(exResp.Body)
	exResp.Body.Close()
	if strings.Contains(string(exBytes), "secret-unified-yt-access") || strings.Contains(string(exBytes), "secret-unified-yt-refresh") {
		t.Fatal("OAuth tokens leaked in exchange response")
	}
	var exOut struct {
		Token            string                    `json:"token"`
		User             models.UserProfile        `json:"user"`
		YouTubeConnected bool                      `json:"youtubeConnected"`
		YouTubeChannel   *models.YouTubeConnection `json:"youtubeChannel"`
	}
	_ = json.Unmarshal(exBytes, &exOut)
	if !exOut.YouTubeConnected || exOut.YouTubeChannel == nil || exOut.YouTubeChannel.ChannelID != "UC_MAIN_1" {
		t.Fatalf("expected auto-connected YouTube channel on Google sign-in, got %+v", exOut)
	}
	if len(exOut.YouTubeChannel.AvailableChannels) != 2 {
		t.Fatalf("expected 2 Brand Account channels exposed, got %d", len(exOut.YouTubeChannel.AvailableChannels))
	}

	// Switch to Brand Account channel without second OAuth flow
	selResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/youtube/channel/select", exOut.Token, map[string]string{"channelId": "UC_BRAND_2"}))
	if err != nil || selResp.StatusCode != http.StatusOK {
		t.Fatalf("channel select failed: %v / %d", err, selResp.StatusCode)
	}
	selResp.Body.Close()
	accResp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/youtube/account", exOut.Token, nil))
	var accOut struct {
		Connected bool                     `json:"connected"`
		Channel   models.YouTubeConnection `json:"channel"`
	}
	_ = json.NewDecoder(accResp.Body).Decode(&accOut)
	accResp.Body.Close()
	if !accOut.Connected || accOut.Channel.ChannelID != "UC_BRAND_2" || accOut.Channel.ChannelTitle != "Brand Channel" {
		t.Fatalf("expected switched Brand Channel, got %+v", accOut)
	}
}

func TestYouTubeChannelConnectionFlow(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	tok, user := registerUser(t, ts.URL, "ytlinker", "ytlinker@example.com", "secret123")

	var expectedChallenge string
	issueRefreshToken := true
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			if err := r.ParseForm(); err != nil {
				t.Fatalf("failed parsing token exchange form: %v", err)
			}
			if got := r.Form.Get("client_id"); got != srv.Google.ClientID {
				t.Fatalf("expected token client_id=%q, got %q", srv.Google.ClientID, got)
			}
			if got := r.Form.Get("client_secret"); got != srv.Google.ClientSecret {
				t.Fatalf("expected matching client_secret, got %q", got)
			}
			if got := r.Form.Get("redirect_uri"); got != srv.Google.YouTubeRedirectURI {
				t.Fatalf("expected token redirect_uri=%q, got %q", srv.Google.YouTubeRedirectURI, got)
			}
			if got := r.Form.Get("grant_type"); got != "authorization_code" {
				t.Fatalf("expected authorization_code grant_type, got %q", got)
			}
			verifier := r.Form.Get("code_verifier")
			if verifier == "" {
				t.Fatal("expected non-empty PKCE code_verifier on YouTube callback exchange")
			}
			sum := sha256.Sum256([]byte(verifier))
			gotChallenge := base64.RawURLEncoding.EncodeToString(sum[:])
			if expectedChallenge != "" && gotChallenge != expectedChallenge {
				t.Fatalf("PKCE challenge mismatch: got %q want %q", gotChallenge, expectedChallenge)
			}
			respMap := map[string]any{
				"access_token": "secret-yt-access-token",
				"expires_in":   3600,
				"scope":        "https://www.googleapis.com/auth/youtube.readonly",
			}
			if issueRefreshToken {
				respMap["refresh_token"] = "secret-yt-refresh-token"
			}
			_ = json.NewEncoder(w).Encode(respMap)
		case "/channels":
			if gotAuth := r.Header.Get("Authorization"); gotAuth != "Bearer secret-yt-access-token" {
				t.Fatalf("expected bearer token on channels API, got %q", gotAuth)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "UC_TEST_123",
						"snippet": map[string]any{
							"title":       "Vishwam Studio",
							"customUrl":   "@vishwamstudio",
							"description": "Creator channel",
							"thumbnails":  map[string]any{"high": map[string]string{"url": "https://yt3.ggpht.com/test.jpg"}},
						},
						"statistics": map[string]string{"subscriberCount": "1250", "videoCount": "42"},
					},
				},
			})
		}
	}))
	defer mockYT.Close()
	srv.Google.TokenEndpoint = mockYT.URL + "/token"
	srv.Google.YouTubeAPIURL = mockYT.URL + "/channels"

	// Unauthenticated user cannot initiate YouTube connect
	unauthResp, _ := http.Get(ts.URL + "/api/youtube/connect/url")
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on unauthenticated YouTube connect, got %d", unauthResp.StatusCode)
	}

	urlResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/youtube/connect/url?redirectOrigin=com.tubeplus.app://app", tok, nil))
	if err != nil || urlResp.StatusCode != http.StatusOK {
		t.Fatalf("youtube connect url failed: %v / %d", err, urlResp.StatusCode)
	}
	var urlOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(urlResp.Body).Decode(&urlOut)
	urlResp.Body.Close()
	if !strings.Contains(urlOut.AuthURL, "youtube.readonly") {
		t.Fatalf("expected minimal youtube.readonly scope in %s", urlOut.AuthURL)
	}
	u, _ := url.Parse(urlOut.AuthURL)
	state := u.Query().Get("state")
	expectedChallenge = u.Query().Get("code_challenge")
	if u.Query().Get("redirect_uri") != srv.Google.YouTubeRedirectURI {
		t.Fatalf("expected redirect_uri=%q, got %q", srv.Google.YouTubeRedirectURI, u.Query().Get("redirect_uri"))
	}

	noRedirect := &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
	cbResp, err := noRedirect.Get(ts.URL + "/api/youtube/connect/callback?state=" + url.QueryEscape(state) + "&code=yt-code")
	if err != nil || cbResp.StatusCode != http.StatusFound {
		t.Fatalf("youtube connect callback failed: %v / %d", err, cbResp.StatusCode)
	}
	loc := cbResp.Header.Get("Location")
	cbResp.Body.Close()
	if loc != "com.tubeplus.app://app/profile?yt=connected" {
		t.Fatalf("expected deep-link redirect to /profile?yt=connected, got %q", loc)
	}

	// Persisted to exact TubePlus user without leaking tokens
	storedConn, err := srv.Store.GetYouTubeConnection(context.Background(), user.ID)
	if err != nil || storedConn.ChannelID != "UC_TEST_123" || storedConn.RefreshToken != "secret-yt-refresh-token" {
		t.Fatalf("expected persisted YouTube connection for user %s, got err=%v conn=%+v", user.ID, err, storedConn)
	}

	accResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/youtube/account", tok, nil))
	if err != nil || accResp.StatusCode != http.StatusOK {
		t.Fatalf("get youtube account failed: %v", err)
	}
	rawBytes, _ := io.ReadAll(accResp.Body)
	accResp.Body.Close()
	if strings.Contains(string(rawBytes), "secret-yt-access-token") || strings.Contains(string(rawBytes), "secret-yt-refresh-token") {
		t.Fatal("OAuth access/refresh tokens must never be returned to frontend")
	}
	if !strings.Contains(string(rawBytes), "Vishwam Studio") {
		t.Fatalf("expected connected channel details, got %s", string(rawBytes))
	}

	// Reconnect without re-issued refresh token preserves existing refresh token
	issueRefreshToken = false
	reUrlResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/youtube/connect/url?redirectOrigin=com.tubeplus.app://app", tok, nil))
	if err != nil || reUrlResp.StatusCode != http.StatusOK {
		t.Fatalf("youtube reconnect url failed: %v / %d", err, reUrlResp.StatusCode)
	}
	var reUrlOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(reUrlResp.Body).Decode(&reUrlOut)
	reUrlResp.Body.Close()
	reParsed, _ := url.Parse(reUrlOut.AuthURL)
	expectedChallenge = reParsed.Query().Get("code_challenge")
	reCbResp, err := noRedirect.Get(ts.URL + "/api/youtube/connect/callback?state=" + url.QueryEscape(reParsed.Query().Get("state")) + "&code=yt-code-2")
	if err != nil || reCbResp.StatusCode != http.StatusFound {
		t.Fatalf("youtube reconnect callback failed: %v / %d", err, reCbResp.StatusCode)
	}
	reCbResp.Body.Close()
	storedAfterRe, err := srv.Store.GetYouTubeConnection(context.Background(), user.ID)
	if err != nil || storedAfterRe.RefreshToken != "secret-yt-refresh-token" {
		t.Fatalf("expected reconnect to preserve refresh token, got err=%v conn=%+v", err, storedAfterRe)
	}

	delResp, _ := http.DefaultClient.Do(authedReq(http.MethodDelete, ts.URL+"/api/youtube/connect", tok, nil))
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("disconnect youtube failed: %d", delResp.StatusCode)
	}
	accAfterDelResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/youtube/account", tok, nil))
	if err != nil {
		t.Fatalf("get youtube account after disconnect failed: %v", err)
	}
	rawAfterDel, _ := io.ReadAll(accAfterDelResp.Body)
	accAfterDelResp.Body.Close()
	if !strings.Contains(string(rawAfterDel), `"connected":false`) {
		t.Fatalf("expected connected:false after disconnect, got %s", string(rawAfterDel))
	}
}

func TestYouTubeDiscoveryPaginationAndQuotaCooldown(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-api-key")

	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("q") == "trigger_quota" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"quotaExceeded"}]}}`))
			return
		}
		switch r.URL.Path {
		case "/search":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"nextPageToken": "PAGE_TOKEN_2",
				"items": []map[string]any{
					{
						"id":      map[string]string{"kind": "youtube#video", "videoId": "dQw4w9WgXcQ"},
						"snippet": map[string]any{"title": "Official API Test Video", "channelId": "UC_CHAN1", "channelTitle": "Test Channel"},
					},
					{
						"id":      map[string]string{"kind": "youtube#channel", "channelId": "UC_CHAN1"},
						"snippet": map[string]any{"title": "Test Channel", "description": "Official channel"},
					},
				},
			})
		case "/videos":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "dQw4w9WgXcQ",
						"snippet": map[string]any{
							"title":        "Official API Test Video",
							"channelId":    "UC_CHAN1",
							"channelTitle": "Test Channel",
							"publishedAt":  "2026-01-01T00:00:00Z",
							"categoryId":   "28",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT3M33S"},
						"statistics":     map[string]string{"viewCount": "50000", "likeCount": "1200"},
					},
				},
			})
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)

	res, err := srv.YT.Search(context.Background(), "go tutorial", "", "", 5)
	if err != nil || len(res.Videos) != 1 || res.NextPageToken != "PAGE_TOKEN_2" {
		t.Fatalf("expected YouTube video + nextPageToken, got err=%v res=%+v", err, res)
	}
	if res.Videos[0].DurationSeconds != 213 || res.Videos[0].PlaybackMethod != "youtube_iframe" {
		t.Fatalf("unexpected mapped YouTube metadata: %+v", res.Videos[0])
	}

	// Seed cached YouTube item before triggering quota cooldown
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_cached_go",
		SourceType:         models.SourceYouTube,
		SourceID:           "cachedGo01",
		Title:              "Cached Go Tutorial",
		ThumbnailURL:       "https://i.ytimg.com/vi/cachedGo01/hqdefault.jpg",
		ChannelID:          "UC_CHAN1",
		ChannelName:        "Test Channel",
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})

	// Quota exceeded should trigger graceful cooldown without crashing Search endpoint
	_, qErr := srv.YT.Search(context.Background(), "trigger_quota", "", "", 5)
	if qErr != youtube.ErrQuotaExceeded {
		t.Fatalf("expected ErrQuotaExceeded, got %v", qErr)
	}
	sResp, err := http.Get(ts.URL + "/api/search?q=Cached+Go+Tutorial")
	if err != nil || sResp.StatusCode != http.StatusOK {
		t.Fatalf("search should fall back cleanly to cached YouTube items during quota cooldown, got %v / %d", err, sResp.StatusCode)
	}
	var fallbackRes models.SearchResult
	_ = json.NewDecoder(sResp.Body).Decode(&fallbackRes)
	sResp.Body.Close()
	if len(fallbackRes.Items) == 0 || fallbackRes.Items[0].SourceType != models.SourceYouTube {
		t.Fatalf("expected cached YouTube result during quota cooldown, got %+v", fallbackRes.Items)
	}
}

func TestYouTubeOnlyDiscoverySchedulerAndR2PresignedURL(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-scheduler-key")

	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/search":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": map[string]string{"kind": "youtube#video", "videoId": "YT_POP_101"},
						"snippet": map[string]any{
							"title":        "Open Science Documentary",
							"channelId":    "UC_OPEN_SCI",
							"channelTitle": "Open Science YT",
						},
					},
				},
			})
		case "/videos":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "YT_POP_101",
						"snippet": map[string]any{
							"title":        "Open Science Documentary",
							"channelId":    "UC_OPEN_SCI",
							"channelTitle": "Open Science YT",
							"publishedAt":  "2026-01-01T00:00:00Z",
							"categoryId":   "27",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/YT_POP_101/hqdefault.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT5M20S"},
						"statistics":     map[string]string{"viewCount": "42000", "likeCount": "1500"},
						"status":         map[string]any{"embeddable": true},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)

	// Seed legacy non-YouTube items directly in store and confirm discovery/home/search exclude them
	for _, legacy := range []models.Video{
		{ID: "pt_legacy_1", SourceType: models.SourcePeerTube, Title: "Open Science PeerTube", IsPublic: true, Status: "ready"},
		{ID: "ia_legacy_1", SourceType: models.SourceArchive, Title: "Open Science Archive", IsPublic: true, Status: "ready"},
		{ID: "wm_legacy_1", SourceType: models.SourceWikimedia, Title: "Open Science Wikimedia", IsPublic: true, Status: "ready"},
	} {
		_ = srv.Store.UpsertVideo(context.Background(), legacy)
	}

	// Trigger on-demand YouTube discovery (stateless, no DB scheduler) and verify source health
	if discRes, dErr := srv.YT.Search(context.Background(), "Open Science", "", "", 6); dErr == nil && discRes != nil {
		for _, v := range discRes.Videos {
			_ = srv.Store.UpsertVideo(context.Background(), v)
		}
	}
	healthResp, err := http.Get(ts.URL + "/api/sources/health")
	if err != nil || healthResp.StatusCode != http.StatusOK {
		t.Fatalf("sources health failed: %v", err)
	}
	var hData struct {
		SourcesActive map[string]any `json:"sourcesActive"`
	}
	_ = json.NewDecoder(healthResp.Body).Decode(&hData)
	healthResp.Body.Close()
	if hData.SourcesActive["youtube"] != true {
		t.Fatalf("expected sourcesActive.youtube=true, got %+v", hData.SourcesActive)
	}

	homeResp, err := http.Get(ts.URL + "/api/home")
	if err != nil || homeResp.StatusCode != http.StatusOK {
		t.Fatalf("home failed: %v", err)
	}
	var hRes models.PaginatedVideos
	_ = json.NewDecoder(homeResp.Body).Decode(&hRes)
	homeResp.Body.Close()
	for _, it := range hRes.Items {
		if it.SourceType != models.SourceYouTube {
			t.Fatalf("non-YouTube video leaked onto /api/home: %+v", it)
		}
	}

	sResp, err := http.Get(ts.URL + "/api/search?q=Open+Science")
	if err != nil || sResp.StatusCode != http.StatusOK {
		t.Fatalf("youtube search failed: %v", err)
	}
	var sRes models.SearchResult
	_ = json.NewDecoder(sResp.Body).Decode(&sRes)
	sResp.Body.Close()
	seen := make(map[string]bool)
	for _, it := range sRes.Items {
		if it.SourceType != models.SourceYouTube {
			t.Fatalf("non-YouTube video leaked into /api/search: %+v", it)
		}
		if seen[it.ID] {
			t.Fatalf("duplicate video returned in search: %s", it.ID)
		}
		seen[it.ID] = true
	}

	// Verify R2/S3 presigned URL generation format
	r2 := storage.NewFromConfig(&config.Config{
		S3Endpoint:  "https://acct123.r2.cloudflarestorage.com",
		S3Region:    "auto",
		S3Bucket:    "tubeplus-media",
		S3AccessKey: "test-access",
		S3SecretKey: "test-secret",
	})
	signed := r2.PresignedGetURL("hls/vid1/master.m3u8", time.Hour)
	if !strings.Contains(signed, "X-Amz-Signature=") || !strings.Contains(signed, "X-Amz-Expires=3600") {
		t.Fatalf("expected valid AWS SigV4 presigned URL, got %s", signed)
	}
}

func TestFFprobeFullMetadataExtractionWhenInstalled(t *testing.T) {
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not installed on this host; runs in Linux CI")
	}
	_, srv := newFullTestServer(t, "")
	tmpMP4 := filepath.Join(t.TempDir(), "probe_720p.mp4")
	cmd := exec.Command("ffmpeg", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=1280x720:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", tmpMP4)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg sample failed: %v\n%s", err, string(out))
	}
	dur, meta, hasAudio := srv.Media.ProbeFullMetadata(context.Background(), tmpMP4)
	if dur < 1 || !hasAudio || meta == nil {
		t.Fatalf("expected full ffprobe metadata, got dur=%d hasAudio=%v meta=%+v", dur, hasAudio, meta)
	}
	if meta.Width != 1280 || meta.Height != 720 || meta.VideoCodec == "" || meta.AudioCodec == "" || meta.SampleRate == 0 {
		t.Fatalf("incomplete probed media metadata: %+v", meta)
	}
}

func TestCodespacesHostAndCORSConfig(t *testing.T) {
	t.Setenv("HOST", "")
	t.Setenv("PORT", "")
	t.Setenv("CODESPACE_NAME", "animated-tubeplus-abc123")
	t.Setenv("GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN", "app.github.dev")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("config.Load failed: %v", err)
	}
	if cfg.Host != "0.0.0.0" || cfg.Port != "8080" {
		t.Fatalf("expected default Host=0.0.0.0 and Port=8080, got %s:%s", cfg.Host, cfg.Port)
	}
	expectedOrigin := "https://animated-tubeplus-abc123-5173.app.github.dev"
	foundCS := false
	found127 := false
	for _, o := range cfg.FrontendOrigins {
		if o == expectedOrigin {
			foundCS = true
		}
		if o == "http://127.0.0.1:5173" {
			found127 = true
		}
	}
	if !foundCS || !found127 {
		t.Fatalf("expected FrontendOrigins to contain %s and http://127.0.0.1:5173, got %+v", expectedOrigin, cfg.FrontendOrigins)
	}

	_, srv := newFullTestServer(t, "")
	srv.Cfg.FrontendOrigins = cfg.FrontendOrigins
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/home?page=1&limit=4", nil)
	req.Header.Set("Origin", expectedOrigin)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("cors request failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on /api/home, got %d", resp.StatusCode)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != expectedOrigin {
		t.Fatalf("expected Access-Control-Allow-Origin=%s, got %q", expectedOrigin, got)
	}
}

func TestYouTubeSearchEndpointSuccessAndPagination(t *testing.T) {
	const testKey = "SECRET_TEST_YT_KEY_DO_NOT_LEAK"
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("key") != testKey {
			t.Fatalf("expected API key sent only to upstream YouTube API, got %q", r.URL.Query().Get("key"))
		}
		switch r.URL.Path {
		case "/search":
			q := r.URL.Query()
			if q.Get("pageToken") != "page1tok" {
				t.Fatalf("expected pageToken=page1tok, got %q", q.Get("pageToken"))
			}
			if q.Get("videoCategoryId") != "27" || q.Get("order") != "viewCount" || q.Get("videoDuration") != "medium" || q.Get("videoEmbeddable") != "true" || q.Get("publishedAfter") == "" || q.Get("type") != "video" {
				t.Fatalf("unexpected YouTube filter params forwarded upstream: %s", r.URL.RawQuery)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"nextPageToken": "page2tok",
				"prevPageToken": "page0tok",
				"pageInfo":      map[string]int64{"totalResults": 120},
				"items": []map[string]any{
					{
						"id": map[string]string{"kind": "youtube#channel", "channelId": "UC_CH_GO"},
						"snippet": map[string]any{
							"title":       "GoLang Official Mock",
							"description": "Official channel mock",
							"thumbnails":  map[string]any{"default": map[string]string{"url": "https://img.example.com/ch_default.jpg"}},
						},
					},
					{
						"id": map[string]string{"kind": "youtube#video", "videoId": "YT_VID_901"},
						"snippet": map[string]any{
							"title":        "Go Search Mock Video",
							"description":  "Detailed search snippet",
							"channelId":    "UC_CH_GO",
							"channelTitle": "GoLang Official Mock",
						},
					},
				},
			})
		case "/videos":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "YT_VID_901",
						"snippet": map[string]any{
							"title":        "Go Search Mock Video",
							"description":  "Detailed search snippet",
							"channelId":    "UC_CH_GO",
							"channelTitle": "GoLang Official Mock",
							"publishedAt":  "2026-06-01T10:00:00Z",
							"categoryId":   "28",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://img.example.com/yt901.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT10M15S"},
						"statistics":     map[string]string{"viewCount": "987654", "likeCount": "12345"},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()

	ts, srv := newFullTestServer(t, testKey)
	srv.YT.SetBaseURL(mockYT.URL)

	resp, err := http.Get(ts.URL + "/api/youtube/search?q=golang&pageToken=page1tok&category=Education&sort=viewCount&duration=medium&uploadDate=week&embeddable=true")
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", resp.StatusCode)
	}
	raw, _ := io.ReadAll(resp.Body)
	if strings.Contains(string(raw), testKey) {
		t.Fatal("YOUTUBE_API_KEY leaked in /api/youtube/search response")
	}

	var out struct {
		Items         []models.Video   `json:"items"`
		Channels      []models.Channel `json:"channels"`
		NextPageToken string           `json:"nextPageToken"`
		PrevPageToken string           `json:"prevPageToken"`
		HasMore       bool             `json:"hasMore"`
		Total         int              `json:"total"`
		Source        string           `json:"source"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if len(out.Items) != 1 || len(out.Channels) != 1 {
		t.Fatalf("expected 1 video and 1 channel, got %d videos / %d channels", len(out.Items), len(out.Channels))
	}
	v := out.Items[0]
	if v.ID != "yt_YT_VID_901" || v.DurationSeconds != 615 || v.ViewsCount != 987654 || v.PlaybackMethod != "youtube_iframe" {
		t.Fatalf("unexpected enriched video metadata: %+v", v)
	}
	if out.NextPageToken != "page2tok" || out.PrevPageToken != "page0tok" || !out.HasMore || out.Total != 120 || out.Source != "youtube" {
		t.Fatalf("unexpected pagination response: %+v", out)
	}
}

func TestYouTubeSearchEndpointErrorHandling(t *testing.T) {
	// 1. Missing API key returns 503 cleanly
	tsNoKey, _ := newFullTestServer(t, "")
	noKeyResp, err := http.Get(tsNoKey.URL + "/api/youtube/search?q=music")
	if err != nil {
		t.Fatalf("noKey request failed: %v", err)
	}
	noKeyResp.Body.Close()
	if noKeyResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when YOUTUBE_API_KEY missing, got %d", noKeyResp.StatusCode)
	}

	// 2. Empty query returns 400
	emptyResp, err := http.Get(tsNoKey.URL + "/api/youtube/search?q=")
	if err != nil {
		t.Fatalf("empty query request failed: %v", err)
	}
	emptyResp.Body.Close()
	if emptyResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty q, got %d", emptyResp.StatusCode)
	}

	// 3. Upstream 500 -> 502 without leaking key
	const testKey = "SECRET_ERR_KEY_CHECK"
	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "upstream failure", http.StatusInternalServerError)
	}))
	defer errSrv.Close()

	tsErr, srvErr := newFullTestServer(t, testKey)
	srvErr.YT.SetBaseURL(errSrv.URL)
	upstreamResp, _ := http.Get(tsErr.URL + "/api/youtube/search?q=apierr")
	upstreamBody, _ := io.ReadAll(upstreamResp.Body)
	upstreamResp.Body.Close()
	if upstreamResp.StatusCode != http.StatusBadGateway || strings.Contains(string(upstreamBody), testKey) {
		t.Fatalf("expected sanitized 502 on upstream 500, got %d body=%s", upstreamResp.StatusCode, string(upstreamBody))
	}

	// 4. Upstream timeout -> 504 without leaking key URL
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(150 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer slowSrv.Close()

	tsSlow, srvSlow := newFullTestServer(t, testKey)
	srvSlow.YT.SetBaseURL(slowSrv.URL)
	srvSlow.YT.SetTimeout(40 * time.Millisecond)
	slowResp, _ := http.Get(tsSlow.URL + "/api/youtube/search?q=timeout")
	slowBody, _ := io.ReadAll(slowResp.Body)
	slowResp.Body.Close()
	if slowResp.StatusCode != http.StatusGatewayTimeout || strings.Contains(string(slowBody), testKey) {
		t.Fatalf("expected sanitized 504 on timeout, got %d body=%s", slowResp.StatusCode, string(slowBody))
	}

	// 5. Quota exceeded -> 429 without leaking key
	quotaSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"quotaExceeded"}]}}`))
	}))
	defer quotaSrv.Close()

	tsQuota, srvQuota := newFullTestServer(t, testKey)
	srvQuota.YT.SetBaseURL(quotaSrv.URL)
	qResp, _ := http.Get(tsQuota.URL + "/api/youtube/search?q=quota")
	qBody, _ := io.ReadAll(qResp.Body)
	qResp.Body.Close()
	if qResp.StatusCode != http.StatusTooManyRequests || strings.Contains(string(qBody), testKey) {
		t.Fatalf("expected sanitized 429 on quotaExceeded, got %d body=%s", qResp.StatusCode, string(qBody))
	}
}

func TestYouTubeVideoHydrationEmbedStatusAndPeerTubeRejection(t *testing.T) {
	const testKey = "SECRET_HYDRATE_YT_KEY"
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/videos" {
			id := r.URL.Query().Get("id")
			embeddable := id != "YT_NO_EMBED"
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": id,
						"snippet": map[string]any{
							"title":        "Hydrated YouTube Video " + id,
							"description":  "Hydrated snippet",
							"channelId":    "UC_HYD_1",
							"channelTitle": "Hydration Channel",
							"publishedAt":  "2026-01-10T00:00:00Z",
							"categoryId":   "28",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT4M15S"},
						"statistics":     map[string]string{"viewCount": "98000", "likeCount": "3400"},
						"status":         map[string]any{"embeddable": embeddable},
					},
				},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer mockYT.Close()

	ts, srv := newFullTestServer(t, testKey)
	srv.YT.SetBaseURL(mockYT.URL)

	// Non-YouTube external sources (PeerTube / Archive / Wikimedia) must return 404 on /api/videos/:id
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:         "pt_legacy_watch_1",
		SourceType: models.SourcePeerTube,
		Title:      "Legacy Federated Film",
		IsPublic:   true,
		Status:     "ready",
	})
	ptResp, err := http.Get(ts.URL + "/api/videos/pt_legacy_watch_1")
	if err != nil {
		t.Fatalf("legacy watch request failed: %v", err)
	}
	ptResp.Body.Close()
	if ptResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for non-YouTube external source on /api/videos/:id, got %d", ptResp.StatusCode)
	}

	// Embeddable YouTube video hydration
	okResp, err := http.Get(ts.URL + "/api/videos/yt_dQw4w9WgXcQ")
	if err != nil {
		t.Fatalf("get youtube video failed: %v", err)
	}
	defer okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK for embeddable YouTube video, got %d", okResp.StatusCode)
	}
	var ytOK models.Video
	if err := json.NewDecoder(okResp.Body).Decode(&ytOK); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if ytOK.DurationSeconds != 255 || ytOK.ViewsCount != 98000 || ytOK.PlaybackMethod != "youtube_iframe" || ytOK.EmbedURL == "" || ytOK.AvailabilityStatus != "available" {
		t.Fatalf("unexpected hydrated embeddable YouTube metadata: %+v", ytOK)
	}

	// Embedding-disabled YouTube video status detection
	noEmbedResp, err := http.Get(ts.URL + "/api/videos/yt_YT_NO_EMBED")
	if err != nil {
		t.Fatalf("get non-embeddable youtube video failed: %v", err)
	}
	defer noEmbedResp.Body.Close()
	if noEmbedResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK with embed_disabled metadata, got %d", noEmbedResp.StatusCode)
	}
	var ytNoEmbed models.Video
	if err := json.NewDecoder(noEmbedResp.Body).Decode(&ytNoEmbed); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if ytNoEmbed.AvailabilityStatus != "embed_disabled" {
		t.Fatalf("expected availabilityStatus=embed_disabled, got %+v", ytNoEmbed)
	}
}

func TestCapacitorOriginAndNativeOAuthRedirect(t *testing.T) {
	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("config.Load failed: %v", err)
	}
	hasHttpsLocal := false
	hasCapLocal := false
	for _, o := range cfg.FrontendOrigins {
		if o == "https://localhost" {
			hasHttpsLocal = true
		}
		if o == "capacitor://localhost" {
			hasCapLocal = true
		}
	}
	if !hasHttpsLocal || !hasCapLocal {
		t.Fatalf("expected FrontendOrigins to always allow https://localhost and capacitor://localhost, got %+v", cfg.FrontendOrigins)
	}

	_, srv := newFullTestServer(t, "")
	srv.Cfg.FrontendOrigins = cfg.FrontendOrigins
	srv.Cfg.GoogleClientID = "test-google-client-id"
	srv.Cfg.GoogleClientSecret = "test-google-secret"
	srv.Cfg.GoogleRedirectURI = "https://api.tubeplus.example.com/api/auth/google/callback"
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	// Verify CORS preflight/response permits Capacitor Android https://localhost origin
	corsReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/home?page=1&limit=4", nil)
	corsReq.Header.Set("Origin", "https://localhost")
	corsResp, err := http.DefaultClient.Do(corsReq)
	if err != nil {
		t.Fatalf("capacitor origin CORS request failed: %v", err)
	}
	corsResp.Body.Close()
	if got := corsResp.Header.Get("Access-Control-Allow-Origin"); got != "https://localhost" {
		t.Fatalf("expected Access-Control-Allow-Origin=https://localhost, got %q", got)
	}

	// Verify Google OAuth state encodes native deep link redirectOrigin=com.tubeplus.app://app when requested
	authResp, err := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=" + url.QueryEscape("com.tubeplus.app://app"))
	if err != nil {
		t.Fatalf("google auth url request failed: %v", err)
	}
	defer authResp.Body.Close()
	var body map[string]any
	if err := json.NewDecoder(authResp.Body).Decode(&body); err != nil {
		t.Fatalf("decode google auth url failed: %v", err)
	}
	if enabled, _ := body["enabled"].(bool); !enabled {
		t.Fatalf("expected google auth url enabled=true, got %+v", body)
	}
	authURL, _ := body["authUrl"].(string)
	if !strings.Contains(authURL, "accounts.google.com") {
		t.Fatalf("expected valid Google auth URL, got %q", authURL)
	}
}

func TestRenderEnvNormalizationAndRootHealth(t *testing.T) {
	t.Setenv("FRONTEND_URL", "tubeplus-frontend.onrender.com")
	t.Setenv("RENDER_EXTERNAL_URL", "https://tubeplus-backend.onrender.com")
	t.Setenv("APP_BASE_URL", "")
	t.Setenv("GOOGLE_REDIRECT_URI", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("config.Load failed: %v", err)
	}
	if cfg.AppBaseURL != "https://tubeplus-backend.onrender.com" {
		t.Fatalf("expected RENDER_EXTERNAL_URL fallback for AppBaseURL, got %q", cfg.AppBaseURL)
	}
	if cfg.GoogleRedirectURI != "https://tubeplus-backend.onrender.com/api/auth/google/callback" {
		t.Fatalf("unexpected GoogleRedirectURI: %q", cfg.GoogleRedirectURI)
	}

	_, srv := newFullTestServer(t, "")
	srv.Cfg.FrontendOrigins = cfg.FrontendOrigins
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	for _, path := range []string{"/", "/healthz", "/api/health"} {
		req, _ := http.NewRequest(http.MethodGet, ts.URL+path, nil)
		req.Header.Set("Origin", "https://tubeplus-frontend.onrender.com")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("GET %s failed: %v", path, err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 on %s, got %d", path, resp.StatusCode)
		}
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "https://tubeplus-frontend.onrender.com" {
			t.Fatalf("expected normalized HTTPS origin CORS header on %s, got %q", path, got)
		}
	}
}

func TestOAuthDynamicRedirectAndMultiQueryShortsPagination(t *testing.T) {
	// 1. Verify production config resolves separate Google Sign-In and YouTube Connect HTTPS URIs
	//    and never turns localhost into https://localhost or leaks localhost when RENDER_EXTERNAL_URL is set.
	t.Setenv("ENV", "production")
	t.Setenv("JWT_SECRET", "prod-jwt-secret-key-at-least-32-characters")
	t.Setenv("MEDIA_SIGNING_SECRET", "prod-media-secret-key-at-least-32-characters")
	t.Setenv("GOOGLE_CLIENT_ID", "470118975542-webclient.apps.googleusercontent.com")
	t.Setenv("RENDER_EXTERNAL_URL", "https://tubeplus-backend.onrender.com")
	t.Setenv("APP_BASE_URL", "http://localhost:8080")
	t.Setenv("GOOGLE_REDIRECT_URI", "http://localhost:8080/api/auth/google/callback")
	t.Setenv("YOUTUBE_REDIRECT_URI", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("production config.Load failed: %v", err)
	}
	if cfg.GoogleRedirectURI != "https://tubeplus-backend.onrender.com/api/auth/google/callback" {
		t.Fatalf("expected RENDER_EXTERNAL_URL Google redirect override in production, got %q", cfg.GoogleRedirectURI)
	}
	if cfg.YouTubeRedirectURI != "https://tubeplus-backend.onrender.com/api/youtube/connect/callback" {
		t.Fatalf("expected separate YouTube connect callback in production, got %q", cfg.YouTubeRedirectURI)
	}

	// 2. Verify GoogleAuthURL and YouTubeConnectURL use explicit configured HTTPS URIs,
	//    preserve state/nonce/PKCE, and ignore arbitrary forwarded Host/X-Forwarded-Proto headers.
	_, srv := newFullTestServer(t, "test-shorts-key")
	srv.Cfg.Env = "production"
	srv.Google.GoogleRedirectURI = cfg.GoogleRedirectURI
	srv.Google.YouTubeRedirectURI = cfg.YouTubeRedirectURI
	ts := httptest.NewServer(srv.Router())
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/auth/google/url?redirectOrigin="+url.QueryEscape("com.tubeplus.app://app"), nil)
	req.Host = "evil.attacker.example"
	req.Header.Set("X-Forwarded-Proto", "http")
	authResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("google auth url request failed: %v", err)
	}
	var authBody struct {
		Enabled bool   `json:"enabled"`
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(authResp.Body).Decode(&authBody)
	authResp.Body.Close()
	if !authBody.Enabled {
		t.Fatalf("expected GoogleAuthURL enabled=true")
	}
	parsedAuth, _ := url.Parse(authBody.AuthURL)
	aq := parsedAuth.Query()
	if gotRedir := aq.Get("redirect_uri"); gotRedir != "https://tubeplus-backend.onrender.com/api/auth/google/callback" {
		t.Fatalf("expected explicit configured HTTPS redirect_uri (ignoring forwarded headers), got %q", gotRedir)
	}
	if aq.Get("response_type") != "code" || !strings.Contains(aq.Get("scope"), "openid email profile") || !strings.Contains(aq.Get("scope"), "youtube.readonly") || aq.Get("code_challenge_method") != "S256" || aq.Get("nonce") == "" || aq.Get("state") == "" {
		t.Fatalf("expected state, nonce, PKCE S256, code, and openid email profile + youtube.readonly scope in %q", authBody.AuthURL)
	}

	// Check YouTube connect URL uses its separate /api/youtube/connect/callback URI
	tok, _ := registerUser(t, ts.URL, "oauth_checker", "oauth_checker@example.com", "secret123")
	ytReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/youtube/connect/url?redirectOrigin="+url.QueryEscape("com.tubeplus.app://app"), nil)
	ytReq.Header.Set("Authorization", "Bearer "+tok)
	ytReq.Host = "evil.attacker.example"
	ytReq.Header.Set("X-Forwarded-Proto", "http")
	ytResp, err := http.DefaultClient.Do(ytReq)
	if err != nil {
		t.Fatalf("youtube connect url request failed: %v", err)
	}
	var ytBody struct {
		Enabled bool   `json:"enabled"`
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(ytResp.Body).Decode(&ytBody)
	ytResp.Body.Close()
	parsedYT, _ := url.Parse(ytBody.AuthURL)
	if gotYTRedir := parsedYT.Query().Get("redirect_uri"); gotYTRedir != "https://tubeplus-backend.onrender.com/api/youtube/connect/callback" {
		t.Fatalf("expected explicit YouTube connect callback URI, got %q", gotYTRedir)
	}

	// Refuse localhost OAuth redirect in production instead of deriving from request headers
	srv.Google.GoogleRedirectURI = "http://localhost:8080/api/auth/google/callback"
	badResp, err := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=" + url.QueryEscape("com.tubeplus.app://app"))
	if err != nil {
		t.Fatalf("bad redirect check failed: %v", err)
	}
	var badBody struct {
		Enabled bool `json:"enabled"`
	}
	_ = json.NewDecoder(badResp.Body).Decode(&badBody)
	badResp.Body.Close()
	if badBody.Enabled {
		t.Fatalf("expected production GoogleAuthURL to refuse localhost redirect URI")
	}

	// 3. Verify multi-query Shorts discovery advances across queries and deduplicates
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch r.URL.Path {
		case "/search":
			queryTerm := q.Get("q")
			vidID := "SHORT_A_001"
			if strings.Contains(queryTerm, "trending") {
				vidID = "SHORT_B_002"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id":      map[string]string{"kind": "youtube#video", "videoId": vidID},
						"snippet": map[string]any{"title": "Mock Short " + vidID, "channelId": "UC_S1", "channelTitle": "Shorts Creator"},
					},
				},
			})
		case "/videos":
			id := q.Get("id")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": id,
						"snippet": map[string]any{
							"title":        "Mock Short " + id,
							"channelId":    "UC_S1",
							"channelTitle": "Shorts Creator",
							"publishedAt":  "2026-06-01T10:00:00Z",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT42S"},
						"statistics":     map[string]string{"viewCount": "15000", "likeCount": "900"},
						"status":         map[string]any{"embeddable": true},
					},
				},
			})
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)

	p1, err := srv.YT.FetchShortFormCandidates(context.Background(), "", 10)
	if err != nil || len(p1.Videos) < 2 {
		t.Fatalf("expected multi-query shorts batch to combine queries when batch < limit, got err=%v len=%d", err, len(p1.Videos))
	}
	if !strings.HasPrefix(p1.NextPageToken, "sq:") {
		t.Fatalf("expected multi-query cursor nextPageToken, got %q", p1.NextPageToken)
	}

	// 4. Verify bounded cache eviction under capacity
	c := cache.New(time.Minute)
	defer c.Close()
	for i := 0; i < 2600; i++ {
		c.Set("k_"+strconv.Itoa(i), i)
	}
	c.Set("final-key", "ok")
	if v, ok := c.Get("final-key"); !ok || v != "ok" {
		t.Fatalf("expected cache to store new key cleanly after bounded eviction")
	}
}

func TestPersonalizedHomeActivitiesSubscriptionsAndAccountIsolation(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	tokA, userA := registerUser(t, ts.URL, "yt_alpha", "alpha@example.com", "secret123")
	tokB, _ := registerUser(t, ts.URL, "yt_beta", "beta@example.com", "secret123")

	var activitiesHits, tokenRefreshHits int
	mockQuota := false
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if mockQuota {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"quotaExceeded"}]}}`))
			return
		}
		switch r.URL.Path {
		case "/token":
			tokenRefreshHits++
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "fresh-access-tok",
				"expires_in":   3600,
			})
		case "/activities":
			activitiesHits++
			if q.Get("home") == "true" {
				// Simulate deprecated empty response per Google Data API v3 docs
				_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		case "/subscriptions":
			pt := q.Get("pageToken")
			if pt == "" {
				items := make([]map[string]any, 0, 50)
				for i := 1; i <= 50; i++ {
					items = append(items, map[string]any{
						"snippet": map[string]any{
							"title":       "SubChannel_" + strconv.Itoa(i),
							"description": "Channel bio",
							"resourceId":  map[string]string{"channelId": "UC_SUB_" + strconv.Itoa(i)},
							"thumbnails":  map[string]any{"high": map[string]string{"url": "https://example.com/a.jpg"}},
						},
					})
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"nextPageToken": "sub_page_2", "items": items})
				return
			}
			items := make([]map[string]any, 0, 15)
			for i := 51; i <= 65; i++ {
				items = append(items, map[string]any{
					"snippet": map[string]any{
						"title":       "SubChannel_" + strconv.Itoa(i),
						"description": "Channel bio",
						"resourceId":  map[string]string{"channelId": "UC_SUB_" + strconv.Itoa(i)},
						"thumbnails":  map[string]any{"high": map[string]string{"url": "https://example.com/a.jpg"}},
					},
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
		case "/channels":
			ids := strings.Split(q.Get("id"), ",")
			items := make([]map[string]any, 0, len(ids))
			for _, id := range ids {
				items = append(items, map[string]any{
					"id":             id,
					"snippet":        map[string]any{"thumbnails": map[string]any{"high": map[string]string{"url": "https://example.com/" + id + ".jpg"}}},
					"contentDetails": map[string]any{"relatedPlaylists": map[string]string{"uploads": "UU_" + id}},
					"statistics":     map[string]string{"subscriberCount": "5000"},
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
		case "/playlistItems":
			plID := q.Get("playlistId")
			chSuffix := strings.TrimPrefix(plID, "UU_")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"snippet": map[string]any{
							"title":       "Latest Upload " + chSuffix,
							"publishedAt": "2026-12-08T10:00:00Z",
							"resourceId":  map[string]string{"videoId": "VID_" + chSuffix},
						},
						"contentDetails": map[string]string{"videoId": "VID_" + chSuffix, "videoPublishedAt": "2026-12-08T10:00:00Z"},
					},
					{
						"snippet": map[string]any{
							"title":       "Short Upload #shorts " + chSuffix,
							"publishedAt": "2026-12-08T09:00:00Z",
							"resourceId":  map[string]string{"videoId": "SHRT_" + chSuffix},
						},
						"contentDetails": map[string]string{"videoId": "SHRT_" + chSuffix, "videoPublishedAt": "2026-12-08T09:00:00Z"},
					},
				},
			})
		case "/videos":
			if q.Get("chart") == "mostPopular" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"items": []map[string]any{
						{
							"id": "GEN_POP_1",
							"snippet": map[string]any{
								"title":        "Generic Popular Video",
								"channelId":    "UC_GENERIC",
								"channelTitle": "Generic Channel",
								"publishedAt":  "2026-12-07T00:00:00Z",
								"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/gen.jpg"}},
							},
							"contentDetails": map[string]string{"duration": "PT4M20S"},
							"statistics":     map[string]string{"viewCount": "99000", "likeCount": "1200"},
							"status":         map[string]any{"embeddable": true},
						},
					},
				})
				return
			}
			ids := strings.Split(q.Get("id"), ",")
			items := make([]map[string]any, 0, len(ids))
			for _, id := range ids {
				dur := "PT5M10S"
				title := "Subscription Video " + id
				if strings.HasPrefix(id, "SHRT_") {
					dur = "PT35S"
					title = "Sub Short #shorts " + id
				}
				items = append(items, map[string]any{
					"id": id,
					"snippet": map[string]any{
						"title":        title,
						"channelId":    "UC_SUB_1",
						"channelTitle": "SubChannel_1",
						"publishedAt":  "2026-12-08T10:00:00Z",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/subv.jpg"}},
					},
					"contentDetails": map[string]string{"duration": dur},
					"statistics":     map[string]string{"viewCount": "24000", "likeCount": "800"},
					"status":         map[string]any{"embeddable": true},
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)
	srv.Google.TokenEndpoint = mockYT.URL + "/token"
	srv.Google.YouTubeAPIBase = mockYT.URL

	// Seed expired YouTube connection for userA
	_ = srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       userA.ID,
		ChannelID:    "UC_OWNER_A",
		ChannelTitle: "Alpha Studio",
		AccessToken:  "old-tok",
		RefreshToken: "refresh-tok-a",
		TokenExpiry:  time.Now().Add(-5 * time.Minute),
	})

	// 1. Concurrent token refresh deduplication
	errCh := make(chan error, 5)
	for i := 0; i < 5; i++ {
		go func() {
			conn, _ := srv.Store.GetYouTubeConnection(context.Background(), userA.ID)
			_, _, e := srv.Google.EnsureValidAccessToken(context.Background(), conn)
			errCh <- e
		}()
	}
	for i := 0; i < 5; i++ {
		if e := <-errCh; e != nil {
			t.Fatalf("concurrent EnsureValidAccessToken failed: %v", e)
		}
	}
	if tokenRefreshHits != 1 {
		t.Fatalf("expected deduplicated single token refresh, got %d", tokenRefreshHits)
	}

	// 2. Subscriptions feed supports >50 subscriptions (65 returned across 2 pages)
	subFeedResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/subscriptions/feed?limit=15&page=1", tokA, nil)
	if subFeedResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on subscriptions feed, got %d", subFeedResp.StatusCode)
	}
	var subFeed models.YouTubeSubscriptionsFeedResponse
	_ = json.NewDecoder(subFeedResp.Body).Decode(&subFeed)
	subFeedResp.Body.Close()
	if !subFeed.Connected || subFeed.TotalChannels != 65 || len(subFeed.Items) == 0 {
		t.Fatalf("expected 65 subscriptions and enriched videos, got connected=%v totalChannels=%d items=%d", subFeed.Connected, subFeed.TotalChannels, len(subFeed.Items))
	}

	// 3. Personalized For You Home feed vs isolated disconnected user B
	homeAResp := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=12", tokA, nil)
	var homeA models.PaginatedVideos
	_ = json.NewDecoder(homeAResp.Body).Decode(&homeA)
	homeAResp.Body.Close()
	if !homeA.Personalized || homeA.ChannelTitle != "Alpha Studio" || homeA.ActivityCheck == nil || activitiesHits == 0 {
		t.Fatalf("expected personalized home feed + activities check for connected user A, got %+v", homeA)
	}

	homeBResp := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=12", tokB, nil)
	var homeB models.PaginatedVideos
	_ = json.NewDecoder(homeBResp.Body).Decode(&homeB)
	homeBResp.Body.Close()
	if homeB.Personalized || homeB.ChannelTitle != "" {
		t.Fatalf("expected generic unpersonalized feed for user B without account leak, got %+v", homeB)
	}

	// 4. Quota limit handling + Disconnect cleanup
	mockQuota = true
	quotaResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/subscriptions/feed?refresh=true", tokA, nil)
	var quotaFeed models.YouTubeSubscriptionsFeedResponse
	_ = json.NewDecoder(quotaResp.Body).Decode(&quotaFeed)
	quotaResp.Body.Close()
	if !quotaFeed.QuotaLimited {
		t.Fatalf("expected QuotaLimited=true on 429 quotaExceeded, got %+v", quotaFeed)
	}
	mockQuota = false

	delResp := doAuthed(t, ts.URL, http.MethodDelete, "/api/youtube/connect", tokA, nil)
	delResp.Body.Close()
	afterDelResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/subscriptions/feed", tokA, nil)
	var afterDel models.YouTubeSubscriptionsFeedResponse
	_ = json.NewDecoder(afterDelResp.Body).Decode(&afterDel)
	afterDelResp.Body.Close()
	if afterDel.Connected {
		t.Fatalf("expected Connected=false after disconnect, got %+v", afterDel)
	}
}

func TestYouTubeLikedVideosFallbackScopeErrorsRateSyncAndHomePagination(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	tokA, userA := registerUser(t, ts.URL, "liked_alpha", "liked_alpha@example.com", "secret123")

	// Verify YouTubeConnection struct carries stateless playlist metadata without SQL migrations
	_ = models.YouTubeConnection{UploadsPlaylistID: "UU_A", LikesPlaylistID: "LL_A"}

	var mode string // "normal", "fallback", "empty", "forbidden", "unauthorized", "quota"
	var rateHits int
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if mode == "quota" {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"quotaExceeded"}]}}`))
			return
		}
		if mode == "unauthorized" && r.URL.Path == "/videos" && q.Get("myRating") == "like" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if mode == "forbidden" && (r.URL.Path == "/videos" || r.URL.Path == "/playlistItems") {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"insufficientPermissions"}]}}`))
			return
		}
		switch r.URL.Path {
		case "/channels":
			if q.Get("mine") == "true" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"items": []map[string]any{
						{
							"id":      "UC_MY_LK",
							"snippet": map[string]any{"title": "Liked Studio", "customUrl": "@likedstudio"},
							"contentDetails": map[string]any{
								"relatedPlaylists": map[string]string{
									"uploads": "UU_MY_LK",
									"likes":   "LL_MY_LK",
								},
							},
							"statistics": map[string]string{"subscriberCount": "320", "videoCount": "14"},
						},
					},
				})
				return
			}
			ids := strings.Split(q.Get("id"), ",")
			chItems := make([]map[string]any, 0, len(ids))
			for _, id := range ids {
				chItems = append(chItems, map[string]any{
					"id":             id,
					"snippet":        map[string]any{"thumbnails": map[string]any{"high": map[string]string{"url": "https://example.com/" + id + ".jpg"}}},
					"contentDetails": map[string]any{"relatedPlaylists": map[string]string{"uploads": "UU_" + id}},
					"statistics":     map[string]string{"subscriberCount": "1500"},
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": chItems})
		case "/subscriptions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"snippet": map[string]any{"title": "Zebra Tech", "resourceId": map[string]string{"channelId": "UC_Z"}}},
					{"snippet": map[string]any{"title": "Alpha Code", "resourceId": map[string]string{"channelId": "UC_A"}}},
				},
			})
		case "/activities":
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		case "/playlistItems":
			plID := q.Get("playlistId")
			if plID == "LL_MY_LK" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"pageInfo": map[string]int64{"totalResults": 1},
					"items": []map[string]any{
						{"contentDetails": map[string]string{"videoId": "FALLBACK_LK1"}},
					},
				})
				return
			}
			suf := strings.TrimPrefix(plID, "UU_")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"snippet":        map[string]any{"title": "Video " + suf, "publishedAt": "2026-12-08T11:00:00Z", "resourceId": map[string]string{"videoId": "VID_" + suf}},
						"contentDetails": map[string]string{"videoId": "VID_" + suf},
					},
				},
			})
		case "/videos":
			if q.Get("myRating") == "like" {
				if mode == "empty" || mode == "fallback" {
					_ = json.NewEncoder(w).Encode(map[string]any{"pageInfo": map[string]int64{"totalResults": 0}, "items": []any{}})
					return
				}
				pt := q.Get("pageToken")
				if pt == "LIKED_P2" {
					_ = json.NewEncoder(w).Encode(map[string]any{
						"pageInfo": map[string]int64{"totalResults": 2},
						"items": []map[string]any{
							{
								"id": "LK_2",
								"snippet": map[string]any{
									"title":        "Liked Video Two",
									"channelId":    "UC_A",
									"channelTitle": "Alpha Code",
									"publishedAt":  "2026-12-07T10:00:00Z",
									"categoryId":   "28",
									"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/lk2.jpg"}},
								},
								"contentDetails": map[string]string{"duration": "PT3M10S"},
								"statistics":     map[string]string{"viewCount": "5000", "likeCount": "250"},
								"status":         map[string]any{"embeddable": true, "privacyStatus": "public"},
							},
						},
					})
					return
				}
				_ = json.NewEncoder(w).Encode(map[string]any{
					"nextPageToken": "LIKED_P2",
					"pageInfo":      map[string]int64{"totalResults": 2},
					"items": []map[string]any{
						{
							"id": "LK_1",
							"snippet": map[string]any{
								"title":        "Liked Video One",
								"channelId":    "UC_Z",
								"channelTitle": "Zebra Tech",
								"publishedAt":  "2026-12-08T08:00:00Z",
								"categoryId":   "28",
								"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/lk1.jpg"}},
							},
							"contentDetails": map[string]string{"duration": "PT6M00S"},
							"statistics":     map[string]string{"viewCount": "12000", "likeCount": "900"},
							"status":         map[string]any{"embeddable": true, "privacyStatus": "public"},
						},
					},
				})
				return
			}
			if q.Get("chart") == "mostPopular" {
				items := make([]map[string]any, 0, 30)
				for i := 1; i <= 30; i++ {
					items = append(items, map[string]any{
						"id": "POP_" + strconv.Itoa(i),
						"snippet": map[string]any{
							"title":        "Popular India " + strconv.Itoa(i),
							"channelId":    "UC_IN_" + strconv.Itoa(i),
							"channelTitle": "India Creator " + strconv.Itoa(i),
							"publishedAt":  "2026-12-08T06:00:00Z",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/in.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT4M00S"},
						"statistics":     map[string]string{"viewCount": "50000", "likeCount": "1000"},
						"status":         map[string]any{"embeddable": true},
					})
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
				return
			}
			ids := strings.Split(q.Get("id"), ",")
			items := make([]map[string]any, 0, len(ids))
			for _, id := range ids {
				items = append(items, map[string]any{
					"id": id,
					"snippet": map[string]any{
						"title":        "Enriched " + id,
						"channelId":    "UC_A",
						"channelTitle": "Alpha Code",
						"publishedAt":  "2026-12-08T11:00:00Z",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/" + id + ".jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT4M10S"},
					"statistics":     map[string]string{"viewCount": "3400", "likeCount": "120"},
					"status":         map[string]any{"embeddable": true, "privacyStatus": "public"},
				})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
		case "/videos/rate":
			rateHits++
			w.WriteHeader(http.StatusNoContent)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)
	srv.Google.YouTubeAPIBase = mockYT.URL
	srv.Google.YouTubeAPIURL = mockYT.URL + "/channels?part=snippet,contentDetails,statistics&mine=true"

	// 1. Disconnected user returns connected=false cleanly
	discResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked", tokA, nil)
	var discBody models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(discResp.Body).Decode(&discBody)
	discResp.Body.Close()
	if discBody.Connected {
		t.Fatalf("expected connected=false before linking YouTube")
	}

	// Connect read-only account with LikesPlaylistID empty at first for normal myRating test
	_ = srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       userA.ID,
		ChannelID:    "UC_MY_LK",
		ChannelTitle: "Liked Studio",
		AccessToken:  "valid-ro-tok",
		RefreshToken: "secret-refresh-never-leak",
		TokenExpiry:  time.Now().Add(time.Hour),
		Scope:        "https://www.googleapis.com/auth/youtube.readonly",
	})

	// 2. Normal paginated liked videos (Page 1 & Page 2) + zero token leak check
	p1Resp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked", tokA, nil)
	rawBytes, _ := io.ReadAll(p1Resp.Body)
	p1Resp.Body.Close()
	rawStr := string(rawBytes)
	if strings.Contains(rawStr, "valid-ro-tok") || strings.Contains(rawStr, "secret-refresh-never-leak") {
		t.Fatalf("OAuth token leaked in /api/youtube/liked response")
	}
	var p1 models.YouTubeLikedVideosResponse
	_ = json.Unmarshal(rawBytes, &p1)
	if !p1.Connected || len(p1.Items) != 1 || p1.Items[0].SourceID != "LK_1" || p1.NextPageToken != "LIKED_P2" || p1.Method != "videos_myRating" {
		t.Fatalf("unexpected page 1 liked videos response: %+v", p1)
	}

	p2Resp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked?pageToken=LIKED_P2", tokA, nil)
	var p2 models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(p2Resp.Body).Decode(&p2)
	p2Resp.Body.Close()
	if len(p2.Items) != 1 || p2.Items[0].SourceID != "LK_2" || p2.HasMore {
		t.Fatalf("unexpected page 2 liked videos response: %+v", p2)
	}

	// 3. Fallback to relatedPlaylists.likes when myRating returns empty
	mode = "fallback"
	fbResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked?refresh=true", tokA, nil)
	var fb models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(fbResp.Body).Decode(&fb)
	fbResp.Body.Close()
	if fb.Method != "likes_playlist" || len(fb.Items) != 1 || fb.Items[0].SourceID != "FALLBACK_LK1" {
		t.Fatalf("expected likes_playlist fallback item, got %+v", fb)
	}

	// 4. Error differentiation: missing_scope vs token_expired vs quota_exceeded vs clean empty
	mode = "forbidden"
	forbResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked?refresh=true", tokA, nil)
	var forb models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(forbResp.Body).Decode(&forb)
	forbResp.Body.Close()
	if forb.ErrorCode != "missing_scope" || !forb.ReconnectNeeded {
		t.Fatalf("expected missing_scope + reconnectNeeded, got %+v", forb)
	}

	mode = "unauthorized"
	unauthResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked?refresh=true", tokA, nil)
	var unauth models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(unauthResp.Body).Decode(&unauth)
	unauthResp.Body.Close()
	if unauth.ErrorCode != "token_expired" || !unauth.ReconnectNeeded {
		t.Fatalf("expected token_expired + reconnectNeeded, got %+v", unauth)
	}

	mode = "quota"
	qResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/liked?refresh=true", tokA, nil)
	var qr models.YouTubeLikedVideosResponse
	_ = json.NewDecoder(qResp.Body).Decode(&qr)
	qResp.Body.Close()
	if qr.ErrorCode != "quota_exceeded" || !qr.QuotaLimited {
		t.Fatalf("expected quota_exceeded + quotaLimited, got %+v", qr)
	}
	mode = "normal"

	// 5. Alphabetical subscriptions sorting + Home fy: cursor pagination without duplicates
	subSortResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/subscriptions/feed?subSort=alphabetical&refresh=true", tokA, nil)
	var subSorted models.YouTubeSubscriptionsFeedResponse
	_ = json.NewDecoder(subSortResp.Body).Decode(&subSorted)
	subSortResp.Body.Close()
	if len(subSorted.Channels) != 2 || subSorted.Channels[0].Name != "Alpha Code" {
		t.Fatalf("expected alphabetical subscription order [Alpha Code, Zebra Tech], got %+v", subSorted.Channels)
	}

	h1Resp := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=5", tokA, nil)
	var h1 models.PaginatedVideos
	_ = json.NewDecoder(h1Resp.Body).Decode(&h1)
	h1Resp.Body.Close()
	if !h1.Personalized || len(h1.Items) != 5 || !strings.HasPrefix(h1.NextPageToken, "fy:5:") {
		t.Fatalf("expected fy:5 cursor on personalized home page 1, got count=%d token=%q", len(h1.Items), h1.NextPageToken)
	}
	h2Resp := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=5&pageToken="+url.QueryEscape(h1.NextPageToken), tokA, nil)
	var h2 models.PaginatedVideos
	_ = json.NewDecoder(h2Resp.Body).Decode(&h2)
	h2Resp.Body.Close()
	if len(h2.Items) == 0 || h2.Items[0].ID == h1.Items[0].ID {
		t.Fatalf("expected page 2 items distinct from page 1, got page1[0]=%s page2[0]=%v", h1.Items[0].ID, h2.Items)
	}

	// 6. ToggleLike enforces write-scope check before calling videos.rate
	roLikeResp := doAuthed(t, ts.URL, http.MethodPost, "/api/videos/yt_LK_1/like", tokA, nil)
	var roLike map[string]any
	_ = json.NewDecoder(roLikeResp.Body).Decode(&roLike)
	roLikeResp.Body.Close()
	if rateHits != 0 || roLike["youtubeSynced"] != false {
		t.Fatalf("expected zero videos.rate calls under readonly scope, hits=%d body=%+v", rateHits, roLike)
	}

	_ = srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       userA.ID,
		ChannelID:    "UC_MY_LK",
		ChannelTitle: "Liked Studio",
		AccessToken:  "valid-rw-tok",
		RefreshToken: "secret-refresh-never-leak",
		TokenExpiry:  time.Now().Add(time.Hour),
		Scope:        "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.force-ssl",
	})
	rwLikeResp := doAuthed(t, ts.URL, http.MethodPost, "/api/videos/yt_LK_2/like", tokA, nil)
	var rwLike map[string]any
	_ = json.NewDecoder(rwLikeResp.Body).Decode(&rwLike)
	rwLikeResp.Body.Close()
	if rateHits != 1 || rwLike["youtubeSynced"] != true {
		t.Fatalf("expected videos.rate sync with force-ssl scope, hits=%d body=%+v", rateHits, rwLike)
	}
}

func TestPublicOAuthProductionHomepageAndIsolatedUserTokens(t *testing.T) {
	// 1. Verify token encryption at rest & legacy plaintext compatibility
	key := auth.DeriveTokenKey("super-secret-production-token-key-32-chars")
	otherKey := auth.DeriveTokenKey("different-wrong-production-token-key-32")
	enc, err := auth.EncryptToken(key, "ya29.secret-refresh-token")
	if err != nil {
		t.Fatalf("EncryptToken failed: %v", err)
	}
	if !strings.HasPrefix(enc, "enc:v1:") || strings.Contains(enc, "ya29.secret-refresh-token") {
		t.Fatalf("expected ciphertext with enc:v1: prefix, got %q", enc)
	}
	dec, err := auth.DecryptToken(key, enc)
	if err != nil || dec != "ya29.secret-refresh-token" {
		t.Fatalf("DecryptToken mismatch: dec=%q err=%v", dec, err)
	}
	if _, err := auth.DecryptToken(otherKey, enc); err == nil {
		t.Fatal("expected DecryptToken to fail with wrong key")
	}
	if emptyEnc, err := auth.EncryptToken(key, ""); err != nil || emptyEnc != "" {
		t.Fatalf("expected empty token to stay empty, got %q err=%v", emptyEnc, err)
	}
	if legacyDec, err := auth.DecryptToken(key, "legacy-plaintext-token"); err != nil || legacyDec != "legacy-plaintext-token" {
		t.Fatalf("expected legacy plaintext token passthrough, got %q err=%v", legacyDec, err)
	}

	// 2. Verify production config defaults homepage to https://tubeplus-frontend.onrender.com (no DATABASE_URL)
	t.Setenv("ENV", "production")
	t.Setenv("JWT_SECRET", "prod-jwt-secret-key-at-least-32-characters")
	t.Setenv("MEDIA_SIGNING_SECRET", "prod-media-secret-key-at-least-32-characters")
	t.Setenv("GOOGLE_CLIENT_ID", "470118975542-webclient.apps.googleusercontent.com")
	t.Setenv("FRONTEND_URL", "")
	t.Setenv("FRONTEND_ORIGINS", "")
	t.Setenv("RENDER_EXTERNAL_URL", "")
	t.Setenv("APP_BASE_URL", "")
	t.Setenv("GOOGLE_REDIRECT_URI", "")
	t.Setenv("YOUTUBE_REDIRECT_URI", "")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("production config.Load failed: %v", err)
	}
	if len(cfg.FrontendOrigins) == 0 || cfg.FrontendOrigins[0] != "https://tubeplus-frontend.onrender.com" {
		t.Fatalf("expected primary homepage origin https://tubeplus-frontend.onrender.com, got %+v", cfg.FrontendOrigins)
	}
	if cfg.GoogleRedirectURI != "https://tubeplus-backend.onrender.com/api/auth/google/callback" {
		t.Fatalf("expected production Google redirect URI, got %q", cfg.GoogleRedirectURI)
	}
	if cfg.YouTubeRedirectURI != "https://tubeplus-backend.onrender.com/api/youtube/connect/callback" {
		t.Fatalf("expected production YouTube redirect URI, got %q", cfg.YouTubeRedirectURI)
	}

	// 3. End-to-end Google Sign-In + YouTube Connect for two independent users
	ts, srv := newFullTestServer(t, "")
	srv.Cfg.Env = "production"
	srv.Cfg.FrontendOrigins = cfg.FrontendOrigins
	srv.Google.GoogleRedirectURI = cfg.GoogleRedirectURI
	srv.Google.YouTubeRedirectURI = cfg.YouTubeRedirectURI

	privKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("rsa generate failed: %v", err)
	}
	const kid = "public-oauth-kid"
	nB64 := base64.RawURLEncoding.EncodeToString(privKey.PublicKey.N.Bytes())
	eB64 := base64.RawURLEncoding.EncodeToString(big.NewInt(int64(privKey.PublicKey.E)).Bytes())
	signID := func(sub, email, name, nonce string) string {
		claims := auth.GoogleIDClaims{
			Sub:           sub,
			Email:         email,
			EmailVerified: true,
			Name:          name,
			Nonce:         nonce,
			RegisteredClaims: jwt.RegisteredClaims{
				Issuer:    "https://accounts.google.com",
				Audience:  jwt.ClaimStrings{srv.Cfg.GoogleClientID},
				ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
				IssuedAt:  jwt.NewNumericDate(time.Now()),
			},
		}
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		tok.Header["kid"] = kid
		s, _ := tok.SignedString(privKey)
		return s
	}

	var curSub, curEmail, curName, curNonce, curAccess, curRefresh, curScope, curChanID, curChanTitle string
	mockGoogle := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/certs":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"keys": []map[string]string{{"kid": kid, "kty": "RSA", "alg": "RS256", "n": nB64, "e": eB64}},
			})
		case "/token":
			_ = r.ParseForm()
			if curScope == "openid email profile" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"access_token": curAccess,
					"expires_in":   3600,
					"id_token":     signID(curSub, curEmail, curName, curNonce),
					"token_type":   "Bearer",
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token":  curAccess,
				"refresh_token": curRefresh,
				"expires_in":    3600,
				"scope":         curScope,
				"token_type":    "Bearer",
			})
		case "/channels":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{{
					"id": curChanID,
					"snippet": map[string]any{
						"title":     curChanTitle,
						"customUrl": "@" + strings.ToLower(curChanID),
					},
					"statistics": map[string]string{"subscriberCount": "100", "videoCount": "5"},
				}},
			})
		}
	}))
	defer mockGoogle.Close()
	srv.Google.JWKSEndpoint = mockGoogle.URL + "/certs"
	srv.Google.TokenEndpoint = mockGoogle.URL + "/token"
	srv.Google.YouTubeAPIURL = mockGoogle.URL + "/channels"

	noRedirect := &http.Client{CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

	runFlow := func(sub, email, name, accessTok, refreshTok, chanID, chanTitle string) (string, models.UserProfile) {
		// Step A: Google Sign-In
		uResp, err := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=" + url.QueryEscape("https://tubeplus-frontend.onrender.com"))
		if err != nil || uResp.StatusCode != http.StatusOK {
			t.Fatalf("google auth url failed for %s: %v / %d", email, err, uResp.StatusCode)
		}
		var uOut struct {
			Enabled bool   `json:"enabled"`
			AuthURL string `json:"authUrl"`
		}
		_ = json.NewDecoder(uResp.Body).Decode(&uOut)
		uResp.Body.Close()
		parsed, _ := url.Parse(uOut.AuthURL)
		curSub, curEmail, curName, curNonce = sub, email, name, parsed.Query().Get("nonce")
		curAccess, curScope = "id-access-"+sub, "openid email profile"

		cbResp, err := noRedirect.Get(ts.URL + "/api/auth/google/callback?state=" + url.QueryEscape(parsed.Query().Get("state")) + "&code=code-" + sub)
		if err != nil || cbResp.StatusCode != http.StatusFound {
			t.Fatalf("google callback failed for %s: %v / %d", email, err, cbResp.StatusCode)
		}
		loc := cbResp.Header.Get("Location")
		cbResp.Body.Close()
		if !strings.HasPrefix(loc, "https://tubeplus-frontend.onrender.com/auth/callback?code=") {
			t.Fatalf("expected callback redirect to https://tubeplus-frontend.onrender.com/auth/callback, got %q", loc)
		}
		locU, _ := url.Parse(loc)
		exResp := doAuthed(t, ts.URL, http.MethodPost, "/api/auth/oauth/exchange", "", map[string]string{"code": locU.Query().Get("code")})
		var exOut struct {
			Token string             `json:"token"`
			User  models.UserProfile `json:"user"`
		}
		_ = json.NewDecoder(exResp.Body).Decode(&exOut)
		exResp.Body.Close()

		// Step B: YouTube Account Connect
		ytURLResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/connect/url?redirectOrigin="+url.QueryEscape("https://tubeplus-frontend.onrender.com"), exOut.Token, nil)
		var ytURLOut struct {
			Enabled bool   `json:"enabled"`
			AuthURL string `json:"authUrl"`
		}
		_ = json.NewDecoder(ytURLResp.Body).Decode(&ytURLOut)
		ytURLResp.Body.Close()
		ytParsed, _ := url.Parse(ytURLOut.AuthURL)
		if gotScope := ytParsed.Query().Get("scope"); gotScope != "https://www.googleapis.com/auth/youtube.readonly" {
			t.Fatalf("expected minimal readonly scope, got %q", gotScope)
		}

		curAccess, curRefresh, curScope = accessTok, refreshTok, "https://www.googleapis.com/auth/youtube.readonly"
		curChanID, curChanTitle = chanID, chanTitle

		ytCB, err := noRedirect.Get(ts.URL + "/api/youtube/connect/callback?state=" + url.QueryEscape(ytParsed.Query().Get("state")) + "&code=yt-" + sub)
		if err != nil || ytCB.StatusCode != http.StatusFound {
			t.Fatalf("youtube callback failed for %s: %v / %d", email, err, ytCB.StatusCode)
		}
		ytLoc := ytCB.Header.Get("Location")
		ytCB.Body.Close()
		if ytLoc != "https://tubeplus-frontend.onrender.com/profile?yt=connected" {
			t.Fatalf("expected redirect to https://tubeplus-frontend.onrender.com/profile?yt=connected, got %q", ytLoc)
		}
		return exOut.Token, exOut.User
	}

	tokAlice, alice := runFlow("sub-alice", "alice@gmail.com", "Alice", "yt-acc-alice", "yt-ref-alice", "UC_ALICE", "Alice Channel")
	tokBob, bob := runFlow("sub-bob", "bob@gmail.com", "Bob", "yt-acc-bob", "yt-ref-bob", "UC_BOB", "Bob Channel")

	if alice.ID == bob.ID {
		t.Fatalf("expected distinct user IDs for Alice and Bob, got %s", alice.ID)
	}
	connA, err := srv.Store.GetYouTubeConnection(context.Background(), alice.ID)
	if err != nil || connA.ChannelID != "UC_ALICE" || connA.AccessToken != "yt-acc-alice" || connA.RefreshToken != "yt-ref-alice" {
		t.Fatalf("Alice connection mismatch: err=%v conn=%+v", err, connA)
	}
	connB, err := srv.Store.GetYouTubeConnection(context.Background(), bob.ID)
	if err != nil || connB.ChannelID != "UC_BOB" || connB.AccessToken != "yt-acc-bob" || connB.RefreshToken != "yt-ref-bob" {
		t.Fatalf("Bob connection mismatch: err=%v conn=%+v", err, connB)
	}

	// Disconnecting Alice must not affect Bob
	delA := doAuthed(t, ts.URL, http.MethodDelete, "/api/youtube/connect", tokAlice, nil)
	delA.Body.Close()
	if _, err := srv.Store.GetYouTubeConnection(context.Background(), alice.ID); err == nil {
		t.Fatal("expected Alice YouTube connection to be deleted")
	}
	accB := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/account", tokBob, nil)
	rawB, _ := io.ReadAll(accB.Body)
	accB.Body.Close()
	if !strings.Contains(string(rawB), "Bob Channel") || strings.Contains(string(rawB), "yt-acc-bob") || strings.Contains(string(rawB), "yt-ref-bob") {
		t.Fatalf("expected Bob channel intact without leaking tokens, got %s", string(rawB))
	}

	// Granular consent denial (token missing youtube.readonly scope) redirects cleanly with yt_error
	ytDeniedURL := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/connect/url?redirectOrigin="+url.QueryEscape("https://tubeplus-frontend.onrender.com"), tokBob, nil)
	var deniedOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(ytDeniedURL.Body).Decode(&deniedOut)
	ytDeniedURL.Body.Close()
	deniedParsed, _ := url.Parse(deniedOut.AuthURL)
	curScope = "openid email"
	deniedCB, _ := noRedirect.Get(ts.URL + "/api/youtube/connect/callback?state=" + url.QueryEscape(deniedParsed.Query().Get("state")) + "&code=yt-denied")
	deniedLoc := deniedCB.Header.Get("Location")
	deniedCB.Body.Close()
	if !strings.Contains(deniedLoc, "/profile?yt_error=") {
		t.Fatalf("expected yt_error redirect when youtube.readonly scope is missing, got %q", deniedLoc)
	}
}

func TestStatelessEncryptedCookieAcrossColdRestart(t *testing.T) {
	// Encrypt a YouTubeConnection cookie cleanly inside Server A (via /api/youtube/connect/callback or direct cookie),
	// then replay the JWT + tubeplus_yt_conn cookie against Server B (brand-new empty EphemeralStore, zero database).
	mockGoogle := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token":  "yt-stateless-acc",
				"refresh_token": "yt-stateless-ref",
				"expires_in":    3600,
				"scope":         "https://www.googleapis.com/auth/youtube.readonly",
			})
		case "/channels":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "UC_STATELESS_ALICE",
						"snippet": map[string]any{
							"title":     "Stateless Alice",
							"customUrl": "@statelessalice",
						},
						"statistics": map[string]any{"subscriberCount": "123", "videoCount": "4"},
						"contentDetails": map[string]any{
							"relatedPlaylists": map[string]string{"uploads": "UU_ALICE", "likes": "LL_ALICE"},
						},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockGoogle.Close()

	tsA, srvA := newFullTestServer(t, "test-key")
	srvA.Cfg.TokenEncryptionKey = "shared-stateless-token-encryption-key-32"
	srvA.Google.TokenEndpoint = mockGoogle.URL + "/token"
	srvA.Google.YouTubeAPIURL = mockGoogle.URL + "/channels"
	srvA.Google.YouTubeAPIBase = mockGoogle.URL

	tokA, userA := registerUser(t, tsA.URL, "stateless_alice", "stateless_alice@example.com", "secret123")
	urlResp := doAuthed(t, tsA.URL, http.MethodGet, "/api/youtube/connect/url", tokA, nil)
	var urlBody struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(urlResp.Body).Decode(&urlBody)
	urlResp.Body.Close()
	parsed, _ := url.Parse(urlBody.AuthURL)
	stateParam := parsed.Query().Get("state")

	noRedirect := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	cbResp, err := noRedirect.Get(tsA.URL + "/api/youtube/connect/callback?state=" + url.QueryEscape(stateParam) + "&code=ok-stateless")
	if err != nil {
		t.Fatalf("connect callback failed: %v", err)
	}
	var ytCookie *http.Cookie
	for _, c := range cbResp.Cookies() {
		if c.Name == "tubeplus_yt_conn" {
			ytCookie = c
		}
	}
	cbResp.Body.Close()
	if ytCookie == nil || ytCookie.Value == "" || strings.Contains(ytCookie.Value, "yt-stateless-ref") {
		t.Fatalf("expected encrypted tubeplus_yt_conn cookie, got %+v", ytCookie)
	}

	// Simulate cold backend restart: Server B has the exact same JWT_SECRET & TokenEncryptionKey, empty EphemeralStore
	tsB, srvB := newFullTestServer(t, "test-key")
	srvB.Cfg.TokenEncryptionKey = srvA.Cfg.TokenEncryptionKey

	// 1. User A's profile & YouTube connection hydrate automatically without RAM/DB entry
	reqProf, _ := http.NewRequest(http.MethodGet, tsB.URL+"/api/user/profile", nil)
	reqProf.Header.Set("Authorization", "Bearer "+tokA)
	profResp, err := http.DefaultClient.Do(reqProf)
	if err != nil || profResp.StatusCode != http.StatusOK {
		t.Fatalf("expected /api/user/profile to hydrate from JWT after restart, got %d (%v)", profResp.StatusCode, err)
	}
	profResp.Body.Close()

	reqYT, _ := http.NewRequest(http.MethodGet, tsB.URL+"/api/youtube/account", nil)
	reqYT.Header.Set("Authorization", "Bearer "+tokA)
	reqYT.AddCookie(ytCookie)
	ytResp, err := http.DefaultClient.Do(reqYT)
	if err != nil || ytResp.StatusCode != http.StatusOK {
		t.Fatalf("expected /api/youtube/account 200 on cold server B, got %v", err)
	}
	var accBody struct {
		Connected bool `json:"connected"`
		Channel   struct {
			UserID       string `json:"userId"`
			ChannelID    string `json:"channelId"`
			ChannelTitle string `json:"channelTitle"`
		} `json:"channel"`
	}
	_ = json.NewDecoder(ytResp.Body).Decode(&accBody)
	ytResp.Body.Close()
	if !accBody.Connected || accBody.Channel.ChannelID != "UC_STATELESS_ALICE" || accBody.Channel.UserID != userA.ID {
		t.Fatalf("expected encrypted cookie to restore Alice's channel across restart, got %+v", accBody)
	}

	// 2. Strict user isolation: User B presenting Alice's cookie must NOT see Alice's channel
	tokB, _ := registerUser(t, tsB.URL, "other_bob", "other_bob@example.com", "secret123")
	reqOther, _ := http.NewRequest(http.MethodGet, tsB.URL+"/api/youtube/account", nil)
	reqOther.Header.Set("Authorization", "Bearer "+tokB)
	reqOther.AddCookie(ytCookie)
	otherResp, err := http.DefaultClient.Do(reqOther)
	if err != nil {
		t.Fatalf("other user request failed: %v", err)
	}
	var otherAcc struct {
		Connected bool `json:"connected"`
	}
	_ = json.NewDecoder(otherResp.Body).Decode(&otherAcc)
	otherResp.Body.Close()
	if otherAcc.Connected {
		t.Fatal("expected strict user isolation: Bob must not decrypt/claim Alice's YouTube cookie")
	}
}
