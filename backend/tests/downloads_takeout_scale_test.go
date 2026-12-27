package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
)

func TestTakeoutHTMLStreamingLinearPerformanceAndAvailability(t *testing.T) {
	var buf bytes.Buffer
	buf.WriteString("<html><body>")
	const totalRows = 5000
	for i := 0; i < totalRows; i++ {
		if i%500 == 0 {
			buf.WriteString(`<div class="content-cell mdl-typography--body-1">Watched a video that has been removed<br>Dec 10, 2025, 1:00:00 PM UTC</div>`)
			continue
		}
		if i%500 == 1 {
			buf.WriteString(`<div class="content-cell mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=delVid00001">[Deleted video]</a><br>Dec 11, 2025, 2:00:00 PM UTC</div>`)
			continue
		}
		if i%500 == 2 {
			buf.WriteString(`<div class="content-cell mdl-typography--body-1">Watched <a href="https://www.youtube.com/watch?v=prvVid00001">[Private video]</a><br>Dec 12, 2025, 3:00:00 PM UTC</div>`)
			continue
		}
		vidNum := i % 2500
		fmt.Fprintf(&buf,
			`<DIV class='content-cell mdl-cell--6-col'>Watched <a href="https://www.youtube.com/watch?v=bigV%07d">Video Title %d</a><br><a href="https://www.youtube.com/channel/UC%010d">Channel %d</a><br>Dec 16, 2026, 6:48:15`+"\u202f"+`pm IST</DIV>`,
			vidNum, i, i%40, i%40,
		)
	}
	buf.WriteString("</body></html>")

	start := time.Now()
	res, err := state.ParseGoogleTakeoutStreamDetailedWithOptions(
		bytes.NewReader(buf.Bytes()),
		int64(buf.Len()),
		"watch-history.html",
		true,
	)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("streaming HTML parse failed: %v", err)
	}
	if res.Format != "html" {
		t.Fatalf("expected html format, got %q", res.Format)
	}
	if res.TotalParsed != totalRows {
		t.Fatalf("expected totalParsed=%d, got %d", totalRows, res.TotalParsed)
	}
	// 2500 distinct vidNum IDs minus 15 indices overwritten by removed/deleted/private rows (0,1,2,500,501,502,1000,1001,1002,1500,1501,1502,2000,2001,2002)
	// plus 3 deduplicated placeholder sessions (removed, deleted, private) = 2488 exact entries.
	if len(res.Entries) != 2488 {
		t.Fatalf("expected 2488 preserved deduplicated entries, got %d", len(res.Entries))
	}
	var foundRemoved, foundDeleted, foundPrivate bool
	for _, e := range res.Entries {
		if e.Availability == "unavailable" {
			foundRemoved = true
		} else if e.Availability == "deleted" {
			foundDeleted = true
		} else if e.Availability == "private" {
			foundPrivate = true
		}
		if e.WatchedAt.Format(time.RFC3339) == "2026-12-16T13:18:15Z" && e.TimestampPrecision != "exact" {
			t.Fatalf("expected exact precision for IST entry, got %q", e.TimestampPrecision)
		}
	}
	if !foundRemoved || !foundDeleted || !foundPrivate {
		t.Fatalf("expected removed=%v deleted=%v private=%v", foundRemoved, foundDeleted, foundPrivate)
	}
	if elapsed > 10*time.Second {
		t.Fatalf("HTML parser took too long (%v) for %d rows", elapsed, totalRows)
	}
}

