package sources

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

// ArchiveClient queries the documented Internet Archive Advanced Search & Metadata APIs
// and strictly checks licenseurl permissions before exposing items.
type ArchiveClient struct {
	enabled bool
	baseURL string
	http    *http.Client
	cache   *cache.Cache
}

func NewArchiveClient(enabled bool, c *cache.Cache) *ArchiveClient {
	return &ArchiveClient{
		enabled: enabled,
		baseURL: "https://archive.org",
		http:    &http.Client{Timeout: 8 * time.Second},
		cache:   c,
	}
}

func (c *ArchiveClient) SetBaseURL(u string) { c.baseURL = strings.TrimRight(u, "/") }
func (c *ArchiveClient) Enabled() bool       { return c.enabled }

func (c *ArchiveClient) SearchVideos(ctx context.Context, query string, limit int) ([]models.Video, error) {
	if !c.enabled {
		return nil, nil
	}
	if limit <= 0 || limit > 15 {
		limit = 8
	}
	cacheKey := fmt.Sprintf("ia:search:%s:%d", strings.ToLower(query), limit)
	if cached, ok := c.cache.Get(cacheKey); ok {
		return cached.([]models.Video), nil
	}

	searchExpr := "mediatype:(movies) AND (licenseurl:(*creativecommons.org*) OR licenseurl:(*publicdomain*))"
	if strings.TrimSpace(query) != "" {
		searchExpr = fmt.Sprintf("(%s) AND %s", query, searchExpr)
	}

	q := url.Values{}
	q.Set("q", searchExpr)
	q.Set("fl[]", "identifier,title,description,creator,publicdate,downloads,licenseurl")
	q.Set("sort[]", "downloads desc")
	q.Set("rows", strconv.Itoa(limit))
	q.Set("page", "1")
	q.Set("output", "json")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/advancedsearch.php?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("internet archive search status %d", resp.StatusCode)
	}

	var payload struct {
		Response struct {
			Docs []struct {
				Identifier  string `json:"identifier"`
				Title       any    `json:"title"`
				Description any    `json:"description"`
				Creator     any    `json:"creator"`
				PublicDate  string `json:"publicdate"`
				Downloads   int64  `json:"downloads"`
				LicenseURL  string `json:"licenseurl"`
			} `json:"docs"`
		} `json:"response"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	var out []models.Video
	for _, doc := range payload.Response.Docs {
		if doc.Identifier == "" || !IsPermittedOpenLicense(doc.LicenseURL, "") {
			continue
		}
		v, err := c.FetchItem(ctx, doc.Identifier)
		if err == nil && v != nil {
			out = append(out, *v)
		}
	}
	if len(out) > 0 {
		c.cache.Set(cacheKey, out, 15*time.Minute)
	}
	return out, nil
}

func (c *ArchiveClient) FetchItem(ctx context.Context, identifier string) (*models.Video, error) {
	if !c.enabled || identifier == "" {
		return nil, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/metadata/"+url.PathEscape(identifier), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("archive metadata status %d", resp.StatusCode)
	}

	var meta struct {
		Metadata struct {
			Identifier  string `json:"identifier"`
			Title       any    `json:"title"`
			Description any    `json:"description"`
			Creator     any    `json:"creator"`
			LicenseURL  string `json:"licenseurl"`
			PublicDate  string `json:"publicdate"`
		} `json:"metadata"`
		Files []struct {
			Name   string `json:"name"`
			Format string `json:"format"`
			Length string `json:"length"`
		} `json:"files"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&meta); err != nil {
		return nil, err
	}

	if !IsPermittedOpenLicense(meta.Metadata.LicenseURL, "") {
		return nil, fmt.Errorf("archive item %s lacks verified open license", identifier)
	}

	var mp4File, fallbackWebm string
	var durSec, webmDur int
	for _, f := range meta.Files {
		lower := strings.ToLower(f.Name)
		if strings.HasSuffix(lower, ".mp4") && mp4File == "" {
			mp4File = f.Name
			if d, err := strconv.ParseFloat(f.Length, 64); err == nil {
				durSec = int(d)
			}
		} else if strings.HasSuffix(lower, ".webm") && fallbackWebm == "" {
			fallbackWebm = f.Name
			if d, err := strconv.ParseFloat(f.Length, 64); err == nil {
				webmDur = int(d)
			}
		}
	}
	if mp4File == "" {
		mp4File = fallbackWebm
		durSec = webmDur
	}
	if mp4File == "" {
		return nil, fmt.Errorf("no HTML5 playable video file found for archive item %s", identifier)
	}

	title := firstString(meta.Metadata.Title)
	if title == "" {
		title = identifier
	}
	creator := firstString(meta.Metadata.Creator)
	if creator == "" {
		creator = "Internet Archive Contributor"
	}
	pub, _ := time.Parse("2006-01-02T15:04:05Z", meta.Metadata.PublicDate)
	if pub.IsZero() {
		pub = time.Now().UTC()
	}

	streamURL := fmt.Sprintf("%s/download/%s/%s", c.baseURL, url.PathEscape(identifier), escapeArchiveFilePath(mp4File))
	return &models.Video{
		ID:                 "ia_" + identifier,
		SourceType:         models.SourceArchive,
		SourceID:           identifier,
		Title:              title,
		Description:        firstString(meta.Metadata.Description),
		ThumbnailURL:       fmt.Sprintf("%s/services/img/%s", c.baseURL, url.PathEscape(identifier)),
		DurationSeconds:    durSec,
		PublishedAt:        pub,
		ChannelID:          "iach_" + sanitizeID(creator),
		ChannelName:        creator,
		ChannelHandle:      "@archive_" + sanitizeID(creator),
		Category:           "Documentary",
		IsPublic:           true,
		MP4URL:             streamURL,
		StreamURL:          streamURL,
		SourceURL:          fmt.Sprintf("%s/details/%s", c.baseURL, url.PathEscape(identifier)),
		License:            LicenseLabelFromURL(meta.Metadata.LicenseURL),
		LicenseURL:         meta.Metadata.LicenseURL,
		Attribution:        creator + " via Internet Archive",
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
		Downloadable:       true,
		Status:             "ready",
		Tags:               []string{"internet-archive", "open-license"},
	}, nil
}

