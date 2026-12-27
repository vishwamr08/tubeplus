package state

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

var (
	ErrNotFound  = errors.New("not found")
	ErrConflict  = errors.New("already exists")
	ErrForbidden = errors.New("forbidden")
	ErrDeleted   = errors.New("account deleted")
)

type EphemeralStore struct {
	mu              sync.RWMutex
	users           map[string]models.UserProfile
	usersByEmail    map[string]string
	usersBySub      map[string]string
	userPrefs       map[string]models.UserPreferences
	ytConnections   map[string]models.YouTubeConnection
	dpConnections   map[string]models.DataPortabilityConnection
	sourceHealth    map[models.SourceType]models.SourceHealth
	categories      []models.Category
	channels        map[string]models.Channel
	videos          map[string]models.Video
	comments        map[string][]models.Comment
	history         map[string]map[string]models.WatchHistoryEntry
	watchLater      map[string]map[string]time.Time
	likes           map[string]map[string]time.Time
	subscriptions   map[string]map[string]time.Time
	playlists       map[string]models.Playlist
	playlistItems   map[string][]string
	watchSessions   map[string]models.WatchSyncState
	dislikes        map[string]map[string]time.Time
	commentLikes    map[string]map[string]time.Time
	notifications   map[string][]models.Notification
	searchHistory   map[string][]models.SearchHistoryItem
	passwordResets  map[string]passwordResetEntry
	deletedUsers    map[string]bool
	feedbacks       []models.FeedbackItem
	downloads       map[string]map[string]models.DownloadRecord
	recFeedback     map[string][]models.RecommendationFeedback
	importedHistory map[string]models.ImportedWatchHistoryRecord
	importedKeys    map[string]map[string]struct{}
	importedStats   map[string]importedHistoryCachedStats
	recoveryReports map[string]models.HistoryRecoveryReport
	takeoutStatuses map[string]models.TakeoutImportStatusRecord
	takeoutJobs     map[string]models.TakeoutImportJob
	metadataCache   map[string]models.TakeoutMetadataCacheEntry
	snapshotPath    string
	snapSeq         uint64
	lastSavedSeq    uint64
	stopSnapshot    chan struct{}
	triggerSnapCh   chan struct{}
	snapWriteMu     sync.Mutex
	lastSnapHash    [32]byte
	hasSnapHash     bool
	saveRemoteFn    func(string) error
}

type importedHistoryCachedStats struct {
	uniqueVideos     int
	unavailableCount int
	deletedCount     int
	privateCount     int
	missingTimeCount int
	earliest         *time.Time
	latest           *time.Time
	topChannels      []string
	entryCount       int
}

type passwordResetEntry struct {
	UserID    string
	ExpiresAt int64
}

func NewEphemeralStore() *EphemeralStore {
	s := &EphemeralStore{
		users:           make(map[string]models.UserProfile),
		usersByEmail:    make(map[string]string),
		usersBySub:      make(map[string]string),
		userPrefs:       make(map[string]models.UserPreferences),
		ytConnections:   make(map[string]models.YouTubeConnection),
		dpConnections:   make(map[string]models.DataPortabilityConnection),
		sourceHealth:    make(map[models.SourceType]models.SourceHealth),
		channels:        make(map[string]models.Channel),
		videos:          make(map[string]models.Video),
		comments:        make(map[string][]models.Comment),
		history:         make(map[string]map[string]models.WatchHistoryEntry),
		watchLater:      make(map[string]map[string]time.Time),
		likes:           make(map[string]map[string]time.Time),
		subscriptions:   make(map[string]map[string]time.Time),
		playlists:       make(map[string]models.Playlist),
		playlistItems:   make(map[string][]string),
		watchSessions:   make(map[string]models.WatchSyncState),
		dislikes:        make(map[string]map[string]time.Time),
		commentLikes:    make(map[string]map[string]time.Time),
		notifications:   make(map[string][]models.Notification),
		searchHistory:   make(map[string][]models.SearchHistoryItem),
		passwordResets:  make(map[string]passwordResetEntry),
		deletedUsers:    make(map[string]bool),
		downloads:       make(map[string]map[string]models.DownloadRecord),
		recFeedback:     make(map[string][]models.RecommendationFeedback),
		importedHistory: make(map[string]models.ImportedWatchHistoryRecord),
		importedKeys:    make(map[string]map[string]struct{}),
		importedStats:   make(map[string]importedHistoryCachedStats),
		takeoutStatuses: make(map[string]models.TakeoutImportStatusRecord),
		takeoutJobs:     make(map[string]models.TakeoutImportJob),
		metadataCache:   make(map[string]models.TakeoutMetadataCacheEntry),
		triggerSnapCh:   make(chan struct{}, 1),
	}
	s.seed()
	return s
}

