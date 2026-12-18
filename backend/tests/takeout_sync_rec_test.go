package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func TestTakeoutParserJSONAndHTML(t *testing.T) {
	jsonPayload := `[
		{
			"header": "YouTube",
			"title": "Watched Distributed Systems Lecture 1",
			"titleUrl": "https://www.youtube.com/watch?v=abcDEF12345",
			"subtitles": [{"name": "MIT OpenCourseWare", "url": "https://www.youtube.com/channel/UCEBb1b_L6zDS3xTUrIALZOw"}],
			"time": "2026-12-10T10:00:00Z"
		},
		{
			"header": "YouTube",
			"title": "Watched Go Concurrency Patterns",
			"titleUrl": "https://youtu.be/xyz98765432",
			"subtitles": [{"name": "Go Talks", "url": "https://www.youtube.com/@gotalks"}],
			"time": "2026-12-11T12:00:00Z"
		}
	]`
	jsonEntries, err := state.ParseGoogleTakeoutHistory([]byte(jsonPayload), "watch-history.json")
	if err != nil {
		t.Fatalf("ParseGoogleTakeoutHistory JSON failed: %v", err)
	}
	if len(jsonEntries) != 2 {
		t.Fatalf("expected 2 JSON entries, got %d", len(jsonEntries))
	}
	if jsonEntries[0].VideoID != "yt_xyz98765432" || jsonEntries[0].Title != "Go Concurrency Patterns" {
		t.Fatalf("unexpected newest entry: %+v", jsonEntries[0])
	}
	if jsonEntries[1].ChannelID != "yt_UCEBb1b_L6zDS3xTUrIALZOw" {
		t.Fatalf("expected extracted channelId, got %q", jsonEntries[1].ChannelID)
	}

	htmlPayload := `<html><body>
		<div class="content-cell mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=htmlVid0001">Systems Design Deep Dive</a><br><a href="https://www.youtube.com/channel/UC1234567890">Tech Lab</a><br>Dec 12, 2025, 3:04:05 PM UTC</div>
	</body></html>`
	htmlEntries, err := state.ParseGoogleTakeoutHistory([]byte(htmlPayload), "watch-history.html")
	if err != nil {
		t.Fatalf("ParseGoogleTakeoutHistory HTML failed: %v", err)
	}
	if len(htmlEntries) != 1 || htmlEntries[0].VideoID != "yt_htmlVid0001" || htmlEntries[0].ChannelName != "Tech Lab" {
		t.Fatalf("unexpected HTML entry: %+v", htmlEntries)
	}
}

