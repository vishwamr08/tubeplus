package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/media"
	"github.com/vishwamr08/tubeplus/backend/internal/metadata"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/storage"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

type Server struct {
	Cfg              *config.Config
	Store            state.Store
	Logger           *slog.Logger
	Google           *auth.GoogleService
	YT               *youtube.Client
	IT               *innertube.Client
	Meta             *metadata.Resolver
	ObjStorage       storage.ObjectStore
	Media            *media.Pipeline
	Streaming        *streaming.Service
	AI               *recommendations.Service
	SearchSvc        *search.Service
	YouTubeSearchSvc *search.YouTubeSearchService
	Hub              *websocket.Hub
}

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.SecurityHeaders)
	r.Use(middleware.Gzip)
	r.Use(middleware.StructuredLogger(s.Logger))
	r.Use(middleware.CORS(s.Cfg.FrontendOrigins))
	r.Use(middleware.RateLimit(s.Cfg.RateLimitRPS, s.Cfg.RateLimitBurst))
	r.Use(middleware.OptionalAuth(s.Cfg.JWTSecret))

	mountAPI := func(api chi.Router) {
		api.Get("/health", s.Health)
		api.Get("/home", s.Home)
		api.Get("/search", s.Search)
		api.Get("/search/suggestions", s.SearchSuggestionsHandler)
		api.Get("/categories", s.Categories)

		api.Get("/videos/{id}", s.GetVideo)
		api.Get("/videos/{id}/related", s.GetRelated)
		api.Get("/videos/{id}/comments", s.GetComments)
		api.Post("/videos/{id}/summarize", s.SummarizeVideo)

		api.Get("/channels/{id}", s.GetChannel)
		api.Get("/playlists/{id}", s.GetPlaylist)

		api.Post("/auth/register", s.Register)
		api.Post("/auth/login", s.Login)
		api.Post("/auth/logout", s.Logout)
		api.Post("/auth/forgot-password", s.ForgotPassword)
		api.Post("/auth/reset-password", s.ResetPassword)
		api.Get("/auth/google/url", s.GoogleAuthURL)
		api.Get("/auth/google/callback", s.GoogleAuthCallback)
		api.Post("/auth/google/token", s.GoogleIDTokenLogin)
		api.Post("/auth/oauth/exchange", s.ExchangeOAuthCode)

		api.Get("/youtube/search", s.YouTubeSearch)
		api.Get("/youtube/connect/callback", s.YouTubeConnectCallback)
		api.Get("/auth/google/data-portability/callback", s.DataPortabilityCallback)
		api.Get("/sources/health", s.SourcesHealth)

		api.Get("/recommendations", s.Recommendations)
		api.Post("/ai/assistant", s.AIAssistant)
		api.Post("/feedback", s.SubmitFeedback)

		api.Get("/media/{id}", s.GetVideo)
		api.Get("/media/{id}/download-options", s.GetDownloadOptions)
		api.Get("/media/{id}/download", s.DownloadMedia)
		api.Head("/media/{id}/download", s.DownloadMedia)
		api.Get("/media/{id}/stream", s.StreamMedia)
		api.Head("/media/{id}/stream", s.StreamMedia)
		api.Get("/media/{id}/hls/{file}", s.StreamHLS)
		api.Get("/media/{id}/thumb", s.ServeThumb)

		api.Get("/ws/watch-together", s.Hub.ServeWS)

		// Protected user & creator endpoints
		api.Group(func(authR chi.Router) {
			authR.Use(middleware.RequireAuth)

			authR.Post("/auth/refresh", s.RefreshSession)
			authR.Get("/user/profile", s.GetProfile)
			authR.Put("/user/profile", s.UpdateProfile)
			authR.Post("/user/change-password", s.ChangePassword)
			authR.Delete("/user/account", s.DeleteAccount)
			authR.Get("/user/preferences", s.GetPreferences)
			authR.Put("/user/preferences", s.SavePreferences)
			authR.Get("/youtube/connect/url", s.YouTubeConnectURL)
			authR.Get("/youtube/account", s.GetYouTubeAccount)
			authR.Get("/youtube/account/details", s.GetYouTubeAccountDetails)
			authR.Get("/youtube/liked", s.GetYouTubeLikedVideos)
			authR.Get("/youtube/subscriptions/feed", s.GetYouTubeSubscriptionsFeed)
			authR.Post("/youtube/channel/select", s.SelectYouTubeChannel)
			authR.Post("/youtube/refresh", s.RefreshYouTubeAccount)
			authR.Delete("/youtube/connect", s.DisconnectYouTube)
			authR.Post("/discovery/sync", s.TriggerDiscoverySync)

			authR.Get("/search/history", s.GetSearchHistoryHandler)
			authR.Delete("/search/history/{id}", s.DeleteSearchHistoryItemHandler)
			authR.Delete("/search/history", s.ClearSearchHistoryHandler)

			authR.Get("/user/history", s.GetHistory)
			authR.Post("/user/history", s.RecordHistory)
			authR.Delete("/user/history/{videoId}", s.DeleteHistoryItemHandler)
			authR.Delete("/user/history", s.ClearHistory)
			authR.Post("/user/history/import-takeout", s.ImportTakeoutHistory)
			authR.Get("/user/history/imports", s.GetImportedHistory)
			authR.Delete("/user/history/imports/{videoId}", s.DeleteImportedHistoryItem)
			authR.Delete("/user/history/imports", s.ClearImportedHistory)
			authR.Get("/user/history/takeout/status", s.GetTakeoutImportStatus)
			authR.Post("/user/history/takeout/upload", s.UploadTakeoutAsync)
			authR.Get("/user/history/takeout/jobs/{jobId}", s.GetTakeoutImportJob)
			authR.Post("/user/history/takeout/jobs/{jobId}/resume", s.ResumeTakeoutImportJob)
			authR.Get("/user/history/metadata/status", s.GetMetadataRecoveryStatus)
			authR.Post("/user/history/metadata/recover", s.TriggerMetadataRecovery)
			authR.Get("/user/history/youtube-status", s.GetHistoryYouTubeStatus)
			authR.Get("/user/history/sources", s.GetHistorySources)
			authR.Post("/user/history/refresh", s.RefreshHistorySync)
			authR.Get("/auth/google/data-portability/url", s.DataPortabilityAuthURL)
			authR.Post("/user/history/data-portability/sync", s.StartDataPortabilitySync)
			authR.Get("/user/history/data-portability/status/{jobId}", s.GetDataPortabilityStatus)
			authR.Delete("/user/history/data-portability", s.DisconnectDataPortability)
			authR.Post("/user/history/recovery/start", s.StartHistoryRecovery)
			authR.Post("/user/history/recovery/batch", s.ImportHistoryRecoveryBatch)
			authR.Post("/user/history/recovery/complete", s.CompleteHistoryRecovery)
			authR.Get("/user/history/recovery/report", s.GetHistoryRecoveryReport)
			authR.Post("/user/history/recovery/import-json", s.ImportRecoveryJSON)

			authR.Get("/user/downloads", s.ListDownloadsHandler)
			authR.Post("/user/downloads", s.UpsertDownloadHandler)
			authR.Delete("/user/downloads/{videoId}", s.DeleteDownloadHandler)

			authR.Get("/recommendations/feedback", s.GetRecommendationFeedbackHandler)
			authR.Post("/recommendations/feedback", s.SaveRecommendationFeedbackHandler)
			authR.Delete("/recommendations/feedback", s.DeleteRecommendationFeedbackHandler)

			authR.Get("/user/playlists", s.GetUserPlaylists)
			authR.Post("/user/playlists", s.CreatePlaylist)
			authR.Patch("/playlists/{id}", s.UpdatePlaylistHandler)
			authR.Delete("/playlists/{id}", s.DeletePlaylistHandler)
			authR.Put("/playlists/{id}/reorder", s.ReorderPlaylistHandler)
			authR.Post("/user/playlists/{id}/items", s.AddPlaylistItem)
			authR.Delete("/user/playlists/{id}/items/{videoId}", s.RemovePlaylistItem)

			authR.Get("/user/watch-later", s.GetWatchLater)
			authR.Post("/user/watch-later", s.ToggleWatchLater)

			authR.Get("/user/liked", s.GetLikedVideos)
			authR.Get("/user/subscriptions", s.GetSubscriptions)
			authR.Get("/user/videos", s.GetMyVideos)

			authR.Get("/creator/dashboard", s.GetCreatorDashboardHandler)
			authR.Patch("/creator/videos/{id}", s.UpdateCreatorVideoHandler)
			authR.Delete("/creator/videos/{id}", s.DeleteCreatorVideoHandler)

			authR.Post("/videos/{id}/like", s.ToggleLike)
			authR.Post("/videos/{id}/dislike", s.ToggleDislike)
			authR.Post("/videos/{id}/comments", s.AddComment)
			authR.Patch("/comments/{commentId}", s.UpdateCommentHandler)
			authR.Delete("/comments/{commentId}", s.DeleteCommentHandler)
			authR.Post("/comments/{commentId}/like", s.ToggleCommentLikeHandler)
			authR.Post("/comments/{commentId}/report", s.ReportCommentHandler)
			authR.Post("/channels/{id}/subscribe", s.ToggleSubscribe)

			authR.Get("/notifications", s.ListNotificationsHandler)
			authR.Post("/notifications/read-all", s.MarkAllNotificationsReadHandler)
			authR.Patch("/notifications/{id}/read", s.MarkNotificationReadHandler)
			authR.Delete("/notifications/{id}", s.DeleteNotificationHandler)

			authR.Post("/media/upload", s.UploadMedia)
			authR.Post("/watch-together/rooms", s.CreateWatchRoom)
		})
	}

	r.Get("/", s.Health)
	r.Get("/healthz", s.Health)
	r.Route("/api", mountAPI)
	r.Route("/api/v1", mountAPI)

	return r
}

func (s *Server) Health(w http.ResponseWriter, _ *http.Request) {
	storageMode := "ephemeral"
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		storageMode = s.ObjStorage.Mode()
	}
	dbMode := "none"
	serverMode := "stateless"
	if _, ok := s.Store.(*state.PostgresStore); ok {
		dbMode = "postgresql"
		serverMode = "persistent"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "ok",
		"version":  "2.0.0",
		"mode":     serverMode,
		"database": dbMode,
		"storage":  storageMode,
		"sources":  s.sourcesStatus(),
	})
}

func (s *Server) sourcesStatus() models.SourcesStatus {
	return models.SourcesStatus{
		YouTube:   (s.YT != nil && s.YT.Enabled()) || (s.IT != nil && s.IT.Enabled()),
		Own:       true,
		Groq:      s.AI != nil && s.AI.Enabled(),
		Google:    s.Google != nil && s.Google.Enabled(),
		InnerTube: s.IT != nil && s.IT.Enabled(),
	}
}

