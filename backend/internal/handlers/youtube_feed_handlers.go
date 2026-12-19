package handlers

import (
	"context"
	"errors"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

// GetYouTubeLikedVideos retrieves actual liked videos from the user's connected YouTube account
// via videos.list?myRating=like (or relatedPlaylists.likes fallback) with explicit error differentiation.
func (s *Server) GetYouTubeLikedVideos(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()

	claims, _ := middleware.ClaimsFromContext(r.Context())
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	forceRefresh := r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1"
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 50 {
		limit = 50
	}

	conn, err := s.resolveYouTubeConnection(r, claims.UserID)
	if err != nil || conn == nil || s.Google == nil {
		writeJSON(w, http.StatusOK, models.YouTubeLikedVideosResponse{
			Connected:    false,
			Items:        []models.Video{},
			ScopeOK:      false,
			ErrorCode:    "not_connected",
			ErrorMessage: "Connect your YouTube account to view your liked YouTube videos.",
			Source:       "disconnected",
		})
		return
	}

	accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn)
	if tokErr != nil {
		writeJSON(w, http.StatusOK, models.YouTubeLikedVideosResponse{
			Connected:       true,
			Channel:         conn,
			Items:           []models.Video{},
			ScopeOK:         auth.HasYouTubeReadScope(conn.Scope),
			ErrorCode:       "token_expired",
			ErrorMessage:    "Your Google authorization expired. Please reconnect your YouTube account.",
			ReconnectNeeded: true,
			Source:          "token_expired",
		})
		return
	}
	if updatedConn != nil {
		s.persistYouTubeConnection(ctx, w, *updatedConn)
		conn = updatedConn
	}

	res, fetchErr := s.Google.FetchYouTubeLikedVideos(ctx, conn, accessTok, pageToken, limit, forceRefresh)
	if fetchErr != nil && res != nil {
		writeJSON(w, http.StatusOK, res)
		return
	}
	if res == nil {
		writeJSON(w, http.StatusOK, models.YouTubeLikedVideosResponse{
			Connected:    true,
			Channel:      conn,
			Items:        []models.Video{},
			ScopeOK:      true,
			ErrorCode:    "api_unavailable",
			ErrorMessage: "Couldn't load your YouTube Liked Videos right now. Tap to retry.",
			Source:       "api_unavailable",
		})
		return
	}
	if res.LikesPlaylistID != "" && conn.LikesPlaylistID == "" {
		connCopy := *conn
		connCopy.LikesPlaylistID = res.LikesPlaylistID
		s.persistYouTubeConnection(ctx, w, connCopy)
	}
	writeJSON(w, http.StatusOK, res)
}

