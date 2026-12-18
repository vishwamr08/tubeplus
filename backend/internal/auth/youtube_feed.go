package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

var (
	ErrYouTubeUnauthorized   = errors.New("youtube authorization expired or revoked")
	ErrYouTubeForbiddenScope = errors.New("youtube permission scope missing or restricted")
	ErrYouTubeQuotaExceeded  = errors.New("youtube API quota exceeded")
)

type SubFeedOptions struct {
	ChannelOffset    int
	MaxChannels      int
	VideosPerChannel int
	ShortsOnly       bool
	ForceRefresh     bool
}

type SubscriptionsPageResult struct {
	Channels         []models.Channel
	NextPageToken    string
	HasMore          bool
	MaxReachableNote string
}

// HasYouTubeReadScope verifies the connection carries at least read-only YouTube scope.
// Empty legacy scope strings are allowed to probe the API directly rather than blocking old rows.
func HasYouTubeReadScope(scope string) bool {
	s := strings.TrimSpace(scope)
	if s == "" {
		return true
	}
	return strings.Contains(s, "youtube.readonly") ||
		strings.Contains(s, "youtube.force-ssl") ||
		strings.Contains(s, "https://www.googleapis.com/auth/youtube")
}

// HasYouTubeWriteScope reports whether the connection authorizes write operations like videos.rate.
func HasYouTubeWriteScope(scope string) bool {
	s := strings.TrimSpace(scope)
	return strings.Contains(s, "youtube.force-ssl") ||
		strings.HasSuffix(s, "https://www.googleapis.com/auth/youtube") ||
		strings.Contains(s, "https://www.googleapis.com/auth/youtube ")
}

func (g *GoogleService) logYouTubeCall(method string, elapsed time.Duration, resultCount int, hasNext bool, errCat string) {
	if g.logger == nil {
		return
	}
	g.logger.Info("youtube_api_call",
		"method", method,
		"duration_ms", elapsed.Milliseconds(),
		"result_count", resultCount,
		"has_next", hasNext,
		"error_category", errCat,
		"quota_exceeded", errCat == "quota_exceeded",
	)
}

func classifyYouTubeError(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, ErrYouTubeUnauthorized):
		return "token_expired"
	case errors.Is(err, ErrYouTubeForbiddenScope):
		return "missing_scope"
	case errors.Is(err, ErrYouTubeQuotaExceeded):
		return "quota_exceeded"
	case errors.Is(err, context.DeadlineExceeded):
		return "network_timeout"
	default:
		return "api_unavailable"
	}
}

// EnsureValidAccessToken returns a valid YouTube OAuth access token, deduplicating concurrent
// refresh_token exchanges per user so simultaneous requests do not race or stampede Google OAuth.
func (g *GoogleService) EnsureValidAccessToken(ctx context.Context, conn *models.YouTubeConnection) (string, *models.YouTubeConnection, error) {
	if conn == nil {
		return "", nil, ErrYouTubeUnauthorized
	}
	if conn.AccessToken != "" {
		if conn.TokenExpiry.IsZero() && conn.RefreshToken == "" {
			return conn.AccessToken, nil, nil
		}
		if !conn.TokenExpiry.IsZero() && time.Now().UTC().Before(conn.TokenExpiry.Add(-2*time.Minute)) {
			return conn.AccessToken, nil, nil
		}
	}
	if strings.TrimSpace(conn.RefreshToken) == "" {
		return "", nil, ErrYouTubeUnauthorized
	}

	g.refreshMu.Lock()
	if g.refreshInflight == nil {
		g.refreshInflight = make(map[string]*inflightTokenRefresh)
	}
	if existing, ok := g.refreshInflight[conn.UserID]; ok {
		g.refreshMu.Unlock()
		select {
		case <-existing.done:
			if existing.err != nil {
				return "", nil, existing.err
			}
			cpy := *conn
			cpy.AccessToken = existing.res.AccessToken
			if existing.res.RefreshToken != "" {
				cpy.RefreshToken = existing.res.RefreshToken
			}
			cpy.TokenExpiry = time.Now().UTC().Add(time.Duration(existing.res.ExpiresIn) * time.Second)
			return cpy.AccessToken, &cpy, nil
		case <-ctx.Done():
			return "", nil, ctx.Err()
		}
	}
	entry := &inflightTokenRefresh{done: make(chan struct{})}
	g.refreshInflight[conn.UserID] = entry
	g.refreshMu.Unlock()

	refreshed, err := g.RefreshYouTubeToken(ctx, conn.RefreshToken)
	entry.res = refreshed
	entry.err = err
	close(entry.done)

	g.refreshMu.Lock()
	delete(g.refreshInflight, conn.UserID)
	g.refreshMu.Unlock()

	if err != nil {
		return "", nil, err
	}
	cpy := *conn
	cpy.AccessToken = refreshed.AccessToken
	if refreshed.RefreshToken != "" {
		cpy.RefreshToken = refreshed.RefreshToken
	}
	cpy.TokenExpiry = time.Now().UTC().Add(time.Duration(refreshed.ExpiresIn) * time.Second)
	return cpy.AccessToken, &cpy, nil
}

func parseRetryAfterHeader(raw string) time.Duration {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if secs, err := strconv.Atoi(raw); err == nil && secs > 0 {
		d := time.Duration(secs) * time.Second
		if d > 3*time.Second {
			return 3 * time.Second
		}
		return d
	}
	return 0
}

