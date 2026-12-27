package metadata

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

const (
	MaxMetadataAttempts      = 3
	DefaultOEmbedConcurrency = 6
	DefaultCacheTTL          = 30 * 24 * time.Hour
	DefaultNegativeCacheTTL  = 24 * time.Hour
	DefaultRetryBackoffTTL   = 30 * time.Minute
)

var (
	ytIDPattern     = regexp.MustCompile(`^[A-Za-z0-9_-]{6,20}$`)
	ErrRateLimited  = errors.New("metadata provider rate limited")
	ErrNotFound     = errors.New("video unavailable or not found")
	ErrTempUpstream = errors.New("temporary metadata provider error")
)

// CacheStore is implemented by state.EphemeralStore and state.PostgresStore.
type CacheStore interface {
	GetMetadataCacheBatch(ctx context.Context, videoIDs []string) (map[string]models.TakeoutMetadataCacheEntry, error)
	PutMetadataCacheBatch(ctx context.Context, entries []models.TakeoutMetadataCacheEntry) error
}

// Config configures the YouTube metadata resolver.
type Config struct {
	YT            *youtube.Client
	IT            *innertube.Client
	Cache         CacheStore
	OEmbedBaseURL string
	HTTPClient    *http.Client
	Concurrency   int
}

// Resolver recovers real titles, channel names, channel URLs/IDs, thumbnails, durations,
// and availability for YouTube video IDs without fabricating missing information.
type Resolver struct {
	yt            *youtube.Client
	it            *innertube.Client
	cache         CacheStore
	oembedBaseURL string
	http          *http.Client
	concurrency   int
}

func NewResolver(cfg Config) *Resolver {
	base := strings.TrimRight(strings.TrimSpace(cfg.OEmbedBaseURL), "/")
	if base == "" {
		base = "https://www.youtube.com/oembed"
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{
			Timeout: 6 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        32,
				MaxIdleConnsPerHost: 16,
				IdleConnTimeout:     60 * time.Second,
			},
		}
	}
	conc := cfg.Concurrency
	if conc <= 0 || conc > 16 {
		conc = DefaultOEmbedConcurrency
	}
	return &Resolver{
		yt:            cfg.YT,
		it:            cfg.IT,
		cache:         cfg.Cache,
		oembedBaseURL: base,
		http:          client,
		concurrency:   conc,
	}
}

// NormalizeRawYouTubeID extracts and validates a raw YouTube video ID (without "yt_" prefix).
func NormalizeRawYouTubeID(id string) string {
	clean := strings.TrimPrefix(strings.TrimSpace(id), "yt_")
	if clean == "" || strings.HasPrefix(clean, "missing_") {
		return ""
	}
	if !ytIDPattern.MatchString(clean) {
		return ""
	}
	return clean
}

// ThumbnailCandidates returns ordered YouTube thumbnail fallback URLs for a valid raw video ID.
func ThumbnailCandidates(rawVideoID string) []string {
	clean := NormalizeRawYouTubeID(rawVideoID)
	if clean == "" {
		return nil
	}
	base := "https://i.ytimg.com/vi/" + clean + "/"
	return []string{
		base + "maxresdefault.jpg",
		base + "sddefault.jpg",
		base + "hqdefault.jpg",
		base + "mqdefault.jpg",
		base + "default.jpg",
	}
}

// DefaultThumbnailURL returns a reliable default thumbnail URL (hqdefault is broadly available).
func DefaultThumbnailURL(rawVideoID string) string {
	clean := NormalizeRawYouTubeID(rawVideoID)
	if clean == "" {
		return ""
	}
	return "https://i.ytimg.com/vi/" + clean + "/hqdefault.jpg"
}