// GetYouTubeSubscriptionsFeed returns the authenticated user's connected YouTube subscriptions
// (paginated up to YouTube API's 1,000 limit) and latest uploaded videos from those channels.
func (s *Server) GetYouTubeSubscriptionsFeed(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	claims, _ := middleware.ClaimsFromContext(r.Context())
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	channelFilter := strings.TrimSpace(r.URL.Query().Get("channelId"))
	subSort := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("subSort")))
	if subSort == "" {
		subSort = "relevance"
	}
	subPageToken := strings.TrimSpace(r.URL.Query().Get("subPageToken"))
	forceRefresh := r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1"
	channelsOnly := r.URL.Query().Get("channelsOnly") == "true" || r.URL.Query().Get("channelsOnly") == "1"

	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 50 {
		limit = 24
	}

	conn, err := s.resolveYouTubeConnection(r, claims.UserID)
	if err != nil || conn == nil || s.Google == nil {
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected:    false,
			Channels:     []models.Channel{},
			Items:        []models.Video{},
			Page:         page,
			Limit:        limit,
			SubSort:      subSort,
			ErrorCode:    "not_connected",
			ErrorMessage: "Connect your YouTube account to view your subscriptions and latest uploads.",
			Source:       "disconnected",
		})
		return
	}

	if !auth.HasYouTubeReadScope(conn.Scope) {
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected:       true,
			Channel:         conn,
			Channels:        []models.Channel{},
			Items:           []models.Video{},
			Page:            page,
			Limit:           limit,
			SubSort:         subSort,
			ErrorCode:       "missing_scope",
			ErrorMessage:    "Required YouTube read permission is missing. Please reconnect your YouTube account.",
			ReconnectNeeded: true,
			Source:          "missing_scope",
		})
		return
	}

	accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn)
	if tokErr != nil {
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected:       true,
			Channel:         conn,
			Channels:        []models.Channel{},
			Items:           []models.Video{},
			Page:            page,
			Limit:           limit,
			SubSort:         subSort,
			Source:          "token_expired",
			ErrorCode:       "token_expired",
			ErrorMessage:    "Your YouTube authorization expired. Please reconnect your YouTube account.",
			ReconnectNeeded: true,
			PermissionNotes: []string{"Your YouTube connection expired. Please reconnect your YouTube account."},
		})
		return
	}
	if updatedConn != nil {
		s.persistYouTubeConnection(ctx, w, *updatedConn)
		conn = updatedConn
	}

	subPage, subErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, claims.UserID, subPageToken, subSort, forceRefresh)
	if subErr != nil {
		switch {
		case errors.Is(subErr, auth.ErrYouTubeUnauthorized):
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				SubSort:         subSort,
				Source:          "token_expired",
				ErrorCode:       "token_expired",
				ErrorMessage:    "YouTube permission expired or was revoked. Please reconnect your account.",
				ReconnectNeeded: true,
				PermissionNotes: []string{"YouTube permission expired or was revoked. Please reconnect your account."},
			})
		case errors.Is(subErr, auth.ErrYouTubeForbiddenScope):
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				SubSort:         subSort,
				Source:          "missing_scope",
				ErrorCode:       "missing_scope",
				ErrorMessage:    "YouTube account permissions prevented reading subscriptions. Reconnect to grant access.",
				ReconnectNeeded: true,
				PermissionNotes: []string{"YouTube account permissions prevented reading subscriptions."},
			})
		case errors.Is(subErr, auth.ErrYouTubeQuotaExceeded):
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				SubSort:         subSort,
				Source:          "quota_exceeded",
				ErrorCode:       "quota_exceeded",
				ErrorMessage:    "More subscription updates will be available soon. Please try again later.",
				QuotaLimited:    true,
				PermissionNotes: []string{"More subscription updates will be available soon. Please try again later."},
			})
		default:
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				SubSort:         subSort,
				Source:          "api_unavailable",
				ErrorCode:       "api_unavailable",
				ErrorMessage:    "Unable to load YouTube subscriptions right now. Tap Refresh to try again.",
				PermissionNotes: []string{"Unable to load YouTube subscriptions right now."},
			})
		}
		return
	}

	subs := subPage.Channels
	if subs == nil {
		subs = []models.Channel{}
	}
	if channelsOnly {
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected:        true,
			Channel:          conn,
			Channels:         subs,
			Items:            []models.Video{},
			Page:             page,
			Limit:            limit,
			Total:            0,
			TotalChannels:    len(subs),
			HasMore:          false,
			NextSubPageToken: subPage.NextPageToken,
			HasMoreChannels:  subPage.HasMore,
			SubSort:          subSort,
			MaxReachableNote: subPage.MaxReachableNote,
			Source:           "youtube_subscriptions",
		})
		return
	}
	targetSubs := subs
	if channelFilter != "" {
		var matched []models.Channel
		normFilter := strings.TrimPrefix(channelFilter, "yt_")
		for _, ch := range subs {
			if ch.ID == channelFilter || ch.SourceID == normFilter {
				matched = append(matched, ch)
				break
			}
		}
		if len(matched) == 0 {
			matched = []models.Channel{{ID: "yt_" + normFilter, SourceID: normFilter, SourceType: models.SourceYouTube}}
		}
		targetSubs = matched
	}

	// Fetch uploads progressively in cached batches of 36 channels until the requested page slice is filled
	const channelsPerBatch = 36
	needCount := page * limit
	var allVideos []models.Video
	seenVid := make(map[string]bool)
	var vidErr error
	nextOffset := 0
	matchesFilter := func(v models.Video) bool {
		if channelFilter != "" && v.ChannelID != channelFilter && strings.TrimPrefix(v.ChannelID, "yt_") != strings.TrimPrefix(channelFilter, "yt_") {
			return false
		}
		if q != "" {
			hay := strings.ToLower(v.Title + " " + v.ChannelName + " " + v.Category)
			if !strings.Contains(hay, q) {
				return false
			}
		}
		return true
	}
	matchedSoFar := 0
	for nextOffset < len(targetSubs) {
		batchVids, bErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, claims.UserID, targetSubs, auth.SubFeedOptions{
			ChannelOffset:    nextOffset,
			MaxChannels:      channelsPerBatch,
			VideosPerChannel: 5,
			ForceRefresh:     forceRefresh,
		})
		nextOffset += channelsPerBatch
		if bErr != nil {
			vidErr = bErr
			if len(allVideos) == 0 {
				break
			}
			// Continue with already-loaded items; partial error is surfaced below
			break
		}
		for _, v := range batchVids {
			if seenVid[v.ID] {
				continue
			}
			seenVid[v.ID] = true
			allVideos = append(allVideos, v)
			if matchesFilter(v) {
				matchedSoFar++
			}
		}
		if matchedSoFar > needCount {
			break
		}
	}
	sort.SliceStable(allVideos, func(i, j int) bool {
		return allVideos[i].PublishedAt.After(allVideos[j].PublishedAt)
	})
	var notes []string
	var errCode, errMsg string
	quotaLimited := false
	reconnectNeeded := false
	if vidErr != nil {
		switch {
		case errors.Is(vidErr, auth.ErrYouTubeQuotaExceeded):
			quotaLimited = true
			errCode = "quota_exceeded"
			errMsg = "More subscription videos will be available soon. Please try again later."
			notes = append(notes, errMsg)
		case errors.Is(vidErr, auth.ErrYouTubeUnauthorized):
			reconnectNeeded = true
			errCode = "token_expired"
			errMsg = "Please reconnect your YouTube account to refresh subscription videos."
			notes = append(notes, errMsg)
		default:
			errCode = "api_unavailable"
			errMsg = "Some channel uploads could not be loaded right now."
			notes = append(notes, errMsg)
		}
	}

	filteredVideos := make([]models.Video, 0, len(allVideos))
	for _, v := range allVideos {
		if !matchesFilter(v) {
			continue
		}
		filteredVideos = append(filteredVideos, v)
	}

	total := len(filteredVideos)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}
	pageItems := filteredVideos[start:end]
	if pageItems == nil {
		pageItems = []models.Video{}
	}
	if subs == nil {
		subs = []models.Channel{}
	}
	hasMoreVideos := end < total || (nextOffset < len(targetSubs) && errCode == "")

	writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
		Connected:        true,
		Channel:          conn,
		Channels:         subs,
		Items:            pageItems,
		Page:             page,
		Limit:            limit,
		Total:            total,
		TotalChannels:    len(subs),
		HasMore:          hasMoreVideos,
		NextSubPageToken: subPage.NextPageToken,
		HasMoreChannels:  subPage.HasMore,
		SubSort:          subSort,
		MaxReachableNote: subPage.MaxReachableNote,
		Source:           "youtube_subscriptions",
		PermissionNotes:  notes,
		ErrorCode:        errCode,
		ErrorMessage:     errMsg,
		QuotaLimited:     quotaLimited,
		ReconnectNeeded:  reconnectNeeded,
	})
}

type personalizedFeedResult struct {
	Items         []models.Video
	ActivityCheck *models.YouTubeActivityCheck
	ChannelTitle  string
	NextPageToken string
	Total         int
	FailedSources []string
	FeedBreakdown map[string]int
	EndOfFeed     bool
}

type cachedHomePool struct {
	Items           []models.Video
	ActivityCheck   *models.YouTubeActivityCheck
	FailedSources   []string
	Breakdown       map[string]int
	DiscoveryCursor string
}

func (s *Server) buildPersonalizedHomeFeed(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, pageToken string, limit int, forceRefresh bool) *personalizedFeedResult {
	return s.buildPersonalizedHomeFeedWithTopics(ctx, w, r, userID, pageToken, limit, forceRefresh, nil)
}

