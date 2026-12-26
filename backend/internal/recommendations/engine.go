package recommendations

import (
	"math"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

// Weights configures relative contributions of each recommendation signal.
// Values are automatically normalized across whichever signals are available for a user.
type Weights struct {
	LikedSimilarity   float64 `json:"likedSimilarity"`   // default 0.30
	HistorySimilarity float64 `json:"historySimilarity"` // default 0.25
	PreferredChannels float64 `json:"preferredChannels"` // default 0.15
	TopicCategory     float64 `json:"topicCategory"`     // default 0.15
	RecentBehavior    float64 `json:"recentBehavior"`    // default 0.10
	Freshness         float64 `json:"freshness"`         // default 0.05
}

func DefaultWeights() Weights {
	return Weights{
		HistorySimilarity: 0.30,
		PreferredChannels: 0.25,
		LikedSimilarity:   0.20,
		RecentBehavior:    0.15,
		TopicCategory:     0.10,
		Freshness:         0.00,
	}
}

// Signals aggregates all user-specific personalization inputs from existing TubePlus sources.
type Signals struct {
	UserID               string
	History              []models.Video
	ImportedHistory      *models.ImportedWatchHistorySummary
	Liked                []models.Video
	WatchLater           []models.Video
	Playlists            []models.Playlist
	SubscribedChannelIDs map[string]bool
	PreferredCategories  []string
	SearchHistory        []models.SearchHistoryItem
	BlockedVideoIDs      map[string]bool
	BlockedChannelIDs    map[string]bool
	ExcludedVideoIDs     map[string]bool // Previously shown IDs across refreshes/pagination
	TopicHints           []string        // Client-provided topic hints (e.g. from local IndexedDB)
	SkippedTopics        map[string]int  // Topics the user repeatedly skipped
	Now                  time.Time
}

// HasPersonalizationData returns true when there is at least one positive interest signal.
func (s Signals) HasPersonalizationData() bool {
	if len(s.History) > 0 || len(s.Liked) > 0 || len(s.WatchLater) > 0 || len(s.Playlists) > 0 {
		return true
	}
	if s.ImportedHistory != nil && (s.ImportedHistory.Count > 0 || len(s.ImportedHistory.Items) > 0) {
		return true
	}
	if len(s.SubscribedChannelIDs) > 0 || len(s.PreferredCategories) > 0 || len(s.SearchHistory) > 0 || len(s.TopicHints) > 0 {
		return true
	}
	return false
}

// ScoreBreakdown records the normalized per-signal contribution for debugging and UI explainability.
type ScoreBreakdown struct {
	LikedSimilarity   float64 `json:"likedSimilarity"`
	HistorySimilarity float64 `json:"historySimilarity"`
	PreferredChannels float64 `json:"preferredChannels"`
	TopicCategory     float64 `json:"topicCategory"`
	RecentBehavior    float64 `json:"recentBehavior"`
	Freshness         float64 `json:"freshness"`
	Total             float64 `json:"total"`
}

// RankedItem wraps a candidate video with its computed score and breakdown.
type RankedItem struct {
	Video     models.Video
	Score     float64
	Breakdown ScoreBreakdown
	Relevant  bool
}

// Profile is the derived, reusable per-user interest vector built from Signals.
type Profile struct {
	LikedTokens      map[string]float64
	LikedCategories  map[string]float64
	LikedChannels    map[string]float64
	LikedChanNames   map[string]float64
	HistoryTokens    map[string]float64
	HistoryCat       map[string]float64
	HistoryChannels  map[string]float64
	HistoryChanNames map[string]float64
	RecentTokens     map[string]float64
	RecentChannels   map[string]float64
	RecentCat        map[string]float64
	RecentTitles     []string
	RecentTopVideo   *models.Video
	ChannelFreq      map[string]int
	ChannelNameFreq  map[string]int
	ChannelScores    map[string]float64
	ChannelNameScore map[string]float64
	TopicWeights     map[string]float64
	CategoryWeights  map[string]float64
	SearchTerms      []string
	SkippedTopicPen  map[string]float64
	WatchedByID      map[string]models.Video
	ImportedWatchIDs map[string]bool
	SubscribedIDs    map[string]bool
	HasLiked         bool
	HasHistory       bool
	HasChannels      bool
	HasTopics        bool
	HasRecent        bool
	Normalized       Weights
}

var stopWords = map[string]bool{
	"the": true, "and": true, "for": true, "with": true, "that": true, "this": true,
	"from": true, "your": true, "about": true, "into": true, "have": true, "what": true,
	"when": true, "where": true, "how": true, "why": true, "best": true, "new": true,
	"video": true, "videos": true, "official": true, "full": true, "part": true,
	"episode": true, "live": true, "shorts": true, "short": true, "youtube": true,
	"watch": true, "watched": true, "tutorial": false, "course": false,
	"2023": true, "2024": true, "2025": true, "2026": true,
}

// topicClusters maps concepts to closely related terms so watching one topic boosts related videos.
var topicClusters = map[string][]string{
	"programming": {"coding", "software", "developer", "engineering", "algorithm", "backend", "frontend", "golang", "python", "javascript", "typescript", "react", "rust", "java", "cpp", "api", "database", "docker", "kubernetes", "git", "linux", "systems"},
	"coding":      {"programming", "software", "developer", "code", "algorithm", "python", "javascript", "typescript", "golang", "rust"},
	"golang":      {"programming", "backend", "concurrency", "microservices", "systems", "api", "software", "docker", "kubernetes"},
	"python":      {"programming", "coding", "django", "flask", "fastapi", "machine", "learning", "data", "science", "automation"},
	"javascript":  {"typescript", "react", "nodejs", "frontend", "webdev", "programming", "coding", "css", "html"},
	"typescript":  {"javascript", "react", "nodejs", "frontend", "webdev", "programming", "coding"},
	"react":       {"javascript", "typescript", "frontend", "nextjs", "webdev", "hooks", "programming"},
	"kubernetes":  {"docker", "devops", "cloud", "microservices", "linux", "programming", "systems"},
	"docker":      {"kubernetes", "devops", "containers", "cloud", "linux", "backend"},
	"education":   {"tutorial", "course", "lecture", "explained", "learning", "science", "physics", "math", "mathematics", "history", "biology", "chemistry", "documentary", "university", "academy", "guide", "lesson"},
	"tutorial":    {"guide", "course", "education", "learn", "learning", "walkthrough", "lesson", "explained"},
	"science":     {"physics", "space", "astronomy", "biology", "chemistry", "math", "education", "documentary", "quantum", "research", "explained"},
	"physics":     {"science", "quantum", "space", "astronomy", "math", "education", "explained"},
	"technology":  {"tech", "software", "hardware", "ai", "programming", "computer", "engineering", "gadgets", "linux"},
	"gaming":      {"gameplay", "esports", "walkthrough", "review", "minecraft", "speedrun", "gamer"},
	"music":       {"song", "album", "concert", "guitar", "piano", "audio", "mix", "acoustic", "beats"},
	"finance":     {"investing", "stocks", "economics", "market", "money", "business", "crypto"},
	"fitness":     {"workout", "training", "health", "exercise", "gym", "running", "nutrition"},
	"cooking":     {"recipe", "food", "kitchen", "baking", "chef", "meal"},
}

func extractVideoText(v models.Video) string {
	desc := strings.TrimSpace(v.Description)
	if len(desc) > 240 {
		desc = desc[:240]
	}
	parts := v.Title
	if desc != "" && !strings.EqualFold(desc, strings.TrimSpace(v.Title)) {
		parts += " " + desc
	}
	if len(v.Tags) > 0 {
		parts += " " + strings.Join(v.Tags, " ")
	}
	return parts
}

// ExtractTopicTokens extracts meaningful lowercase tokens (length >= 2 for tech tokens like "go"/"ai"/"c").
func ExtractTopicTokens(text string) []string {
	if text == "" {
		return nil
	}
	seen := make(map[string]bool)
	var out []string
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			tok := cur.String()
			cur.Reset()
			keep := len(tok) >= 3 || tok == "go" || tok == "ai" || tok == "ml" || tok == "js" || tok == "ts" || tok == "db" || tok == "os" || tok == "ui" || tok == "ux"
			if keep && !stopWords[tok] && !seen[tok] {
				seen[tok] = true
				out = append(out, tok)
			}
		}
	}
	for _, r := range strings.ToLower(text) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			cur.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	return out
}

