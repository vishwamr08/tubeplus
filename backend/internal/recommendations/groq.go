package recommendations

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const groqEndpoint = "https://api.groq.com/openai/v1/chat/completions"

type Service struct {
	apiKey  string
	model   string
	http    *http.Client
	cache   *cache.Cache
	weights Weights
	tracker *ShownTracker
}

func NewService(apiKey, model string, c *cache.Cache) *Service {
	if model == "" {
		model = "llama-3.3-70b-versatile"
	}
	return &Service{
		apiKey:  strings.TrimSpace(apiKey),
		model:   model,
		http:    &http.Client{Timeout: 12 * time.Second},
		cache:   c,
		weights: DefaultWeights(),
		tracker: NewShownTracker(defaultMaxShownPerUser, defaultShownTTL),
	}
}

func (s *Service) Weights() Weights {
	if s == nil {
		return DefaultWeights()
	}
	return s.weights
}

func (s *Service) SetWeights(w Weights) {
	if s == nil {
		return
	}
	s.weights = w
}

func (s *Service) ShownTracker() *ShownTracker {
	if s == nil {
		return nil
	}
	if s.tracker == nil {
		s.tracker = NewShownTracker(defaultMaxShownPerUser, defaultShownTTL)
	}
	return s.tracker
}

func (s *Service) Enabled() bool {
	return s.apiKey != ""
}

// EnhanceSearchQuery transforms natural-language prompts into concise search keywords.
func (s *Service) EnhanceSearchQuery(ctx context.Context, userQuery string) (string, bool) {
	q := strings.TrimSpace(userQuery)
	if q == "" {
		return "", false
	}
	if !s.Enabled() {
		return cleanFallbackQuery(q), false
	}
	cacheKey := "groq:enhance:" + strings.ToLower(q)
	if cached, ok := s.cache.Get(cacheKey); ok {
		return cached.(string), true
	}

	sys := "Convert the user's natural language video request into 2 to 6 concise video search keywords. Output ONLY the search keywords with no quotes or punctuation."
	out, err := s.chat(ctx, sys, q, 60)
	if err != nil || strings.TrimSpace(out) == "" {
		return cleanFallbackQuery(q), false
	}
	enhanced := strings.Trim(strings.TrimSpace(out), `"'`)
	s.cache.Set(cacheKey, enhanced, 30*time.Minute)
	return enhanced, true
}

