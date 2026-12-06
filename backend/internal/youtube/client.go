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
	ErrNotConfigured  = errors.New("youtube API key is not configured")
	ErrQuotaExceeded  = errors.New("youtube API quota exceeded; cooling down")
	ErrTimeout        = errors.New("youtube API request timed out")
	ErrAPIKeyRejected = errors.New("youtube API key was rejected or unauthorized")
	ErrInvalidRequest = errors.New("invalid youtube search query")
)

type SearchResponse struct {
	Videos        []models.Video
	Channels      []models.Channel
	NextPageToken string
	PrevPageToken string
	TotalResults  int64
}

type Client struct {
	apiKey            string
	apiBase           string
	http              *http.Client
	cache             *cache.Cache
	mu                sync.RWMutex
	quotaBlockedUntil time.Time
}

func NewClient(apiKey string, c *cache.Cache) *Client {
	return &Client{
		apiKey:  strings.TrimSpace(apiKey),
		apiBase: defaultAPIBase,
		http:    &http.Client{Timeout: 8 * time.Second},
		cache:   c,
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

func (c *Client) SetTimeout(d time.Duration) {
	if d > 0 {
		c.http.Timeout = d
	}
}

func (c *Client) doGet(ctx context.Context, endpoint string) ([]byte, error) {
	if c.isQuotaBlocked() {
		return nil, ErrQuotaExceeded
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, ErrInvalidRequest
	}
	resp, err := c.http.Do(req)
	if err != nil {
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			return nil, ErrTimeout
		}
		if errors.Is(err, context.Canceled) {
			return nil, context.Canceled
		}
		// Never return *url.Error directly because it embeds the query string containing key=...
		return nil, errors.New("youtube API transport error")
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, errors.New("failed reading youtube API response")
	}
	bodyStr := string(body)
	if resp.StatusCode == http.StatusTooManyRequests ||
		(resp.StatusCode == http.StatusForbidden && (strings.Contains(bodyStr, "quotaExceeded") || strings.Contains(bodyStr, "dailyLimitExceeded"))) {
		c.markQuotaBlocked()
		return nil, ErrQuotaExceeded
	}
	if resp.StatusCode == http.StatusForbidden && (strings.Contains(bodyStr, "keyInvalid") || strings.Contains(bodyStr, "accessNotConfigured") || strings.Contains(bodyStr, "ipRefererBlocked")) {
		return nil, ErrAPIKeyRejected
	}
	if resp.StatusCode == http.StatusBadRequest {
		return nil, ErrInvalidRequest
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("youtube api error (%d)", resp.StatusCode)
	}
	return body, nil
}

func (c *Client) SearchVideos(ctx context.Context, query string, maxResults int) ([]models.Video, error) {
	res, err := c.Search(ctx, query, "", "", maxResults)
	if err != nil {
		return nil, err
	}
	return res.Videos, nil
}

func (c *Client) Search(ctx context.Context, query, categoryID, pageToken string, maxResults int) (*SearchResponse, error) {
	if !c.Enabled() {
		return &SearchResponse{}, nil
	}
	query = strings.TrimSpace(query)
	if query == "" {
		return nil, ErrInvalidRequest
	}
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}
	cacheKey := fmt.Sprintf("yt:search:%s:%s:%s:%d", strings.ToLower(query), categoryID, pageToken, maxResults)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			res := cached.(SearchResponse)
			return &res, nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet")
	q.Set("type", "video,channel")
	q.Set("maxResults", strconv.Itoa(maxResults))
	q.Set("q", query)
	q.Set("key", c.apiKey)
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	if categoryID != "" {
		q.Set("videoCategoryId", categoryID)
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
				Kind      string `json:"kind"`
				VideoID   string `json:"videoId"`
				ChannelID string `json:"channelId"`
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
		}
	}

	var videos []models.Video
	if len(videoIDs) > 0 {
		videos, err = c.FetchVideosByIDs(ctx, videoIDs)
		if err != nil {
			return nil, err
		}
	}

	out := SearchResponse{
		Videos:        videos,
		Channels:      channels,
		NextPageToken: raw.NextPageToken,
		PrevPageToken: raw.PrevPageToken,
		TotalResults:  raw.PageInfo.TotalResults,
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, out, 10*time.Minute)
	}
	return &out, nil
}

func (c *Client) FetchPopular(ctx context.Context, maxResults int) ([]models.Video, error) {
	return c.FetchPopularByCategory(ctx, "", maxResults)
}