func (s *Server) buildPersonalizedHomeFeedWithTopics(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, pageToken string, limit int, forceRefresh bool, topicHints []string) *personalizedFeedResult {
	if userID == "" && len(topicHints) == 0 {
		return nil
	}
	var conn *models.YouTubeConnection
	var accessTok string
	if userID != "" && s.Google != nil {
		if c, err := s.resolveYouTubeConnection(r, userID); err == nil && c != nil {
			if tok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, c); tokErr == nil {
				accessTok = tok
				if updatedConn != nil {
					s.persistYouTubeConnection(ctx, w, *updatedConn)
					c = updatedConn
				}
				conn = c
			}
		}
	}

	channelTitle := ""
	if conn != nil {
		channelTitle = conn.ChannelTitle
	}

	if limit <= 0 || limit > 50 {
		limit = 24
	}

	blockedVideos, blockedChannels := s.recommendationFeedbackSets(ctx, userID)
	poolCacheKey := "yt:homefy:" + userID
	if userID == "" && len(topicHints) > 0 {
		poolCacheKey = "yt:homefy:anon:" + strings.ToLower(strings.Join(topicHints, ","))
	}
	if pageToken == "" && !forceRefresh && s.Google != nil {
		if pool, ok := s.getCachedHomePool(poolCacheKey); ok && len(pool.Items) > 0 {
			filtered := filterAndDiversifyFeed(pool.Items, blockedVideos, blockedChannels)
			end := limit
			if end > len(filtered) {
				end = len(filtered)
			}
			nextTok := ""
			if end < len(filtered) || pool.DiscoveryCursor != "" {
				nextTok = "fy:" + strconv.Itoa(end) + ":" + pool.DiscoveryCursor
			} else if s.IT != nil && s.IT.Enabled() {
				nextTok = "ithome:"
			} else if s.YT != nil && s.YT.Enabled() {
				nextTok = "srch:"
			}
			return &personalizedFeedResult{
				Items:         filtered[:end],
				ActivityCheck: pool.ActivityCheck,
				ChannelTitle:  channelTitle,
				NextPageToken: nextTok,
				Total:         len(filtered),
				FailedSources: pool.FailedSources,
				FeedBreakdown: pool.Breakdown,
				EndOfFeed:     nextTok == "",
			}
		}
	}

	if strings.HasPrefix(pageToken, "fy:") {
		rest := strings.TrimPrefix(pageToken, "fy:")
		parts := strings.SplitN(rest, ":", 2)
		offset, _ := strconv.Atoi(parts[0])
		discCursor := ""
		if len(parts) == 2 {
			discCursor = parts[1]
		}
		if s.YT != nil {
			// Check cached personalized pool first before making new upstream calls
			if offset > 0 {
				var pool *models.CachedHomePool
				if s.Google != nil {
					if poolVal, ok := s.getCachedHomePool(poolCacheKey); ok {
						pool = &poolVal
					}
				}
				if pool != nil && offset < len(pool.Items) {
					end := offset + limit
					if end > len(pool.Items) {
						end = len(pool.Items)
					}
					nextTok := ""
					if end < len(pool.Items) {
						nextTok = "fy:" + strconv.Itoa(end) + ":" + pool.DiscoveryCursor
					} else if pool.DiscoveryCursor != "" {
						nextTok = "fy:" + strconv.Itoa(end) + ":" + pool.DiscoveryCursor
					} else if s.IT != nil && s.IT.Enabled() {
						nextTok = "ithome:"
					} else if s.YT.Enabled() {
						nextTok = "srch:"
					}
					return &personalizedFeedResult{
						Items:         filterAndDiversifyFeed(pool.Items[offset:end], blockedVideos, blockedChannels),
						ActivityCheck: pool.ActivityCheck,
						ChannelTitle:  channelTitle,
						NextPageToken: nextTok,
						Total:         len(pool.Items),
						FailedSources: pool.FailedSources,
						FeedBreakdown: pool.Breakdown,
						EndOfFeed:     nextTok == "",
					}
				}
			}
			// Extend with public discovery once personalized pool offset reaches the end
			if s.YT.Enabled() && discCursor != "" && discCursor != "done" {
				ytRes, ytErr := s.YT.FetchPopularPagedWithRegion(ctx, "", "IN", discCursor, 50)
				if ytErr == nil && ytRes != nil && len(ytRes.Videos) > 0 {
					for i := range ytRes.Videos {
						ytRes.Videos[i].PersonalizedReason = "Popular right now"
					}
					nextTok := ""
					if ytRes.NextPageToken != "" {
						nextTok = "fy:" + strconv.Itoa(offset+len(ytRes.Videos)) + ":" + ytRes.NextPageToken
					} else if s.IT != nil && s.IT.Enabled() {
						nextTok = "ithome:"
					} else {
						nextTok = "srch:"
					}
					return &personalizedFeedResult{
						Items:         ytRes.Videos,
						ChannelTitle:  channelTitle,
						NextPageToken: nextTok,
						Total:         offset + len(ytRes.Videos),
						EndOfFeed:     nextTok == "",
					}
				}
			}
		}
		if s.IT != nil && s.IT.Enabled() {
			if itRes, itErr := s.IT.GetHomeFeed(ctx, "", ""); itErr == nil && itRes != nil && len(itRes.Videos) > 0 {
				nextTok := ""
				if itRes.NextPageToken != "" {
					nextTok = "ithome:" + itRes.NextPageToken
				}
				return &personalizedFeedResult{
					Items:         itRes.Videos,
					ChannelTitle:  channelTitle,
					NextPageToken: nextTok,
					Total:         offset + len(itRes.Videos),
					EndOfFeed:     nextTok == "",
				}
			}
		}
		return &personalizedFeedResult{
			Items:        []models.Video{},
			ChannelTitle: channelTitle,
			EndOfFeed:    true,
		}
	}

	// Build rich personalized pool concurrently on initial page load
	var (
		actCheck     *models.YouTubeActivityCheck
		actIDs       []string
		actVids      []models.Video
		likedRes     *models.YouTubeLikedVideosResponse
		likedErr     error
		subPage      *auth.SubscriptionsPageResult
		subErr       error
		subVids      []models.Video
		subVidErr    error
		popAll       *youtube.SearchResponse
		popAllErr    error
		itHomeRes    *innertube.RelatedResponse
		prefs        *models.UserPreferences
		hist         []models.Video
		importedHist *models.ImportedWatchHistorySummary
		userPls      []models.Playlist
		localLiked   []models.Video
		watchLater   []models.Video
		searchHist   []models.SearchHistoryItem
		localChans   []models.Channel
		localSubVs   []models.Video
	)

	var wg sync.WaitGroup

	// Local store reads (fast, in-memory)
	if userID != "" {
		prefs, _ = s.Store.GetUserPreferences(ctx, userID)
		hist, _ = s.Store.ListWatchHistory(ctx, userID)
		if config.EnableYouTubeHistoryImport {
			importedHist, _ = s.Store.GetImportedHistory(ctx, userID, 250)
		}
		userPls, _ = s.Store.ListUserPlaylists(ctx, userID)
		localLiked, _ = s.Store.ListLikedVideos(ctx, userID)
		watchLater, _ = s.Store.ListWatchLater(ctx, userID)
		searchHist, _ = s.Store.ListSearchHistory(ctx, userID, 10)
		localChans, localSubVs, _ = s.Store.ListSubscriptions(ctx, userID)
	}

	hasYouTubeOAuth := conn != nil && accessTok != "" && s.Google != nil
	hasImported := importedHist != nil && importedHist.Count > 0
	hasLocalSignals := len(hist) > 0 || hasImported || len(localLiked) > 0 || len(watchLater) > 0 || len(userPls) > 0 || len(searchHist) > 0 || len(localChans) > 0 || (prefs != nil && len(prefs.PreferredCategories) > 0) || len(topicHints) > 0
	if !hasYouTubeOAuth && !hasLocalSignals {
		return nil
	}

	if hasYouTubeOAuth {
		wg.Add(3)
		go func() {
			defer wg.Done()
			actCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
			defer cancel()
			actCheck, actIDs = s.Google.FetchHomeActivities(actCtx, accessTok, userID, "")
			if len(actIDs) > 0 {
				if v, err := s.Google.FetchVideosByIDsWithOAuth(actCtx, accessTok, actIDs, "From your home activity"); err == nil {
					actVids = v
				}
			}
		}()
		go func() {
			defer wg.Done()
			likedRes, likedErr = s.Google.FetchYouTubeLikedVideos(ctx, conn, accessTok, "", 30, forceRefresh)
		}()
		go func() {
			defer wg.Done()
			subPage, subErr = s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, "", "relevance", forceRefresh)
			if subErr == nil && subPage != nil && len(subPage.Channels) > 0 {
				subVids, subVidErr = s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subPage.Channels, auth.SubFeedOptions{
					MaxChannels:      36,
					VideosPerChannel: 4,
					ForceRefresh:     forceRefresh,
				})
			}
		}()
	}

	if s.YT != nil && s.YT.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			popAll, popAllErr = s.YT.FetchPopularPagedWithRegionFresh(ctx, "", "IN", "", 50, forceRefresh)
		}()
	} else if s.IT != nil && s.IT.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if res, err := s.IT.GetHomeFeed(ctx, "", ""); err == nil {
				itHomeRes = res
			}
		}()
	}

	wg.Wait()

	var candidates []models.Video
	seen := make(map[string]bool)
	var failedSources []string
	breakdown := map[string]int{
		"subscriptions": 0,
		"liked_related": 0,
		"interests":     0,
		"discovery":     0,
	}

	addCandidate := func(v models.Video, bucket string) {
		if v.ID == "" || seen[v.ID] || v.AvailabilityStatus == "private" {
			return
		}
		if blockedVideos[v.ID] || (v.ChannelID != "" && blockedChannels[v.ChannelID]) {
			return
		}
		seen[v.ID] = true
		candidates = append(candidates, v)
		if bucket != "" {
			breakdown[bucket]++
		}
	}

	for _, v := range actVids {
		addCandidate(v, "subscriptions")
	}

	likedChannelWeights := make(map[string]float64)
	likedCatWeights := make(map[string]float64)
	if likedErr != nil {
		failedSources = append(failedSources, "liked_videos")
	} else if likedRes != nil {
		for _, lv := range likedRes.Items {
			if lv.ChannelID != "" {
				likedChannelWeights[lv.ChannelID] += 18.0
			}
			if lv.Category != "" {
				likedCatWeights[strings.ToLower(lv.Category)] += 16.0
			}
		}
	}
	for _, lv := range localLiked {
		if lv.ChannelID != "" {
			likedChannelWeights[lv.ChannelID] += 18.0
		}
		if lv.Category != "" {
			likedCatWeights[strings.ToLower(lv.Category)] += 16.0
		}
	}

	subChannelSet := make(map[string]bool)
	for _, ch := range localChans {
		subChannelSet[ch.ID] = true
	}
	for _, v := range localSubVs {
		addCandidate(v, "subscriptions")
	}
	if subErr != nil {
		failedSources = append(failedSources, "subscriptions")
	} else if subPage != nil && len(subPage.Channels) > 0 {
		for _, ch := range subPage.Channels {
			subChannelSet[ch.ID] = true
		}
		if subVidErr != nil {
			failedSources = append(failedSources, "subscription_uploads")
		} else {
			for _, v := range subVids {
				addCandidate(v, "subscriptions")
			}
		}
	}

	var discCursor string
	if s.YT != nil && s.YT.Enabled() {
		targetCat := ""
		if prefs != nil && len(prefs.PreferredCategories) > 0 {
			targetCat = prefs.PreferredCategories[0]
		} else if len(likedCatWeights) > 0 {
			bestW := -1.0
			for cat, w := range likedCatWeights {
				if w > bestW {
					bestW = w
					targetCat = cat
				}
			}
		} else if len(hist) > 0 && hist[0].Category != "" {
			targetCat = hist[0].Category
		}

		var likedSeedQuery string
		if likedRes != nil && len(likedRes.Items) > 0 {
			top := likedRes.Items[0]
			if top.ChannelName != "" {
				likedSeedQuery = top.ChannelName
			} else {
				likedSeedQuery = strings.Join(extractFeedTopicTokens(top.Title), " ")
			}
		} else if len(localLiked) > 0 {
			top := localLiked[0]
			if top.ChannelName != "" {
				likedSeedQuery = top.ChannelName
			} else {
				likedSeedQuery = strings.Join(extractFeedTopicTokens(top.Title), " ")
			}
		}
		var interestSeedQuery string
		if len(searchHist) > 0 && strings.TrimSpace(searchHist[0].Query) != "" {
			interestSeedQuery = searchHist[0].Query
		} else if importedHist != nil && len(importedHist.TopChannels) > 0 {
			interestSeedQuery = importedHist.TopChannels[0]
		} else if len(topicHints) > 0 {
			topHints := topicHints
			if len(topHints) > 2 {
				topHints = topHints[:2]
			}
			interestSeedQuery = strings.Join(topHints, " ")
		} else if len(hist) > 0 && hist[0].ChannelName != "" {
			interestSeedQuery = hist[0].ChannelName
		}

		var catPop *youtube.SearchResponse
		var searchPop *youtube.SearchResponse
		var likedTopicPop *youtube.SearchResponse
		var interestWG sync.WaitGroup
		if targetCat != "" {
			interestWG.Add(1)
			go func() {
				defer interestWG.Done()
				if r, err := s.YT.FetchPopularPagedWithRegion(ctx, targetCat, "IN", "", 25); err == nil {
					catPop = r
				}
			}()
		}
		if strings.TrimSpace(interestSeedQuery) != "" {
			interestWG.Add(1)
			go func(q string) {
				defer interestWG.Done()
				if r, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      q,
					SearchType: "video",
					Order:      "relevance",
					MaxResults: 12,
					Embeddable: true,
				}); err == nil {
					searchPop = r
				}
			}(interestSeedQuery)
		}
		if strings.TrimSpace(likedSeedQuery) != "" && !strings.EqualFold(strings.TrimSpace(likedSeedQuery), strings.TrimSpace(interestSeedQuery)) {
			interestWG.Add(1)
			go func(q string) {
				defer interestWG.Done()
				if r, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      q,
					SearchType: "video",
					Order:      "relevance",
					MaxResults: 12,
					Embeddable: true,
				}); err == nil {
					likedTopicPop = r
				}
			}(likedSeedQuery)
		}
		interestWG.Wait()

		if likedTopicPop != nil {
			for _, v := range likedTopicPop.Videos {
				v.PersonalizedReason = "Based on your liked videos"
				addCandidate(v, "liked_related")
			}
		}
		if catPop != nil {
			for _, v := range catPop.Videos {
				if _, fromLiked := likedCatWeights[strings.ToLower(targetCat)]; fromLiked {
					v.PersonalizedReason = "Based on your Liked Videos & interests"
					addCandidate(v, "liked_related")
				} else {
					v.PersonalizedReason = "Matches your interest: " + targetCat
					addCandidate(v, "interests")
				}
			}
		}
		if searchPop != nil {
			reason := "Related to your recent searches"
			if len(searchHist) == 0 && importedHist != nil && len(importedHist.TopChannels) > 0 {
				reason = "Inspired by your imported YouTube history"
			} else if len(searchHist) == 0 {
				reason = "Similar to channels you watch"
			}
			for _, v := range searchPop.Videos {
				v.PersonalizedReason = reason
				addCandidate(v, "interests")
			}
		}

		// Bound trending discovery so discovery complements rather than overwhelms personalized items.
		personalizedCount := breakdown["subscriptions"] + breakdown["liked_related"] + breakdown["interests"]
		maxDiscovery := 40
		if personalizedCount >= 18 {
			maxDiscovery = 14
		} else if personalizedCount >= 8 {
			maxDiscovery = 20
		}
		if popAllErr != nil {
			failedSources = append(failedSources, "regional_discovery")
		} else if popAll != nil {
			discCursor = popAll.NextPageToken
			addedDisc := 0
			for _, v := range popAll.Videos {
				if addedDisc >= maxDiscovery {
					break
				}
				if v.PersonalizedReason == "" {
					v.PersonalizedReason = "Popular right now"
				}
				before := len(candidates)
				addCandidate(v, "discovery")
				if len(candidates) > before {
					addedDisc++
				}
			}
		}
	}

	if itHomeRes != nil {
		for _, v := range itHomeRes.Videos {
			addCandidate(v, "discovery")
		}
		if discCursor == "" && itHomeRes.NextPageToken != "" {
			discCursor = "ithome:" + itHomeRes.NextPageToken
		}
	}

	if len(candidates) == 0 {
		return nil
	}

	var prefCats []string
	if prefs != nil {
		prefCats = prefs.PreferredCategories
	}
	var allLiked []models.Video
	if likedRes != nil {
		allLiked = append(allLiked, likedRes.Items...)
	}
	allLiked = append(allLiked, localLiked...)
	ranked := rankForYouVideosWithSignals(candidates, subChannelSet, prefCats, likedChannelWeights, likedCatWeights, hist, importedHist, userPls, allLiked, watchLater, searchHist, blockedVideos, blockedChannels)
	ranked = filterAndDiversifyFeed(ranked, blockedVideos, blockedChannels)

	s.setCachedHomePool(poolCacheKey, models.CachedHomePool{
		Items:           ranked,
		ActivityCheck:   actCheck,
		FailedSources:   failedSources,
		Breakdown:       breakdown,
		DiscoveryCursor: discCursor,
	})

	end := limit
	if end > len(ranked) {
		end = len(ranked)
	}
	nextTok := ""
	if strings.HasPrefix(discCursor, "ithome:") {
		nextTok = discCursor
	} else if end < len(ranked) || discCursor != "" {
		nextTok = "fy:" + strconv.Itoa(end) + ":" + discCursor
	} else if s.IT != nil && s.IT.Enabled() {
		nextTok = "ithome:"
	} else if s.YT != nil && s.YT.Enabled() {
		nextTok = "srch:"
	}

	return &personalizedFeedResult{
		Items:         ranked[:end],
		ActivityCheck: actCheck,
		ChannelTitle:  channelTitle,
		NextPageToken: nextTok,
		Total:         len(ranked),
		FailedSources: failedSources,
		FeedBreakdown: breakdown,
		EndOfFeed:     nextTok == "",
	}
}

