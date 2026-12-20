package tests

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	gorillaws "github.com/gorilla/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/handlers"
	"github.com/vishwamr08/tubeplus/backend/internal/media"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func newTestServer(t *testing.T) (*httptest.Server, *handlers.Server) {
	t.Helper()
	tmpDir := t.TempDir()
	cfg := &config.Config{
		Port:               "0",
		Env:                "development",
		FrontendOrigins:    []string{"*"},
		JWTSecret:          "test-jwt-secret-key-at-least-32-chars",
		MediaSigningSecret: "test-media-secret-key-at-least-32-chars",
		JWTTTL:             24 * time.Hour,
		MediaStorageDir:    tmpDir,
		MaxUploadBytes:     10 * 1024 * 1024,
		FFmpegPath:         "ffmpeg",
		FFprobePath:        "ffprobe",
		SignedURLTTL:       time.Hour,
		CacheTTL:           time.Minute,
		RateLimitRPS:       100,
		RateLimitBurst:     200,
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	store := state.NewEphemeralStore()
	c := cache.New(cfg.CacheTTL)
	yt := youtube.NewClient("", c)
	streamSvc := streaming.NewService(cfg)
	pipe := media.NewPipeline(cfg, store, logger)
	ai := recommendations.NewService("", "", c)
	searchSvc := search.NewService(store, yt, nil, ai, streamSvc)
	ytSearchSvc := search.NewYouTubeSearchService(store, yt, ai)
	hub := websocket.NewHub(store, logger, cfg.FrontendOrigins)

	srv := &handlers.Server{
		Cfg:              cfg,
		Store:            store,
		Logger:           logger,
		YT:               yt,
		Media:            pipe,
		Streaming:        streamSvc,
		AI:               ai,
		SearchSvc:        searchSvc,
		YouTubeSearchSvc: ytSearchSvc,
		Hub:              hub,
	}
	ts := httptest.NewServer(srv.Router())
	t.Cleanup(ts.Close)
	return ts, srv
}

func registerUser(t *testing.T, baseURL, username, email, password string) (string, models.UserProfile) {
	t.Helper()
	body, _ := json.Marshal(map[string]string{
		"username": username,
		"email":    email,
		"password": password,
	})
	resp, err := http.Post(baseURL+"/api/auth/register", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("register request failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("expected 201, got %d: %s", resp.StatusCode, string(b))
	}
	var out struct {
		Token string             `json:"token"`
		User  models.UserProfile `json:"user"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return out.Token, out.User
}

func authedReq(method, url, token string, body any) *http.Request {
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, url, r)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	return req
}

func TestHealthAndYouTubeOnlyHome(t *testing.T) {
	ts, srv := newTestServer(t)

	now := time.Now().UTC()
	// Insert PeerTube, Creator Own, and YouTube videos and verify /api/home is strictly YouTube-only
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:          "pt_external_newest",
		SourceType:  models.SourcePeerTube,
		SourceID:    "https://framatube.org|uuid-1",
		Title:       "External PeerTube Demo",
		ChannelID:   "ptch_demo",
		ChannelName: "PeerTube Channel",
		PublishedAt: now,
		IsPublic:    true,
		Status:      "ready",
	})
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:          "own_creator_upload_1",
		SourceType:  models.SourceOwn,
		SourceID:    "own_creator_upload_1",
		Title:       "Creator Studio Upload",
		ChannelID:   "own_creator_ch",
		ChannelName: "TubePlus Creator",
		PublishedAt: now,
		IsPublic:    true,
		Status:      "ready",
	})
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_dQw4w9WgXcQ",
		SourceType:         models.SourceYouTube,
		SourceID:           "dQw4w9WgXcQ",
		Title:              "YouTube Discovery Sample",
		ThumbnailURL:       "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
		ChannelID:          "UC_yt_demo",
		ChannelName:        "YouTube Demo Channel",
		Category:           "Technology",
		PublishedAt:        now.Add(-time.Minute),
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})

	for _, path := range []string{"/api/health", "/api/v1/health"} {
		resp, err := http.Get(ts.URL + path)
		if err != nil || resp.StatusCode != http.StatusOK {
			t.Fatalf("health check %s failed: %v", path, err)
		}
		resp.Body.Close()
	}

	resp, err := http.Get(ts.URL + "/api/home")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("home failed: %v", err)
	}
	defer resp.Body.Close()
	var home models.PaginatedVideos
	_ = json.NewDecoder(resp.Body).Decode(&home)
	if len(home.Items) != 1 || home.Items[0].SourceType != models.SourceYouTube || home.Items[0].ID != "yt_dQw4w9WgXcQ" {
		t.Fatalf("expected strictly YouTube videos on /api/home, got %+v", home.Items)
	}

	catResp, err := http.Get(ts.URL + "/api/categories")
	if err != nil || catResp.StatusCode != http.StatusOK {
		t.Fatalf("categories failed: %v", err)
	}
	catResp.Body.Close()
}

func TestAuthFlowAndProtectedEndpoints(t *testing.T) {
	ts, _ := newTestServer(t)

	resp, err := http.Get(ts.URL + "/api/user/profile")
	if err != nil {
		t.Fatalf("profile request failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated profile, got %d", resp.StatusCode)
	}

	token, user := registerUser(t, ts.URL, "alice", "alice@example.com", "secret123")
	if token == "" || user.Username != "alice" {
		t.Fatal("invalid registration response")
	}

	dupBody, _ := json.Marshal(map[string]string{
		"username": "alice2",
		"email":    "alice@example.com",
		"password": "secret123",
	})
	dupResp, err := http.Post(ts.URL+"/api/auth/register", "application/json", bytes.NewReader(dupBody))
	if err != nil {
		t.Fatalf("dup register failed: %v", err)
	}
	dupResp.Body.Close()
	if dupResp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 conflict, got %d", dupResp.StatusCode)
	}

	loginBody, _ := json.Marshal(map[string]string{
		"email":    "alice@example.com",
		"password": "secret123",
	})
	loginResp, err := http.Post(ts.URL+"/api/auth/login", "application/json", bytes.NewReader(loginBody))
	if err != nil {
		t.Fatalf("login failed: %v", err)
	}
	loginResp.Body.Close()
	if loginResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login, got %d", loginResp.StatusCode)
	}

	profResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/user/profile", token, nil))
	if err != nil {
		t.Fatalf("authed profile failed: %v", err)
	}
	profResp.Body.Close()
	if profResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 profile, got %d", profResp.StatusCode)
	}
}

func TestSearchPlaylistsHistoryLikesAndRecommendations(t *testing.T) {
	ts, srv := newTestServer(t)
	token, _ := registerUser(t, ts.URL, "bob", "bob@example.com", "secret123")

	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_go_backend_demo",
		SourceType:         models.SourceYouTube,
		SourceID:           "goBackend01",
		Title:              "Go Backend Tutorial",
		Description:        "Learn Go REST APIs cleanly",
		ThumbnailURL:       "https://i.ytimg.com/vi/goBackend01/hqdefault.jpg",
		ChannelID:          "UC_go_tutorials",
		ChannelName:        "TubePlus Tutorials",
		Category:           "Programming",
		PublishedAt:        time.Now().UTC(),
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})

	badSearch, err := http.Get(ts.URL + "/api/search")
	if err != nil {
		t.Fatalf("bad search req failed: %v", err)
	}
	badSearch.Body.Close()
	if badSearch.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 on empty search, got %d", badSearch.StatusCode)
	}

	sResp, err := http.Get(ts.URL + "/api/search?q=find+me+Go+Backend+Tutorial&ai=true")
	if err != nil {
		t.Fatalf("search request failed: %v", err)
	}
	defer sResp.Body.Close()
	var sRes models.SearchResult
	_ = json.NewDecoder(sResp.Body).Decode(&sRes)
	if len(sRes.Items) == 0 || sRes.Items[0].SourceType != models.SourceYouTube {
		t.Fatalf("expected YouTube search results for Go Backend Tutorial, got %+v", sRes.Items)
	}

	videoID := sRes.Items[0].ID

	hPost, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/user/history", token, map[string]any{
		"videoId":         videoID,
		"positionSeconds": 120,
	}))
	if err != nil {
		t.Fatalf("history post failed: %v", err)
	}
	hPost.Body.Close()
	if hPost.StatusCode != http.StatusOK {
		t.Fatalf("history post failed: %d", hPost.StatusCode)
	}

	hGet, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/user/history", token, nil))
	if err != nil {
		t.Fatalf("history get failed: %v", err)
	}
	var hList struct{ Items []models.Video }
	_ = json.NewDecoder(hGet.Body).Decode(&hList)
	hGet.Body.Close()
	if len(hList.Items) != 1 || hList.Items[0].WatchProgressSeconds != 120 {
		t.Fatalf("expected watch history with resume position 120, got %+v", hList.Items)
	}

	plResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/user/playlists", token, map[string]any{
		"title":    "Open Movies",
		"isPublic": false,
	}))
	if err != nil {
		t.Fatalf("create playlist failed: %v", err)
	}
	var pl models.Playlist
	_ = json.NewDecoder(plResp.Body).Decode(&pl)
	plResp.Body.Close()

	addResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/user/playlists/"+pl.ID+"/items", token, map[string]string{
		"videoId": videoID,
	}))
	if err != nil {
		t.Fatalf("add playlist item failed: %v", err)
	}
	addResp.Body.Close()
	if addResp.StatusCode != http.StatusOK {
		t.Fatalf("add to playlist failed: %d", addResp.StatusCode)
	}

	getPl, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/playlists/"+pl.ID, token, nil))
	if err != nil {
		t.Fatalf("get playlist failed: %v", err)
	}
	var loadedPl models.Playlist
	_ = json.NewDecoder(getPl.Body).Decode(&loadedPl)
	getPl.Body.Close()
	if len(loadedPl.Items) != 1 {
		t.Fatalf("expected 1 item in playlist, got %d", len(loadedPl.Items))
	}

	recResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/recommendations", token, nil))
	if err != nil {
		t.Fatalf("recommendations failed: %v", err)
	}
	var rec models.RecommendationsResult
	_ = json.NewDecoder(recResp.Body).Decode(&rec)
	recResp.Body.Close()
	if len(rec.Items) == 0 {
		t.Fatal("expected recommendations")
	}

	// Summarization must reject YouTube videos cleanly (403) and summarize authorized Creator Studio uploads (200)
	ytSumResp, err := http.Post(ts.URL+"/api/videos/"+videoID+"/summarize", "application/json", nil)
	if err != nil {
		t.Fatalf("yt summarize req failed: %v", err)
	}
	ytSumResp.Body.Close()
	if ytSumResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 summarizing YouTube video without scraping, got %d", ytSumResp.StatusCode)
	}

	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:          "own_summarize_demo",
		SourceType:  models.SourceOwn,
		SourceID:    "own_summarize_demo",
		Title:       "Creator Studio Architecture Notes",
		Description: "Detailed walkthrough of Go backend architecture and HLS packaging.",
		IsPublic:    true,
		Status:      "ready",
	})
	sumResp, err := http.Post(ts.URL+"/api/videos/own_summarize_demo/summarize", "application/json", nil)
	if err != nil {
		t.Fatalf("summarize failed: %v", err)
	}
	var sum models.VideoSummaryResult
	_ = json.NewDecoder(sumResp.Body).Decode(&sum)
	sumResp.Body.Close()
	if sumResp.StatusCode != http.StatusOK || !sum.Authorized || sum.Summary == "" {
		t.Fatalf("expected authorized summary, got status=%d %+v", sumResp.StatusCode, sum)
	}
}

func TestMediaUploadSecurityPrivateAndHLS(t *testing.T) {
	ts, srv := newTestServer(t)
	ownerTok, _ := registerUser(t, ts.URL, "creator", "creator@example.com", "secret123")
	otherTok, _ := registerUser(t, ts.URL, "other", "other@example.com", "secret123")

	// Reject fake .mp4 without ISO BMFF ftyp magic bytes
	var fakeBuf bytes.Buffer
	mw := multipart.NewWriter(&fakeBuf)
	fw, _ := mw.CreateFormFile("video", "spoof.mp4")
	_, _ = fw.Write([]byte("#!/bin/sh\necho malicious-payload"))
	_ = mw.Close()
	badReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/media/upload", &fakeBuf)
	badReq.Header.Set("Authorization", "Bearer "+ownerTok)
	badReq.Header.Set("Content-Type", mw.FormDataContentType())
	badResp, err := http.DefaultClient.Do(badReq)
	if err != nil {
		t.Fatalf("fake upload req failed: %v", err)
	}
	badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for spoofed .mp4 magic bytes, got %d", badResp.StatusCode)
	}

	// Upload private valid MP4
	var okBuf bytes.Buffer
	okW := multipart.NewWriter(&okBuf)
	_ = okW.WriteField("title", "Private Stream Demo")
	_ = okW.WriteField("category", "Programming")
	_ = okW.WriteField("isPublic", "false")
	vfw, _ := okW.CreateFormFile("video", "demo.mp4")
	mp4Bytes := append([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '2'}, make([]byte, 512)...)
	_, _ = vfw.Write(mp4Bytes)
	_ = okW.Close()

	okReq, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/media/upload", &okBuf)
	okReq.Header.Set("Authorization", "Bearer "+ownerTok)
	okReq.Header.Set("Content-Type", okW.FormDataContentType())
	okResp, err := http.DefaultClient.Do(okReq)
	if err != nil || okResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 upload, got %v / %d", err, okResp.StatusCode)
	}
	var uploaded models.Video
	_ = json.NewDecoder(okResp.Body).Decode(&uploaded)
	okResp.Body.Close()

	// Other user cannot access owner's private video metadata
	otherGet, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/videos/"+uploaded.ID, otherTok, nil))
	otherGet.Body.Close()
	if otherGet.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for private video access by non-owner, got %d", otherGet.StatusCode)
	}

	// Tampered signature must fail with 403
	tampered := strings.Replace(uploaded.StreamURL, "sig=", "sig=deadbeef", 1)
	tamperResp, _ := http.Get(ts.URL + tampered)
	tamperResp.Body.Close()
	if tamperResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for tampered media signature, got %d", tamperResp.StatusCode)
	}

	// Owner with valid signed URL can stream byte-range
	rangeReq := authedReq(http.MethodGet, ts.URL+uploaded.StreamURL, ownerTok, nil)
	rangeReq.Header.Set("Range", "bytes=0-15")
	streamResp, err := http.DefaultClient.Do(rangeReq)
	if err != nil {
		t.Fatalf("stream failed: %v", err)
	}
	streamResp.Body.Close()
	if streamResp.StatusCode != http.StatusPartialContent && streamResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 206 or 200 streaming response, got %d", streamResp.StatusCode)
	}

	// Verify HLS playlist + segment signing & enforcement
	hlsDir := filepath.Join(srv.Cfg.MediaStorageDir, "hls", uploaded.ID)
	_ = os.MkdirAll(hlsDir, 0o755)
	_ = os.WriteFile(filepath.Join(hlsDir, "master.m3u8"), []byte("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv0.m3u8\n"), 0o644)
	_ = os.WriteFile(filepath.Join(hlsDir, "v0.m3u8"), []byte("#EXTM3U\n#EXTINF:6.0,\nv0_seg_000.ts\n"), 0o644)
	_ = os.WriteFile(filepath.Join(hlsDir, "v0_seg_000.ts"), []byte("ts-bytes"), 0o644)

	// Refresh signed URLs from owner GET
	ownerGet, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/videos/"+uploaded.ID, ownerTok, nil))
	var refreshed models.Video
	_ = json.NewDecoder(ownerGet.Body).Decode(&refreshed)
	ownerGet.Body.Close()
	if !strings.Contains(refreshed.HLSURL, "master.m3u8") {
		t.Fatalf("expected signed master.m3u8 HLS URL, got %q", refreshed.HLSURL)
	}

	// Unsigned .ts segment must fail with 403
	unsignedSeg, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/media/"+uploaded.ID+"/hls/v0_seg_000.ts", ownerTok, nil))
	unsignedSeg.Body.Close()
	if unsignedSeg.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for unsigned HLS segment, got %d", unsignedSeg.StatusCode)
	}

	// Master playlist response rewrites variant playlist URI with exp & sig
	m3u8Resp, _ := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+refreshed.HLSURL, ownerTok, nil))
	m3u8Bytes, _ := io.ReadAll(m3u8Resp.Body)
	m3u8Resp.Body.Close()
	if !strings.Contains(string(m3u8Bytes), "v0.m3u8?exp=") {
		t.Fatalf("expected signed variant URI in master playlist, got:\n%s", string(m3u8Bytes))
	}

	// Verify multi-resolution selection never upscales
	if r := media.SelectRenditions(480); len(r) != 2 {
		t.Fatalf("expected 360p+480p for 480p source (no upscaling), got %d renditions", len(r))
	}
	if r := media.SelectRenditions(240); len(r) != 1 {
		t.Fatalf("expected 1 native rendition for 240p source, got %d", len(r))
	}
}

func TestWatchTogetherWebSocketSync(t *testing.T) {
	ts, _ := newTestServer(t)
	hostTok, _ := registerUser(t, ts.URL, "hostuser", "host@example.com", "secret123")
	guestTok, _ := registerUser(t, ts.URL, "guestuser", "guest@example.com", "secret123")

	roomResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/watch-together/rooms", hostTok, map[string]any{
		"videoId":    "own_big_buck_bunny",
		"sourceType": "own",
		"sourceId":   "big_buck_bunny",
		"videoTitle": "Big Buck Bunny",
	}))
	if err != nil {
		t.Fatalf("create room failed: %v", err)
	}
	var roomOut struct {
		RoomCode string `json:"roomCode"`
	}
	_ = json.NewDecoder(roomResp.Body).Decode(&roomOut)
	roomResp.Body.Close()
	if len(roomOut.RoomCode) != 6 {
		t.Fatalf("expected 6-character room code, got %q", roomOut.RoomCode)
	}

	wsBase := "ws" + strings.TrimPrefix(ts.URL, "http")
	hostConn, _, err := gorillaws.DefaultDialer.Dial(wsBase+"/api/ws/watch-together?room="+roomOut.RoomCode+"&token="+hostTok, nil)
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer hostConn.Close()

	guestConn, _, err := gorillaws.DefaultDialer.Dial(wsBase+"/api/ws/watch-together?room="+roomOut.RoomCode+"&token="+guestTok, nil)
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer guestConn.Close()

	// Non-host control attempt must be rejected
	_ = guestConn.WriteJSON(map[string]any{"type": "control", "action": "play", "positionMs": 999})
	gotErr := false
	for i := 0; i < 6; i++ {
		var msg map[string]any
		if err := guestConn.ReadJSON(&msg); err != nil {
			t.Fatalf("guest read failed: %v", err)
		}
		if msg["type"] == "error" {
			gotErr = true
			break
		}
	}
	if !gotErr {
		t.Fatal("expected host-only error when guest attempts playback control")
	}

	// Test NTP-style ping/pong
	_ = guestConn.WriteJSON(map[string]any{"type": "ping", "clientMs": 1700000000000})
	gotPong := false
	for i := 0; i < 5; i++ {
		var msg map[string]any
		if err := guestConn.ReadJSON(&msg); err != nil {
			t.Fatalf("guest read failed: %v", err)
		}
		if msg["type"] == "pong" {
			gotPong = true
			break
		}
	}
	if !gotPong {
		t.Fatal("did not receive pong from Watch Together server")
	}

	// Host triggers play at 42000ms
	_ = hostConn.WriteJSON(map[string]any{
		"type":       "control",
		"action":     "play",
		"positionMs": 42000,
	})

	gotSync := false
	for i := 0; i < 6; i++ {
		var msg struct {
			Type  string                `json:"type"`
			State models.WatchSyncState `json:"state"`
		}
		if err := guestConn.ReadJSON(&msg); err != nil {
			t.Fatalf("guest sync read failed: %v", err)
		}
		if msg.Type == "state" && msg.State.IsPlaying && msg.State.PositionMs == 42000 && len(msg.State.Participants) == 2 {
			gotSync = true
			break
		}
	}
	if !gotSync {
		t.Fatal("guest did not receive host play synchronization state with 2 participants")
	}
}

func TestExpiredTokensSignedURLExpirationAndProdConfigGuard(t *testing.T) {
	ts, srv := newTestServer(t)

	// 1. Expired JWT token must be rejected with 401
	expiredJWT, err := auth.GenerateJWT(srv.Cfg.JWTSecret, "u1", "expired", "exp@example.com", "user", -1*time.Minute)
	if err != nil {
		t.Fatalf("failed generating expired jwt: %v", err)
	}
	req := authedReq(http.MethodGet, ts.URL+"/api/user/profile", expiredJWT, nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for expired JWT, got %d", resp.StatusCode)
	}

	// 2. Expired signed media URL must be rejected with 403
	expiredExp := time.Now().Add(-5 * time.Minute).Unix()
	expiredSig := auth.SignMediaURL(srv.Cfg.MediaSigningSecret, "own_big_buck_bunny", expiredExp)
	expMediaResp, err := http.Get(ts.URL + "/api/media/own_big_buck_bunny/stream?exp=" +
		strconv.FormatInt(expiredExp, 10) + "&sig=" + expiredSig)
	if err != nil {
		t.Fatalf("expired media request failed: %v", err)
	}
	expMediaResp.Body.Close()
	if expMediaResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for expired media signature, got %d", expMediaResp.StatusCode)
	}
	if auth.VerifyMediaSignature(srv.Cfg.MediaSigningSecret, "own_big_buck_bunny", "1000000", expiredSig) {
		t.Fatal("expected VerifyMediaSignature to reject expired timestamp")
	}

	// 3. Database-free production config must succeed without DATABASE_URL or Supabase vars
	t.Setenv("ENV", "production")
	t.Setenv("DATABASE_URL", "")
	t.Setenv("SUPABASE_URL", "")
	t.Setenv("JWT_SECRET", "strong-production-jwt-secret-at-least-32-chars")
	t.Setenv("MEDIA_SIGNING_SECRET", "strong-production-media-secret-at-least-32-chars")
	prodCfg, err := config.Load()
	if err != nil {
		t.Fatalf("expected database-free config.Load() to succeed in production: %v", err)
	}
	if prodCfg.Env != "production" {
		t.Fatalf("expected production env, got %s", prodCfg.Env)
	}
	hResp, err := http.Get(ts.URL + "/api/health")
	if err != nil || hResp.StatusCode != http.StatusOK {
		t.Fatalf("health check failed: %v", err)
	}
	var hBody map[string]any
	_ = json.NewDecoder(hResp.Body).Decode(&hBody)
	hResp.Body.Close()
	if (hBody["database"] != "none" && hBody["database"] != "ephemeral") || hBody["mode"] != "stateless" {
		t.Fatalf("expected stateless health payload, got %+v", hBody)
	}
}

func TestLikesSubscriptionsWatchLaterCommentsAndChannelPlaylists(t *testing.T) {
	ts, srv := newTestServer(t)
	tok, user := registerUser(t, ts.URL, "carol", "carol@example.com", "secret123")

	videoID := "own_demo_engage"
	channelID := "own_engage_channel"
	_ = srv.Store.UpsertChannel(context.Background(), models.Channel{
		ID:         channelID,
		SourceType: models.SourceOwn,
		SourceID:   channelID,
		Name:       "TubePlus Creator Showcase",
		Handle:     "@tubeplusshowcase",
	})
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 videoID,
		SourceType:         models.SourceOwn,
		SourceID:           videoID,
		Title:              "Creator Engagement Demo",
		ChannelID:          channelID,
		ChannelName:        "TubePlus Creator Showcase",
		PublishedAt:        time.Now().UTC(),
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
	})
	_ = srv.Store.UpsertVideo(context.Background(), models.Video{
		ID:                 "yt_comment_guard_1",
		SourceType:         models.SourceYouTube,
		SourceID:           "ytGuard1111",
		Title:              "YouTube External Demo",
		ChannelID:          "UC_yt_guard",
		ChannelName:        "YouTube Guard",
		PublishedAt:        time.Now().UTC(),
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	})

	// Like toggle
	likeResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/videos/"+videoID+"/like", tok, nil))
	if err != nil || likeResp.StatusCode != http.StatusOK {
		t.Fatalf("like toggle failed: %v / %d", err, likeResp.StatusCode)
	}
	likeResp.Body.Close()

	likedListResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/user/liked", tok, nil))
	if err != nil {
		t.Fatalf("get liked failed: %v", err)
	}
	var likedList struct{ Items []models.Video }
	_ = json.NewDecoder(likedListResp.Body).Decode(&likedList)
	likedListResp.Body.Close()
	if len(likedList.Items) != 1 || likedList.Items[0].ID != videoID {
		t.Fatalf("expected %s in liked videos, got %+v", videoID, likedList.Items)
	}

	// Watch later toggle
	wlResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/user/watch-later", tok, map[string]string{"videoId": videoID}))
	if err != nil || wlResp.StatusCode != http.StatusOK {
		t.Fatalf("watch later toggle failed: %v", err)
	}
	wlResp.Body.Close()

	wlListResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/user/watch-later", tok, nil))
	if err != nil {
		t.Fatalf("get watch later failed: %v", err)
	}
	var wlList struct{ Items []models.Video }
	_ = json.NewDecoder(wlListResp.Body).Decode(&wlList)
	wlListResp.Body.Close()
	if len(wlList.Items) != 1 {
		t.Fatalf("expected 1 watch later item, got %d", len(wlList.Items))
	}

	// Subscribe toggle
	subResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/channels/"+channelID+"/subscribe", tok, map[string]string{"name": "TubePlus Creator Showcase", "sourceType": "own"}))
	if err != nil || subResp.StatusCode != http.StatusOK {
		t.Fatalf("subscribe toggle failed: %v", err)
	}
	subResp.Body.Close()

	subsResp, err := http.DefaultClient.Do(authedReq(http.MethodGet, ts.URL+"/api/user/subscriptions", tok, nil))
	if err != nil {
		t.Fatalf("get subscriptions failed: %v", err)
	}
	var subs struct {
		Channels []models.Channel `json:"channels"`
		Videos   []models.Video   `json:"videos"`
	}
	_ = json.NewDecoder(subsResp.Body).Decode(&subs)
	subsResp.Body.Close()
	if len(subs.Channels) != 1 || len(subs.Videos) == 0 {
		t.Fatalf("expected 1 subscribed channel with videos, got %+v", subs)
	}

	// External YouTube videos reject TubePlus comment proxying (403); Creator Studio videos support full comments
	ytCResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/videos/yt_comment_guard_1/comments", tok, map[string]string{"content": "Blocked YT proxy comment"}))
	if err != nil || ytCResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 rejecting TubePlus comment on external YouTube video, got %v / %d", err, ytCResp.StatusCode)
	}
	ytCResp.Body.Close()

	// Comment creation & retrieval on Creator Studio video
	cResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/videos/"+videoID+"/comments", tok, map[string]string{"content": "Great creator upload!"}))
	if err != nil || cResp.StatusCode != http.StatusCreated {
		t.Fatalf("add comment failed: %v / %d", err, cResp.StatusCode)
	}
	cResp.Body.Close()

	cListResp, err := http.Get(ts.URL + "/api/videos/" + videoID + "/comments")
	if err != nil {
		t.Fatalf("get comments failed: %v", err)
	}
	var comments struct{ Items []models.Comment }
	_ = json.NewDecoder(cListResp.Body).Decode(&comments)
	cListResp.Body.Close()
	if len(comments.Items) != 1 || comments.Items[0].Content != "Great creator upload!" {
		t.Fatalf("expected comment back, got %+v", comments.Items)
	}

	// Channel playlists populated for channel owner
	_ = srv.Store.UpsertChannel(context.Background(), models.Channel{
		ID:          "own_user_" + user.ID,
		OwnerUserID: user.ID,
		SourceType:  models.SourceOwn,
		SourceID:    "own_user_" + user.ID,
		Name:        user.DisplayName,
	})
	plResp, err := http.DefaultClient.Do(authedReq(http.MethodPost, ts.URL+"/api/user/playlists", tok, map[string]any{"title": "Carol Public Picks", "isPublic": true}))
	if err != nil || plResp.StatusCode != http.StatusCreated {
		t.Fatalf("create public playlist failed: %v", err)
	}
	plResp.Body.Close()

	chResp, err := http.Get(ts.URL + "/api/channels/own_user_" + user.ID)
	if err != nil || chResp.StatusCode != http.StatusOK {
		t.Fatalf("get channel failed: %v", err)
	}
	var chDetail models.Channel
	_ = json.NewDecoder(chResp.Body).Decode(&chDetail)
	chResp.Body.Close()
	if len(chDetail.Playlists) != 1 || chDetail.Playlists[0].Title != "Carol Public Picks" {
		t.Fatalf("expected 1 public playlist on channel page, got %+v", chDetail.Playlists)
	}
}

func TestFFmpegRealHLSPipelineWhenInstalled(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed on this host; runs in Linux CI")
	}
	ts, _ := newTestServer(t)
	tok, _ := registerUser(t, ts.URL, "hlsuser", "hls@example.com", "secret123")

	// Generate a 2-second 480p test MP4 with FFmpeg
	tmpMP4 := filepath.Join(t.TempDir(), "sample_480p.mp4")
	genCmd := exec.Command("ffmpeg", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=854x480:rate=24", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", tmpMP4)
	if out, err := genCmd.CombinedOutput(); err != nil {
		t.Fatalf("failed generating sample mp4: %v\n%s", err, string(out))
	}

	mp4Bytes, err := os.ReadFile(tmpMP4)
	if err != nil {
		t.Fatalf("failed reading sample mp4: %v", err)
	}

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("title", "FFmpeg CI Pipeline Test")
	_ = mw.WriteField("category", "Technology")
	fw, _ := mw.CreateFormFile("video", "sample_480p.mp4")
	_, _ = fw.Write(mp4Bytes)
	_ = mw.Close()

	req, _ := http.NewRequest(http.MethodPost, ts.URL+"/api/media/upload", &buf)
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	upResp, err := http.DefaultClient.Do(req)
	if err != nil || upResp.StatusCode != http.StatusCreated {
		t.Fatalf("upload failed: %v / %d", err, upResp.StatusCode)
	}
	var uploaded models.Video
	_ = json.NewDecoder(upResp.Body).Decode(&uploaded)
	upResp.Body.Close()

	// Poll GET /api/videos/:id until async FFmpeg HLS transcoding finishes
	var readyVideo models.Video
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		gResp, err := http.Get(ts.URL + "/api/videos/" + uploaded.ID)
		if err == nil {
			_ = json.NewDecoder(gResp.Body).Decode(&readyVideo)
			gResp.Body.Close()
			if readyVideo.HLSURL != "" {
				break
			}
		}
		time.Sleep(500 * time.Millisecond)
	}
	if readyVideo.HLSURL == "" {
		t.Fatal("timed out waiting for FFmpeg HLS master.m3u8 generation")
	}
	if readyVideo.DurationSeconds < 1 {
		t.Fatalf("expected ffprobe duration >= 1s, got %d", readyVideo.DurationSeconds)
	}

	// Fetch master.m3u8 -> variant playlist -> first .ts segment -> JPEG thumbnail
	mResp, err := http.Get(ts.URL + readyVideo.HLSURL)
	if err != nil || mResp.StatusCode != http.StatusOK {
		t.Fatalf("master.m3u8 fetch failed: %v / %d", err, mResp.StatusCode)
	}
	mBody, _ := io.ReadAll(mResp.Body)
	mResp.Body.Close()
	if !strings.Contains(string(mBody), "v0.m3u8?exp=") {
		t.Fatalf("expected signed v0.m3u8 in master playlist, got:\n%s", string(mBody))
	}

	var variantLine string
	for _, line := range strings.Split(string(mBody), "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "v0.m3u8") {
			variantLine = strings.TrimSpace(line)
			break
		}
	}
	vResp, err := http.Get(ts.URL + "/api/media/" + readyVideo.ID + "/hls/" + variantLine)
	if err != nil || vResp.StatusCode != http.StatusOK {
		t.Fatalf("variant playlist fetch failed: %v / %d", err, vResp.StatusCode)
	}
	vBody, _ := io.ReadAll(vResp.Body)
	vResp.Body.Close()

	var segLine string
	for _, line := range strings.Split(string(vBody), "\n") {
		if strings.Contains(line, ".ts?exp=") {
			segLine = strings.TrimSpace(line)
			break
		}
	}
	if segLine == "" {
		t.Fatalf("expected signed .ts segment in variant playlist, got:\n%s", string(vBody))
	}
	segResp, err := http.Get(ts.URL + "/api/media/" + readyVideo.ID + "/hls/" + segLine)
	if err != nil || segResp.StatusCode != http.StatusOK {
		t.Fatalf("signed .ts segment fetch failed: %v / %d", err, segResp.StatusCode)
	}
	segResp.Body.Close()

	thumbResp, err := http.Get(ts.URL + readyVideo.ThumbnailURL)
	if err != nil || thumbResp.StatusCode != http.StatusOK {
		t.Fatalf("thumbnail fetch failed: %v / %d", err, thumbResp.StatusCode)
	}
	ct := thumbResp.Header.Get("Content-Type")
	thumbResp.Body.Close()
	if !strings.Contains(ct, "image/jpeg") {
		t.Fatalf("expected extracted image/jpeg thumbnail, got %q", ct)
	}
}