// IsPlaceholderTitle reports whether a title is missing, bare "unavailable", a placeholder, or a raw URL.
func IsPlaceholderTitle(title string) bool {
	t := strings.TrimSpace(title)
	if t == "" {
		return true
	}
	lower := strings.ToLower(t)
	if lower == "unavailable" ||
		lower == "[unavailable video]" ||
		lower == "unavailable video" ||
		lower == "video unavailable" ||
		lower == "[deleted video]" ||
		lower == "deleted video" ||
		lower == "[private video]" ||
		lower == "private video" ||
		lower == "saved video" ||
		lower == "untitled video" ||
		strings.HasPrefix(lower, "watched a video that has been removed") ||
		strings.HasPrefix(lower, "https://www.youtube.com/") ||
		strings.HasPrefix(lower, "https://youtube.com/") ||
		strings.HasPrefix(lower, "https://m.youtube.com/") ||
		strings.HasPrefix(lower, "https://music.youtube.com/") ||
		strings.HasPrefix(lower, "https://youtu.be/") ||
		strings.HasPrefix(lower, "http://www.youtube.com/") ||
		strings.HasPrefix(lower, "http://youtube.com/") {
		return true
	}
	return false
}

// ResolveBatch resolves metadata for a slice of YouTube video IDs (raw or "yt_"-prefixed)
// using cache -> YouTube Data API v3 batch -> YouTube oEmbed -> optional InnerTube fallback.
// Returns entries keyed by normalized "yt_<rawID>".
func (r *Resolver) ResolveBatch(ctx context.Context, rawIDs []string) map[string]models.TakeoutMetadataCacheEntry {
	out := make(map[string]models.TakeoutMetadataCacheEntry, len(rawIDs))
	if r == nil || len(rawIDs) == 0 {
		return out
	}
	now := time.Now().UTC()
	seen := make(map[string]struct{}, len(rawIDs))
	normalizedRaw := make([]string, 0, len(rawIDs))
	prefixedIDs := make([]string, 0, len(rawIDs))
	for _, id := range rawIDs {
		raw := NormalizeRawYouTubeID(id)
		if raw == "" {
			continue
		}
		if _, dup := seen[raw]; dup {
			continue
		}
		seen[raw] = struct{}{}
		normalizedRaw = append(normalizedRaw, raw)
		prefixedIDs = append(prefixedIDs, "yt_"+raw)
	}
	if len(normalizedRaw) == 0 {
		return out
	}

	// 1. Check persistent metadata cache first
	cachedMap := make(map[string]models.TakeoutMetadataCacheEntry)
	if r.cache != nil {
		if cm, err := r.cache.GetMetadataCacheBatch(ctx, prefixedIDs); err == nil && cm != nil {
			cachedMap = cm
		}
	}

	needFetch := make([]string, 0, len(normalizedRaw))
	for _, raw := range normalizedRaw {
		vidKey := "yt_" + raw
		if c, ok := cachedMap[vidKey]; ok {
			stillFresh := c.ExpiresAt.IsZero() || c.ExpiresAt.After(now)
			if c.MetadataStatus == models.MetadataStatusResolved && stillFresh {
				out[vidKey] = c
				continue
			}
			if c.MetadataStatus == models.MetadataStatusUnavailable && stillFresh {
				out[vidKey] = c
				continue
			}
			if c.MetadataStatus == models.MetadataStatusFailed && (c.Attempts >= MaxMetadataAttempts || stillFresh) {
				out[vidKey] = c
				continue
			}
		}
		needFetch = append(needFetch, raw)
	}
	if len(needFetch) == 0 {
		return out
	}

	newCacheEntries := make([]models.TakeoutMetadataCacheEntry, 0, len(needFetch))
	remaining := make([]string, 0, len(needFetch))

	// 2. YouTube Data API v3 batch lookup (1 quota unit per 50 videos!)
	if r.yt != nil && r.yt.Enabled() && !r.yt.QuotaCooldownActive() {
		ytFound := make(map[string]models.Video, len(needFetch))
		ytBatchSucceeded := true
		for i := 0; i < len(needFetch); i += 50 {
			end := i + 50
			if end > len(needFetch) {
				end = len(needFetch)
			}
			chunk := needFetch[i:end]
			vids, err := r.yt.FetchVideosByIDs(ctx, chunk)
			if err != nil {
				ytBatchSucceeded = false
				remaining = append(remaining, needFetch[i:]...)
				break
			}
			for _, v := range vids {
				raw := NormalizeRawYouTubeID(v.SourceID)
				if raw == "" {
					raw = NormalizeRawYouTubeID(v.ID)
				}
				if raw != "" {
					ytFound[raw] = v
				}
			}
		}
		if ytBatchSucceeded {
			for _, raw := range needFetch {
				vidKey := "yt_" + raw
				if v, ok := ytFound[raw]; ok {
					thumb := strings.TrimSpace(v.ThumbnailURL)
					if thumb == "" {
						thumb = DefaultThumbnailURL(raw)
					}
					chURL := ""
					if rawCh := strings.TrimPrefix(strings.TrimSpace(v.ChannelID), "yt_"); rawCh != "" {
						chURL = "https://www.youtube.com/channel/" + rawCh
					}
					avail := "available"
					status := models.MetadataStatusResolved
					if v.AvailabilityStatus == "private" {
						avail = "private"
						status = models.MetadataStatusUnavailable
					}
					entry := models.TakeoutMetadataCacheEntry{
						VideoID:         vidKey,
						Title:           strings.TrimSpace(v.Title),
						ChannelName:     strings.TrimSpace(v.ChannelName),
						ChannelID:       strings.TrimSpace(v.ChannelID),
						ChannelURL:      chURL,
						ChannelAvatar:   strings.TrimSpace(v.ChannelAvatar),
						ThumbnailURL:    thumb,
						DurationSeconds: v.DurationSeconds,
						IsShort:         v.IsShort,
						Availability:    avail,
						MetadataStatus:  status,
						Provider:        "youtube_data_api",
						Attempts:        cachedMap[vidKey].Attempts + 1,
						ExpiresAt:       now.Add(DefaultCacheTTL),
						UpdatedAt:       now,
					}
					out[vidKey] = entry
					newCacheEntries = append(newCacheEntries, entry)
				} else {
					// Not returned by videos.list -> check oEmbed to confirm deleted/private vs temporary miss
					remaining = append(remaining, raw)
				}
			}
		} else {
			// Retain any videos fetched before failure; send the rest to oEmbed
			for raw, v := range ytFound {
				vidKey := "yt_" + raw
				thumb := strings.TrimSpace(v.ThumbnailURL)
				if thumb == "" {
					thumb = DefaultThumbnailURL(raw)
				}
				entry := models.TakeoutMetadataCacheEntry{
					VideoID:         vidKey,
					Title:           strings.TrimSpace(v.Title),
					ChannelName:     strings.TrimSpace(v.ChannelName),
					ChannelID:       strings.TrimSpace(v.ChannelID),
					ChannelAvatar:   strings.TrimSpace(v.ChannelAvatar),
					ThumbnailURL:    thumb,
					DurationSeconds: v.DurationSeconds,
					IsShort:         v.IsShort,
					Availability:    "available",
					MetadataStatus:  models.MetadataStatusResolved,
					Provider:        "youtube_data_api",
					Attempts:        cachedMap[vidKey].Attempts + 1,
					ExpiresAt:       now.Add(DefaultCacheTTL),
					UpdatedAt:       now,
				}
				out[vidKey] = entry
				newCacheEntries = append(newCacheEntries, entry)
			}
		}
	} else {
		remaining = needFetch
	}

	// Filter out any already resolved
	oembedTargets := make([]string, 0, len(remaining))
	for _, raw := range remaining {
		if _, ok := out["yt_"+raw]; !ok {
			oembedTargets = append(oembedTargets, raw)
		}
	}

	// 3. YouTube oEmbed fallback (no API key needed, bounded concurrency)
	if len(oembedTargets) > 0 {
		sem := make(chan struct{}, r.concurrency)
		var wg sync.WaitGroup
		var mu sync.Mutex
		for _, raw := range oembedTargets {
			if ctx.Err() != nil {
				break
			}
			wg.Add(1)
			go func(rawID string) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
					defer func() { <-sem }()
				case <-ctx.Done():
					return
				}
				vidKey := "yt_" + rawID
				prevAttempts := cachedMap[vidKey].Attempts
				entry, err := r.fetchOEmbed(ctx, rawID)
				if err == nil && entry != nil {
					entry.Attempts = prevAttempts + 1
					entry.ExpiresAt = now.Add(DefaultCacheTTL)
					entry.UpdatedAt = now
					mu.Lock()
					out[vidKey] = *entry
					newCacheEntries = append(newCacheEntries, *entry)
					mu.Unlock()
					return
				}
				if errors.Is(err, ErrNotFound) {
					// Confirm permanently unavailable (deleted/private/removed)
					miss := models.TakeoutMetadataCacheEntry{
						VideoID:        vidKey,
						Availability:   "unavailable",
						MetadataStatus: models.MetadataStatusUnavailable,
						Provider:       "youtube_oembed",
						Attempts:       prevAttempts + 1,
						LastError:      err.Error(),
						ExpiresAt:      now.Add(DefaultNegativeCacheTTL),
						UpdatedAt:      now,
					}
					mu.Lock()
					out[vidKey] = miss
					newCacheEntries = append(newCacheEntries, miss)
					mu.Unlock()
					return
				}
				// Retryable failure (429 / network / 5xx)
				errMsg := "metadata temporarily unavailable"
				if err != nil {
					errMsg = err.Error()
				}
				failEntry := models.TakeoutMetadataCacheEntry{
					VideoID:        vidKey,
					Availability:   "available",
					MetadataStatus: models.MetadataStatusFailed,
					Provider:       "youtube_oembed",
					Attempts:       prevAttempts + 1,
					LastError:      errMsg,
					ExpiresAt:      now.Add(DefaultRetryBackoffTTL),
					UpdatedAt:      now,
				}
				mu.Lock()
				out[vidKey] = failEntry
				newCacheEntries = append(newCacheEntries, failEntry)
				mu.Unlock()
			}(raw)
		}
		wg.Wait()
	}

	if r.cache != nil && len(newCacheEntries) > 0 {
		_ = r.cache.PutMetadataCacheBatch(ctx, newCacheEntries)
	}
	return out
}