func TestTakeoutImportHTTPEndpointsAndSnapshotRoundTrip(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	jwtTok, userProfile := registerUser(t, ts.URL, "takeout_user", "takeout@example.com", "secret123")

	// Import Takeout JSON via HTTP
	bodyBytes, _ := json.Marshal(map[string]string{
		"filename": "watch-history.json",
		"content":  `[{"header":"YouTube","title":"Watched Systems Talk","titleUrl":"https://www.youtube.com/watch?v=sysVid12345","subtitles":[{"name":"Systems Channel","url":"https://www.youtube.com/channel/UC999999999"}],"time":"2026-12-12T08:00:00Z"}]`,
	})
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/import-takeout", bytes.NewReader(bodyBytes))
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("import request failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 importing takeout, got %d", resp.StatusCode)
	}

	// Ensure TubePlus watch history stays clean and separate from imported Takeout history
	histReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history", nil)
	histReq.Header.Set("Authorization", "Bearer "+jwtTok)
	histResp, err := http.DefaultClient.Do(histReq)
	if err != nil {
		t.Fatalf("get history failed: %v", err)
	}
	var histPayload struct {
		Items []models.Video `json:"items"`
	}
	_ = json.NewDecoder(histResp.Body).Decode(&histPayload)
	histResp.Body.Close()
	if len(histPayload.Items) != 0 {
		t.Fatalf("expected TubePlus watch history to stay separate/empty, got %d items", len(histPayload.Items))
	}

	impReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/imports", nil)
	impReq.Header.Set("Authorization", "Bearer "+jwtTok)
	impResp, err := http.DefaultClient.Do(impReq)
	if err != nil {
		t.Fatalf("get imports failed: %v", err)
	}
	var summary models.ImportedWatchHistorySummary
	_ = json.NewDecoder(impResp.Body).Decode(&summary)
	impResp.Body.Close()
	if summary.Count != 1 || summary.Source != "google_takeout" || len(summary.Items) != 1 || summary.Items[0].VideoID != "yt_sysVid12345" {
		t.Fatalf("unexpected imported summary: %+v", summary)
	}

	// Snapshot save + reload round-trip preserves imported history
	snapPath := filepath.Join(t.TempDir(), "runtime_state.json")
	ep, ok := srv.Store.(*state.EphemeralStore)
	if !ok {
		t.Fatalf("expected EphemeralStore")
	}
	if err := ep.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("EnableSnapshot failed: %v", err)
	}
	if err := ep.SaveSnapshot(); err != nil {
		t.Fatalf("SaveSnapshot failed: %v", err)
	}

	reloaded := state.NewEphemeralStore()
	if err := reloaded.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("reload EnableSnapshot failed: %v", err)
	}
	reloadedSummary, err := reloaded.GetImportedHistory(context.Background(), userProfile.ID, 10)
	if err != nil || reloadedSummary.Count != 1 {
		t.Fatalf("expected snapshot round-trip to preserve imported history, got %+v err=%v", reloadedSummary, err)
	}
}

func TestYouTubeSyncHeaderTokenPersistence(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	jwtTok, userProfile := registerUser(t, ts.URL, "sync_hdr_user", "synchdr@example.com", "secret123")
	if err := srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       userProfile.ID,
		ChannelID:    "UC_HDR_TEST",
		ChannelTitle: "Header Test Channel",
		Scope:        "https://www.googleapis.com/auth/youtube.readonly",
		AccessToken:  "hdr-access-token",
		RefreshToken: "hdr-refresh-token",
		TokenExpiry:  time.Now().Add(time.Hour),
		ConnectedAt:  time.Now().UTC(),
	}); err != nil {
		t.Fatalf("SaveYouTubeConnection failed: %v", err)
	}

	// Fetch /api/youtube/account to receive X-TubePlus-YT-Token
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/youtube/account", nil)
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GetYouTubeAccount failed: %v", err)
	}
	ytHeaderTok := resp.Header.Get("X-TubePlus-YT-Token")
	resp.Body.Close()
	if ytHeaderTok == "" {
		t.Fatalf("expected X-TubePlus-YT-Token header to be emitted")
	}

	// Simulate stateless backend container restart wiping memory
	_ = srv.Store.DeleteYouTubeConnection(context.Background(), userProfile.ID)

	// Send X-TubePlus-YT-Token without cookies; backend should recover connection transparently
	req2, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/youtube/account", nil)
	req2.Header.Set("Authorization", "Bearer "+jwtTok)
	req2.Header.Set("X-TubePlus-YT-Token", ytHeaderTok)
	resp2, err := http.DefaultClient.Do(req2)
	if err != nil {
		t.Fatalf("GetYouTubeAccount recovery failed: %v", err)
	}
	var acct struct {
		Connected bool `json:"connected"`
		Channel   struct {
			ChannelID string `json:"channelId"`
		} `json:"channel"`
	}
	_ = json.NewDecoder(resp2.Body).Decode(&acct)
	resp2.Body.Close()
	if !acct.Connected || acct.Channel.ChannelID != "UC_HDR_TEST" {
		t.Fatalf("expected X-TubePlus-YT-Token to recover connection after restart, got %+v", acct)
	}
}
