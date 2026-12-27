package tests

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/metadata"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func TestTakeoutHTMLIgnoresEmptyAndCaptionCellsAndPreservesTimestamps(t *testing.T) {
	// Mirrors exact Google Takeout watch-history.html structure: each real entry has 3 sibling content-cells
	// (video cell + empty right-aligned cell + Products / Why is this here caption cell).
	html := `<html><body>
		<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid">
			<div class="header-cell"><p class="mdl-typography--title">YouTube<br></p></div>
			<div class="content-cell mdl-cell--6-col mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">Never Gonna Give You Up</a><br><a href="https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw">Rick Astley</a><br>Dec 10, 2026, 10:15:30 AM IST</div>
			<div class="content-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div>
			<div class="content-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;YouTube<br><b>Why is this here?</b><br>&emsp;This activity was saved to your Google Account because the following settings were on: YouTube watch history.</div>
		</div></div>
		<div class="outer-cell"><div class="mdl-grid">
			<div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/watch?v=realDel1234">How to Recover a Deleted Video in Premiere Pro</a><br><a href="https://www.youtube.com/@editpro">Edit Pro</a><br>27/12/2026, 09:30:00 AM IST</div>
			<div class="content-cell mdl-cell--6-col mdl-typography--text-right"></div>
			<div class="content-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;YouTube</div>
		</div></div>
		<div class="outer-cell"><div class="mdl-grid">
			<div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/watch?v=noTimeVid01">Video Without Timestamp</a><br><a href="https://www.youtube.com/@notime">NoTime Ch</a></div>
			<div class="content-cell mdl-cell--6-col mdl-typography--text-right"></div>
			<div class="content-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;YouTube</div>
		</div></div>
		<div class="outer-cell"><div class="mdl-grid">
			<div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/playlist?list=PLshouldNotMatch">Some Playlist Link</a><br>Dec 10, 2026, 10:00:00 AM UTC</div>
			<div class="content-cell mdl-cell--6-col">Visited <a href="https://www.youtube.com/channel/UCnotAVideoId">Channel Only</a><br>Dec 10, 2026, 10:00:00 AM UTC</div>
		</div></div>
	</body></html>`

	res, err := state.ParseGoogleTakeoutStreamDetailedWithOptions(strings.NewReader(html), int64(len(html)), "watch-history.html", true)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(res.Entries) != 3 {
		t.Fatalf("expected exactly 3 real video entries (no fake unavailable cells, no playlist/channel), got %d: %+v", len(res.Entries), res.Entries)
	}
	for _, e := range res.Entries {
		if strings.HasPrefix(e.SourceID, "missing_") {
			t.Fatalf("unexpected fake missing entry created from empty/caption cell: %+v", e)
		}
		if e.SourceID == "realDel1234" && e.Availability != "available" {
			t.Fatalf("real tutorial title containing 'deleted video' was falsely flagged as %q", e.Availability)
		}
		if e.SourceID == "noTimeVid01" {
			if !e.WatchedAt.IsZero() || e.TimestampPrecision != "unknown" {
				t.Fatalf("expected missing timestamp to remain zero/unknown (never fabricated as import time), got %v/%s", e.WatchedAt, e.TimestampPrecision)
			}
		}
		if e.SourceID == "dQw4w9WgXcQ" {
			if e.WatchedAt.Format(time.RFC3339) != "2026-12-10T04:45:30Z" {
				t.Fatalf("expected IST converted to 2026-12-10T04:45:30Z, got %s", e.WatchedAt.Format(time.RFC3339))
			}
			if e.ThumbnailURL == "" || !strings.Contains(e.ThumbnailURL, "dQw4w9WgXcQ") {
				t.Fatalf("expected YouTube thumbnail URL generated from video ID, got %q", e.ThumbnailURL)
			}
		}
	}
}