func (s *EphemeralStore) seed() {
	s.categories = []models.Category{
		{ID: "cat-music", Name: "Music", Slug: "music"},
		{ID: "cat-gaming", Name: "Gaming", Slug: "gaming"},
		{ID: "cat-news", Name: "News", Slug: "news"},
		{ID: "cat-sports", Name: "Sports", Slug: "sports"},
		{ID: "cat-ent", Name: "Entertainment", Slug: "entertainment"},
		{ID: "cat-tech", Name: "Technology", Slug: "technology"},
		{ID: "cat-edu", Name: "Education", Slug: "education"},
		{ID: "cat-sci", Name: "Science", Slug: "science"},
		{ID: "cat-prog", Name: "Programming", Slug: "programming"},
	}
}

func (s *EphemeralStore) Close() {
	s.mu.Lock()
	ch := s.stopSnapshot
	s.stopSnapshot = nil
	s.mu.Unlock()
	if ch != nil {
		close(ch)
	}
	_ = s.SaveSnapshot()
}
func (s *EphemeralStore) Ping(_ context.Context) error { return nil }

func (s *EphemeralStore) CreateUser(_ context.Context, user models.UserProfile) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	email := strings.ToLower(strings.TrimSpace(user.Email))
	if _, exists := s.usersByEmail[email]; exists {
		return ErrConflict
	}
	for _, u := range s.users {
		if strings.EqualFold(u.Username, user.Username) {
			return ErrConflict
		}
	}
	user.Email = email
	if user.AuthProvider == "" {
		user.AuthProvider = "local"
	}
	delete(s.deletedUsers, user.ID)
	s.users[user.ID] = user
	s.usersByEmail[email] = user.ID
	if user.GoogleSub != "" {
		s.usersBySub[user.GoogleSub] = user.ID
	}
	return nil
}

func (s *EphemeralStore) GetUserByGoogleSub(_ context.Context, googleSub string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.usersBySub[strings.TrimSpace(googleSub)]
	if !ok {
		return nil, ErrNotFound
	}
	u := s.users[id]
	return &u, nil
}

func (s *EphemeralStore) LinkGoogleAccount(_ context.Context, userID, googleSub, avatarURL, displayName string) (*models.UserProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[userID]
	if !ok {
		return nil, ErrNotFound
	}
	if u.GoogleSub != "" && u.GoogleSub != googleSub {
		return nil, ErrConflict
	}
	u.GoogleSub = googleSub
	if u.AuthProvider == "" || u.AuthProvider == "local" {
		u.AuthProvider = "google+local"
	}
	if u.AvatarURL == "" && avatarURL != "" {
		u.AvatarURL = avatarURL
	}
	if u.DisplayName == "" && displayName != "" {
		u.DisplayName = displayName
	}
	s.users[userID] = u
	s.usersBySub[googleSub] = userID
	return &u, nil
}

