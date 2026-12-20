package youtube

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const defaultAPIBase = "https://www.googleapis.com/youtube/v3"

var (
	ErrNotConfigured    = errors.New("youtube API key is not configured")
	ErrQuotaExceeded    = errors.New("youtube API quota exceeded; cooling down")
	ErrTimeout          = errors.New("youtube API request timed out")
	ErrAPIKeyRejected   = errors.New("youtube API key was rejected or unauthorized")
	ErrInvalidRequest   = errors.New("invalid youtube search query")
	ErrCommentsDisabled = errors.New("comments are disabled for this video on YouTube")
)

type SearchResponse struct {
	Videos        []models.Video
	Channels      []models.Channel
	Playlists     []models.Playlist
	NextPageToken string
	PrevPageToken string
	TotalResults  int64
}

type inflightCall struct {
	done chan struct{}
	body []byte
	err  error
}

type Client struct {
	apiKey            string
	apiBase           string
	http              *http.Client
	cache             *cache.Cache
	mu                sync.RWMutex
	quotaBlockedUntil time.Time
	inflightMu        sync.Mutex
	inflight          map[string]*inflightCall
}

func NewClient(apiKey string, c *cache.Cache) *Client {
	return &Client{
		apiKey:  strings.TrimSpace(apiKey),
		apiBase: defaultAPIBase,
		http: &http.Client{
			Timeout: 8 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        64,
				MaxIdleConnsPerHost: 32,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		cache:    c,
		inflight: make(map[string]*inflightCall),
	}
}

// SetBaseURL overrides the YouTube API base URL (used in integration tests).
func (c *Client) SetBaseURL(base string) {
	c.apiBase = strings.TrimRight(base, "/")
}

func (c *Client) Enabled() bool {
	return c.apiKey != ""
}

func (c *Client) isQuotaBlocked() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return time.Now().Before(c.quotaBlockedUntil)
}

func (c *Client) markQuotaBlocked() {
	c.mu.Lock()
	c.quotaBlockedUntil = time.Now().Add(15 * time.Minute)
	c.mu.Unlock()
}

func (c *Client) QuotaCooldownActive() bool {
	return c.isQuotaBlocked()
}

func (c *Client) SetTimeout(d time.Duration) {
	if d > 0 {
		c.http.Timeout = d
	}
}

