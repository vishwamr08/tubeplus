package handlers

import (
	"context"
	"errors"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

// GetYouTubeSubscriptionsFeed returns the authenticated user's connected YouTube subscriptions
// and latest uploaded videos from those channels, with search, channel filtering, and pagination.
func (s *Server) GetYouTubeSubscriptionsFeed(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()

	claims, _ := middleware.ClaimsFromContext(r.Context())
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	channelFilter := strings.TrimSpace(r.URL.Query().Get("channelId"))
	forceRefresh := r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1"

	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 40 {
		limit = 20
	}

	conn, err := s.Store.GetYouTubeConnection(ctx, claims.UserID)
	if err != nil || conn == nil || s.Google == nil {
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected: false,
			Channels:  []models.Channel{},
			Items:     []models.Video{},
			Page:      page,
			Limit:     limit,
			Total:     0,
			HasMore:   false,
			Source:    "disconnected",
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
			Source:          "reconnect_required",
			ReconnectNeeded: true,
			PermissionNotes: []string{"Your YouTube connection expired. Please reconnect your YouTube account."},
		})
		return
	}
	if updatedConn != nil {
		_ = s.Store.SaveYouTubeConnection(ctx, *updatedConn)
		conn = updatedConn
	}

	subs, st, subErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, claims.UserID, forceRefresh)
	if subErr != nil {
		if errors.Is(subErr, auth.ErrYouTubeUnauthorized) {
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				Source:          "reconnect_required",
				ReconnectNeeded: true,
				PermissionNotes: []string{"YouTube permission expired or was revoked. Please reconnect your account."},
			})
			return
		}
		if errors.Is(subErr, auth.ErrYouTubeQuotaExceeded) {
			writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
				Connected:       true,
				Channel:         conn,
				Channels:        []models.Channel{},
				Items:           []models.Video{},
				Page:            page,
				Limit:           limit,
				Source:          "quota_limited",
				QuotaLimited:    true,
				PermissionNotes: []string{"More subscription updates will be available soon. Please try again later."},
			})
			return
		}
		note := "Unable to load YouTube subscriptions right now."
		if st == 403 {
			note = "YouTube account permissions prevented reading subscriptions."
		}
		writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
			Connected:       true,
			Channel:         conn,
			Channels:        []models.Channel{},
			Items:           []models.Video{},
			Page:            page,
			Limit:           limit,
			Source:          "error",
			PermissionNotes: []string{note},
		})
		return
	}

	// Narrow channels first when channelId filter is set so we fetch uploads for that specific channel cleanly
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

	allVideos, vidErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, claims.UserID, targetSubs, auth.SubFeedOptions{
		MaxChannels:      24,
		VideosPerChannel: 5,
		ForceRefresh:     forceRefresh,
	})
	var notes []string
	quotaLimited := false
	reconnectNeeded := false
	if vidErr != nil {
		if errors.Is(vidErr, auth.ErrYouTubeQuotaExceeded) {
			quotaLimited = true
			notes = append(notes, "More subscription videos will be available soon. Please try again later.")
		} else if errors.Is(vidErr, auth.ErrYouTubeUnauthorized) {
			reconnectNeeded = true
			notes = append(notes, "Please reconnect your YouTube account to refresh subscription videos.")
		}
	}

	// Filter channels and videos when search query q is provided
	filteredVideos := make([]models.Video, 0, len(allVideos))
	for _, v := range allVideos {
		if channelFilter != "" && v.ChannelID != channelFilter && strings.TrimPrefix(v.ChannelID, "yt_") != strings.TrimPrefix(channelFilter, "yt_") {
			continue
		}
		if q != "" {
			hay := strings.ToLower(v.Title + " " + v.ChannelName + " " + v.Category)
			if !strings.Contains(hay, q) {
				continue
			}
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

	writeJSON(w, http.StatusOK, models.YouTubeSubscriptionsFeedResponse{
		Connected:       true,
		Channel:         conn,
		Channels:        subs,
		Items:           pageItems,
		Page:            page,
		Limit:           limit,
		Total:           total,
		TotalChannels:   len(subs),
		HasMore:         end < total,
		Source:          "youtube_subscriptions",
		PermissionNotes: notes,
		QuotaLimited:    quotaLimited,
		ReconnectNeeded: reconnectNeeded,
	})
}

type personalizedFeedResult struct {
	Items         []models.Video
	ActivityCheck *models.YouTubeActivityCheck
	ChannelTitle  string
	NextPageToken string
}

// buildPersonalizedHomeFeed combines official activities.list check, subscribed channel uploads,
// user preferences, TubePlus watch history/likes, and ranked public discovery into a fast For You feed.
func (s *Server) buildPersonalizedHomeFeed(ctx context.Context, userID, pageToken string, limit int) *personalizedFeedResult {
	if userID == "" || s.Google == nil {
		return nil
	}
	conn, err := s.Store.GetYouTubeConnection(ctx, userID)
	if err != nil || conn == nil {
		return nil
	}

	accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn)
	if tokErr != nil {
		return nil
	}
	if updatedConn != nil {
		_ = s.Store.SaveYouTubeConnection(ctx, *updatedConn)
		conn = updatedConn
	}

	if pageToken != "" {
		// Subsequent pages seamlessly paginate YouTube discovery while preserving connected header metadata
		if s.YT != nil && s.YT.Enabled() {
			rawTok := strings.TrimPrefix(pageToken, "srch:")
			var ytRes *youtube.SearchResponse
			var ytErr error
			if strings.HasPrefix(pageToken, "srch:") {
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "recommended trending videos",
					SearchType: "video",
					Order:      "relevance",
					PageToken:  rawTok,
					MaxResults: limit,
					Embeddable: true,
				})
				if ytErr == nil && ytRes != nil && ytRes.NextPageToken != "" {
					ytRes.NextPageToken = "srch:" + ytRes.NextPageToken
				}
			} else {
				ytRes, ytErr = s.YT.FetchPopularPaged(ctx, "", pageToken, limit)
			}
			if ytErr == nil && ytRes != nil {
				for i := range ytRes.Videos {
					ytRes.Videos[i].PersonalizedReason = "Recommended for your For You feed"
				}
				return &personalizedFeedResult{
					Items:         ytRes.Videos,
					ChannelTitle:  conn.ChannelTitle,
					NextPageToken: ytRes.NextPageToken,
				}
			}
		}
		return nil
	}

	// 1. Test official activities?home=true once per cache window (records HTTP status/empty/deprecation cleanly)
	actCheck, actIDs := s.Google.FetchHomeActivities(ctx, accessTok, userID, "")
	var candidates []models.Video
	seen := make(map[string]bool)
	addCandidate := func(v models.Video) {
		if v.ID == "" || seen[v.ID] || v.AvailabilityStatus != "available" {
			return
		}
		seen[v.ID] = true
		candidates = append(candidates, v)
	}

	if len(actIDs) > 0 {
		if actVids, err := s.Google.FetchVideosByIDsWithOAuth(ctx, accessTok, actIDs, "From your YouTube home activity"); err == nil {
			for _, v := range actVids {
				addCandidate(v)
			}
		}
	}

	// 2. Fetch user's subscribed YouTube channels + latest uploads
	subs, _, subErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, false)
	subChannelSet := make(map[string]bool, len(subs))
	if subErr == nil && len(subs) > 0 {
		for _, ch := range subs {
			subChannelSet[ch.ID] = true
		}
		if subVids, err := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subs, auth.SubFeedOptions{
			MaxChannels:      16,
			VideosPerChannel: 3,
		}); err == nil {
			for _, v := range subVids {
				addCandidate(v)
			}
		}
	}

	// 3. Add user-preferred category / interest-based YouTube discovery
	prefs, _ := s.Store.GetUserPreferences(ctx, userID)
	hist, _ := s.Store.ListWatchHistory(ctx, userID)
	liked, _ := s.Store.ListLikedVideos(ctx, userID)

	var nextTok string
	if s.YT != nil && s.YT.Enabled() {
		targetCat := ""
		if prefs != nil && len(prefs.PreferredCategories) > 0 {
			targetCat = prefs.PreferredCategories[0]
		} else if len(hist) > 0 && hist[0].Category != "" {
			targetCat = hist[0].Category
		}
		if targetCat != "" {
			if popCat, err := s.YT.FetchPopularPaged(ctx, targetCat, "", 12); err == nil && popCat != nil {
				for _, v := range popCat.Videos {
					v.PersonalizedReason = "Matches your interest: " + targetCat
					addCandidate(v)
				}
			}
		}
		if popAll, err := s.YT.FetchPopularPaged(ctx, "", "", limit); err == nil && popAll != nil {
			nextTok = popAll.NextPageToken
			for _, v := range popAll.Videos {
				if v.PersonalizedReason == "" {
					v.PersonalizedReason = "Popular discovery on TubePlus"
				}
				addCandidate(v)
			}
		}
	}
	if nextTok == "" {
		nextTok = "srch:"
	}

	if len(candidates) == 0 {
		return nil
	}

	var prefCats []string
	if prefs != nil {
		prefCats = prefs.PreferredCategories
	}
	ranked := rankForYouVideos(candidates, subChannelSet, prefCats, hist, liked)

	return &personalizedFeedResult{
		Items:         ranked,
		ActivityCheck: actCheck,
		ChannelTitle:  conn.ChannelTitle,
		NextPageToken: nextTok,
	}
}

