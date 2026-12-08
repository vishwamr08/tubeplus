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
	ErrYouTubeUnauthorized  = errors.New("youtube authorization expired or revoked")
	ErrYouTubeQuotaExceeded = errors.New("youtube API quota exceeded")
)

type SubFeedOptions struct {
	MaxChannels      int
	VideosPerChannel int
	ShortsOnly       bool
	ForceRefresh     bool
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

func (g *GoogleService) ytGetJSONWithRetry(ctx context.Context, accessToken, endpoint string, out any) (int, string, error) {
	var lastStatus int
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			backoff := time.Duration(250*(1<<attempt)) * time.Millisecond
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
		if resp.StatusCode == http.StatusUnauthorized {
			return resp.StatusCode, string(body), ErrYouTubeUnauthorized
		}
		if resp.StatusCode == http.StatusTooManyRequests ||
			(resp.StatusCode == http.StatusForbidden && (strings.Contains(string(body), "quotaExceeded") || strings.Contains(string(body), "dailyLimitExceeded"))) {
			return resp.StatusCode, string(body), ErrYouTubeQuotaExceeded
		}
		if resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("youtube API HTTP %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode >= 400 {
			return resp.StatusCode, string(body), fmt.Errorf("youtube API HTTP %d", resp.StatusCode)
		}
		if err := json.Unmarshal(body, out); err != nil {
			return resp.StatusCode, string(body), err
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
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}

	status, rawErr, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &payload)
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
					Errors  []struct {
						Reason  string `json:"reason"`
						Message string `json:"message"`
					} `json:"errors"`
				} `json:"error"`
			}
			if json.Unmarshal([]byte(rawErr), &gErr) == nil && gErr.Error.Message != "" {
				msg = gErr.Error.Message
			}
		}
		check.Error = msg
		check.Note = "Official activities?home=true endpoint unavailable or deprecated; using subscriptions and preferences feed."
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
		check.Note = "Google YouTube Data API v3 returned 0 items for activities?home=true (deprecated); using subscriptions and personalized discovery."
	}

	if g.cache != nil && userID != "" && pageToken == "" {
		g.cache.Set("yt:act:"+userID, struct {
			Check *models.YouTubeActivityCheck
			IDs   []string
		}{Check: check, IDs: videoIDs}, 15*time.Minute)
	}
	return check, videoIDs
}