func (s *Server) Home(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	category := strings.TrimSpace(r.URL.Query().Get("category"))
	sortBy := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("sort")))
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	shortsOnly := r.URL.Query().Get("shorts") == "true"

	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 40 {
		limit = 20
	}
	userID := currentUserID(r)

	if shortsOnly {
		var shortItems []models.Video
		seenShorts := make(map[string]bool)
		appendShort := func(v models.Video) {
			if seenShorts[v.ID] || !models.IsValidPlayableVideo(v) {
				return
			}
			// Authoritative Shorts criteria: live streams excluded; explicit Shorts flags/URL/hashtags required
			if models.IsShortVideo(v) {
				v.IsShort = true
				seenShorts[v.ID] = true
				shortItems = append(shortItems, v)
			}
		}

		shortsHashtags := []string{"shorts", "youtubeshorts", "trending", "comedy", "music", "tech", "gaming", "sports", "science", "cooking"}
		var nextTok, prevTok string
		shortsQuery := "#shorts vertical trending"
		if category != "" && !strings.EqualFold(category, "All") && !strings.EqualFold(category, "Trending") {
			shortsQuery = category + " #shorts"
		}

		if pageToken == "" && userID != "" {
			for _, pv := range s.buildPersonalizedShortCandidates(ctx, w, r, userID, category) {
				appendShort(pv)
			}
		}

		switch {
		case strings.HasPrefix(pageToken, "itsh:") && s.IT != nil && s.IT.Enabled():
			rawItTok := strings.TrimPrefix(pageToken, "itsh:")
			if itRes, err := s.IT.GetShorts(ctx, "", rawItTok); err == nil && itRes != nil {
				for _, v := range itRes.Videos {
					appendShort(v)
				}
				if itRes.NextPageToken != "" {
					nextTok = "itsh:" + itRes.NextPageToken
				} else {
					nextTok = "itseed:1"
				}
			}
		case strings.HasPrefix(pageToken, "it:") && s.IT != nil && s.IT.Enabled():
			if itRes, err := s.IT.Search(ctx, innertube.SearchRequest{ContinuationToken: pageToken}); err == nil && itRes != nil {
				for _, v := range itRes.Videos {
					appendShort(v)
				}
				nextTok = itRes.NextPageToken
			}
		case strings.HasPrefix(pageToken, "itseed:") && s.IT != nil && s.IT.Enabled():
			seedIdx, _ := strconv.Atoi(strings.TrimPrefix(pageToken, "itseed:"))
			if seedIdx < 0 {
				seedIdx = 1
			}
			tag := shortsHashtags[seedIdx%len(shortsHashtags)]
			if itRes, err := s.IT.GetShorts(ctx, tag, ""); err == nil && itRes != nil && len(itRes.Videos) > 0 {
				for _, v := range itRes.Videos {
					appendShort(v)
				}
				if itRes.NextPageToken != "" {
					nextTok = "itsh:" + itRes.NextPageToken
				} else if seedIdx+1 < len(shortsHashtags) {
					nextTok = "itseed:" + strconv.Itoa(seedIdx+1)
				}
			}
			if len(shortItems) < 5 {
				q := tag + " #shorts"
				if category != "" && !strings.EqualFold(category, "All") && !strings.EqualFold(category, "Trending") {
					q = category + " " + tag + " #shorts"
				}
				if itRes, err := s.IT.Search(ctx, innertube.SearchRequest{
					Query:    q,
					Type:     "video",
					Duration: "short",
				}); err == nil && itRes != nil {
					for _, v := range itRes.Videos {
						appendShort(v)
					}
					if itRes.NextPageToken != "" {
						nextTok = itRes.NextPageToken
					} else if seedIdx+1 < len(shortsHashtags) {
						nextTok = "itseed:" + strconv.Itoa(seedIdx+1)
					}
				}
			}
		default:
			if pageToken == "" && s.IT != nil && s.IT.Enabled() {
				tag := "shorts"
				if category != "" && !strings.EqualFold(category, "All") && !strings.EqualFold(category, "Trending") {
					tag = strings.ToLower(strings.ReplaceAll(category, " ", ""))
				}
				if itRes, err := s.IT.GetShorts(ctx, tag, ""); err == nil && itRes != nil {
					for _, v := range itRes.Videos {
						appendShort(v)
					}
					if itRes.NextPageToken != "" {
						nextTok = "itsh:" + itRes.NextPageToken
					}
				}
			}
			if (len(shortItems) < limit || pageToken != "") && s.YT != nil && s.YT.Enabled() {
				if ytRes, err := s.YT.FetchShortFormCandidates(ctx, pageToken, limit); err == nil && ytRes != nil {
					for _, v := range ytRes.Videos {
						appendShort(v)
					}
					if ytRes.NextPageToken != "" {
						nextTok = ytRes.NextPageToken
					}
					prevTok = ytRes.PrevPageToken
				}
			}
			if len(shortItems) < 5 && s.IT != nil && s.IT.Enabled() {
				if itRes, err := s.IT.Search(ctx, innertube.SearchRequest{
					Query:    shortsQuery,
					Type:     "video",
					Duration: "short",
				}); err == nil && itRes != nil {
					for _, v := range itRes.Videos {
						appendShort(v)
					}
					if itRes.NextPageToken != "" && nextTok == "" {
						nextTok = itRes.NextPageToken
					}
				}
			}
		}

		if nextTok == "" && s.IT != nil && s.IT.Enabled() && !strings.HasPrefix(pageToken, "itseed:") {
			nextTok = "itseed:1"
		}

		if len(shortItems) == 0 && pageToken == "" {
			cachedShorts, _ := s.Store.ListVideos(ctx, category, string(models.SourceYouTube), true, userID)
			for _, v := range cachedShorts {
				if models.IsShortVideo(v) {
					appendShort(v)
				}
			}
		}
		if shortItems == nil {
			shortItems = []models.Video{}
		}
		// Apply independent Shorts ranking, feedback blocking & exclude tracking
		if userID != "" {
			blockedVideos, blockedChannels := s.recommendationFeedbackSets(ctx, userID)
			if len(blockedVideos) > 0 || len(blockedChannels) > 0 {
				filtered := make([]models.Video, 0, len(shortItems))
				for _, sv := range shortItems {
					if blockedVideos[sv.ID] || (sv.ChannelID != "" && blockedChannels[sv.ChannelID]) {
						continue
					}
					filtered = append(filtered, sv)
				}
				shortItems = filtered
			}
		}
		shortsExclude := parseExcludeIDs(r.URL.Query().Get("exclude"))
		if len(shortsExclude) > 0 {
			if unseenShorts := filterExcludedVideos(shortItems, shortsExclude); len(unseenShorts) > 0 {
				shortItems = unseenShorts
			}
		}
		if userID != "" && len(shortItems) > 0 {
			s.recordShownIDs(userID, "shorts", shortItems)
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"items":         shortItems,
			"page":          page,
			"limit":         limit,
			"total":         len(shortItems),
			"hasMore":       nextTok != "",
			"nextPageToken": nextTok,
			"prevPageToken": prevTok,
			"available":     true,
			"source":        "youtube_short_form",
			"sourcesActive": s.sourcesStatus(),
		})
		return
	}

	homeCatLower := strings.ToLower(category)
	forceRefresh := r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1"
	clientExclude := parseExcludeIDs(r.URL.Query().Get("exclude"))
	var topicHints []string
	if rawTopics := strings.TrimSpace(r.URL.Query().Get("topics")); rawTopics != "" {
		for _, t := range strings.Split(rawTopics, ",") {
			if clean := strings.TrimSpace(t); clean != "" && len(topicHints) < 4 {
				topicHints = append(topicHints, clean)
			}
		}
	}
	if (homeCatLower == "subscriptions" || homeCatLower == "subs") && userID != "" {
		if subFeed, ok := s.buildSubscriptionsHomeFeed(ctx, w, r, userID, page, limit); ok {
			writeJSON(w, http.StatusOK, subFeed)
			return
		}
	}

	if (userID != "" || len(topicHints) > 0) && !strings.HasPrefix(pageToken, "it:") && !strings.HasPrefix(pageToken, "ithome:") && !strings.HasPrefix(pageToken, "srch:") &&
		(homeCatLower == "for you" || homeCatLower == "home" || ((category == "" || strings.EqualFold(category, "All")) && sortBy != "recent" && sortBy != "trending" && sortBy != "views")) {
		if pRes := s.buildPersonalizedHomeFeedWithOptions(ctx, w, r, userID, pageToken, limit, forceRefresh, topicHints, clientExclude); pRes != nil && (len(pRes.Items) > 0 || pRes.EndOfFeed) {
			outItems := models.FilterNonShorts(pRes.Items)
			if len(outItems) > limit {
				outItems = outItems[:limit]
			}
			feedSource := "tubeplus_personalized"
			if pRes.IsFallback {
				feedSource = "fallback_popular"
			} else if pRes.ChannelTitle != "" {
				feedSource = "youtube_personalized"
			}
			writeJSON(w, http.StatusOK, models.PaginatedVideos{
				Items:         outItems,
				Page:          page,
				Limit:         limit,
				Total:         pRes.Total,
				HasMore:       pRes.NextPageToken != "",
				NextPageToken: pRes.NextPageToken,
				SourcesActive: s.sourcesStatus(),
				Personalized:  !pRes.IsFallback,
				IsFallback:    pRes.IsFallback,
				FeedSource:    feedSource,
				ChannelTitle:  pRes.ChannelTitle,
				ActivityCheck: pRes.ActivityCheck,
				FailedSources: pRes.FailedSources,
				EndOfFeed:     pRes.EndOfFeed,
				FeedBreakdown: pRes.FeedBreakdown,
			})
			return
		}
	}

	var nextPageToken, prevPageToken string
	var liveItems []models.Video
	var ytErr error

	// Hybrid YouTube discovery: YouTube Data API v3 + InnerTube (youtubei.js) continuations + fallback
	if strings.HasPrefix(pageToken, "ithome:") && s.IT != nil && s.IT.Enabled() {
		rawTok := strings.TrimPrefix(pageToken, "ithome:")
		if itRes, err := s.IT.GetHomeFeed(ctx, category, rawTok); err == nil && itRes != nil {
			if itRes.NextPageToken != "" {
				nextPageToken = "ithome:" + itRes.NextPageToken
			}
			seenIT := make(map[string]bool, len(itRes.Videos))
			for _, v := range itRes.Videos {
				if !seenIT[v.ID] {
					seenIT[v.ID] = true
					liveItems = append(liveItems, v)
				}
			}
		} else {
			ytErr = err
		}
	} else if strings.HasPrefix(pageToken, "it:") && s.IT != nil && s.IT.Enabled() {
		if itRes, err := s.IT.Search(ctx, innertube.SearchRequest{ContinuationToken: pageToken}); err == nil && itRes != nil {
			nextPageToken = itRes.NextPageToken
			seenIT := make(map[string]bool, len(itRes.Videos))
			for _, v := range itRes.Videos {
				if !seenIT[v.ID] {
					seenIT[v.ID] = true
					liveItems = append(liveItems, v)
				}
			}
		} else {
			ytErr = err
		}
	} else if s.YT != nil && s.YT.Enabled() {
		var ytRes *youtube.SearchResponse
		catLower := strings.ToLower(category)
		if strings.HasPrefix(pageToken, "srch:") {
			rawTok := strings.TrimPrefix(pageToken, "srch:")
			qTerm := category
			if qTerm == "" || strings.EqualFold(qTerm, "All") {
				qTerm = "trending videos tutorials music gaming"
			}
			ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
				Query:      qTerm,
				Category:   category,
				SearchType: "video",
				Order:      homeOrderForSort(sortBy),
				PageToken:  rawTok,
				MaxResults: limit,
				Embeddable: true,
			})
			if ytErr == nil && ytRes != nil {
				if ytRes.NextPageToken != "" {
					ytRes.NextPageToken = "srch:" + ytRes.NextPageToken
				} else if s.IT != nil && s.IT.Enabled() {
					ytRes.NextPageToken = "ithome:"
				}
			}
		} else {
			switch {
			case catLower == "live streams" || catLower == "live":
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "live stream",
					EventType:  "live",
					SearchType: "video",
					Order:      "viewCount",
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
			case catLower == "podcasts":
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "podcast full episode interview",
					SearchType: "video",
					Order:      homeOrderForSort(sortBy),
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
				for i := range ytResVideos(ytRes) {
					ytRes.Videos[i].Category = "Podcasts"
				}
			case catLower == "movies and trailers" || catLower == "movies":
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "official movie trailer film",
					Category:   "Movies and trailers",
					SearchType: "video",
					Order:      homeOrderForSort(sortBy),
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
			case catLower == "programming":
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "programming coding software engineering",
					SearchType: "video",
					Order:      homeOrderForSort(sortBy),
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
				for i := range ytResVideos(ytRes) {
					ytRes.Videos[i].Category = "Programming"
				}
			case catLower == "science":
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      "science physics space biology documentary",
					Category:   "Science",
					SearchType: "video",
					Order:      homeOrderForSort(sortBy),
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
				for i := range ytResVideos(ytRes) {
					ytRes.Videos[i].Category = "Science"
				}
			case sortBy == "recent" || sortBy == "date":
				qTerm := "trending news tech music gaming"
				if category != "" && !strings.EqualFold(category, "All") {
					qTerm = category
				}
				ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
					Query:      qTerm,
					Category:   category,
					SearchType: "video",
					Order:      "date",
					UploadDate: "month",
					PageToken:  pageToken,
					MaxResults: limit,
					Embeddable: true,
				})
			case sortBy == "recommended" && userID != "" && (category == "" || strings.EqualFold(category, "All")):
				// Tailor For You using user's TubePlus watch history / preferred categories
				prefs, _ := s.Store.GetUserPreferences(ctx, userID)
				hist, _ := s.Store.ListWatchHistory(ctx, userID)
				if len(hist) > 0 && hist[0].Category != "" {
					ytRes, ytErr = s.YT.FetchPopularPaged(ctx, hist[0].Category, pageToken, limit)
				} else if prefs != nil && len(prefs.PreferredCategories) > 0 {
					ytRes, ytErr = s.YT.FetchPopularPaged(ctx, prefs.PreferredCategories[0], pageToken, limit)
				}
				if ytRes == nil || ytErr != nil || len(ytRes.Videos) == 0 {
					ytRes, ytErr = s.YT.FetchPopularPaged(ctx, category, pageToken, limit)
				}
			default:
				popCategory := category
				if catLower == "trending" {
					popCategory = ""
				}
				ytRes, ytErr = s.YT.FetchPopularPagedWithRegionFresh(ctx, popCategory, "US", pageToken, limit, forceRefresh)
				if (ytErr != nil || ytRes == nil || len(ytRes.Videos) < 4) && popCategory != "" && !strings.EqualFold(popCategory, "All") {
					// Some YouTube regions lack mostPopular charts for every category; fallback to embeddable keyword search
					ytRes, ytErr = s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
						Query:      popCategory,
						Category:   popCategory,
						SearchType: "video",
						Order:      homeOrderForSort(sortBy),
						PageToken:  pageToken,
						MaxResults: limit,
						Embeddable: true,
					})
				} else if forceRefresh && pageToken == "" && (popCategory == "" || strings.EqualFold(popCategory, "All")) && s.IT != nil && s.IT.Enabled() {
					// Blend fresh InnerTube Home discovery items during explicit pull-to-refresh so the feed updates visibly
					if itRes, itErr := s.IT.GetHomeFeed(ctx, "", ""); itErr == nil && itRes != nil && len(itRes.Videos) > 0 {
						merged := make([]models.Video, 0, len(itRes.Videos)+len(ytResVideos(ytRes)))
						merged = append(merged, itRes.Videos...)
						if ytRes != nil {
							merged = append(merged, ytRes.Videos...)
						}
						if ytRes == nil {
							ytRes = &youtube.SearchResponse{}
						}
						ytRes.Videos = merged
						if itRes.NextPageToken != "" {
							ytRes.NextPageToken = "ithome:" + itRes.NextPageToken
						}
					}
				} else if ytErr == nil && ytRes != nil && ytRes.NextPageToken == "" && len(ytRes.Videos) > 0 {
					// Continue smoothly into embeddable search pagination once mostPopular chart ends
					ytRes.NextPageToken = "srch:"
				}
			}
		}
		if ytErr == nil && ytRes != nil {
			nextPageToken = ytRes.NextPageToken
			prevPageToken = ytRes.PrevPageToken
			seenHome := make(map[string]bool, len(ytRes.Videos))
			for i := range ytRes.Videos {
				v := ytRes.Videos[i]
				if v.SourceType == models.SourceYouTube && !seenHome[v.ID] {
					seenHome[v.ID] = true
					liveItems = append(liveItems, v)
				}
			}
		}
	}
	if len(liveItems) == 0 && s.IT != nil && s.IT.Enabled() && !strings.HasPrefix(pageToken, "it:") && !strings.HasPrefix(pageToken, "ithome:") {
		if itRes, err := s.IT.GetHomeFeed(ctx, category, ""); err == nil && itRes != nil && len(itRes.Videos) > 0 {
			if itRes.NextPageToken != "" {
				nextPageToken = "ithome:" + itRes.NextPageToken
			}
			seenIT := make(map[string]bool, len(itRes.Videos))
			for _, v := range itRes.Videos {
				if !seenIT[v.ID] {
					seenIT[v.ID] = true
					liveItems = append(liveItems, v)
				}
			}
			ytErr = nil
		}
	}
	if len(liveItems) == 0 && s.IT != nil && s.IT.Enabled() && !strings.HasPrefix(pageToken, "it:") && !strings.HasPrefix(pageToken, "ithome:") {
		qTerm := category
		if qTerm == "" || strings.EqualFold(qTerm, "All") {
			qTerm = "trending videos music technology gaming"
		}
		if itRes, err := s.IT.Search(ctx, innertube.SearchRequest{
			Query: qTerm,
			Type:  "video",
			Sort:  homeOrderForSort(sortBy),
		}); err == nil && itRes != nil {
			nextPageToken = itRes.NextPageToken
			seenIT := make(map[string]bool, len(itRes.Videos))
			for _, v := range itRes.Videos {
				if !seenIT[v.ID] {
					seenIT[v.ID] = true
					liveItems = append(liveItems, v)
				}
			}
			ytErr = nil
		}
	}

	var all []models.Video
	if len(liveItems) > 0 {
		all = liveItems
	} else {
		cachedYT, err := s.Store.ListVideos(ctx, category, string(models.SourceYouTube), false, userID)
		if err != nil || (len(cachedYT) == 0 && ytErr != nil) {
			if ytErr != nil {
				if s.Logger != nil {
					s.Logger.Warn("home_feed_upstream_error", "error", ytErr)
				}
				if errors.Is(ytErr, youtube.ErrQuotaExceeded) {
					writeJSON(w, http.StatusTooManyRequests, map[string]string{
						"error": "More videos will be available soon. Please try again later.",
						"code":  "quota_exceeded",
					})
					return
				}
				writeErr(w, http.StatusBadGateway, "Couldn't load videos. Tap to retry.")
				return
			}
			writeErr(w, http.StatusInternalServerError, "Couldn't load videos. Tap to retry.")
			return
		}
		all = cachedYT
	}

	if all == nil {
		all = []models.Video{}
	}

	switch sortBy {
	case "recent", "date":
		sort.SliceStable(all, func(i, j int) bool {
			return all[i].PublishedAt.After(all[j].PublishedAt)
		})
	case "recommended":
		if userID != "" && s.AI != nil {
			hist, _ := s.Store.ListWatchHistory(ctx, userID)
			liked, _ := s.Store.ListLikedVideos(ctx, userID)
			ranked := s.AI.RankPersonalized(ctx, hist, liked, all)
			if len(ranked.Items) > 0 {
				all = ranked.Items
			}
		}
	case "popular", "trending":
		sort.SliceStable(all, func(i, j int) bool {
			return all[i].ViewsCount > all[j].ViewsCount
		})
	default:
		if pageToken == "" {
			sort.SliceStable(all, func(i, j int) bool {
				if all[i].ViewsCount != all[j].ViewsCount {
					return all[i].ViewsCount > all[j].ViewsCount
				}
				return all[i].PublishedAt.After(all[j].PublishedAt)
			})
		}
	}

	blockedVideos, blockedChannels := s.recommendationFeedbackSets(ctx, userID)
	all = filterAndDiversifyFeed(all, blockedVideos, blockedChannels)
	if len(clientExclude) > 0 {
		if unseen := filterExcludedVideos(all, clientExclude); len(unseen) > 0 {
			all = unseen
		}
	}

	total := len(all)
	var items []models.Video
	hasMore := nextPageToken != ""
	if len(liveItems) > 0 {
		items = all
		if len(items) > limit {
			items = items[:limit]
		}
	} else {
		start := (page - 1) * limit
		if start > total {
			start = total
		}
		end := start + limit
		if end > total {
			end = total
		}
		items = all[start:end]
		hasMore = end < total || nextPageToken != ""
	}
	if items == nil {
		items = []models.Video{}
	}

	writeJSON(w, http.StatusOK, models.PaginatedVideos{
		Items:         items,
		Page:          page,
		Limit:         limit,
		Total:         total,
		HasMore:       hasMore,
		NextPageToken: nextPageToken,
		PrevPageToken: prevPageToken,
		SourcesActive: s.sourcesStatus(),
		Personalized:  false,
		IsFallback:    true,
		FeedSource:    "fallback_popular",
	})
}