func (s *Server) getCachedHomePool(key string) (models.CachedHomePool, bool) {
	if s.Google == nil {
		return models.CachedHomePool{}, false
	}
	return s.Google.GetHomePool(key)
}

func (s *Server) setCachedHomePool(key string, val models.CachedHomePool) {
	if s.Google == nil {
		return
	}
	s.Google.SetHomePool(key, val)
}

func rankForYouVideos(
	candidates []models.Video,
	subChannels map[string]bool,
	prefCategories []string,
	likedChannelWeights map[string]float64,
	likedCatWeights map[string]float64,
	history []models.Video,
	liked []models.Video,
	watchLater []models.Video,
	searchHistory []models.SearchHistoryItem,
) []models.Video {
	return rankForYouVideosWithFeedback(
		candidates,
		subChannels,
		prefCategories,
		likedChannelWeights,
		likedCatWeights,
		history,
		liked,
		watchLater,
		searchHistory,
		nil,
		nil,
	)
}

func (s *Server) recommendationFeedbackSets(ctx context.Context, userID string) (map[string]bool, map[string]bool) {
	blockedVideos := make(map[string]bool)
	blockedChannels := make(map[string]bool)
	if s == nil || s.Store == nil || userID == "" {
		return blockedVideos, blockedChannels
	}
	items, err := s.Store.ListRecommendationFeedback(ctx, userID)
	if err != nil {
		return blockedVideos, blockedChannels
	}
	for _, fb := range items {
		switch fb.FeedbackType {
		case "not_interested":
			if fb.VideoID != "" {
				blockedVideos[fb.VideoID] = true
			}
		case "dont_recommend_channel":
			if fb.ChannelID != "" {
				blockedChannels[fb.ChannelID] = true
			}
		}
	}
	return blockedVideos, blockedChannels
}

