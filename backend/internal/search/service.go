package search

import (
	"context"
	"sort"
	"strings"

	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/peertube"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/sources"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

type Service struct {
	store     database.Store
	yt        *youtube.Client
	it        *innertube.Client
	pt        *peertube.Client
	archive   *sources.ArchiveClient
	wikimedia *sources.WikimediaClient
	ai        *recommendations.Service
	streaming *streaming.Service
}

func NewService(
	store database.Store,
	yt *youtube.Client,
	pt *peertube.Client,
	ai *recommendations.Service,
	stream *streaming.Service,
	openSources ...any,
) *Service {
	var arch *sources.ArchiveClient
	var wiki *sources.WikimediaClient
	var it *innertube.Client
	for _, s := range openSources {
		switch v := s.(type) {
		case *sources.ArchiveClient:
			arch = v
		case *sources.WikimediaClient:
			wiki = v
		case *innertube.Client:
			it = v
		}
	}
	return &Service{
		store:     store,
		yt:        yt,
		it:        it,
		pt:        pt,
		archive:   arch,
		wikimedia: wiki,
		ai:        ai,
		streaming: stream,
	}
}

type SearchParams struct {
	Query      string
	Source     string
	Category   string
	Sort       string
	Duration   string
	UploadDate string
	Type       string
	PageToken  string
	Embeddable bool
	UseAI      bool
	Page       int
	Limit      int
	UserID     string
}

// Search enforces YouTube-only external discovery and keeps TubePlus uploads separate.
func (s *Service) Search(ctx context.Context, p SearchParams) models.SearchResult {
	if p.Page < 1 {
		p.Page = 1
	}
	if p.Limit <= 0 || p.Limit > 40 {
		p.Limit = 20
	}

	effectiveQuery := strings.TrimSpace(p.Query)
	var enhanced string
	aiUsed := false
	if p.UseAI && effectiveQuery != "" && s.ai != nil {
		enhanced, aiUsed = s.ai.EnhanceSearchQuery(ctx, effectiveQuery)
		if enhanced != "" && p.PageToken == "" {
			effectiveQuery = enhanced
		}
	}

	ytSvc := NewYouTubeSearchService(s.store, s.yt, s.ai)
	ytSvc.SetInnerTube(s.it)
	if ytSvc.Enabled() {
		res, err := ytSvc.Search(ctx, YouTubeQueryParams{
			Query:      effectiveQuery,
			Category:   p.Category,
			Sort:       p.Sort,
			Duration:   p.Duration,
			UploadDate: p.UploadDate,
			Type:       p.Type,
			PageToken:  p.PageToken,
			Embeddable: p.Embeddable,
			UseAI:      false,
			MaxResults: p.Limit,
			UserID:     p.UserID,
		})
		if err == nil && res != nil {
			res.Query = p.Query
			res.EnhancedQuery = enhanced
			res.AIUsed = aiUsed
			return *res
		}
	}

	// Fallback when YouTube API key is unconfigured (tests / offline): search ONLY cached YouTube items
	allYT, _ := s.store.ListVideos(ctx, "", string(models.SourceYouTube), false, p.UserID)
	qLower := strings.ToLower(effectiveQuery)
	tokens := strings.Fields(qLower)

	type scoredVid struct {
		v     models.Video
		score int
	}
	var matched []scoredVid
	for _, v := range allYT {
		if p.Category != "" && !strings.EqualFold(p.Category, "All") && !strings.EqualFold(v.Category, p.Category) {
			continue
		}
		haystack := strings.ToLower(v.Title + " " + v.Description + " " + v.ChannelName + " " + v.Category + " " + strings.Join(v.Tags, " "))
		titleLower := strings.ToLower(v.Title)
		sc := scoreTokens(haystack, titleLower, tokens)
		if qLower == "" || sc > 0 {
			matched = append(matched, scoredVid{v: v, score: sc})
		}
	}

	switch strings.ToLower(p.Sort) {
	case "date":
		sort.SliceStable(matched, func(i, j int) bool {
			return matched[i].v.PublishedAt.After(matched[j].v.PublishedAt)
		})
	case "views", "viewcount":
		sort.SliceStable(matched, func(i, j int) bool {
			return matched[i].v.ViewsCount > matched[j].v.ViewsCount
		})
	default:
		sort.SliceStable(matched, func(i, j int) bool {
			if matched[i].score != matched[j].score {
				return matched[i].score > matched[j].score
			}
			return matched[i].v.ViewsCount > matched[j].v.ViewsCount
		})
	}

	filtered := make([]models.Video, 0, len(matched))
	for _, it := range matched {
		filtered = append(filtered, it.v)
	}
	if filtered == nil {
		filtered = []models.Video{}
	}

	return models.SearchResult{
		PaginatedVideos: models.PaginatedVideos{
			Items:   filtered,
			Page:    p.Page,
			Limit:   p.Limit,
			Total:   len(filtered),
			HasMore: false,
			SourcesActive: models.SourcesStatus{
				YouTube: s.yt != nil && s.yt.Enabled(),
				Own:     true,
				Groq:    s.ai != nil && s.ai.Enabled(),
			},
		},
		Query:         p.Query,
		EnhancedQuery: enhanced,
		AIUsed:        aiUsed,
		Channels:      []models.Channel{},
	}
}

func scoreTokens(haystack, title string, tokens []string) int {
	if len(tokens) == 0 {
		return 1
	}
	score := 0
	for _, tok := range tokens {
		if tok == "" {
			continue
		}
		if strings.Contains(title, tok) {
			score += 3
		} else if strings.Contains(haystack, tok) {
			score += 1
		}
	}
	return score
}
