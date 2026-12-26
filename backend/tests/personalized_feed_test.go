package tests

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
)

func makeVid(id, title, channelID, channelName, category string, dur int, isShort bool, views int64, ageHours float64) models.Video {
	return models.Video{
		ID:                 id,
		SourceType:         models.SourceYouTube,
		SourceID:           id,
		Title:              title,
		Description:        title,
		ThumbnailURL:       "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg",
		ChannelID:          channelID,
		ChannelName:        channelName,
		Category:           category,
		DurationSeconds:    dur,
		IsShort:            isShort,
		ViewsCount:         views,
		LikesCount:         views / 20,
		PublishedAt:        time.Now().UTC().Add(-time.Duration(ageHours * float64(time.Hour))),
		IsPublic:           true,
		Status:             "ready",
		PlaybackMethod:     "youtube_iframe",
		AvailabilityStatus: "available",
	}
}

func TestRecommendationWeightsAndNormalization(t *testing.T) {
	base := recommendations.DefaultWeights()
	sum := base.LikedSimilarity + base.HistorySimilarity + base.PreferredChannels + base.TopicCategory + base.RecentBehavior + base.Freshness
	if math.Abs(sum-1.0) > 1e-6 {
		t.Fatalf("expected default weights to sum to 1.0, got %f", sum)
	}

	// Only history available -> weights must normalize to 1.0 with LikedSimilarity == 0
	p := recommendations.BuildProfile(recommendations.Signals{
		History: []models.Video{makeVid("h1", "Go Concurrency Patterns", "ch_go", "Go Talks", "Programming", 600, false, 10000, 2)},
	}, base)
	nsum := p.Normalized.LikedSimilarity + p.Normalized.HistorySimilarity + p.Normalized.PreferredChannels + p.Normalized.TopicCategory + p.Normalized.RecentBehavior + p.Normalized.Freshness
	if math.Abs(nsum-1.0) > 1e-6 {
		t.Fatalf("expected normalized weights to sum to 1.0, got %f", nsum)
	}
	if p.Normalized.LikedSimilarity != 0 {
		t.Fatalf("expected LikedSimilarity normalized weight 0 when no likes exist, got %f", p.Normalized.LikedSimilarity)
	}
}