func normalizeFeedThumbKey(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return strings.ToLower(trimmed)
	}
	host := strings.ToLower(u.Host)
	path := strings.ToLower(u.Path)
	if strings.Contains(host, "ytimg.com") {
		parts := strings.Split(strings.Trim(path, "/"), "/")
		if len(parts) >= 2 && parts[0] == "vi" {
			return "ytimg:" + parts[1]
		}
	}
	return host + path
}

func normalizeFeedTitleKey(title string) string {
	var b strings.Builder
	lastSpace := true
	for _, r := range strings.ToLower(strings.TrimSpace(title)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			lastSpace = false
		} else if !lastSpace {
			b.WriteByte(' ')
			lastSpace = true
		}
	}
	return strings.TrimSpace(b.String())
}

func extractFeedTopicTokens(text string) []string {
	var tokens []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() >= 4 {
			tok := cur.String()
			switch tok {
			case "this", "that", "with", "from", "your", "have", "what", "when", "where", "how", "video", "official", "full", "episode", "live":
			default:
				tokens = append(tokens, tok)
			}
		}
		cur.Reset()
	}
	for _, r := range strings.ToLower(text) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			cur.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	return tokens
}

// filterAndDiversifyFeed removes explicitly blocked items/channels, eliminates
// duplicate IDs/thumbnails/titles, and prevents single-channel or single-category bursts.
func filterAndDiversifyFeed(items []models.Video, blockedVideos, blockedChannels map[string]bool) []models.Video {
	if len(items) == 0 {
		return items
	}
	deduped := make([]models.Video, 0, len(items))
	seenID := make(map[string]bool, len(items))
	seenThumb := make(map[string]bool, len(items))
	seenChThumb := make(map[string]bool, len(items))
	seenTitle := make(map[string]bool, len(items))

	for _, v := range items {
		if v.ID == "" || seenID[v.ID] || v.DislikedByMe {
			continue
		}
		if blockedVideos != nil && blockedVideos[v.ID] {
			continue
		}
		if blockedChannels != nil && v.ChannelID != "" && blockedChannels[v.ChannelID] {
			continue
		}
		tk := normalizeFeedThumbKey(v.ThumbnailURL)
		nk := normalizeFeedTitleKey(v.Title)
		chThumbKey := ""
		if v.ChannelID != "" && tk != "" {
			chThumbKey = v.ChannelID + "|" + tk
		}
		if tk != "" && !strings.HasPrefix(tk, "example.com") && seenThumb[tk] {
			continue
		}
		if chThumbKey != "" && seenChThumb[chThumbKey] {
			continue
		}
		if nk != "" && len(nk) >= 12 && seenTitle[nk] {
			continue
		}
		seenID[v.ID] = true
		if tk != "" && !strings.HasPrefix(tk, "example.com") {
			seenThumb[tk] = true
		}
		if chThumbKey != "" {
			seenChThumb[chThumbKey] = true
		}
		if nk != "" {
			seenTitle[nk] = true
		}
		deduped = append(deduped, v)
	}

	if len(deduped) <= 3 {
		return deduped
	}

	const maxPerChannel = 2
	const maxConsecCategory = 2
	chCounts := make(map[string]int, len(deduped))
	primary := make([]models.Video, 0, len(deduped))
	deferred := make([]models.Video, 0)
	prevCh := ""
	prevCat := ""
	catRun := 0

	for _, v := range deduped {
		chKey := v.ChannelID
		if chKey == "" {
			chKey = strings.ToLower(strings.TrimSpace(v.ChannelName))
		}
		catKey := strings.ToLower(strings.TrimSpace(v.Category))
		sameConsecCh := chKey != "" && chKey == prevCh
		exceedCh := chKey != "" && chCounts[chKey] >= maxPerChannel
		exceedCat := catKey != "" && catKey == prevCat && catRun >= maxConsecCategory

		if sameConsecCh || exceedCh || exceedCat {
			deferred = append(deferred, v)
			continue
		}
		primary = append(primary, v)
		if chKey != "" {
			chCounts[chKey]++
			prevCh = chKey
		} else {
			prevCh = ""
		}
		if catKey != "" && catKey == prevCat {
			catRun++
		} else {
			prevCat = catKey
			catRun = 1
		}
	}

	// Second pass: place deferred items in positions that avoid adjacent channel duplicates if possible.
	for _, v := range deferred {
		chKey := v.ChannelID
		if len(primary) == 0 || chKey == "" || primary[len(primary)-1].ChannelID != chKey {
			primary = append(primary, v)
			continue
		}
		inserted := false
		for i := 1; i < len(primary); i++ {
			if primary[i-1].ChannelID != chKey && primary[i].ChannelID != chKey {
				primary = append(primary[:i+1], primary[i:]...)
				primary[i] = v
				inserted = true
				break
			}
		}
		if !inserted {
			primary = append(primary, v)
		}
	}

	return primary
}