func (s *EphemeralStore) GetUserPreferences(_ context.Context, userID string) (*models.UserPreferences, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if p, ok := s.userPrefs[userID]; ok {
		return &p, nil
	}
	return &models.UserPreferences{
		UserID:                   userID,
		Theme:                    "dark",
		PreferredCategories:      []string{},
		PreferredSources:         []string{"youtube"},
		AIPersonalizationEnable:  true,
		AutoplayEnabled:          true,
		PictureInPictureEnabled:  true,
		DefaultPlaybackQuality:   "auto",
		DownloadQuality:          "720p",
		DataSaverEnabled:         false,
		Language:                 "en",
		PrivacyPublicPlaylists:   true,
		PrivacyShowSubscriptions: true,
		NotifyComments:           true,
		NotifySubscriptions:      true,
		NotifyUploads:            true,
	}, nil
}

func (s *EphemeralStore) SaveUserPreferences(_ context.Context, prefs models.UserPreferences) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.userPrefs[prefs.UserID] = prefs
	return nil
}

func (s *EphemeralStore) SaveYouTubeConnection(_ context.Context, conn models.YouTubeConnection) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if prev, ok := s.ytConnections[conn.UserID]; ok {
		if conn.RefreshToken == "" {
			conn.RefreshToken = prev.RefreshToken
		}
		if conn.Scope == "" {
			conn.Scope = prev.Scope
		}
		if conn.UploadsPlaylistID == "" {
			conn.UploadsPlaylistID = prev.UploadsPlaylistID
		}
		if conn.LikesPlaylistID == "" {
			conn.LikesPlaylistID = prev.LikesPlaylistID
		}
	}
	now := time.Now().UTC()
	conn.LastSyncedAt = &now
	s.ytConnections[conn.UserID] = conn
	return nil
}

func (s *EphemeralStore) GetYouTubeConnection(_ context.Context, userID string) (*models.YouTubeConnection, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c, ok := s.ytConnections[userID]
	if !ok {
		return nil, ErrNotFound
	}
	return &c, nil
}

func (s *EphemeralStore) DeleteYouTubeConnection(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.ytConnections, userID)
	return nil
}

func (s *EphemeralStore) SaveSourceHealth(_ context.Context, h models.SourceHealth) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sourceHealth[h.Source] = h
	return nil
}

func (s *EphemeralStore) ListSourceHealth(_ context.Context) ([]models.SourceHealth, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]models.SourceHealth, 0, len(s.sourceHealth))
	for _, h := range s.sourceHealth {
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Source < out[j].Source })
	return out, nil
}

func (s *EphemeralStore) GetUserByEmail(_ context.Context, email string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.usersByEmail[strings.ToLower(strings.TrimSpace(email))]
	if !ok {
		return nil, ErrNotFound
	}
	u := s.users[id]
	return &u, nil
}

func (s *EphemeralStore) GetUserByID(_ context.Context, id string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.deletedUsers[id] {
		return nil, ErrDeleted
	}
	u, ok := s.users[id]
	if !ok {
		return nil, ErrNotFound
	}
	return &u, nil
}

func (s *EphemeralStore) ListCategories(_ context.Context) ([]models.Category, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]models.Category, len(s.categories))
	copy(out, s.categories)
	return out, nil
}

func (s *EphemeralStore) UpsertChannel(_ context.Context, ch models.Channel) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if existing, ok := s.channels[ch.ID]; ok {
		if ch.Description == "" {
			ch.Description = existing.Description
		}
		if ch.BannerURL == "" {
			ch.BannerURL = existing.BannerURL
		}
		if ch.AvatarURL == "" {
			ch.AvatarURL = existing.AvatarURL
		}
		if ch.Handle == "" {
			ch.Handle = existing.Handle
		}
		if !ch.HiddenSubscriberCount && ch.SubscribersCount == 0 {
			ch.SubscribersCount = existing.SubscribersCount
			ch.HiddenSubscriberCount = existing.HiddenSubscriberCount
		}
		if ch.ViewCount == 0 {
			ch.ViewCount = existing.ViewCount
		}
		if ch.VideosCount == 0 {
			ch.VideosCount = existing.VideosCount
		}
	}
	s.channels[ch.ID] = ch
	return nil
}

