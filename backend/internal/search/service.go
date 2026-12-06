package search

import (
	"context"
	"sort"
	"strings"
	"sync"

	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/peertube"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

type Service struct {
	store     database.Store
	yt        *youtube.Client
	pt        *peertube.Client
	ai        *recommendations.Service
	streaming *streaming.Service
}

func NewService(
	store database.Store,
	yt *youtube.Client,
	pt *peertube.Client,
	ai *recommendations.Service,
	stream *streaming.Service,
) *Service {
	return &Service{
		store:     store,
		yt:        yt,
		pt:        pt,
		ai:        ai,
		streaming: stream,
	}
}

type SearchParams struct {
	Query    string
	Source   string
	Sort     string
	Duration string
	UseAI    bool
	Page     int
	Limit    int
	UserID   string
}

func (s *Service) Search(ctx context.Context, p SearchParams) models.SearchResult {
	if p.Page < 1 {
		p.Page = 1
	}
	if p.Limit <= 0 || p.Limit > 40 {
		p.Limit = 15
	}

	effectiveQuery := strings.TrimSpace(p.Query)
	var enhanced string
	aiUsed := false
	if p.UseAI && effectiveQuery != "" {
		enhanced, aiUsed = s.ai.EnhanceSearchQuery(ctx, effectiveQuery)
		if enhanced != "" {
			effectiveQuery = enhanced
		}
	}

	var mu sync.Mutex
	var combined []models.Video
	seen := make(map[string]bool)
	addUnique := func(list []models.Video) {
		mu.Lock()
		defer mu.Unlock()
		for _, v := range list {
			if !seen[v.ID] {
				seen[v.ID] = true
				_ = s.store.UpsertVideo(ctx, v)
				s.streaming.SignVideoURLs(&v)
				combined = append(combined, v)
			}
		}
	}

	// Query local Own Library first
	if p.Source == "" || p.Source == "all" || p.Source == "own" {
		local, _ := s.store.ListVideos(ctx, "", "own", false, p.UserID)
		var matched []models.Video
		qLower := strings.ToLower(effectiveQuery)
		tokens := strings.Fields(qLower)
		for _, v := range local {
			haystack := strings.ToLower(v.Title + " " + v.Description + " " + v.ChannelName + " " + v.Category + " " + strings.Join(v.Tags, " "))
			if qLower == "" || matchesAllOrAny(haystack, tokens) {
				matched = append(matched, v)
			}
		}
		addUnique(matched)
	}

	var wg sync.WaitGroup
	if (p.Source == "" || p.Source == "all" || p.Source == "peertube") && s.pt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if vids, err := s.pt.SearchVideos(ctx, effectiveQuery, 12); err == nil {
				addUnique(vids)
			}
		}()
	}

	if (p.Source == "" || p.Source == "all" || p.Source == "youtube") && s.yt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if vids, err := s.yt.SearchVideos(ctx, effectiveQuery, 12); err == nil {
				addUnique(vids)
			}
		}()
	}
	wg.Wait()

	// Filter by duration bucket
	filtered := make([]models.Video, 0, len(combined))
	for _, v := range combined {
		switch p.Duration {
		case "short":
			if v.DurationSeconds > 240 {
				continue
			}
		case "medium":
			if v.DurationSeconds < 240 || v.DurationSeconds > 1200 {
				continue
			}
		case "long":
			if v.DurationSeconds <= 1200 {
				continue
			}
		}
		filtered = append(filtered, v)
	}

	// Sort results
	switch p.Sort {
	case "date":
		sort.SliceStable(filtered, func(i, j int) bool {
			return filtered[i].PublishedAt.After(filtered[j].PublishedAt)
		})
	case "views":
		sort.SliceStable(filtered, func(i, j int) bool {
			return filtered[i].ViewsCount > filtered[j].ViewsCount
		})
	default:
		// Relevance: prioritize title match, then views
		qLower := strings.ToLower(effectiveQuery)
		sort.SliceStable(filtered, func(i, j int) bool {
			ti := strings.Contains(strings.ToLower(filtered[i].Title), qLower)
			tj := strings.Contains(strings.ToLower(filtered[j].Title), qLower)
			if ti != tj {
				return ti
			}
			return filtered[i].ViewsCount > filtered[j].ViewsCount
		})
	}

	// Collect matching channels
	var channels []models.Channel
	seenCh := make(map[string]bool)
	for _, v := range filtered {
		if !seenCh[v.ChannelID] && v.ChannelID != "" {
			seenCh[v.ChannelID] = true
			if ch, err := s.store.GetChannel(ctx, v.ChannelID, p.UserID); err == nil {
				channels = append(channels, *ch)
			}
			if len(channels) >= 3 {
				break
			}
		}
	}

	total := len(filtered)
	start := (p.Page - 1) * p.Limit
	if start > total {
		start = total
	}
	end := start + p.Limit
	if end > total {
		end = total
	}

	return models.SearchResult{
		PaginatedVideos: models.PaginatedVideos{
			Items:   filtered[start:end],
			Page:    p.Page,
			Limit:   p.Limit,
			Total:   total,
			HasMore: end < total,
			SourcesActive: models.SourcesStatus{
				YouTube:  s.yt.Enabled(),
				PeerTube: s.pt.Enabled(),
				Own:      true,
				Groq:     s.ai.Enabled(),
			},
		},
		Query:         p.Query,
		EnhancedQuery: enhanced,
		AIUsed:        aiUsed,
		Channels:      channels,
	}
}

func matchesAllOrAny(haystack string, tokens []string) bool {
	if len(tokens) == 0 {
		return true
	}
	hits := 0
	for _, tok := range tokens {
		if len(tok) <= 2 {
			continue
		}
		if strings.Contains(haystack, tok) {
			hits++
		}
	}
	if hits > 0 {
		return true
	}
	return strings.Contains(haystack, strings.Join(tokens, " "))
}