func TestProgrammingEducationCreatorAndSkipRecommendations(t *testing.T) {
	now := time.Now().UTC()
	candidates := []models.Video{
		makeVid("yt_cook", "Best Pasta Recipe Easy Dinner", "ch_cook", "Chef Mario", "Cooking", 600, false, 5_000_000, 1),
		makeVid("yt_go_api", "Building REST APIs in Golang Tutorial", "ch_go_creator", "Gopher Academy", "Programming", 1200, false, 8000, 48),
		makeVid("yt_edu_phys", "Quantum Mechanics Explained Lecture", "ch_edu", "Physics Hub", "Education", 1500, false, 15000, 72),
		makeVid("yt_short_prog", "Quick Go Tip #shorts", "ch_go_creator", "Gopher Academy", "Programming", 45, true, 900000, 1),
		makeVid("yt_bad_thumb", "Go Tutorial Missing Thumb", "ch_go_creator", "Gopher Academy", "Programming", 900, false, 10000, 2),
		makeVid("yt_priv", "Private Programming Video", "ch_go_creator", "Gopher Academy", "Programming", 900, false, 10000, 2),
	}
	candidates[4].ThumbnailURL = ""
	candidates[5].AvailabilityStatus = "private"

	// 1. User watches programming videos completely -> programming ranks above viral cooking video; Shorts & invalid videos excluded
	progSig := recommendations.Signals{
		History: []models.Video{
			{
				ID:                "yt_hist_prog",
				Title:             "Go Programming Complete Course",
				Category:          "Programming",
				ChannelID:         "ch_go_creator",
				ChannelName:       "Gopher Academy",
				DurationSeconds:   1800,
				CompletionPercent: 95,
				Completed:         true,
				WatchedAt:         &now,
			},
		},
		Now: now,
	}
	progRanked := recommendations.RankNormalVideos(candidates, progSig, recommendations.DefaultWeights(), false)
	if len(progRanked) == 0 || progRanked[0].Video.ID != "yt_go_api" {
		t.Fatalf("expected programming video yt_go_api ranked first, got %+v", progRanked)
	}
	for _, r := range progRanked {
		if r.Video.ID == "yt_short_prog" || r.Video.ID == "yt_bad_thumb" || r.Video.ID == "yt_priv" {
			t.Fatalf("expected Short/missing-thumb/private video excluded, found %s", r.Video.ID)
		}
	}

	// 2. User likes educational videos -> educational video ranks first
	eduSig := recommendations.Signals{
		Liked: []models.Video{
			makeVid("yt_like_edu", "Linear Algebra University Course Lecture", "ch_edu", "Physics Hub", "Education", 2000, false, 20000, 5),
		},
		Now: now,
	}
	eduRanked := recommendations.RankNormalVideos(candidates, eduSig, recommendations.DefaultWeights(), false)
	if len(eduRanked) == 0 || eduRanked[0].Video.ID != "yt_edu_phys" {
		t.Fatalf("expected educational video yt_edu_phys ranked first, got %+v", eduRanked)
	}

	// 3. Repeatedly skipped topic gradually lowers score
	noSkip := recommendations.RankNormalVideos([]models.Video{candidates[0]}, recommendations.Signals{
		Liked: []models.Video{makeVid("yt_l_cook", "Italian Pasta Recipe", "ch_other", "Food Channel", "Cooking", 600, false, 1000, 1)},
		Now:   now,
	}, recommendations.DefaultWeights(), false)
	withSkip := recommendations.RankNormalVideos([]models.Video{candidates[0]}, recommendations.Signals{
		Liked:         []models.Video{makeVid("yt_l_cook", "Italian Pasta Recipe", "ch_other", "Food Channel", "Cooking", 600, false, 1000, 1)},
		SkippedTopics: map[string]int{"pasta": 3, "recipe": 3, "cooking": 3},
		Now:           now,
	}, recommendations.DefaultWeights(), false)
	if withSkip[0].Score >= noSkip[0].Score {
		t.Fatalf("expected skipped topic penalty to reduce score (noSkip=%f, withSkip=%f)", noSkip[0].Score, withSkip[0].Score)
	}
}

func TestShortDurationNonShortNotMisclassified(t *testing.T) {
	trailer := makeVid("yt_trailer1", "Official Movie Trailer 2026", "ch_studio", "Big Studio", "Movies and trailers", 50, false, 1000000, 10)
	if models.IsShortVideo(trailer) {
		t.Fatalf("expected 50s movie trailer without Shorts metadata NOT to be classified as a Short")
	}

	explicitShort := makeVid("yt_sh1", "Quick Hack #shorts", "ch_creator", "Creator", "Entertainment", 45, false, 500000, 2)
	if !models.IsShortVideo(explicitShort) {
		t.Fatalf("expected video with #shorts hashtag to be classified as a Short")
	}

	urlShort := makeVid("yt_sh2", "Fast Tip", "ch_creator", "Creator", "Technology", 30, false, 50000, 2)
	urlShort.SourceURL = "https://www.youtube.com/shorts/yt_sh2"
	if !models.IsShortVideo(urlShort) {
		t.Fatalf("expected video with /shorts/ URL pattern to be classified as a Short")
	}
}

func TestShownTrackerRefreshDedupAndAccountIsolation(t *testing.T) {
	tr := recommendations.NewShownTracker(100, time.Hour)
	tr.Record("userA", "normal", []string{"v1", "v2"})
	gotA := tr.Get("userA", "normal")
	if !gotA["v1"] || !gotA["v2"] {
		t.Fatalf("expected userA normal shown tracker to contain v1, v2; got %+v", gotA)
	}
	// Separate account must NOT see userA's shown tracker
	if len(tr.Get("userB", "normal")) != 0 {
		t.Fatalf("expected userB tracker to be isolated from userA")
	}
	// Separate Shorts pipeline must NOT mix with normal pipeline
	if len(tr.Get("userA", "shorts")) != 0 {
		t.Fatalf("expected shorts tracker to be independent from normal tracker")
	}
}