func rankForYouVideosWithFeedback(
	candidates []models.Video,
	subChannels map[string]bool,
	prefCategories []string,
	likedChannelWeights map[string]float64,
	likedCatWeights map[string]float64,
	history []models.Video,
	liked []models.Video,
	watchLater []models.Video,
	searchHistory []models.SearchHistoryItem,
	blockedVideos map[string]bool,
	blockedChannels map[string]bool,
) []models.Video {
	return rankForYouVideosWithSignals(
		candidates,
		subChannels,
		prefCategories,
		likedChannelWeights,
		likedCatWeights,
		history,
		nil,
		nil,
		liked,
		watchLater,
		searchHistory,
		blockedVideos,
		blockedChannels,
	)
}

func rankForYouVideosWithSignals(
	candidates []models.Video,
	subChannels map[string]bool,
	prefCategories []string,
	likedChannelWeights map[string]float64,
	likedCatWeights map[string]float64,
	history []models.Video,
	importedHistory *models.ImportedWatchHistorySummary,
	playlists []models.Playlist,
	liked []models.Video,
	watchLater []models.Video,
	searchHistory []models.SearchHistoryItem,
	blockedVideos map[string]bool,
	blockedChannels map[string]bool,
) []models.Video {
	catWeights := make(map[string]float64)
	chWeights := make(map[string]float64)
	chNameWeights := make(map[string]float64)
	chWatchFreq := make(map[string]int)
	topicWeights := make(map[string]float64)

	for k, v := range likedChannelWeights {
		chWeights[k] += v
	}
	for k, v := range likedCatWeights {
		catWeights[k] += v
	}
	for _, cat := range prefCategories {
		if cat != "" {
			catWeights[strings.ToLower(cat)] += 26.0
		}
	}
	watched := make(map[string]models.Video, len(history))
	for idx, h := range history {
		watched[h.ID] = h
		recencyWeight := math.Max(4.0, 14.0-float64(idx)*0.5)
		engagementMult := 1.0
		if h.Completed || h.CompletionPercent >= 60.0 || h.WatchDurationSeconds >= 90 {
			engagementMult = 1.7
		} else if h.CompletionPercent > 0 && h.CompletionPercent < 10.0 && h.DurationSeconds >= 60 {
			engagementMult = 0.25
		}
		w := recencyWeight * engagementMult
		if h.Category != "" {
			catWeights[strings.ToLower(h.Category)] += w
		}
		if h.ChannelID != "" {
			chWeights[h.ChannelID] += w
			chWatchFreq[h.ChannelID]++
		}
		if h.ChannelName != "" {
			chNameWeights[strings.ToLower(strings.TrimSpace(h.ChannelName))] += w * 0.6
		}
		if engagementMult >= 1.0 {
			for _, tok := range extractFeedTopicTokens(h.Title + " " + strings.Join(h.Tags, " ")) {
				topicWeights[tok] += 2.8 * engagementMult
			}
		}
	}
	importedWatched := make(map[string]bool)
	if importedHistory != nil {
		for idx, ih := range importedHistory.Items {
			if ih.VideoID != "" {
				importedWatched[ih.VideoID] = true
			}
			w := math.Max(2.0, 10.0-float64(idx)*0.08)
			if ih.ChannelID != "" {
				chWeights[ih.ChannelID] += w
				chWatchFreq[ih.ChannelID]++
			}
			if ih.ChannelName != "" {
				chNameWeights[strings.ToLower(strings.TrimSpace(ih.ChannelName))] += w * 0.85
			}
			for _, tok := range extractFeedTopicTokens(ih.Title) {
				topicWeights[tok] += 1.6
			}
		}
	}
	for _, pl := range playlists {
		for _, tok := range extractFeedTopicTokens(pl.Title + " " + pl.Description) {
			topicWeights[tok] += 2.4
		}
		for _, item := range pl.Items {
			if item.ChannelID != "" {
				chWeights[item.ChannelID] += 11.0
			}
			if item.Category != "" {
				catWeights[strings.ToLower(item.Category)] += 12.0
			}
		}
	}
	for _, l := range liked {
		if l.Category != "" {
			catWeights[strings.ToLower(l.Category)] += 18.0
		}
		if l.ChannelID != "" {
			chWeights[l.ChannelID] += 16.0
		}
		for _, tok := range extractFeedTopicTokens(l.Title + " " + strings.Join(l.Tags, " ")) {
			topicWeights[tok] += 3.2
		}
	}
	for _, wl := range watchLater {
		if wl.Category != "" {
			catWeights[strings.ToLower(wl.Category)] += 13.0
		}
		if wl.ChannelID != "" {
			chWeights[wl.ChannelID] += 11.0
		}
		for _, tok := range extractFeedTopicTokens(wl.Title) {
			topicWeights[tok] += 2.0
		}
	}
	var searchTerms []string
	for idx, sh := range searchHistory {
		searchWeight := math.Max(5.0, 14.0-float64(idx)*1.2)
		for _, word := range strings.Fields(strings.ToLower(sh.Query)) {
			if len(word) >= 3 {
				searchTerms = append(searchTerms, word)
				topicWeights[word] += searchWeight
			}
		}
	}

	type scoredItem struct {
		video models.Video
		score float64
	}
	now := time.Now().UTC()
	scored := make([]scoredItem, 0, len(candidates))
	for _, v := range candidates {
		if blockedVideos != nil && blockedVideos[v.ID] {
			continue
		}
		if blockedChannels != nil && v.ChannelID != "" && blockedChannels[v.ChannelID] {
			continue
		}
		s := 0.0
		if subChannels[v.ChannelID] || v.SubscribedToChannel {
			s += 48.0
			if v.PersonalizedReason == "" {
				v.PersonalizedReason = "From your subscriptions"
			}
		}
		if cw, ok := chWeights[v.ChannelID]; ok {
			s += math.Min(42.0, cw)
			if v.PersonalizedReason == "" {
				v.PersonalizedReason = "From channels you watch"
			}
		} else if chName := strings.ToLower(strings.TrimSpace(v.ChannelName)); chName != "" {
			if nw, ok := chNameWeights[chName]; ok {
				s += math.Min(30.0, nw)
				if v.PersonalizedReason == "" {
					v.PersonalizedReason = "Inspired by your watch history"
				}
			}
		}
		if freq := chWatchFreq[v.ChannelID]; freq > 1 {
			s += math.Min(14.0, float64(freq)*2.2)
		}
		if w, ok := catWeights[strings.ToLower(v.Category)]; ok {
			s += math.Min(36.0, w)
			if v.PersonalizedReason == "" && w >= 18.0 {
				v.PersonalizedReason = "Matches your interests"
			}
		}
		if len(searchTerms) > 0 || len(topicWeights) > 0 {
			hay := strings.ToLower(v.Title + " " + v.ChannelName + " " + v.Category + " " + strings.Join(v.Tags, " "))
			matchedSearch := false
			for _, term := range searchTerms {
				if strings.Contains(hay, term) {
					s += 11.0
					matchedSearch = true
					if v.PersonalizedReason == "" {
						v.PersonalizedReason = "Related to your recent searches"
					}
					break
				}
			}
			topicBonus := 0.0
			for _, tok := range extractFeedTopicTokens(v.Title + " " + strings.Join(v.Tags, " ")) {
				if tw, ok := topicWeights[tok]; ok {
					topicBonus += tw
				}
			}
			if topicBonus > 0 {
				s += math.Min(18.0, topicBonus)
				if !matchedSearch && v.PersonalizedReason == "" && topicBonus >= 6.0 {
					v.PersonalizedReason = "Similar to videos you watched"
				}
			}
		}
		ageHours := now.Sub(v.PublishedAt).Hours()
		switch {
		case ageHours <= 24:
			s += 22.0
		case ageHours <= 24*7:
			s += 14.0
		case ageHours <= 24*30:
			s += 6.0
		}
		if v.ViewsCount > 0 {
			s += math.Min(12.0, math.Log10(float64(v.ViewsCount)+1)*1.8)
			if v.LikesCount > 0 {
				likeRatio := float64(v.LikesCount) / float64(v.ViewsCount)
				if likeRatio > 0.03 {
					s += math.Min(6.0, likeRatio*80.0)
				}
			}
		}
		if v.DurationSeconds > 0 && !v.IsShort {
			s += 4.0
		}
		if v.AvailabilityStatus != "available" {
			s -= 20.0
		}
		if v.DislikedByMe {
			s -= 120.0
		}
		if hw, wasWatched := watched[v.ID]; wasWatched {
			if hw.Completed || hw.CompletionPercent >= 70.0 {
				s -= 95.0
			} else {
				s -= 60.0
			}
		} else if importedWatched[v.ID] {
			s -= 48.0
		}
		scored = append(scored, scoredItem{video: v, score: s})
	}
	sort.SliceStable(scored, func(i, j int) bool {
		return scored[i].score > scored[j].score
	})
	out := make([]models.Video, len(scored))
	for i := range scored {
		out[i] = scored[i].video
	}
	return out
}