func (c *Client) FetchPopularByCategory(ctx context.Context, videoCategoryID string, maxResults int) ([]models.Video, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}
	cacheKey := fmt.Sprintf("yt:popular:%s:%d", videoCategoryID, maxResults)
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			return cached.([]models.Video), nil
		}
	}

	q := url.Values{}
	q.Set("part", "snippet,contentDetails,statistics")
	q.Set("chart", "mostPopular")
	q.Set("regionCode", "US")
	q.Set("maxResults", strconv.Itoa(maxResults))
	q.Set("key", c.apiKey)
	if videoCategoryID != "" {
		q.Set("videoCategoryId", videoCategoryID)
	}
	videos, err := c.fetchVideosEndpoint(ctx, c.apiBase+"/videos?"+q.Encode())
	if err != nil {
		return nil, err
	}
	if c.cache != nil {
		c.cache.Set(cacheKey, videos, 10*time.Minute)
	}
	return videos, nil
}

func (c *Client) FetchVideosByIDs(ctx context.Context, ids []string) ([]models.Video, error) {
	if !c.Enabled() || len(ids) == 0 {
		return nil, nil
	}
	q := url.Values{}
	q.Set("part", "snippet,contentDetails,statistics")
	q.Set("id", strings.Join(ids, ","))
	q.Set("key", c.apiKey)
	return c.fetchVideosEndpoint(ctx, c.apiBase+"/videos?"+q.Encode())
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
	if !c.Enabled() || ytChannelID == "" {
		return nil, nil
	}
	cacheKey := "yt:channel:" + ytChannelID
	if c.cache != nil {
		if cached, ok := c.cache.Get(cacheKey); ok {
			ch := cached.(models.Channel)
			return &ch, nil
		}
	}
	q := url.Values{}
	q.Set("part", "snippet,statistics,brandingSettings")
	q.Set("id", ytChannelID)
	q.Set("key", c.apiKey)
	body, err := c.doGet(ctx, c.apiBase+"/channels?"+q.Encode())
	if err != nil {
		return nil, err
	}
	var payload struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string `json:"title"`
				Description string `json:"description"`
				CustomURL   string `json:"customUrl"`
				Thumbnails  struct {
					High struct{ URL string } `json:"high"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			Statistics struct {
				SubscriberCount string `json:"subscriberCount"`
				VideoCount      string `json:"videoCount"`
			} `json:"statistics"`
			BrandingSettings struct {
				Image struct {
					BannerExternalURL string `json:"bannerExternalUrl"`
				} `json:"image"`
			} `json:"brandingSettings"`
		} `json:"items"`
	}
	if err := json.Unmarshal(body, &payload); err != nil || len(payload.Items) == 0 {
		return nil, err
	}
	it := payload.Items[0]
	subs, _ := strconv.ParseInt(it.Statistics.SubscriberCount, 10, 64)
	vids, _ := strconv.ParseInt(it.Statistics.VideoCount, 10, 64)
	ch := models.Channel{
		ID:               "yt_" + it.ID,
		SourceType:       models.SourceYouTube,
		SourceID:         it.ID,
		Name:             it.Snippet.Title,
		Handle:           it.Snippet.CustomURL,
		Description:      it.Snippet.Description,
		AvatarURL:        it.Snippet.Thumbnails.High.URL,
		BannerURL:        it.BrandingSettings.Image.BannerExternalURL,
		SubscribersCount: subs,
		VideosCount:      vids,
	}
	c.cache.Set(cacheKey, ch, 15*time.Minute)
	return &ch, nil
}

func (c *Client) fetchVideosEndpoint(ctx context.Context, endpoint string) ([]models.Video, error) {
	body, err := c.doGet(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	var payload struct {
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
				Duration string `json:"duration"`
			} `json:"contentDetails"`
			Statistics struct {
				ViewCount string `json:"viewCount"`
				LikeCount string `json:"likeCount"`
			} `json:"statistics"`
			Status struct {
				Embeddable bool `json:"embeddable"`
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
		out = append(out, models.Video{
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
			IsShort:            dur > 0 && dur <= 60,
			IsPublic:           true,
			EmbedURL:           fmt.Sprintf("https://www.youtube.com/embed/%s", it.ID),
			SourceURL:          fmt.Sprintf("https://www.youtube.com/watch?v=%s", it.ID),
			License:            "YouTube Standard / Creator License",
			Attribution:        it.Snippet.ChannelTitle + " (YouTube)",
			PlaybackMethod:     "youtube_iframe",
			AvailabilityStatus: "available",
			Downloadable:       false,
			Status:             "ready",
			Tags:               it.Snippet.Tags,
		})
	}
	return out, nil
}

func mapYouTubeCategory(id string) string {
	switch id {
	case "10":
		return "Music"
	case "20":
		return "Gaming"
	case "24":
		return "Entertainment"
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
