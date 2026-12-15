package innertube

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

var (
	ErrDisabled    = errors.New("innertube discovery bridge is disabled")
	ErrUnavailable = errors.New("innertube discovery bridge is unavailable")
	ErrRateLimited = errors.New("innertube bridge rate limit reached; try again shortly")
)

type Config struct {
	Enabled    bool
	BaseURL    string
	ScriptPath string
	Port       string
	Cache      *cache.Cache
	Logger     *slog.Logger
}

type SearchRequest struct {
	Query             string `json:"query,omitempty"`
	Type              string `json:"type,omitempty"`
	Sort              string `json:"sort,omitempty"`
	Duration          string `json:"duration,omitempty"`
	UploadDate        string `json:"uploadDate,omitempty"`
	ContinuationToken string `json:"continuationToken,omitempty"`
}

type SearchResponse struct {
	Videos        []models.Video    `json:"videos"`
	Channels      []models.Channel  `json:"channels"`
	Playlists     []models.Playlist `json:"playlists"`
	NextPageToken string            `json:"nextPageToken"`
}

type ChannelResponse struct {
	Channel       *models.Channel   `json:"channel"`
	Videos        []models.Video    `json:"videos"`
	Playlists     []models.Playlist `json:"playlists,omitempty"`
	NextPageToken string            `json:"nextPageToken"`
}

type PlaylistResponse struct {
	Playlist      *models.Playlist `json:"playlist"`
	Videos        []models.Video   `json:"videos"`
	NextPageToken string           `json:"nextPageToken"`
}

type RelatedResponse struct {
	Videos        []models.Video `json:"videos"`
	NextPageToken string         `json:"nextPageToken"`
}

type SuggestionsResponse struct {
	Items []string `json:"items"`
}

type inflightEntry struct {
	done chan struct{}
	body []byte
	err  error
}

// Client communicates with the local Node youtubei.js discovery bridge.
// It is used exclusively for public discovery, search, channel/playlist listings,
// and continuation metadata — never for circumventing playback or stream controls.
type Client struct {
	enabled    bool
	baseURL    string
	scriptPath string
	port       string
	http       *http.Client
	cache      *cache.Cache
	logger     *slog.Logger

	mu          sync.Mutex
	cmd         *exec.Cmd
	stopping    bool
	inflight    map[string]*inflightEntry
	reqWindowAt time.Time
	reqCount    int
}

func NewClient(cfg Config) *Client {
	port := strings.TrimSpace(cfg.Port)
	if port == "" {
		port = "18765"
	}
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	scriptPath := strings.TrimSpace(cfg.ScriptPath)
	if scriptPath == "" {
		for _, candidate := range []string{"./innertube/server.mjs", "./backend/innertube/server.mjs", "../innertube/server.mjs"} {
			if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
				if abs, err := filepath.Abs(candidate); err == nil {
					scriptPath = abs
					break
				}
			}
		}
	}

	c := &Client{
		enabled:    cfg.Enabled,
		baseURL:    baseURL,
		scriptPath: scriptPath,
		port:       port,
		http: &http.Client{
			Timeout: 12 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        32,
				MaxIdleConnsPerHost: 16,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		cache:    cfg.Cache,
		logger:   cfg.Logger,
		inflight: make(map[string]*inflightEntry),
	}

	if c.enabled && c.baseURL == "" && c.scriptPath != "" {
		if _, err := exec.LookPath("node"); err == nil {
			c.baseURL = "http://127.0.0.1:" + c.port
			if err := c.startProcessLocked(); err != nil && c.logger != nil {
				c.logger.Warn("innertube_bridge_start_failed", "error", err)
			}
		} else {
			c.enabled = false
			if c.logger != nil {
				c.logger.Info("innertube_disabled_no_node")
			}
		}
	} else if c.baseURL == "" {
		c.enabled = false
	}

	return c
}

func NewClientWithBaseURL(baseURL string, c *cache.Cache, logger *slog.Logger) *Client {
	return NewClient(Config{
		Enabled: true,
		BaseURL: baseURL,
		Cache:   c,
		Logger:  logger,
	})
}

func (c *Client) Enabled() bool {
	if c == nil || !c.enabled || c.baseURL == "" {
		return false
	}
	return true
}

