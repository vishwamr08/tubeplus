package tests

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func TestWatchHistoryCompletionPauseAndPersistence(t *testing.T) {
	ts, _ := newTestServer(t)
	tokA, _ := registerUser(t, ts.URL, "hist_alice", "hist_alice@example.com", "secret123")
	tokB, _ := registerUser(t, ts.URL, "hist_bob", "hist_bob@example.com", "secret123")

	vid1 := map[string]any{
		"id":              "yt_HIST000001",
		"sourceType":      "youtube",
		"sourceId":        "HIST000001",
		"title":           "Systems Architecture Talk",
		"channelId":       "yt_UC_SYS",
		"channelName":     "Systems Channel",
		"durationSeconds": 200,
	}
	vid2 := map[string]any{
		"id":              "yt_HIST000002",
		"sourceType":      "youtube",
		"sourceId":        "HIST000002",
		"title":           "Go Concurrency Patterns",
		"channelId":       "yt_UC_GO",
		"channelName":     "Go Talks",
		"durationSeconds": 100,
	}

	// Record first video with partial watch stats
	r1 := doAuthed(t, ts.URL, http.MethodPost, "/api/user/history", tokA, map[string]any{
		"videoId":                "yt_HIST000001",
		"positionSeconds":        45,
		"watchedDurationSeconds": 45,
		"durationSeconds":        200,
		"video":                  vid1,
	})
	if r1.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 recording vid1, got %d", r1.StatusCode)
	}
	r1.Body.Close()

	// Record second video near completion (92% -> should mark completed)
	r2 := doAuthed(t, ts.URL, http.MethodPost, "/api/user/history", tokA, map[string]any{
		"videoId":                "yt_HIST000002",
		"positionSeconds":        92,
		"watchedDurationSeconds": 92,
		"durationSeconds":        100,
		"video":                  vid2,
	})
	if r2.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 recording vid2, got %d", r2.StatusCode)
	}
	r2.Body.Close()

	// Verify Alice sees sorted history (most recent first) and completion stats, while Bob sees empty
	hResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history", tokA, nil)
	var hBody struct {
		Items []models.Video `json:"items"`
	}
	_ = json.NewDecoder(hResp.Body).Decode(&hBody)
	hResp.Body.Close()
	if len(hBody.Items) != 2 || hBody.Items[0].ID != "yt_HIST000002" {
		t.Fatalf("expected vid2 first in history, got %+v", hBody.Items)
	}
	if !hBody.Items[0].Completed || hBody.Items[0].CompletionPercent < 90 {
		t.Fatalf("expected vid2 marked completed with >=90%% completion, got %+v", hBody.Items[0])
	}

	bResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history", tokB, nil)
	var bBody struct {
		Items []models.Video `json:"items"`
	}
	_ = json.NewDecoder(bResp.Body).Decode(&bBody)
	bResp.Body.Close()
	if len(bBody.Items) != 0 {
		t.Fatalf("expected isolated empty history for Bob, got %d", len(bBody.Items))
	}

	// Pause watch history via preferences
	pResp := doAuthed(t, ts.URL, http.MethodPut, "/api/user/preferences", tokA, map[string]any{
		"theme":         "dark",
		"historyPaused": true,
	})
	if pResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving paused preference, got %d", pResp.StatusCode)
	}
	pResp.Body.Close()

	r3 := doAuthed(t, ts.URL, http.MethodPost, "/api/user/history", tokA, map[string]any{
		"videoId":                "yt_HIST000003",
		"positionSeconds":        30,
		"watchedDurationSeconds": 30,
		"durationSeconds":        120,
		"video": map[string]any{
			"id":         "yt_HIST000003",
			"sourceType": "youtube",
			"sourceId":   "HIST000003",
			"title":      "Should Not Be Recorded",
		},
	})
	var r3Body map[string]any
	_ = json.NewDecoder(r3.Body).Decode(&r3Body)
	r3.Body.Close()
	if r3.StatusCode != http.StatusOK || r3Body["paused"] != true {
		t.Fatalf("expected paused=true ack while history paused, got status=%d body=%+v", r3.StatusCode, r3Body)
	}

	hAfterPause := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history", tokA, nil)
	_ = json.NewDecoder(hAfterPause.Body).Decode(&hBody)
	hAfterPause.Body.Close()
	if len(hBody.Items) != 2 {
		t.Fatalf("expected no new history item while paused, got %d", len(hBody.Items))
	}

	// Remove individual item & verify remaining item persists
	delOne := doAuthed(t, ts.URL, http.MethodDelete, "/api/user/history/yt_HIST000001", tokA, nil)
	if delOne.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting history item, got %d", delOne.StatusCode)
	}
	delOne.Body.Close()

	hAfterDel := doAuthed(t, ts.URL, http.MethodGet, "/api/user/history", tokA, nil)
	_ = json.NewDecoder(hAfterDel.Body).Decode(&hBody)
	hAfterDel.Body.Close()
	if len(hBody.Items) != 1 || hBody.Items[0].ID != "yt_HIST000002" {
		t.Fatalf("expected only vid2 remaining after delete, got %+v", hBody.Items)
	}
}