func (s *EphemeralStore) GetChannel(_ context.Context, id string, userID string) (*models.Channel, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ch, ok := s.channels[id]
	if !ok {
		return nil, ErrNotFound
	}
	out := ch
	if userID != "" {
		if subs, ok := s.subscriptions[userID]; ok {
			_, out.SubscribedByMe = subs[id]
		}
	}
	for _, v := range s.videos {
		if v.ChannelID == id && v.Status == "ready" && (v.IsPublic || v.OwnerUserID == userID) {
			out.Videos = append(out.Videos, s.decorateVideoLocked(v, userID))
		}
	}
	sort.Slice(out.Videos, func(i, j int) bool {
		return out.Videos[i].PublishedAt.After(out.Videos[j].PublishedAt)
	})
	if out.SourceType == models.SourceOwn || out.VideosCount == 0 {
		out.VideosCount = int64(len(out.Videos))
	}

	if ch.OwnerUserID != "" {
		for _, pl := range s.playlists {
			if pl.UserID == ch.OwnerUserID && (pl.IsPublic || pl.UserID == userID) {
				pl.ItemCount = len(s.playlistItems[pl.ID])
				out.Playlists = append(out.Playlists, pl)
			}
		}
		sort.Slice(out.Playlists, func(i, j int) bool {
			return out.Playlists[i].UpdatedAt.After(out.Playlists[j].UpdatedAt)
		})
	}
	return &out, nil
}

func (s *EphemeralStore) ToggleSubscription(_ context.Context, userID string, ch models.Channel) (bool, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	stored, exists := s.channels[ch.ID]
	if !exists {
		stored = ch
	}
	if s.subscriptions[userID] == nil {
		s.subscriptions[userID] = make(map[string]time.Time)
	}
	var subscribed bool
	if _, ok := s.subscriptions[userID][ch.ID]; ok {
		delete(s.subscriptions[userID], ch.ID)
		if stored.SubscribersCount > 0 {
			stored.SubscribersCount--
		}
		subscribed = false
	} else {
		s.subscriptions[userID][ch.ID] = time.Now().UTC()
		stored.SubscribersCount++
		subscribed = true
	}
	s.channels[ch.ID] = stored
	return subscribed, stored.SubscribersCount, nil
}

func (s *EphemeralStore) ListSubscriptions(_ context.Context, userID string) ([]models.Channel, []models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	subMap := s.subscriptions[userID]
	var channels []models.Channel
	var videos []models.Video
	for chID := range subMap {
		if ch, ok := s.channels[chID]; ok {
			ch.SubscribedByMe = true
			channels = append(channels, ch)
			for _, v := range s.videos {
				if v.ChannelID == chID && v.Status == "ready" {
					videos = append(videos, s.decorateVideoLocked(v, userID))
				}
			}
		}
	}
	sort.Slice(videos, func(i, j int) bool {
		return videos[i].PublishedAt.After(videos[j].PublishedAt)
	})
	return channels, videos, nil
}

func (s *EphemeralStore) UpsertVideo(_ context.Context, v models.Video) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if existing, ok := s.videos[v.ID]; ok {
		if v.ViewsCount < existing.ViewsCount {
			v.ViewsCount = existing.ViewsCount
		}
		if v.LikesCount < existing.LikesCount {
			v.LikesCount = existing.LikesCount
		}
	}
	s.videos[v.ID] = v
	if _, ok := s.channels[v.ChannelID]; !ok && v.ChannelID != "" {
		s.channels[v.ChannelID] = models.Channel{
			ID:         v.ChannelID,
			SourceType: v.SourceType,
			SourceID:   v.ChannelID,
			Name:       v.ChannelName,
			Handle:     v.ChannelHandle,
			AvatarURL:  v.ChannelAvatar,
		}
	}
	return nil
}