// IsPermittedOpenLicense verifies explicit Creative Commons or Public Domain rights before ingestion.
func IsPermittedOpenLicense(licenseURL, shortName string) bool {
	combined := strings.ToLower(licenseURL + " " + shortName)
	return strings.Contains(combined, "creativecommons.org/licenses/") ||
		strings.Contains(combined, "creativecommons.org/publicdomain/") ||
		strings.Contains(combined, "publicdomain") ||
		strings.Contains(combined, "public domain") ||
		strings.Contains(combined, "cc-by") ||
		strings.Contains(combined, "cc by") ||
		strings.Contains(combined, "cc0")
}

func LicenseLabelFromURL(u string) string {
	l := strings.ToLower(u)
	switch {
	case strings.Contains(l, "publicdomain/zero") || strings.Contains(l, "cc0"):
		return "CC0 1.0 Public Domain"
	case strings.Contains(l, "publicdomain"):
		return "Public Domain"
	case strings.Contains(l, "by-sa"):
		return "Creative Commons Attribution-ShareAlike"
	case strings.Contains(l, "by-nc"):
		return "Creative Commons BY-NC"
	case strings.Contains(l, "creativecommons.org/licenses/by"):
		return "Creative Commons Attribution"
	default:
		return u
	}
}

func firstString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		if len(t) > 0 {
			if s, ok := t[0].(string); ok {
				return s
			}
		}
	}
	return ""
}

func sanitizeID(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
		if b.Len() >= 32 {
			break
		}
	}
	if b.Len() == 0 {
		return "open_creator"
	}
	return b.String()
}

func escapeArchiveFilePath(p string) string {
	parts := strings.Split(p, "/")
	for i, part := range parts {
		parts[i] = url.PathEscape(part)
	}
	return strings.Join(parts, "/")
}
