package peertube

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type Client struct {
	instances []string
	http      *http.Client
	cache     *cache.Cache
}

func NewClient(instances []string, c *cache.Cache) *Client {
	return &Client{
		instances: instances,
		http:      &http.Client{Timeout: 6 * time.Second},
		cache:     c,
	}
}

func (c *Client) Enabled() bool {
	return len(c.instances) > 0
}

func (c *Client) FetchTrending(ctx context.Context, limit int) ([]models.Video, error) {
	if len(c.instances) == 0 {
		return nil, nil
	}
	if limit <= 0 || limit > 24 {
		limit = 12
	}
	cacheKey := fmt.Sprintf("pt:trending:%d", limit)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	var all []models.Video
	perInstance := limit / len(c.instances)
	if perInstance < 4 {
		perInstance = 4
	}
	for _, base := range c.instances {
		endpoint := fmt.Sprintf("%s/api/v1/videos?sort=-trending&count=%d&nsfw=false", base, perInstance)
		vids, err := c.fetchList(ctx, base, endpoint)
		if err == nil {
			all = append(all, vids...)
		}
		if len(all) >= limit {
			break
		}
	}
	if len(all) > 0 {
		c.cache.Set(cacheKey, all, 5*time.Minute)
	}
	return all, nil
}

func (c *Client) SearchVideos(ctx context.Context, query string, limit int) ([]models.Video, error) {
	if len(c.instances) == 0 || strings.TrimSpace(query) == "" {
		return nil, nil
	}
	if limit <= 0 || limit > 24 {
		limit = 12
	}
	cacheKey := fmt.Sprintf("pt:search:%s:%d", strings.ToLower(query), limit)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	var all []models.Video
	for _, base := range c.instances {
		endpoint := fmt.Sprintf("%s/api/v1/search/videos?search=%s&count=%d&nsfw=false",
			base, url.QueryEscape(query), limit)
		vids, err := c.fetchList(ctx, base, endpoint)
		if err == nil {
			all = append(all, vids...)
		}
		if len(all) >= limit {
			break
		}
	}
	if len(all) > 0 {
		c.cache.Set(cacheKey, all, 5*time.Minute)
	}
	return all, nil
}

func (c *Client) FetchVideoDetail(ctx context.Context, instanceBase, uuid string) (*models.Video, error) {
	endpoint := fmt.Sprintf("%s/api/v1/videos/%s", strings.TrimRight(instanceBase, "/"), url.PathEscape(uuid))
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
		return nil, fmt.Errorf("peertube detail status: %d", resp.StatusCode)
	}
	var raw ptVideo
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}
	v := mapPTVideo(instanceBase, raw)
	return &v, nil
}

// FetchVideoByCompositeID resolves a cold pt_<host_underscored>_<uuid> ID from configured instances.
func (c *Client) FetchVideoByCompositeID(ctx context.Context, compositeID string) (*models.Video, error) {
	if !c.Enabled() || !strings.HasPrefix(compositeID, "pt_") {
		return nil, fmt.Errorf("invalid peertube composite id")
	}
	rest := strings.TrimPrefix(compositeID, "pt_")
	for _, base := range c.instances {
		host := strings.TrimPrefix(strings.TrimPrefix(base, "https://"), "http://")
		prefix := strings.ReplaceAll(host, ".", "_") + "_"
		if strings.HasPrefix(rest, prefix) {
			vidUUID := strings.TrimPrefix(rest, prefix)
			if vidUUID != "" {
				return c.FetchVideoDetail(ctx, base, vidUUID)
			}
		}
	}
	return nil, fmt.Errorf("peertube instance not found for %s", compositeID)
}

