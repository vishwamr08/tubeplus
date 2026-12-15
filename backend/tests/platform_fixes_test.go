package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func TestYouTubeChannelStatsCommentsAndOAuthCancel(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")

	disabledComments := false
	hiddenSubs := false

	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/channels":
			stats := map[string]any{
				"subscriberCount":       "42500000",
				"hiddenSubscriberCount": hiddenSubs,
				"viewCount":             "1234567890",
				"videoCount":            "312",
			}
			if hiddenSubs {
				delete(stats, "subscriberCount")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": r.URL.Query().Get("id"),
						"snippet": map[string]any{
							"title":       "Real Science Channel",
							"description": "Official channel description",
							"customUrl":   "@realscience",
							"thumbnails": map[string]any{
								"high": map[string]string{"url": "https://example.com/avatar.jpg"},
							},
						},
						"contentDetails": map[string]any{
							"relatedPlaylists": map[string]string{"uploads": "UU_REAL_UPLOADS"},
						},
						"statistics": stats,
					},
				},
			})
		case r.URL.Path == "/playlistItems":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"snippet": map[string]any{"resourceId": map[string]string{"videoId": "vid12345678"}}},
				},
			})
		case r.URL.Path == "/videos":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "vid12345678",
						"snippet": map[string]any{
							"title":        "Fast Quantum Physics",
							"description":  "Real YouTube video",
							"channelId":    "UC_REAL_CH1",
							"channelTitle": "Real Science Channel",
							"publishedAt":  "2026-01-10T00:00:00Z",
							"categoryId":   "28",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/v1.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT10M5S"},
						"statistics":     map[string]string{"viewCount": "95000", "likeCount": "3200"},
						"status":         map[string]bool{"embeddable": true},
					},
				},
			})
		case r.URL.Path == "/commentThreads":
			if disabledComments {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":{"errors":[{"reason":"commentsDisabled"}]}}`))
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"nextPageToken": "next_cmt_page",
				"items": []map[string]any{
					{
						"id": "thread1",
						"snippet": map[string]any{
							"topLevelComment": map[string]any{
								"id": "cmt1",
								"snippet": map[string]any{
									"authorDisplayName":     "Alex Viewer",
									"authorProfileImageUrl": "https://example.com/alex.jpg",
									"textOriginal":          "Super clear explanation!",
									"likeCount":             42,
									"publishedAt":           "2026-01-11T12:00:00Z",
								},
							},
						},
						"replies": map[string]any{
							"comments": []map[string]any{
								{
									"id": "rep1",
									"snippet": map[string]any{
										"authorDisplayName":     "Real Science Channel",
										"authorProfileImageUrl": "https://example.com/avatar.jpg",
										"textOriginal":          "Thanks Alex!",
										"likeCount":             5,
										"publishedAt":           "2026-01-11T13:00:00Z",
									},
								},
							},
						},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()

	// Configure YT client with mock server
	srv.YT.SetBaseURL(mockYT.URL)

	// 1. Seed a stub channel with 0 subscribers (simulating old UpsertVideo stub) and verify GetChannel returns real stats
	_ = srv.Store.UpsertChannel(context.Background(), models.Channel{
		ID:         "yt_UC_REAL_CH1",
		SourceType: models.SourceYouTube,
		SourceID:   "UC_REAL_CH1",
		Name:       "Real Science Channel",
	})

	chResp, err := http.Get(ts.URL + "/api/channels/yt_UC_REAL_CH1")
	if err != nil {
		t.Fatalf("GET /api/channels failed: %v", err)
	}
	var ch models.Channel
	_ = json.NewDecoder(chResp.Body).Decode(&ch)
	chResp.Body.Close()
	if ch.SubscribersCount != 42500000 || ch.ViewCount != 1234567890 || ch.VideosCount != 312 || ch.HiddenSubscriberCount {
		t.Fatalf("expected accurate channel stats, got %+v", ch)
	}
	if len(ch.Videos) != 1 || ch.Videos[0].ID != "yt_vid12345678" {
		t.Fatalf("expected channel uploads to be loaded, got %+v", ch.Videos)
	}

	// 2. Hidden subscriber count check
	hiddenSubs = true
	chHiddenResp, _ := http.Get(ts.URL + "/api/channels/yt_UC_HIDDEN_SUBS")
	var chHidden models.Channel
	_ = json.NewDecoder(chHiddenResp.Body).Decode(&chHidden)
	chHiddenResp.Body.Close()
	if !chHidden.HiddenSubscriberCount || chHidden.SubscribersCount != 0 {
		t.Fatalf("expected HiddenSubscriberCount=true and SubscribersCount=0, got %+v", chHidden)
	}

	// 3. YouTube comments & replies
	cmResp, err := http.Get(ts.URL + "/api/videos/yt_vid12345678/comments?sort=top")
	if err != nil {
		t.Fatalf("GET comments failed: %v", err)
	}
	var cmOut models.CommentsResponse
	_ = json.NewDecoder(cmResp.Body).Decode(&cmOut)
	cmResp.Body.Close()
	if len(cmOut.Items) != 1 || cmOut.Items[0].AuthorName != "Alex Viewer" || len(cmOut.Items[0].Replies) != 1 || cmOut.NextPageToken != "next_cmt_page" {
		t.Fatalf("unexpected comments payload: %+v", cmOut)
	}

	// 4. Disabled comments
	disabledComments = true
	cmDisResp, _ := http.Get(ts.URL + "/api/videos/yt_disabled999/comments")
	var cmDis models.CommentsResponse
	_ = json.NewDecoder(cmDisResp.Body).Decode(&cmDis)
	cmDisResp.Body.Close()
	if !cmDis.Disabled || cmDis.Reason == "" {
		t.Fatalf("expected disabled=true and explanatory reason, got %+v", cmDis)
	}

	// 5. Fast Home feed should not require DB writes
	homeResp, err := http.Get(ts.URL + "/api/home?limit=5")
	if err != nil {
		t.Fatalf("GET /api/home failed: %v", err)
	}
	var homeOut models.PaginatedVideos
	_ = json.NewDecoder(homeResp.Body).Decode(&homeOut)
	homeResp.Body.Close()
	if len(homeOut.Items) != 1 || homeOut.Items[0].SubscribersCount != 42500000 {
		t.Fatalf("expected enriched YouTube home items, got %+v", homeOut.Items)
	}

	// 6. Google OAuth cancellation redirects back to Android deep link origin
	srv.Google = auth.NewGoogleService("client-id", "client-secret", ts.URL+"/api/auth/google/callback", ts.URL+"/api/youtube/connect/callback")
	urlResp, err := http.Get(ts.URL + "/api/auth/google/url?redirectOrigin=com.tubeplus.app://app")
	if err != nil {
		t.Fatalf("google url failed: %v", err)
	}
	var urlOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(urlResp.Body).Decode(&urlOut)
	urlResp.Body.Close()
	stateIdx := strings.Index(urlOut.AuthURL, "state=")
	if stateIdx < 0 {
		t.Fatalf("missing state in authUrl: %s", urlOut.AuthURL)
	}
	rest := urlOut.AuthURL[stateIdx+len("state="):]
	stateVal := strings.Split(rest, "&")[0]

	noFollowClient := &http.Client{
		Timeout: 5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	cbResp, err := noFollowClient.Get(ts.URL + "/api/auth/google/callback?error=access_denied&state=" + stateVal)
	if err != nil {
		t.Fatalf("callback failed: %v", err)
	}
	cbResp.Body.Close()
	loc := cbResp.Header.Get("Location")
	if !strings.HasPrefix(loc, "com.tubeplus.app://app/auth/callback?error=access_denied") {
		t.Fatalf("expected redirect back to Android deep link, got %q", loc)
	}

	// 7. Download options: blocked for YouTube video, allowed for own downloadable video
	ytDlResp, err := http.Get(ts.URL + "/api/media/yt_vid12345678/download-options")
	if err != nil {
		t.Fatalf("download-options for yt failed: %v", err)
	}
	var ytDl models.DownloadOptionsResponse
	_ = json.NewDecoder(ytDlResp.Body).Decode(&ytDl)
	ytDlResp.Body.Close()
	if ytDl.Downloadable || len(ytDl.Options) != 0 || ytDl.Reason == "" {
		t.Fatalf("expected YouTube video download to be blocked with explanation, got %+v", ytDl)
	}

	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "own_dl_test",
		SourceType:         models.SourceOwn,
		SourceID:           "own_dl_test",
		Title:              "Authorized Creator Video",
		ChannelID:          "ch_own_1",
		ChannelName:        "Creator",
		IsPublic:           true,
		Downloadable:       true,
		Status:             "ready",
		MP4URL:             "/api/media/own_dl_test/stream",
		StreamURL:          "/api/media/own_dl_test/stream",
		MediaMetadata:      &models.MediaMetadata{Width: 1280, Height: 720},
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
	})
	// Missing backing file must NOT claim Downloadable: true
	missingDlResp, err := http.Get(ts.URL + "/api/media/own_dl_test/download-options")
	if err != nil {
		t.Fatalf("download-options for missing file failed: %v", err)
	}
	var missingDl models.DownloadOptionsResponse
	_ = json.NewDecoder(missingDlResp.Body).Decode(&missingDl)
	missingDlResp.Body.Close()
	if missingDl.Downloadable || missingDl.Reason == "" {
		t.Fatalf("expected missing backing file to report Downloadable: false, got %+v", missingDl)
	}

	// Provide actual backing MP4 file in originals/ and verify options + downloadable stream
	origDir := filepath.Join(srv.Cfg.MediaStorageDir, "originals")
	_ = os.MkdirAll(origDir, 0o755)
	sampleMP4 := append([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '2'}, make([]byte, 256)...)
	if err := os.WriteFile(filepath.Join(origDir, "own_dl_test.mp4"), sampleMP4, 0o644); err != nil {
		t.Fatalf("write sample mp4 failed: %v", err)
	}

	ownDlResp, err := http.Get(ts.URL + "/api/media/own_dl_test/download-options")
	if err != nil {
		t.Fatalf("download-options for own failed: %v", err)
	}
	var ownDl models.DownloadOptionsResponse
	_ = json.NewDecoder(ownDlResp.Body).Decode(&ownDl)
	ownDlResp.Body.Close()
	if !ownDl.Downloadable || len(ownDl.Options) != 1 || ownDl.Options[0].Quality != "720p" {
		t.Fatalf("expected 1 authorized 720p option, got %+v", ownDl)
	}
	if ownDl.Options[0].FileSizeBytes != int64(len(sampleMP4)) {
		t.Fatalf("expected file size %d, got %d", len(sampleMP4), ownDl.Options[0].FileSizeBytes)
	}
	dlFileResp, err := http.Get(ts.URL + ownDl.Options[0].URL)
	if err != nil {
		t.Fatalf("download fetch failed: %v", err)
	}
	dlFileResp.Body.Close()
	if dlFileResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 downloading media, got %d", dlFileResp.StatusCode)
	}
	if ct := dlFileResp.Header.Get("Content-Type"); !strings.Contains(ct, "video/mp4") {
		t.Fatalf("expected video/mp4 Content-Type, got %q", ct)
	}
	if disp := dlFileResp.Header.Get("Content-Disposition"); !strings.Contains(disp, "attachment") || !strings.Contains(disp, "Authorized Creator Video.mp4") {
		t.Fatalf("expected attachment Content-Disposition with title, got %q", disp)
	}

	// 8. Session refresh endpoint
	tok, _ := registerUser(t, ts.URL, "refresh_tester", "refresh@example.com", "secret123")
	refResp := doAuthed(t, ts.URL, http.MethodPost, "/api/auth/refresh", tok, nil)
	if refResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from /api/auth/refresh, got %d", refResp.StatusCode)
	}
	var refOut struct {
		Token string             `json:"token"`
		User  models.UserProfile `json:"user"`
	}
	_ = json.NewDecoder(refResp.Body).Decode(&refOut)
	refResp.Body.Close()
	if refOut.Token == "" || refOut.User.Email != "refresh@example.com" {
		t.Fatalf("unexpected refresh session response: %+v", refOut)
	}

	// 9. Unified callback dispatches youtube_connect cancellation through /api/auth/google/callback
	unifiedSrv := auth.NewGoogleService("client-id", "client-secret", ts.URL+"/api/auth/google/callback", ts.URL+"/api/auth/google/callback")
	srv.Google = unifiedSrv
	ytUrlResp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/connect/url?redirectOrigin=com.tubeplus.app://app", tok, nil)
	if ytUrlResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 from /api/youtube/connect/url, got %d", ytUrlResp.StatusCode)
	}
	var ytUrlOut struct {
		AuthURL string `json:"authUrl"`
	}
	_ = json.NewDecoder(ytUrlResp.Body).Decode(&ytUrlOut)
	ytUrlResp.Body.Close()
	ytStateIdx := strings.Index(ytUrlOut.AuthURL, "state=")
	if ytStateIdx < 0 {
		t.Fatalf("missing state in youtube authUrl: %s", ytUrlOut.AuthURL)
	}
	ytStateVal := strings.Split(ytUrlOut.AuthURL[ytStateIdx+len("state="):], "&")[0]
	ytCbResp, err := noFollowClient.Get(ts.URL + "/api/auth/google/callback?error=access_denied&state=" + ytStateVal)
	if err != nil {
		t.Fatalf("unified youtube callback failed: %v", err)
	}
	ytCbResp.Body.Close()
	ytLoc := ytCbResp.Header.Get("Location")
	if !strings.HasPrefix(ytLoc, "com.tubeplus.app://app/profile?yt_error=access_denied") {
		t.Fatalf("expected unified callback redirect to Android profile yt_error, got %q", ytLoc)
	}
}

