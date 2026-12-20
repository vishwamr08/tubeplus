package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func TestRecoveryEngineBatchedRepeatedViewsAvailabilityAndResume(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	jwtTok, userProfile := registerUser(t, ts.URL, "recovery_user", "recovery@example.com", "secret123")

	// 1. Start session
	startBody, _ := json.Marshal(models.HistoryRecoveryStartRequest{
		Source: "chrome_extension",
	})
	startReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/start", bytes.NewReader(startBody))
	startReq.Header.Set("Authorization", "Bearer "+jwtTok)
	startReq.Header.Set("Content-Type", "application/json")
	startResp, err := http.DefaultClient.Do(startReq)
	if err != nil {
		t.Fatalf("recovery start failed: %v", err)
	}
	var startRep models.HistoryRecoveryReport
	_ = json.NewDecoder(startResp.Body).Decode(&startRep)
	startResp.Body.Close()
	if startResp.StatusCode != http.StatusOK || startRep.RunID == "" || startRep.Status != "in_progress" {
		t.Fatalf("unexpected start report: status=%d %+v", startResp.StatusCode, startRep)
	}

	// 2. Batch 0: repeated views of same video on two dates + deleted/private/unavailable + section-only date (no fake timestamp)
	batch0 := models.HistoryRecoveryBatchRequest{
		RunID:        startRep.RunID,
		Source:       "chrome_extension",
		BatchIndex:   0,
		ResumeCursor: "scroll:1",
		Entries: []models.RecoveryEventInput{
			{
				EventKey:    "Today::s0::i0::repeatVid01",
				VideoID:     "repeatVid01",
				Title:       "Go Systems Deep Dive",
				ChannelName: "Systems Lab",
				ChannelURL:  "https://www.youtube.com/channel/UC111",
				WatchedAt:   "2026-12-20T09:00:00Z",
				DateLabel:   "Today",
			},
			{
				EventKey:    "Yesterday::s1::i0::repeatVid01",
				VideoID:     "repeatVid01",
				Title:       "Go Systems Deep Dive",
				ChannelName: "Systems Lab",
				WatchedAt:   "2026-12-19T08:00:00Z",
				DateLabel:   "Yesterday",
			},
			{
				EventKey:  "Older::s2::i0::deleted",
				Title:     "[Deleted video]",
				DateLabel: "Older",
			},
			{
				EventKey:  "Older::s2::i1::private",
				VideoID:   "privVid0001",
				Title:     "[Private video]",
				DateLabel: "Earlier this year",
			},
			{
				EventKey:  "Older::s2::i2::unavail",
				VideoID:   "unavVid0001",
				Title:     "Video unavailable",
				DateLabel: "Older",
			},
		},
	}
	sendBatch := func(req models.HistoryRecoveryBatchRequest) models.HistoryRecoveryReport {
		b, _ := json.Marshal(req)
		r, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/batch", bytes.NewReader(b))
		r.Header.Set("Authorization", "Bearer "+jwtTok)
		r.Header.Set("Content-Type", "application/json")
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatalf("batch %d failed: %v", req.BatchIndex, err)
		}
		var rep models.HistoryRecoveryReport
		_ = json.NewDecoder(resp.Body).Decode(&rep)
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("expected 200 for batch %d, got %d", req.BatchIndex, resp.StatusCode)
		}
		return rep
	}

	rep0 := sendBatch(batch0)
	if rep0.NewEventsAdded != 5 || rep0.RepeatedViewsKept != 1 || rep0.UniqueVideos != 4 {
		t.Fatalf("expected 5 added, 1 repeated kept, 4 unique; got %+v", rep0)
	}
	if rep0.DeletedCount != 1 || rep0.PrivateCount != 1 || rep0.UnavailableCount != 1 {
		t.Fatalf("expected deleted=1 private=1 unavailable=1, got %+v", rep0)
	}
	if rep0.MissingTimeCount != 3 {
		t.Fatalf("expected 3 entries with no fabricated timestamp, got missingTime=%d", rep0.MissingTimeCount)
	}

	// 3. Re-send identical batch 0 (simulate network retry / resume) -> must be idempotent!
	repRetry := sendBatch(batch0)
	if repRetry.TotalStoredEvents != 5 || repRetry.DuplicatesSkipped != 5 {
		t.Fatalf("expected idempotent retry with 5 duplicates skipped, got %+v", repRetry)
	}

	// 4. Complete session
	compBody, _ := json.Marshal(models.HistoryRecoveryCompleteRequest{
		RunID:  startRep.RunID,
		Status: "completed",
		Note:   "All visible history scanned",
	})
	compReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/complete", bytes.NewReader(compBody))
	compReq.Header.Set("Authorization", "Bearer "+jwtTok)
	compReq.Header.Set("Content-Type", "application/json")
	compResp, err := http.DefaultClient.Do(compReq)
	if err != nil {
		t.Fatalf("complete failed: %v", err)
	}
	var compRep models.HistoryRecoveryReport
	_ = json.NewDecoder(compResp.Body).Decode(&compRep)
	compResp.Body.Close()
	if compRep.Status != "completed" || compRep.CompletedAt == nil {
		t.Fatalf("expected completed report, got %+v", compRep)
	}

	// 5. Verify imported query preserves repeated views + availability + precision
	sum, err := srv.Store.GetImportedHistory(context.Background(), userProfile.ID, 50)
	if err != nil || sum.Count != 5 || sum.RepeatedViews != 1 || sum.UniqueVideos != 4 || sum.LatestReport == nil {
		t.Fatalf("unexpected imported summary after recovery: %+v err=%v", sum, err)
	}

	// 6. Verify deleting ONE repeated event by EventKey leaves the other view intact!
	var firstRepeatKey string
	for _, it := range sum.Items {
		if it.VideoID == "yt_repeatVid01" {
			firstRepeatKey = it.EventKey
			break
		}
	}
	if firstRepeatKey == "" {
		t.Fatalf("expected non-empty eventKey for repeated view")
	}
	delReq, _ := http.NewRequest(http.MethodDelete, ts.URL+"/api/user/history/imports/"+firstRepeatKey, nil)
	delReq.Header.Set("Authorization", "Bearer "+jwtTok)
	delResp, err := http.DefaultClient.Do(delReq)
	if err != nil {
		t.Fatalf("delete single event failed: %v", err)
	}
	delResp.Body.Close()
	afterDel, _ := srv.Store.GetImportedHistory(context.Background(), userProfile.ID, 50)
	if afterDel.Count != 4 || afterDel.RepeatedViews != 0 {
		t.Fatalf("expected deleting single repeated event to leave 4 events (0 repeated), got %+v", afterDel)
	}

	// 7. Snapshot round-trip preserves recovery report & imported events
	snapPath := filepath.Join(t.TempDir(), "recovery_snap.json")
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
	repReloaded, err := reloaded.GetLatestRecoveryReport(context.Background(), userProfile.ID)
	if err != nil || repReloaded == nil || repReloaded.RunID != startRep.RunID || repReloaded.TotalStoredEvents != 4 {
		t.Fatalf("expected snapshot round-trip to preserve recovery report, got %+v err=%v", repReloaded, err)
	}
}

