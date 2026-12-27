package tests

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/config"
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
		<div class="content-cell mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=htmlVidIST1">India Takeout Clip</a><br><a href="https://www.youtube.com/channel/UC1234567891">Dev India</a><br>Dec 16, 2026, 6:48:15 PM IST</div>
		<div class="content-cell mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=htmlVidGMT5">GMT Short Offset Clip</a><br><a href="https://www.youtube.com/channel/UC1234567892">Cloud Talk</a><br>Dec 15, 2026, 12:00:00 PM GMT+5:30</div>
	</body></html>`
	htmlEntries, err := state.ParseGoogleTakeoutHistory([]byte(htmlPayload), "watch-history.html")
	if err != nil {
		t.Fatalf("ParseGoogleTakeoutHistory HTML failed: %v", err)
	}
	if len(htmlEntries) != 3 {
		t.Fatalf("expected 3 HTML entries, got %d", len(htmlEntries))
	}
	if htmlEntries[0].VideoID != "yt_htmlVidIST1" || htmlEntries[0].WatchedAt.Format(time.RFC3339) != "2026-12-16T13:18:15Z" {
		t.Fatalf("expected IST timestamp converted to 2026-12-16T13:18:15Z, got %+v", htmlEntries[0])
	}
	if htmlEntries[1].VideoID != "yt_htmlVidGMT5" || htmlEntries[1].WatchedAt.Format(time.RFC3339) != "2026-12-15T06:30:00Z" {
		t.Fatalf("expected GMT+5:30 timestamp converted to 2026-12-15T06:30:00Z, got %+v", htmlEntries[1])
	}
	if htmlEntries[2].VideoID != "yt_htmlVid0001" || htmlEntries[2].ChannelName != "Tech Lab" {
		t.Fatalf("unexpected HTML entry: %+v", htmlEntries[2])
	}
}

func TestTakeoutImportHTTPEndpointsAndSnapshotRoundTrip(t *testing.T) {
	prevFlag := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = true
	defer func() { config.EnableYouTubeHistoryImport = prevFlag }()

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

func TestTakeoutWrappedObjectZIPSearchPaginationAndDelete(t *testing.T) {
	prevFlag := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = true
	defer func() { config.EnableYouTubeHistoryImport = prevFlag }()

	ts, _ := newFullTestServer(t, "test-yt-key")
	jwtTok, _ := registerUser(t, ts.URL, "zip_takeout_user", "ziptakeout@example.com", "secret123")

	wrappedJSON := `{
		"source": "Google Takeout YouTube watch-history.html",
		"formatVersion": 1,
		"total": 3,
		"items": [
			{"videoId": "vidAAA11111", "title": "Go Concurrency Deep Dive", "channel": "Go Lab", "watchedAt": "2026-12-16T18:48:15+05:30", "url": "https://www.youtube.com/watch?v=vidAAA11111"},
			{"videoId": "vidBBB22222", "title": "Funny Clip #shorts", "channel": "Shorts Maker", "watchedAt": "2026-12-15T12:00:00Z", "url": "https://www.youtube.com/shorts/vidBBB22222"},
			{"videoId": "vidAAA11111", "title": "Go Concurrency Deep Dive", "channel": "Go Lab", "watchedAt": "2026-12-10T10:00:00Z", "url": "https://www.youtube.com/watch?v=vidAAA11111"}
		]
	}`

	var zipBuf bytes.Buffer
	zw := zip.NewWriter(&zipBuf)
	zf, err := zw.Create("tubeplus-watch-history.json")
	if err != nil {
		t.Fatalf("zip create failed: %v", err)
	}
	_, _ = zf.Write([]byte(wrappedJSON))
	_ = zw.Close()

	var mpBuf bytes.Buffer
	mw := multipart.NewWriter(&mpBuf)
	fw, err := mw.CreateFormFile("file", "tubeplus-watch-history-import.zip")
	if err != nil {
		t.Fatalf("multipart create failed: %v", err)
	}
	_, _ = fw.Write(zipBuf.Bytes())
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/import-takeout", &mpBuf)
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("zip upload failed: %v", err)
	}
	var sum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(resp.Body).Decode(&sum)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for zip upload, got %d", resp.StatusCode)
	}
	if sum.TotalParsed != 3 || sum.Count != 3 {
		t.Fatalf("expected totalParsed=3 and preserved viewing sessions count=3, got totalParsed=%d count=%d", sum.TotalParsed, sum.Count)
	}

	// Search by query + pagination
	qReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/imports?q=shorts&limit=10", nil)
	qReq.Header.Set("Authorization", "Bearer "+jwtTok)
	qResp, err := http.DefaultClient.Do(qReq)
	if err != nil {
		t.Fatalf("query failed: %v", err)
	}
	var qSum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(qResp.Body).Decode(&qSum)
	qResp.Body.Close()
	if qSum.TotalMatched != 1 || len(qSum.Items) != 1 || qSum.Items[0].VideoID != "yt_vidBBB22222" {
		t.Fatalf("unexpected search filter result: %+v", qSum)
	}

	// Delete individual imported entry
	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/user/history/imports/yt_vidBBB22222", nil)
	delReq.Header.Set("Authorization", "Bearer "+jwtTok)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting item, got %d", delResp.StatusCode)
	}

	afterReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/imports?limit=10", nil)
	afterReq.Header.Set("Authorization", "Bearer "+jwtTok)
	afterResp, _ := http.DefaultClient.Do(afterReq)
	var afterSum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(afterResp.Body).Decode(&afterSum)
	afterResp.Body.Close()
	if afterSum.Count != 2 || afterSum.Items[0].VideoID != "yt_vidAAA11111" {
		t.Fatalf("expected 2 remaining sessions for yt_vidAAA11111 after delete, got %+v", afterSum)
	}
}

func TestYouTubeHistoryProbeReportsOfficialAPILimitsHonestly(t *testing.T) {
	prevFlag := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = true
	defer func() { config.EnableYouTubeHistoryImport = prevFlag }()

	ts, srv := newFullTestServer(t, "test-yt-key")
	fakeYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/channels":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "UC_TEST_HIST",
						"snippet": map[string]any{
							"title":     "Test Connected Channel",
							"customUrl": "@testconnected",
						},
						"contentDetails": map[string]any{
							"relatedPlaylists": map[string]any{
								"uploads": "UU_TEST_UPLOADS",
								"likes":   "LL",
							},
						},
					},
				},
			})
		case "/playlistItems":
			if r.URL.Query().Get("playlistId") == "WL" {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":{"code":403,"message":"playlistItemsNotAccessible"}}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		case "/playlists", "/subscriptions":
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		}
	}))
	defer fakeYT.Close()
	srv.Google.YouTubeAPIBase = fakeYT.URL

	jwtTok, userProfile := registerUser(t, ts.URL, "probe_user", "probe@example.com", "secret123")
	if err := srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       userProfile.ID,
		ChannelID:    "UC_TEST_HIST",
		ChannelTitle: "Test Connected Channel",
		Scope:        "https://www.googleapis.com/auth/youtube.readonly",
		AccessToken:  "valid-oauth-token",
		TokenExpiry:  time.Now().Add(time.Hour),
		ConnectedAt:  time.Now().UTC(),
	}); err != nil {
		t.Fatalf("SaveYouTubeConnection failed: %v", err)
	}

	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/refresh", nil)
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("RefreshHistorySync failed: %v", err)
	}
	var res struct {
		Connected                bool   `json:"connected"`
		APIWatchHistoryAvailable bool   `json:"apiWatchHistoryAvailable"`
		APIWatchHistoryStatus    string `json:"apiWatchHistoryStatus"`
		APIWatchHistoryReason    string `json:"apiWatchHistoryReason"`
		APIWatchLaterStatus      string `json:"apiWatchLaterStatus"`
		APIWatchLaterReason      string `json:"apiWatchLaterReason"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&res)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !res.Connected {
		t.Fatalf("expected connected 200 status, got %d %+v", resp.StatusCode, res)
	}
	if res.APIWatchHistoryAvailable || res.APIWatchHistoryStatus != "unavailable" {
		t.Fatalf("expected honest unavailable status when watchHistory playlist missing, got %+v", res)
	}
	if res.APIWatchLaterStatus != "unavailable" {
		t.Fatalf("expected unavailable status when WL returns 403, got %+v", res)
	}
}