func (s *EphemeralStore) GetVideo(_ context.Context, id string, userID string) (*models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	v, ok := s.videos[id]
	if !ok {
		return nil, ErrNotFound
	}
	if !v.IsPublic && v.OwnerUserID != userID {
		return nil, ErrForbidden
	}
	dec := s.decorateVideoLocked(v, userID)
	return &dec, nil
}

func (s *EphemeralStore) ListVideos(_ context.Context, category string, source string, shortsOnly bool, userID string) ([]models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []models.Video
	for _, v := range s.videos {
		if v.Status != "ready" {
			continue
		}
		if !v.IsPublic && v.OwnerUserID != userID {
			continue
		}
		if category != "" && !strings.EqualFold(category, "All") && !strings.EqualFold(v.Category, category) {
			continue
		}
		if source != "" && source != "all" && string(v.SourceType) != source {
			continue
		}
		if shortsOnly && !v.IsShort {
			continue
		}
		out = append(out, s.decorateVideoLocked(v, userID))
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].PublishedAt.After(out[j].PublishedAt)
	})
	return out, nil
}

func (s *EphemeralStore) ListUserVideos(_ context.Context, userID string) ([]models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []models.Video
	for _, v := range s.videos {
		if v.OwnerUserID == userID {
			out = append(out, s.decorateVideoLocked(v, userID))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].PublishedAt.After(out[j].PublishedAt)
	})
	return out, nil
}

func (s *EphemeralStore) ToggleLike(_ context.Context, userID, videoID string) (bool, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.videos[videoID]
	if !ok {
		return false, 0, ErrNotFound
	}
	if s.likes[userID] == nil {
		s.likes[userID] = make(map[string]time.Time)
	}
	var liked bool
	if _, exists := s.likes[userID][videoID]; exists {
		delete(s.likes[userID], videoID)
		if v.LikesCount > 0 {
			v.LikesCount--
		}
		liked = false
	} else {
		s.likes[userID][videoID] = time.Now().UTC()
		v.LikesCount++
		liked = true
		if dm, ok := s.dislikes[userID]; ok {
			if _, wasDisliked := dm[videoID]; wasDisliked {
				delete(dm, videoID)
				if v.DislikesCount > 0 {
					v.DislikesCount--
				}
			}
		}
	}
	s.videos[videoID] = v
	return liked, v.LikesCount, nil
}

