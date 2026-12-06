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
	"github.com/vishwamr08/tubeplus/backend/internal/sources"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

type Service struct {
	store     database.Store
	yt        *youtube.Client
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
	for _, s := range openSources {
		switch v := s.(type) {
		case *sources.ArchiveClient:
			arch = v
		case *sources.WikimediaClient:
			wiki = v
		}
	}
	return &Service{
		store:     store,
		yt:        yt,
		pt:        pt,
		archive:   arch,
		wikimedia: wiki,
		ai:        ai,
		streaming: stream,
	}
}

type SearchParams struct {
	Query     string
	Source    string
	Category  string
	Sort      string
	Duration  string
	PageToken string
	UseAI     bool
	Page      int
	Limit     int
	UserID    string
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
	var extraChannels []models.Channel
	seen := make(map[string]bool)
	seenSourceKey := make(map[string]bool)
	var nextYTPageToken string

	addUnique := func(list []models.Video) {
		mu.Lock()
		defer mu.Unlock()
		for _, v := range list {
			srcKey := string(v.SourceType) + ":" + v.SourceID
			if !seen[v.ID] && !seenSourceKey[srcKey] {
				seen[v.ID] = true
				seenSourceKey[srcKey] = true
				_ = s.store.UpsertVideo(ctx, v)
				s.streaming.SignVideoURLs(&v)
				combined = append(combined, v)
			}
		}
	}

	// Query local Own Library & cached records
	if p.Source == "" || p.Source == "all" || p.Source == "own" {
		local, _ := s.store.ListVideos(ctx, p.Category, "own", false, p.UserID)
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
	if (p.Source == "" || p.Source == "all" || p.Source == "peertube") && s.pt != nil && s.pt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if vids, err := s.pt.SearchVideos(ctx, effectiveQuery, 10); err == nil {
				addUnique(vids)
			}
		}()
	}

	if (p.Source == "" || p.Source == "all" || p.Source == "archive") && s.archive != nil && s.archive.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if vids, err := s.archive.SearchVideos(ctx, effectiveQuery, 6); err == nil {
				addUnique(vids)
			}
		}()
	}

	if (p.Source == "" || p.Source == "all" || p.Source == "wikimedia") && s.wikimedia != nil && s.wikimedia.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if vids, err := s.wikimedia.SearchVideos(ctx, effectiveQuery, 6); err == nil {
				addUnique(vids)
			}
		}()
	}

	if (p.Source == "" || p.Source == "all" || p.Source == "youtube") && s.yt != nil && s.yt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if ytRes, err := s.yt.Search(ctx, effectiveQuery, "", p.PageToken, 12); err == nil && ytRes != nil {
				addUnique(ytRes.Videos)
				mu.Lock()
				extraChannels = append(extraChannels, ytRes.Channels...)
				nextYTPageToken = ytRes.NextPageToken
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	filtered := make([]models.Video, 0, len(combined))
	for _, v := range combined {
		if p.Category != "" && !strings.EqualFold(p.Category, "All") && !strings.EqualFold(v.Category, p.Category) {
			continue
		}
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

	var channels []models.Channel
	seenCh := make(map[string]bool)
	for _, ch := range extraChannels {
		if !seenCh[ch.ID] {
			seenCh[ch.ID] = true
			channels = append(channels, ch)
		}
	}
	for _, v := range filtered {
		if !seenCh[v.ChannelID] && v.ChannelID != "" {
			seenCh[v.ChannelID] = true
			if ch, err := s.store.GetChannel(ctx, v.ChannelID, p.UserID); err == nil {
				channels = append(channels, *ch)
			}
			if len(channels) >= 4 {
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
			Items:         filtered[start:end],
			Page:          p.Page,
			Limit:         p.Limit,
			Total:         total,
			HasMore:       end < total || nextYTPageToken != "",
			NextPageToken: nextYTPageToken,
			SourcesActive: models.SourcesStatus{
				YouTube:   s.yt != nil && s.yt.Enabled(),
				PeerTube:  s.pt != nil && s.pt.Enabled(),
				Archive:   s.archive != nil && s.archive.Enabled(),
				Wikimedia: s.wikimedia != nil && s.wikimedia.Enabled(),
				Own:       true,
				Groq:      s.ai != nil && s.ai.Enabled(),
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