func homeOrderForSort(sortBy string) string {
	switch sortBy {
	case "recent", "date":
		return "date"
	case "popular", "trending":
		return "viewCount"
	default:
		return "relevance"
	}
}

func ytResVideos(res *youtube.SearchResponse) []models.Video {
	if res == nil {
		return nil
	}
	return res.Videos
}

func (s *Server) Search(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeErr(w, http.StatusBadRequest, "query parameter q is required")
		return
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	maxResults, _ := strconv.Atoi(r.URL.Query().Get("maxResults"))
	if maxResults <= 0 || maxResults > 40 {
		maxResults = 20
	}
	userID := currentUserID(r)
	if userID != "" {
		if claims, ok := middleware.ClaimsFromContext(r.Context()); ok {
			s.ensureAuthenticatedUserProfile(ctx, claims)
		}
		_ = s.Store.RecordSearchQuery(ctx, userID, q, "youtube")
	}
	res := s.SearchSvc.Search(ctx, search.SearchParams{
		Query:      q,
		Source:     "youtube",
		Category:   r.URL.Query().Get("category"),
		Sort:       r.URL.Query().Get("sort"),
		Duration:   r.URL.Query().Get("duration"),
		UploadDate: r.URL.Query().Get("uploadDate"),
		Type:       r.URL.Query().Get("type"),
		PageToken:  r.URL.Query().Get("pageToken"),
		Embeddable: r.URL.Query().Get("embeddable") == "true",
		UseAI:      r.URL.Query().Get("ai") == "true",
		Page:       page,
		Limit:      maxResults,
		UserID:     userID,
	})
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) Categories(w http.ResponseWriter, r *http.Request) {
	items, err := s.Store.ListCategories(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading categories")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func extractRawYouTubeID(id string) string {
	if strings.HasPrefix(id, "yt_") {
		return strings.TrimPrefix(id, "yt_")
	}
	if !strings.Contains(id, "_") && len(id) == 11 {
		return id
	}
	return ""
}

func (s *Server) invalidateUserHomeCache(userID string) {
	if s.Google != nil && userID != "" {
		s.Google.InvalidateUserHomeCache(userID)
	}
}

func (s *Server) ensureVideoStored(ctx context.Context, videoID, userID string, fallback ...*models.Video) {
	if v, err := s.Store.GetVideo(ctx, videoID, userID); err == nil && v != nil {
		return
	}
	if ytID := extractRawYouTubeID(videoID); ytID != "" && s.YT != nil && s.YT.Enabled() {
		if vids, err := s.YT.FetchVideosByIDs(ctx, []string{ytID}); err == nil && len(vids) > 0 {
			vids[0].IsPublic = true
			_ = s.Store.UpsertVideo(ctx, vids[0])
			return
		}
	}
	if len(fallback) > 0 && fallback[0] != nil && fallback[0].ID != "" {
		v := *fallback[0]
		if v.ID != videoID {
			v.ID = videoID
		}
		v.IsPublic = true
		if v.Status == "" {
			v.Status = "ready"
		}
		if v.PublishedAt.IsZero() {
			v.PublishedAt = time.Now().UTC()
		}
		_ = s.Store.UpsertVideo(ctx, v)
	}
}

func (s *Server) GetVideo(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID := currentUserID(r)
	ytRawID := extractRawYouTubeID(id)

	// Fast path for YouTube videos: check cache / YouTube API first, then merge user state only when signed in
	if ytRawID != "" && s.YT != nil && s.YT.Enabled() {
		if vids, yErr := s.YT.FetchVideosByIDs(r.Context(), []string{ytRawID}); yErr == nil && len(vids) > 0 {
			v := vids[0]
			v.IsPublic = true
			if userID != "" {
				if stored, sErr := s.Store.GetVideo(r.Context(), v.ID, userID); sErr == nil && stored != nil {
					v.LikedByMe = stored.LikedByMe
					v.DislikedByMe = stored.DislikedByMe
					v.InWatchLater = stored.InWatchLater
					v.SubscribedToChannel = stored.SubscribedToChannel
					v.WatchProgressSeconds = stored.WatchProgressSeconds
					if stored.DislikesCount > 0 {
						v.DislikesCount = stored.DislikesCount
					}
				}
			}
			writeJSON(w, http.StatusOK, &v)
			return
		}
	}

	// Fallback metadata recovery via oEmbed when YouTube Data API is unavailable or quota-limited
	if ytRawID != "" && s.Meta != nil {
		if resolvedMap := s.Meta.ResolveBatch(r.Context(), []string{ytRawID}); len(resolvedMap) > 0 {
			if meta, ok := resolvedMap["yt_"+ytRawID]; ok && meta.MetadataStatus == models.MetadataStatusResolved && meta.Title != "" {
				v := models.Video{
					ID:                 "yt_" + ytRawID,
					SourceType:         models.SourceYouTube,
					SourceID:           ytRawID,
					Title:              meta.Title,
					ThumbnailURL:       meta.ThumbnailURL,
					ChannelID:          meta.ChannelID,
					ChannelName:        meta.ChannelName,
					ChannelAvatar:      meta.ChannelAvatar,
					DurationSeconds:    meta.DurationSeconds,
					IsShort:            meta.IsShort,
					IsPublic:           true,
					EmbedURL:           "https://www.youtube.com/embed/" + ytRawID,
					SourceURL:          "https://www.youtube.com/watch?v=" + ytRawID,
					PlaybackMethod:     "youtube_iframe",
					AvailabilityStatus: "available",
					Status:             "ready",
				}
				writeJSON(w, http.StatusOK, &v)
				return
			}
		}
	}

	v, err := s.Store.GetVideo(r.Context(), id, userID)
	if errors.Is(err, state.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this video is private")
		return
	}
	if err != nil || v == nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	if v.SourceType != models.SourceYouTube && v.SourceType != models.SourceOwn {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	if v.SourceType == models.SourceYouTube && v.SourceID != "" {
		if v.EmbedURL == "" {
			v.EmbedURL = "https://www.youtube.com/embed/" + v.SourceID
		}
		if v.PlaybackMethod == "" {
			v.PlaybackMethod = "youtube_iframe"
		}
	}
	s.Streaming.SignVideoURLs(v)
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) GetRelated(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID := currentUserID(r)
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	ytRawID := extractRawYouTubeID(id)

	var cur *models.Video
	if ytRawID != "" && s.YT != nil && s.YT.Enabled() {
		if vids, err := s.YT.FetchVideosByIDs(r.Context(), []string{ytRawID}); err == nil && len(vids) > 0 {
			cur = &vids[0]
		}
	}
	if cur == nil {
		cur, _ = s.Store.GetVideo(r.Context(), id, userID)
	}

	var related []models.Video
	seen := map[string]bool{id: true, "yt_" + ytRawID: true}
	var nextTok string

	// Prefer official YouTube Data API v3 discovery first unless continuing an InnerTube cursor
	if cur != nil && cur.SourceType == models.SourceYouTube && s.YT != nil && s.YT.Enabled() && !strings.HasPrefix(pageToken, "it:") {
		q := strings.TrimSpace(cur.Category + " " + cur.ChannelName)
		if q == "" {
			q = cur.Title
		}
		if ytRes, yErr := s.YT.SearchWithOptions(r.Context(), youtube.SearchOptions{
			Query:      q,
			MaxResults: 12,
			PageToken:  pageToken,
			Embeddable: true,
		}); yErr == nil && ytRes != nil {
			nextTok = ytRes.NextPageToken
			for _, v := range ytRes.Videos {
				if seen[v.ID] || models.IsShortVideo(v) || !models.IsValidPlayableVideo(v) {
					continue
				}
				seen[v.ID] = true
				related = append(related, v)
				if len(related) >= 12 {
					break
				}
			}
		}
	}

	if len(related) == 0 && ytRawID != "" && s.IT != nil && s.IT.Enabled() {
		if relRes, err := s.IT.GetRelated(r.Context(), ytRawID, pageToken); err == nil && relRes != nil && len(relRes.Videos) > 0 {
			nextTok = relRes.NextPageToken
			for _, v := range relRes.Videos {
				if seen[v.ID] || models.IsShortVideo(v) || !models.IsValidPlayableVideo(v) {
					continue
				}
				seen[v.ID] = true
				related = append(related, v)
			}
		}
	}

	if len(related) < 6 {
		all, _ := s.Store.ListVideos(r.Context(), "", string(models.SourceYouTube), false, userID)
		for _, v := range all {
			if seen[v.ID] || v.SourceType != models.SourceYouTube {
				continue
			}
			if cur != nil && (strings.EqualFold(v.Category, cur.Category) || v.ChannelID == cur.ChannelID) {
				seen[v.ID] = true
				related = append(related, v)
			}
		}
		for _, v := range all {
			if len(related) >= 12 {
				break
			}
			if seen[v.ID] || v.SourceType != models.SourceYouTube {
				continue
			}
			seen[v.ID] = true
			related = append(related, v)
		}
	}

	if related == nil {
		related = []models.Video{}
	}
	blockedVideos, blockedChannels := s.recommendationFeedbackSets(r.Context(), userID)
	related = filterAndDiversifyFeed(related, blockedVideos, blockedChannels)
	writeJSON(w, http.StatusOK, map[string]any{
		"items":         related,
		"nextPageToken": nextTok,
		"hasMore":       nextTok != "",
	})
}

func (s *Server) GetComments(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sortBy := r.URL.Query().Get("sort")
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))

	if ytRawID := extractRawYouTubeID(id); ytRawID != "" {
		if strings.HasPrefix(pageToken, "it:") && s.IT != nil && s.IT.Enabled() {
			if itRes, err := s.IT.GetComments(r.Context(), ytRawID, sortBy, pageToken); err == nil && itRes != nil {
				writeJSON(w, http.StatusOK, itRes)
				return
			}
		}
		if s.YT != nil && s.YT.Enabled() && !strings.HasPrefix(pageToken, "it:") {
			res, err := s.YT.FetchComments(r.Context(), ytRawID, sortBy, pageToken, 20)
			if err == nil {
				writeJSON(w, http.StatusOK, res)
				return
			}
			if !errors.Is(err, youtube.ErrCommentsDisabled) && s.IT != nil && s.IT.Enabled() {
				if itRes, itErr := s.IT.GetComments(r.Context(), ytRawID, sortBy, ""); itErr == nil && itRes != nil {
					writeJSON(w, http.StatusOK, itRes)
					return
				}
			}
			reason := "Comments are currently unavailable."
			switch {
			case errors.Is(err, youtube.ErrQuotaExceeded):
				reason = "More comments will be available soon. Please try again later."
			case errors.Is(err, youtube.ErrTimeout):
				reason = "Loading comments took too long. Please try again."
			case errors.Is(err, youtube.ErrAPIKeyRejected):
				reason = "Comments are currently unavailable for this video."
			}
			writeJSON(w, http.StatusOK, models.CommentsResponse{
				Items:  []models.Comment{},
				Source: "youtube",
				Reason: reason,
			})
			return
		}
		if s.IT != nil && s.IT.Enabled() {
			if itRes, itErr := s.IT.GetComments(r.Context(), ytRawID, sortBy, pageToken); itErr == nil && itRes != nil {
				writeJSON(w, http.StatusOK, itRes)
				return
			}
		}
		writeJSON(w, http.StatusOK, models.CommentsResponse{
			Items:  []models.Comment{},
			Source: "youtube",
			Reason: "Comments are currently unavailable for this video.",
		})
		return
	}

	items, err := s.Store.ListComments(r.Context(), id, currentUserID(r))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading comments")
		return
	}
	if items == nil {
		items = []models.Comment{}
	}
	if sortBy == "top" {
		sort.SliceStable(items, func(i, j int) bool {
			if items[i].LikesCount != items[j].LikesCount {
				return items[i].LikesCount > items[j].LikesCount
			}
			return items[i].CreatedAt.After(items[j].CreatedAt)
		})
	}
	writeJSON(w, http.StatusOK, models.CommentsResponse{
		Items:  items,
		Source: "tubeplus",
	})
}

