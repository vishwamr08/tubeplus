package handlers

import (
	"context"
	"errors"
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
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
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
		// Strict Shorts separation: never mix Shorts into the standard subscription feed
		if !models.IsValidPlayableVideo(v) || models.IsShortVideo(v) {
			continue
		}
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
	IsFallback    bool
}

type cachedHomePool struct {
	Items           []models.Video
	ActivityCheck   *models.YouTubeActivityCheck
	FailedSources   []string
	Breakdown       map[string]int
	DiscoveryCursor string
}

func parseExcludeIDs(raw string) map[string]bool {
	out := make(map[string]bool)
	if strings.TrimSpace(raw) == "" {
		return out
	}
	for _, part := range strings.Split(raw, ",") {
		clean := strings.TrimSpace(part)
		if clean != "" {
			out[clean] = true
		}
	}
	return out
}

func (s *Server) combinedExcludedIDs(userID, pipeline string, queryExclude map[string]bool) map[string]bool {
	out := make(map[string]bool, len(queryExclude)+32)
	for k, v := range queryExclude {
		if v {
			out[k] = true
		}
	}
	if s != nil && s.AI != nil {
		if tr := s.AI.ShownTracker(); tr != nil && userID != "" {
			for k, v := range tr.Get(userID, pipeline) {
				if v {
					out[k] = true
				}
			}
		}
	}
	return out
}

func (s *Server) recordShownIDs(userID, pipeline string, items []models.Video) {
	if s == nil || s.AI == nil || userID == "" || len(items) == 0 {
		return
	}
	tr := s.AI.ShownTracker()
	if tr == nil {
		return
	}
	ids := make([]string, 0, len(items))
	for _, v := range items {
		if v.ID != "" {
			ids = append(ids, v.ID)
		}
	}
	tr.Record(userID, pipeline, ids)
}

func filterExcludedVideos(items []models.Video, excluded map[string]bool) []models.Video {
	if len(excluded) == 0 || len(items) == 0 {
		return items
	}
	out := make([]models.Video, 0, len(items))
	for _, v := range items {
		if excluded[v.ID] {
			continue
		}
		out = append(out, v)
	}
	return out
}

func (s *Server) buildPersonalizedHomeFeed(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, pageToken string, limit int, forceRefresh bool) *personalizedFeedResult {
	return s.buildPersonalizedHomeFeedWithTopics(ctx, w, r, userID, pageToken, limit, forceRefresh, nil)
}

func (s *Server) buildPersonalizedHomeFeedWithTopics(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, pageToken string, limit int, forceRefresh bool, topicHints []string) *personalizedFeedResult {
	return s.buildPersonalizedHomeFeedWithOptions(ctx, w, r, userID, pageToken, limit, forceRefresh, topicHints, nil)
}