func (c *Client) startProcessLocked() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopping || c.scriptPath == "" {
		return ErrDisabled
	}
	if c.cmd != nil && c.cmd.Process != nil {
		return nil
	}
	nodeModules := filepath.Join(filepath.Dir(c.scriptPath), "node_modules")
	if _, err := os.Stat(nodeModules); err != nil {
		c.enabled = false
		return fmt.Errorf("innertube node_modules missing at %s: %w", nodeModules, err)
	}

	cmd := exec.Command("node", c.scriptPath)
	cmd.Dir = filepath.Dir(c.scriptPath)
	cmd.Env = append(os.Environ(), "INNERTUBE_PORT="+c.port)
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return err
	}
	c.cmd = cmd
	go func(started *exec.Cmd) {
		_ = started.Wait()
		c.mu.Lock()
		if c.cmd == started {
			c.cmd = nil
		}
		c.mu.Unlock()
	}(cmd)

	if c.logger != nil {
		c.logger.Info("innertube_bridge_started", "pid", cmd.Process.Pid, "port", c.port)
	}
	return nil
}

func (c *Client) Close() {
	if c == nil {
		return
	}
	c.mu.Lock()
	c.stopping = true
	cmd := c.cmd
	c.cmd = nil
	c.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}

func (c *Client) allowRequest() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if c.reqWindowAt.IsZero() || now.Sub(c.reqWindowAt) > time.Minute {
		c.reqWindowAt = now
		c.reqCount = 0
	}
	if c.reqCount >= 120 {
		return false
	}
	c.reqCount++
	return true
}

func (c *Client) cacheKey(route string, payload []byte) string {
	sum := sha1.Sum(payload)
	return "it:" + route + ":" + hex.EncodeToString(sum[:])
}