func (g *GoogleService) ytGetJSONWithRetry(ctx context.Context, accessToken, endpoint string, out any) (int, string, error) {
	var lastStatus int
	var lastErr error
	var retryDelay time.Duration
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(250*(1<<attempt)) * time.Millisecond
			if retryDelay > backoff {
				backoff = retryDelay
			}
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				return 0, "", ctx.Err()
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return 0, "", err
		}
		req.Header.Set("Authorization", "Bearer "+accessToken)
		resp, err := g.HTTP.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		lastStatus = resp.StatusCode
		if readErr != nil {
			lastErr = readErr
			continue
		}
		bodyStr := string(body)
		if resp.StatusCode == http.StatusUnauthorized {
			return resp.StatusCode, bodyStr, ErrYouTubeUnauthorized
		}
		if resp.StatusCode == http.StatusTooManyRequests ||
			(resp.StatusCode == http.StatusForbidden && (strings.Contains(bodyStr, "quotaExceeded") || strings.Contains(bodyStr, "dailyLimitExceeded") || strings.Contains(bodyStr, "rateLimitExceeded"))) {
			return resp.StatusCode, bodyStr, ErrYouTubeQuotaExceeded
		}
		if resp.StatusCode == http.StatusForbidden {
			return resp.StatusCode, bodyStr, ErrYouTubeForbiddenScope
		}
		if resp.StatusCode >= 500 {
			retryDelay = parseRetryAfterHeader(resp.Header.Get("Retry-After"))
			lastErr = fmt.Errorf("youtube API HTTP %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 400 {
			return resp.StatusCode, bodyStr, fmt.Errorf("youtube API HTTP %d", resp.StatusCode)
		}
		if err := json.Unmarshal(body, out); err != nil {
			return resp.StatusCode, bodyStr, err
		}
		return resp.StatusCode, "", nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("youtube API HTTP %d", lastStatus)
	}
	return lastStatus, "", lastErr
}

// FetchHomeActivities tests the official GET /youtube/v3/activities?part=snippet,contentDetails&home=true endpoint
// with the user's OAuth token, records the exact response/deprecation behavior, and extracts playable video IDs if present.
func (g *GoogleService) FetchHomeActivities(ctx context.Context, accessToken, userID, pageToken string) (*models.YouTubeActivityCheck, []string) {
	if g.cache != nil && userID != "" && pageToken == "" {
		if cached, ok := g.cache.Get("yt:act:" + userID); ok {
			if pair, ok := cached.(struct {
				Check *models.YouTubeActivityCheck
				IDs   []string
			}); ok {
				return pair.Check, pair.IDs
			}
		}
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	endpoint := base + "/activities?part=snippet,contentDetails&home=true&maxResults=25"
	if pageToken != "" {
		endpoint += "&pageToken=" + url.QueryEscape(pageToken)
	}

	var payload struct {
		NextPageToken string `json:"nextPageToken"`
		Items         []struct {
			Snippet struct {
				Type string `json:"type"`
			} `json:"snippet"`
			ContentDetails struct {
				Upload struct {
					VideoID string `json:"videoId"`
				} `json:"upload"`
				PlaylistItem struct {
					ResourceID struct {
						VideoID string `json:"videoId"`
					} `json:"resourceId"`
				} `json:"playlistItem"`
				Like struct {
					ResourceID struct {
						VideoID string `json:"videoId"`
					} `json:"resourceId"`
				} `json:"like"`
			} `json:"contentDetails"`
		} `json:"items"`
	}

	started := time.Now()
	status, rawErr, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &payload)
	g.logYouTubeCall("activities.list?home=true", time.Since(started), len(payload.Items), payload.NextPageToken != "", classifyYouTubeError(err))

	check := &models.YouTubeActivityCheck{
		StatusCode:    status,
		NextPageToken: payload.NextPageToken,
	}

	if err != nil {
		msg := err.Error()
		if rawErr != "" {
			var gErr struct {
				Error struct {
					Message string `json:"message"`
				} `json:"error"`
			}
			if json.Unmarshal([]byte(rawErr), &gErr) == nil && gErr.Error.Message != "" {
				msg = gErr.Error.Message
			}
		}
		check.Error = msg
		check.Note = "Official activities?home=true endpoint unavailable or deprecated; using subscriptions, liked videos, and preferences feed."
		if g.cache != nil && userID != "" && pageToken == "" {
			g.cache.Set("yt:act:"+userID, struct {
				Check *models.YouTubeActivityCheck
				IDs   []string
			}{Check: check}, 15*time.Minute)
		}
		return check, nil
	}

	typeSeen := make(map[string]bool)
	idSeen := make(map[string]bool)
	var videoIDs []string
	for _, it := range payload.Items {
		if t := strings.TrimSpace(it.Snippet.Type); t != "" && !typeSeen[t] {
			typeSeen[t] = true
			check.ActivityTypes = append(check.ActivityTypes, t)
		}
		for _, vid := range []string{
			it.ContentDetails.Upload.VideoID,
			it.ContentDetails.PlaylistItem.ResourceID.VideoID,
			it.ContentDetails.Like.ResourceID.VideoID,
		} {
			if vid != "" && !idSeen[vid] {
				idSeen[vid] = true
				videoIDs = append(videoIDs, vid)
			}
		}
	}
	check.ItemCount = len(payload.Items)
	check.Supported = len(videoIDs) > 0
	if len(videoIDs) == 0 {
		check.Note = "Google YouTube Data API v3 returned 0 items for activities?home=true (deprecated); using subscriptions, liked videos, and personalized discovery."
	}

	if g.cache != nil && userID != "" && pageToken == "" {
		g.cache.Set("yt:act:"+userID, struct {
			Check *models.YouTubeActivityCheck
			IDs   []string
		}{Check: check, IDs: videoIDs}, 15*time.Minute)
	}
	return check, videoIDs
}

