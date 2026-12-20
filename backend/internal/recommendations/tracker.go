package recommendations

import (
	"sync"
	"time"
)

const (
	defaultMaxShownPerUser = 400
	defaultShownTTL        = 24 * time.Hour
)

type shownEntry struct {
	videoID string
	shownAt time.Time
}

type userShownBucket struct {
	order []shownEntry
	index map[string]struct{}
}

// ShownTracker keeps per-user, per-pipeline (normal vs shorts) sets of recently displayed
// video IDs so refreshes fetch fresh recommendations instead of repeating or reshuffling the same batch.
// Accounts are strictly isolated by userID.
type ShownTracker struct {
	mu          sync.RWMutex
	maxPerUser  int
	ttl         time.Duration
	buckets     map[string]*userShownBucket
}

func NewShownTracker(maxPerUser int, ttl time.Duration) *ShownTracker {
	if maxPerUser <= 0 {
		maxPerUser = defaultMaxShownPerUser
	}
	if ttl <= 0 {
		ttl = defaultShownTTL
	}
	return &ShownTracker{
		maxPerUser: maxPerUser,
		ttl:        ttl,
		buckets:    make(map[string]*userShownBucket),
	}
}

func trackerKey(userID, pipeline string) string {
	if userID == "" {
		userID = "anon"
	}
	if pipeline == "" {
		pipeline = "normal"
	}
	return pipeline + "::" + userID
}

// Record marks videoIDs as shown for a specific user & pipeline.
func (t *ShownTracker) Record(userID, pipeline string, videoIDs []string) {
	if t == nil || len(videoIDs) == 0 {
		return
	}
	key := trackerKey(userID, pipeline)
	now := time.Now().UTC()

	t.mu.Lock()
	defer t.mu.Unlock()

	b, ok := t.buckets[key]
	if !ok {
		b = &userShownBucket{
			order: make([]shownEntry, 0, len(videoIDs)),
			index: make(map[string]struct{}, len(videoIDs)),
		}
		t.buckets[key] = b
	}

	// Prune expired
	cutoff := now.Add(-t.ttl)
	firstValid := 0
	for firstValid < len(b.order) && b.order[firstValid].shownAt.Before(cutoff) {
		delete(b.index, b.order[firstValid].videoID)
		firstValid++
	}
	if firstValid > 0 {
		b.order = append([]shownEntry(nil), b.order[firstValid:]...)
	}

	for _, id := range videoIDs {
		if id == "" {
			continue
		}
		if _, exists := b.index[id]; exists {
			continue
		}
		b.index[id] = struct{}{}
		b.order = append(b.order, shownEntry{videoID: id, shownAt: now})
	}

	if len(b.order) > t.maxPerUser {
		overflow := len(b.order) - t.maxPerUser
		for i := 0; i < overflow; i++ {
			delete(b.index, b.order[i].videoID)
		}
		b.order = append([]shownEntry(nil), b.order[overflow:]...)
	}
}

// Get returns a copy of currently active shown video IDs for a user & pipeline.
func (t *ShownTracker) Get(userID, pipeline string) map[string]bool {
	out := make(map[string]bool)
	if t == nil {
		return out
	}
	key := trackerKey(userID, pipeline)
	cutoff := time.Now().UTC().Add(-t.ttl)

	t.mu.RLock()
	defer t.mu.RUnlock()

	b, ok := t.buckets[key]
	if !ok {
		return out
	}
	for _, e := range b.order {
		if !e.shownAt.Before(cutoff) {
			out[e.videoID] = true
		}
	}
	return out
}

// Clear removes tracked shown history for a user (does NOT reset personalization profile).
func (t *ShownTracker) Clear(userID, pipeline string) {
	if t == nil {
		return
	}
	key := trackerKey(userID, pipeline)
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.buckets, key)
}