func (c *Client) fetchList(ctx context.Context, instanceBase, endpoint string) ([]models.Video, error) {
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
		return nil, fmt.Errorf("peertube status: %d", resp.StatusCode)
	}
	var payload struct {
		Data []ptVideo `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	out := make([]models.Video, 0, len(payload.Data))
	for _, item := range payload.Data {
		out = append(out, mapPTVideo(instanceBase, item))
	}
	return out, nil
}

type ptVideo struct {
	UUID          string `json:"uuid"`
	ShortUUID     string `json:"shortUUID"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	ThumbnailPath string `json:"thumbnailPath"`
	PreviewPath   string `json:"previewPath"`
	Duration      int    `json:"duration"`
	Views         int64  `json:"views"`
	Likes         int64  `json:"likes"`
	PublishedAt   string `json:"publishedAt"`
	EmbedPath     string `json:"embedPath"`
	Category      struct {
		Label string `json:"label"`
	} `json:"category"`
	Channel struct {
		Name    string `json:"name"`
		URL     string `json:"url"`
		Avatars []struct {
			Path string `json:"path"`
		} `json:"avatars"`
		Avatar struct {
			Path string `json:"path"`
		} `json:"avatar"`
	} `json:"channel"`
	Files []struct {
		FileURL string `json:"fileUrl"`
	} `json:"files"`
	StreamingPlaylists []struct {
		PlaylistURL string `json:"playlistUrl"`
		Files       []struct {
			FileURL string `json:"fileUrl"`
		} `json:"files"`
	} `json:"streamingPlaylists"`
	Tags []string `json:"tags"`
}

func mapPTVideo(base string, item ptVideo) models.Video {
	base = strings.TrimRight(base, "/")
	thumb := item.PreviewPath
	if thumb == "" {
		thumb = item.ThumbnailPath
	}
	if thumb != "" && strings.HasPrefix(thumb, "/") {
		thumb = base + thumb
	}
	avatarPath := item.Channel.Avatar.Path
	if avatarPath == "" && len(item.Channel.Avatars) > 0 {
		avatarPath = item.Channel.Avatars[0].Path
	}
	if avatarPath != "" && strings.HasPrefix(avatarPath, "/") {
		avatarPath = base + avatarPath
	}

	var hlsURL, mp4URL string
	if len(item.StreamingPlaylists) > 0 {
		hlsURL = item.StreamingPlaylists[0].PlaylistURL
		if len(item.StreamingPlaylists[0].Files) > 0 {
			mp4URL = item.StreamingPlaylists[0].Files[0].FileURL
		}
	}
	if mp4URL == "" && len(item.Files) > 0 {
		mp4URL = item.Files[0].FileURL
	}

	pub, _ := time.Parse(time.RFC3339, item.PublishedAt)
	if pub.IsZero() {
		pub = time.Now().UTC()
	}

	host := strings.TrimPrefix(strings.TrimPrefix(base, "https://"), "http://")
	id := fmt.Sprintf("pt_%s_%s", strings.ReplaceAll(host, ".", "_"), item.UUID)
	chID := fmt.Sprintf("ptch_%s_%s", strings.ReplaceAll(host, ".", "_"), sanitizeHandle(item.Channel.Name))

	cat := item.Category.Label
	if cat == "" {
		cat = "Technology"
	}

	return models.Video{
		ID:                 id,
		SourceType:         models.SourcePeerTube,
		SourceID:           base + "|" + item.UUID,
		Title:              item.Name,
		Description:        item.Description,
		ThumbnailURL:       thumb,
		DurationSeconds:    item.Duration,
		ViewsCount:         item.Views,
		LikesCount:         item.Likes,
		PublishedAt:        pub,
		ChannelID:          chID,
		ChannelName:        item.Channel.Name,
		ChannelAvatar:      avatarPath,
		ChannelHandle:      "@" + sanitizeHandle(item.Channel.Name) + "@" + host,
		Category:           cat,
		IsShort:            item.Duration > 0 && item.Duration <= 60,
		IsPublic:           true,
		HLSURL:             hlsURL,
		MP4URL:             mp4URL,
		StreamURL:          mp4URL,
		EmbedURL:           base + item.EmbedPath,
		SourceURL:          base + "/w/" + item.ShortUUID,
		License:            "PeerTube / Federated Creator License",
		Attribution:        item.Channel.Name + " (" + host + ")",
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
		Downloadable:       mp4URL != "",
		Status:             "ready",
		Tags:               item.Tags,
	}
}

func sanitizeHandle(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = strings.ReplaceAll(s, " ", "_")
	if s == "" {
		return "peertube_channel"
	}
	return s
}