// FetchYouTubeLikedVideos retrieves videos liked by the authenticated YouTube account via
// official videos.list?part=snippet,contentDetails,statistics,status&myRating=like&maxResults=50,
// falling back to contentDetails.relatedPlaylists.likes + playlistItems.list if available.
func (g *GoogleService) FetchYouTubeLikedVideos(
	ctx context.Context,
	conn *models.YouTubeConnection,
	accessToken string,
	pageToken string,
	maxResults int,
	forceRefresh bool,
) (*models.YouTubeLikedVideosResponse, error) {
	if maxResults <= 0 || maxResults > 50 {
		maxResults = 50
	}
	if !HasYouTubeReadScope(conn.Scope) {
		return &models.YouTubeLikedVideosResponse{
			Connected:       true,
			Channel:         conn,
			Items:           []models.Video{},
			ScopeOK:         false,
			ErrorCode:       "missing_scope",
			ErrorMessage:    "Your YouTube connection lacks read-only permission for Liked Videos. Please reconnect your account.",
			ReconnectNeeded: true,
			Source:          "missing_scope",
		}, ErrYouTubeForbiddenScope
	}

	cacheKey := fmt.Sprintf("yt:liked:%s:%s:%d", conn.UserID, pageToken, maxResults)
	if !forceRefresh && g.cache != nil && conn.UserID != "" {
		if cached, ok := g.cache.Get(cacheKey); ok {
			if res, ok := cached.(models.YouTubeLikedVideosResponse); ok {
				cp := res
				return &cp, nil
			}
		}
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	if strings.HasPrefix(pageToken, "pl:") && conn.LikesPlaylistID != "" {
		return g.fetchLikedFromPlaylist(ctx, conn, accessToken, conn.LikesPlaylistID, strings.TrimPrefix(pageToken, "pl:"), maxResults, cacheKey)
	}

	q := url.Values{}
	q.Set("part", "snippet,contentDetails,statistics,status")
	q.Set("myRating", "like")
	q.Set("maxResults", strconv.Itoa(maxResults))
	if pageToken != "" {
		q.Set("pageToken", pageToken)
	}
	endpoint := base + "/videos?" + q.Encode()

	var vResp videosListPayload
	started := time.Now()
	_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &vResp)
	g.logYouTubeCall("videos.list?myRating=like", time.Since(started), len(vResp.Items), vResp.NextPageToken != "", classifyYouTubeError(err))

	if err != nil {
		if !errors.Is(err, ErrYouTubeUnauthorized) && !errors.Is(err, ErrYouTubeQuotaExceeded) {
			likesPL := conn.LikesPlaylistID
			if likesPL == "" {
				likesPL = g.lookupLikesPlaylistID(ctx, accessToken)
			}
			if likesPL != "" {
				if plRes, plErr := g.fetchLikedFromPlaylist(ctx, conn, accessToken, likesPL, pageToken, maxResults, cacheKey); plErr == nil {
					return plRes, nil
				}
			}
		}
		return g.likedErrorResponse(conn, err), err
	}

	items := mapVideoItems(vResp.Items, nil, nil, "Liked on YouTube", true, false)

	if len(items) == 0 && pageToken == "" {
		likesPL := conn.LikesPlaylistID
		if likesPL == "" {
			likesPL = g.lookupLikesPlaylistID(ctx, accessToken)
		}
		if likesPL != "" {
			if plRes, plErr := g.fetchLikedFromPlaylist(ctx, conn, accessToken, likesPL, "", maxResults, cacheKey); plErr == nil && len(plRes.Items) > 0 {
				return plRes, nil
			}
		}
	}

	total := vResp.PageInfo.TotalResults
	if total < int64(len(items)) {
		total = int64(len(items))
	}
	note := ""
	if total >= 1000 || (vResp.NextPageToken == "" && pageToken != "" && total > 950) {
		note = "YouTube Data API limits myRating=like retrieval to up to 1,000 liked videos."
	}

	out := models.YouTubeLikedVideosResponse{
		Connected:        true,
		Channel:          conn,
		Items:            items,
		Total:            total,
		NextPageToken:    vResp.NextPageToken,
		HasMore:          vResp.NextPageToken != "",
		Method:           "videos_myRating",
		LikesPlaylistID:  conn.LikesPlaylistID,
		ScopeOK:          true,
		MaxReachableNote: note,
		Source:           "youtube_liked",
	}
	if g.cache != nil && conn.UserID != "" {
		g.cache.Set(cacheKey, out, 5*time.Minute)
	}
	return &out, nil
}