func TestMergeImportedHistoryBatchThroughputAndIdempotency(t *testing.T) {
	store := state.NewEphemeralStore()
	ctx := context.Background()
	const userID = "u_batch_perf"
	const total = 10000
	const batchSize = 500

	start := time.Now()
	base := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	for b := 0; b < total/batchSize; b++ {
		entries := make([]models.RecoveryEventInput, 0, batchSize)
		for i := 0; i < batchSize; i++ {
			idx := b*batchSize + i
			ts := base.Add(-time.Duration(idx) * time.Minute).Format(time.RFC3339)
			entries = append(entries, models.RecoveryEventInput{
				EventKey:           fmt.Sprintf("to_%d", idx),
				VideoID:            fmt.Sprintf("yt_batV%06d", idx%4000),
				SourceID:           fmt.Sprintf("batV%06d", idx%4000),
				Title:              fmt.Sprintf("Batch Video %d", idx),
				ChannelName:        fmt.Sprintf("BatchCh %d", idx%25),
				WatchedAt:          ts,
				TimestampPrecision: "exact",
				Availability:       "available",
			})
		}
		isFinal := b == (total/batchSize)-1
		if _, err := store.MergeImportedHistoryBatch(ctx, userID, models.HistoryRecoveryBatchRequest{
			RunID:      "run_batch_1",
			Source:     "google_takeout",
			BatchIndex: b,
			IsFinal:    isFinal,
			Entries:    entries,
		}); err != nil {
			t.Fatalf("batch %d failed: %v", b, err)
		}
	}
	elapsed := time.Since(start)
	if elapsed > 10*time.Second {
		t.Fatalf("MergeImportedHistoryBatch took too long for %d entries: %v", total, elapsed)
	}

	// Re-ingest batch 0 and assert 100% deduplicated
	dupRep, err := store.MergeImportedHistoryBatch(ctx, userID, models.HistoryRecoveryBatchRequest{
		RunID:      "run_batch_1",
		Source:     "google_takeout",
		BatchIndex: 0,
		Entries: []models.RecoveryEventInput{
			{
				EventKey:           "to_0",
				VideoID:            "yt_batV000000",
				SourceID:           "batV000000",
				Title:              "Batch Video 0",
				ChannelName:        "BatchCh 0",
				WatchedAt:          base.Format(time.RFC3339),
				TimestampPrecision: "exact",
			},
		},
	})
	if err != nil {
		t.Fatalf("dup batch failed: %v", err)
	}
	if dupRep.TotalStoredEvents != total {
		t.Fatalf("expected %d total stored events, got %d", total, dupRep.TotalStoredEvents)
	}

	summary, err := store.QueryImportedHistory(ctx, userID, "", "all", "all", 0, 50)
	if err != nil {
		t.Fatalf("QueryImportedHistory failed: %v", err)
	}
	if summary.Count != total || summary.UniqueVideos != 4000 || summary.RepeatedViews != 6000 {
		t.Fatalf("unexpected cached stats: count=%d unique=%d repeated=%d", summary.Count, summary.UniqueVideos, summary.RepeatedViews)
	}
}