func TestHomeSectionsPlaylistSearchAndOAuthMissingCodeRedirect(t *testing.T) {
	ts, srv := newFullTestServer(t, "test-yt-key")

	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/search":
			if r.URL.Query().Get("eventType") == "live" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"nextPageToken": "live_p2",
					"items": []map[string]any{
						{"id": map[string]string{"kind": "youtube#video", "videoId": "live1234567"}},
						{"id": map[string]string{"kind": "youtube#video", "videoId": "live1234567"}},
					},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"nextPageToken": "srch_p2",
				"items": []map[string]any{
					{"id": map[string]string{"kind": "youtube#video", "videoId": "vid12345678"}},
					{
						"id": map[string]string{"kind": "youtube#playlist", "playlistId": "PL_TUBEPLUS_1"},
						"snippet": map[string]any{
							"title":        "Go Engineering Series",
							"description":  "Full playlist",
							"channelTitle": "Go Academy",
							"publishedAt":  "2026-01-10T00:00:00Z",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/pl.jpg"}},
						},
					},
				},
			})
		case "/videos":
			ids := r.URL.Query().Get("id")
			vidID := "vid12345678"
			if strings.Contains(ids, "live1234567") {
				vidID = "live1234567"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": vidID,
						"snippet": map[string]any{
							"title":        "Stream " + vidID,
							"channelId":    "UC_CH1",
							"channelTitle": "Channel One",
							"publishedAt":  "2026-01-10T00:00:00Z",
							"categoryId":   "28",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/v.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT5M"},
						"statistics":     map[string]string{"viewCount": "1000", "likeCount": "50"},
						"status":         map[string]bool{"embeddable": true},
					},
				},
			})
		case "/channels":
			_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
		case "/playlists":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "PL_TUBEPLUS_1",
						"snippet": map[string]any{
							"title":        "Go Engineering Series",
							"description":  "Full playlist",
							"channelTitle": "Go Academy",
							"publishedAt":  "2026-01-10T00:00:00Z",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/pl.jpg"}},
						},
						"contentDetails": map[string]int{"itemCount": 1},
					},
				},
			})
		case "/playlistItems":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"snippet": map[string]any{"resourceId": map[string]string{"videoId": "vid12345678"}}},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()
	srv.YT.SetBaseURL(mockYT.URL)

	// 1. Live streams category deduplicates and paginates
	liveResp, err := http.Get(ts.URL + "/api/home?category=Live+streams&limit=10")
	if err != nil {
		t.Fatalf("live streams home failed: %v", err)
	}
	var liveOut models.PaginatedVideos
	_ = json.NewDecoder(liveResp.Body).Decode(&liveOut)
	liveResp.Body.Close()
	if len(liveOut.Items) != 1 || liveOut.Items[0].ID != "yt_live1234567" || liveOut.NextPageToken != "live_p2" {
		t.Fatalf("unexpected live streams response: %+v", liveOut)
	}

	// 2. Search returns playlists and /api/playlists/ytpl_... resolves inside TubePlus
	srchResp, err := http.Get(ts.URL + "/api/youtube/search?q=golang")
	if err != nil {
		t.Fatalf("youtube search failed: %v", err)
	}
	var srchOut models.SearchResult
	_ = json.NewDecoder(srchResp.Body).Decode(&srchOut)
	srchResp.Body.Close()
	if len(srchOut.Playlists) != 1 || srchOut.Playlists[0].ID != "ytpl_PL_TUBEPLUS_1" {
		t.Fatalf("expected playlist result in search, got %+v", srchOut.Playlists)
	}

	plResp, err := http.Get(ts.URL + "/api/playlists/ytpl_PL_TUBEPLUS_1")
	if err != nil {
		t.Fatalf("GET youtube playlist failed: %v", err)
	}
	var plOut models.Playlist
	_ = json.NewDecoder(plResp.Body).Decode(&plOut)
	plResp.Body.Close()
	if plOut.Title != "Go Engineering Series" || len(plOut.Items) != 1 {
		t.Fatalf("unexpected YouTube playlist detail: %+v", plOut)
	}

	// 3. Missing OAuth code redirects cleanly back to frontend error route instead of raw JSON
	srv.Google = auth.NewGoogleService("client-id", "client-secret", ts.URL+"/api/auth/google/callback", ts.URL+"/api/auth/google/callback")
	noFollow := &http.Client{
		Timeout: 5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	missingResp, err := noFollow.Get(ts.URL + "/api/auth/google/callback")
	if err != nil {
		t.Fatalf("missing callback failed: %v", err)
	}
	missingResp.Body.Close()
	if missingResp.StatusCode != http.StatusFound || !strings.Contains(missingResp.Header.Get("Location"), "/auth/callback?error=") {
		t.Fatalf("expected 302 redirect on missing state/code, got %d (%q)", missingResp.StatusCode, missingResp.Header.Get("Location"))
	}
}