func (s *Server) AddComment(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	v, err := s.Store.GetVideo(r.Context(), id, claims.UserID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	if v.SourceType == models.SourceYouTube {
		writeErr(w, http.StatusForbidden, "TubePlus does not proxy native YouTube comments on external YouTube videos")
		return
	}
	var req struct {
		Content  string `json:"content"`
		ParentID string `json:"parentId"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Content) == "" {
		writeErr(w, http.StatusBadRequest, "comment content is required")
		return
	}
	if len(req.Content) > 1000 {
		writeErr(w, http.StatusBadRequest, "comment must be 1000 characters or less")
		return
	}
	// Basic spam duplicate check within 15s
	if existing, err := s.Store.ListComments(r.Context(), id, claims.UserID); err == nil {
		for _, prev := range existing {
			if prev.UserID == claims.UserID && strings.EqualFold(prev.Content, strings.TrimSpace(req.Content)) && time.Since(prev.CreatedAt) < 15*time.Second {
				writeErr(w, http.StatusTooManyRequests, "please wait before posting the same comment again")
				return
			}
		}
	}

	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	u, _ := s.Store.GetUserByID(r.Context(), claims.UserID)
	name := claims.Username
	avatar := ""
	if u != nil {
		name = u.DisplayName
		avatar = u.AvatarURL
	}
	c := models.Comment{
		ID:           uuid.NewString(),
		VideoID:      id,
		UserID:       claims.UserID,
		ParentID:     strings.TrimSpace(req.ParentID),
		AuthorName:   name,
		AuthorAvatar: avatar,
		Content:      strings.TrimSpace(req.Content),
		CreatedAt:    time.Now().UTC(),
	}
	if err := s.Store.AddComment(r.Context(), c); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed adding comment")
		return
	}
	if v.OwnerUserID != "" && v.OwnerUserID != claims.UserID {
		prefs, pErr := s.Store.GetUserPreferences(r.Context(), v.OwnerUserID)
		if pErr != nil || prefs == nil || prefs.NotifyComments {
			_ = s.Store.CreateNotification(r.Context(), models.Notification{
				UserID:  v.OwnerUserID,
				Type:    "comment",
				Title:   "New comment on " + v.Title,
				Message: name + ": " + c.Content,
				Link:    "/watch/" + v.ID,
			})
		}
	}
	writeJSON(w, http.StatusCreated, c)
}

func (s *Server) SummarizeVideo(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	v, err := s.Store.GetVideo(r.Context(), id, currentUserID(r))
	if err != nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	res := s.AI.SummarizeAuthorized(r.Context(), *v)
	if !res.Authorized {
		writeErr(w, http.StatusForbidden, res.Summary)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) GetChannel(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID := currentUserID(r)
	tab := strings.TrimSpace(r.URL.Query().Get("tab"))
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))

	isYTCh := strings.HasPrefix(id, "yt_")
	tabLower := strings.ToLower(tab)

	// Official YouTube Data API v3 path for videos, playlists, and ytplv:/ytplp: pagination
	triedYTChannel := false
	useYTFirst := isYTCh && s.YT != nil && s.YT.Enabled() && !strings.HasPrefix(pageToken, "it:") &&
		(strings.HasPrefix(pageToken, "ytplv:") || strings.HasPrefix(pageToken, "ytplp:") || tabLower == "" || tabLower == "videos" || tabLower == "playlists")

	if useYTFirst {
		triedYTChannel = true
		if ytCh, yErr := s.YT.FetchChannelPaged(r.Context(), strings.TrimPrefix(id, "yt_"), tabLower, pageToken); yErr == nil && ytCh != nil {
			if userID != "" {
				if stored, sErr := s.Store.GetChannel(r.Context(), id, userID); sErr == nil && stored != nil {
					ytCh.SubscribedByMe = stored.SubscribedByMe
				}
			}
			if ytCh.Videos == nil {
				ytCh.Videos = []models.Video{}
			}
			if ytCh.Playlists == nil {
				ytCh.Playlists = []models.Playlist{}
			}
			writeJSON(w, http.StatusOK, ytCh)
			return
		}
	}

	// InnerTube path for shorts/live tabs, it: continuations, or fallback
	if isYTCh && s.IT != nil && s.IT.Enabled() {
		if itCh, err := s.IT.GetChannel(r.Context(), id, tab, pageToken); err == nil && itCh != nil && (itCh.Channel != nil || len(itCh.Videos) > 0 || len(itCh.Playlists) > 0) {
			chObj := itCh.Channel
			if chObj == nil {
				chObj = &models.Channel{ID: id, SourceType: models.SourceYouTube, SourceID: strings.TrimPrefix(id, "yt_")}
			}
			chObj.Videos = itCh.Videos
			chObj.Playlists = itCh.Playlists
			chObj.NextPageToken = itCh.NextPageToken
			if pageToken == "" && (chObj.SubscribersCount == 0 || chObj.VideosCount == 0) && s.YT != nil && s.YT.Enabled() {
				rawChID := strings.TrimPrefix(id, "yt_")
				if chMap := s.YT.FetchChannelsMap(r.Context(), []string{rawChID}); len(chMap) > 0 {
					if meta, ok := chMap[rawChID]; ok {
						if chObj.SubscribersCount == 0 {
							chObj.SubscribersCount = meta.SubscribersCount
							chObj.HiddenSubscriberCount = meta.HiddenSubscriberCount
						}
						if chObj.VideosCount == 0 {
							chObj.VideosCount = meta.VideosCount
						}
						if chObj.ViewCount == 0 {
							chObj.ViewCount = meta.ViewCount
						}
						if chObj.Handle == "" {
							chObj.Handle = meta.Handle
						}
						if chObj.AvatarURL == "" {
							chObj.AvatarURL = meta.AvatarURL
						}
					}
				}
			}
			if userID != "" {
				if stored, sErr := s.Store.GetChannel(r.Context(), id, userID); sErr == nil && stored != nil {
					chObj.SubscribedByMe = stored.SubscribedByMe
				}
			}
			if chObj.Videos == nil {
				chObj.Videos = []models.Video{}
			}
			if chObj.Playlists == nil {
				chObj.Playlists = []models.Playlist{}
			}
			writeJSON(w, http.StatusOK, chObj)
			return
		}
	}

	// Fallback: resolve official channel stats and uploads/shorts/live/playlists from YouTube Data API v3
	if !triedYTChannel && isYTCh && s.YT != nil && s.YT.Enabled() {
		if ytCh, yErr := s.YT.FetchChannelPaged(r.Context(), strings.TrimPrefix(id, "yt_"), tabLower, pageToken); yErr == nil && ytCh != nil {
			if userID != "" {
				if stored, sErr := s.Store.GetChannel(r.Context(), id, userID); sErr == nil && stored != nil {
					ytCh.SubscribedByMe = stored.SubscribedByMe
				}
			}
			if ytCh.Videos == nil {
				ytCh.Videos = []models.Video{}
			}
			if ytCh.Playlists == nil {
				ytCh.Playlists = []models.Playlist{}
			}
			writeJSON(w, http.StatusOK, ytCh)
			return
		}
	}

	ch, err := s.Store.GetChannel(r.Context(), id, userID)
	if err != nil || ch == nil {
		writeErr(w, http.StatusNotFound, "channel not found")
		return
	}
	if ch.SourceType != models.SourceYouTube && ch.SourceType != models.SourceOwn {
		writeErr(w, http.StatusNotFound, "channel not found")
		return
	}
	if ch.OwnerUserID != "" && ch.OwnerUserID != userID {
		if prefs, pErr := s.Store.GetUserPreferences(r.Context(), ch.OwnerUserID); pErr == nil && prefs != nil && !prefs.PrivacyPublicPlaylists {
			ch.Playlists = []models.Playlist{}
		}
	}
	for i := range ch.Videos {
		s.Streaming.SignVideoURLs(&ch.Videos[i])
	}
	if ch.Videos == nil {
		ch.Videos = []models.Video{}
	}
	if ch.Playlists == nil {
		ch.Playlists = []models.Playlist{}
	}
	writeJSON(w, http.StatusOK, ch)
}

func (s *Server) ToggleSubscribe(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	var meta struct {
		Name       string            `json:"name"`
		AvatarURL  string            `json:"avatarUrl"`
		SourceType models.SourceType `json:"sourceType"`
	}
	_ = decodeJSON(r, &meta)
	if meta.SourceType == "" {
		meta.SourceType = models.SourceOwn
	}
	if meta.Name == "" {
		meta.Name = id
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	sub, count, err := s.Store.ToggleSubscription(r.Context(), claims.UserID, models.Channel{
		ID:         id,
		SourceType: meta.SourceType,
		SourceID:   id,
		Name:       meta.Name,
		AvatarURL:  meta.AvatarURL,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed updating subscription")
		return
	}
	if sub {
		if ch, chErr := s.Store.GetChannel(r.Context(), id, claims.UserID); chErr == nil && ch != nil && ch.OwnerUserID != "" && ch.OwnerUserID != claims.UserID {
			prefs, pErr := s.Store.GetUserPreferences(r.Context(), ch.OwnerUserID)
			if pErr != nil || prefs == nil || prefs.NotifySubscriptions {
				_ = s.Store.CreateNotification(r.Context(), models.Notification{
					UserID:  ch.OwnerUserID,
					Type:    "subscriber",
					Title:   "New TubePlus subscriber",
					Message: claims.Username + " subscribed to " + ch.Name,
					Link:    "/channel/" + ch.ID,
				})
			}
		}
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]any{"subscribed": sub, "subscribersCount": count})
}

func (s *Server) ToggleLike(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	id := chi.URLParam(r, "id")
	var meta struct {
		Video *models.Video `json:"video"`
	}
	_ = decodeJSON(r, &meta)
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), id, claims.UserID, meta.Video)
	liked, count, err := s.Store.ToggleLike(r.Context(), claims.UserID, id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)

	youtubeSynced := false
	if strings.HasPrefix(id, "yt_") && s.Google != nil {
		if conn, cErr := s.resolveYouTubeConnection(r, claims.UserID); cErr == nil && conn != nil && auth.HasYouTubeWriteScope(conn.Scope) {
			rating := "none"
			if liked {
				rating = "like"
			}
			if rateErr := s.Google.RateYouTubeVideo(r.Context(), conn, strings.TrimPrefix(id, "yt_"), rating); rateErr == nil {
				youtubeSynced = true
				s.Google.InvalidateUserCache(claims.UserID)
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"liked":         liked,
		"likesCount":    count,
		"youtubeSynced": youtubeSynced,
	})
}

func (s *Server) GetPlaylist(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	pageToken := strings.TrimSpace(r.URL.Query().Get("pageToken"))
	if strings.HasPrefix(id, "ytpl_") && s.Google != nil && s.Google.Enabled() && !strings.HasPrefix(pageToken, "it:") {
		if claims, ok := middleware.ClaimsFromContext(r.Context()); ok && claims.UserID != "" {
			if conn, _ := s.resolveYouTubeConnection(r, claims.UserID); conn != nil {
				if pl, updatedConn, oErr := s.Google.FetchPlaylistPagedWithOAuth(r.Context(), conn, id, pageToken); oErr == nil && pl != nil {
					if updatedConn != nil {
						_ = s.Store.SaveYouTubeConnection(r.Context(), *updatedConn)
					}
					writeJSON(w, http.StatusOK, pl)
					return
				}
			}
		}
	}
	if strings.HasPrefix(id, "ytpl_") && s.YT != nil && s.YT.Enabled() && !strings.HasPrefix(pageToken, "it:") {
		if pl, err := s.YT.FetchPlaylistPaged(r.Context(), id, pageToken); err == nil && pl != nil {
			writeJSON(w, http.StatusOK, pl)
			return
		}
	}
	if strings.HasPrefix(id, "ytpl_") && s.IT != nil && s.IT.Enabled() {
		if itPl, err := s.IT.GetPlaylist(r.Context(), id, pageToken); err == nil && itPl != nil && itPl.Playlist != nil {
			writeJSON(w, http.StatusOK, itPl.Playlist)
			return
		}
	}
	pl, err := s.Store.GetPlaylist(r.Context(), id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "playlist not found")
		return
	}
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !pl.IsPublic && (!ok || claims.UserID != pl.UserID) {
		writeErr(w, http.StatusForbidden, "this playlist is private")
		return
	}
	for i := range pl.Items {
		s.Streaming.SignVideoURLs(&pl.Items[i])
	}
	writeJSON(w, http.StatusOK, pl)
}

func (s *Server) Register(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string `json:"username"`
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	if req.Username == "" || !strings.Contains(req.Email, "@") || len(req.Password) < 6 {
		writeErr(w, http.StatusBadRequest, "valid username, email, and >=6 char password required")
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	user := models.UserProfile{
		ID:           uuid.NewString(),
		Username:     req.Username,
		Email:        req.Email,
		PasswordHash: hash,
		DisplayName:  req.DisplayName,
		Role:         "user",
		CreatedAt:    time.Now().UTC(),
	}
	if err := s.Store.CreateUser(r.Context(), user); err != nil {
		if errors.Is(err, state.ErrConflict) {
			writeErr(w, http.StatusConflict, "username or email already registered")
			return
		}
		writeErr(w, http.StatusInternalServerError, "could not register user")
		return
	}
	tok, err := s.issueUserJWT(user)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "token generation failed")
		return
	}
	s.setSessionCookie(w, tok)
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "user": user})
}

func (s *Server) Login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	user, err := s.Store.GetUserByEmail(r.Context(), req.Email)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	if user.PasswordHash == "" && user.GoogleSub != "" {
		writeErr(w, http.StatusUnauthorized, "this account uses Google Sign-In; continue with Google or reset your password")
		return
	}
	if !auth.CheckPassword(user.PasswordHash, req.Password) {
		writeErr(w, http.StatusUnauthorized, "invalid email or password")
		return
	}
	tok, err := s.issueUserJWT(*user)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "token generation failed")
		return
	}
	s.setSessionCookie(w, tok)
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "user": user})
}

func (s *Server) GetProfile(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	u, err := s.Store.GetUserByID(r.Context(), claims.UserID)
	if err == nil && u != nil {
		writeJSON(w, http.StatusOK, u)
		return
	}
	if errors.Is(err, state.ErrDeleted) {
		writeErr(w, http.StatusNotFound, "user not found")
		return
	}
	if claims.UserID != "" && claims.Email != "" {
		u := models.UserProfile{
			ID:           claims.UserID,
			Username:     claims.Username,
			Email:        claims.Email,
			DisplayName:  claims.DisplayName,
			AvatarURL:    claims.AvatarURL,
			Role:         claims.Role,
			GoogleSub:    claims.GoogleSub,
			AuthProvider: claims.AuthProvider,
			CreatedAt:    time.Now().UTC(),
		}
		if u.DisplayName == "" {
			u.DisplayName = u.Username
		}
		_ = s.Store.CreateUser(r.Context(), u)
		writeJSON(w, http.StatusOK, &u)
		return
	}
	writeErr(w, http.StatusNotFound, "user not found")
}

func (s *Server) GetHistory(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, err := s.Store.ListWatchHistory(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading history")
		return
	}
	for i := range items {
		s.Streaming.SignVideoURLs(&items[i])
	}
	if items == nil {
		items = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) RecordHistory(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		VideoID                string        `json:"videoId"`
		PositionSeconds        int           `json:"positionSeconds"`
		WatchedDurationSeconds int           `json:"watchedDurationSeconds"`
		DurationSeconds        int           `json:"durationSeconds"`
		Completed              bool          `json:"completed"`
		Video                  *models.Video `json:"video"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid payload")
		return
	}
	req.VideoID = strings.TrimSpace(req.VideoID)
	if req.VideoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required")
		return
	}
	if prefs, pErr := s.Store.GetUserPreferences(r.Context(), claims.UserID); pErr == nil && prefs != nil && prefs.HistoryPaused {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "paused": true})
		return
	}
	if req.PositionSeconds < 0 {
		req.PositionSeconds = 0
	}
	if req.WatchedDurationSeconds < 0 {
		req.WatchedDurationSeconds = 0
	}
	if req.DurationSeconds < 0 {
		req.DurationSeconds = 0
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), req.VideoID, claims.UserID, req.Video)
	if err := s.Store.RecordWatchHistoryWithStats(r.Context(), claims.UserID, req.VideoID, req.PositionSeconds, req.WatchedDurationSeconds, req.DurationSeconds, req.Completed); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.PositionSeconds <= 5 || req.Completed {
		s.invalidateUserHomeCache(claims.UserID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "paused": false})
}

