package tests

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/handlers"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func buildStandaloneTestServer(t *testing.T, dpEnabled bool) (*handlers.Server, *state.EphemeralStore, *auth.GoogleService, *httptest.Server) {
	t.Helper()
	store := state.NewEphemeralStore()
	googleSvc := auth.NewGoogleService("test-client-id", "test-secret", "http://localhost/cb", "http://localhost/ytcb")
	googleSvc.SetDataPortability(dpEnabled, "http://localhost/dpcb")
	cfg := &config.Config{
		Env:                        "development",
		JWTSecret:                  "test-jwt-secret-key-at-least-32-chars",
		MediaSigningSecret:         "test-media-secret-key-at-least-32-chars",
		TokenEncryptionKey:         "test-token-encryption-key-32-chars",
		JWTTTL:                     24 * time.Hour,
		FrontendOrigins:            []string{"http://localhost:5173"},
		RateLimitRPS:               1000,
		RateLimitBurst:             1000,
		DataPortabilityEnabled:     dpEnabled,
		DataPortabilityRedirectURI: "http://localhost/dpcb",
	}
	srv := &handlers.Server{
		Cfg:    cfg,
		Store:  store,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Google: googleSvc,
	}
	ts := httptest.NewServer(srv.Router())
	t.Cleanup(ts.Close)
	return srv, store, googleSvc, ts
}

func makeTakeoutZipBytes(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f, err := zw.Create("Takeout/YouTube and YouTube Music/history/watch-history.json")
	if err != nil {
		t.Fatal(err)
	}
	payload := `[
		{"header":"YouTube","title":"Watched Go Systems Design","titleUrl":"https://www.youtube.com/watch?v=goSys000001","subtitles":[{"name":"Systems Channel","url":"https://www.youtube.com/channel/UC_SYS_1"}],"time":"2026-12-20T10:00:00Z"},
		{"header":"YouTube","title":"Watched Go Systems Design","titleUrl":"https://www.youtube.com/watch?v=goSys000001","subtitles":[{"name":"Systems Channel","url":"https://www.youtube.com/channel/UC_SYS_1"}],"time":"2026-12-21T11:30:00Z"},
		{"header":"YouTube","title":"Watched Rust Async Deep Dive","titleUrl":"https://www.youtube.com/watch?v=rustAsy0002","subtitles":[{"name":"Rust Lab","url":"https://www.youtube.com/channel/UC_RUST_1"}],"time":"2026-12-21T14:00:00Z"}
	]`
	if _, err := f.Write([]byte(payload)); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestHistorySourcesHonestCapabilities(t *testing.T) {
	srv, store, _, ts := buildStandaloneTestServer(t, false)
	uid := "user_sources_1"
	_ = store.CreateUser(context.Background(), models.UserProfile{
		ID:        uid,
		Username:  "alice",
		Email:     "alice@example.com",
		Role:      "user",
		GoogleSub: "google-sub-alice",
		CreatedAt: time.Now().UTC(),
	})
	_ = store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       uid,
		ChannelID:    "UC_ALICE",
		ChannelTitle: "Alice Channel",
		Scope:        "openid email profile https://www.googleapis.com/auth/youtube.readonly",
		ConnectedAt:  time.Now().UTC(),
	})
	tok, _ := auth.GenerateUserJWT(srv.Cfg.JWTSecret, auth.Claims{
		UserID:    uid,
		Username:  "alice",
		Email:     "alice@example.com",
		Role:      "user",
		GoogleSub: "google-sub-alice",
	}, time.Hour)

	// Unauthenticated must return 401
	unauthResp, err := http.Get(ts.URL + "/api/user/history/sources")
	if err != nil {
		t.Fatal(err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", unauthResp.StatusCode)
	}

	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/sources", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
	var out models.HistorySourcesResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if !out.GoogleAuthenticated || !out.YouTubeConnected || !out.YouTubeHasReadScope {
		t.Fatalf("expected Google + YouTube readonly flags true, got %+v", out)
	}
	if out.ExternalYouTubeObservable {
		t.Fatal("externalYouTubeObservable must be false for standalone web app")
	}
	if out.DataPortabilityEnabled {
		t.Fatal("expected dataPortabilityEnabled=false")
	}
	byID := map[string]models.HistorySourceCapability{}
	for _, src := range out.Sources {
		byID[src.ID] = src
	}
	if byID["youtube_data_api_watch_history"].HistoricalAccessible {
		t.Fatal("YouTube Data API v3 watchHistory must not claim accessible")
	}
	if byID["google_data_portability"].Status != "requires_approval" {
		t.Fatalf("expected requires_approval, got %q", byID["google_data_portability"].Status)
	}
	if byID["google_takeout_fallback"].Status != "manual_fallback" {
		t.Fatalf("expected manual_fallback, got %q", byID["google_takeout_fallback"].Status)
	}
}