// buildSubscriptionsHomeFeed retrieves subscribed channel uploads when Home category=Subscriptions.
func (s *Server) buildSubscriptionsHomeFeed(ctx context.Context, w http.ResponseWriter, r *http.Request, userID string, page, limit int) (*models.PaginatedVideos, bool) {
	if userID == "" {
		return nil, false
	}
	var items []models.Video
	seen := make(map[string]bool)

	if conn, err := s.resolveYouTubeConnection(r, userID); err == nil && conn != nil && s.Google != nil {
		if accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn); tokErr == nil {
			if updatedConn != nil {
				s.persistYouTubeConnection(ctx, w, *updatedConn)
			}
			if subPage, sErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, "", "relevance", false); sErr == nil && subPage != nil && len(subPage.Channels) > 0 {
				const channelsPerBatch = 36
				needCount := page * limit
				for chOff := 0; chOff < len(subPage.Channels) && len(items) <= needCount; chOff += channelsPerBatch {
					subVids, vErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subPage.Channels, auth.SubFeedOptions{
						ChannelOffset:    chOff,
						MaxChannels:      channelsPerBatch,
						VideosPerChannel: 4,
					})
					if vErr != nil {
						break
					}
					for _, v := range subVids {
						if !seen[v.ID] {
							seen[v.ID] = true
							items = append(items, v)
						}
					}
				}
			}
		}
	}

	if _, localSubVids, err := s.Store.ListSubscriptions(ctx, userID); err == nil {
		for _, v := range localSubVids {
			if !seen[v.ID] {
				seen[v.ID] = true
				v.PersonalizedReason = "From your TubePlus subscription: " + v.ChannelName
				items = append(items, v)
			}
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		return items[i].PublishedAt.After(items[j].PublishedAt)
	})

	total := len(items)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}
	paged := items[start:end]
	if paged == nil {
		paged = []models.Video{}
	}
	return &models.PaginatedVideos{
		Items:         paged,
		Page:          page,
		Limit:         limit,
		Total:         total,
		HasMore:       end < total,
		SourcesActive: s.sourcesStatus(),
		Personalized:  true,
		FeedSource:    "youtube_subscriptions",
	}, true
}