func (r *Resolver) fetchOEmbed(ctx context.Context, rawID string) (*models.TakeoutMetadataCacheEntry, error) {
	q := url.Values{}
	q.Set("url", "https://www.youtube.com/watch?v="+rawID)
	q.Set("format", "json")
	endpoint := r.oembedBaseURL + "?" + q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "TubePlus/2.0 (+https://tubeplus-frontend.onrender.com)")
	req.Header.Set("Accept", "application/json")

	resp, err := r.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrTempUpstream, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, ErrNotFound
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, ErrRateLimited
	}
	if resp.StatusCode >= 500 {
		return nil, fmt.Errorf("%w: HTTP %d", ErrTempUpstream, resp.StatusCode)
	}
	if resp.StatusCode >= 400 {
		return nil, ErrNotFound
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return nil, fmt.Errorf("%w: read failed", ErrTempUpstream)
	}
	var payload struct {
		Title        string `json:"title"`
		AuthorName   string `json:"author_name"`
		AuthorURL    string `json:"author_url"`
		ThumbnailURL string `json:"thumbnail_url"`
		Height       int    `json:"height"`
		Width        int    `json:"width"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("%w: invalid oembed json", ErrTempUpstream)
	}
	title := strings.TrimSpace(payload.Title)
	if title == "" {
		return nil, ErrNotFound
	}
	thumb := strings.TrimSpace(payload.ThumbnailURL)
	if thumb == "" {
		thumb = DefaultThumbnailURL(rawID)
	}
	isShort := payload.Height > payload.Width && payload.Width > 0
	return &models.TakeoutMetadataCacheEntry{
		VideoID:        "yt_" + rawID,
		Title:          title,
		ChannelName:    strings.TrimSpace(payload.AuthorName),
		ChannelURL:     strings.TrimSpace(payload.AuthorURL),
		ThumbnailURL:   thumb,
		IsShort:        isShort,
		Availability:   "available",
		MetadataStatus: models.MetadataStatusResolved,
		Provider:       "youtube_oembed",
	}, nil
}

// ApplyMetadataToEntry updates missing or placeholder fields on a history entry using resolved
// metadata without ever overwriting valid original data or fabricating missing fields.
func ApplyMetadataToEntry(entry *models.ImportedWatchHistoryEntry, meta models.TakeoutMetadataCacheEntry) (recovered bool) {
	if entry == nil {
		return false
	}
	now := time.Now().UTC()
	entry.MetadataLastAttemptAt = &now
	entry.MetadataAttempts++
	entry.UpdatedAt = now

	if meta.MetadataStatus == models.MetadataStatusResolved {
		if IsPlaceholderTitle(entry.Title) && strings.TrimSpace(meta.Title) != "" {
			if entry.OriginalTitle == "" {
				entry.OriginalTitle = entry.Title
			}
			entry.Title = strings.TrimSpace(meta.Title)
			recovered = true
		} else if strings.TrimSpace(meta.Title) != "" && entry.OriginalTitle == "" && entry.Title != meta.Title {
			entry.OriginalTitle = entry.Title
		}
		if strings.TrimSpace(entry.ChannelName) == "" && strings.TrimSpace(meta.ChannelName) != "" {
			entry.ChannelName = strings.TrimSpace(meta.ChannelName)
			recovered = true
		}
		if strings.TrimSpace(entry.ChannelID) == "" && strings.TrimSpace(meta.ChannelID) != "" {
			entry.ChannelID = strings.TrimSpace(meta.ChannelID)
		}
		if strings.TrimSpace(entry.ChannelURL) == "" && strings.TrimSpace(meta.ChannelURL) != "" {
			entry.ChannelURL = strings.TrimSpace(meta.ChannelURL)
		}
		if strings.TrimSpace(entry.ChannelAvatar) == "" && strings.TrimSpace(meta.ChannelAvatar) != "" {
			entry.ChannelAvatar = strings.TrimSpace(meta.ChannelAvatar)
		}
		if strings.TrimSpace(entry.ThumbnailURL) == "" && strings.TrimSpace(meta.ThumbnailURL) != "" {
			entry.ThumbnailURL = strings.TrimSpace(meta.ThumbnailURL)
			recovered = true
		}
		if entry.DurationSeconds == 0 && meta.DurationSeconds > 0 {
			entry.DurationSeconds = meta.DurationSeconds
		}
		if !entry.IsShort && meta.IsShort {
			entry.IsShort = true
		}
		entry.Availability = "available"
		entry.MetadataStatus = models.MetadataStatusResolved
		entry.MetadataError = ""
		return recovered
	}

	if meta.MetadataStatus == models.MetadataStatusUnavailable {
		// Preserve original Takeout title/URL/channel/timestamp! Never replace title with "unavailable".
		if meta.Availability == "private" {
			entry.Availability = "private"
		} else if entry.Availability != "deleted" && entry.Availability != "private" {
			entry.Availability = "unavailable"
		}
		entry.MetadataStatus = models.MetadataStatusUnavailable
		entry.MetadataError = meta.LastError
		return false
	}

	if meta.MetadataStatus == models.MetadataStatusFailed {
		// Never downgrade an already-resolved entry with real title & channel when a transient error occurs
		if entry.MetadataStatus == models.MetadataStatusResolved && !IsPlaceholderTitle(entry.Title) && strings.TrimSpace(entry.ChannelName) != "" {
			return false
		}
		entry.MetadataStatus = models.MetadataStatusFailed
		entry.MetadataError = meta.LastError
		return false
	}

	entry.MetadataStatus = models.MetadataStatusFailed
	entry.MetadataError = meta.LastError
	return false
}