func (g *GoogleService) lookupLikesPlaylistID(ctx context.Context, accessToken string) string {
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	var chResp struct {
		Items []struct {
			ContentDetails struct {
				RelatedPlaylists struct {
					Likes string `json:"likes"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	started := time.Now()
	_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, base+"/channels?part=contentDetails&mine=true", &chResp)
	g.logYouTubeCall("channels.list?part=contentDetails&mine=true", time.Since(started), len(chResp.Items), false, classifyYouTubeError(err))
	if err == nil && len(chResp.Items) > 0 {
		return strings.TrimSpace(chResp.Items[0].ContentDetails.RelatedPlaylists.Likes)
	}
	return ""
}

func (g *GoogleService) fetchLikedFromPlaylist(
	ctx context.Context,
	conn *models.YouTubeConnection,
	accessToken string,
	likesPlaylistID string,
	rawPageToken string,
	maxResults int,
	cacheKey string,
) (*models.YouTubeLikedVideosResponse, error) {
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	q := url.Values{}
	q.Set("part", "snippet,contentDetails")
	q.Set("playlistId", likesPlaylistID)
	q.Set("maxResults", strconv.Itoa(maxResults))
	if rawPageToken != "" {
		q.Set("pageToken", rawPageToken)
	}
	var piResp struct {
		NextPageToken string `json:"nextPageToken"`
		PageInfo      struct {
			TotalResults int64 `json:"totalResults"`
		} `json:"pageInfo"`
		Items []struct {
			Snippet struct {
				ResourceID struct {
					VideoID string `json:"videoId"`
				} `json:"resourceId"`
			} `json:"snippet"`
			ContentDetails struct {
				VideoID string `json:"videoId"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	started := time.Now()
	_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, base+"/playlistItems?"+q.Encode(), &piResp)
	g.logYouTubeCall("playlistItems.list?likes", time.Since(started), len(piResp.Items), piResp.NextPageToken != "", classifyYouTubeError(err))
	if err != nil {
		return g.likedErrorResponse(conn, err), err
	}
	ids := make([]string, 0, len(piResp.Items))
	seen := make(map[string]bool, len(piResp.Items))
	for _, it := range piResp.Items {
		vid := strings.TrimSpace(it.ContentDetails.VideoID)
		if vid == "" {
			vid = strings.TrimSpace(it.Snippet.ResourceID.VideoID)
		}
		if vid != "" && !seen[vid] {
			seen[vid] = true
			ids = append(ids, vid)
		}
	}
	items := []models.Video{}
	if len(ids) > 0 {
		enriched, enrichErr := g.enrichVideosInternal(ctx, accessToken, ids, nil, nil, "Liked on YouTube", true, false)
		if enrichErr != nil {
			return g.likedErrorResponse(conn, enrichErr), enrichErr
		}
		byRawID := make(map[string]models.Video, len(enriched))
		for _, v := range enriched {
			byRawID[v.SourceID] = v
		}
		for _, id := range ids {
			if v, ok := byRawID[id]; ok {
				items = append(items, v)
			}
		}
	}
	nextTok := ""
	if piResp.NextPageToken != "" {
		nextTok = "pl:" + piResp.NextPageToken
	}
	total := piResp.PageInfo.TotalResults
	if total < int64(len(items)) {
		total = int64(len(items))
	}
	out := models.YouTubeLikedVideosResponse{
		Connected:       true,
		Channel:         conn,
		Items:           items,
		Total:           total,
		NextPageToken:   nextTok,
		HasMore:         nextTok != "",
		Method:          "likes_playlist",
		LikesPlaylistID: likesPlaylistID,
		ScopeOK:         true,
		Source:          "youtube_liked",
	}
	if g.cache != nil && conn.UserID != "" {
		g.cache.Set(cacheKey, out, 5*time.Minute)
	}
	return &out, nil
}

func (g *GoogleService) likedErrorResponse(conn *models.YouTubeConnection, err error) *models.YouTubeLikedVideosResponse {
	code := classifyYouTubeError(err)
	resp := &models.YouTubeLikedVideosResponse{
		Connected: true,
		Channel:   conn,
		Items:     []models.Video{},
		ScopeOK:   code != "missing_scope",
		ErrorCode: code,
		Source:    code,
	}
	switch code {
	case "token_expired":
		resp.ReconnectNeeded = true
		resp.ErrorMessage = "Your Google authorization expired. Please reconnect your YouTube account."
	case "missing_scope":
		resp.ReconnectNeeded = true
		resp.ErrorMessage = "YouTube permission is required to view your Liked Videos. Please reconnect your YouTube account."
	case "quota_exceeded":
		resp.QuotaLimited = true
		resp.ErrorMessage = "YouTube API quota limit reached right now. Please try again later."
	case "network_timeout":
		resp.ErrorMessage = "Network timed out while loading your Liked Videos. Tap to retry."
	default:
		resp.ErrorMessage = "Couldn't load your YouTube Liked Videos right now. Tap to retry."
	}
	return resp
}

// RateYouTubeVideo synchronizes a like/none rating to YouTube ONLY when full write scope was granted.
func (g *GoogleService) RateYouTubeVideo(ctx context.Context, conn *models.YouTubeConnection, rawVideoID, rating string) error {
	if conn == nil || !HasYouTubeWriteScope(conn.Scope) {
		return ErrYouTubeForbiddenScope
	}
	accessTok, _, err := g.EnsureValidAccessToken(ctx, conn)
	if err != nil {
		return err
	}
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}
	endpoint := fmt.Sprintf("%s/videos/rate?id=%s&rating=%s", base, url.QueryEscape(rawVideoID), url.QueryEscape(rating))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+accessTok)
	started := time.Now()
	resp, err := g.HTTP.Do(req)
	if err != nil {
		g.logYouTubeCall("videos.rate", time.Since(started), 0, false, "network_error")
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		g.logYouTubeCall("videos.rate", time.Since(started), 0, false, "token_expired")
		return ErrYouTubeUnauthorized
	}
	if resp.StatusCode == http.StatusForbidden {
		g.logYouTubeCall("videos.rate", time.Since(started), 0, false, "missing_scope")
		return ErrYouTubeForbiddenScope
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		g.logYouTubeCall("videos.rate", time.Since(started), 0, false, "quota_exceeded")
		return ErrYouTubeQuotaExceeded
	}
	if resp.StatusCode >= 400 {
		g.logYouTubeCall("videos.rate", time.Since(started), 0, false, "api_unavailable")
		return fmt.Errorf("youtube videos.rate failed (%d)", resp.StatusCode)
	}
	g.logYouTubeCall("videos.rate", time.Since(started), 1, false, "")
	if g.cache != nil {
		g.cache.DeletePrefix("yt:liked:" + conn.UserID)
	}
	return nil
}

// FetchAllYouTubeSubscriptions retrieves subscribed YouTube channels using order=relevance and
// nextPageToken pagination up to the YouTube API documented 1,000-subscription ceiling (20 pages x 50).
func (g *GoogleService) FetchAllYouTubeSubscriptions(
	ctx context.Context,
	accessToken string,
	userID string,
	startPageToken string,
	sortOrder string,
	forceRefresh bool,
) (*SubscriptionsPageResult, error) {
	if sortOrder == "" {
		sortOrder = "relevance"
	}
	cacheKey := fmt.Sprintf("yt:subs:%s:%s:%s", userID, startPageToken, sortOrder)
	if !forceRefresh && g.cache != nil && userID != "" {
		if cached, ok := g.cache.Get(cacheKey); ok {
			if res, ok := cached.(SubscriptionsPageResult); ok {
				cp := res
				return &cp, nil
			}
		}
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	var all []models.Channel
	seen := make(map[string]bool)
	pageToken := startPageToken
	nextPageToken := ""
	const maxReachablePages = 20 // 20 x 50 = 1,000 YouTube Data API subscription pagination ceiling

	for page := 0; page < maxReachablePages; page++ {
		q := url.Values{}
		q.Set("part", "snippet,contentDetails")
		q.Set("mine", "true")
		q.Set("maxResults", "50")
		q.Set("order", "relevance")
		if pageToken != "" {
			q.Set("pageToken", pageToken)
		}
		endpoint := base + "/subscriptions?" + q.Encode()
		var subResp struct {
			NextPageToken string `json:"nextPageToken"`
			Items         []struct {
				Snippet struct {
					Title       string `json:"title"`
					Description string `json:"description"`
					ResourceID  struct {
						ChannelID string `json:"channelId"`
					} `json:"resourceId"`
					Thumbnails struct {
						High    struct{ URL string } `json:"high"`
						Medium  struct{ URL string } `json:"medium"`
						Default struct{ URL string } `json:"default"`
					} `json:"thumbnails"`
				} `json:"snippet"`
				ContentDetails struct {
					TotalItemCount int64 `json:"totalItemCount"`
					NewItemCount   int64 `json:"newItemCount"`
				} `json:"contentDetails"`
			} `json:"items"`
		}
		started := time.Now()
		_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &subResp)
		g.logYouTubeCall("subscriptions.list", time.Since(started), len(subResp.Items), subResp.NextPageToken != "", classifyYouTubeError(err))
		if err != nil {
			if len(all) > 0 {
				nextPageToken = pageToken
				break
			}
			return nil, err
		}
		for _, it := range subResp.Items {
			rawID := strings.TrimSpace(it.Snippet.ResourceID.ChannelID)
			if rawID == "" || seen[rawID] {
				continue
			}
			seen[rawID] = true
			thumb := it.Snippet.Thumbnails.High.URL
			if thumb == "" {
				thumb = it.Snippet.Thumbnails.Medium.URL
			}
			if thumb == "" {
				thumb = it.Snippet.Thumbnails.Default.URL
			}
			all = append(all, models.Channel{
				ID:          "yt_" + rawID,
				SourceType:  models.SourceYouTube,
				SourceID:    rawID,
				Name:        it.Snippet.Title,
				Description: it.Snippet.Description,
				AvatarURL:   thumb,
				VideosCount: it.ContentDetails.TotalItemCount,
			})
		}
		if subResp.NextPageToken == "" || subResp.NextPageToken == pageToken {
			nextPageToken = ""
			break
		}
		pageToken = subResp.NextPageToken
		nextPageToken = subResp.NextPageToken
	}

	switch strings.ToLower(sortOrder) {
	case "alphabetical", "az":
		sort.SliceStable(all, func(i, j int) bool {
			return strings.ToLower(all[i].Name) < strings.ToLower(all[j].Name)
		})
	case "recent":
		sort.SliceStable(all, func(i, j int) bool {
			return all[i].VideosCount > all[j].VideosCount
		})
	}

	note := ""
	if nextPageToken != "" || len(all) >= 1000 {
		note = "YouTube Data API v3 caps subscriptions pagination at 1,000 channels per query window."
	}

	out := SubscriptionsPageResult{
		Channels:         all,
		NextPageToken:    nextPageToken,
		HasMore:          nextPageToken != "",
		MaxReachableNote: note,
	}
	if g.cache != nil && userID != "" {
		g.cache.Set(cacheKey, out, 15*time.Minute)
	}
	return &out, nil
}

type channelUploadInfo struct {
	ChannelID         string
	UploadsPlaylistID string
	AvatarURL         string
	SubscribersCount  int64
}

// FetchSubscribedChannelsVideos resolves channel upload playlists in batches of 50,
// fetches latest uploads concurrently using a bounded worker pool, deduplicates globally,
// sorts by publishedAt, and enriches full video metadata in batched videos.list calls.
func (g *GoogleService) FetchSubscribedChannelsVideos(ctx context.Context, accessToken, userID string, subs []models.Channel, opts SubFeedOptions) ([]models.Video, error) {
	if len(subs) == 0 {
		return []models.Video{}, nil
	}
	offset := opts.ChannelOffset
	if offset < 0 {
		offset = 0
	}
	if offset >= len(subs) {
		return []models.Video{}, nil
	}
	maxCh := opts.MaxChannels
	if maxCh <= 0 {
		maxCh = 50
	}
	endIdx := offset + maxCh
	if endIdx > len(subs) {
		endIdx = len(subs)
	}
	perCh := opts.VideosPerChannel
	if perCh <= 0 {
		perCh = 6
	}

	cacheKey := fmt.Sprintf("yt:subfeed:%s:%d:%d:%d:%v:%d", userID, offset, endIdx, perCh, opts.ShortsOnly, len(subs))
	if !opts.ForceRefresh && g.cache != nil && userID != "" {
		if cached, ok := g.cache.Get(cacheKey); ok {
			if vids, ok := cached.([]models.Video); ok {
				cp := make([]models.Video, len(vids))
				copy(cp, vids)
				return cp, nil
			}
		}
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	selected := subs[offset:endIdx]
	infoByCh := make(map[string]channelUploadInfo, len(selected))
	var missing []string
	for _, ch := range selected {
		rawID := strings.TrimPrefix(ch.SourceID, "yt_")
		if rawID == "" {
			rawID = strings.TrimPrefix(ch.ID, "yt_")
		}
		if rawID == "" {
			continue
		}
		if !opts.ForceRefresh && g.cache != nil {
			if cached, ok := g.cache.Get("yt:chupl:" + rawID); ok {
				if info, ok := cached.(channelUploadInfo); ok {
					infoByCh[rawID] = info
					continue
				}
			}
		}
		missing = append(missing, rawID)
	}

	// 1. Batch channels.list (50 channel IDs = 1 quota unit)
	for start := 0; start < len(missing); start += 50 {
		end := start + 50
		if end > len(missing) {
			end = len(missing)
		}
		endpoint := base + "/channels?part=snippet,contentDetails,statistics&id=" + url.QueryEscape(strings.Join(missing[start:end], ","))
		var chResp struct {
			Items []struct {
				ID      string `json:"id"`
				Snippet struct {
					Thumbnails struct {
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
					SubscriberCount string `json:"subscriberCount"`
				} `json:"statistics"`
			} `json:"items"`
		}
		started := time.Now()
		_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &chResp)
		g.logYouTubeCall("channels.list?batch", time.Since(started), len(chResp.Items), false, classifyYouTubeError(err))
		if err != nil {
			if errors.Is(err, ErrYouTubeUnauthorized) || errors.Is(err, ErrYouTubeQuotaExceeded) {
				return nil, err
			}
			continue
		}
		for _, item := range chResp.Items {
			thumb := item.Snippet.Thumbnails.High.URL
			if thumb == "" {
				thumb = item.Snippet.Thumbnails.Medium.URL
			}
			if thumb == "" {
				thumb = item.Snippet.Thumbnails.Default.URL
			}
			subsCount, _ := strconv.ParseInt(item.Statistics.SubscriberCount, 10, 64)
			info := channelUploadInfo{
				ChannelID:         item.ID,
				UploadsPlaylistID: item.ContentDetails.RelatedPlaylists.Uploads,
				AvatarURL:         thumb,
				SubscribersCount:  subsCount,
			}
			infoByCh[item.ID] = info
			if g.cache != nil {
				g.cache.Set("yt:chupl:"+item.ID, info, 30*time.Minute)
			}
		}
	}

	// 2. Fetch playlistItems.list concurrently across subscribed channels (bounded workers = 6)
	type playlistWork struct {
		Channel models.Channel
		Info    channelUploadInfo
		RawChID string
	}
	var works []playlistWork
	for _, ch := range selected {
		rawID := strings.TrimPrefix(ch.SourceID, "yt_")
		if rawID == "" {
			rawID = strings.TrimPrefix(ch.ID, "yt_")
		}
		info, ok := infoByCh[rawID]
		if !ok || info.UploadsPlaylistID == "" {
			continue
		}
		works = append(works, playlistWork{Channel: ch, Info: info, RawChID: rawID})
	}

	type rawSubVideo struct {
		VideoID     string
		PublishedAt time.Time
	}

	var mu sync.Mutex
	var rawVideos []rawSubVideo
	var fatalErr error

	sem := make(chan struct{}, 6)
	var wg sync.WaitGroup
	for _, wItem := range works {
		wItem := wItem
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				return
			}

			plCacheKey := fmt.Sprintf("yt:plv2:%s:%d", wItem.Info.UploadsPlaylistID, perCh)
			if !opts.ForceRefresh && g.cache != nil {
				if cached, ok := g.cache.Get(plCacheKey); ok {
					if list, ok := cached.([]rawSubVideo); ok {
						mu.Lock()
						rawVideos = append(rawVideos, list...)
						mu.Unlock()
						return
					}
				}
			}

			endpoint := base + "/playlistItems?part=snippet,contentDetails&maxResults=" + strconv.Itoa(perCh) + "&playlistId=" + url.QueryEscape(wItem.Info.UploadsPlaylistID)
			var piResp struct {
				Items []struct {
					Snippet struct {
						PublishedAt string `json:"publishedAt"`
						ResourceID  struct {
							VideoID string `json:"videoId"`
						} `json:"resourceId"`
					} `json:"snippet"`
					ContentDetails struct {
						VideoID          string `json:"videoId"`
						VideoPublishedAt string `json:"videoPublishedAt"`
					} `json:"contentDetails"`
				} `json:"items"`
			}
			_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &piResp)
			if err != nil {
				if errors.Is(err, ErrYouTubeUnauthorized) || errors.Is(err, ErrYouTubeQuotaExceeded) {
					mu.Lock()
					fatalErr = err
					mu.Unlock()
				}
				return
			}
			var found []rawSubVideo
			for _, it := range piResp.Items {
				vid := strings.TrimSpace(it.ContentDetails.VideoID)
				if vid == "" {
					vid = strings.TrimSpace(it.Snippet.ResourceID.VideoID)
				}
				if vid == "" {
					continue
				}
				pubStr := it.ContentDetails.VideoPublishedAt
				if pubStr == "" {
					pubStr = it.Snippet.PublishedAt
				}
				pub, _ := time.Parse(time.RFC3339, pubStr)
				found = append(found, rawSubVideo{
					VideoID:     vid,
					PublishedAt: pub,
				})
			}
			if g.cache != nil {
				g.cache.Set(plCacheKey, found, 10*time.Minute)
			}
			mu.Lock()
			rawVideos = append(rawVideos, found...)
			mu.Unlock()
		}()
	}
	wg.Wait()
	if fatalErr != nil && len(rawVideos) == 0 {
		return nil, fatalErr
	}

	sort.SliceStable(rawVideos, func(i, j int) bool {
		return rawVideos[i].PublishedAt.After(rawVideos[j].PublishedAt)
	})
	seenIDs := make(map[string]bool, len(rawVideos))
	var uniqueIDs []string
	for _, rv := range rawVideos {
		if seenIDs[rv.VideoID] {
			continue
		}
		seenIDs[rv.VideoID] = true
		uniqueIDs = append(uniqueIDs, rv.VideoID)
		if len(uniqueIDs) >= 150 {
			break
		}
	}

	if len(uniqueIDs) == 0 {
		return []models.Video{}, nil
	}

	// 3. Batch videos.list enrichment (50 video IDs = 1 quota unit)
	enriched, err := g.enrichVideosInternal(ctx, accessToken, uniqueIDs, infoByCh, nil, "", false, opts.ShortsOnly)
	if err != nil {
		return nil, err
	}

	sort.SliceStable(enriched, func(i, j int) bool {
		return enriched[i].PublishedAt.After(enriched[j].PublishedAt)
	})

	if g.cache != nil && userID != "" {
		g.cache.Set(cacheKey, enriched, 10*time.Minute)
	}
	return enriched, nil
}