// buildPersonalizedShortCandidates returns short-form uploads from connected YouTube subscriptions & preferred categories.
func (s *Server) buildPersonalizedShortCandidates(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, category string) []models.Video {
	if userID == "" || s.Google == nil {
		return nil
	}
	var out []models.Video
	seen := make(map[string]bool)
	addShort := func(v models.Video) {
		if v.ID == "" || seen[v.ID] || v.AvailabilityStatus != "available" {
			return
		}
		if v.IsShort || (v.DurationSeconds > 0 && v.DurationSeconds <= 65) {
			v.IsShort = true
			seen[v.ID] = true
			out = append(out, v)
		}
	}

	if conn, err := s.resolveYouTubeConnection(r, userID); err == nil && conn != nil {
		if accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn); tokErr == nil {
			if updatedConn != nil {
				s.persistYouTubeConnection(ctx, w, *updatedConn)
			}
			if subPage, sErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, "", "relevance", false); sErr == nil && subPage != nil && len(subPage.Channels) > 0 {
				if subShorts, vErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subPage.Channels, auth.SubFeedOptions{
					MaxChannels:      20,
					VideosPerChannel: 5,
					ShortsOnly:       true,
				}); vErr == nil {
					for _, v := range subShorts {
						addShort(v)
					}
				}
			}
		}
	}

	if s.YT != nil && s.YT.Enabled() && (category == "" || strings.EqualFold(category, "All")) {
		if prefs, err := s.Store.GetUserPreferences(ctx, userID); err == nil && prefs != nil && len(prefs.PreferredCategories) > 0 {
			topic := prefs.PreferredCategories[0]
			if topicRes, tErr := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
				Query:      topic + " #shorts",
				Category:   topic,
				Duration:   "short",
				Order:      "relevance",
				MaxResults: 12,
				Embeddable: true,
			}); tErr == nil && topicRes != nil {
				for _, v := range topicRes.Videos {
					v.PersonalizedReason = "Short matching interest: " + topic
					addShort(v)
				}
			}
		}
	}

	return out
}