func TestYouTubeHistoryImportEnabledByDefaultAndFlagGating(t *testing.T) {
	if !config.EnableYouTubeHistoryImport {
		t.Fatalf("expected EnableYouTubeHistoryImport to default to true")
	}
	prevFlag := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = false
	defer func() { config.EnableYouTubeHistoryImport = prevFlag }()

	ts, srv := newFullTestServer(t, "test-yt-key")
	jwtTok, userProfile := registerUser(t, ts.URL, "disabled_hist_user", "disabled@example.com", "secret123")

	// Seed a native TubePlus history record and verify it still returns cleanly
	_ = srv.Store.RecordWatchHistory(context.Background(), userProfile.ID, models.Video{
		ID:         "yt_native_001",
		SourceType: models.SourceYouTube,
		Title:      "Native Watch History Video",
	}.ID, 30, false)

	// 1. Import endpoint returns 503 when flag is false
	impBody, _ := json.Marshal(map[string]string{"filename": "watch-history.json", "content": "[]"})
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/import-takeout", bytes.NewReader(impBody))
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("import request failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when history import disabled, got %d", resp.StatusCode)
	}

	// 2. Imported history GET returns empty summary without error
	getReq, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/user/history/imports", nil)
	getReq.Header.Set("Authorization", "Bearer "+jwtTok)
	getResp, err := http.DefaultClient.Do(getReq)
	if err != nil {
		t.Fatalf("get imports failed: %v", err)
	}
	var sum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(getResp.Body).Decode(&sum)
	getResp.Body.Close()
	if getResp.StatusCode != http.StatusOK || sum.Count != 0 || len(sum.Items) != 0 {
		t.Fatalf("expected empty 200 summary when disabled, got %d %+v", getResp.StatusCode, sum)
	}

	// 3. Delete/Clear return 503 so stored data is never wiped while disabled
	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/user/history/imports", nil)
	delReq.Header.Set("Authorization", "Bearer "+jwtTok)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("clear imports failed: %v", err)
	}
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 clearing imports when disabled, got %d", delResp.StatusCode)
	}

	// 4. Status and Refresh return disabled without hitting Google API
	ytHits := 0
	fakeYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ytHits++
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer fakeYT.Close()
	srv.Google.YouTubeAPIBase = fakeYT.URL
	_ = srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:      userProfile.ID,
		ChannelID:   "UC_DISABLED",
		AccessToken: "tok",
		TokenExpiry: time.Now().Add(time.Hour),
		ConnectedAt: time.Now().UTC(),
	})

	for _, ep := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/user/history/youtube-status"},
		{http.MethodPost, "/api/user/history/refresh"},
	} {
		r, _ := http.NewRequest(ep.method, ts.URL+ep.path, nil)
		r.Header.Set("Authorization", "Bearer "+jwtTok)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatalf("%s failed: %v", ep.path, err)
		}
		var payload struct {
			APIWatchHistoryStatus    string `json:"apiWatchHistoryStatus"`
			APIWatchHistoryAvailable bool   `json:"apiWatchHistoryAvailable"`
		}
		_ = json.NewDecoder(res.Body).Decode(&payload)
		res.Body.Close()
		if res.StatusCode != http.StatusOK || payload.APIWatchHistoryStatus != "disabled" || payload.APIWatchHistoryAvailable {
			t.Fatalf("expected disabled 200 from %s, got %d %+v", ep.path, res.StatusCode, payload)
		}
	}
	if ytHits != 0 {
		t.Fatalf("expected 0 Google API hits when history import disabled, got %d", ytHits)
	}
}

