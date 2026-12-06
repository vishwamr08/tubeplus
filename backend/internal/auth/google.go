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
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type GoogleIDClaims struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
	jwt.RegisteredClaims
}

type oauthPendingState struct {
	Purpose      string
	CodeVerifier string
	UserID       string
	FrontendBase string
	ExpiresAt    time.Time
}

type oneTimeSession struct {
	Token     string
	User      models.UserProfile
	ExpiresAt time.Time
}

type GoogleService struct {
	ClientID           string
	ClientSecret       string
	GoogleRedirectURI  string
	YouTubeRedirectURI string
	AuthEndpoint       string
	TokenEndpoint      string
	JWKSEndpoint       string
	YouTubeAPIURL      string
	HTTP               *http.Client

	mu        sync.Mutex
	states    map[string]oauthPendingState
	otCodes   map[string]oneTimeSession
	jwksCache map[string]*rsa.PublicKey
	jwksExp   time.Time
}

func NewGoogleService(clientID, clientSecret, googleRedirectURI, youtubeRedirectURI string) *GoogleService {
	return &GoogleService{
		ClientID:           strings.TrimSpace(clientID),
		ClientSecret:       strings.TrimSpace(clientSecret),
		GoogleRedirectURI:  strings.TrimSpace(googleRedirectURI),
		YouTubeRedirectURI: strings.TrimSpace(youtubeRedirectURI),
		AuthEndpoint:       "https://accounts.google.com/o/oauth2/v2/auth",
		TokenEndpoint:      "https://oauth2.googleapis.com/token",
		JWKSEndpoint:       "https://www.googleapis.com/oauth2/v3/certs",
		YouTubeAPIURL:      "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true",
		HTTP:               &http.Client{Timeout: 10 * time.Second},
		states:             make(map[string]oauthPendingState),
		otCodes:            make(map[string]oneTimeSession),
		jwksCache:          make(map[string]*rsa.PublicKey),
	}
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
	if !g.Enabled() {
		return "", "", errors.New("Google OAuth is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)")
	}
	state := randomURLToken(24)
	verifier := randomURLToken(32)
	g.saveState(state, oauthPendingState{
		Purpose:      "google_login",
		CodeVerifier: verifier,
		FrontendBase: frontendBase,
		ExpiresAt:    time.Now().Add(10 * time.Minute),
	})

	q := url.Values{}
	q.Set("client_id", g.ClientID)
	q.Set("redirect_uri", g.GoogleRedirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	q.Set("code_challenge", pkceS256Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	q.Set("prompt", "select_account")
	return g.AuthEndpoint + "?" + q.Encode(), state, nil
}

func (g *GoogleService) CreateYouTubeConnectURL(userID, frontendBase string) (string, string, error) {
	if !g.Enabled() {
		return "", "", errors.New("Google OAuth is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)")
	}
	if userID == "" {
		return "", "", errors.New("authenticated user required")
	}
	state := randomURLToken(24)
	verifier := randomURLToken(32)
	g.saveState(state, oauthPendingState{
		Purpose:      "youtube_connect",
		CodeVerifier: verifier,
		UserID:       userID,
		FrontendBase: frontendBase,
		ExpiresAt:    time.Now().Add(10 * time.Minute),
	})

	q := url.Values{}
	q.Set("client_id", g.ClientID)
	q.Set("redirect_uri", g.YouTubeRedirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "https://www.googleapis.com/auth/youtube.readonly")
	q.Set("access_type", "offline")
	q.Set("include_granted_scopes", "false")
	q.Set("state", state)
	q.Set("code_challenge", pkceS256Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	q.Set("prompt", "consent select_account")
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
	code := randomURLToken(24)
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	for k, v := range g.otCodes {
		if now.After(v.ExpiresAt) {
			delete(g.otCodes, k)
		}
	}
	g.otCodes[code] = oneTimeSession{
		Token:     token,
		User:      user,
		ExpiresAt: now.Add(2 * time.Minute),
	}
	return code
}

func (g *GoogleService) ConsumeOneTimeCode(code string) (string, models.UserProfile, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	sess, ok := g.otCodes[code]
	if !ok {
		return "", models.UserProfile{}, errors.New("invalid or expired session exchange code")
	}
	delete(g.otCodes, code)
	if time.Now().After(sess.ExpiresAt) {
		return "", models.UserProfile{}, errors.New("session exchange code expired")
	}
	return sess.Token, sess.User, nil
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
	form.Set("redirect_uri", redirectURI)
	form.Set("grant_type", "authorization_code")
	form.Set("code_verifier", codeVerifier)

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
		return nil, fmt.Errorf("google token exchange failed (%d)", resp.StatusCode)
	}
	var res TokenExchangeResult
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (g *GoogleService) VerifyGoogleIDToken(ctx context.Context, idToken string) (*GoogleIDClaims, error) {
	if g.ClientID == "" {
		return nil, errors.New("GOOGLE_CLIENT_ID not configured")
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
	}, jwt.WithAudience(g.ClientID), jwt.WithExpirationRequired())
	if err != nil {
		return nil, fmt.Errorf("google ID token verification failed: %w", err)
	}
	claims, ok := tok.Claims.(*GoogleIDClaims)
	if !ok || !tok.Valid {
		return nil, errors.New("invalid Google ID token claims")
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

// ResolveOrLinkUser finds an existing TubePlus account by Google Sub or verified Email (linking without duplicates), or creates a new one.
func ResolveOrLinkUser(ctx context.Context, store database.Store, claims *GoogleIDClaims) (*models.UserProfile, error) {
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
	username := fmt.Sprintf("%s_%s", baseUser, uuid.NewString()[:4])
	display := strings.TrimSpace(claims.Name)
	if display == "" {
		display = baseUser
	}
	user := models.UserProfile{
		ID:           uuid.NewString(),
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
				SubscriberCount string `json:"subscriberCount"`
				VideoCount      string `json:"videoCount"`
			} `json:"statistics"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	if len(payload.Items) == 0 {
		return nil, errors.New("no YouTube channel found on this Google account")
	}
	ch := payload.Items[0]
	subs, _ := strconv.ParseInt(ch.Statistics.SubscriberCount, 10, 64)
	vids, _ := strconv.ParseInt(ch.Statistics.VideoCount, 10, 64)
	thumb := ch.Snippet.Thumbnails.High.URL
	if thumb == "" {
		thumb = ch.Snippet.Thumbnails.Default.URL
	}
	expiry := time.Now().UTC().Add(time.Duration(tok.ExpiresIn) * time.Second)
	return &models.YouTubeConnection{
		UserID:          userID,
		ChannelID:       ch.ID,
		ChannelTitle:    ch.Snippet.Title,
		ChannelHandle:   ch.Snippet.CustomURL,
		Description:     ch.Snippet.Description,
		ThumbnailURL:    thumb,
		SubscriberCount: subs,
		VideoCount:      vids,
		Scope:           tok.Scope,
		ConnectedAt:     time.Now().UTC(),
		AccessToken:     tok.AccessToken,
		RefreshToken:    tok.RefreshToken,
		TokenExpiry:     expiry,
	}, nil
}