type videoListItem struct {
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
	} `json:"contentDetails"`
	Statistics struct {
		ViewCount string `json:"viewCount"`
		LikeCount string `json:"likeCount"`
	} `json:"statistics"`
	Status *struct {
		Embeddable    bool   `json:"embeddable"`
		PrivacyStatus string `json:"privacyStatus"`
	} `json:"status"`
}

type videosListPayload struct {
	NextPageToken string `json:"nextPageToken"`
	PageInfo      struct {
		TotalResults int64 `json:"totalResults"`
	} `json:"pageInfo"`
	Items []videoListItem `json:"items"`
}

func mapVideoItems(
	rawItems []videoListItem,
	infoByCh map[string]channelUploadInfo,
	reasonByVideoID map[string]string,
	defaultReason string,
	likedByMe bool,
	shortsOnly bool,
) []models.Video {
	out := make([]models.Video, 0, len(rawItems))
	seen := make(map[string]bool, len(rawItems))
	for _, it := range rawItems {
		if seen[it.ID] {
			continue
		}
		seen[it.ID] = true
		if it.Status != nil && strings.EqualFold(it.Status.PrivacyStatus, "private") {
			continue
		}
		avail := "available"
		if it.Status != nil && !it.Status.Embeddable {
			avail = "embed_disabled"
		}
		if shortsOnly && avail != "available" {
			continue
		}
		dur := parseISODurationSeconds(it.ContentDetails.Duration)
		lowerTitle := strings.ToLower(it.Snippet.Title)
		lowerDesc := strings.ToLower(it.Snippet.Description)
		hasShortTag := strings.Contains(lowerTitle, "#short") || strings.Contains(lowerDesc, "#short")
		isShort := dur > 0 && (dur <= 60 || (dur <= 180 && hasShortTag))
		if shortsOnly && !isShort {
			continue
		}
		thumb := it.Snippet.Thumbnails.Maxres.URL
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.High.URL
		}
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Medium.URL
		}
		if thumb == "" {
			thumb = it.Snippet.Thumbnails.Default.URL
		}
		views, _ := strconv.ParseInt(it.Statistics.ViewCount, 10, 64)
		likes, _ := strconv.ParseInt(it.Statistics.LikeCount, 10, 64)
		pub, _ := time.Parse(time.RFC3339, it.Snippet.PublishedAt)
		if pub.IsZero() {
			pub = time.Now().UTC()
		}
		var avatar string
		var subsCount int64
		subscribed := false
		if info, ok := infoByCh[it.Snippet.ChannelID]; ok {
			avatar = info.AvatarURL
			subsCount = info.SubscribersCount
			subscribed = true
		}
		reason := defaultReason
		if reasonByVideoID != nil && reasonByVideoID[it.ID] != "" {
			reason = reasonByVideoID[it.ID]
		}
		if reason == "" && subscribed && it.Snippet.ChannelTitle != "" {
			reason = "From your subscription: " + it.Snippet.ChannelTitle
		}
		out = append(out, models.Video{
			ID:                  "yt_" + it.ID,
			SourceType:          models.SourceYouTube,
			SourceID:            it.ID,
			Title:               it.Snippet.Title,
			Description:         it.Snippet.Description,
			ThumbnailURL:        thumb,
			DurationSeconds:     dur,
			ViewsCount:          views,
			LikesCount:          likes,
			PublishedAt:         pub,
			ChannelID:           "yt_" + it.Snippet.ChannelID,
			ChannelName:         it.Snippet.ChannelTitle,
			ChannelAvatar:       avatar,
			SubscribersCount:    subsCount,
			Category:            mapCategoryID(it.Snippet.CategoryID),
			IsShort:             isShort,
			IsPublic:            true,
			EmbedURL:            "https://www.youtube.com/embed/" + it.ID,
			SourceURL:           "https://www.youtube.com/watch?v=" + it.ID,
			License:             "YouTube Standard / Creator License",
			Attribution:         it.Snippet.ChannelTitle + " (YouTube)",
			PlaybackMethod:      "youtube_iframe",
			AvailabilityStatus:  avail,
			Status:              "ready",
			Tags:                it.Snippet.Tags,
			LikedByMe:           likedByMe,
			SubscribedToChannel: subscribed,
			PersonalizedReason:  reason,
		})
	}
	return out
}