func buildSyntheticZIP(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		fw, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %q failed: %v", name, err)
		}
		if _, err := fw.Write(content); err != nil {
			t.Fatalf("zip write %q failed: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close failed: %v", err)
	}
	return buf.Bytes()
}

func TestTakeoutRealWorldArchiveStructuresAndEdgeCases(t *testing.T) {
	// 1. Standard nested Google Takeout ZIP with unrelated files + __MACOSX AppleDouble noise
	stdZIP := buildSyntheticZIP(t, map[string][]byte{
		"__MACOSX/Takeout/YouTube and YouTube Music/history/._watch-history.json": []byte("\x00\x05\x16\x07binary"),
		"Takeout/YouTube and YouTube Music/history/search-history.json":           []byte(`[{"header":"YouTube","title":"Searched go lang"}]`),
		"Takeout/YouTube and YouTube Music/subscriptions/subscriptions.csv":       []byte("Channel Id,Channel Url,Channel Title\nUC1,https://youtube.com/channel/UC1,Demo"),
		"Takeout/YouTube and YouTube Music/history/watch-history.json": []byte("\xEF\xBB\xBF" + `[
			{"header":"YouTube","title":"Watched Unicode 日本語 Tutorial 🚀","titleUrl":"https://www.youtube.com/watch?v=uniCode0001","subtitles":[{"name":"Développeur தமிழ்","url":"https://www.youtube.com/channel/UC1111111111"}],"time":"2026-12-16T18:48:15+05:30"},
			{"header":"YouTube Music","title":"Watched Synthwave Mix","titleUrl":"https://music.youtube.com/watch?v=musicVid001","time":1765891095},
			{"header":"Google Search","title":"Searched weather","titleUrl":"https://www.google.com/search?q=weather","time":"2026-12-16T10:00:00Z"},
			{"header":"YouTube","title":"Watched Missing Channel Video","titleUrl":"https://www.youtube.com/attribution_link?u=%2Fwatch%3Fv%3DattrVid0001"},
			{"header":"YouTube","title":"Watched Duplicate Older","titleUrl":"https://www.youtube.com/watch?v=uniCode0001","time":"2025-01-01T00:00:00Z"},
			"not-an-object-malformed-row"
		]`),
	})
	res, err := state.ParseGoogleTakeoutStreamDetailed(bytes.NewReader(stdZIP), int64(len(stdZIP)), "takeout-2026.zip")
	if err != nil {
		t.Fatalf("standard nested ZIP failed: %v", err)
	}
	if !res.IsZIP || res.Format != "json" {
		t.Fatalf("expected zip/json metadata, got %+v", res)
	}
	if len(res.Entries) != 3 {
		t.Fatalf("expected 3 unique valid YouTube entries, got %d (skipped=%d)", len(res.Entries), res.SkippedCount)
	}
	if res.TotalParsed != 4 || res.SkippedCount != 2 {
		t.Fatalf("expected totalParsed=4 skipped=2, got totalParsed=%d skipped=%d", res.TotalParsed, res.SkippedCount)
	}
	foundUnicode := false
	foundMusic := false
	foundAttr := false
	for _, e := range res.Entries {
		if e.VideoID == "yt_uniCode0001" {
			foundUnicode = true
			if e.ChannelName != "Développeur தமிழ்" || e.WatchedAt.Format(time.RFC3339) != "2026-12-16T13:18:15Z" {
				t.Fatalf("unexpected unicode entry: %+v", e)
			}
		}
		if e.VideoID == "yt_musicVid001" {
			foundMusic = true
			if e.WatchedAt.Format(time.RFC3339) != "2025-12-16T13:18:15Z" {
				t.Fatalf("expected unix 1765891095 -> 2025-12-16T13:18:15Z, got %s", e.WatchedAt.Format(time.RFC3339))
			}
		}
		if e.VideoID == "yt_attrVid0001" {
			foundAttr = true
		}
	}
	if !foundUnicode || !foundMusic || !foundAttr {
		t.Fatalf("missing expected entries unicode=%v music=%v attr=%v", foundUnicode, foundMusic, foundAttr)
	}

	// 2. My Activity/YouTube/MyActivity.json
	myActZIP := buildSyntheticZIP(t, map[string][]byte{
		"Takeout/My Activity/YouTube/MyActivity.json": []byte(`[{"header":"YouTube","title":"Watched MyActivity Clip","titleUrl":"https://www.google.com/url?q=https://www.youtube.com/watch?v=myActVid001","time":"2026-12-16T13:18:15Z"}]`),
	})
	myActEntries, err := state.ParseGoogleTakeoutHistory(myActZIP, "my-activity.zip")
	if err != nil || len(myActEntries) != 1 || myActEntries[0].VideoID != "yt_myActVid001" {
		t.Fatalf("MyActivity.json ZIP failed: %v %+v", err, myActEntries)
	}

	// 3. Windows backslash + underscore filename + wrapped "history" key
	winZIP := buildSyntheticZIP(t, map[string][]byte{
		`Takeout\YouTube and YouTube Music\history\watch_history.json`: []byte(`{"history":[{"videoId":"winSlash001","title":"Win Slash Video","channel":"Win Ch","watchedAt":"1765891095000"}]}`),
	})
	winEntries, err := state.ParseGoogleTakeoutHistory(winZIP, "WIN_ARCHIVE.ZIP")
	if err != nil || len(winEntries) != 1 || winEntries[0].VideoID != "yt_winSlash001" {
		t.Fatalf("Windows backslash ZIP failed: %v %+v", err, winEntries)
	}
	if winEntries[0].WatchedAt.Format(time.RFC3339) != "2025-12-16T13:18:15Z" {
		t.Fatalf("expected unix ms string parsed accurately, got %s", winEntries[0].WatchedAt.Format(time.RFC3339))
	}

	// 4. Nested ZIP inside outer ZIP
	innerZIP := buildSyntheticZIP(t, map[string][]byte{
		"Takeout/YouTube and YouTube Music/history/watch-history.html": []byte(
			"<html><body><DIV class='content-cell mdl-cell--6-col'>Watched <a href='https://myactivity.google.com/product/youtube'>Activity</a> " +
				"<a href='https://www.youtube.com/watch?v=nestedHtml1'>Nested HTML Clip</a><br>" +
				"<a href='https://www.youtube.com/channel/UC999'>Nested Ch</a><br>" +
				"16 Dec 2026, 6:48:15\u202fpm IST</DIV></body></html>",
		),
	})
	outerZIP := buildSyntheticZIP(t, map[string][]byte{
		"takeout-part-1.zip": innerZIP,
	})
	nestedEntries, err := state.ParseGoogleTakeoutHistory(outerZIP, "outer-bundle.zip")
	if err != nil || len(nestedEntries) != 1 || nestedEntries[0].VideoID != "yt_nestedHtml1" {
		t.Fatalf("nested ZIP failed: %v %+v", err, nestedEntries)
	}
	if nestedEntries[0].WatchedAt.Format(time.RFC3339) != "2026-12-16T13:18:15Z" {
		t.Fatalf("expected lowercase pm + narrow NBSP + IST -> 2026-12-16T13:18:15Z, got %s", nestedEntries[0].WatchedAt.Format(time.RFC3339))
	}

	// 5. Large synthetic ZIP (5,000 raw rows, 2,500 unique)
	var largeBuf bytes.Buffer
	largeBuf.WriteByte('[')
	for i := 0; i < 5000; i++ {
		if i > 0 {
			largeBuf.WriteByte(',')
		}
		vidIdx := i % 2500
		ts := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(i) * time.Minute).Format(time.RFC3339)
		_, _ = largeBuf.WriteString(`{"header":"YouTube","title":"Watched Synthetic Video","titleUrl":"https://www.youtube.com/watch?v=synVid`)
		idStr := []byte{'0' + byte((vidIdx/1000)%10), '0' + byte((vidIdx/100)%10), '0' + byte((vidIdx/10)%10), '0' + byte(vidIdx%10)}
		largeBuf.Write(idStr)
		_, _ = largeBuf.WriteString(`","subtitles":[{"name":"Synth Channel"}],"time":"`)
		_, _ = largeBuf.WriteString(ts)
		_, _ = largeBuf.WriteString(`"}`)
	}
	largeBuf.WriteByte(']')
	largeZIP := buildSyntheticZIP(t, map[string][]byte{
		"Takeout/YouTube and YouTube Music/history/watch-history.json": largeBuf.Bytes(),
	})
	largeRes, err := state.ParseGoogleTakeoutStreamDetailed(bytes.NewReader(largeZIP), int64(len(largeZIP)), "large-takeout.zip")
	if err != nil {
		t.Fatalf("large synthetic ZIP failed: %v", err)
	}
	if largeRes.TotalParsed != 5000 || len(largeRes.Entries) != 2500 {
		t.Fatalf("expected totalParsed=5000 deduped=2500, got totalParsed=%d deduped=%d", largeRes.TotalParsed, len(largeRes.Entries))
	}

	// 6. Corrupted ZIP, invalid JSON, empty archive
	if _, err := state.ParseGoogleTakeoutHistory([]byte("PK\x03\x04not-really-a-valid-zip"), "bad.zip"); err == nil {
		t.Fatalf("expected error on corrupted ZIP")
	}
	if _, err := state.ParseGoogleTakeoutHistory([]byte("{invalid json"), "watch-history.json"); err == nil {
		t.Fatalf("expected error on invalid JSON")
	}
	emptyZIP := buildSyntheticZIP(t, map[string][]byte{
		"Takeout/YouTube and YouTube Music/history/watch-history.json": []byte("[]"),
	})
	if _, err := state.ParseGoogleTakeoutHistory(emptyZIP, "empty.zip"); err == nil {
		t.Fatalf("expected error on empty watch history archive")
	}

	// 7. Full HTTP multipart upload pipeline with realistic nested Google Takeout ZIP + persistence check
	ts, srv := newFullTestServer(t, "test-yt-key")
	jwtTok, userProfile := registerUser(t, ts.URL, "real_takeout_user", "realtakeout@example.com", "secret123")
	var mpBuf bytes.Buffer
	mw := multipart.NewWriter(&mpBuf)
	fw, err := mw.CreateFormFile("file", "takeout-20261220T000000Z-1-001.zip")
	if err != nil {
		t.Fatalf("multipart create failed: %v", err)
	}
	_, _ = fw.Write(stdZIP)
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/import-takeout", &mpBuf)
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("HTTP upload failed: %v", err)
	}
	var sum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(resp.Body).Decode(&sum)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on nested Google Takeout ZIP upload, got %d", resp.StatusCode)
	}
	if sum.Count != 4 || sum.TotalParsed != 4 || sum.SkippedCount != 2 || sum.SourceEntry != "watch-history.json" {
		t.Fatalf("unexpected import summary: %+v", sum)
	}
	if sum.PersistenceMode == "" {
		t.Fatalf("expected persistenceMode to be reported")
	}

	// Verify re-importing invalid archive does NOT wipe previously saved valid history
	badReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/import-takeout", bytes.NewReader([]byte(`{"filename":"bad.json","content":"{broken"}`)))
	badReq.Header.Set("Authorization", "Bearer "+jwtTok)
	badReq.Header.Set("Content-Type", "application/json")
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatalf("bad upload request failed: %v", err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid JSON, got %d", badResp.StatusCode)
	}
	persisted, err := srv.Store.GetImportedHistory(context.Background(), userProfile.ID, 10)
	if err != nil || persisted.Count != 4 {
		t.Fatalf("expected previous 4 imported sessions preserved after failed upload, got %+v err=%v", persisted, err)
	}
}