// RankPersonalized ranks ONLY real retrieved candidates using watch history and liked videos.
func (s *Service) RankPersonalized(
	ctx context.Context,
	history []models.Video,
	liked []models.Video,
	candidates []models.Video,
) models.RecommendationsResult {
	if len(candidates) == 0 {
		return models.RecommendationsResult{Items: []models.Video{}, Reason: "No videos available yet"}
	}

	// Build strict allowlist of real valid non-Short IDs so AI can never invent videos or leak Shorts
	cleanCandidates := make([]models.Video, 0, len(candidates))
	byID := make(map[string]models.Video, len(candidates))
	for _, v := range candidates {
		if !models.IsValidPlayableVideo(v) || models.IsShortVideo(v) {
			continue
		}
		if _, exists := byID[v.ID]; exists {
			continue
		}
		byID[v.ID] = v
		cleanCandidates = append(cleanCandidates, v)
	}
	if len(cleanCandidates) == 0 {
		return models.RecommendationsResult{Items: []models.Video{}, Reason: "No matching playable videos available yet"}
	}

	if s.Enabled() && (len(history) > 0 || len(liked) > 0) {
		var histTitles, likeTitles, candLines []string
		for i, v := range history {
			if i >= 6 {
				break
			}
			histTitles = append(histTitles, fmt.Sprintf("- %s (%s)", v.Title, v.Category))
		}
		for i, v := range liked {
			if i >= 6 {
				break
			}
			likeTitles = append(likeTitles, fmt.Sprintf("- %s (%s)", v.Title, v.Category))
		}
		for i, v := range cleanCandidates {
			if i >= 20 {
				break
			}
			candLines = append(candLines, fmt.Sprintf("%s | %s | %s", v.ID, v.Title, v.Category))
		}

		sys := `You are a video recommendation ranker. Given user history, liked videos, and candidate records (format: ID | Title | Category), return a JSON object: {"ids":["id1","id2",...],"reason":"short explanation"}. ONLY use IDs from the provided candidate list. Never invent IDs.`
		userPrompt := fmt.Sprintf("Recent Watch History:\n%s\n\nLiked Videos:\n%s\n\nCandidates:\n%s",
			strings.Join(histTitles, "\n"), strings.Join(likeTitles, "\n"), strings.Join(candLines, "\n"))

		if raw, err := s.chat(ctx, sys, userPrompt, 300); err == nil {
			var parsed struct {
				IDs    []string `json:"ids"`
				Reason string   `json:"reason"`
			}
			if extractJSON(raw, &parsed) == nil && len(parsed.IDs) > 0 {
				seen := make(map[string]bool)
				var ordered []models.Video
				for _, id := range parsed.IDs {
					if v, ok := byID[id]; ok && !seen[id] {
						ordered = append(ordered, v)
						seen[id] = true
					}
				}
				for _, v := range cleanCandidates {
					if !seen[v.ID] {
						ordered = append(ordered, v)
					}
				}
				reason := parsed.Reason
				if reason == "" {
					reason = "Personalized by TubePlus Groq AI"
				}
				return models.RecommendationsResult{
					Items:     ordered,
					Reason:    reason,
					AIPowered: true,
				}
			}
		}
	}

	// Deterministic weighted scoring engine (liked 30%, history 25%, channels 15%, topics 15%, recent 10%, freshness 5%)
	sig := Signals{
		History: history,
		Liked:   liked,
	}
	ranked := RankNormalVideos(cleanCandidates, sig, s.Weights(), false)
	scored := make([]models.Video, len(ranked))
	for i := range ranked {
		scored[i] = ranked[i].Video
	}

	reason := "Watch or like a few videos to get personalized recommendations"
	if len(history) > 0 || len(liked) > 0 {
		reason = "Based on your watch history, liked videos, and interests"
	}
	return models.RecommendationsResult{
		Items:     scored,
		Reason:    reason,
		AIPowered: false,
	}
}

// DiscoveryAssistant interprets user intent and answers strictly grounded in real retrieved videos.
func (s *Service) DiscoveryAssistant(ctx context.Context, userMsg string, retrieved []models.Video, enhancedQuery string) models.AIAssistantReply {
	if len(retrieved) == 0 {
		return models.AIAssistantReply{
			Reply:          fmt.Sprintf("I searched for %q across configured authorized sources, but no matching videos were found. Try another topic or upload a video to your library.", enhancedQuery),
			SuggestedQuery: enhancedQuery,
			Videos:         []models.Video{},
			AIPowered:      s.Enabled(),
		}
	}

	if len(retrieved) > 6 {
		retrieved = retrieved[:6]
	}

	if s.Enabled() {
		var lines []string
		for _, v := range retrieved {
			lines = append(lines, fmt.Sprintf("- [%s] %q by %s (%s)", v.ID, v.Title, v.ChannelName, v.SourceType))
		}
		sys := "You are the TubePlus AI Discovery Assistant. Summarize the best matching videos for the user in 2-3 helpful sentences. ONLY refer to the exact videos listed below. Never invent any video IDs, titles, channels, or URLs."
		prompt := fmt.Sprintf("User request: %s\n\nRetrieved videos:\n%s", userMsg, strings.Join(lines, "\n"))
		if reply, err := s.chat(ctx, sys, prompt, 240); err == nil && strings.TrimSpace(reply) != "" {
			return models.AIAssistantReply{
				Reply:          strings.TrimSpace(reply),
				SuggestedQuery: enhancedQuery,
				Videos:         retrieved,
				AIPowered:      true,
			}
		}
	}

	return models.AIAssistantReply{
		Reply:          fmt.Sprintf("Here are %d verified videos matching %q across our authorized sources:", len(retrieved), enhancedQuery),
		SuggestedQuery: enhancedQuery,
		Videos:         retrieved,
		AIPowered:      false,
	}
}