func TestMetadataResolverBatchYouTubeAPIOEmbedFallbackAndFailurePreservation(t *testing.T) {
	var oembedHits int32
	fakeOEmbed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&oembedHits, 1)
		target := r.URL.Query().Get("url")
		switch {
		case strings.Contains(target, "oembedOK001"):
			_ = json.NewEncoder(w).Encode(map[string]any{
				"title":         "Recovered Real Title",
				"author_name":   "Recovered Channel",
				"author_url":    "https://www.youtube.com/@recovered",
				"thumbnail_url": "https://i.ytimg.com/vi/oembedOK001/hqdefault.jpg",
				"width":         480,
				"height":        270,
			})
		case strings.Contains(target, "deletedV001"):
			w.WriteHeader(http.StatusNotFound)
		default:
			w.WriteHeader(http.StatusTooManyRequests)
		}
	}))
	defer fakeOEmbed.Close()

	fakeYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/videos") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "ytApiOK0001",
						"snippet": map[string]any{
							"title":        "API Batch Video",
							"channelId":    "UC_BATCH_1",
							"channelTitle": "Batch API Channel",
							"thumbnails": map[string]any{
								"high": map[string]any{"url": "https://i.ytimg.com/vi/ytApiOK0001/hqdefault.jpg"},
							},
						},
						"contentDetails": map[string]any{"duration": "PT4M20S"},
						"status":         map[string]any{"embeddable": true, "privacyStatus": "public"},
					},
				},
			})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer fakeYT.Close()

	store := state.NewEphemeralStore()
	ytClient := youtube.NewClient("fake-key", nil)
	ytClient.SetBaseURL(fakeYT.URL)

	resolver := metadata.NewResolver(metadata.Config{
		YT:            ytClient,
		Cache:         store,
		OEmbedBaseURL: fakeOEmbed.URL,
	})

	ctx := context.Background()
	res := resolver.ResolveBatch(ctx, []string{"ytApiOK0001", "oembedOK001", "deletedV001", "rateLim0001"})

	if res["yt_ytApiOK0001"].Title != "API Batch Video" || res["yt_ytApiOK0001"].DurationSeconds != 260 {
		t.Fatalf("expected YouTube Data API batch hit, got %+v", res["yt_ytApiOK0001"])
	}
	if res["yt_oembedOK001"].Title != "Recovered Real Title" || res["yt_oembedOK001"].ChannelName != "Recovered Channel" {
		t.Fatalf("expected oEmbed recovery hit, got %+v", res["yt_oembedOK001"])
	}
	if res["yt_deletedV001"].MetadataStatus != models.MetadataStatusUnavailable {
		t.Fatalf("expected unavailable status for 404 video, got %+v", res["yt_deletedV001"])
	}
	if res["yt_rateLim0001"].MetadataStatus != models.MetadataStatusFailed {
		t.Fatalf("expected retryable failed status for 429 video, got %+v", res["yt_rateLim0001"])
	}

	// Verify applying unavailable metadata preserves original Takeout title/URL/timestamp!
	delEntry := models.ImportedWatchHistoryEntry{
		VideoID:      "yt_deletedV001",
		SourceID:     "deletedV001",
		Title:        "Original Takeout Title Before Deletion",
		VideoURL:     "https://www.youtube.com/watch?v=deletedV001",
		WatchedAt:    time.Date(2025, 5, 1, 10, 0, 0, 0, time.UTC),
		Availability: "available",
	}
	metadata.ApplyMetadataToEntry(&delEntry, res["yt_deletedV001"])
	if delEntry.Title != "Original Takeout Title Before Deletion" {
		t.Fatalf("original title was overwritten on unavailable metadata: %q", delEntry.Title)
	}
	if delEntry.Availability != "unavailable" || delEntry.VideoURL == "" || delEntry.WatchedAt.Year() != 2025 {
		t.Fatalf("expected unavailable video to keep URL and timestamp, got %+v", delEntry)
	}

	// Calling ResolveBatch again must hit cache (zero additional oEmbed calls for resolved/unavailable!)
	hitsBefore := atomic.LoadInt32(&oembedHits)
	_ = resolver.ResolveBatch(ctx, []string{"oembedOK001", "deletedV001"})
	if atomic.LoadInt32(&oembedHits) != hitsBefore {
		t.Fatalf("expected cache hit with zero extra oEmbed requests")
	}

	// Thumbnail candidate order check
	cands := metadata.ThumbnailCandidates("dQw4w9WgXcQ")
	if len(cands) != 5 || !strings.HasSuffix(cands[0], "maxresdefault.jpg") || !strings.HasSuffix(cands[4], "default.jpg") {
		t.Fatalf("unexpected thumbnail fallback chain: %+v", cands)
	}
}