func (s *Server) buildPersonalizedHomeFeedWithOptions(ctx context.Context, w http.ResponseWriter, r *http.Request, userID, pageToken string, limit int, forceRefresh bool, topicHints []string, clientExclude map[string]bool) *personalizedFeedResult {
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
	excludedIDs := clientExclude
	if forceRefresh {
		excludedIDs = s.combinedExcludedIDs(userID, "normal", clientExclude)
	}
	poolCacheKey := "yt:homefy:" + userID
	if userID == "" && len(topicHints) > 0 {
		poolCacheKey = "yt:homefy:anon:" + strings.ToLower(strings.Join(topicHints, ","))
	}
	if pageToken == "" && !forceRefresh && s.Google != nil {
		if pool, ok := s.getCachedHomePool(poolCacheKey); ok && len(pool.Items) > 0 {
			filtered := filterAndDiversifyFeed(pool.Items, blockedVideos, blockedChannels)
			if len(clientExclude) > 0 {
				if unseen := filterExcludedVideos(filtered, clientExclude); len(unseen) > 0 {
					filtered = unseen
				}
			}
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
			pageItems := filtered[:end]
			s.recordShownIDs(userID, "normal", pageItems)
			poolPersonalizedCount := pool.Breakdown["subscriptions"] + pool.Breakdown["liked_related"] + pool.Breakdown["interests"]
			return &personalizedFeedResult{
				Items:         pageItems,
				ActivityCheck: pool.ActivityCheck,
				ChannelTitle:  channelTitle,
				NextPageToken: nextTok,
				Total:         len(filtered),
				FailedSources: pool.FailedSources,
				FeedBreakdown: pool.Breakdown,
				EndOfFeed:     nextTok == "",
				IsFallback:    poolPersonalizedCount == 0,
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
					pageItems := filterAndDiversifyFeed(pool.Items[offset:end], blockedVideos, blockedChannels)
					if len(clientExclude) > 0 {
						pageItems = filterExcludedVideos(pageItems, clientExclude)
					}
					s.recordShownIDs(userID, "normal", pageItems)
					return &personalizedFeedResult{
						Items:         pageItems,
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
			// Extend with public discovery only when cursor is explicitly provided
			if s.YT.Enabled() && discCursor != "" && discCursor != "done" {
				ytRes, ytErr := s.YT.FetchPopularPagedWithRegion(ctx, "", "IN", discCursor, 50)
				if ytErr == nil && ytRes != nil && len(ytRes.Videos) > 0 {
					cleanDisc := filterAndDiversifyFeed(ytRes.Videos, blockedVideos, blockedChannels)
					if len(clientExclude) > 0 {
						cleanDisc = filterExcludedVideos(cleanDisc, clientExclude)
					}
					for i := range cleanDisc {
						if cleanDisc[i].PersonalizedReason == "" {
							cleanDisc[i].PersonalizedReason = "Recommended for you"
						}
					}
					nextTok := ""
					if ytRes.NextPageToken != "" {
						nextTok = "fy:" + strconv.Itoa(offset+len(ytRes.Videos)) + ":" + ytRes.NextPageToken
					} else if s.IT != nil && s.IT.Enabled() {
						nextTok = "ithome:"
					} else {
						nextTok = "srch:"
					}
					s.recordShownIDs(userID, "normal", cleanDisc)
					return &personalizedFeedResult{
						Items:         cleanDisc,
						ChannelTitle:  channelTitle,
						NextPageToken: nextTok,
						Total:         offset + len(cleanDisc),
						EndOfFeed:     nextTok == "",
					}
				}
			}
		}
		if s.IT != nil && s.IT.Enabled() {
			if itRes, itErr := s.IT.GetHomeFeed(ctx, "", ""); itErr == nil && itRes != nil && len(itRes.Videos) > 0 {
				cleanIT := filterAndDiversifyFeed(itRes.Videos, blockedVideos, blockedChannels)
				if len(clientExclude) > 0 {
					cleanIT = filterExcludedVideos(cleanIT, clientExclude)
				}
				nextTok := ""
				if itRes.NextPageToken != "" {
					nextTok = "ithome:" + itRes.NextPageToken
				}
				s.recordShownIDs(userID, "normal", cleanIT)
				return &personalizedFeedResult{
					Items:         cleanIT,
					ChannelTitle:  channelTitle,
					NextPageToken: nextTok,
					Total:         offset + len(cleanIT),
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
		if !models.IsValidPlayableVideo(v) || models.IsShortVideo(v) {
			return
		}
		if seen[v.ID] {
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
				order := "relevance"
				if forceRefresh {
					order = "date"
				}
				if r, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      q,
					SearchType: "video",
					Order:      order,
					MaxResults: 15,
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
				order := "relevance"
				if forceRefresh {
					order = "date"
				}
				if r, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      q,
					SearchType: "video",
					Order:      order,
					MaxResults: 15,
					Embeddable: true,
				}); err == nil {
					likedTopicPop = r
				}
			}(likedSeedQuery)
		}
		// On explicit refresh, also rotate into up to 2 secondary interest seeds from the user's weighted profile
		// so refreshing fetches genuinely new relevant videos rather than reshuffling the same batch.
		var refreshExtraPops []*youtube.SearchResponse
		var refreshExtraMu sync.Mutex
		if forceRefresh {
			var allLikedSeed []models.Video
			if likedRes != nil {
				allLikedSeed = append(allLikedSeed, likedRes.Items...)
			}
			allLikedSeed = append(allLikedSeed, localLiked...)
			seedProfile := recommendations.BuildProfile(recommendations.Signals{
				History:              hist,
				ImportedHistory:      importedHist,
				Liked:                allLikedSeed,
				WatchLater:           watchLater,
				Playlists:            userPls,
				SubscribedChannelIDs: subChannelSet,
				SearchHistory:        searchHist,
				TopicHints:           topicHints,
			}, recommendations.DefaultWeights())
			extraSeeds := recommendations.TopSeedQueries(seedProfile, 5)
			addedSeeds := 0
			for _, es := range extraSeeds {
				if !strings.EqualFold(es, interestSeedQuery) && !strings.EqualFold(es, likedSeedQuery) {
					addedSeeds++
					interestWG.Add(1)
					go func(q string) {
						defer interestWG.Done()
						if r, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
							Query:      q,
							SearchType: "video",
							Order:      "relevance",
							MaxResults: 12,
							Embeddable: true,
						}); err == nil && r != nil {
							refreshExtraMu.Lock()
							refreshExtraPops = append(refreshExtraPops, r)
							refreshExtraMu.Unlock()
						}
					}(es)
					if addedSeeds >= 2 {
						break
					}
				}
			}
		}
		interestWG.Wait()
		for _, refreshExtraPop := range refreshExtraPops {
			for _, v := range refreshExtraPop.Videos {
				v.PersonalizedReason = "Recommended based on your interests"
				addCandidate(v, "interests")
			}
		}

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

		// Only use broad discovery minimally when personalized sources returned very few videos
		personalizedCount := breakdown["subscriptions"] + breakdown["liked_related"] + breakdown["interests"]
		maxDiscovery := 0
		if personalizedCount == 0 {
			maxDiscovery = 20
		} else if personalizedCount < 8 {
			maxDiscovery = 12
		} else if personalizedCount < 16 {
			maxDiscovery = 6
		}
		if popAllErr != nil {
			failedSources = append(failedSources, "regional_discovery")
		} else if popAll != nil && maxDiscovery > 0 {
			discCursor = popAll.NextPageToken
			addedDisc := 0
			for _, v := range popAll.Videos {
				if addedDisc >= maxDiscovery {
					break
				}
				if v.PersonalizedReason == "" {
					v.PersonalizedReason = "Recommended for you"
				}
				before := len(candidates)
				addCandidate(v, "discovery")
				if len(candidates) > before {
					addedDisc++
				}
			}
		} else if popAll != nil && popAll.NextPageToken != "" {
			discCursor = popAll.NextPageToken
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
	personalizedCount := breakdown["subscriptions"] + breakdown["liked_related"] + breakdown["interests"]
	ranked := rankForYouVideosWithHints(candidates, subChannelSet, prefCats, likedChannelWeights, likedCatWeights, hist, importedHist, userPls, allLiked, watchLater, searchHist, topicHints, blockedVideos, blockedChannels)
	ranked = filterAndDiversifyFeed(ranked, blockedVideos, blockedChannels)

	// On explicit refresh, prioritize unseen relevant videos instead of repeating the previous batch.
	// Never wipe the user's personalization profile.
	if forceRefresh && len(excludedIDs) > 0 && len(ranked) > 0 {
		unseen := filterExcludedVideos(ranked, excludedIDs)
		if len(unseen) >= limit/2 || (len(unseen) > 0 && len(ranked) <= limit) {
			ranked = unseen
		} else if len(unseen) > 0 {
			seenUnseen := make(map[string]bool, len(unseen))
			for _, v := range unseen {
				seenUnseen[v.ID] = true
			}
			// Append remaining relevant items only to avoid an empty page
			for _, v := range ranked {
				if !seenUnseen[v.ID] {
					unseen = append(unseen, v)
				}
			}
			ranked = unseen
		}
	}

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

	pageItems := ranked[:end]
	s.recordShownIDs(userID, "normal", pageItems)

	return &personalizedFeedResult{
		Items:         pageItems,
		ActivityCheck: actCheck,
		ChannelTitle:  channelTitle,
		NextPageToken: nextTok,
		Total:         len(ranked),
		FailedSources: failedSources,
		FeedBreakdown: breakdown,
		EndOfFeed:     nextTok == "",
		IsFallback:    personalizedCount == 0,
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
		if !models.IsValidPlayableVideo(v) || models.IsShortVideo(v) || seenID[v.ID] || v.DislikedByMe {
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
	return rankForYouVideosWithHints(
		candidates,
		subChannels,
		prefCategories,
		likedChannelWeights,
		likedCatWeights,
		history,
		importedHistory,
		playlists,
		liked,
		watchLater,
		searchHistory,
		nil,
		blockedVideos,
		blockedChannels,
	)
}

func rankForYouVideosWithHints(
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
	topicHints []string,
	blockedVideos map[string]bool,
	blockedChannels map[string]bool,
) []models.Video {
	_ = likedChannelWeights
	_ = likedCatWeights
	sig := recommendations.Signals{
		History:              history,
		ImportedHistory:      importedHistory,
		Liked:                liked,
		WatchLater:           watchLater,
		Playlists:            playlists,
		SubscribedChannelIDs: subChannels,
		PreferredCategories:  prefCategories,
		SearchHistory:        searchHistory,
		TopicHints:           topicHints,
		BlockedVideoIDs:      blockedVideos,
		BlockedChannelIDs:    blockedChannels,
	}
	ranked := recommendations.RankNormalVideos(candidates, sig, recommendations.DefaultWeights(), false)
	out := make([]models.Video, len(ranked))
	for i := range ranked {
		out[i] = ranked[i].Video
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
						if !seen[v.ID] && !models.IsShortVideo(v) && models.IsValidPlayableVideo(v) {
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
			if !seen[v.ID] && !models.IsShortVideo(v) && models.IsValidPlayableVideo(v) {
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
		if !models.IsValidPlayableVideo(v) || seen[v.ID] {
			return
		}
		if models.IsShortVideo(v) {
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

	// Rank Shorts strictly with independent Shorts history, likes, subscriptions, search, and feedback signals
	hist, _ := s.Store.ListWatchHistory(ctx, userID)
	liked, _ := s.Store.ListLikedVideos(ctx, userID)
	searchHist, _ := s.Store.ListSearchHistory(ctx, userID, 10)
	localChans, _, _ := s.Store.ListSubscriptions(ctx, userID)
	subIDs := make(map[string]bool, len(localChans))
	for _, ch := range localChans {
		if ch.ID != "" {
			subIDs[ch.ID] = true
		}
	}
	blockedVideos, blockedChannels := s.recommendationFeedbackSets(ctx, userID)
	prefs, _ := s.Store.GetUserPreferences(ctx, userID)
	var prefCats []string
	if prefs != nil {
		prefCats = prefs.PreferredCategories
	}
	ranked := recommendations.RankShorts(out, recommendations.Signals{
		UserID:               userID,
		History:              hist,
		Liked:                liked,
		SubscribedChannelIDs: subIDs,
		SearchHistory:        searchHist,
		BlockedVideoIDs:      blockedVideos,
		BlockedChannelIDs:    blockedChannels,
		PreferredCategories:  prefCats,
	}, recommendations.DefaultWeights())
	sorted := make([]models.Video, len(ranked))
	for i := range ranked {
		sorted[i] = ranked[i].Video
	}
	return sorted
}