func TestRecommendationsEmptyHistoryNoRandomFallbackAndStrictShortsExclusion(t *testing.T) {
	prevFlag := config.EnableYouTubeHistoryImport
	config.EnableYouTubeHistoryImport = true
	defer func() { config.EnableYouTubeHistoryImport = prevFlag }()

	ts, srv := newTestServer(t)
	tokA, userA := registerUser(t, ts.URL, "rec_alice", "alice@example.com", "secret123")
	tokB, _ := registerUser(t, ts.URL, "rec_bob", "bob@example.com", "secret123")

	_ = srv.Store.UpsertVideo(context.Background(), makeVid("yt_prog_1", "Rust Systems Programming Tutorial", "ch_rust", "Rust Lab", "Programming", 900, false, 50000, 5))
	_ = srv.Store.UpsertVideo(context.Background(), makeVid("yt_prog_2", "Go Microservices Architecture", "ch_rust", "Rust Lab", "Programming", 1200, false, 40000, 3))
	_ = srv.Store.UpsertVideo(context.Background(), makeVid("yt_short_x", "Cool Trick #shorts", "ch_rust", "Rust Lab", "Programming", 30, true, 900000, 1))
	_ = srv.Store.UpsertVideo(context.Background(), makeVid("yt_music_1", "Pop Song Music Video", "ch_pop", "Pop Stars", "Music", 220, false, 9000000, 1))

	// User B has empty history/likes -> /api/recommendations must NOT return random unrelated videos
	emptyResp := doAuthed(t, ts.URL, http.MethodGet, "/api/recommendations", tokB, nil)
	var emptyOut models.RecommendationsResult
	_ = json.NewDecoder(emptyResp.Body).Decode(&emptyOut)
	emptyResp.Body.Close()
	if len(emptyOut.Items) != 0 {
		t.Fatalf("expected 0 recommendations for user with empty history, got %+v", emptyOut.Items)
	}

	// Import YouTube watch history for User A (programming interest)
	_ = srv.Store.SaveImportedHistory(context.Background(), userA.ID, "google_takeout", []models.ImportedWatchHistoryEntry{
		{
			ID:          "imp1",
			VideoID:     "yt_old_prog",
			SourceID:    "old_prog",
			Title:       "Rust Programming Language Course",
			ChannelName: "Rust Lab",
			ChannelID:   "ch_rust",
			WatchedAt:   time.Now().UTC().Add(-2 * time.Hour),
			ImportedAt:  time.Now().UTC(),
			Source:      "google_takeout",
		},
	})

	recResp := doAuthed(t, ts.URL, http.MethodGet, "/api/recommendations", tokA, nil)
	var recOut models.RecommendationsResult
	_ = json.NewDecoder(recResp.Body).Decode(&recOut)
	recResp.Body.Close()
	if len(recOut.Items) == 0 {
		t.Fatalf("expected relevant recommendations for user A based on imported YouTube history")
	}
	for _, it := range recOut.Items {
		if models.IsShortVideo(it) {
			t.Fatalf("Short leaked into /api/recommendations: %+v", it)
		}
		if it.ID == "yt_music_1" {
			t.Fatalf("unrelated music video leaked into strict programming recommendations: %+v", it)
		}
	}

	// Search must exclude Shorts from normal results
	searchResp, err := http.Get(ts.URL + "/api/search?q=Rust")
	if err != nil {
		t.Fatalf("search failed: %v", err)
	}
	var sOut models.SearchResult
	_ = json.NewDecoder(searchResp.Body).Decode(&sOut)
	searchResp.Body.Close()
	for _, it := range sOut.Items {
		if models.IsShortVideo(it) {
			t.Fatalf("Short leaked into regular search results: %+v", it)
		}
	}

	// Watch-next /api/videos/{id}/related must exclude Shorts
	relResp, err := http.Get(ts.URL + "/api/videos/yt_prog_1/related")
	if err != nil {
		t.Fatalf("related failed: %v", err)
	}
	var relOut struct {
		Items []models.Video `json:"items"`
	}
	_ = json.NewDecoder(relResp.Body).Decode(&relOut)
	relResp.Body.Close()
	for _, it := range relOut.Items {
		if models.IsShortVideo(it) {
			t.Fatalf("Short leaked into watch-next related videos: %+v", it)
		}
	}

	// Shorts endpoint must contain Shorts
	shResp, err := http.Get(ts.URL + "/api/home?shorts=true")
	if err != nil {
		t.Fatalf("shorts endpoint failed: %v", err)
	}
	var shOut models.PaginatedVideos
	_ = json.NewDecoder(shResp.Body).Decode(&shOut)
	shResp.Body.Close()
	if len(shOut.Items) == 0 || shOut.Items[0].ID != "yt_short_x" {
		t.Fatalf("expected yt_short_x in dedicated Shorts feed, got %+v", shOut.Items)
	}

	// Refresh with exclude prevents repeating previous batch
	refResp := doAuthed(t, ts.URL, http.MethodGet, "/api/recommendations?refresh=true&exclude=yt_prog_1", tokA, nil)
	var refOut models.RecommendationsResult
	_ = json.NewDecoder(refResp.Body).Decode(&refOut)
	refResp.Body.Close()
	for _, it := range refOut.Items {
		if it.ID == "yt_prog_1" {
			t.Fatalf("expected excluded video yt_prog_1 not to repeat on refresh, got %+v", refOut.Items)
		}
	}
}