func (s *Server) ClearHistory(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	if err := s.Store.ClearWatchHistory(r.Context(), claims.UserID); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed clearing history")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GetUserPlaylists(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, err := s.Store.ListUserPlaylists(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed loading playlists")
		return
	}
	if items == nil {
		items = []models.Playlist{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) CreatePlaylist(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		Title       string `json:"title"`
		Description string `json:"description"`
		IsPublic    bool   `json:"isPublic"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid payload")
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" {
		writeErr(w, http.StatusBadRequest, "playlist title is required")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	pl, err := s.Store.CreatePlaylist(r.Context(), models.Playlist{
		ID:          uuid.NewString(),
		UserID:      claims.UserID,
		Title:       req.Title,
		Description: strings.TrimSpace(req.Description),
		IsPublic:    req.IsPublic,
		CreatedAt:   time.Now().UTC(),
		UpdatedAt:   time.Now().UTC(),
	})
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, pl)
}

func (s *Server) AddPlaylistItem(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	plID := chi.URLParam(r, "id")
	var req struct {
		VideoID string        `json:"videoId"`
		Video   *models.Video `json:"video"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid payload")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), req.VideoID, claims.UserID, req.Video)
	if err := s.Store.AddPlaylistItem(r.Context(), claims.UserID, plID, req.VideoID); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) RemovePlaylistItem(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	plID := chi.URLParam(r, "id")
	vidID := chi.URLParam(r, "videoId")
	if err := s.Store.RemovePlaylistItem(r.Context(), claims.UserID, plID, vidID); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) GetWatchLater(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, _ := s.Store.ListWatchLater(r.Context(), claims.UserID)
	for i := range items {
		s.Streaming.SignVideoURLs(&items[i])
	}
	if items == nil {
		items = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) ToggleWatchLater(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		VideoID string        `json:"videoId"`
		Video   *models.Video `json:"video"`
	}
	if err := decodeJSON(r, &req); err != nil || req.VideoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId required")
		return
	}
	s.ensureAuthenticatedUserProfile(r.Context(), claims)
	s.ensureVideoStored(r.Context(), req.VideoID, claims.UserID, req.Video)
	saved, err := s.Store.ToggleWatchLater(r.Context(), claims.UserID, req.VideoID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed updating watch later")
		return
	}
	s.invalidateUserHomeCache(claims.UserID)
	writeJSON(w, http.StatusOK, map[string]bool{"saved": saved})
}

