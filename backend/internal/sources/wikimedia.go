package sources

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

// WikimediaClient queries the documented MediaWiki API on Wikimedia Commons
// and verifies explicit open license metadata before admitting videos.
type WikimediaClient struct {
	enabled bool
	baseURL string
	http    *http.Client
	cache   *cache.Cache
}

func NewWikimediaClient(enabled bool, c *cache.Cache) *WikimediaClient {
	return &WikimediaClient{
		enabled: enabled,
		baseURL: "https://commons.wikimedia.org/w/api.php",
		http:    &http.Client{Timeout: 8 * time.Second},
		cache:   c,
	}
}

func (c *WikimediaClient) SetBaseURL(u string) { c.baseURL = u }
func (c *WikimediaClient) Enabled() bool       { return c.enabled }

func (c *WikimediaClient) SearchVideos(ctx context.Context, query string, limit int) ([]models.Video, error) {
	if !c.enabled {
		return nil, nil
	}
	if limit <= 0 || limit > 15 {
		limit = 8
	}
	if strings.TrimSpace(query) == "" {
		query = "science nature documentary"
	}
	cacheKey := fmt.Sprintf("wm:search:%s:%d", strings.ToLower(query), limit)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	q := url.Values{}
	q.Set("action", "query")
	q.Set("generator", "search")
	q.Set("gsrnamespace", "6")
	q.Set("gsrsearch", "filetype:video "+query)
	q.Set("gsrlimit", strconv.Itoa(limit))
	q.Set("prop", "imageinfo")
	q.Set("iiprop", "url|size|mime|extmetadata|timestamp")
	q.Set("iiurlwidth", "640")
	q.Set("format", "json")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "TubePlus/1.0 (https://github.com/vishwamr08/tubeplus)")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("wikimedia api status %d", resp.StatusCode)
	}

	var payload struct {
		Query struct {
			Pages map[string]struct {
				PageID    int64  `json:"pageid"`
				Title     string `json:"title"`
				ImageInfo []struct {
					URL         string  `json:"url"`
					ThumbURL    string  `json:"thumburl"`
					DescURL     string  `json:"descriptionurl"`
					Mime        string  `json:"mime"`
					Duration    float64 `json:"duration"`
					Timestamp   string  `json:"timestamp"`
					ExtMetadata struct {
						LicenseShortName struct{ Value string } `json:"LicenseShortName"`
						LicenseURL       struct{ Value string } `json:"LicenseUrl"`
						Artist           struct{ Value string } `json:"Artist"`
						ImageDescription struct{ Value string } `json:"ImageDescription"`
					} `json:"extmetadata"`
				} `json:"imageinfo"`
			} `json:"pages"`
		} `json:"query"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	var out []models.Video
	for _, p := range payload.Query.Pages {
		if len(p.ImageInfo) == 0 {
			continue
		}
		info := p.ImageInfo[0]
		if !strings.HasPrefix(info.Mime, "video/") {
			continue
		}
		licName := stripHTML(info.ExtMetadata.LicenseShortName.Value)
		licURL := strings.TrimSpace(info.ExtMetadata.LicenseURL.Value)
		if !IsPermittedOpenLicense(licURL, licName) {
			continue
		}
		artist := stripHTML(info.ExtMetadata.Artist.Value)
		if artist == "" {
			artist = "Wikimedia Commons Contributor"
		}
		cleanTitle := strings.TrimPrefix(p.Title, "File:")
		cleanTitle = strings.TrimSuffix(cleanTitle, ".webm")
		cleanTitle = strings.TrimSuffix(cleanTitle, ".ogv")
		cleanTitle = strings.TrimSuffix(cleanTitle, ".mp4")
		cleanTitle = strings.ReplaceAll(cleanTitle, "_", " ")

		pub, _ := time.Parse(time.RFC3339, info.Timestamp)
		if pub.IsZero() {
			pub = time.Now().UTC()
		}

		out = append(out, models.Video{
			ID:                 fmt.Sprintf("wm_%d", p.PageID),
			SourceType:         models.SourceWikimedia,
			SourceID:           strconv.FormatInt(p.PageID, 10),
			Title:              cleanTitle,
			Description:        stripHTML(info.ExtMetadata.ImageDescription.Value),
			ThumbnailURL:       info.ThumbURL,
			DurationSeconds:    int(info.Duration),
			PublishedAt:        pub,
			ChannelID:          "wmch_" + sanitizeID(artist),
			ChannelName:        artist,
			ChannelHandle:      "@commons_" + sanitizeID(artist),
			Category:           "Education",
			IsPublic:           true,
			MP4URL:             info.URL,
			StreamURL:          info.URL,
			SourceURL:          info.DescURL,
			License:            licName,
			LicenseURL:         licURL,
			Attribution:        artist + " via Wikimedia Commons",
			PlaybackMethod:     "html5",
			AvailabilityStatus: "available",
			Downloadable:       true,
			Status:             "ready",
			Tags:               []string{"wikimedia-commons", "open-license"},
		})
	}
	if len(out) > 0 {
		c.cache.Set(cacheKey, out, 15*time.Minute)
	}
	return out, nil
}

var htmlTagRe = regexp.MustCompile(`<[^>]*>`)

func stripHTML(s string) string {
	return strings.TrimSpace(htmlTagRe.ReplaceAllString(s, ""))
}
