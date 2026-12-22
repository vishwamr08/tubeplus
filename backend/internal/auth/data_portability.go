package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const (
	// DataPortabilityYouTubeActivityScope is Google's official Data Portability API scope covering
	// YouTube My Activity (including watch history and search history).
	// NOTE: Per Google documentation, Data Portability scopes MUST NOT be mixed with standard
	// Google Sign-In or YouTube Data API scopes in the same OAuth authorization request, and
	// availability is restricted to EEA, UK, and Switzerland on verified/approved projects.
	DataPortabilityYouTubeActivityScope = "https://www.googleapis.com/auth/dataportability.myactivity.youtube"
	DataPortabilityResourceGroup        = "myactivity.youtube"
	maxDataPortabilityDownloadBytes     = 200 << 20 // 200 MiB
)

type PortabilityJobInitResult struct {
	ArchiveJobID string `json:"archiveJobId"`
	AccessType   string `json:"accessType"`
}

type PortabilityArchiveState struct {
	State string   `json:"state"` // IN_PROGRESS | COMPLETE | FAILED | CANCELLED | STATE_UNSPECIFIED
	URLs  []string `json:"urls"`
}

// CreateDataPortabilityAuthURL builds a separate PKCE S256 OAuth URL requesting ONLY the
// Data Portability YouTube Activity scope (never mixed with openid/email/profile/youtube.readonly).
func (g *GoogleService) CreateDataPortabilityAuthURL(userID, frontendBase, overrideRedirectURI string) (string, string, error) {
	if !g.Enabled() {
		return "", "", errors.New("Google OAuth is not configured")
	}
	if !g.DataPortabilityEnabled {
		return "", "", errors.New("Google Data Portability API is not enabled on this deployment (requires Google approval and is restricted to EEA/UK/Switzerland)")
	}
	if strings.TrimSpace(userID) == "" {
		return "", "", errors.New("authenticated user required")
	}
	redirectURI := strings.TrimRight(strings.TrimSpace(overrideRedirectURI), "/")
	if redirectURI == "" {
		redirectURI = strings.TrimRight(strings.TrimSpace(g.DataPortabilityRedirectURI), "/")
	}
	if redirectURI == "" {
		return "", "", errors.New("DATA_PORTABILITY_REDIRECT_URI is not configured")
	}

	state := randomURLToken(24)
	verifier := randomURLToken(32)
	g.saveState(state, oauthPendingState{
		Purpose:      "data_portability",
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
	q.Set("scope", DataPortabilityYouTubeActivityScope)
	q.Set("access_type", "offline")
	q.Set("state", state)
	q.Set("code_challenge", pkceS256Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	q.Set("prompt", "consent")
	return g.AuthEndpoint + "?" + q.Encode(), state, nil
}

// EnsureValidDataPortabilityToken refreshes the Data Portability access token if expired.
func (g *GoogleService) EnsureValidDataPortabilityToken(ctx context.Context, conn *models.DataPortabilityConnection) (string, *models.DataPortabilityConnection, error) {
	if conn == nil {
		return "", nil, ErrYouTubeUnauthorized
	}
	if conn.AccessToken != "" && (conn.TokenExpiry.IsZero() || time.Now().UTC().Before(conn.TokenExpiry.Add(-2*time.Minute))) {
		return conn.AccessToken, nil, nil
	}
	if strings.TrimSpace(conn.RefreshToken) == "" {
		return "", nil, ErrYouTubeUnauthorized
	}
	refreshed, err := g.RefreshYouTubeToken(ctx, conn.RefreshToken)
	if err != nil {
		return "", nil, err
	}
	cpy := *conn
	cpy.AccessToken = refreshed.AccessToken
	if refreshed.RefreshToken != "" {
		cpy.RefreshToken = refreshed.RefreshToken
	}
	cpy.TokenExpiry = time.Now().UTC().Add(time.Duration(refreshed.ExpiresIn) * time.Second)
	return cpy.AccessToken, &cpy, nil
}

func (g *GoogleService) dpBaseURL() string {
	base := strings.TrimRight(strings.TrimSpace(g.DataPortabilityBaseURL), "/")
	if base == "" {
		return "https://dataportability.googleapis.com/v1"
	}
	return base
}

// InitiateYouTubeActivityArchive starts an official Google Data Portability archive job for myactivity.youtube.
func (g *GoogleService) InitiateYouTubeActivityArchive(ctx context.Context, accessToken string) (*PortabilityJobInitResult, error) {
	if strings.TrimSpace(accessToken) == "" {
		return nil, ErrYouTubeUnauthorized
	}
	body := `{"resources":["` + DataPortabilityResourceGroup + `"]}`
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.dpBaseURL()+"/portabilityArchive:initiate", strings.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Type", "application/json")
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, ErrYouTubeUnauthorized
	}
	if resp.StatusCode == http.StatusForbidden {
		return nil, ErrYouTubeForbiddenScope
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, ErrYouTubeQuotaExceeded
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("data portability initiate failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	var res PortabilityJobInitResult
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, err
	}
	if strings.TrimSpace(res.ArchiveJobID) == "" {
		return nil, errors.New("data portability API returned no archiveJobId")
	}
	return &res, nil
}

// GetPortabilityArchiveState polls an existing Google Data Portability archive job.
func (g *GoogleService) GetPortabilityArchiveState(ctx context.Context, accessToken, jobID string) (*PortabilityArchiveState, error) {
	cleanID := strings.TrimSpace(jobID)
	if cleanID == "" {
		return nil, errors.New("jobId is required")
	}
	ep := g.dpBaseURL() + "/archiveJobs/" + url.PathEscape(cleanID) + "/portabilityArchiveState"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ep, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, ErrYouTubeUnauthorized
	}
	if resp.StatusCode == http.StatusForbidden {
		return nil, ErrYouTubeForbiddenScope
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("data portability state failed (%d)", resp.StatusCode)
	}
	var st PortabilityArchiveState
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil, err
	}
	return &st, nil
}

// ResetDataPortabilityAuthorization calls authorization:reset so the user's Data Portability grant is cleanly revoked.
func (g *GoogleService) ResetDataPortabilityAuthorization(ctx context.Context, accessToken string) error {
	if strings.TrimSpace(accessToken) == "" {
		return errors.New("empty access token")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.dpBaseURL()+"/authorization:reset", strings.NewReader("{}"))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Content-Type", "application/json")
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("data portability authorization reset failed (%d)", resp.StatusCode)
	}
	return nil
}

