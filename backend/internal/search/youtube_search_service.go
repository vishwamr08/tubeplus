package search

import (
	"context"
	"strings"
	"sync"

	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

// YouTubeSearchService orchestrates YouTube-only Data API v3 search, caching,
// filter normalization, metadata hydration, pagination, and search history.
type YouTubeSearchService struct {
	store database.Store
	yt    *youtube.Client
	ai    *recommendations.Service
}

func NewYouTubeSearchService(store database.Store, yt *youtube.Client, ai *recommendations.Service) *YouTubeSearchService {
	return &YouTubeSearchService{
		store: store,
		yt:    yt,
		ai:    ai,
	}
}

func (s *YouTubeSearchService) Enabled() bool {
	return s.yt != nil && s.yt.Enabled()
}

type YouTubeQueryParams struct {
	Query      string
	Category   string
	Sort       string
	Duration   string
	UploadDate string
	PageToken  string
	Embeddable bool
	UseAI      bool
	MaxResults int
	UserID     string
}

// Search executes a strict YouTube-only query via YouTube Data API v3.
func (s *YouTubeSearchService) Search(ctx context.Context, p YouTubeQueryParams) (*models.SearchResult, error) {
	if s.yt == nil || !s.yt.Enabled() {
		return nil, youtube.ErrNotConfigured
	}
	rawQuery := strings.TrimSpace(p.Query)
	if rawQuery == "" {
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
	if maxRes <= 0 || maxRes > 25 {
		maxRes = 12
	}

	ytRes, err := s.yt.SearchWithOptions(ctx, youtube.SearchOptions{
		Query:      effectiveQuery,
		Category:   p.Category,
		Order:      p.Sort,
		Duration:   p.Duration,
		UploadDate: p.UploadDate,
		PageToken:  p.PageToken,
		MaxResults: maxRes,
		Embeddable: p.Embeddable,
	})
	if err != nil {
		return nil, err
	}

	items := make([]models.Video, 0, len(ytRes.Videos))
	seen := make(map[string]bool, len(ytRes.Videos))
	for _, v := range ytRes.Videos {
		if seen[v.ID] {
			continue
		}
		seen[v.ID] = true
		items = append(items, v)
	}
	if len(items) > 0 {
		sem := make(chan struct{}, 5)
		var wg sync.WaitGroup
		for _, v := range items {
			wg.Add(1)
			go func(vid models.Video) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				_ = s.store.UpsertVideo(ctx, vid)
			}(v)
		}
		wg.Wait()
	}

	channels := ytRes.Channels
	if channels == nil {
		channels = []models.Channel{}
	}
	if len(channels) > 0 {
		sem := make(chan struct{}, 5)
		var wg sync.WaitGroup
		for _, ch := range channels {
			wg.Add(1)
			go func(c models.Channel) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				_ = s.store.UpsertChannel(ctx, c)
			}(ch)
		}
		wg.Wait()
	}

	if p.UserID != "" && p.PageToken == "" {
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
				YouTube: true,
				Own:     true,
				Groq:    s.ai != nil && s.ai.Enabled(),
			},
		},
		Query:         rawQuery,
		EnhancedQuery: enhanced,
		AIUsed:        aiUsed,
		Channels:      channels,
	}, nil
}