// FetchAllYouTubeSubscriptions retrieves all subscribed YouTube channels via nextPageToken pagination (supporting >50 channels).
func (g *GoogleService) FetchAllYouTubeSubscriptions(ctx context.Context, accessToken, userID string, forceRefresh bool) ([]models.Channel, int, error) {
	cacheKey := "yt:subs:" + userID
	if !forceRefresh && g.cache != nil && userID != "" {
		if cached, ok := g.cache.Get(cacheKey); ok {
			if subs, ok := cached.([]models.Channel); ok {
				cp := make([]models.Channel, len(subs))
				copy(cp, subs)
				return cp, http.StatusOK, nil
			}
		}
	}

	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	var all []models.Channel
	seen := make(map[string]bool)
	pageToken := ""
	lastStatus := http.StatusOK

	for page := 0; page < 5; page++ {
		endpoint := base + "/subscriptions?part=snippet,contentDetails&mine=true&maxResults=50"
		if pageToken != "" {
			endpoint += "&pageToken=" + url.QueryEscape(pageToken)
		}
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
			} `json:"items"`
		}
		st, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &subResp)
		lastStatus = st
		if err != nil {
			if len(all) > 0 {
				break
			}
			return nil, st, err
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
			})
		}
		if subResp.NextPageToken == "" || subResp.NextPageToken == pageToken {
			break
		}
		pageToken = subResp.NextPageToken
	}

	if g.cache != nil && userID != "" {
		g.cache.Set(cacheKey, all, 15*time.Minute)
	}
	return all, lastStatus, nil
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
	maxCh := opts.MaxChannels
	if maxCh <= 0 {
		maxCh = 24
	}
	if maxCh > len(subs) {
		maxCh = len(subs)
	}
	perCh := opts.VideosPerChannel
	if perCh <= 0 {
		perCh = 5
	}

	cacheKey := fmt.Sprintf("yt:subfeed:%s:%d:%d:%v", userID, maxCh, perCh, opts.ShortsOnly)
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

	selected := subs[:maxCh]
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
		_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &chResp)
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
		VideoID      string
		ChannelID    string
		ChannelName  string
		AvatarURL    string
		Title        string
		Description  string
		ThumbnailURL string
		PublishedAt  time.Time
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

			plCacheKey := fmt.Sprintf("yt:plv1:%s:%d", wItem.Info.UploadsPlaylistID, perCh)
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
						Title       string `json:"title"`
						Description string `json:"description"`
						PublishedAt string `json:"publishedAt"`
						ResourceID  struct {
							VideoID string `json:"videoId"`
						} `json:"resourceId"`
						Thumbnails struct {
							High   struct{ URL string } `json:"high"`
							Medium struct{ URL string } `json:"medium"`
						} `json:"thumbnails"`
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
			avatar := wItem.Info.AvatarURL
			if avatar == "" {
				avatar = wItem.Channel.AvatarURL
			}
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
				thumb := it.Snippet.Thumbnails.High.URL
				if thumb == "" {
					thumb = it.Snippet.Thumbnails.Medium.URL
				}
				found = append(found, rawSubVideo{
					VideoID:      vid,
					ChannelID:    "yt_" + wItem.RawChID,
					ChannelName:  wItem.Channel.Name,
					AvatarURL:    avatar,
					Title:        it.Snippet.Title,
					Description:  it.Snippet.Description,
					ThumbnailURL: thumb,
					PublishedAt:  pub,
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

	// Sort candidate uploads by publishedAt descending & deduplicate globally before enriching
	sort.SliceStable(rawVideos, func(i, j int) bool {
		return rawVideos[i].PublishedAt.After(rawVideos[j].PublishedAt)
	})
	seenIDs := make(map[string]bool, len(rawVideos))
	var uniqueIDs []string
	rawByID := make(map[string]rawSubVideo, len(rawVideos))
	for _, rv := range rawVideos {
		if seenIDs[rv.VideoID] {
			continue
		}
		seenIDs[rv.VideoID] = true
		uniqueIDs = append(uniqueIDs, rv.VideoID)
		rawByID[rv.VideoID] = rv
		if len(uniqueIDs) >= 100 {
			break
		}
	}

	if len(uniqueIDs) == 0 {
		return []models.Video{}, nil
	}

	// 3. Batch videos.list enrichment (50 video IDs = 1 quota unit)
	enriched, err := g.enrichVideosInternal(ctx, accessToken, uniqueIDs, infoByCh, nil, opts.ShortsOnly)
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

func (g *GoogleService) enrichVideosInternal(
	ctx context.Context,
	accessToken string,
	videoIDs []string,
	infoByCh map[string]channelUploadInfo,
	reasonByVideoID map[string]string,
	shortsOnly bool,
) ([]models.Video, error) {
	base := strings.TrimRight(g.YouTubeAPIBase, "/")
	if base == "" {
		base = "https://www.googleapis.com/youtube/v3"
	}

	var out []models.Video
	seen := make(map[string]bool, len(videoIDs))
	for start := 0; start < len(videoIDs); start += 50 {
		end := start + 50
		if end > len(videoIDs) {
			end = len(videoIDs)
		}
		endpoint := base + "/videos?part=snippet,contentDetails,statistics,status&id=" + url.QueryEscape(strings.Join(videoIDs[start:end], ","))
		var vResp struct {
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
		_, _, err := g.ytGetJSONWithRetry(ctx, accessToken, endpoint, &vResp)
		if err != nil {
			if errors.Is(err, ErrYouTubeUnauthorized) || errors.Is(err, ErrYouTubeQuotaExceeded) {
				return nil, err
			}
			continue
		}
		for _, it := range vResp.Items {
			if seen[it.ID] {
				continue
			}
			seen[it.ID] = true
			if it.Status != nil && (strings.EqualFold(it.Status.PrivacyStatus, "private") || !it.Status.Embeddable) {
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
			if info, ok := infoByCh[it.Snippet.ChannelID]; ok {
				avatar = info.AvatarURL
				subsCount = info.SubscribersCount
			}
			reason := ""
			if reasonByVideoID != nil {
				reason = reasonByVideoID[it.ID]
			}
			if reason == "" && it.Snippet.ChannelTitle != "" {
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
				AvailabilityStatus:  "available",
				Status:              "ready",
				Tags:                it.Snippet.Tags,
				SubscribedToChannel: true,
				PersonalizedReason:  reason,
			})
		}
	}
	return out, nil
}

// FetchVideosByIDsWithOAuth fetches and enriches specific video IDs (e.g. from activities.list) using user OAuth.
func (g *GoogleService) FetchVideosByIDsWithOAuth(ctx context.Context, accessToken string, videoIDs []string, reason string) ([]models.Video, error) {
	if len(videoIDs) == 0 {
		return nil, nil
	}
	reasonMap := make(map[string]string, len(videoIDs))
	if reason != "" {
		for _, id := range videoIDs {
			reasonMap[id] = reason
		}
	}
	return g.enrichVideosInternal(ctx, accessToken, videoIDs, nil, reasonMap, false)
}

func mapCategoryID(id string) string {
	switch id {
	case "1":
		return "Movies and trailers"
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