func addWeightedTokenWithExpansion(m map[string]float64, tok string, w float64) {
	if tok == "" || w <= 0 {
		return
	}
	m[tok] += w
	if related, ok := topicClusters[tok]; ok {
		relW := w * 0.35
		for _, r := range related {
			m[r] += relW
		}
	}
}

func normKey(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

func normChanID(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

func normChanName(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}

// normalizeWeights rescales weights over available signal dimensions so they sum to 1.0.
func normalizeWeights(base Weights, hasLiked, hasHistory, hasChannels, hasTopics, hasRecent bool) Weights {
	out := Weights{}
	total := 0.0
	if hasLiked {
		total += base.LikedSimilarity
	}
	if hasHistory {
		total += base.HistorySimilarity
	}
	if hasChannels {
		total += base.PreferredChannels
	}
	if hasTopics {
		total += base.TopicCategory
	}
	if hasRecent {
		total += base.RecentBehavior
	}
	total += base.Freshness
	if total <= 0 {
		return base
	}
	if hasLiked {
		out.LikedSimilarity = base.LikedSimilarity / total
	}
	if hasHistory {
		out.HistorySimilarity = base.HistorySimilarity / total
	}
	if hasChannels {
		out.PreferredChannels = base.PreferredChannels / total
	}
	if hasTopics {
		out.TopicCategory = base.TopicCategory / total
	}
	if hasRecent {
		out.RecentBehavior = base.RecentBehavior / total
	}
	out.Freshness = base.Freshness / total
	return out
}

// BuildProfile computes the normalized interest profile from user Signals.
func BuildProfile(sig Signals, base Weights) Profile {
	now := sig.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}

	p := Profile{
		LikedTokens:      make(map[string]float64),
		LikedCategories:  make(map[string]float64),
		LikedChannels:    make(map[string]float64),
		LikedChanNames:   make(map[string]float64),
		HistoryTokens:    make(map[string]float64),
		HistoryCat:       make(map[string]float64),
		HistoryChannels:  make(map[string]float64),
		HistoryChanNames: make(map[string]float64),
		RecentTokens:     make(map[string]float64),
		RecentChannels:   make(map[string]float64),
		RecentCat:        make(map[string]float64),
		ChannelFreq:      make(map[string]int),
		ChannelNameFreq:  make(map[string]int),
		ChannelScores:    make(map[string]float64),
		ChannelNameScore: make(map[string]float64),
		TopicWeights:     make(map[string]float64),
		CategoryWeights:  make(map[string]float64),
		SkippedTopicPen:  make(map[string]float64),
		WatchedByID:      make(map[string]models.Video, len(sig.History)),
		ImportedWatchIDs: make(map[string]bool),
		SubscribedIDs:    make(map[string]bool, len(sig.SubscribedChannelIDs)),
	}

	for chID, sub := range sig.SubscribedChannelIDs {
		if sub && chID != "" {
			k := normChanID(chID)
			p.SubscribedIDs[k] = true
			p.ChannelScores[k] += 5.0
		}
	}

	// Explicit skipped topic counters (gradual penalty)
	for topic, count := range sig.SkippedTopics {
		if count > 0 {
			p.SkippedTopicPen[normKey(topic)] += float64(count) * 0.18
		}
	}

	// 1. Liked videos (TubePlus + YouTube liked videos)
	for idx, lv := range sig.Liked {
		recency := math.Max(0.45, 1.0-float64(idx)*0.015)
		w := 1.4 * recency
		if cat := normKey(lv.Category); cat != "" && cat != "trending" {
			p.LikedCategories[cat] += w
			p.CategoryWeights[cat] += w * 1.4
		}
		if cid := normChanID(lv.ChannelID); cid != "" {
			p.LikedChannels[cid] += w
			p.ChannelScores[cid] += w * 2.2
			p.ChannelFreq[cid]++
		}
		if cname := normChanName(lv.ChannelName); cname != "" {
			p.LikedChanNames[cname] += w
			p.ChannelNameScore[cname] += w * 1.8
			p.ChannelNameFreq[cname]++
		}
		for _, tok := range ExtractTopicTokens(extractVideoText(lv)) {
			addWeightedTokenWithExpansion(p.LikedTokens, tok, w)
			addWeightedTokenWithExpansion(p.TopicWeights, tok, w*1.2)
		}
	}

	// 2. Local watch history (with completion & skip detection)
	for idx, hv := range sig.History {
		p.WatchedByID[hv.ID] = hv
		completion := hv.CompletionPercent
		if hv.Completed && completion < 90 {
			completion = 100
		}
		// Compute engagement multiplier: full watch = strong positive, skip (<10% on >=60s) = negative penalty
		engMult := 1.0
		isSkipped := false
		if hv.Completed || completion >= 80 || hv.WatchDurationSeconds >= 180 {
			engMult = 1.8
		} else if completion >= 35 {
			engMult = 1.25
		} else if completion > 0 && completion < 10 && hv.DurationSeconds >= 60 {
			engMult = 0.0
			isSkipped = true
		}

		// Recency decay based on watchedAt timestamp when available
		recency := math.Max(0.35, 1.0-float64(idx)*0.025)
		if hv.WatchedAt != nil && !hv.WatchedAt.IsZero() {
			ageDays := math.Max(0, now.Sub(*hv.WatchedAt).Hours()/24.0)
			recency = math.Max(0.25, math.Exp(-ageDays/14.0))
		}

		if isSkipped || hv.DislikedByMe {
			pen := 0.22
			catPen := 0.12
			if hv.DislikedByMe {
				pen = 0.35
				catPen = 0.20
			}
			for _, tok := range ExtractTopicTokens(extractVideoText(hv)) {
				p.SkippedTopicPen[tok] += pen
			}
			if cat := normKey(hv.Category); cat != "" {
				p.SkippedTopicPen[cat] += catPen
			}
			continue
		}

		// Boost repeated viewing patterns modestly without runaway dominance
		w := engMult * recency
		if cid := normChanID(hv.ChannelID); cid != "" && p.ChannelFreq[cid] >= 1 {
			w *= math.Min(1.6, 1.0+0.12*float64(p.ChannelFreq[cid]))
		}
		if cat := normKey(hv.Category); cat != "" && cat != "trending" {
			p.HistoryCat[cat] += w
			p.CategoryWeights[cat] += w * 1.1
		}
		if cid := normChanID(hv.ChannelID); cid != "" {
			p.HistoryChannels[cid] += w
			p.ChannelScores[cid] += w * 1.8
			p.ChannelFreq[cid]++
		}
		if cname := normChanName(hv.ChannelName); cname != "" {
			p.HistoryChanNames[cname] += w
			p.ChannelNameScore[cname] += w * 1.4
			p.ChannelNameFreq[cname]++
		}
		for _, tok := range ExtractTopicTokens(extractVideoText(hv)) {
			addWeightedTokenWithExpansion(p.HistoryTokens, tok, w)
			addWeightedTokenWithExpansion(p.TopicWeights, tok, w*0.95)
		}

		// Recent viewing behaviour window (most recent 10 engaged watches)
		if idx < 10 && engMult >= 1.0 {
			if p.RecentTopVideo == nil && strings.TrimSpace(hv.Title) != "" {
				hvCopy := hv
				p.RecentTopVideo = &hvCopy
			}
			if strings.TrimSpace(hv.Title) != "" {
				p.RecentTitles = append(p.RecentTitles, hv.Title)
			}
			rw := math.Max(0.4, 1.3-float64(idx)*0.1) * engMult
			if cat := normKey(hv.Category); cat != "" && cat != "trending" {
				p.RecentCat[cat] += rw
			}
			if cid := normChanID(hv.ChannelID); cid != "" {
				p.RecentChannels[cid] += rw
			}
			for _, tok := range ExtractTopicTokens(extractVideoText(hv)) {
				addWeightedTokenWithExpansion(p.RecentTokens, tok, rw)
			}
		}
	}

	// 3. Imported YouTube Watch History (Takeout / Extension sync)
	if sig.ImportedHistory != nil {
		for idx, ih := range sig.ImportedHistory.Items {
			if ih.VideoID != "" {
				p.ImportedWatchIDs[ih.VideoID] = true
			}
			recency := math.Max(0.2, 1.0-float64(idx)*0.006)
			if !ih.WatchedAt.IsZero() && ih.WatchedAt.Year() >= 2005 {
				ageDays := math.Max(0, now.Sub(ih.WatchedAt).Hours()/24.0)
				recency = math.Max(0.2, math.Exp(-ageDays/30.0))
			}
			w := 0.9 * recency
			if cid := normChanID(ih.ChannelID); cid != "" {
				p.HistoryChannels[cid] += w
				p.ChannelScores[cid] += w * 1.3
				p.ChannelFreq[cid]++
			}
			if cname := normChanName(ih.ChannelName); cname != "" {
				p.HistoryChanNames[cname] += w
				p.ChannelNameScore[cname] += w * 1.15
				p.ChannelNameFreq[cname]++
			}
			for _, tok := range ExtractTopicTokens(ih.Title) {
				addWeightedTokenWithExpansion(p.HistoryTokens, tok, w*0.85)
				addWeightedTokenWithExpansion(p.TopicWeights, tok, w*0.7)
			}
			if idx < 8 {
				rw := math.Max(0.3, 0.9-float64(idx)*0.08)
				for _, tok := range ExtractTopicTokens(ih.Title) {
					addWeightedTokenWithExpansion(p.RecentTokens, tok, rw*0.7)
				}
				if p.RecentTopVideo == nil && strings.TrimSpace(ih.Title) != "" {
					p.RecentTopVideo = &models.Video{
						ID:          ih.VideoID,
						Title:       ih.Title,
						ChannelID:   ih.ChannelID,
						ChannelName: ih.ChannelName,
					}
				}
			}
		}
	}

	// 4. Explicit preferred categories, playlists, watch later, searches, and topic hints
	for _, cat := range sig.PreferredCategories {
		if k := normKey(cat); k != "" && k != "all" {
			p.CategoryWeights[k] += 2.5
			addWeightedTokenWithExpansion(p.TopicWeights, k, 1.5)
		}
	}
	for _, hint := range sig.TopicHints {
		for _, tok := range ExtractTopicTokens(hint) {
			addWeightedTokenWithExpansion(p.TopicWeights, tok, 1.4)
			p.CategoryWeights[tok] += 1.0
		}
	}
	for _, wl := range sig.WatchLater {
		if cat := normKey(wl.Category); cat != "" && cat != "trending" {
			p.CategoryWeights[cat] += 0.9
		}
		if cid := normChanID(wl.ChannelID); cid != "" {
			p.ChannelScores[cid] += 1.1
		}
		for _, tok := range ExtractTopicTokens(wl.Title) {
			addWeightedTokenWithExpansion(p.TopicWeights, tok, 0.7)
		}
	}
	for _, pl := range sig.Playlists {
		for _, tok := range ExtractTopicTokens(pl.Title + " " + pl.Description) {
			addWeightedTokenWithExpansion(p.TopicWeights, tok, 0.8)
		}
		for _, item := range pl.Items {
			if cid := normChanID(item.ChannelID); cid != "" {
				p.ChannelScores[cid] += 0.9
			}
			if cat := normKey(item.Category); cat != "" && cat != "trending" {
				p.CategoryWeights[cat] += 0.8
			}
		}
	}
	for idx, sh := range sig.SearchHistory {
		sw := math.Max(0.4, 1.5-float64(idx)*0.12)
		for _, tok := range ExtractTopicTokens(sh.Query) {
			p.SearchTerms = append(p.SearchTerms, tok)
			addWeightedTokenWithExpansion(p.TopicWeights, tok, sw*1.2)
			addWeightedTokenWithExpansion(p.RecentTokens, tok, sw*0.9)
		}
	}

	p.HasLiked = len(p.LikedTokens) > 0 || len(p.LikedCategories) > 0 || len(p.LikedChannels) > 0 || len(p.LikedChanNames) > 0
	p.HasHistory = len(p.HistoryTokens) > 0 || len(p.HistoryCat) > 0 || len(p.HistoryChannels) > 0 || len(p.HistoryChanNames) > 0
	p.HasChannels = len(p.ChannelScores) > 0 || len(p.ChannelNameScore) > 0 || len(p.SubscribedIDs) > 0
	p.HasTopics = len(p.TopicWeights) > 0 || len(p.CategoryWeights) > 0
	p.HasRecent = len(p.RecentTokens) > 0 || len(p.RecentChannels) > 0 || len(p.RecentCat) > 0
	p.Normalized = normalizeWeights(base, p.HasLiked, p.HasHistory, p.HasChannels, p.HasTopics, p.HasRecent)
	return p
}

// TopSeedQueries builds prioritized, diverse search queries derived strictly from the user's interests
// so refresh rotation fetches genuinely new relevant videos rather than unrelated trending items.
func TopSeedQueries(p Profile, maxQueries int) []string {
	if maxQueries <= 0 {
		maxQueries = 4
	}
	type weightedTerm struct {
		term   string
		weight float64
	}
	var candidates []weightedTerm
	seen := make(map[string]bool)
	add := func(term string, w float64) {
		clean := strings.TrimSpace(term)
		if clean == "" || len(clean) < 2 {
			return
		}
		k := strings.ToLower(clean)
		if seen[k] || stopWords[k] {
			return
		}
		seen[k] = true
		candidates = append(candidates, weightedTerm{term: clean, weight: w})
	}

	// Channels from likes and history
	for cname, w := range p.ChannelNameScore {
		if len(cname) >= 3 && cname != "youtube" && cname != "youtube creator" && cname != "tubeplus" {
			add(cname, w*1.15)
		}
	}
	// Core liked & history tokens (excluding skipped)
	for tok, w := range p.LikedTokens {
		if p.SkippedTopicPen[tok] >= 0.45 {
			continue
		}
		add(tok, w*1.3)
	}
	for tok, w := range p.TopicWeights {
		if p.SkippedTopicPen[tok] >= 0.45 {
			continue
		}
		add(tok, w)
	}
	for cat, w := range p.CategoryWeights {
		if cat == "trending" || cat == "all" || cat == "shorts" || p.SkippedTopicPen[cat] >= 0.45 {
			continue
		}
		add(cat, w*1.2)
	}

	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].weight > candidates[j].weight
	})

	out := make([]string, 0, maxQueries)
	for _, c := range candidates {
		out = append(out, c.term)
		if len(out) >= maxQueries {
			break
		}
	}
	return out
}