func (c *Client) postJSON(ctx context.Context, route string, reqBody any, ttl time.Duration) ([]byte, error) {
	if !c.Enabled() {
		return nil, ErrDisabled
	}
	if !c.allowRequest() {
		return nil, ErrRateLimited
	}
	rawReq, err := json.Marshal(reqBody)
	if err != nil {
		return nil, err
	}

	ck := c.cacheKey(route, rawReq)
	if ttl > 0 && c.cache != nil {
		if cached, ok := c.cache.Get(ck); ok {
			if b, ok := cached.([]byte); ok {
				return b, nil
			}
		}
	}

	c.mu.Lock()
	if existing, ok := c.inflight[ck]; ok {
		c.mu.Unlock()
		select {
		case <-existing.done:
			return existing.body, existing.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	entry := &inflightEntry{done: make(chan struct{})}
	c.inflight[ck] = entry
	c.mu.Unlock()

	defer func() {
		c.mu.Lock()
		delete(c.inflight, ck)
		c.mu.Unlock()
		close(entry.done)
	}()

	if c.scriptPath != "" {
		c.mu.Lock()
		needsStart := c.cmd == nil && !c.stopping
		c.mu.Unlock()
		if needsStart {
			_ = c.startProcessLocked()
		}
	}

	var lastErr error
	backoffs := []time.Duration{0, 150 * time.Millisecond, 400 * time.Millisecond}
	for attempt, wait := range backoffs {
		if wait > 0 {
			select {
			case <-time.After(wait):
			case <-ctx.Done():
				entry.err = ctx.Err()
				return nil, entry.err
			}
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+route, bytes.NewReader(rawReq))
		if err != nil {
			entry.err = err
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")

		resp, err := c.http.Do(req)
		if err != nil {
			lastErr = fmt.Errorf("%w: %v", ErrUnavailable, err)
			if attempt < len(backoffs)-1 {
				continue
			}
			break
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("%w: HTTP %d", ErrUnavailable, resp.StatusCode)
			if attempt < len(backoffs)-1 {
				continue
			}
			break
		}
		if resp.StatusCode >= 400 {
			entry.err = fmt.Errorf("innertube request error (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
			return nil, entry.err
		}

		if ttl > 0 && c.cache != nil {
			c.cache.Set(ck, body, ttl)
		}
		entry.body = body
		return body, nil
	}

	if c.logger != nil && lastErr != nil {
		c.logger.Warn("innertube_request_failed", "route", route, "error", lastErr)
	}
	entry.err = lastErr
	return nil, lastErr
}

func (c *Client) Search(ctx context.Context, r SearchRequest) (*SearchResponse, error) {
	// Never cache continuation-token consumption so each scroll step advances cleanly.
	ttl := 3 * time.Minute
	if r.ContinuationToken != "" {
		ttl = 0
	}
	raw, err := c.postJSON(ctx, "/search", r, ttl)
	if err != nil {
		return nil, err
	}
	var out SearchResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	for i := range out.Videos {
		out.Videos[i].SourceType = models.SourceYouTube
		out.Videos[i].IsPublic = true
	}
	for i := range out.Channels {
		out.Channels[i].SourceType = models.SourceYouTube
		if out.Channels[i].SourceID == "" {
			out.Channels[i].SourceID = strings.TrimPrefix(out.Channels[i].ID, "yt_")
		}
	}
	return &out, nil
}

func (c *Client) GetChannel(ctx context.Context, channelID, tab, pageToken string) (*ChannelResponse, error) {
	ttl := 5 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"channelId":         strings.TrimPrefix(channelID, "yt_"),
		"tab":               tab,
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/channel", req, ttl)
	if err != nil {
		return nil, err
	}
	var out ChannelResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out.Channel != nil {
		out.Channel.SourceType = models.SourceYouTube
		if out.Channel.SourceID == "" {
			out.Channel.SourceID = strings.TrimPrefix(out.Channel.ID, "yt_")
		}
		out.Channel.Videos = out.Videos
		out.Channel.Playlists = out.Playlists
		out.Channel.NextPageToken = out.NextPageToken
	}
	return &out, nil
}

func (c *Client) GetPlaylist(ctx context.Context, playlistID, pageToken string) (*PlaylistResponse, error) {
	ttl := 5 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"playlistId":        strings.TrimPrefix(playlistID, "ytpl_"),
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/playlist", req, ttl)
	if err != nil {
		return nil, err
	}
	var out PlaylistResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out.Playlist != nil {
		out.Playlist.NextPageToken = out.NextPageToken
	}
	return &out, nil
}

func (c *Client) GetRelated(ctx context.Context, videoID, pageToken string) (*RelatedResponse, error) {
	ttl := 5 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"videoId":           strings.TrimPrefix(videoID, "yt_"),
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/related", req, ttl)
	if err != nil {
		return nil, err
	}
	var out RelatedResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) Suggestions(ctx context.Context, query string) ([]string, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return nil, nil
	}
	raw, err := c.postJSON(ctx, "/suggestions", map[string]string{"query": q}, 10*time.Minute)
	if err != nil {
		return nil, err
	}
	var out SuggestionsResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out.Items, nil
}

func (c *Client) GetHomeFeed(ctx context.Context, category, pageToken string) (*RelatedResponse, error) {
	ttl := 3 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"category":          category,
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/home", req, ttl)
	if err != nil {
		return nil, err
	}
	var out RelatedResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	for i := range out.Videos {
		out.Videos[i].SourceType = models.SourceYouTube
		out.Videos[i].IsPublic = true
	}
	return &out, nil
}

func (c *Client) GetShorts(ctx context.Context, hashtag, pageToken string) (*RelatedResponse, error) {
	ttl := 3 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"hashtag":           hashtag,
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/shorts", req, ttl)
	if err != nil {
		return nil, err
	}
	var out RelatedResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	for i := range out.Videos {
		out.Videos[i].SourceType = models.SourceYouTube
		out.Videos[i].IsPublic = true
		out.Videos[i].IsShort = true
	}
	return &out, nil
}

func (c *Client) GetComments(ctx context.Context, videoID, sortBy, pageToken string) (*models.CommentsResponse, error) {
	ttl := 3 * time.Minute
	if pageToken != "" {
		ttl = 0
	}
	req := map[string]string{
		"videoId":           strings.TrimPrefix(videoID, "yt_"),
		"sort":              sortBy,
		"continuationToken": pageToken,
	}
	raw, err := c.postJSON(ctx, "/comments", req, ttl)
	if err != nil {
		return nil, err
	}
	var out models.CommentsResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