func (s *Server) GetLikedVideos(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, _ := s.Store.ListLikedVideos(r.Context(), claims.UserID)
	for i := range items {
		s.Streaming.SignVideoURLs(&items[i])
	}
	if items == nil {
		items = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) GetSubscriptions(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	channelsOnly := r.URL.Query().Get("channelsOnly") == "true" || r.URL.Query().Get("channelsOnly") == "1"
	channels, videos, _ := s.Store.ListSubscriptions(r.Context(), claims.UserID)
	if channelsOnly {
		if channels == nil {
			channels = []models.Channel{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"channels": channels, "videos": []models.Video{}})
		return
	}
	for i := range videos {
		s.Streaming.SignVideoURLs(&videos[i])
	}

	// Enrich subscribed YouTube channels dynamically from YouTube Data API v3 (cached) without storing public YouTube catalogs in Supabase
	if s.YT != nil && s.YT.Enabled() && len(channels) > 0 {
		var ytChans []models.Channel
		for _, ch := range channels {
			if ch.SourceType == models.SourceYouTube || strings.HasPrefix(ch.ID, "yt_") {
				ytChans = append(ytChans, ch)
				if len(ytChans) >= 6 {
					break
				}
			}
		}
		if len(ytChans) > 0 {
			var mu sync.Mutex
			var wg sync.WaitGroup
			seen := make(map[string]bool, len(videos))
			for _, v := range videos {
				seen[v.ID] = true
			}
			for _, ch := range ytChans {
				wg.Add(1)
				go func(cid string) {
					defer wg.Done()
					if full, err := s.YT.FetchChannel(r.Context(), strings.TrimPrefix(cid, "yt_")); err == nil && full != nil {
						mu.Lock()
						for _, v := range full.Videos {
							if !seen[v.ID] && !models.IsShortVideo(v) && models.IsValidPlayableVideo(v) {
								seen[v.ID] = true
								videos = append(videos, v)
							}
						}
						mu.Unlock()
					}
				}(ch.ID)
			}
			wg.Wait()
			sort.SliceStable(videos, func(i, j int) bool {
				return videos[i].PublishedAt.After(videos[j].PublishedAt)
			})
		}
	}

	filteredVideos := make([]models.Video, 0, len(videos))
	for _, v := range videos {
		if !models.IsShortVideo(v) {
			filteredVideos = append(filteredVideos, v)
		}
	}
	videos = filteredVideos
	if channels == nil {
		channels = []models.Channel{}
	}
	if videos == nil {
		videos = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": channels, "videos": videos})
}

func (s *Server) GetMyVideos(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	items, _ := s.Store.ListUserVideos(r.Context(), claims.UserID)
	for i := range items {
		s.Streaming.SignVideoURLs(&items[i])
	}
	if items == nil {
		items = []models.Video{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) Recommendations(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()

	userID := currentUserID(r)
	forceRefresh := r.URL.Query().Get("refresh") == "true" || r.URL.Query().Get("refresh") == "1"
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 40 {
		limit = 20
	}
	clientExclude := parseExcludeIDs(r.URL.Query().Get("exclude"))

	var (
		hist         []models.Video
		importedHist *models.ImportedWatchHistorySummary
		liked        []models.Video
		watchLater   []models.Video
		playlists    []models.Playlist
		searchHist   []models.SearchHistoryItem
		prefs        *models.UserPreferences
		subChans     []models.Channel
		subVids      []models.Video
	)
	subIDs := make(map[string]bool)
	blockedVideos, blockedChannels := s.recommendationFeedbackSets(ctx, userID)

	if userID != "" {
		hist, _ = s.Store.ListWatchHistory(ctx, userID)
		if config.EnableYouTubeHistoryImport {
			importedHist, _ = s.Store.GetImportedHistory(ctx, userID, 250)
		}
		liked, _ = s.Store.ListLikedVideos(ctx, userID)
		watchLater, _ = s.Store.ListWatchLater(ctx, userID)
		playlists, _ = s.Store.ListUserPlaylists(ctx, userID)
		searchHist, _ = s.Store.ListSearchHistory(ctx, userID, 12)
		prefs, _ = s.Store.GetUserPreferences(ctx, userID)
		subChans, subVids, _ = s.Store.ListSubscriptions(ctx, userID)
		for _, ch := range subChans {
			subIDs[ch.ID] = true
		}

		// Merge YouTube OAuth liked videos & subscriptions when connected
		if conn, err := s.resolveYouTubeConnection(r, userID); err == nil && conn != nil && s.Google != nil {
			if accessTok, updatedConn, tokErr := s.Google.EnsureValidAccessToken(ctx, conn); tokErr == nil {
				if updatedConn != nil {
					s.persistYouTubeConnection(ctx, w, *updatedConn)
					conn = updatedConn
				}
				if ytLiked, lErr := s.Google.FetchYouTubeLikedVideos(ctx, conn, accessTok, "", 30, forceRefresh); lErr == nil && ytLiked != nil {
					liked = append(ytLiked.Items, liked...)
				}
				if subPage, sErr := s.Google.FetchAllYouTubeSubscriptions(ctx, accessTok, userID, "", "relevance", forceRefresh); sErr == nil && subPage != nil {
					for _, ch := range subPage.Channels {
						subIDs[ch.ID] = true
					}
					if ytSubVids, vErr := s.Google.FetchSubscribedChannelsVideos(ctx, accessTok, userID, subPage.Channels, auth.SubFeedOptions{
						MaxChannels:      24,
						VideosPerChannel: 4,
						ForceRefresh:     forceRefresh,
					}); vErr == nil {
						subVids = append(subVids, ytSubVids...)
					}
				}
			}
		}
	}

	var prefCats []string
	if prefs != nil {
		prefCats = prefs.PreferredCategories
	}
	var topicHints []string
	if rawTopics := strings.TrimSpace(r.URL.Query().Get("topics")); rawTopics != "" {
		for _, t := range strings.Split(rawTopics, ",") {
			if clean := strings.TrimSpace(t); clean != "" && len(topicHints) < 4 {
				topicHints = append(topicHints, clean)
			}
		}
	}

	excludedIDs := clientExclude
	if forceRefresh {
		excludedIDs = s.combinedExcludedIDs(userID, "normal", clientExclude)
	}

	sig := recommendations.Signals{
		UserID:               userID,
		History:              hist,
		ImportedHistory:      importedHist,
		Liked:                liked,
		WatchLater:           watchLater,
		Playlists:            playlists,
		SubscribedChannelIDs: subIDs,
		PreferredCategories:  prefCats,
		SearchHistory:        searchHist,
		BlockedVideoIDs:      blockedVideos,
		BlockedChannelIDs:    blockedChannels,
		ExcludedVideoIDs:     excludedIDs,
		TopicHints:           topicHints,
	}

	// Never return random unrelated videos when personalization signals are completely absent.
	if !sig.HasPersonalizationData() {
		writeJSON(w, http.StatusOK, models.RecommendationsResult{
			Items:     []models.Video{},
			Reason:    "Watch or like a few videos to get personalized recommendations.",
			AIPowered: false,
		})
		return
	}

	profile := recommendations.BuildProfile(sig, recommendations.DefaultWeights())
	candidates := make([]models.Video, 0, len(subVids)+32)
	candidates = append(candidates, subVids...)

	if s.YT != nil && s.YT.Enabled() {
		seeds := recommendations.TopSeedQueries(profile, 3)
		for _, seed := range seeds {
			order := "relevance"
			if forceRefresh {
				order = "date"
			}
			if ytRes, err := s.YT.SearchWithOptions(ctx, youtube.SearchOptions{
				Query:      seed,
				SearchType: "video",
				Order:      order,
				MaxResults: 12,
				Embeddable: true,
			}); err == nil && ytRes != nil {
				candidates = append(candidates, ytRes.Videos...)
			}
		}
	}

	// Also consider cached YouTube non-Short videos (scored strictly for relevance below)
	cached, _ := s.Store.ListVideos(ctx, "", string(models.SourceYouTube), false, userID)
	candidates = append(candidates, cached...)

	// Strictly filter to valid, playable, non-Short, relevant items
	ranked := recommendations.RankNormalVideos(candidates, sig, s.AI.Weights(), true)
	items := make([]models.Video, 0, len(ranked))
	for _, rItem := range ranked {
		items = append(items, rItem.Video)
		if len(items) >= limit {
			break
		}
	}
	items = filterAndDiversifyFeed(items, blockedVideos, blockedChannels)
	if len(items) > 0 {
		s.recordShownIDs(userID, "normal", items)
	}

	reason := "Based on your watch history, liked videos, and interests"
	if len(items) == 0 {
		reason = "No new matching recommendations right now. Watch or like more videos to expand your feed."
	}
	writeJSON(w, http.StatusOK, models.RecommendationsResult{
		Items:     items,
		Reason:    reason,
		AIPowered: false,
	})
}

func (s *Server) AIAssistant(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Message string `json:"message"`
	}
	if err := decodeJSON(r, &req); err != nil || strings.TrimSpace(req.Message) == "" {
		writeErr(w, http.StatusBadRequest, "message is required")
		return
	}
	enhanced, _ := s.AI.EnhanceSearchQuery(r.Context(), req.Message)
	if enhanced == "" {
		enhanced = strings.TrimSpace(req.Message)
	}
	var items []models.Video
	if s.YT != nil && s.YT.Enabled() {
		if res, err := s.ytSearchService().Search(r.Context(), search.YouTubeQueryParams{
			Query:      enhanced,
			Embeddable: true,
			MaxResults: 6,
			UserID:     currentUserID(r),
		}); err == nil && res != nil {
			items = res.Items
		}
	}
	if len(items) == 0 {
		searchRes := s.SearchSvc.Search(r.Context(), search.SearchParams{
			Query:  enhanced,
			Source: "youtube",
			UseAI:  false,
			Page:   1,
			Limit:  6,
			UserID: currentUserID(r),
		})
		items = searchRes.Items
	}
	reply := s.AI.DiscoveryAssistant(r.Context(), req.Message, items, enhanced)
	writeJSON(w, http.StatusOK, reply)
}

func (s *Server) UploadMedia(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	r.Body = http.MaxBytesReader(w, r.Body, s.Cfg.MaxUploadBytes+(2<<20))
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeErr(w, http.StatusBadRequest, "file too large or invalid multipart upload")
		return
	}
	file, header, err := r.FormFile("video")
	if err != nil {
		writeErr(w, http.StatusBadRequest, "video file field is required")
		return
	}
	defer file.Close()

	u, err := s.Store.GetUserByID(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "user not found")
		return
	}

	title := strings.TrimSpace(r.FormValue("title"))
	if title == "" {
		title = strings.TrimSuffix(header.Filename, filepath.Ext(header.Filename))
	}
	category := r.FormValue("category")
	if category == "" {
		category = "Technology"
	}

	isPublic := r.FormValue("isPublic") != "false"
	params := media.UploadParams{
		User:        *u,
		Title:       title,
		Description: r.FormValue("description"),
		Category:    category,
		Transcript:  r.FormValue("transcript"),
		IsShort:     false,
		IsPublic:    isPublic,
		File:        file,
		Header:      header,
	}
	if thumbFile, thumbHeader, tErr := r.FormFile("thumbnail"); tErr == nil {
		defer thumbFile.Close()
		params.ThumbFile = thumbFile
		params.ThumbHeader = thumbHeader
	}
	video, err := s.Media.ProcessUpload(r.Context(), params)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	s.Streaming.SignVideoURLs(video)
	if prefs, pErr := s.Store.GetUserPreferences(r.Context(), claims.UserID); pErr != nil || prefs == nil || prefs.NotifyUploads {
		_ = s.Store.CreateNotification(r.Context(), models.Notification{
			UserID:  claims.UserID,
			Type:    "upload",
			Title:   "Video upload ready",
			Message: "\"" + video.Title + "\" finished processing on TubePlus.",
			Link:    "/watch/" + video.ID,
		})
	}
	writeJSON(w, http.StatusCreated, video)
}

func (s *Server) GetDownloadOptions(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	userID := currentUserID(r)

	if extractRawYouTubeID(id) != "" {
		writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
			Downloadable: false,
			Reason:       "Offline downloads are only supported for TubePlus Creator uploads and explicitly authorized videos in compliance with content licensing terms.",
			Options:      []models.DownloadOption{},
		})
		return
	}

	v, err := s.Store.GetVideo(r.Context(), id, userID)
	if errors.Is(err, state.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this video is private")
		return
	}
	if err != nil || v == nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	if !v.Downloadable || v.SourceType == models.SourceYouTube {
		writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
			Downloadable: false,
			Reason:       "This video does not have an authorized downloadable source.",
			Options:      []models.DownloadOption{},
		})
		return
	}

	wVal, hVal := 0, 0
	if v.MediaMetadata != nil {
		wVal = v.MediaMetadata.Width
		hVal = v.MediaMetadata.Height
	}
	qual, label := formatOriginalQualityLabel(hVal)

	if v.SourceType != models.SourceOwn {
		extURL := externalDownloadURL(v)
		if extURL == "" {
			writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
				Downloadable: false,
				Reason:       "No downloadable media stream is currently available for this video.",
				Options:      []models.DownloadOption{},
			})
			return
		}
		sizeBytes, mime, ok := probeRemoteMedia(r.Context(), extURL)
		if !ok {
			writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
				Downloadable: false,
				Reason:       "The authorized external media file is currently unreachable.",
				Options:      []models.DownloadOption{},
			})
			return
		}
		writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
			Downloadable: true,
			Options: []models.DownloadOption{
				{
					Quality:       qual,
					Label:         label,
					URL:           s.Streaming.SignDownloadURL(v.ID, "original"),
					MimeType:      mime,
					FileSizeBytes: sizeBytes,
					Width:         wVal,
					Height:        hVal,
					IsOriginal:    true,
				},
			},
		})
		return
	}

	sizeBytes, mimeType, found := s.findOwnedOriginalInfo(r.Context(), v)
	if !found {
		writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
			Downloadable: false,
			Reason:       "The media file for this video could not be found in storage.",
			Options:      []models.DownloadOption{},
		})
		return
	}

	options := []models.DownloadOption{
		{
			Quality:       qual,
			Label:         label,
			URL:           s.Streaming.SignDownloadURL(v.ID, "original"),
			MimeType:      mimeType,
			FileSizeBytes: sizeBytes,
			Width:         wVal,
			Height:        hVal,
			IsOriginal:    true,
		},
	}

	if _, ffErr := exec.LookPath(s.Cfg.FFmpegPath); ffErr == nil {
		for _, rItem := range s.Streaming.ParseHLSRenditions(v.ID) {
			if hVal > 0 && rItem.Height == hVal {
				continue
			}
			var rSize int64
			if st, stErr := os.Stat(s.Streaming.CachedDownloadRenditionPath(v.ID, rItem.Height)); stErr == nil && st.Size() > 0 {
				rSize = st.Size()
			}
			options = append(options, models.DownloadOption{
				Quality:       fmt.Sprintf("%dp", rItem.Height),
				Label:         formatRenditionLabel(rItem.Height),
				URL:           s.Streaming.SignDownloadURL(v.ID, fmt.Sprintf("%dp", rItem.Height)),
				MimeType:      "video/mp4",
				FileSizeBytes: rSize,
				Width:         rItem.Width,
				Height:        rItem.Height,
				IsOriginal:    false,
			})
		}
	}

	writeJSON(w, http.StatusOK, models.DownloadOptionsResponse{
		Downloadable: true,
		Options:      options,
	})
}