func (g *GoogleService) enrichVideosInternal(
	ctx context.Context,
	accessToken string,
	videoIDs []string,
	infoByCh map[string]channelUploadInfo,
	reasonByVideoID map[string]string,
	defaultReason string,
	likedByMe bool,
	shortsOnly bool,
) ([]models.Video, error) {
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	var out []models.Video
	for start := 0; start < len(videoIDs); start += 50 {
		end := start + 50
		if end > len(videoIDs) {
			end = len(videoIDs)
		}
		endpoint := base + "/videos?part=snippet,contentDetails,statistics,status&id=" + url.QueryEscape(strings.Join(videoIDs[start:end], ","))
		var vResp videosListPayload
		started := time.Now()
		_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &vResp)
		g.logYouTubeCall("videos.list?batch", time.Since(started), len(vResp.Items), false, classifyYouTubeError(err))
		if err != nil {
			if errors.Is(err, ErrYouTubeUnauthorized) || errors.Is(err, ErrYouTubeQuotaExceeded) {
				return nil, err
			}
			continue
		}
		mapped := mapVideoItems(vResp.Items, infoByCh, reasonByVideoID, defaultReason, likedByMe, shortsOnly)
		out = append(out, mapped...)
	}
	return out, nil
}

// FetchVideosByIDsWithOAuth fetches and enriches specific video IDs (e.g. from activities.list) using user OAuth.
func (g *GoogleService) FetchVideosByIDsWithOAuth(ctx context.Context, accessToken string, videoIDs []string, reason string) ([]models.Video, error) {
	if len(videoIDs) == 0 {
		return nil, nil
	}
	return g.enrichVideosInternal(ctx, accessToken, videoIDs, nil, nil, reason, false, false)
}