func TestDataPortabilitySeparateOAuthAndSyncPipeline(t *testing.T) {
	srv, store, googleSvc, ts := buildStandaloneTestServer(t, true)
	zipBytes := makeTakeoutZipBytes(t)

	var pollCount int32
	var revokeHits int32
	var resetHits int32
	mockGoogle := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/v1/portabilityArchive:initiate":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"archiveJobId":"job_dp_123","accessType":"one_time"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/v1/archiveJobs/job_dp_123/portabilityArchiveState":
			w.Header().Set("Content-Type", "application/json")
			n := atomic.AddInt32(&pollCount, 1)
			if n == 1 {
				_, _ = w.Write([]byte(`{"state":"IN_PROGRESS"}`))
				return
			}
			_, _ = w.Write([]byte(`{"state":"COMPLETE","urls":["http://` + r.Host + `/archive.zip"]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/archive.zip":
			w.Header().Set("Content-Type", "application/zip")
			_, _ = w.Write(zipBytes)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/authorization:reset":
			atomic.AddInt32(&resetHits, 1)
			_, _ = w.Write([]byte(`{}`))
		case r.Method == http.MethodPost && r.URL.Path == "/revoke":
			atomic.AddInt32(&revokeHits, 1)
			_, _ = w.Write([]byte(`{}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockGoogle.Close()

	googleSvc.DataPortabilityBaseURL = mockGoogle.URL + "/v1"
	googleSvc.RevocationEndpoint = mockGoogle.URL + "/revoke"

	uid := "user_dp_1"
	_ = store.CreateUser(context.Background(), models.UserProfile{
		ID:        uid,
		Username:  "euuser",
		Email:     "eu@example.com",
		Role:      "user",
		GoogleSub: "google-sub-eu",
		CreatedAt: time.Now().UTC(),
	})
	tok, _ := auth.GenerateUserJWT(srv.Cfg.JWTSecret, auth.Claims{
		UserID:    uid,
		Username:  "euuser",
		Email:     "eu@example.com",
		Role:      "user",
		GoogleSub: "google-sub-eu",
	}, time.Hour)

	// 1. Auth URL must request ONLY dataportability.myactivity.youtube (never mixed with youtube.readonly/openid)
	authURLStr, _, err := googleSvc.CreateDataPortabilityAuthURL(uid, "http://localhost:5173", "")
	if err != nil {
		t.Fatal(err)
	}
	parsedU, _ := url.Parse(authURLStr)
	if parsedU.Query().Get("scope") != auth.DataPortabilityYouTubeActivityScope {
		t.Fatalf("unexpected Data Portability scope: %q", parsedU.Query().Get("scope"))
	}

	// 2. Store authorized DP connection and start archive sync
	_ = store.SaveDataPortabilityConnection(context.Background(), models.DataPortabilityConnection{
		UserID:       uid,
		Scope:        auth.DataPortabilityYouTubeActivityScope,
		AccessToken:  "dp-access-token",
		RefreshToken: "dp-refresh-token",
		TokenExpiry:  time.Now().UTC().Add(time.Hour),
		ConnectedAt:  time.Now().UTC(),
	})

	syncReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/data-portability/sync", nil)
	syncReq.Header.Set("Authorization", "Bearer "+tok)
	syncResp, err := http.DefaultClient.Do(syncReq)
	if err != nil {
		t.Fatal(err)
	}
	defer syncResp.Body.Close()
	var syncBody map[string]any
	_ = json.NewDecoder(syncResp.Body).Decode(&syncBody)
	if syncBody["archiveJobId"] != "job_dp_123" || syncBody["state"] != "IN_PROGRESS" {
		t.Fatalf("unexpected sync response: %+v", syncBody)
	}

	// 3. First status poll -> IN_PROGRESS
	stReq1, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/data-portability/status/job_dp_123", nil)
	stReq1.Header.Set("Authorization", "Bearer "+tok)
	stResp1, _ := http.DefaultClient.Do(stReq1)
	var stBody1 map[string]any
	_ = json.NewDecoder(stResp1.Body).Decode(&stBody1)
	stResp1.Body.Close()
	if stBody1["state"] != "IN_PROGRESS" {
		t.Fatalf("expected IN_PROGRESS, got %+v", stBody1)
	}

	// 4. Second status poll -> COMPLETE & parses all 3 events (preserving repeated watch!)
	stReq2, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/data-portability/status/job_dp_123", nil)
	stReq2.Header.Set("Authorization", "Bearer "+tok)
	stResp2, _ := http.DefaultClient.Do(stReq2)
	var stBody2 struct {
		State    string                             `json:"state"`
		Imported int                                `json:"imported"`
		Entries  []models.ImportedWatchHistoryEntry `json:"entries"`
	}
	_ = json.NewDecoder(stResp2.Body).Decode(&stBody2)
	stResp2.Body.Close()
	if stBody2.State != "COMPLETE" || stBody2.Imported != 3 || len(stBody2.Entries) != 3 {
		t.Fatalf("expected COMPLETE with 3 entries, got %+v", stBody2)
	}
	if stBody2.Entries[0].Source != "google_data_portability" {
		t.Fatalf("expected source google_data_portability, got %q", stBody2.Entries[0].Source)
	}

	// 5. Reject untrusted non-Google archive download URLs (SSRF guard)
	if _, dlErr := googleSvc.DownloadPortabilityArchive(context.Background(), "https://evil.example.com/archive.zip", t.TempDir()+"/bad.zip"); dlErr == nil {
		t.Fatal("expected SSRF guard to reject untrusted download URL")
	}

	// 6. Disconnect calls authorization:reset remotely
	discReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/user/history/data-portability", nil)
	discReq.Header.Set("Authorization", "Bearer "+tok)
	discResp, _ := http.DefaultClient.Do(discReq)
	var discBody map[string]any
	_ = json.NewDecoder(discResp.Body).Decode(&discBody)
	discResp.Body.Close()
	if discBody["remoteRevoked"] != true || atomic.LoadInt32(&resetHits) != 1 {
		t.Fatalf("expected remote authorization:reset, got %+v hits=%d", discBody, atomic.LoadInt32(&resetHits))
	}

	// 7. DisconnectYouTube calls Google OAuth revocation endpoint
	_ = store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       uid,
		ChannelID:    "UC_DP",
		Scope:        "https://www.googleapis.com/auth/youtube.readonly",
		RefreshToken: "yt-refresh-tok",
		ConnectedAt:  time.Now().UTC(),
	})
	ytDiscReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/youtube/connect", nil)
	ytDiscReq.Header.Set("Authorization", "Bearer "+tok)
	ytDiscResp, _ := http.DefaultClient.Do(ytDiscReq)
	var ytDiscBody map[string]any
	_ = json.NewDecoder(ytDiscResp.Body).Decode(&ytDiscBody)
	ytDiscResp.Body.Close()
	if ytDiscBody["remoteRevoked"] != true || atomic.LoadInt32(&revokeHits) != 1 {
		t.Fatalf("expected remote OAuth revocation, got %+v hits=%d", ytDiscBody, atomic.LoadInt32(&revokeHits))
	}
}