func (s *Server) DownloadMedia(w http.ResponseWriter, r *http.Request) {
	s.serveAuthorizedMedia(w, r, true)
}

func (s *Server) StreamMedia(w http.ResponseWriter, r *http.Request) {
	s.serveAuthorizedMedia(w, r, r.URL.Query().Get("download") == "1")
}

func (s *Server) serveAuthorizedMedia(w http.ResponseWriter, r *http.Request, asDownload bool) {
	id := chi.URLParam(r, "id")
	if !s.Streaming.VerifyRequest(id, r) {
		writeErr(w, http.StatusForbidden, "expired or invalid signed stream URL")
		return
	}
	v, err := s.Store.GetVideo(r.Context(), id, currentUserID(r))
	if errors.Is(err, state.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this video is private")
		return
	}
	if err != nil || v == nil {
		writeErr(w, http.StatusNotFound, "video not found")
		return
	}
	if asDownload && (!v.Downloadable || v.SourceType == models.SourceYouTube) {
		writeErr(w, http.StatusForbidden, "this video does not have an authorized downloadable source")
		return
	}

	quality := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("quality")))
	if asDownload && quality != "" && quality != "original" {
		rendPath, rendErr := s.resolveOrBuildDownloadRendition(r.Context(), v, quality)
		if rendErr != nil {
			writeErr(w, http.StatusNotFound, rendErr.Error())
			return
		}
		if serveLocalMediaFile(w, r, rendPath, v.Title, "video/mp4", true) {
			return
		}
	}

	if v.SourceType == models.SourceOwn {
		if origPath, pErr := s.Streaming.ResolveOriginalFile(id); pErr == nil {
			ct := resolveMediaContentType(filepath.Ext(origPath), v.MimeType)
			if serveLocalMediaFile(w, r, origPath, v.Title, ct, asDownload) {
				return
			}
		}
		if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
			rangeHeader := r.Header.Get("Range")
			for _, ext := range []string{".mp4", ".webm", ".mov", ".mkv"} {
				resp, oErr := s.ObjStorage.OpenStream(r.Context(), "originals/"+id+ext, rangeHeader)
				if oErr != nil {
					continue
				}
				if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusPartialContent || resp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
					ct := resolveMediaContentType(ext, resp.Header.Get("Content-Type"))
					proxyStreamResponse(w, r, resp, ct, ext, v.Title, asDownload)
					resp.Body.Close()
					return
				}
				resp.Body.Close()
			}
		}
		writeErr(w, http.StatusNotFound, "media stream not found")
		return
	}

	if extURL := externalDownloadURL(v); extURL != "" && asDownload {
		req, reqErr := http.NewRequestWithContext(r.Context(), r.Method, extURL, nil)
		if reqErr == nil {
			if rng := r.Header.Get("Range"); rng != "" {
				req.Header.Set("Range", rng)
			}
			client := &http.Client{Transport: &http.Transport{ResponseHeaderTimeout: 30 * time.Second}}
			resp, respErr := client.Do(req)
			if respErr == nil {
				defer resp.Body.Close()
				if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusPartialContent {
					ext := extensionFromContentType(resp.Header.Get("Content-Type"))
					ct := resolveMediaContentType(ext, resp.Header.Get("Content-Type"))
					proxyStreamResponse(w, r, resp, ct, ext, v.Title, true)
					return
				}
			}
		}
	}

	writeErr(w, http.StatusNotFound, "media stream not found")
}

var downloadRemuxLocks sync.Map

func (s *Server) findOwnedOriginalInfo(ctx context.Context, v *models.Video) (int64, string, bool) {
	if origPath, pErr := s.Streaming.ResolveOriginalFile(v.ID); pErr == nil {
		if st, stErr := os.Stat(origPath); stErr == nil && st.Size() > 0 {
			return st.Size(), resolveMediaContentType(filepath.Ext(origPath), v.MimeType), true
		}
	}
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		for _, ext := range []string{".mp4", ".webm", ".mov", ".mkv"} {
			size, ct, exists, err := s.ObjStorage.Stat(ctx, "originals/"+v.ID+ext)
			if err == nil && exists && size > 0 {
				return size, resolveMediaContentType(ext, ct), true
			}
		}
	}
	return 0, "", false
}