func (g *GoogleService) GetHomePool(key string) (models.CachedHomePool, bool) {
	if g.cache == nil {
		return models.CachedHomePool{}, false
	}
	v, ok := g.cache.Get(key)
	if !ok {
		return models.CachedHomePool{}, false
	}
	pool, ok := v.(models.CachedHomePool)
	return pool, ok
}

func (g *GoogleService) SetHomePool(key string, val models.CachedHomePool) {
	if g.cache == nil {
		return
	}
	g.cache.Set(key, val, 15*time.Minute)
}

func mapCategoryID(id string) string {
	switch id {
	case "1":
		return "Movies and trailers"
	case "2":
		return "Autos & Vehicles"
	case "10":
		return "Music"
	case "15":
		return "Pets & Animals"
	case "17":
		return "Sports"
	case "19":
		return "Travel & Events"
	case "20":
		return "Gaming"
	case "22":
		return "People & Blogs"
	case "23":
		return "Comedy"
	case "24":
		return "Entertainment"
	case "25":
		return "News"
	case "26":
		return "Howto & Style"
	case "27":
		return "Education"
	case "28":
		return "Technology"
	case "29":
		return "Nonprofits & Activism"
	default:
		return ""
	}
}

func parseISODurationSeconds(raw string) int {
	if !strings.HasPrefix(raw, "PT") {
		return 0
	}
	s := raw[2:]
	var total, num int
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch >= '0' && ch <= '9' {
			num = num*10 + int(ch-'0')
			continue
		}
		switch ch {
		case 'H':
			total += num * 3600
		case 'M':
			total += num * 60
		case 'S':
			total += num
		}
		num = 0
	}
	return total
}