// SummarizeAuthorized summarizes ONLY owned or authorized transcripts/descriptions (never YouTube scraping).
func (s *Service) SummarizeAuthorized(ctx context.Context, video models.Video) models.VideoSummaryResult {
	if video.SourceType == models.SourceYouTube {
		return models.VideoSummaryResult{
			VideoID:    video.ID,
			Summary:    "Summaries are restricted to owned library or authorized transcript content.",
			Authorized: false,
		}
	}

	sourceText := strings.TrimSpace(video.Transcript)
	if sourceText == "" {
		sourceText = strings.TrimSpace(video.Description)
	}
	if sourceText == "" {
		return models.VideoSummaryResult{
			VideoID:    video.ID,
			Summary:    "No authorized transcript or description is available for this video yet.",
			Authorized: true,
		}
	}

	if s.Enabled() {
		sys := `Summarize the supplied authorized video transcript/description into JSON: {"summary":"concise paragraph","keyPoints":["point 1","point 2","point 3"]}. Do not invent facts outside the text.`
		if raw, err := s.chat(ctx, sys, fmt.Sprintf("Title: %s\n\nText:\n%s", video.Title, sourceText), 350); err == nil {
			var parsed struct {
				Summary   string   `json:"summary"`
				KeyPoints []string `json:"keyPoints"`
			}
			if extractJSON(raw, &parsed) == nil && parsed.Summary != "" {
				return models.VideoSummaryResult{
					VideoID:    video.ID,
					Summary:    parsed.Summary,
					KeyPoints:  parsed.KeyPoints,
					Authorized: true,
					AIPowered:  true,
				}
			}
		}
	}

	// Extractive fallback when GROQ_API_KEY is not configured
	sentences := strings.Split(sourceText, ".")
	var points []string
	for _, st := range sentences {
		st = strings.TrimSpace(st)
		if len(st) > 15 {
			points = append(points, st+".")
		}
		if len(points) >= 3 {
			break
		}
	}
	return models.VideoSummaryResult{
		VideoID:    video.ID,
		Summary:    sourceText,
		KeyPoints:  points,
		Authorized: true,
		AIPowered:  false,
	}
}

func (s *Service) chat(ctx context.Context, systemPrompt, userPrompt string, maxTokens int) (string, error) {
	body := map[string]any{
		"model":       s.model,
		"temperature": 0.2,
		"max_tokens":  maxTokens,
		"messages": []map[string]string{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": userPrompt},
		},
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, groqEndpoint, bytes.NewReader(b))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := s.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("groq api status: %d", resp.StatusCode)
	}
	var payload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return "", err
	}
	if len(payload.Choices) == 0 {
		return "", fmt.Errorf("empty groq choices")
	}
	return payload.Choices[0].Message.Content, nil
}

func cleanFallbackQuery(q string) string {
	lower := strings.ToLower(q)
	prefixes := []string{"find me ", "find ", "show me ", "search for ", "looking for ", "i want to watch ", "recommend "}
	for _, p := range prefixes {
		lower = strings.TrimPrefix(lower, p)
	}
	return strings.TrimSpace(lower)
}

func extractJSON(raw string, target any) error {
	start := strings.IndexByte(raw, '{')
	end := strings.LastIndexByte(raw, '}')
	if start >= 0 && end > start {
		raw = raw[start : end+1]
	}
	return json.Unmarshal([]byte(raw), target)
}