func TestDownloadsMetadataAndRecommendationFeedbackAndDiversity(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-rec-key")
	tok, _ := registerUser(t, ts.URL, "rec_user", "rec_user@example.com", "secret123")

	// 1. Downloads metadata rejects YouTube videos and persists authorized own downloads
	ytDl := doAuthed(t, ts.URL, http.MethodPost, "/api/user/downloads", tok, map[string]any{
		"videoId":    "yt_blocked123",
		"title":      "Blocked YT",
		"sourceType": "youtube",
		"quality":    "720p",
		"status":     "completed",
	})
	ytDl.Body.Close()
	if ytDl.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 rejecting YouTube offline download metadata, got %d", ytDl.StatusCode)
	}

	ownDl := doAuthed(t, ts.URL, http.MethodPost, "/api/user/downloads", tok, map[string]any{
		"videoId":       "own_dl_01",
		"title":         "Creator Studio Offline Video",
		"channelId":     "ch_creator_1",
		"channelName":   "Creator Studio",
		"sourceType":    "own",
		"quality":       "1080p",
		"mimeType":      "video/mp4",
		"fileSizeBytes": 1048576,
		"status":        "completed",
	})
	ownDl.Body.Close()
	if ownDl.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving own download metadata, got %d", ownDl.StatusCode)
	}

	dlList := doAuthed(t, ts.URL, http.MethodGet, "/api/user/downloads", tok, nil)
	var dlBody struct {
		Items []models.DownloadRecord `json:"items"`
	}
	_ = json.NewDecoder(dlList.Body).Decode(&dlBody)
	dlList.Body.Close()
	if len(dlBody.Items) != 1 || dlBody.Items[0].VideoID != "own_dl_01" || dlBody.Items[0].FileSizeBytes != 1048576 {
		t.Fatalf("unexpected persisted download list: %+v", dlBody.Items)
	}

	delDl := doAuthed(t, ts.URL, http.MethodDelete, "/api/user/downloads/own_dl_01", tok, nil)
	delDl.Body.Close()
	if delDl.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting download metadata, got %d", delDl.StatusCode)
	}

	// 2. Mock YouTube discovery feed with single-channel flood & duplicate thumbnails -> verify diversification + feedback filtering
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/videos":
			items := []map[string]any{
				{
					"id": "VID_A1",
					"snippet": map[string]any{
						"title":        "Spam Channel Flood 1",
						"channelId":    "UC_FLOOD",
						"channelTitle": "Flood Creator",
						"publishedAt":  "2026-12-10T10:00:00Z",
						"categoryId":   "28",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/VID_A1/hqdefault.jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT5M00S"},
					"statistics":     map[string]string{"viewCount": "900000", "likeCount": "1000"},
					"status":         map[string]any{"embeddable": true},
				},
				{
					"id": "VID_A2",
					"snippet": map[string]any{
						"title":        "Spam Channel Flood 2",
						"channelId":    "UC_FLOOD",
						"channelTitle": "Flood Creator",
						"publishedAt":  "2026-12-10T09:00:00Z",
						"categoryId":   "28",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/VID_A2/hqdefault.jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT5M00S"},
					"statistics":     map[string]string{"viewCount": "890000", "likeCount": "1000"},
					"status":         map[string]any{"embeddable": true},
				},
				{
					"id": "VID_A3",
					"snippet": map[string]any{
						"title":        "Spam Channel Flood 3",
						"channelId":    "UC_FLOOD",
						"channelTitle": "Flood Creator",
						"publishedAt":  "2026-12-10T08:00:00Z",
						"categoryId":   "28",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/VID_A3/hqdefault.jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT5M00S"},
					"statistics":     map[string]string{"viewCount": "880000", "likeCount": "1000"},
					"status":         map[string]any{"embeddable": true},
				},
				{
					"id": "VID_B1",
					"snippet": map[string]any{
						"title":        "Diverse Science Explained",
						"channelId":    "UC_SCI",
						"channelTitle": "Science Today",
						"publishedAt":  "2026-12-10T07:00:00Z",
						"categoryId":   "27",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/VID_B1/hqdefault.jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT8M00S"},
					"statistics":     map[string]string{"viewCount": "500000", "likeCount": "2000"},
					"status":         map[string]any{"embeddable": true},
				},
				{
					"id": "VID_DUP_THUMB",
					"snippet": map[string]any{
						"title":        "Reposted Duplicate Frame",
						"channelId":    "UC_REPOST",
						"channelTitle": "Repost Channel",
						"publishedAt":  "2026-12-10T06:00:00Z",
						"categoryId":   "24",
						"thumbnails":   map[string]any{"high": map[string]string{"url": "https://i.ytimg.com/vi/VID_B1/maxresdefault.jpg"}},
					},
					"contentDetails": map[string]string{"duration": "PT6M00S"},
					"statistics":     map[string]string{"viewCount": "450000", "likeCount": "500"},
					"status":         map[string]any{"embeddable": true},
				},
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"items": items})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)

	home1 := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=10", tok, nil)
	var home1Body models.PaginatedVideos
	_ = json.NewDecoder(home1.Body).Decode(&home1Body)
	home1.Body.Close()

	// Duplicate YouTube thumbnail frame (VID_DUP_THUMB reusing VID_B1) must be deduplicated,
	// and first 2 videos must NOT be back-to-back from UC_FLOOD.
	for _, it := range home1Body.Items {
		if it.ID == "yt_VID_DUP_THUMB" {
			t.Fatalf("expected duplicate thumbnail item yt_VID_DUP_THUMB to be deduplicated, got %+v", home1Body.Items)
		}
	}
	if len(home1Body.Items) < 2 || (home1Body.Items[0].ChannelID == "yt_UC_FLOOD" && home1Body.Items[1].ChannelID == "yt_UC_FLOOD") {
		t.Fatalf("expected channel diversity preventing consecutive UC_FLOOD videos at top, got %+v", home1Body.Items)
	}

	// Mark UC_FLOOD as "Don't recommend channel" -> none of UC_FLOOD's videos appear on home
	fbResp := doAuthed(t, ts.URL, http.MethodPost, "/api/recommendations/feedback", tok, map[string]any{
		"channelId":    "yt_UC_FLOOD",
		"feedbackType": "dont_recommend_channel",
	})
	fbResp.Body.Close()
	if fbResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving recommendation feedback, got %d", fbResp.StatusCode)
	}

	home2 := doAuthed(t, ts.URL, http.MethodGet, "/api/home?limit=10", tok, nil)
	var home2Body models.PaginatedVideos
	_ = json.NewDecoder(home2.Body).Decode(&home2Body)
	home2.Body.Close()
	for _, it := range home2Body.Items {
		if strings.Contains(it.ChannelID, "UC_FLOOD") {
			t.Fatalf("expected UC_FLOOD filtered out after feedback, found %+v", it)
		}
	}
}