func (s *Server) resolveOrBuildDownloadRendition(ctx context.Context, v *models.Video, quality string) (string, error) {
	qClean := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(quality)), "p")
	targetH, err := strconv.Atoi(qClean)
	if err != nil || targetH <= 0 {
		return "", fmt.Errorf("unsupported download quality %q", quality)
	}
	if v.MediaMetadata != nil && v.MediaMetadata.Height == targetH {
		if origPath, oErr := s.Streaming.ResolveOriginalFile(v.ID); oErr == nil && strings.EqualFold(filepath.Ext(origPath), ".mp4") {
			return origPath, nil
		}
	}
	cached := s.Streaming.CachedDownloadRenditionPath(v.ID, targetH)
	if st, stErr := os.Stat(cached); stErr == nil && st.Size() > 0 {
		return cached, nil
	}
	if _, ffErr := exec.LookPath(s.Cfg.FFmpegPath); ffErr != nil {
		return "", fmt.Errorf("requested quality %s requires local transcoder", quality)
	}
	var match *streaming.HLSRendition
	for _, rItem := range s.Streaming.ParseHLSRenditions(v.ID) {
		if rItem.Height == targetH {
			cp := rItem
			match = &cp
			break
		}
	}
	if match == nil {
		return "", fmt.Errorf("quality %s is not available for this video", quality)
	}
	playlistPath, pErr := s.Streaming.ResolveHLSFile(v.ID, match.PlaylistFile)
	if pErr != nil {
		return "", fmt.Errorf("quality playlist missing for %s", quality)
	}

	muVal, _ := downloadRemuxLocks.LoadOrStore(cached, &sync.Mutex{})
	mu := muVal.(*sync.Mutex)
	mu.Lock()
	defer mu.Unlock()
	if st, stErr := os.Stat(cached); stErr == nil && st.Size() > 0 {
		return cached, nil
	}
	_ = os.MkdirAll(filepath.Dir(cached), 0o755)
	tmp := cached + ".tmp." + uuid.NewString()[:8] + ".mp4"
	defer os.Remove(tmp)

	err = exec.CommandContext(ctx, s.Cfg.FFmpegPath, "-y", "-i", playlistPath, "-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart", tmp).Run()
	if err != nil {
		_ = os.Remove(tmp)
		err = exec.CommandContext(ctx, s.Cfg.FFmpegPath, "-y", "-i", playlistPath, "-c", "copy", "-movflags", "+faststart", tmp).Run()
	}
	if err != nil {
		return "", fmt.Errorf("failed preparing %s download", quality)
	}
	if err := os.Rename(tmp, cached); err != nil {
		return "", err
	}
	return cached, nil
}

func serveLocalMediaFile(w http.ResponseWriter, r *http.Request, filePath, title, contentType string, asDownload bool) bool {
	f, err := os.Open(filePath)
	if err != nil {
		return false
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || stat.Size() <= 0 {
		return false
	}
	ext := strings.ToLower(filepath.Ext(filePath))
	if ext == "" {
		ext = ".mp4"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", "private, max-age=300")
	if asDownload {
		w.Header().Set("Content-Disposition", buildContentDisposition(title, ext))
	}
	http.ServeContent(w, r, stat.Name(), stat.ModTime(), f)
	return true
}

func proxyStreamResponse(w http.ResponseWriter, r *http.Request, resp *http.Response, contentType, ext, title string, asDownload bool) {
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", "private, max-age=300")
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		w.Header().Set("Content-Length", cl)
	}
	if cr := resp.Header.Get("Content-Range"); cr != "" {
		w.Header().Set("Content-Range", cr)
	}
	if asDownload {
		w.Header().Set("Content-Disposition", buildContentDisposition(title, ext))
	}
	w.WriteHeader(resp.StatusCode)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, resp.Body)
	}
}

func formatOriginalQualityLabel(hVal int) (string, string) {
	switch {
	case hVal >= 2160:
		return "2160p", "2160p 4K (Original)"
	case hVal >= 1080:
		return "1080p", "1080p Full HD (Original)"
	case hVal >= 720:
		return "720p", "720p HD (Original)"
	case hVal >= 480:
		return "480p", "480p (Original)"
	case hVal > 0:
		return fmt.Sprintf("%dp", hVal), fmt.Sprintf("%dp (Original)", hVal)
	default:
		return "Original", "Original Quality"
	}
}

func formatRenditionLabel(h int) string {
	switch {
	case h >= 1080:
		return fmt.Sprintf("%dp Full HD", h)
	case h >= 720:
		return fmt.Sprintf("%dp HD", h)
	default:
		return fmt.Sprintf("%dp", h)
	}
}

func resolveMediaContentType(ext, fallback string) string {
	switch strings.ToLower(strings.TrimSpace(ext)) {
	case ".mp4":
		return "video/mp4"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".mkv":
		return "video/x-matroska"
	}
	if strings.HasPrefix(strings.ToLower(fallback), "video/") {
		return fallback
	}
	return "video/mp4"
}

func extensionFromContentType(ct string) string {
	low := strings.ToLower(strings.TrimSpace(ct))
	switch {
	case strings.Contains(low, "webm"):
		return ".webm"
	case strings.Contains(low, "quicktime"):
		return ".mov"
	case strings.Contains(low, "matroska"):
		return ".mkv"
	default:
		return ".mp4"
	}
}

func sanitizeDownloadBaseName(title string) string {
	var b strings.Builder
	lastSpace := false
	for _, r := range strings.TrimSpace(title) {
		switch {
		case unicode.IsControl(r), strings.ContainsRune(`<>:"/\|?*`, r):
			if !lastSpace && b.Len() > 0 {
				b.WriteByte(' ')
				lastSpace = true
			}
		case unicode.IsSpace(r):
			if !lastSpace && b.Len() > 0 {
				b.WriteByte(' ')
				lastSpace = true
			}
		default:
			b.WriteRune(r)
			lastSpace = false
		}
	}
	cleaned := strings.Trim(b.String(), " .-_")
	if cleaned == "" {
		return "tubeplus-video"
	}
	runes := []rune(cleaned)
	if len(runes) > 100 {
		cleaned = strings.Trim(string(runes[:100]), " .-_")
	}
	if cleaned == "" {
		return "tubeplus-video"
	}
	return cleaned
}

func buildContentDisposition(title, ext string) string {
	if ext == "" || !strings.HasPrefix(ext, ".") {
		ext = ".mp4"
	}
	full := sanitizeDownloadBaseName(title) + ext
	asciiName := strings.Map(func(r rune) rune {
		if r >= 0x20 && r <= 0x7e && r != '"' && r != '\\' {
			return r
		}
		return '_'
	}, full)
	if strings.Trim(asciiName, "_.") == "" {
		asciiName = "tubeplus-video" + ext
	}
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, asciiName, url.PathEscape(full))
}

func externalDownloadURL(v *models.Video) string {
	for _, candidate := range []string{v.MP4URL, v.StreamURL} {
		trimmed := strings.TrimSpace(candidate)
		if strings.HasPrefix(trimmed, "https://") || strings.HasPrefix(trimmed, "http://") {
			return trimmed
		}
	}
	return ""
}

func probeRemoteMedia(ctx context.Context, targetURL string) (int64, string, bool) {
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(c, http.MethodHead, targetURL, nil)
	if err != nil {
		return 0, "", false
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, "", false
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return 0, "", false
	}
	size := resp.ContentLength
	if size < 0 {
		size = 0
	}
	ct := resolveMediaContentType(extensionFromContentType(resp.Header.Get("Content-Type")), resp.Header.Get("Content-Type"))
	return size, ct, true
}

func (s *Server) StreamHLS(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	file := filepath.Base(chi.URLParam(r, "file"))
	if !s.Streaming.VerifyRequest(id, r) {
		writeErr(w, http.StatusForbidden, "expired or invalid signed HLS URL")
		return
	}
	if _, err := s.Store.GetVideo(r.Context(), id, currentUserID(r)); errors.Is(err, state.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this video is private")
		return
	}
	full, err := s.Streaming.ResolveHLSFile(id, file)
	if err == nil {
		if strings.HasSuffix(file, ".m3u8") {
			raw, readErr := os.ReadFile(full)
			if readErr != nil {
				writeErr(w, http.StatusInternalServerError, "failed reading HLS playlist")
				return
			}
			signed := s.Streaming.SignHLSPlaylist(id, raw, r.URL.Query().Get("exp"), r.URL.Query().Get("sig"))
			w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
			w.Header().Set("Cache-Control", "private, max-age=60")
			_, _ = w.Write(signed)
			return
		}
		if strings.HasSuffix(file, ".ts") {
			w.Header().Set("Content-Type", "video/mp2t")
			w.Header().Set("Cache-Control", "private, max-age=300")
		}
		http.ServeFile(w, r, full)
		return
	}
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		key := fmt.Sprintf("hls/%s/%s", id, file)
		if strings.HasSuffix(file, ".m3u8") {
			if raw, rErr := s.ObjStorage.GetBytes(r.Context(), key); rErr == nil {
				signed := s.Streaming.SignHLSPlaylist(id, raw, r.URL.Query().Get("exp"), r.URL.Query().Get("sig"))
				w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
				w.Header().Set("Cache-Control", "private, max-age=60")
				_, _ = w.Write(signed)
				return
			}
		} else if signedURL := s.ObjStorage.PresignedGetURL(key, s.Cfg.SignedURLTTL); signedURL != "" {
			http.Redirect(w, r, signedURL, http.StatusTemporaryRedirect)
			return
		}
	}
	writeErr(w, http.StatusNotFound, "HLS asset not found")
}

func (s *Server) ServeThumb(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	v, err := s.Store.GetVideo(r.Context(), id, currentUserID(r))
	if errors.Is(err, state.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this video is private")
		return
	}
	if path, err := s.Streaming.ResolveThumbnailFile(id); err == nil {
		if f, oErr := os.Open(path); oErr == nil {
			head := make([]byte, 512)
			n, _ := f.Read(head)
			_ = f.Close()
			if n > 0 {
				w.Header().Set("Content-Type", http.DetectContentType(head[:n]))
			}
		}
		w.Header().Set("Cache-Control", "public, max-age=3600")
		http.ServeFile(w, r, path)
		return
	}
	if s.ObjStorage != nil && s.ObjStorage.Mode() != "local" {
		if signedURL := s.ObjStorage.PresignedGetURL("thumbs/"+id+".jpg", s.Cfg.SignedURLTTL); signedURL != "" {
			http.Redirect(w, r, signedURL, http.StatusTemporaryRedirect)
			return
		}
	}
	title := "TubePlus Video"
	if v != nil {
		title = v.Title
	}
	w.Header().Set("Content-Type", "image/svg+xml")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write(streaming.DefaultPosterSVG(title))
}

func (s *Server) CreateWatchRoom(w http.ResponseWriter, r *http.Request) {
	claims, _ := middleware.ClaimsFromContext(r.Context())
	var req struct {
		VideoID    string            `json:"videoId"`
		SourceType models.SourceType `json:"sourceType"`
		SourceID   string            `json:"sourceId"`
		VideoTitle string            `json:"videoTitle"`
	}
	if err := decodeJSON(r, &req); err != nil || req.VideoID == "" {
		writeErr(w, http.StatusBadRequest, "videoId is required")
		return
	}
	if req.SourceType == "" {
		req.SourceType = models.SourceOwn
	}
	state := s.Hub.CreateRoom(r.Context(), claims.UserID, req.VideoID, req.SourceType, req.SourceID, req.VideoTitle)
	writeJSON(w, http.StatusCreated, map[string]string{"roomCode": state.RoomCode})
}

func currentUserID(r *http.Request) string {
	if c, ok := middleware.ClaimsFromContext(r.Context()); ok {
		return c.UserID
	}
	return ""
}

func decodeJSON(r *http.Request, target any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	return dec.Decode(target)
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