func TestRecommendationDescriptionSignalsAndConfiguredWeights(t *testing.T) {
	w := recommendations.DefaultWeights()
	if math.Abs(w.HistorySimilarity-0.30) > 1e-6 ||
		math.Abs(w.PreferredChannels-0.25) > 1e-6 ||
		math.Abs(w.LikedSimilarity-0.20) > 1e-6 ||
		math.Abs(w.RecentBehavior-0.15) > 1e-6 ||
		math.Abs(w.TopicCategory-0.10) > 1e-6 {
		t.Fatalf("unexpected default recommendation weights: %+v", w)
	}

	now := time.Now().UTC()
	liked := makeVid("yt_liked_desc", "Deep Dive Episode 4", "ch_sys", "Sys Talks", "Technology", 900, false, 10000, 10)
	liked.Description = "Understanding Raft distributed consensus and Kubernetes etcd internals"
	candMatch := makeVid("yt_match_desc", "Reliable Cluster Operations", "ch_ops", "Ops Lab", "Technology", 800, false, 5000, 2)
	candMatch.Description = "Hands-on Kubernetes Raft consensus debugging walkthrough"
	candUnrelated := makeVid("yt_unrel", "Morning Yoga Flow", "ch_fit", "Fit Studio", "Fitness", 600, false, 5000000, 1)
	candUnrelated.Description = "Easy stretching routine for beginners"

	ranked := recommendations.RankNormalVideos([]models.Video{candUnrelated, candMatch}, recommendations.Signals{
		Liked: []models.Video{liked},
		Now:   now,
	}, w, false)
	if len(ranked) < 2 || ranked[0].Video.ID != "yt_match_desc" {
		t.Fatalf("expected description-matched video ranked first, got %+v", ranked)
	}
}

func TestRecommendationDislikePenaltyAndShortsFeedbackFilter(t *testing.T) {
	now := time.Now().UTC()
	disliked := makeVid("yt_hist_dislike", "Cryptocurrency Trading Signals", "ch_c", "Crypto Bro", "Finance", 600, false, 10000, 2)
	disliked.DislikedByMe = true
	candCrypto := makeVid("yt_cand_crypto", "Cryptocurrency Market Signals Today", "ch_c2", "Coin News", "Finance", 600, false, 100000, 1)
	candGo := makeVid("yt_cand_go", "Go Concurrency Patterns", "ch_g", "Go Lab", "Programming", 600, false, 5000, 1)
	likedGo := makeVid("yt_liked_go", "Go Channels Tutorial", "ch_g", "Go Lab", "Programming", 700, false, 12000, 5)

	ranked := recommendations.RankNormalVideos([]models.Video{candCrypto, candGo}, recommendations.Signals{
		History: []models.Video{disliked},
		Liked:   []models.Video{likedGo},
		Now:     now,
	}, recommendations.DefaultWeights(), false)
	if len(ranked) == 0 || ranked[0].Video.ID != "yt_cand_go" {
		t.Fatalf("expected liked Go video ranked above disliked topic, got %+v", ranked)
	}
}
