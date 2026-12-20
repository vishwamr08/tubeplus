package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

func doAuthed(t *testing.T, baseURL, method, path, token string, body any) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode request body failed: %v", err)
		}
	}
	req, err := http.NewRequest(method, baseURL+path, &buf)
	if err != nil {
		t.Fatalf("build request failed: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, path, err)
	}
	return resp
}

func TestShortsUnavailableAndNoFakeShortsFeed(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	// When no Shorts are cached and YouTube API key is unconfigured, returns empty list cleanly without fake videos
	resp, err := http.Get(ts.URL + "/api/home?shorts=true")
	if err != nil {
		t.Fatalf("home?shorts=true request failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for home?shorts=true, got %d", resp.StatusCode)
	}
	var out struct {
		Items     []models.Video `json:"items"`
		Available bool           `json:"available"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if len(out.Items) != 0 {
		t.Fatalf("expected 0 shorts when no short-form videos exist, got %d", len(out.Items))
	}

	// When a real <=60s YouTube short-form video is present, returns it cleanly
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_shortDemo1",
		SourceType:         models.SourceYouTube,
		SourceID:           "shortDemo11",
		Title:              "Vertical Short Demo",
		ThumbnailURL:       "https://i.ytimg.com/vi/shortDemo11/hqdefault.jpg",
		DurationSeconds:    35,
		IsShort:            true,
		IsPublic:           true,
		Status:             "ready",
		ChannelID:          "yt_UC_SHORT",
		ChannelName:        "Short Creator",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})
	resp2, err := http.Get(ts.URL + "/api/home?shorts=true")
	if err != nil {
		t.Fatalf("home?shorts=true second request failed: %v", err)
	}
	defer resp2.Body.Close()
	var out2 struct {
		Items     []models.Video `json:"items"`
		Available bool           `json:"available"`
	}
	_ = json.NewDecoder(resp2.Body).Decode(&out2)
	if !out2.Available || len(out2.Items) != 1 || out2.Items[0].ID != "yt_shortDemo1" {
		t.Fatalf("expected 1 real short-form video, got %+v", out2)
	}
}

func TestProfileUpdateChangePasswordResetAndDeleteAccount(t *testing.T) {
	ts, _ := newFullTestServer(t, "")
	tok, _ := registerUser(t, ts.URL, "alice_v3", "alice.v3@example.com", "secret123")

	// Update profile
	updResp := doAuthed(t, ts.URL, http.MethodPut, "/api/user/profile", tok, map[string]string{
		"displayName": "Alice Updated",
		"username":    "alice_v3_new",
		"bio":         "Creator & Open Film fan",
		"avatarUrl":   "https://example.com/alice.png",
	})
	if updResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on UpdateProfile, got %d", updResp.StatusCode)
	}
	var updUser models.UserProfile
	_ = json.NewDecoder(updResp.Body).Decode(&updUser)
	updResp.Body.Close()
	if updUser.DisplayName != "Alice Updated" || updUser.Username != "alice_v3_new" || updUser.Bio != "Creator & Open Film fan" {
		t.Fatalf("unexpected updated user: %+v", updUser)
	}

	// Change password
	cpResp := doAuthed(t, ts.URL, http.MethodPost, "/api/user/change-password", tok, map[string]string{
		"currentPassword": "secret123",
		"newPassword":     "newpass456",
	})
	if cpResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on ChangePassword, got %d", cpResp.StatusCode)
	}
	cpResp.Body.Close()

	// Forgot password + Reset password
	fpReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/auth/forgot-password", strings.NewReader(`{"email":"alice.v3@example.com"}`))
	fpReq.Header.Set("Content-Type", "application/json")
	fpResp, err := http.DefaultClient.Do(fpReq)
	if err != nil || fpResp.StatusCode != http.StatusOK {
		t.Fatalf("forgot password failed: %v", err)
	}
	var fpOut struct {
		OK            bool   `json:"ok"`
		DevResetToken string `json:"devResetToken"`
	}
	_ = json.NewDecoder(fpResp.Body).Decode(&fpOut)
	fpResp.Body.Close()
	if !fpOut.OK || fpOut.DevResetToken == "" {
		t.Fatalf("expected devResetToken in non-prod test server, got %+v", fpOut)
	}

	rpReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/auth/reset-password", strings.NewReader(`{"token":"`+fpOut.DevResetToken+`","newPassword":"resetpass789"}`))
	rpReq.Header.Set("Content-Type", "application/json")
	rpResp, err := http.DefaultClient.Do(rpReq)
	if err != nil || rpResp.StatusCode != http.StatusOK {
		t.Fatalf("reset password failed: %v", err)
	}
	rpResp.Body.Close()

	// Login with reset password
	loginReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/auth/login", strings.NewReader(`{"email":"alice.v3@example.com","password":"resetpass789"}`))
	loginReq.Header.Set("Content-Type", "application/json")
	loginResp, err := http.DefaultClient.Do(loginReq)
	if err != nil || loginResp.StatusCode != http.StatusOK {
		t.Fatalf("login with reset password failed: %v / %v", err, loginResp)
	}
	loginResp.Body.Close()

	// Delete account -> subsequent profile call should return 401/404
	delResp := doAuthed(t, ts.URL, http.MethodDelete, "/api/user/account", tok, nil)
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on DeleteAccount, got %d", delResp.StatusCode)
	}
	delResp.Body.Close()

	afterResp := doAuthed(t, ts.URL, http.MethodGet, "/api/user/profile", tok, nil)
	afterResp.Body.Close()
	if afterResp.StatusCode != http.StatusUnauthorized && afterResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 401/404 after account deletion, got %d", afterResp.StatusCode)
	}
}

func TestYouTubeAccountDetailsRefreshAndNoChannelEdgeCase(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	tok, user := registerUser(t, ts.URL, "yt_owner", "ytowner@example.com", "secret123")

	// Mock Google token refresh + YouTube Data API v3 mine endpoints
	refreshCalled := 0
	mockNoChannel := false
	mockYT := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/token":
			refreshCalled++
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "fresh-yt-token",
				"expires_in":   3600,
				"token_type":   "Bearer",
			})
		case r.URL.Path == "/channels":
			if mockNoChannel {
				_ = json.NewEncoder(w).Encode(map[string]any{"items": []any{}})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "UC_TEST_MINE",
						"snippet": map[string]any{
							"title":       "My Mock Channel",
							"customUrl":   "@mockchannel",
							"description": "Creator test bio",
							"thumbnails":  map[string]any{"high": map[string]string{"url": "https://example.com/ch.png"}},
						},
						"statistics": map[string]any{"subscriberCount": "1200", "videoCount": "1"},
						"contentDetails": map[string]any{
							"relatedPlaylists": map[string]string{"uploads": "UU_TEST_UPLOADS"},
						},
					},
				},
			})
		case r.URL.Path == "/playlistItems":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{"snippet": map[string]any{"resourceId": map[string]string{"videoId": "dQw4w9WgXcQ"}}},
				},
			})
		case r.URL.Path == "/videos":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "dQw4w9WgXcQ",
						"snippet": map[string]any{
							"title":        "Channel Upload 1",
							"description":  "Uploaded demo",
							"channelId":    "UC_TEST_MINE",
							"channelTitle": "My Mock Channel",
							"publishedAt":  "2025-01-01T00:00:00Z",
							"thumbnails":   map[string]any{"high": map[string]string{"url": "https://example.com/v.jpg"}},
						},
						"contentDetails": map[string]string{"duration": "PT3M15S"},
						"statistics":     map[string]string{"viewCount": "500", "likeCount": "25"},
					},
				},
			})
		case r.URL.Path == "/playlists":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id": "PL_TEST_1",
						"snippet": map[string]any{
							"title":       "My Favorites",
							"description": "Playlist desc",
						},
						"contentDetails": map[string]int{"itemCount": 4},
					},
				},
			})
		case r.URL.Path == "/subscriptions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"snippet": map[string]any{
							"title":       "Subscribed Creator",
							"description": "Sub bio",
							"resourceId":  map[string]string{"channelId": "UC_SUB_1"},
							"thumbnails":  map[string]any{"high": map[string]string{"url": "https://example.com/sub.png"}},
						},
					},
				},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer mockYT.Close()

	srv.Google.TokenEndpoint = mockYT.URL + "/token"
	srv.Google.YouTubeAPIBase = mockYT.URL

	// Save an expired YouTube connection with a valid refresh token
	err := srv.Store.SaveYouTubeConnection(context.Background(), models.YouTubeConnection{
		UserID:       user.ID,
		ChannelID:    "UC_TEST_MINE",
		ChannelTitle: "Old Name",
		AccessToken:  "expired-tok",
		RefreshToken: "valid-refresh-tok",
		TokenExpiry:  time.Now().Add(-10 * time.Minute),
	})
	if err != nil {
		t.Fatalf("failed saving seeded youtube connection: %v", err)
	}

	resp := doAuthed(t, ts.URL, http.MethodGet, "/api/youtube/account/details", tok, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on YouTube account details, got %d", resp.StatusCode)
	}
	var details models.YouTubeAccountDetails
	_ = json.NewDecoder(resp.Body).Decode(&details)
	resp.Body.Close()

	if refreshCalled != 1 {
		t.Fatalf("expected automatic token refresh once, got %d", refreshCalled)
	}
	if !details.Connected || details.Channel == nil || details.Channel.ChannelTitle != "My Mock Channel" {
		t.Fatalf("expected refreshed YouTube channel details, got %+v", details)
	}
	if len(details.Videos) != 1 || details.Videos[0].SourceID != "dQw4w9WgXcQ" {
		t.Fatalf("expected 1 uploaded YouTube video, got %+v", details.Videos)
	}
	if len(details.Playlists) != 1 || len(details.Subscriptions) != 1 {
		t.Fatalf("expected 1 playlist & 1 subscription, got %d / %d", len(details.Playlists), len(details.Subscriptions))
	}

	// Simulate account with no YouTube channel created
	mockNoChannel = true
	refResp := doAuthed(t, ts.URL, http.MethodPost, "/api/youtube/refresh", tok, nil)
	var noChDetails models.YouTubeAccountDetails
	_ = json.NewDecoder(refResp.Body).Decode(&noChDetails)
	refResp.Body.Close()
	if len(noChDetails.PermissionNotes) == 0 {
		t.Fatalf("expected explicit permission/channel note when Google account has no channel")
	}
}

func TestEngagementNotificationsSearchHistoryPlaylistsAndCreatorStudio(t *testing.T) {
	ts, srv := newFullTestServer(t, "")
	ownerTok, owner := registerUser(t, ts.URL, "creator_one", "creator@example.com", "secret123")
	viewerTok, _ := registerUser(t, ts.URL, "viewer_one", "viewer@example.com", "secret123")

	// Create an owned video in the store so Creator Dashboard, comment notifications & dislike/like work cleanly
	ownedVid := models.Video{
		ID:                 "tp-owned-v3-1",
		OwnerUserID:        owner.ID,
		ChannelID:          "ch-blender",
		ChannelName:        "Blender Open Movies",
		ChannelHandle:      "@blenderopenmovies",
		Category:           "Education",
		SourceType:         models.SourceOwn,
		Title:              "V3 Owned Demo Video",
		Description:        "Creator managed video",
		DurationSeconds:    120,
		IsPublic:           true,
		Status:             "ready",
		PublishedAt:        time.Now().UTC(),
		MP4URL:             "/api/media/video/tp-owned-v3-1.mp4",
		StreamURL:          "/api/media/video/tp-owned-v3-1.mp4",
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
	}
	if err := srv.Store.UpsertVideo(context.Background(), ownedVid); err != nil {
		t.Fatalf("UpsertVideo failed: %v", err)
	}

	// Mutual Like <-> Dislike toggle
	doAuthed(t, ts.URL, http.MethodPost, "/api/videos/"+ownedVid.ID+"/like", viewerTok, nil).Body.Close()
	disResp := doAuthed(t, ts.URL, http.MethodPost, "/api/videos/"+ownedVid.ID+"/dislike", viewerTok, nil)
	var disOut struct {
		Disliked      bool  `json:"disliked"`
		LikesCount    int64 `json:"likesCount"`
		DislikesCount int64 `json:"dislikesCount"`
	}
	_ = json.NewDecoder(disResp.Body).Decode(&disOut)
	disResp.Body.Close()
	if !disOut.Disliked || disOut.LikesCount != 0 || disOut.DislikesCount != 1 {
		t.Fatalf("expected dislike to clear like cleanly, got %+v", disOut)
	}

	// Add comment + duplicate spam guard + edit + like + report + notification to owner
	cResp := doAuthed(t, ts.URL, http.MethodPost, "/api/videos/"+ownedVid.ID+"/comments", viewerTok, map[string]string{
		"content": "Great architectural walkthrough!",
	})
	if cResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 adding comment, got %d", cResp.StatusCode)
	}
	var rootComment models.Comment
	_ = json.NewDecoder(cResp.Body).Decode(&rootComment)
	cResp.Body.Close()

	dupResp := doAuthed(t, ts.URL, http.MethodPost, "/api/videos/"+ownedVid.ID+"/comments", viewerTok, map[string]string{
		"content": "Great architectural walkthrough!",
	})
	dupResp.Body.Close()
	if dupResp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("expected 429 duplicate spam guard, got %d", dupResp.StatusCode)
	}

	edCResp := doAuthed(t, ts.URL, http.MethodPatch, "/api/comments/"+rootComment.ID, viewerTok, map[string]string{
		"content": "Great architectural walkthrough! (edited)",
	})
	if edCResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 editing comment, got %d", edCResp.StatusCode)
	}
	edCResp.Body.Close()

	clResp := doAuthed(t, ts.URL, http.MethodPost, "/api/comments/"+rootComment.ID+"/like", ownerTok, nil)
	if clResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 toggling comment like, got %d", clResp.StatusCode)
	}
	clResp.Body.Close()

	repResp := doAuthed(t, ts.URL, http.MethodPost, "/api/comments/"+rootComment.ID+"/report", ownerTok, nil)
	if repResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 reporting comment, got %d", repResp.StatusCode)
	}
	repResp.Body.Close()

	// Owner should have received a comment notification
	notifResp := doAuthed(t, ts.URL, http.MethodGet, "/api/notifications", ownerTok, nil)
	var notifOut struct {
		Items       []models.Notification `json:"items"`
		UnreadCount int                   `json:"unreadCount"`
	}
	_ = json.NewDecoder(notifResp.Body).Decode(&notifOut)
	notifResp.Body.Close()
	if notifOut.UnreadCount < 1 || len(notifOut.Items) < 1 {
		t.Fatalf("expected owner to receive comment notification, got %+v", notifOut)
	}

	doAuthed(t, ts.URL, http.MethodPost, "/api/notifications/read-all", ownerTok, nil).Body.Close()

	// Ensure cached YouTube item is present for YouTube-only search history & playlist tests
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_sintel_review",
		SourceType:         models.SourceYouTube,
		SourceID:           "sintelRev11",
		Title:              "Sintel Cinematography Breakdown",
		Description:        "Official YouTube review",
		Category:           "Film",
		ChannelID:          "UC_cinema_lab",
		ChannelName:        "Cinema Lab",
		IsPublic:           true,
		Status:             "ready",
		PublishedAt:        time.Now().UTC(),
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})

	// Search history + suggestions + clear
	doAuthed(t, ts.URL, http.MethodGet, "/api/search?q=Sintel", viewerTok, nil).Body.Close()
	sugResp := doAuthed(t, ts.URL, http.MethodGet, "/api/search/suggestions?q=Sin", viewerTok, nil)
	var sugOut struct {
		Items []string `json:"items"`
	}
	_ = json.NewDecoder(sugResp.Body).Decode(&sugOut)
	sugResp.Body.Close()
	if len(sugOut.Items) == 0 {
		t.Fatalf("expected search suggestions for 'Sin'")
	}
	doAuthed(t, ts.URL, http.MethodDelete, "/api/search/history", viewerTok, nil).Body.Close()

	// Playlist create -> add -> rename -> reorder -> delete
	plCreate := doAuthed(t, ts.URL, http.MethodPost, "/api/user/playlists", viewerTok, map[string]any{
		"title":       "Study Queue",
		"description": "Original",
		"isPublic":    true,
	})
	var createdPL models.Playlist
	_ = json.NewDecoder(plCreate.Body).Decode(&createdPL)
	plCreate.Body.Close()

	doAuthed(t, ts.URL, http.MethodPost, "/api/user/playlists/"+createdPL.ID+"/items", viewerTok, map[string]string{"videoId": ownedVid.ID}).Body.Close()
	doAuthed(t, ts.URL, http.MethodPost, "/api/user/playlists/"+createdPL.ID+"/items", viewerTok, map[string]string{"videoId": "yt_sintel_review"}).Body.Close()

	plUpd := doAuthed(t, ts.URL, http.MethodPatch, "/api/playlists/"+createdPL.ID, viewerTok, map[string]any{
		"title":       "Renamed Queue",
		"description": "Updated",
		"isPublic":    false,
	})
	if plUpd.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 updating playlist, got %d", plUpd.StatusCode)
	}
	plUpd.Body.Close()

	reord := doAuthed(t, ts.URL, http.MethodPut, "/api/playlists/"+createdPL.ID+"/reorder", viewerTok, map[string]any{
		"videoIds": []string{"yt_sintel_review", ownedVid.ID},
	})
	if reord.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 reordering playlist, got %d", reord.StatusCode)
	}
	reord.Body.Close()

	plDel := doAuthed(t, ts.URL, http.MethodDelete, "/api/playlists/"+createdPL.ID, viewerTok, nil)
	if plDel.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting playlist, got %d", plDel.StatusCode)
	}
	plDel.Body.Close()

	// Creator Studio dashboard + edit + delete owned video
	dashResp := doAuthed(t, ts.URL, http.MethodGet, "/api/creator/dashboard", ownerTok, nil)
	var dash models.CreatorDashboard
	_ = json.NewDecoder(dashResp.Body).Decode(&dash)
	dashResp.Body.Close()
	if dash.TotalVideos != 1 || len(dash.Videos) != 1 {
		t.Fatalf("expected 1 owned video in Creator Dashboard, got %+v", dash)
	}

	editVid := doAuthed(t, ts.URL, http.MethodPatch, "/api/creator/videos/"+ownedVid.ID, ownerTok, map[string]any{
		"title":       "V3 Renamed Owned Video",
		"description": "Updated description",
		"category":    "Science",
		"tags":        []string{"demo", "tubeplus"},
		"isPublic":    false,
		"status":      "ready",
	})
	if editVid.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 updating owned video, got %d", editVid.StatusCode)
	}
	editVid.Body.Close()

	delVid := doAuthed(t, ts.URL, http.MethodDelete, "/api/creator/videos/"+ownedVid.ID, ownerTok, nil)
	if delVid.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 deleting owned video, got %d", delVid.StatusCode)
	}
	delVid.Body.Close()
}