func tokenOverlapScore(tokens []string, weights map[string]float64) float64 {
	if len(tokens) == 0 || len(weights) == 0 {
		return 0
	}
	sum := 0.0
	for _, tok := range tokens {
		if w, ok := weights[tok]; ok {
			sum += w
		}
	}
	if sum <= 0 {
		return 0
	}
	// Soft saturation into [0, 1]
	return math.Min(1.0, sum/(sum+2.8))
}

func freshnessScore(publishedAt time.Time, now time.Time) float64 {
	if publishedAt.IsZero() || publishedAt.Year() < 2005 {
		return 0.15
	}
	ageHours := math.Max(0, now.Sub(publishedAt).Hours())
	return math.Exp(-ageHours / (24.0 * 14.0))
}

// ScoreVideo computes a normalized [0..100] weighted relevance score and breakdown for a single candidate.
func ScoreVideo(v models.Video, p Profile, now time.Time) (float64, ScoreBreakdown, bool) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	toks := ExtractTopicTokens(extractVideoText(v))
	cat := normKey(v.Category)
	cid := normChanID(v.ChannelID)
	cname := normChanName(v.ChannelName)

	// 1. Liked videos similarity (0..1)
	likedTok := tokenOverlapScore(toks, p.LikedTokens)
	likedCat := 0.0
	if cat != "" && cat != "trending" && p.LikedCategories[cat] > 0 {
		likedCat = math.Min(1.0, p.LikedCategories[cat]/(p.LikedCategories[cat]+1.5))
	}
	likedCh := 0.0
	if cid != "" && p.LikedChannels[cid] > 0 {
		likedCh = math.Min(1.0, p.LikedChannels[cid]/(p.LikedChannels[cid]+1.0))
	} else if cname != "" && p.LikedChanNames[cname] > 0 {
		likedCh = math.Min(1.0, p.LikedChanNames[cname]/(p.LikedChanNames[cname]+1.0))
	}
	likedSim := math.Min(1.0, likedTok*0.50+likedCat*0.25+likedCh*0.40)

	// 2. Watch history similarity (0..1)
	histTok := tokenOverlapScore(toks, p.HistoryTokens)
	histCat := 0.0
	if cat != "" && cat != "trending" && p.HistoryCat[cat] > 0 {
		histCat = math.Min(1.0, p.HistoryCat[cat]/(p.HistoryCat[cat]+1.8))
	}
	histCh := 0.0
	if cid != "" && p.HistoryChannels[cid] > 0 {
		histCh = math.Min(1.0, p.HistoryChannels[cid]/(p.HistoryChannels[cid]+1.2))
	} else if cname != "" && p.HistoryChanNames[cname] > 0 {
		histCh = math.Min(1.0, p.HistoryChanNames[cname]/(p.HistoryChanNames[cname]+1.4))
	}
	histSim := math.Min(1.0, histTok*0.50+histCat*0.25+histCh*0.35)

	// 3. Preferred channels (0..1)
	chanScore := 0.0
	if cid != "" && p.SubscribedIDs[cid] {
		chanScore += 0.65
	}
	if cid != "" && p.ChannelScores[cid] > 0 {
		chanScore += math.Min(0.55, p.ChannelScores[cid]/(p.ChannelScores[cid]+2.5)*0.55)
	} else if cname != "" && p.ChannelNameScore[cname] > 0 {
		chanScore += math.Min(0.45, p.ChannelNameScore[cname]/(p.ChannelNameScore[cname]+2.5)*0.45)
	}
	if freq := p.ChannelFreq[cid]; freq > 1 {
		chanScore += math.Min(0.2, float64(freq)*0.04)
	} else if freq := p.ChannelNameFreq[cname]; freq > 1 {
		chanScore += math.Min(0.15, float64(freq)*0.03)
	}
	chanScore = math.Min(1.0, chanScore)

	// 4. Topic / category preferences (0..1)
	topicSim := tokenOverlapScore(toks, p.TopicWeights)
	catSim := 0.0
	if cat != "" && cat != "trending" && p.CategoryWeights[cat] > 0 {
		catSim = math.Min(1.0, p.CategoryWeights[cat]/(p.CategoryWeights[cat]+2.0))
	}
	searchBoost := 0.0
	if len(p.SearchTerms) > 0 {
		hay := strings.ToLower(v.Title + " " + v.ChannelName + " " + v.Category + " " + strings.Join(v.Tags, " "))
		for _, term := range p.SearchTerms {
			if strings.Contains(hay, term) {
				searchBoost = 0.35
				break
			}
		}
	}
	topicCat := math.Min(1.0, topicSim*0.55+catSim*0.35+searchBoost)

	// 5. Recent viewing behaviour (0..1)
	recentTok := tokenOverlapScore(toks, p.RecentTokens)
	recentCh := 0.0
	if cid != "" && p.RecentChannels[cid] > 0 {
		recentCh = math.Min(1.0, p.RecentChannels[cid]/(p.RecentChannels[cid]+1.5))
	}
	recentCat := 0.0
	if cat != "" && cat != "trending" && p.RecentCat[cat] > 0 {
		recentCat = math.Min(1.0, p.RecentCat[cat]/(p.RecentCat[cat]+1.5))
	}
	recentBeh := math.Min(1.0, recentTok*0.55+recentCh*0.30+recentCat*0.25)

	// 6. Freshness (0..1): applied via configurable weight or gentle boost for new relevant uploads
	fresh := freshnessScore(v.PublishedAt, now)

	w := p.Normalized
	bd := ScoreBreakdown{
		LikedSimilarity:   likedSim * w.LikedSimilarity * 100.0,
		HistorySimilarity: histSim * w.HistorySimilarity * 100.0,
		PreferredChannels: chanScore * w.PreferredChannels * 100.0,
		TopicCategory:     topicCat * w.TopicCategory * 100.0,
		RecentBehavior:    recentBeh * w.RecentBehavior * 100.0,
		Freshness:         fresh * w.Freshness * 100.0,
	}
	total := bd.LikedSimilarity + bd.HistorySimilarity + bd.PreferredChannels + bd.TopicCategory + bd.RecentBehavior + bd.Freshness
	// Give new uploads from matching interests/subscriptions an appropriate priority boost even when Freshness weight is 0.
	if w.Freshness == 0 && (likedSim > 0.05 || histSim > 0.05 || chanScore > 0.05 || topicCat > 0.05 || recentBeh > 0.05) {
		freshBoost := fresh * 6.0
		bd.Freshness = freshBoost
		total += freshBoost
	}

	// Gradually penalize repeatedly skipped topics
	skipPen := 0.0
	for _, tok := range toks {
		if pen, ok := p.SkippedTopicPen[tok]; ok {
			skipPen += pen
		}
	}
	if cat != "" {
		if pen, ok := p.SkippedTopicPen[cat]; ok {
			skipPen += pen
		}
	}
	if skipPen > 0 {
		total *= math.Max(0.25, 1.0-math.Min(0.75, skipPen))
	}

	// Small quality tiebreaker only (never overrides relevance)
	if v.ViewsCount > 0 && (likedSim > 0 || histSim > 0 || chanScore > 0 || topicCat > 0) {
		total += math.Min(2.5, math.Log10(float64(v.ViewsCount)+1)*0.32)
		if v.LikesCount > 0 {
			ratio := float64(v.LikesCount) / float64(v.ViewsCount)
			if ratio > 0.03 {
				total += math.Min(1.5, ratio*20.0)
			}
		}
	}

	// Penalize already watched videos unless unfinished (Continue watching)
	if hw, ok := p.WatchedByID[v.ID]; ok {
		if hw.Completed || hw.CompletionPercent >= 85 {
			total -= 55.0
		} else if hw.CompletionPercent >= 5 && hw.CompletionPercent < 85 {
			// Unfinished video remains eligible for Continue watching
			total -= 4.0
		} else {
			total -= 28.0
		}
	} else if p.ImportedWatchIDs[v.ID] {
		total -= 35.0
	}

	if v.DislikedByMe {
		total -= 120.0
	}

	bd.Total = total
	relevant := likedSim > 0.05 || histSim > 0.05 || chanScore > 0.05 || topicCat > 0.05 || recentBeh > 0.05
	return total, bd, relevant
}