func TestRecoveryEngineLargeScaleJSONImportAndFlagGating(t *testing.T) {
	ts, _ := newFullTestServer(t, "test-yt-key")
	jwtTok, _ := registerUser(t, ts.URL, "bulk_rec_user", "bulkrec@example.com", "secret123")

	// 1,200 recovery events (including repeated views) imported server-side in batches of 500
	entries := make([]models.RecoveryEventInput, 0, 1200)
	for i := 0; i < 1200; i++ {
		entries = append(entries, models.RecoveryEventInput{
			EventKey:  fmt.Sprintf("evt_%04d", i),
			VideoID:   fmt.Sprintf("bulkVid%04d", i%800),
			Title:     fmt.Sprintf("Bulk Recovered Video %d", i),
			DateLabel: fmt.Sprintf("2026-12-%02d", (i%20)+1),
		})
	}
	body, _ := json.Marshal(map[string]any{
		"source":  "chrome_extension",
		"entries": entries,
	})
	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/import-json", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+jwtTok)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("bulk recovery JSON import failed: %v", err)
	}
	var rep models.HistoryRecoveryReport
	_ = json.NewDecoder(resp.Body).Decode(&rep)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || rep.Status != "completed" || rep.BatchesReceived != 3 {
		t.Fatalf("expected 3 server batches completed, got status=%d %+v", resp.StatusCode, rep)
	}
	if rep.TotalStoredEvents != 1200 || rep.UniqueVideos != 800 || rep.RepeatedViewsKept != 400 {
		t.Fatalf("expected 1200 events, 800 unique, 400 repeated kept; got %+v", rep)
	}

	// Verify feature flag gating returns 503 when disabled
	prev := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = false
	defer func() { config.EnableYouTubeHistoryImport = prev }()

	gReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/start", bytes.NewReader([]byte(`{}`)))
	gReq.Header.Set("Authorization", "Bearer "+jwtTok)
	gResp, err := http.DefaultClient.Do(gReq)
	if err != nil {
		t.Fatalf("gated start failed: %v", err)
	}
	gResp.Body.Close()
	if gResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when disabled, got %d", gResp.StatusCode)
	}

	// Verify unauthenticated request returns 401
	unauthReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/user/history/recovery/batch", bytes.NewReader([]byte(`{"entries":[]}`)))
	unauthResp, err := http.DefaultClient.Do(unauthReq)
	if err != nil {
		t.Fatalf("unauth batch failed: %v", err)
	}
	unauthResp.Body.Close()
	if unauthResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthResp.StatusCode)
	}
}
