package search

import (
	"context"
	"strings"

	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

// YouTubeSearchService orchestrates hybrid YouTube discovery across InnerTube (youtubei.js)
// and YouTube Data API v3, with caching, filter normalization, continuation pagination, and history.
type YouTubeSearchService struct {
	store state.Store
	yt    *youtube.Client
	it    *innertube.Client
	ai    *recommendations.Service
}

func NewYouTubeSearchService(store state.Store, yt *youtube.Client, ai *recommendations.Service) *YouTubeSearchService {
	return &YouTubeSearchService{
		store: store,
		yt:    yt,
		ai:    ai,
	}
}

func (s *YouTubeSearchService) SetInnerTube(it *innertube.Client) {
	s.it = it
}

func (s *YouTubeSearchService) Enabled() bool {
	return (s.yt != nil && s.yt.Enabled()) || (s.it != nil && s.it.Enabled())
}

type YouTubeQueryParams struct {
	Query      string
	Category   string
	Sort       string
	Duration   string
	UploadDate string
	Type       string
	PageToken  string
	Embeddable bool
	UseAI      bool
	MaxResults int
	UserID     string
}

// Search executes YouTube search using InnerTube continuations when enabled/appropriate,
// automatically falling back to official YouTube Data API v3 (and vice versa on quota cooldown).
func (s *YouTubeSearchService) Search(ctx context.Context, p YouTubeQueryParams) (*models.SearchResult, error) {
	ytEnabled := s.yt != nil && s.yt.Enabled()
	itEnabled := s.it != nil && s.it.Enabled()
	if !ytEnabled && !itEnabled {
		return nil, youtube.ErrNotConfigured
	}
	rawQuery := strings.TrimSpace(p.Query)
	if rawQuery == "" && !strings.HasPrefix(p.PageToken, "it:") {
		return nil, youtube.ErrInvalidRequest
	}
	if len(rawQuery) > 200 {
		return nil, youtube.ErrInvalidRequest
	}

	effectiveQuery := rawQuery
	var enhanced string
	aiUsed := false
	if p.UseAI && s.ai != nil {
		enhanced, aiUsed = s.ai.EnhanceSearchQuery(ctx, rawQuery)
		if enhanced != "" && p.PageToken == "" {
			effectiveQuery = enhanced
		}
	}

	maxRes := p.MaxResults
	if maxRes <= 0 || maxRes > 40 {
		maxRes = 20
	}

	preferInnerTube := itEnabled && (strings.HasPrefix(p.PageToken, "it:") || !ytEnabled)

	var ytRes *youtube.SearchResponse
	var err error

	if preferInnerTube {
		ytRes, err = s.searchViaInnerTube(ctx, effectiveQuery, p)
		if (err != nil || ytRes == nil || (len(ytRes.Videos) == 0 && len(ytRes.Channels) == 0 && len(ytRes.Playlists) == 0)) && ytEnabled && !strings.HasPrefix(p.PageToken, "it:") {
			ytRes, err = s.yt.SearchWithOptions(ctx, youtube.SearchOptions{
				Query:      effectiveQuery,
				Category:   p.Category,
				Order:      p.Sort,
				Duration:   p.Duration,
				UploadDate: p.UploadDate,
				SearchType: p.Type,
				PageToken:  p.PageToken,
				MaxResults: maxRes,
				Embeddable: p.Embeddable,
			})
		}
	} else if ytEnabled {
		ytRes, err = s.yt.SearchWithOptions(ctx, youtube.SearchOptions{
			Query:      effectiveQuery,
			Category:   p.Category,
			Order:      p.Sort,
			Duration:   p.Duration,
			UploadDate: p.UploadDate,
			SearchType: p.Type,
			PageToken:  p.PageToken,
			MaxResults: maxRes,
			Embeddable: p.Embeddable,
		})
		if err != nil && itEnabled {
			ytRes, err = s.searchViaInnerTube(ctx, effectiveQuery, p)
		}
	} else {
		ytRes, err = s.searchViaInnerTube(ctx, effectiveQuery, p)
	}

	if err != nil {
		return nil, err
	}

	wantsShorts := strings.EqualFold(strings.TrimSpace(p.Duration), "short") || strings.EqualFold(strings.TrimSpace(p.Type), "short")
	items := make([]models.Video, 0, len(ytRes.Videos))
	seen := make(map[string]bool, len(ytRes.Videos))
	for _, v := range ytRes.Videos {
		if seen[v.ID] || !models.IsValidPlayableVideo(v) {
			continue
		}
		isShort := models.IsShortVideo(v)
		if !wantsShorts && isShort {
			continue
		}
		if wantsShorts && !isShort {
			continue
		}
		seen[v.ID] = true
		items = append(items, v)
	}

	channels := ytRes.Channels
	if channels == nil {
		channels = []models.Channel{}
	}
	playlists := ytRes.Playlists
	if playlists == nil {
		playlists = []models.Playlist{}
	}

	if p.UserID != "" && p.PageToken == "" && rawQuery != "" {
		_ = s.store.RecordSearchQuery(ctx, p.UserID, rawQuery, "youtube")
	}

	total := int(ytRes.TotalResults)
	if total < len(items) {
		total = len(items)
	}

	return &models.SearchResult{
		PaginatedVideos: models.PaginatedVideos{
			Items:         items,
			Page:          1,
			Limit:         maxRes,
			Total:         total,
			HasMore:       ytRes.NextPageToken != "",
			NextPageToken: ytRes.NextPageToken,
			PrevPageToken: ytRes.PrevPageToken,
			SourcesActive: models.SourcesStatus{
				YouTube:   ytEnabled || itEnabled,
				Own:       true,
				Groq:      s.ai != nil && s.ai.Enabled(),
				InnerTube: itEnabled,
			},
		},
		Query:         rawQuery,
		EnhancedQuery: enhanced,
		AIUsed:        aiUsed,
		Channels:      channels,
		Playlists:     playlists,
	}, nil
}

func (s *YouTubeSearchService) searchViaInnerTube(ctx context.Context, effectiveQuery string, p YouTubeQueryParams) (*youtube.SearchResponse, error) {
	q := effectiveQuery
	if p.Category != "" && !strings.EqualFold(p.Category, "All") && !strings.HasPrefix(p.PageToken, "it:") {
		q = strings.TrimSpace(q + " " + p.Category)
	}
	res, err := s.it.Search(ctx, innertube.SearchRequest{
		Query:             q,
		Type:              p.Type,
		Sort:              p.Sort,
		Duration:          p.Duration,
		UploadDate:        p.UploadDate,
		ContinuationToken: p.PageToken,
	})
	if err != nil {
		return nil, err
	}
	return &youtube.SearchResponse{
		Videos:        res.Videos,
		Channels:      res.Channels,
		Playlists:     res.Playlists,
		NextPageToken: res.NextPageToken,
		TotalResults:  int64(len(res.Videos) + len(res.Channels) + len(res.Playlists)),
	}, nil
}