func rankForYouVideos(
	candidates []models.Video,
	subChannels map[string]bool,
	prefCategories []string,
	history []models.Video,
	liked []models.Video,
) []models.Video {
	catWeights := make(map[string]float64)
	for _, cat := range prefCategories {
		if cat != "" {
			catWeights[strings.ToLower(cat)] += 22.0
		}
	}
	watched := make(map[string]bool, len(history))
	for _, h := range history {
		watched[h.ID] = true
		if h.Category != "" {
			catWeights[strings.ToLower(h.Category)] += 10.0
		}
	}
	for _, l := range liked {
		if l.Category != "" {
			catWeights[strings.ToLower(l.Category)] += 15.0
		}
	}

	type scoredItem struct {
		video models.Video
		score float64
	}
	now := time.Now().UTC()
	scored := make([]scoredItem, 0, len(candidates))
	for _, v := range candidates {
		s := 0.0
		if subChannels[v.ChannelID] || v.SubscribedToChannel {
			s += 42.0
		}
		if w, ok := catWeights[strings.ToLower(v.Category)]; ok {
			s += w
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
		}
		if v.DurationSeconds > 0 && !v.IsShort {
			s += 4.0
		}
		if watched[v.ID] {
			s -= 25.0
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
func (s *Server) buildSubscriptionsHomeFeed(ctx context.Context, userID string, page, limit int) (*models.PaginatedVideos, bool) {
	if userID == "" {
		return nil, false
	}
	var items []models.Video
	seen := make(map[string]bool)

	if conn, err := s.Store.GetYouTubeConnection(ctx, userID); err == nil && conn != nil && s.Google != nil {
		if accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn); tokErr == nil {
			if updatedConn != nil {
				_ = s.Store.SaveYouTubeConnection(ctx, *updatedConn)
			}
			if subs, _, sErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, false); sErr == nil && len(subs) > 0 {
				if subVids, vErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subs, auth.SubFeedOptions{
					MaxChannels:      24,
					VideosPerChannel: 4,
				}); vErr == nil {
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
func (s *Server) buildPersonalizedShortCandidates(ctx context.Context, userID, category string) []models.Video {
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

	if conn, err := s.Store.GetYouTubeConnection(ctx, userID); err == nil && conn != nil {
		if accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn); tokErr == nil {
			if updatedConn != nil {
				_ = s.Store.SaveYouTubeConnection(ctx, *updatedConn)
			}
			if subs, _, sErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, false); sErr == nil && len(subs) > 0 {
				if subShorts, vErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subs, auth.SubFeedOptions{
					MaxChannels:      15,
					VideosPerChannel: 4,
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