func TestAuthorizedDownloadFlowSmallLargeQualitiesAndSecurity(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	ownerTok, _ := registerUser(t, ts.URL, "dl_owner", "dl_owner@example.com", "secret123")
	otherTok, _ := registerUser(t, ts.URL, "dl_other", "dl_other@example.com", "secret123")

	// 1. Small WebM upload preserves MIME type, extension, and title filename
	var webmBuf bytes.Buffer
	mw := multipart.NewWriter(&webmBuf)
	_ = mw.WriteField("title", "Quick Clip: Demo?")
	_ = mw.WriteField("category", "Technology")
	_ = mw.WriteField("isPublic", "true")
	fw, _ := mw.CreateFormFile("video", "clip.webm")
	webmBytes := append([]byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0xF7, 0x81, 0x01}, []byte("webm-payload-12345")...)
	_, _ = fw.Write(webmBytes)
	_ = mw.Close()

	upReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/media/upload", &webmBuf)
	upReq.Header.Set("Authorization", "Bearer "+ownerTok)
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	upResp, err := http.DefaultClient.Do(upReq)
	if err != nil || upResp.StatusCode != http.StatusCreated {
		t.Fatalf("webm upload failed: %v status=%d", err, upResp.StatusCode)
	}
	var smallVid models.Video
	_ = json.NewDecoder(upResp.Body).Decode(&smallVid)
	upResp.Body.Close()

	optResp, err := http.Get(ts.URL + "/api/media/" + smallVid.ID + "/download-options")
	if err != nil {
		t.Fatalf("download-options small failed: %v", err)
	}
	var smallOpts models.DownloadOptionsResponse
	_ = json.NewDecoder(optResp.Body).Decode(&smallOpts)
	optResp.Body.Close()
	if !smallOpts.Downloadable || len(smallOpts.Options) == 0 {
		t.Fatalf("expected small video downloadable, got %+v", smallOpts)
	}
	if smallOpts.Options[0].MimeType != "video/webm" || smallOpts.Options[0].FileSizeBytes != int64(len(webmBytes)) {
		t.Fatalf("expected webm option metadata, got %+v", smallOpts.Options[0])
	}

	dlResp, err := http.Get(ts.URL + smallOpts.Options[0].URL)
	if err != nil {
		t.Fatalf("small download GET failed: %v", err)
	}
	gotSmall, _ := io.ReadAll(dlResp.Body)
	dlResp.Body.Close()
	if dlResp.StatusCode != http.StatusOK || !bytes.Equal(gotSmall, webmBytes) {
		t.Fatalf("expected exact %d downloaded bytes (status=%d), got %d", len(webmBytes), dlResp.StatusCode, len(gotSmall))
	}
	if !strings.Contains(dlResp.Header.Get("Content-Type"), "video/webm") {
		t.Fatalf("expected video/webm content-type, got %q", dlResp.Header.Get("Content-Type"))
	}
	if disp := dlResp.Header.Get("Content-Disposition"); !strings.Contains(disp, "attachment") || !strings.Contains(disp, "Quick Clip Demo.webm") {
		t.Fatalf("expected cleaned webm filename in Content-Disposition, got %q", disp)
	}

	// 2. Large (4 MB) Private MP4 upload: full download + 206 Range request + auth enforcement + CORS headers
	largeBytes := make([]byte, 4*1024*1024)
	copy(largeBytes[:12], []byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '2'})
	for i := 12; i < len(largeBytes); i += 1024 {
		largeBytes[i] = byte(i % 251)
	}

	var lgBuf bytes.Buffer
	lgMw := multipart.NewWriter(&lgBuf)
	_ = lgMw.WriteField("title", "Large Production Feature")
	_ = lgMw.WriteField("category", "Film & Animation")
	_ = lgMw.WriteField("isPublic", "false")
	lgFw, _ := lgMw.CreateFormFile("video", "feature.mp4")
	_, _ = lgFw.Write(largeBytes)
	_ = lgMw.Close()

	lgUpReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/media/upload", &lgBuf)
	lgUpReq.Header.Set("Authorization", "Bearer "+ownerTok)
	lgUpReq.Header.Set("Content-Type", lgMw.FormDataContentType())
	lgUpResp, err := http.DefaultClient.Do(lgUpReq)
	if err != nil || lgUpResp.StatusCode != http.StatusCreated {
		t.Fatalf("large upload failed: %v status=%d", err, lgUpResp.StatusCode)
	}
	var largeVid models.Video
	_ = json.NewDecoder(lgUpResp.Body).Decode(&largeVid)
	lgUpResp.Body.Close()

	// Non-owner rejected from download-options & download
	otherOptResp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/media/"+largeVid.ID+"/download-options", otherTok, nil))
	otherOptResp.Body.Close()
	if otherOptResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-owner download-options on private video, got %d", otherOptResp.StatusCode)
	}

	ownerOptResp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/media/"+largeVid.ID+"/download-options", ownerTok, nil))
	var lgOpts models.DownloadOptionsResponse
	_ = json.NewDecoder(ownerOptResp.Body).Decode(&lgOpts)
	ownerOptResp.Body.Close()
	if !lgOpts.Downloadable || len(lgOpts.Options) == 0 || lgOpts.Options[0].FileSizeBytes != int64(len(largeBytes)) {
		t.Fatalf("unexpected large video options: %+v", lgOpts)
	}

	// Non-owner with leaked signed URL still gets 403 on private download
	otherDlResp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+lgOpts.Options[0].URL, otherTok, nil))
	otherDlResp.Body.Close()
	if otherDlResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 when non-owner fetches private signed download URL, got %d", otherDlResp.StatusCode)
	}

	// Range request for 1 MB slice returns 206 Partial Content with exact bytes
	rngReq := authedReq(http.MethodGet, ts.URL+lgOpts.Options[0].URL, ownerTok, nil)
	rngReq.Header.Set("Range", "bytes=1048576-2097151")
	rngResp, err := http.DefaultClient.Do(rngReq)
	if err != nil {
		t.Fatalf("range download failed: %v", err)
	}
	rngBody, _ := io.ReadAll(rngResp.Body)
	rngResp.Body.Close()
	if rngResp.StatusCode != http.StatusPartialContent || !bytes.Equal(rngBody, largeBytes[1048576:2097152]) {
		t.Fatalf("expected 206 exact 1MB slice, got status=%d len=%d range=%q", rngResp.StatusCode, len(rngBody), rngResp.Header.Get("Content-Range"))
	}

	// Full large download verifies byte integrity
	fullReq := authedReq(http.MethodGet, ts.URL+lgOpts.Options[0].URL, ownerTok, nil)
	fullResp, err := http.DefaultClient.Do(fullReq)
	if err != nil {
		t.Fatalf("full large download failed: %v", err)
	}
	fullBody, _ := io.ReadAll(fullResp.Body)
	fullResp.Body.Close()
	if fullResp.StatusCode != http.StatusOK || !bytes.Equal(fullBody, largeBytes) {
		t.Fatalf("expected full 4MB exact match (status=%d), got %d bytes", fullResp.StatusCode, len(fullBody))
	}

	// Non-existent quality returns 404
	badQualURL := strings.Replace(lgOpts.Options[0].URL, "quality=original", "quality=999p", 1)
	badQualResp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+badQualURL, ownerTok, nil))
	badQualResp.Body.Close()
	if badQualResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for unavailable download quality, got %d", badQualResp.StatusCode)
	}

	// Non-downloadable video rejected even with valid signature
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:           "own_nodl",
		SourceType:   models.SourceOwn,
		SourceID:     "own_nodl",
		Title:        "No Download Allowed",
		ChannelID:    "ch_own_1",
		ChannelName:  "Creator",
		IsPublic:     true,
		Downloadable: false,
		Status:       "ready",
	})
	nodlURL := srv.Streaming.SignDownloadURL("own_nodl", "original")
	nodlResp, _ := http.Get(ts.URL + nodlURL)
	nodlResp.Body.Close()
	if nodlResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-downloadable video, got %d", nodlResp.StatusCode)
	}

	// CORS preflight & exposed headers include Range & Content-Disposition
	corsReq, _ := http.NewRequest(http.MethodOptions, ts.URL+smallOpts.Options[0].URL, nil)
	corsReq.Header.Set("Origin", "http://localhost:5173")
	corsReq.Header.Set("Access-Control-Request-Headers", "Authorization, Range")
	corsResp, err := http.DefaultClient.Do(corsReq)
	if err != nil {
		t.Fatalf("CORS preflight failed: %v", err)
	}
	corsResp.Body.Close()
	if !strings.Contains(corsResp.Header.Get("Access-Control-Allow-Headers"), "Range") ||
		!strings.Contains(corsResp.Header.Get("Access-Control-Expose-Headers"), "Content-Disposition") {
		t.Fatalf("CORS headers missing Range/Content-Disposition: allow=%q expose=%q",
			corsResp.Header.Get("Access-Control-Allow-Headers"),
			corsResp.Header.Get("Access-Control-Expose-Headers"))
	}

	// HLS master.m3u8 multi-rendition parser extracts resolutions sorted highest-first
	hlsDir := filepath.Join(srv.Cfg.MediaStorageDir, "hls", largeVid.ID)
	_ = os.MkdirAll(hlsDir, 0o755)
	_ = os.WriteFile(filepath.Join(hlsDir, "v0.m3u8"), []byte("#EXTM3U\n"), 0o644)
	_ = os.WriteFile(filepath.Join(hlsDir, "v1.m3u8"), []byte("#EXTM3U\n"), 0o644)
	_ = os.WriteFile(filepath.Join(hlsDir, "master.m3u8"), []byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nv0.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720\nv1.m3u8\n"), 0o644)
	parsedRenditions := srv.Streaming.ParseHLSRenditions(largeVid.ID)
	if len(parsedRenditions) != 2 || parsedRenditions[0].Height != 720 || parsedRenditions[1].Height != 360 {
		t.Fatalf("expected [720p, 360p] parsed HLS renditions, got %+v", parsedRenditions)
	}
}