func TestTakeoutOneTimeStatusIncrementalImportMultiAccountAndSnapshotRestart(t *testing.T) {
	fakeOEmbed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		target := r.URL.Query().Get("url")
		if strings.Contains(target, "recMeta0001") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"title":         "Live Recovered From URL Title",
				"author_name":   "Recovered Author",
				"author_url":    "https://www.youtube.com/@rec",
				"thumbnail_url": "https://i.ytimg.com/vi/recMeta0001/hqdefault.jpg",
			})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer fakeOEmbed.Close()

	ts, srv := newFullTestServer(t, "")
	srv.Meta = metadata.NewResolver(metadata.Config{
		Cache:         srv.Store.(metadata.CacheStore),
		OEmbedBaseURL: fakeOEmbed.URL,
	})
	tokA, userA := registerUser(t, ts.URL, "acct_a", "a@example.com", "secret123")
	tokB, _ := registerUser(t, ts.URL, "acct_b", "b@example.com", "secret123")

	// 1. Account A initially NOT_IMPORTED
	stResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history/takeout/status", tokA, nil)
	var stInit models.TakeoutImportStatusRecord
	_ = json.NewDecoder(stResp.Body).Decode(&stInit)
	stResp.Body.Close()
	if stInit.Status != models.TakeoutStateNotImported {
		t.Fatalf("expected NOT_IMPORTED initially, got %s", stInit.Status)
	}

	// 2. Async upload of initial Takeout JSON (includes URL-as-title needing recovery + repeated session of same video!)
	initialJSON := `[
		{"header":"YouTube","title":"Watched https://www.youtube.com/watch?v=recMeta0001","titleUrl":"https://www.youtube.com/watch?v=recMeta0001","time":"2026-12-01T10:00:00Z"},
		{"header":"YouTube","title":"Watched Same Video Twice","titleUrl":"https://www.youtube.com/watch?v=dupVid00001","subtitles":[{"name":"Chan One"}],"time":"2026-12-02T10:00:00Z"},
		{"header":"YouTube","title":"Watched Same Video Twice","titleUrl":"https://www.youtube.com/watch?v=dupVid00001","subtitles":[{"name":"Chan One"}],"time":"2026-12-03T15:30:00Z"}
	]`
	var mpBuf bytes.Buffer
	mw := multipart.NewWriter(&mpBuf)
	fw, _ := mw.CreateFormFile("file", "watch-history.json")
	_, _ = fw.Write([]byte(initialJSON))
	_ = mw.Close()

	upReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/takeout/upload", &mpBuf)
	upReq.Header.Set("Authorization", "Bearer "+tokA)
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	upResp, err := http.DefaultClient.Do(upReq)
	if err != nil {
		t.Fatalf("async upload failed: %v", err)
	}
	var upOut struct {
		Job models.TakeoutImportJob `json:"job"`
	}
	_ = json.NewDecoder(upResp.Body).Decode(&upOut)
	upResp.Body.Close()
	if upResp.StatusCode != http.StatusAccepted || upOut.Job.JobID == "" {
		t.Fatalf("expected 202 Accepted with jobId, got %d %+v", upResp.StatusCode, upOut)
	}

	// Poll until COMPLETED
	var doneJob models.TakeoutImportJob
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		jr := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history/takeout/jobs/"+upOut.Job.JobID, tokA, nil)
		_ = json.NewDecoder(jr.Body).Decode(&doneJob)
		jr.Body.Close()
		if doneJob.Status == models.TakeoutStateCompleted || doneJob.Status == models.TakeoutStateFailed {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if doneJob.Status != models.TakeoutStateCompleted || doneJob.SuccessfullyImported != 3 {
		t.Fatalf("expected COMPLETED with 3 imported sessions, got %+v", doneJob)
	}
	if doneJob.MetadataRecovered < 1 {
		t.Fatalf("expected metadata recovery >= 1 for URL-as-title video, got %+v", doneJob)
	}

	// 3. Cross-account isolation: Account B cannot read Account A's job OR history OR import status!
	crossJobResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history/takeout/jobs/"+upOut.Job.JobID, tokB, nil)
	crossJobResp.Body.Close()
	if crossJobResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 when Account B accesses Account A's job, got %d", crossJobResp.StatusCode)
	}
	stBResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history/takeout/status", tokB, nil)
	var stB models.TakeoutImportStatusRecord
	_ = json.NewDecoder(stBResp.Body).Decode(&stB)
	stBResp.Body.Close()
	if stB.Status != models.TakeoutStateNotImported || stB.TotalStoredRecords != 0 {
		t.Fatalf("Account B must remain isolated and NOT_IMPORTED, got %+v", stB)
	}

	// 4. Incremental upload: re-upload old 3 + 1 brand new session -> only 1 added, 3 skipped, existing preserved!
	incJSON := `[
		{"header":"YouTube","title":"Watched Same Video Twice","titleUrl":"https://www.youtube.com/watch?v=dupVid00001","subtitles":[{"name":"Chan One"}],"time":"2026-12-02T10:00:00Z"},
		{"header":"YouTube","title":"Watched Same Video Twice","titleUrl":"https://www.youtube.com/watch?v=dupVid00001","subtitles":[{"name":"Chan One"}],"time":"2026-12-03T15:30:00Z"},
		{"header":"YouTube","title":"Watched Brand New Video","titleUrl":"https://www.youtube.com/shorts/newShrt0001","subtitles":[{"name":"Shorts Creator"}],"time":"2026-12-25T12:00:00Z"}
	]`
	incResp := doAuthed(t, ts.URL, http.MethodPost, "/api/user/history/import-takeout?preserveRepeated=true", tokA, map[string]string{
		"filename": "watch-history-newer.json",
		"content":  incJSON,
	})
	var incSum models.ImportedWatchHistorySummary
	_ = json.NewDecoder(incResp.Body).Decode(&incSum)
	incResp.Body.Close()
	if incResp.StatusCode != http.StatusOK || incSum.Count != 4 || incSum.NewEventsAdded != 1 || incSum.DuplicatesSkipped != 2 {
		t.Fatalf("expected incremental merge count=4 new=1 skipped=2, got status=%d %+v", incResp.StatusCode, incSum)
	}

	// 5. Verify recovered title actually stored in history
	foundRecovered := false
	for _, it := range incSum.Items {
		if it.SourceID == "recMeta0001" && it.Title == "Live Recovered From URL Title" && it.ChannelName == "Recovered Author" {
			foundRecovered = true
		}
	}
	if !foundRecovered {
		t.Fatalf("expected recovered real title & channel in stored history: %+v", incSum.Items)
	}

	// 6. Verify snapshot persistence across simulated server restart preserves COMPLETED status & history
	snapPath := filepath.Join(t.TempDir(), "takeout_persist.json")
	ep := srv.Store.(*state.EphemeralStore)
	if err := ep.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("EnableSnapshot failed: %v", err)
	}
	if err := ep.SaveSnapshot(); err != nil {
		t.Fatalf("SaveSnapshot failed: %v", err)
	}
	reloaded := state.NewEphemeralStore()
	if err := reloaded.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("reload failed: %v", err)
	}
	afterRestartStatus, err := reloaded.GetTakeoutImportStatus(context.Background(), userA.ID)
	if err != nil || afterRestartStatus.Status != models.TakeoutStateCompleted || afterRestartStatus.InitialCompletedAt == nil || afterRestartStatus.TotalStoredRecords != 4 {
		t.Fatalf("expected COMPLETED status + 4 records preserved across restart, got %+v err=%v", afterRestartStatus, err)
	}

	// 7. Reject dangerous file extensions & zip-slip archive entries
	badExtResp := doAuthed(t, ts.URL, http.MethodPost, "/api/user/history/takeout/upload", tokA, map[string]string{
		"filename": "exploit.exe",
		"content":  "[]",
	})
	badExtResp.Body.Close()
	if badExtResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting .exe upload, got %d", badExtResp.StatusCode)
	}

	var slipBuf bytes.Buffer
	zw := zip.NewWriter(&slipBuf)
	zf, _ := zw.Create("../../etc/watch-history.json")
	_, _ = zf.Write([]byte(`[{"header":"YouTube","title":"Watched Evil","titleUrl":"https://www.youtube.com/watch?v=evilVid0001"}]`))
	_ = zw.Close()
	if _, err := state.ParseGoogleTakeoutHistory(slipBuf.Bytes(), "slip.zip"); err == nil {
		t.Fatalf("expected zip-slip archive entry to be rejected")
	}

	// Verify staging dir cleans up after completed job
	if doneJob.StagedFilePath != "" {
		if _, err := os.Stat(doneJob.StagedFilePath); err == nil {
			t.Fatalf("expected staged upload file cleaned up after completed import")
		}
	}
}
