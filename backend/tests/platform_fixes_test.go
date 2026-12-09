package tests

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