func TestDownloadRecordLifecycleSnapshotAndRangeResume(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")
	tok, user := registerUser(t, ts.URL, "dl_user", "dl@example.com", "secret123")

	// Enable snapshot persistence
	snapPath := filepath.Join(t.TempDir(), "runtime_state.json")
	ep := srv.Store.(*state.EphemeralStore)
	if err := ep.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("EnableSnapshot failed: %v", err)
	}

	// Create a real owned media file on disk for Range HTTP 206 resume testing
	origDir := filepath.Join(srv.Cfg.MediaStorageDir, "originals")
	if err := os.MkdirAll(origDir, 0o755); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}
	mediaID := "own_range_test_1"
	mediaPayload := bytes.Repeat([]byte("0123456789ABCDEF"), 4096) // 64 KiB
	if err := os.WriteFile(filepath.Join(origDir, mediaID+".mp4"), mediaPayload, 0o644); err != nil {
		t.Fatalf("write media file failed: %v", err)
	}
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:              mediaID,
		OwnerUserID:     user.ID,
		SourceType:      models.SourceOwn,
		SourceID:        mediaID,
		Title:           "Range Resume Video",
		Description:     "Test downloadable file",
		DurationSeconds: 120,
		IsPublic:        true,
		Downloadable:    true,
		Status:          "ready",
		MimeType:        "video/mp4",
	})

	// 1. Test download options & signed URL HTTP 206 Range resume
	optResp := doAuthed(t, ts.URL, http.MethodGet, "/api/media/"+mediaID+"/download-options", tok, nil)
	var opts models.DownloadOptionsResponse
	_ = json.NewDecoder(optResp.Body).Decode(&opts)
	optResp.Body.Close()
	if optResp.StatusCode != http.StatusOK || !opts.Downloadable || len(opts.Options) == 0 {
		t.Fatalf("expected downloadable options, got %d %+v", optResp.StatusCode, opts)
	}
	dlURL := ts.URL + opts.Options[0].URL
	rangeReq, _ := http.NewRequest(http.MethodGet, dlURL, nil)
	rangeReq.Header.Set("Range", "bytes=16384-")
	rangeResp, err := http.DefaultClient.Do(rangeReq)
	if err != nil {
		t.Fatalf("range request failed: %v", err)
	}
	tail, _ := io.ReadAll(rangeResp.Body)
	rangeResp.Body.Close()
	if rangeResp.StatusCode != http.StatusPartialContent {
		t.Fatalf("expected 206 Partial Content, got %d", rangeResp.StatusCode)
	}
	if !bytes.Equal(tail, mediaPayload[16384:]) {
		t.Fatalf("resumed byte slice mismatch: got %d bytes, expected %d bytes", len(tail), len(mediaPayload)-16384)
	}

	// 2. Test queued -> completed DownloadRecord persistence across snapshot reload
	qResp := doAuthed(t, ts.URL, http.MethodPost, "/api/user/downloads", tok, map[string]any{
		"videoId":         mediaID,
		"title":           "Range Resume Video",
		"description":     "Test downloadable file",
		"durationSeconds": 120,
		"sourceType":      "own",
		"quality":         "original",
		"filename":        "Range Resume Video.mp4",
		"fileSizeBytes":   len(mediaPayload),
		"bytesDownloaded": 16384,
		"progress":        25,
		"status":          "queued",
	})
	qResp.Body.Close()
	if qResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving queued download, got %d", qResp.StatusCode)
	}

	cResp := doAuthed(t, ts.URL, http.MethodPost, "/api/user/downloads", tok, map[string]any{
		"videoId":         mediaID,
		"title":           "Range Resume Video",
		"description":     "Test downloadable file",
		"durationSeconds": 120,
		"sourceType":      "own",
		"quality":         "original",
		"filename":        "Range Resume Video.mp4",
		"fileSizeBytes":   len(mediaPayload),
		"bytesDownloaded": len(mediaPayload),
		"progress":        100,
		"status":          "completed",
	})
	cResp.Body.Close()
	if cResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving completed download, got %d", cResp.StatusCode)
	}

	if err := ep.SaveSnapshot(); err != nil {
		t.Fatalf("SaveSnapshot failed: %v", err)
	}
	reloaded := state.NewEphemeralStore()
	if err := reloaded.EnableSnapshot(snapPath); err != nil {
		t.Fatalf("reload EnableSnapshot failed: %v", err)
	}
	list, err := reloaded.ListDownloads(context.Background(), user.ID)
	if err != nil || len(list) != 1 {
		t.Fatalf("expected 1 persisted download after snapshot reload, got %+v err=%v", list, err)
	}
	if list[0].Status != "completed" || list[0].DurationSeconds != 120 || list[0].Filename != "Range Resume Video.mp4" || list[0].Progress != 100 {
		t.Fatalf("unexpected persisted download fields: %+v", list[0])
	}

	// 3. Delete and verify snapshot removes record
	delResp := doAuthed(t, ts.URL, http.MethodDelete, "/api/user/downloads/"+mediaID, tok, nil)
	delResp.Body.Close()
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting download, got %d", delResp.StatusCode)
	}
	if err := ep.SaveSnapshot(); err != nil {
		t.Fatalf("SaveSnapshot after delete failed: %v", err)
	}
	reloaded2 := state.NewEphemeralStore()
	_ = reloaded2.EnableSnapshot(snapPath)
	list2, _ := reloaded2.ListDownloads(context.Background(), user.ID)
	if len(list2) != 0 {
		t.Fatalf("expected 0 downloads after delete+reload, got %d", len(list2))
	}
}