func isAllowedPortabilityArchiveURL(rawURL string, customBaseURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return false
	}
	// Allow local httptest base URLs when DataPortabilityBaseURL is overridden in unit tests
	if customBaseURL != "" && strings.Contains(customBaseURL, "127.0.0.1") {
		if baseU, bErr := url.Parse(customBaseURL); bErr == nil && baseU.Host == u.Host {
			return true
		}
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "storage.googleapis.com" ||
		strings.HasSuffix(host, ".storage.googleapis.com") ||
		strings.HasSuffix(host, ".googleapis.com") ||
		strings.HasSuffix(host, ".googleusercontent.com")
}

// DownloadPortabilityArchive downloads a signed Google Data Portability archive safely to disk.
func (g *GoogleService) DownloadPortabilityArchive(ctx context.Context, signedURL string, destPath string) (int64, error) {
	if !isAllowedPortabilityArchiveURL(signedURL, g.DataPortabilityBaseURL) {
		return 0, errors.New("untrusted portability archive download URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, signedURL, nil)
	if err != nil {
		return 0, err
	}
	resp, err := g.HTTP.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return 0, fmt.Errorf("archive download failed (%d)", resp.StatusCode)
	}
	f, err := os.Create(destPath)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	written, err := io.Copy(f, io.LimitReader(resp.Body, maxDataPortabilityDownloadBytes+1))
	if err != nil {
		return 0, err
	}
	if written > maxDataPortabilityDownloadBytes {
		return 0, errors.New("data portability archive exceeds 200 MB safety limit")
	}
	return written, nil
}
