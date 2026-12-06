package youtube

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const apiBase = "https://www.googleapis.com/youtube/v3"

type Client struct {
	apiKey string
	http   *http.Client
	cache  *cache.Cache
}

func NewClient(apiKey string, c *cache.Cache) *Client {
	return &Client{
		apiKey: strings.TrimSpace(apiKey),
		http:   &http.Client{Timeout: 8 * time.Second},
		cache:  c,
	}
}

func (c *Client) Enabled() bool {
	return c.apiKey != ""
}

func (c *Client) SearchVideos(ctx context.Context, query string, maxResults int) ([]models.Video, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}
	cacheKey := fmt.Sprintf("yt:search:%s:%d", strings.ToLower(query), maxResults)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	u := fmt.Sprintf("%s/search?part=snippet&type=video&maxResults=%d&q=%s&key=%s",
		apiBase, maxResults, url.QueryEscape(query), url.QueryEscape(c.apiKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("youtube search error: %d", resp.StatusCode)
	}

	var searchResp struct {
		Items []struct {
			ID struct {
				VideoID string `json:"videoId"`
			} `json:"id"`
			Snippet struct {
				Title        string `json:"title"`
				Description  string `json:"description"`
				ChannelID    string `json:"channelId"`
				ChannelTitle string `json:"channelTitle"`
				PublishedAt  string `json:"publishedAt"`
				Thumbnails   struct {
					High   struct{ URL string } `json:"high"`
					Medium struct{ URL string } `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&searchResp); err != nil {
		return nil, err
	}

	ids := make([]string, 0, len(searchResp.Items))
	for _, it := range searchResp.Items {
		if it.ID.VideoID != "" {
			ids = append(ids, it.ID.VideoID)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}

	videos, err := c.FetchVideosByIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	c.cache.Set(cacheKey, videos, 10*time.Minute)
	return videos, nil
}

func (c *Client) FetchPopular(ctx context.Context, maxResults int) ([]models.Video, error) {
	if !c.Enabled() {
		return nil, nil
	}
	if maxResults <= 0 || maxResults > 25 {
		maxResults = 12
	}
	cacheKey := fmt.Sprintf("yt:popular:%d", maxResults)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	u := fmt.Sprintf("%s/videos?part=snippet,contentDetails,statistics&chart=mostPopular&regionCode=US&maxResults=%d&key=%s",
		apiBase, maxResults, url.QueryEscape(c.apiKey))
	videos, err := c.fetchVideosEndpoint(ctx, u)
	if err != nil {
		return nil, err
	}
	c.cache.Set(cacheKey, videos, 10*time.Minute)
	return videos, nil
}

func (c *Client) FetchVideosByIDs(ctx context.Context, ids []string) ([]models.Video, error) {
	if !c.Enabled() || len(ids) == 0 {
		return nil, nil
	}
	u := fmt.Sprintf("%s/videos?part=snippet,contentDetails,statistics&id=%s&key=%s",
		apiBase, url.QueryEscape(strings.Join(ids, ",")), url.QueryEscape(c.apiKey))
	return c.fetchVideosEndpoint(ctx, u)
}

func (c *Client) FetchChannel(ctx context.Context, ytChannelID string) (*models.Channel, error) {
	if !c.Enabled() || ytChannelID == "" {
		return nil, nil
	}
	cacheKey := "yt:channel:" + ytChannelID
	if cached, ok := c.cache.Get(cacheKey); ok {
		ch := cached.(models.Channel)
		return &ch, nil
	}
	u := fmt.Sprintf("%s/channels?part=snippet,statistics,brandingSettings&id=%s&key=%s",
		apiBase, url.QueryEscape(ytChannelID), url.QueryEscape(c.apiKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("youtube channel error: %d", resp.StatusCode)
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
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil || len(payload.Items) == 0 {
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
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("youtube videos api status: %d", resp.StatusCode)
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
				Tags         []string `json:"tags"`
				Thumbnails   struct {
					Maxres struct{ URL string } `json:"maxres"`
					High   struct{ URL string } `json:"high"`
					Medium struct{ URL string } `json:"medium"`
				} `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				Duration string `json:"duration"`
			} `json:"contentDetails"`
			Statistics struct {
				ViewCount string `json:"viewCount"`
				LikeCount string `json:"likeCount"`
			} `json:"statistics"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	out := make([]models.Video, 0, len(payload.Items))
	for _, it := range payload.Items {
		thumb := it.Snippet.Thumbnails.High.URL
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Medium.URL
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
			ID:              "yt_" + it.ID,
			SourceType:      models.SourceYouTube,
			SourceID:        it.ID,
			Title:           it.Snippet.Title,
			Description:     it.Snippet.Description,
			ThumbnailURL:    thumb,
			DurationSeconds: dur,
			ViewsCount:      views,
			LikesCount:      likes,
			PublishedAt:     pub,
			ChannelID:       "yt_" + it.Snippet.ChannelID,
			ChannelName:     it.Snippet.ChannelTitle,
			Category:        "Technology",
			IsShort:         dur > 0 && dur <= 60,
			IsPublic:        true,
			EmbedURL:        fmt.Sprintf("https://www.youtube.com/embed/%s", it.ID),
			Downloadable:    false,
			Status:          "ready",
			Tags:            it.Snippet.Tags,
		})
	}
	return out, nil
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