func (c *Client) doGet(ctx context.Context, endpoint string) ([]byte, error) {
	if c.isQuotaBlocked() {
		return nil, ErrQuotaExceeded
	}
	c.inflightMu.Lock()
	if c.inflight == nil {
		c.inflight = make(map[string]*inflightCall)
	}
	if existing, ok := c.inflight[endpoint]; ok {
		c.inflightMu.Unlock()
		select {
		case <-existing.done:
			return existing.body, existing.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	call := &inflightCall{done: make(chan struct{})}
	c.inflight[endpoint] = call
	c.inflightMu.Unlock()

	body, err := c.doGetUncached(ctx, endpoint)
	call.body = body
	call.err = err
	close(call.done)

	c.inflightMu.Lock()
	delete(c.inflight, endpoint)
	c.inflightMu.Unlock()
	return body, err
}

func (c *Client) doGetUncached(ctx context.Context, endpoint string) ([]byte, error) {
	if c.isQuotaBlocked() {
		return nil, ErrQuotaExceeded
	}
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(300*(1<<attempt)) * time.Millisecond
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return nil, ErrInvalidRequest
		}
		resp, err := c.http.Do(req)
		if err != nil {
			var netErr net.Error
			if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
				lastErr = ErrTimeout
				continue
			}
			if errors.Is(err, context.Canceled) {
				return nil, context.Canceled
			}
			// Never return *url.Error directly because it embeds the query string containing key=...
			lastErr = errors.New("youtube API transport error")
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if readErr != nil {
			lastErr = errors.New("failed reading youtube API response")
			continue
		}
		bodyStr := string(body)
		if resp.StatusCode == http.StatusTooManyRequests ||
			(resp.StatusCode == http.StatusForbidden && (strings.Contains(bodyStr, "quotaExceeded") || strings.Contains(bodyStr, "dailyLimitExceeded"))) {
			c.markQuotaBlocked()
			return nil, ErrQuotaExceeded
		}
		if resp.StatusCode == http.StatusForbidden && strings.Contains(bodyStr, "commentsDisabled") {
			return nil, ErrCommentsDisabled
		}
		if resp.StatusCode == http.StatusForbidden && (strings.Contains(bodyStr, "keyInvalid") || strings.Contains(bodyStr, "accessNotConfigured") || strings.Contains(bodyStr, "ipRefererBlocked")) {
			return nil, ErrAPIKeyRejected
		}
		if resp.StatusCode == http.StatusBadRequest {
			return nil, ErrInvalidRequest
		}
		if resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("youtube api error (%d)", resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 400 {
			return nil, fmt.Errorf("youtube api error (%d)", resp.StatusCode)
		}
		return body, nil
	}
	return nil, lastErr
}

func (c *Client) SearchVideos(ctx context.Context, query string, maxResults int) ([]models.Video, error) {
	res, err := c.Search(ctx, query, "", "", maxResults)
	if err != nil {
		return nil, err
	}
	return res.Videos, nil
}

type SearchOptions struct {
	Query      string
	Category   string
	Order      string // relevance, date, viewCount, rating
	Duration   string // any, short, medium, long
	UploadDate string // any, hour, today, week, month, year
	SearchType string // all, video, channel, playlist
	EventType  string // "", live, completed, upcoming
	PageToken  string
	MaxResults int
	Embeddable bool
}

func MapCategoryToYouTubeID(category string) string {
	c := strings.TrimSpace(category)
	if c == "" || strings.EqualFold(c, "all") {
		return ""
	}
	// Accept already-numeric YouTube videoCategoryId values
	if _, err := strconv.Atoi(c); err == nil {
		return c
	}
	switch strings.ToLower(c) {
	case "movies", "movies and trailers", "film", "trailers":
		return "1"
	case "music":
		return "10"
	case "sports":
		return "17"
	case "gaming":
		return "20"
	case "entertainment":
		return "24"
	case "news":
		return "25"
	case "education":
		return "27"
	case "science", "technology", "programming", "science & technology":
		return "28"
	default:
		return ""
	}
}

func NormalizeOrder(order string) string {
	switch strings.ToLower(strings.TrimSpace(order)) {
	case "date", "newest":
		return "date"
	case "views", "viewcount", "view_count":
		return "viewCount"
	case "rating":
		return "rating"
	default:
		return "relevance"
	}
}

func NormalizeDuration(dur string) string {
	switch strings.ToLower(strings.TrimSpace(dur)) {
	case "short", "medium", "long":
		return strings.ToLower(strings.TrimSpace(dur))
	default:
		return ""
	}
}

func PublishedAfterFromRange(dateRange string) string {
	now := time.Now().UTC()
	switch strings.ToLower(strings.TrimSpace(dateRange)) {
	case "hour":
		return now.Add(-1 * time.Hour).Format(time.RFC3339)
	case "today", "day":
		return now.Add(-24 * time.Hour).Format(time.RFC3339)
	case "week":
		return now.Add(-7 * 24 * time.Hour).Format(time.RFC3339)
	case "month":
		return now.Add(-30 * 24 * time.Hour).Format(time.RFC3339)
	case "year":
		return now.Add(-365 * 24 * time.Hour).Format(time.RFC3339)
	default:
		return ""
	}
}

func (c *Client) Search(ctx context.Context, query, categoryID, pageToken string, maxResults int) (*SearchResponse, error) {
	return c.SearchWithOptions(ctx, SearchOptions{
		Query:      query,
		Category:   categoryID,
		PageToken:  pageToken,
		MaxResults: maxResults,
	})
}

func (c *Client) SearchWithOptions(ctx context.Context, opts SearchOptions) (*SearchResponse, error) {
	if !c.Enabled() {
		return nil, ErrNotConfigured
	}
	query := strings.TrimSpace(opts.Query)
	if query == "" {
		return nil, ErrInvalidRequest
	}
	maxResults := opts.MaxResults
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 16
	}
	catID := MapCategoryToYouTubeID(opts.Category)
	order := NormalizeOrder(opts.Order)
	dur := NormalizeDuration(opts.Duration)
	pubAfter := PublishedAfterFromRange(opts.UploadDate)
	searchType := strings.ToLower(strings.TrimSpace(opts.SearchType))
	eventType := strings.ToLower(strings.TrimSpace(opts.EventType))

	cacheKey := fmt.Sprintf("yt:search:v3:%s:%s:%s:%s:%s:%s:%s:%s:%d:%v",
		strings.ToLower(query), catID, order, dur, opts.UploadDate, searchType, eventType, opts.PageToken, maxResults, opts.Embeddable)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(SearchResponse)
			return &res, nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet")
	hasVideoOnlyFilter := catID != "" || dur != "" || pubAfter != "" || opts.Embeddable || order == "rating" || order == "viewCount" || eventType != ""
	switch searchType {
	case "video":
		q.Set("type", "video")
	case "channel":
		if !hasVideoOnlyFilter {
			q.Set("type", "channel")
		} else {
			q.Set("type", "video")
		}
	case "playlist":
		if !hasVideoOnlyFilter {
			q.Set("type", "playlist")
		} else {
			q.Set("type", "video")
		}
	default:
		if hasVideoOnlyFilter {
			q.Set("type", "video")
		} else {
			q.Set("type", "video,channel,playlist")
		}
	}
	q.Set("maxResults", strconv.Itoa(maxResults))
	q.Set("q", query)
	q.Set("order", order)
	q.Set("key", c.apiKey)
	if opts.PageToken != "" {
		q.Set("pageToken", opts.PageToken)
	}
	if catID != "" {
		q.Set("videoCategoryId", catID)
	}
	if dur != "" {
		q.Set("videoDuration", dur)
	}
	if pubAfter != "" {
		q.Set("publishedAfter", pubAfter)
	}
	if opts.Embeddable {
		q.Set("videoEmbeddable", "true")
	}
	if eventType != "" {
		q.Set("eventType", eventType)
		q.Set("type", "video")
	}

	body, err := c.doGet(ctx, c.apiBase+"/search?"+q.Encode())
	if err != nil {
		return nil, err
	}

	var raw struct {
		NextPageToken string `json:"nextPageToken"`
		PrevPageToken string `json:"prevPageToken"`
		PageInfo      struct {
			TotalResults int64 `json:"totalResults"`
		} `json:"pageInfo"`
		Items []struct {
			ID struct {
				Kind       string `json:"kind"`
				VideoID    string `json:"videoId"`
				ChannelID  string `json:"channelId"`
				PlaylistID string `json:"playlistId"`
			} `json:"id"`
			Snippet struct {
				Title        string `json:"title"`
				Description  string `json:"description"`
				ChannelID    string `json:"channelId"`
				ChannelTitle string `json:"channelTitle"`
				PublishedAt  string `json:"publishedAt"`
				Thumbnails   struct {
					High    struct{ URL string } `json:"high"`
					Medium  struct{ URL string } `json:"medium"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, err
	}

	var videoIDs []string
	var channels []models.Channel
	var playlists []models.Playlist
	for _, it := range raw.Items {
		thumb := it.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Medium.URL
		}
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Default.URL
		}
		if it.ID.VideoID != "" {
			videoIDs = append(videoIDs, it.ID.VideoID)
		} else if it.ID.ChannelID != "" {
			channels = append(channels, models.Channel{
				ID:          "yt_" + it.ID.ChannelID,
				SourceType:  models.SourceYouTube,
				SourceID:    it.ID.ChannelID,
				Name:        it.Snippet.Title,
				Description: it.Snippet.Description,
				AvatarURL:   thumb,
			})
		} else if it.ID.PlaylistID != "" {
			pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
			playlists = append(playlists, models.Playlist{
				ID:           "ytpl_" + it.ID.PlaylistID,
				UserID:       it.Snippet.ChannelTitle,
				Title:        it.Snippet.Title,
				Description:  it.Snippet.Description,
				IsPublic:     true,
				ThumbnailURL: thumb,
				CreatedAt:    pub,
				UpdatedAt:    pub,
			})
		}
	}

	var videos []models.Video
	if len(videoIDs) > 0 {
		videos, err = c.FetchVideosByIDs(ctx, videoIDs)
		if err != nil {
			return nil, err
		}
		c.EnrichVideoChannels(ctx, videos)
	}
	if len(channels) > 0 {
		chIDs := make([]string, 0, len(channels))
		for _, ch := range channels {
			chIDs = append(chIDs, ch.SourceID)
		}
		chMap := c.FetchChannelsMap(ctx, chIDs)
		for i := range channels {
			if full, ok := chMap[channels[i].SourceID]; ok {
				channels[i].Handle = full.Handle
				channels[i].SubscribersCount = full.SubscribersCount
				channels[i].HiddenSubscriberCount = full.HiddenSubscriberCount
				channels[i].ViewCount = full.ViewCount
				channels[i].VideosCount = full.VideosCount
				if full.AvatarURL != "" {
					channels[i].AvatarURL = full.AvatarURL
				}
			}
		}
	}

	out := SearchResponse{
		Videos:        videos,
		Channels:      channels,
		Playlists:     playlists,
		NextPageToken: raw.NextPageToken,
		PrevPageToken: raw.PrevPageToken,
		TotalResults:  raw.PageInfo.TotalResults,
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, out, 15*time.Minute)
	}
	return &out, nil
}

func (c *Client) FetchPopular(ctx context.Context, maxResults int) ([]models.Video, error) {
	return c.FetchPopularByCategory(ctx, "", maxResults)
}

func (c *Client) FetchPopularByCategory(ctx context.Context, videoCategoryID string, maxResults int) ([]models.Video, error) {
	res, err := c.FetchPopularPaged(ctx, videoCategoryID, "", maxResults)
	if err != nil {
		return nil, err
	}
	return res.Videos, nil
}

func (c *Client) FetchPopularPaged(ctx context.Context, categoryOrID, pageToken string, maxResults int) (*SearchResponse, error) {
	return c.FetchPopularPagedWithRegion(ctx, categoryOrID, "US", pageToken, maxResults)
}

func (c *Client) FetchPopularPagedWithRegion(ctx context.Context, categoryOrID, regionCode, pageToken string, maxResults int) (*SearchResponse, error) {
	return c.FetchPopularPagedWithRegionFresh(ctx, categoryOrID, regionCode, pageToken, maxResults, false)
}

func (c *Client) FetchPopularPagedWithRegionFresh(ctx context.Context, categoryOrID, regionCode, pageToken string, maxResults int, forceRefresh bool) (*SearchResponse, error) {
	if !c.Enabled() {
		return &SearchResponse{}, nil
	}
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 20
	}
	region := strings.ToUpper(strings.TrimSpace(regionCode))
	if len(region) != 2 {
		region = "US"
	}
	catID := MapCategoryToYouTubeID(categoryOrID)
	cacheKey := fmt.Sprintf("yt:popular:v3:%s:%s:%s:%d", region, catID, pageToken, maxResults)
	if !forceRefresh && c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(SearchResponse)
			return &res, nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet,contentDetails,statistics,status")
	q.Set("chart", "mostPopular")
	q.Set("regionCode", region)
	q.Set("maxResults", strconv.Itoa(maxResults))
	q.Set("key", c.apiKey)
	if catID != "" {
		q.Set("videoCategoryId", catID)
	}
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	res, err := c.fetchVideosPagedEndpoint(ctx, c.apiBase+"/videos?"+q.Encode())
	if err != nil {
		return nil, err
	}
	c.EnrichVideoChannels(ctx, res.Videos)
	if c.cache != nil {
		c.cache.Set(cacheKey, *res, 10*time.Minute)
	}
	return res, nil
}

var shortsDiscoveryQueries = []struct {
	Query string
	Order string
}{
	{Query: "#shorts", Order: "viewCount"},
	{Query: "youtube shorts trending", Order: "relevance"},
	{Query: "#shorts music comedy", Order: "viewCount"},
	{Query: "#shorts tech science gaming", Order: "relevance"},
	{Query: "#shorts tips tutorials", Order: "viewCount"},
}

func parseShortsCursor(pageToken string) (queryIdx int, rawToken string) {
	if strings.HasPrefix(pageToken, "sq:") {
		rest := strings.TrimPrefix(pageToken, "sq:")
		parts := strings.SplitN(rest, ":", 2)
		if idx, err := strconv.Atoi(parts[0]); err == nil && idx >= 0 && idx < len(shortsDiscoveryQueries) {
			if len(parts) == 2 {
				return idx, parts[1]
			}
			return idx, ""
		}
	}
	return 0, pageToken
}

func encodeShortsCursor(queryIdx int, rawToken string) string {
	if queryIdx == 0 && rawToken == "" {
		return ""
	}
	return fmt.Sprintf("sq:%d:%s", queryIdx, rawToken)
}

// FetchShortFormCandidates discovers short-form embeddable YouTube videos via official Data API v3 multi-query search + videos.list.
func (c *Client) FetchShortFormCandidates(ctx context.Context, pageToken string, maxResults int) (*SearchResponse, error) {
	if !c.Enabled() {
		return nil, ErrNotConfigured
	}
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 15
	}
	cacheKey := fmt.Sprintf("yt:shorts:v4:%s:%d", pageToken, maxResults)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(SearchResponse)
			return &res, nil
		}
	}

	queryIdx, rawToken := parseShortsCursor(pageToken)

	// Request a larger batch (up to 40) for the same 100-unit search quota so filtered embeddable Shorts fill the page
	fetchCount := maxResults * 2
	if fetchCount < 25 {
		fetchCount = 25
	}
	if fetchCount > 40 {
		fetchCount = 40
	}

	shortVids := make([]models.Video, 0, maxResults)
	seen := make(map[string]bool, fetchCount)
	var nextCursor, prevCursor string

	// Try up to 2 query steps if the current batch yields few valid embeddable short-form results
	for step := 0; step < 2 && queryIdx < len(shortsDiscoveryQueries); step++ {
		spec := shortsDiscoveryQueries[queryIdx]
		res, err := c.SearchWithOptions(ctx, SearchOptions{
			Query:      spec.Query,
			Order:      spec.Order,
			Duration:   "short",
			PageToken:  rawToken,
			MaxResults: fetchCount,
			Embeddable: true,
		})
		if err != nil {
			if len(shortVids) > 0 {
				break
			}
			return nil, err
		}
		if step == 0 && res.PrevPageToken != "" {
			prevCursor = encodeShortsCursor(queryIdx, res.PrevPageToken)
		}
		for _, v := range res.Videos {
			if seen[v.ID] || v.AvailabilityStatus != "available" {
				continue
			}
			// Inside FetchShortFormCandidates we explicitly queried YouTube Shorts discovery terms.
			// Accept explicit Shorts metadata OR <= 65s clips matching the Shorts discovery query.
			titleLower := strings.ToLower(v.Title)
			if models.IsShortVideo(v) || (v.DurationSeconds > 0 && v.DurationSeconds <= 65 && (hasShortsSignal(v) || strings.Contains(titleLower, "short"))) {
				seen[v.ID] = true
				v.IsShort = true
				shortVids = append(shortVids, v)
			}
		}

		if res.NextPageToken != "" {
			nextCursor = encodeShortsCursor(queryIdx, res.NextPageToken)
		} else if queryIdx+1 < len(shortsDiscoveryQueries) {
			nextCursor = encodeShortsCursor(queryIdx+1, "")
		} else {
			nextCursor = ""
		}

		if len(shortVids) >= maxResults || res.NextPageToken != "" {
			break
		}
		queryIdx++
		rawToken = ""
	}

	out := SearchResponse{
		Videos:        shortVids,
		NextPageToken: nextCursor,
		PrevPageToken: prevCursor,
		TotalResults:  int64(len(shortVids)),
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, out, 15*time.Minute)
	}
	return &out, nil
}

func hasShortsSignal(v models.Video) bool {
	if strings.Contains(strings.ToLower(v.Title), "#short") || strings.Contains(strings.ToLower(v.Description), "#short") {
		return true
	}
	for _, tag := range v.Tags {
		if strings.Contains(strings.ToLower(tag), "short") {
			return true
		}
	}
	return false
}

// FetchPlaylist retrieves a public YouTube playlist and its playable items via YouTube Data API v3.
func (c *Client) FetchPlaylist(ctx context.Context, ytPlaylistID string) (*models.Playlist, error) {
	return c.FetchPlaylistPaged(ctx, ytPlaylistID, "")
}

// FetchPlaylistPaged retrieves a public YouTube playlist and a paginated slice of its items via YouTube Data API v3.
func (c *Client) FetchPlaylistPaged(ctx context.Context, ytPlaylistID, pageToken string) (*models.Playlist, error) {
	if !c.Enabled() {
		return nil, ErrNotConfigured
	}
	rawID := strings.TrimPrefix(strings.TrimSpace(ytPlaylistID), "ytpl_")
	if rawID == "" {
		return nil, ErrInvalidRequest
	}
	pageToken = strings.TrimSpace(pageToken)
	cacheKey := "yt:playlist:v2:" + rawID + ":" + pageToken
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			pl := cached.(models.Playlist)
			return &pl, nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet,contentDetails")
	q.Set("id", rawID)
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/playlists?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var payload struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title        string `json:"title"`
				Description  string `json:"description"`
				ChannelTitle string `json:"channelTitle"`
				PublishedAt  string `json:"publishedAt"`
				Thumbnails   struct {
					High   struct{ URL string } `json:"high"`
					Medium struct{ URL string } `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				ItemCount int `json:"itemCount"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || len(payload.Items) == 0 {
		return nil, ErrInvalidRequest
	}
	it := payload.Items[0]
	thumb := it.Snippet.Thumbnails.High.URL
	if thumb == "" {
		thumb = it.Snippet.Thumbnails.Medium.URL
	}
	pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
	items, nextTok, _ := c.fetchPlaylistVideosPaged(ctx, rawID, 25, pageToken)
	if items == nil {
		items = []models.Video{}
	}
	pl := models.Playlist{
		ID:            "ytpl_" + it.ID,
		UserID:        it.Snippet.ChannelTitle,
		Title:         it.Snippet.Title,
		Description:   it.Snippet.Description,
		IsPublic:      true,
		ThumbnailURL:  thumb,
		ItemCount:     it.ContentDetails.ItemCount,
		CreatedAt:     pub,
		UpdatedAt:     pub,
		Items:         items,
		NextPageToken: nextTok,
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, pl, 15*time.Minute)
	}
	return &pl, nil
}

func (c *Client) FetchVideosByIDs(ctx context.Context, ids []string) ([]models.Video, error) {
	if !c.Enabled() || len(ids) == 0 {
		return nil, nil
	}
	cachedByID := make(map[string]models.Video)
	var missing []string
	seen := make(map[string]bool)
	for _, raw := range ids {
		id := strings.TrimPrefix(strings.TrimSpace(raw), "yt_")
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if c.cache != nil {
			if cached, ok := c.cache.Get("yt:video:v1:" + id); ok {
				cachedByID[id] = cached.(models.Video)
				continue
			}
		}
		missing = append(missing, id)
	}
	if len(missing) > 0 {
		q := url.Values{}
		q.Set("part", "snippet,contentDetails,statistics,status")
		q.Set("id", strings.Join(missing, ","))
		q.Set("key", c.apiKey)
		fetched, err := c.fetchVideosEndpoint(ctx, c.apiBase+"/videos?"+q.Encode())
		if err != nil {
			if len(cachedByID) == 0 {
				return nil, err
			}
		} else {
			c.EnrichVideoChannels(ctx, fetched)
			for _, v := range fetched {
				cachedByID[v.SourceID] = v
				if c.cache != nil {
					c.cache.Set("yt:video:v1:"+v.SourceID, v, 15*time.Minute)
				}
			}
		}
	}
	out := make([]models.Video, 0, len(ids))
	for _, raw := range ids {
		id := strings.TrimPrefix(strings.TrimSpace(raw), "yt_")
		if v, ok := cachedByID[id]; ok {
			out = append(out, v)
		}
	}
	return out, nil
}

// EnrichVideoChannels attaches channel avatars, handles, and real subscriber counts in one batched channels.list call.
func (c *Client) EnrichVideoChannels(ctx context.Context, videos []models.Video) {
	if !c.Enabled() || len(videos) == 0 {
		return
	}
	chIDs := make([]string, 0, len(videos))
	for _, v := range videos {
		if v.ChannelID != "" {
			chIDs = append(chIDs, v.ChannelID)
		}
	}
	chMap := c.FetchChannelsMap(ctx, chIDs)
	for i := range videos {
		cid := strings.TrimPrefix(videos[i].ChannelID, "yt_")
		if ch, ok := chMap[cid]; ok {
			if ch.AvatarURL != "" {
				videos[i].ChannelAvatar = ch.AvatarURL
			}
			if ch.Handle != "" {
				videos[i].ChannelHandle = ch.Handle
			}
			videos[i].SubscribersCount = ch.SubscribersCount
			videos[i].HiddenSubscriberCount = ch.HiddenSubscriberCount
		}
	}
}

func (c *Client) FetchCategories(ctx context.Context) ([]models.Category, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if c.cache != nil {
		if cached, ok := c.cache.Get("yt:categories"); ok {
			return cached.([]models.Category), nil
		}
	}
	q := url.Values{}
	q.Set("part", "snippet")
	q.Set("regionCode", "US")
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/videoCategories?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var payload struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title      string `json:"title"`
				Assignable bool   `json:"assignable"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	var out []models.Category
	for _, it := range payload.Items {
		if !it.Snippet.Assignable {
			continue
		}
		out = append(out, models.Category{
			ID:   it.ID,
			Name: it.Snippet.Title,
			Slug: strings.ToLower(strings.ReplaceAll(it.Snippet.Title, " ", "-")),
		})
	}
	if c.cache != nil {
		c.cache.Set("yt:categories", out, 24*time.Hour)
	}
	return out, nil
}

func (c *Client) FetchChannel(ctx context.Context, ytChannelID string) (*models.Channel, error) {
	return c.FetchChannelPaged(ctx, ytChannelID, "", "")
}

type cachedYTChannelMeta struct {
	Channel   models.Channel
	UploadsPL string
}

func (c *Client) fetchChannelBase(ctx context.Context, ytChannelID string) (*models.Channel, string, error) {
	if !c.Enabled() || ytChannelID == "" {
		return nil, "", nil
	}
	ytChannelID = strings.TrimPrefix(strings.TrimSpace(ytChannelID), "yt_")
	metaKey := "yt:channel:meta:v1:" + ytChannelID
	if c.cache != nil {
		if cached, ok := c.cache.Get(metaKey); ok {
			m := cached.(cachedYTChannelMeta)
			cp := m.Channel
			return &cp, m.UploadsPL, nil
		}
	}
	q := url.Values{}
	q.Set("part", "snippet,contentDetails,statistics,brandingSettings")
	q.Set("id", ytChannelID)
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/channels?"+q.Encode())
	if err != nil {
		return nil, "", err
	}
	var payload struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				CustomURL   string `json:"customUrl"`
				Thumbnails  struct {
					High    struct{ URL string } `json:"high"`
					Medium  struct{ URL string } `json:"medium"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				RelatedPlaylists struct {
					Uploads string `json:"uploads"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
			Statistics struct {
				SubscriberCount       string `json:"subscriberCount"`
				HiddenSubscriberCount bool   `json:"hiddenSubscriberCount"`
				ViewCount             string `json:"viewCount"`
				VideoCount            string `json:"videoCount"`
			} `json:"statistics"`
			BrandingSettings struct {
				Image struct {
					BannerExternalURL string `json:"bannerExternalUrl"`
				} `json:"image"`
			} `json:"brandingSettings"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || len(payload.Items) == 0 {
		return nil, "", err
	}
	it := payload.Items[0]
	var subs int64
	if !it.Statistics.HiddenSubscriberCount {
		subs, _ = strconv.ParseInt(it.Statistics.SubscriberCount, 10, 64)
	}
	views, _ := strconv.ParseInt(it.Statistics.ViewCount, 10, 64)
	vids, _ := strconv.ParseInt(it.Statistics.VideoCount, 10, 64)
	avatar := it.Snippet.Thumbnails.High.URL
	if avatar == "" {
		avatar = it.Snippet.Thumbnails.Medium.URL
	}
	if avatar == "" {
		avatar = it.Snippet.Thumbnails.Default.URL
	}

	ch := models.Channel{
		ID:                    "yt_" + it.ID,
		SourceType:            models.SourceYouTube,
		SourceID:              it.ID,
		Name:                  it.Snippet.Title,
		Handle:                it.Snippet.CustomURL,
		Description:           it.Snippet.Description,
		AvatarURL:             avatar,
		BannerURL:             it.BrandingSettings.Image.BannerExternalURL,
		SubscribersCount:      subs,
		HiddenSubscriberCount: it.Statistics.HiddenSubscriberCount,
		ViewCount:             views,
		VideosCount:           vids,
	}
	uploadsPL := strings.TrimSpace(it.ContentDetails.RelatedPlaylists.Uploads)
	if c.cache != nil {
		c.cache.Set(metaKey, cachedYTChannelMeta{Channel: ch, UploadsPL: uploadsPL}, 15*time.Minute)
	}
	return &ch, uploadsPL, nil
}

func (c *Client) FetchChannelPlaylistsPaged(ctx context.Context, ytChannelID, pageToken string, maxResults int) ([]models.Playlist, string, error) {
	if !c.Enabled() || ytChannelID == "" {
		return nil, "", nil
	}
	rawCh := strings.TrimPrefix(strings.TrimSpace(ytChannelID), "yt_")
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 24
	}
	cacheKey := fmt.Sprintf("yt:chpl:%s:%s:%d", rawCh, pageToken, maxResults)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(struct {
				Items []models.Playlist
				Next  string
			})
			return res.Items, res.Next, nil
		}
	}
	q := url.Values{}
	q.Set("part", "snippet,contentDetails")
	q.Set("channelId", rawCh)
	q.Set("maxResults", strconv.Itoa(maxResults))
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/playlists?"+q.Encode())
	if err != nil {
		return nil, "", err
	}
	var payload struct {
		NextPageToken string `json:"nextPageToken"`
		Items         []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title        string `json:"title"`
				Description  string `json:"description"`
				ChannelTitle string `json:"channelTitle"`
				PublishedAt  string `json:"publishedAt"`
				Thumbnails   struct {
					High   struct{ URL string } `json:"high"`
					Medium struct{ URL string } `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				ItemCount int `json:"itemCount"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, "", err
	}
	out := make([]models.Playlist, 0, len(payload.Items))
	for _, it := range payload.Items {
		thumb := it.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Medium.URL
		}
		pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
		out = append(out, models.Playlist{
			ID:           "ytpl_" + it.ID,
			UserID:       it.Snippet.ChannelTitle,
			Title:        it.Snippet.Title,
			Description:  it.Snippet.Description,
			IsPublic:     true,
			ThumbnailURL: thumb,
			ItemCount:    it.ContentDetails.ItemCount,
			CreatedAt:    pub,
			UpdatedAt:    pub,
		})
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, struct {
			Items []models.Playlist
			Next  string
		}{Items: out, Next: payload.NextPageToken}, 15*time.Minute)
	}
	return out, payload.NextPageToken, nil
}

func (c *Client) FetchChannelPaged(ctx context.Context, ytChannelID, tab, pageToken string) (*models.Channel, error) {
	if !c.Enabled() || ytChannelID == "" {
		return nil, nil
	}
	rawCh := strings.TrimPrefix(strings.TrimSpace(ytChannelID), "yt_")
	tabNorm := strings.ToLower(strings.TrimSpace(tab))
	cacheKey := fmt.Sprintf("yt:channel:v3:%s:%s:%s", rawCh, tabNorm, pageToken)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			ch := cached.(models.Channel)
			return &ch, nil
		}
	}

	ch, uploadsPL, err := c.fetchChannelBase(ctx, rawCh)
	if err != nil || ch == nil {
		return nil, err
	}

	switch tabNorm {
	case "playlists":
		rawTok := strings.TrimPrefix(pageToken, "ytplp:")
		pls, nextTok, pErr := c.FetchChannelPlaylistsPaged(ctx, rawCh, rawTok, 24)
		if pErr == nil {
			ch.Playlists = pls
			if nextTok != "" {
				ch.NextPageToken = "ytplp:" + nextTok
			}
		}
	case "shorts":
		if uploadsPL != "" {
			rawTok := strings.TrimPrefix(pageToken, "ytplv:")
			var shorts []models.Video
			curTok := rawTok
			// Scan up to 2 upload pages (50 each) to gather short-form videos cheaply (2 quota units vs 100 for search)
			for step := 0; step < 2; step++ {
				vids, nextTok, uErr := c.fetchPlaylistVideosPaged(ctx, uploadsPL, 50, curTok)
				if uErr != nil {
					break
				}
				for _, v := range vids {
					if models.IsShortVideo(v) {
						v.IsShort = true
						v.ChannelAvatar = ch.AvatarURL
						v.ChannelHandle = ch.Handle
						v.SubscribersCount = ch.SubscribersCount
						v.HiddenSubscriberCount = ch.HiddenSubscriberCount
						shorts = append(shorts, v)
					}
				}
				curTok = nextTok
				if len(shorts) >= 12 || curTok == "" {
					break
				}
			}
			ch.Videos = shorts
			if curTok != "" {
				ch.NextPageToken = "ytplv:" + curTok
			}
		}
	case "live":
		if uploadsPL != "" {
			rawTok := strings.TrimPrefix(pageToken, "ytplv:")
			if vids, nextTok, uErr := c.fetchPlaylistVideosPaged(ctx, uploadsPL, 50, rawTok); uErr == nil {
				var live []models.Video
				for _, v := range vids {
					if v.DurationSeconds == 0 || strings.EqualFold(v.Category, "Live streams") {
						v.ChannelAvatar = ch.AvatarURL
						v.ChannelHandle = ch.Handle
						v.SubscribersCount = ch.SubscribersCount
						v.HiddenSubscriberCount = ch.HiddenSubscriberCount
						live = append(live, v)
					}
				}
				ch.Videos = live
				if nextTok != "" {
					ch.NextPageToken = "ytplv:" + nextTok
				}
			}
		}
	default:
		if uploadsPL != "" {
			rawTok := strings.TrimPrefix(pageToken, "ytplv:")
			if vids, nextTok, uErr := c.fetchPlaylistVideosPaged(ctx, uploadsPL, 24, rawTok); uErr == nil {
				for i := range vids {
					vids[i].ChannelAvatar = ch.AvatarURL
					vids[i].ChannelHandle = ch.Handle
					vids[i].SubscribersCount = ch.SubscribersCount
					vids[i].HiddenSubscriberCount = ch.HiddenSubscriberCount
				}
				ch.Videos = vids
				if nextTok != "" {
					ch.NextPageToken = "ytplv:" + nextTok
				}
			}
		}
		if pageToken == "" && tabNorm == "" {
			if pls, _, pErr := c.FetchChannelPlaylistsPaged(ctx, rawCh, "", 12); pErr == nil && len(pls) > 0 {
				ch.Playlists = pls
			}
		}
	}

	if c.cache != nil {
		c.cache.Set(cacheKey, *ch, 15*time.Minute)
	}
	return ch, nil
}

func (c *Client) fetchPlaylistVideos(ctx context.Context, playlistID string, maxResults int) ([]models.Video, error) {
	items, _, err := c.fetchPlaylistVideosPaged(ctx, playlistID, maxResults, "")
	return items, err
}

func (c *Client) fetchPlaylistVideosPaged(ctx context.Context, playlistID string, maxResults int, pageToken string) ([]models.Video, string, error) {
	if !c.Enabled() || playlistID == "" {
		return nil, "", nil
	}
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 20
	}
	q := url.Values{}
	q.Set("part", "snippet")
	q.Set("playlistId", playlistID)
	q.Set("maxResults", strconv.Itoa(maxResults))
	if strings.TrimSpace(pageToken) != "" {
		q.Set("pageToken", strings.TrimSpace(pageToken))
	}
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/playlistItems?"+q.Encode())
	if err != nil {
		return nil, "", err
	}
	var piResp struct {
		NextPageToken string `json:"nextPageToken"`
		Items         []struct {
			Snippet struct {
				ResourceID struct {
					VideoID string `json:"videoId"`
				} `json:"resourceId"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &piResp); err != nil {
		return nil, "", err
	}
	ids := make([]string, 0, len(piResp.Items))
	for _, item := range piResp.Items {
		if item.Snippet.ResourceID.VideoID != "" {
			ids = append(ids, item.Snippet.ResourceID.VideoID)
		}
	}
	if len(ids) == 0 {
		return nil, piResp.NextPageToken, nil
	}
	vids, err := c.FetchVideosByIDs(ctx, ids)
	return vids, piResp.NextPageToken, err
}

// FetchChannelsMap fetches channel snippet & statistics in batches of up to 50 channels.
func (c *Client) FetchChannelsMap(ctx context.Context, ytChannelIDs []string) map[string]models.Channel {
	out := make(map[string]models.Channel)
	if !c.Enabled() || len(ytChannelIDs) == 0 {
		return out
	}
	var toFetch []string
	seen := make(map[string]bool)
	for _, raw := range ytChannelIDs {
		cid := strings.TrimPrefix(strings.TrimSpace(raw), "yt_")
		if cid == "" || seen[cid] {
			continue
		}
		seen[cid] = true
		if c.cache != nil {
			if cached, ok := c.cache.Get("yt:chmeta:" + cid); ok {
				out[cid] = cached.(models.Channel)
				continue
			}
		}
		toFetch = append(toFetch, cid)
	}
	for i := 0; i < len(toFetch); i += 50 {
		end := i + 50
		if end > len(toFetch) {
			end = len(toFetch)
		}
		q := url.Values{}
		q.Set("part", "snippet,statistics")
		q.Set("id", strings.Join(toFetch[i:end], ","))
		q.Set("key", c.apiKey)
		body, err := c.doGet(ctx, c.apiBase+"/channels?"+q.Encode())
		if err != nil {
			continue
		}
		var payload struct {
			Items []struct {
				ID      string `json:"id"`
				Snippet struct {
					Title      string `json:"title"`
					CustomURL  string `json:"customUrl"`
					Thumbnails struct {
						High    struct{ URL string } `json:"high"`
						Medium  struct{ URL string } `json:"medium"`
						Default struct{ URL string } `json:"default"`
					} `json:"thumbnails"`
				} `json:"snippet"`
				Statistics struct {
					SubscriberCount       string `json:"subscriberCount"`
					HiddenSubscriberCount bool   `json:"hiddenSubscriberCount"`
					ViewCount             string `json:"viewCount"`
					VideoCount            string `json:"videoCount"`
				} `json:"statistics"`
			} `json:"items"`
		}
		if json.Unmarshal(body, &payload) != nil {
			continue
		}
		for _, it := range payload.Items {
			var subs int64
			if !it.Statistics.HiddenSubscriberCount {
				subs, _ = strconv.ParseInt(it.Statistics.SubscriberCount, 10, 64)
			}
			views, _ := strconv.ParseInt(it.Statistics.ViewCount, 10, 64)
			vids, _ := strconv.ParseInt(it.Statistics.VideoCount, 10, 64)
			avatar := it.Snippet.Thumbnails.High.URL
			if avatar == "" {
				avatar = it.Snippet.Thumbnails.Medium.URL
			}
			if avatar == "" {
				avatar = it.Snippet.Thumbnails.Default.URL
			}
			ch := models.Channel{
				ID:                    "yt_" + it.ID,
				SourceType:            models.SourceYouTube,
				SourceID:              it.ID,
				Name:                  it.Snippet.Title,
				Handle:                it.Snippet.CustomURL,
				AvatarURL:             avatar,
				SubscribersCount:      subs,
				HiddenSubscriberCount: it.Statistics.HiddenSubscriberCount,
				ViewCount:             views,
				VideosCount:           vids,
			}
			out[it.ID] = ch
			if c.cache != nil {
				c.cache.Set("yt:chmeta:"+it.ID, ch, 30*time.Minute)
			}
		}
	}
	return out
}

// FetchComments retrieves official YouTube video comment threads and replies via commentThreads.list.
func (c *Client) FetchComments(ctx context.Context, ytVideoID, sortBy, pageToken string, maxResults int) (*models.CommentsResponse, error) {
	if !c.Enabled() {
		return &models.CommentsResponse{
			Items:  []models.Comment{},
			Source: "youtube",
			Reason: "YouTube Data API key is not configured on backend.",
		}, ErrNotConfigured
	}
	ytVideoID = strings.TrimPrefix(strings.TrimSpace(ytVideoID), "yt_")
	if ytVideoID == "" {
		return nil, ErrInvalidRequest
	}
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 20
	}
	order := "time"
	if strings.EqualFold(sortBy, "top") || strings.EqualFold(sortBy, "relevance") {
		order = "relevance"
	}
	cacheKey := fmt.Sprintf("yt:comments:v1:%s:%s:%s:%d", ytVideoID, order, pageToken, maxResults)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(models.CommentsResponse)
			return &res, nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet,replies")
	q.Set("videoId", ytVideoID)
	q.Set("order", order)
	q.Set("textFormat", "plainText")
	q.Set("maxResults", strconv.Itoa(maxResults))
	q.Set("key", c.apiKey)
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}

	body, err := c.doGet(ctx, c.apiBase+"/commentThreads?"+q.Encode())
	if err != nil {
		if errors.Is(err, ErrCommentsDisabled) {
			res := models.CommentsResponse{
				Items:    []models.Comment{},
				Disabled: true,
				Reason:   "Comments are turned off for this video on YouTube.",
				Source:   "youtube",
			}
			if c.cache != nil {
				c.cache.Set(cacheKey, res, 10*time.Minute)
			}
			return &res, nil
		}
		return nil, err
	}

	type rawCommentSnippet struct {
		AuthorDisplayName     string `json:"authorDisplayName"`
		AuthorProfileImageURL string `json:"authorProfileImageUrl"`
		TextDisplay           string `json:"textDisplay"`
		TextOriginal          string `json:"textOriginal"`
		LikeCount             int64  `json:"likeCount"`
		PublishedAt           string `json:"publishedAt"`
		UpdatedAt             string `json:"updatedAt"`
		ParentID              string `json:"parentId"`
	}
	var payload struct {
		NextPageToken string `json:"nextPageToken"`
		Items         []struct {
			ID      string `json:"id"`
			Snippet struct {
				TopLevelComment struct {
					ID      string            `json:"id"`
					Snippet rawCommentSnippet `json:"snippet"`
				} `json:"topLevelComment"`
			} `json:"snippet"`
			Replies *struct {
				Comments []struct {
					ID      string            `json:"id"`
					Snippet rawCommentSnippet `json:"snippet"`
				} `json:"comments"`
			} `json:"replies"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}

	mapSnippet := func(id, parentID string, sn rawCommentSnippet) models.Comment {
		content := sn.TextOriginal
		if content == "" {
			content = sn.TextDisplay
		}
		pub, _ := time.Parse(time.RFC3339, sn.PublishedAt)
		upd, _ := time.Parse(time.RFC3339, sn.UpdatedAt)
		if upd.Equal(pub) {
			upd = time.Time{}
		}
		return models.Comment{
			ID:           id,
			VideoID:      "yt_" + ytVideoID,
			ParentID:     parentID,
			AuthorName:   sn.AuthorDisplayName,
			AuthorAvatar: sn.AuthorProfileImageURL,
			Content:      content,
			LikesCount:   sn.LikeCount,
			CreatedAt:    pub,
			UpdatedAt:    upd,
		}
	}

	items := make([]models.Comment, 0, len(payload.Items))
	for _, thread := range payload.Items {
		top := thread.Snippet.TopLevelComment
		if top.ID == "" {
			top.ID = thread.ID
		}
		cm := mapSnippet(top.ID, "", top.Snippet)
		if thread.Replies != nil && len(thread.Replies.Comments) > 0 {
			replies := make([]models.Comment, 0, len(thread.Replies.Comments))
			for _, rep := range thread.Replies.Comments {
				replies = append(replies, mapSnippet(rep.ID, top.ID, rep.Snippet))
			}
			cm.Replies = replies
		}
		items = append(items, cm)
	}

	res := models.CommentsResponse{
		Items:         items,
		NextPageToken: payload.NextPageToken,
		Source:        "youtube",
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, res, 5*time.Minute)
	}
	return &res, nil
}

func (c *Client) fetchVideosEndpoint(ctx context.Context, endpoint string) ([]models.Video, error) {
	res, err := c.fetchVideosPagedEndpoint(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	return res.Videos, nil
}

func (c *Client) fetchVideosPagedEndpoint(ctx context.Context, endpoint string) (*SearchResponse, error) {
	body, err := c.doGet(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	var payload struct {
		NextPageToken string `json:"nextPageToken"`
		PrevPageToken string `json:"prevPageToken"`
		PageInfo      struct {
			TotalResults int64 `json:"totalResults"`
		} `json:"pageInfo"`
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title        string   `json:"title"`
				Description  string   `json:"description"`
				ChannelID    string   `json:"channelId"`
				ChannelTitle string   `json:"channelTitle"`
				PublishedAt  string   `json:"publishedAt"`
				CategoryID   string   `json:"categoryId"`
				Tags         []string `json:"tags"`
				Thumbnails   struct {
					Maxres  struct{ URL string } `json:"maxres"`
					High    struct{ URL string } `json:"high"`
					Medium  struct{ URL string } `json:"medium"`
					Default struct{ URL string } `json:"default"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				Duration      string `json:"duration"`
				ContentRating struct {
					YTRating string `json:"ytRating"`
				} `json:"contentRating"`
				RegionRestriction *struct {
					Blocked []string `json:"blocked"`
					Allowed []string `json:"allowed"`
				} `json:"regionRestriction"`
			} `json:"contentDetails"`
			Statistics struct {
				ViewCount string `json:"viewCount"`
				LikeCount string `json:"likeCount"`
			} `json:"statistics"`
			Status *struct {
				Embeddable    bool   `json:"embeddable"`
				PrivacyStatus string `json:"privacyStatus"`
			} `json:"status"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}

	out := make([]models.Video, 0, len(payload.Items))
	for _, it := range payload.Items {
		thumb := it.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Medium.URL
		}
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Default.URL
		}
		if it.Snippet.Thumbnails.Maxres.URL != "" {
			thumb = it.Snippet.Thumbnails.Maxres.URL
		}
		dur := parseISO8601Duration(it.ContentDetails.Duration)
		views, _ := strconv.ParseInt(it.Statistics.ViewCount, 10, 64)
		likes, _ := strconv.ParseInt(it.Statistics.LikeCount, 10, 64)
		pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
		if pub.IsZero() {
			pub = time.Now().UTC()
		}
		avail := "available"
		if it.Status != nil && strings.EqualFold(it.Status.PrivacyStatus, "private") {
			avail = "private"
		} else if it.Status != nil && !it.Status.Embeddable {
			avail = "embed_disabled"
		} else if strings.EqualFold(it.ContentDetails.ContentRating.YTRating, "ytAgeRestricted") {
			avail = "age_restricted"
		}
		vidItem := models.Video{
			ID:                 "yt_" + it.ID,
			SourceType:         models.SourceYouTube,
			SourceID:           it.ID,
			Title:              it.Snippet.Title,
			Description:        it.Snippet.Description,
			ThumbnailURL:       thumb,
			DurationSeconds:    dur,
			ViewsCount:         views,
			LikesCount:         likes,
			PublishedAt:        pub,
			ChannelID:          "yt_" + it.Snippet.ChannelID,
			ChannelName:        it.Snippet.ChannelTitle,
			Category:           mapYouTubeCategory(it.Snippet.CategoryID),
			IsPublic:           true,
			EmbedURL:           fmt.Sprintf("https://www.youtube.com/embed/%s", it.ID),
			SourceURL:          fmt.Sprintf("https://www.youtube.com/watch?v=%s", it.ID),
			License:            "YouTube Standard / Creator License",
			Attribution:        it.Snippet.ChannelTitle + " (YouTube)",
			PlaybackMethod:     "youtube_iframe",
			AvailabilityStatus: avail,
			Downloadable:       false,
			Status:             "ready",
			Tags:               it.Snippet.Tags,
		}
		vidItem.IsShort = models.HasShortsMetadata(vidItem) && (dur == 0 || dur <= 180)
		out = append(out, vidItem)
	}
	return &SearchResponse{
		Videos:        out,
		NextPageToken: payload.NextPageToken,
		PrevPageToken: payload.PrevPageToken,
		TotalResults:  payload.PageInfo.TotalResults,
	}, nil
}

func mapYouTubeCategory(id string) string {
	switch id {
	case "10":
		return "Music"
	case "17":
		return "Sports"
	case "20":
		return "Gaming"
	case "24":
		return "Entertainment"
	case "25":
		return "News"
	case "27":
		return "Education"
	case "28":
		return "Science"
	default:
		return "Technology"
	}
}

var isoDurRe = regexp.MustCompile(`PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?`)

func parseISO8601Duration(s string) int {
	m := isoDurRe.FindStringSubmatch(s)
	if len(m) == 0 {
		return 0
	}
	h, _ := strconv.Atoi(m[1])
	min, _ := strconv.Atoi(m[2])
	sec, _ := strconv.Atoi(m[3])
	return h*3600 + min*60 + sec
}