func buildReason(v models.Video, p Profile, bd ScoreBreakdown) string {
	if hw, ok := p.WatchedByID[v.ID]; ok && !hw.Completed && hw.CompletionPercent >= 5 && hw.CompletionPercent < 85 {
		return "Continue watching"
	}
	if p.SubscribedIDs[normChanID(v.ChannelID)] || v.SubscribedToChannel {
		if v.ChannelName != "" {
			return "From your subscription: " + v.ChannelName
		}
		return "From your subscriptions"
	}
	if v.PersonalizedReason != "" && v.PersonalizedReason != "Popular right now" {
		return v.PersonalizedReason
	}
	maxVal := bd.LikedSimilarity
	reason := "Based on your liked videos"
	if bd.HistorySimilarity > maxVal {
		maxVal = bd.HistorySimilarity
		if p.RecentTopVideo != nil && strings.TrimSpace(p.RecentTopVideo.Title) != "" {
			title := p.RecentTopVideo.Title
			if len(title) > 42 {
				title = title[:42] + "…"
			}
			reason = "Because you watched " + title
		} else {
			reason = "Based on your watch history"
		}
	}
	if bd.PreferredChannels > maxVal {
		maxVal = bd.PreferredChannels
		reason = "From channels you watch"
	}
	if bd.TopicCategory > maxVal {
		maxVal = bd.TopicCategory
		if v.Category != "" && !strings.EqualFold(v.Category, "Trending") {
			reason = "Matches your interest: " + v.Category
		} else {
			reason = "Matches your interests"
		}
	}
	if bd.RecentBehavior > maxVal {
		maxVal = bd.RecentBehavior
		if len(p.SearchTerms) > 0 {
			reason = "Related to your recent searches"
		} else {
			reason = "Similar to videos you watched"
		}
	}
	if maxVal <= 0.1 {
		return ""
	}
	return reason
}