func (s *EphemeralStore) ListLikedVideos(_ context.Context, userID string) ([]models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	type itemWithTime struct {
		v models.Video
		t time.Time
	}
	var list []itemWithTime
	for vid, t := range s.likes[userID] {
		if v, ok := s.videos[vid]; ok {
			list = append(list, itemWithTime{v: s.decorateVideoLocked(v, userID), t: t})
		}
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *EphemeralStore) ListComments(_ context.Context, videoID, userID string) ([]models.Comment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src := s.comments[videoID]
	out := make([]models.Comment, len(src))
	copy(out, src)
	if userID != "" {
		if likedSet, ok := s.commentLikes[userID]; ok {
			for i := range out {
				_, out[i].LikedByMe = likedSet[out[i].ID]
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (s *EphemeralStore) AddComment(_ context.Context, c models.Comment) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.videos[c.VideoID]; !ok {
		return ErrNotFound
	}
	s.comments[c.VideoID] = append(s.comments[c.VideoID], c)
	return nil
}

func (s *EphemeralStore) RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error {
	return s.RecordWatchHistoryWithStats(ctx, userID, videoID, positionSec, 0, 0, completed)
}

func (s *EphemeralStore) RecordWatchHistoryWithStats(_ context.Context, userID, videoID string, positionSec, watchedDurationSec, durationSec int, completed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if prefs, ok := s.userPrefs[userID]; ok && prefs.HistoryPaused {
		return nil
	}
	if s.history[userID] == nil {
		s.history[userID] = make(map[string]models.WatchHistoryEntry)
	}
	existing, exists := s.history[userID][videoID]
	if !exists {
		if v, ok := s.videos[videoID]; ok {
			v.ViewsCount++
			s.videos[videoID] = v
		}
	}
	if positionSec < 0 {
		positionSec = 0
	}
	if watchedDurationSec < 0 {
		watchedDurationSec = 0
	}
	totalWatched := existing.WatchedDurationSeconds + watchedDurationSec
	if positionSec > totalWatched && watchedDurationSec == 0 {
		totalWatched = positionSec
	}
	effDur := durationSec
	if effDur <= 0 {
		effDur = existing.DurationSeconds
	}
	if effDur <= 0 {
		if v, ok := s.videos[videoID]; ok && v.DurationSeconds > 0 {
			effDur = v.DurationSeconds
		}
	}
	pct := existing.CompletionPercent
	if effDur > 0 {
		bestPos := positionSec
		if totalWatched > bestPos && totalWatched <= effDur {
			bestPos = totalWatched
		}
		calc := float64(bestPos) * 100.0 / float64(effDur)
		if calc > 100 {
			calc = 100
		}
		if calc > pct {
			pct = calc
		}
	}
	isCompleted := completed || existing.Completed || pct >= 90.0
	watchCount := existing.WatchCount
	if !exists {
		watchCount = 1
	} else if watchCount < 1 {
		watchCount = 1
	}
	watchedAt := time.Now().UTC()
	for _, prev := range s.history[userID] {
		if !watchedAt.After(prev.WatchedAt) {
			watchedAt = prev.WatchedAt.Add(time.Nanosecond)
		}
	}
	s.history[userID][videoID] = models.WatchHistoryEntry{
		VideoID:                videoID,
		PositionSeconds:        positionSec,
		WatchedDurationSeconds: totalWatched,
		DurationSeconds:        effDur,
		CompletionPercent:      pct,
		WatchCount:             watchCount,
		Completed:              isCompleted,
		WatchedAt:              watchedAt,
	}
	shouldSnap := !exists || completed
	if shouldSnap {
		s.triggerAsyncSnapshotLocked()
	} else {
		s.markSnapshotDirtyLocked()
	}
	return nil
}

func (s *EphemeralStore) ListWatchHistory(_ context.Context, userID string) ([]models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	type itemWithTime struct {
		v models.Video
		t time.Time
	}
	var list []itemWithTime
	for vid, entry := range s.history[userID] {
		if v, ok := s.videos[vid]; ok {
			dec := s.decorateVideoLocked(v, userID)
			dec.WatchProgressSeconds = entry.PositionSeconds
			dec.WatchDurationSeconds = entry.WatchedDurationSeconds
			dec.CompletionPercent = entry.CompletionPercent
			dec.Completed = entry.Completed
			wat := entry.WatchedAt
			dec.WatchedAt = &wat
			if dec.DurationSeconds <= 0 && entry.DurationSeconds > 0 {
				dec.DurationSeconds = entry.DurationSeconds
			}
			list = append(list, itemWithTime{v: dec, t: entry.WatchedAt})
		}
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *EphemeralStore) ClearWatchHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	delete(s.history, userID)
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) ToggleWatchLater(_ context.Context, userID, videoID string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.watchLater[userID] == nil {
		s.watchLater[userID] = make(map[string]time.Time)
	}
	if _, ok := s.watchLater[userID][videoID]; ok {
		delete(s.watchLater[userID], videoID)
		return false, nil
	}
	s.watchLater[userID][videoID] = time.Now().UTC()
	return true, nil
}

func (s *EphemeralStore) ListWatchLater(_ context.Context, userID string) ([]models.Video, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	type itemWithTime struct {
		v models.Video
		t time.Time
	}
	var list []itemWithTime
	for vid, t := range s.watchLater[userID] {
		if v, ok := s.videos[vid]; ok {
			list = append(list, itemWithTime{v: s.decorateVideoLocked(v, userID), t: t})
		}
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *EphemeralStore) CreatePlaylist(_ context.Context, pl models.Playlist) (*models.Playlist, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if pl.ID == "" {
		pl.ID = uuid.NewString()
	}
	now := time.Now().UTC()
	pl.CreatedAt = now
	pl.UpdatedAt = now
	s.playlists[pl.ID] = pl
	return &pl, nil
}

func (s *EphemeralStore) ListUserPlaylists(_ context.Context, userID string) ([]models.Playlist, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []models.Playlist
	for _, pl := range s.playlists {
		if pl.UserID == userID {
			pl.ItemCount = len(s.playlistItems[pl.ID])
			out = append(out, pl)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
	return out, nil
}

func (s *EphemeralStore) GetPlaylist(_ context.Context, playlistID string) (*models.Playlist, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return nil, ErrNotFound
	}
	vids := s.playlistItems[playlistID]
	pl.Items = make([]VideoAlias, 0, len(vids))
	for _, vid := range vids {
		if v, exists := s.videos[vid]; exists {
			pl.Items = append(pl.Items, v)
		}
	}
	pl.ItemCount = len(pl.Items)
	return &pl, nil
}

type VideoAlias = models.Video

func (s *EphemeralStore) AddPlaylistItem(_ context.Context, userID, playlistID, videoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return ErrNotFound
	}
	if pl.UserID != userID {
		return ErrForbidden
	}
	for _, existing := range s.playlistItems[playlistID] {
		if existing == videoID {
			return nil
		}
	}
	s.playlistItems[playlistID] = append(s.playlistItems[playlistID], videoID)
	pl.UpdatedAt = time.Now().UTC()
	s.playlists[playlistID] = pl
	return nil
}

func (s *EphemeralStore) RemovePlaylistItem(_ context.Context, userID, playlistID, videoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return ErrNotFound
	}
	if pl.UserID != userID {
		return ErrForbidden
	}
	items := s.playlistItems[playlistID]
	filtered := items[:0]
	for _, id := range items {
		if id != videoID {
			filtered = append(filtered, id)
		}
	}
	s.playlistItems[playlistID] = filtered
	pl.UpdatedAt = time.Now().UTC()
	s.playlists[playlistID] = pl
	return nil
}

func (s *EphemeralStore) SaveWatchSession(_ context.Context, state models.WatchSyncState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.watchSessions[state.RoomCode] = state
	return nil
}

func (s *EphemeralStore) GetWatchSession(_ context.Context, roomCode string) (*models.WatchSyncState, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st, ok := s.watchSessions[roomCode]
	if !ok {
		return nil, ErrNotFound
	}
	return &st, nil
}

func (s *EphemeralStore) decorateVideoLocked(v models.Video, userID string) models.Video {
	if ch, ok := s.channels[v.ChannelID]; ok {
		v.SubscribersCount = ch.SubscribersCount
	}
	if userID == "" {
		return v
	}
	if m, ok := s.likes[userID]; ok {
		_, v.LikedByMe = m[v.ID]
	}
	if m, ok := s.dislikes[userID]; ok {
		_, v.DislikedByMe = m[v.ID]
	}
	if m, ok := s.watchLater[userID]; ok {
		_, v.InWatchLater = m[v.ID]
	}
	if m, ok := s.subscriptions[userID]; ok {
		_, v.SubscribedToChannel = m[v.ChannelID]
	}
	if m, ok := s.history[userID]; ok {
		if entry, found := m[v.ID]; found {
			v.WatchProgressSeconds = entry.PositionSeconds
			v.WatchDurationSeconds = entry.WatchedDurationSeconds
			v.CompletionPercent = entry.CompletionPercent
			v.Completed = entry.Completed
			wat := entry.WatchedAt
			v.WatchedAt = &wat
		}
	}
	return v
}

func (s *EphemeralStore) SaveFeedback(_ context.Context, fb models.FeedbackItem) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.feedbacks = append(s.feedbacks, fb)
	return nil
}