func TestFeedbackAndPreferencesPersistence(t *testing.T) {
	ts, _ := newFullTestServer(t, "")
	tok, _ := registerUser(t, ts.URL, "prefsuser", "prefs@example.com", "secret123")

	// Update preferences including dataSaverEnabled and language
	prefResp := doAuthed(t, ts.URL, http.MethodPut, "/api/user/preferences", tok, map[string]any{
		"theme":                    "dark",
		"preferredCategories":      []string{"Technology"},
		"preferredSources":         []string{"youtube"},
		"aiPersonalizationEnabled": true,
		"autoplayEnabled":          false,
		"pipEnabled":               true,
		"defaultQuality":           "480p",
		"downloadQuality":          "720p",
		"dataSaverEnabled":         true,
		"language":                 "es",
	})
	if prefResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 saving preferences, got %d", prefResp.StatusCode)
	}
	var savedPrefs models.UserPreferences
	_ = json.NewDecoder(prefResp.Body).Decode(&savedPrefs)
	prefResp.Body.Close()
	if !savedPrefs.DataSaverEnabled || savedPrefs.Language != "en" {
		t.Fatalf("expected dataSaverEnabled=true and normalized language=en, got %+v", savedPrefs)
	}

	// Submit feedback
	fbResp := doAuthed(t, ts.URL, http.MethodPost, "/api/feedback", tok, map[string]any{
		"category":   "feature",
		"message":    "Please add keyboard shortcuts help.",
		"appVersion": "1.0.0",
		"platform":   "web",
	})
	if fbResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 from POST /api/feedback, got %d", fbResp.StatusCode)
	}
	fbResp.Body.Close()
}