// RankNormalVideos ranks strictly non-Short, valid, playable videos using the weighted engine.
// When strictRelevance is true, candidates with zero relevance to user interests are excluded.
func RankNormalVideos(candidates []models.Video, sig Signals, weights Weights, strictRelevance bool) []RankedItem {
	return rankPipeline(candidates, sig, weights, false, strictRelevance)
}

// RankShorts ranks strictly Shorts videos using independent Shorts history/liked signals.
func RankShorts(candidates []models.Video, sig Signals, weights Weights) []RankedItem {
	shortsSig := sig
	shortsSig.History = models.FilterShortsOnly(sig.History)
	shortsSig.Liked = models.FilterShortsOnly(sig.Liked)
	shortsSig.WatchLater = models.FilterShortsOnly(sig.WatchLater)
	return rankPipeline(candidates, shortsSig, weights, true, false)
}

func rankPipeline(candidates []models.Video, sig Signals, weights Weights, shortsOnly, strictRelevance bool) []RankedItem {
	if len(candidates) == 0 {
		return []RankedItem{}
	}
	now := sig.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}
	profile := BuildProfile(sig, weights)
	hasSignals := sig.HasPersonalizationData()

	seenID := make(map[string]bool, len(candidates))
	ranked := make([]RankedItem, 0, len(candidates))
	for _, v := range candidates {
		if !models.IsValidPlayableVideo(v) || seenID[v.ID] || v.DislikedByMe {
			continue
		}
		isShort := models.IsShortVideo(v)
		if shortsOnly && !isShort {
			continue
		}
		if !shortsOnly && isShort {
			continue
		}
		if sig.BlockedVideoIDs != nil && sig.BlockedVideoIDs[v.ID] {
			continue
		}
		if sig.BlockedChannelIDs != nil && v.ChannelID != "" && sig.BlockedChannelIDs[v.ChannelID] {
			continue
		}
		if sig.ExcludedVideoIDs != nil && sig.ExcludedVideoIDs[v.ID] {
			continue
		}
		if shortsOnly {
			v.IsShort = true
		}

		score, bd, relevant := ScoreVideo(v, profile, now)
		if strictRelevance && hasSignals && !relevant {
			continue
		}
		if hasSignals && v.PersonalizedReason == "" {
			v.PersonalizedReason = buildReason(v, profile, bd)
		} else if hasSignals && v.PersonalizedReason == "Popular right now" && relevant {
			v.PersonalizedReason = buildReason(v, profile, bd)
		}
		seenID[v.ID] = true
		ranked = append(ranked, RankedItem{
			Video:     v,
			Score:     score,
			Breakdown: bd,
			Relevant:  relevant,
		})
	}

	sort.SliceStable(ranked, func(i, j int) bool {
		return ranked[i].Score > ranked[j].Score
	})
	return ranked
}
