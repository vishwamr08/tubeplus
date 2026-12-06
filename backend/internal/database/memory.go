package database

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
)

type MemoryStore struct {
	mu             sync.RWMutex
	users          map[string]models.UserProfile
	usersByEmail   map[string]string
	usersBySub     map[string]string
	userPrefs      map[string]models.UserPreferences
	ytConnections  map[string]models.YouTubeConnection
	sourceHealth   map[models.SourceType]models.SourceHealth
	categories     []models.Category
	channels       map[string]models.Channel
	videos         map[string]models.Video
	comments       map[string][]models.Comment
	history        map[string]map[string]models.WatchHistoryEntry
	watchLater     map[string]map[string]time.Time
	likes          map[string]map[string]time.Time
	subscriptions  map[string]map[string]time.Time
	playlists      map[string]models.Playlist
	playlistItems  map[string][]string
	watchSessions  map[string]models.WatchSyncState
	dislikes       map[string]map[string]time.Time
	commentLikes   map[string]map[string]time.Time
	notifications  map[string][]models.Notification
	searchHistory  map[string][]models.SearchHistoryItem
	passwordResets map[string]passwordResetEntry
}

type passwordResetEntry struct {
	UserID    string
	ExpiresAt int64
}

func NewMemoryStore() *MemoryStore {
	s := &MemoryStore{
		users:          make(map[string]models.UserProfile),
		usersByEmail:   make(map[string]string),
		usersBySub:     make(map[string]string),
		userPrefs:      make(map[string]models.UserPreferences),
		ytConnections:  make(map[string]models.YouTubeConnection),
		sourceHealth:   make(map[models.SourceType]models.SourceHealth),
		channels:       make(map[string]models.Channel),
		videos:         make(map[string]models.Video),
		comments:       make(map[string][]models.Comment),
		history:        make(map[string]map[string]models.WatchHistoryEntry),
		watchLater:     make(map[string]map[string]time.Time),
		likes:          make(map[string]map[string]time.Time),
		subscriptions:  make(map[string]map[string]time.Time),
		playlists:      make(map[string]models.Playlist),
		playlistItems:  make(map[string][]string),
		watchSessions:  make(map[string]models.WatchSyncState),
		dislikes:       make(map[string]map[string]time.Time),
		commentLikes:   make(map[string]map[string]time.Time),
		notifications:  make(map[string][]models.Notification),
		searchHistory:  make(map[string][]models.SearchHistoryItem),
		passwordResets: make(map[string]passwordResetEntry),
	}
	s.seed()
	return s
}

func (s *MemoryStore) seed() {
	s.categories = []models.Category{
		{ID: "cat-prog", Name: "Programming", Slug: "programming"},
		{ID: "cat-edu", Name: "Education", Slug: "education"},
		{ID: "cat-sci", Name: "Science", Slug: "science"},
		{ID: "cat-tech", Name: "Technology", Slug: "technology"},
		{ID: "cat-music", Name: "Music", Slug: "music"},
		{ID: "cat-ent", Name: "Entertainment", Slug: "entertainment"},
		{ID: "cat-doc", Name: "Documentary", Slug: "documentary"},
		{ID: "cat-gaming", Name: "Gaming", Slug: "gaming"},
	}

	// Authorized Open-License Creative Commons (CC-BY) sample channel & catalog for Source C (Own Library)
	openChannel := models.Channel{
		ID:               "own_blender_open_movies",
		SourceType:       models.SourceOwn,
		SourceID:         "blender_open_movies",
		Name:             "TubePlus Open Cinema",
		Handle:           "@tubepluscinema",
		Description:      "Authorized Creative Commons (CC-BY) open-source films and technical demos hosted in the TubePlus independent library.",
		AvatarURL:        "https://archive.org/services/img/BigBuckBunny_124",
		BannerURL:        "https://archive.org/services/img/ElephantsDream",
		SubscribersCount: 14200,
		VideosCount:      3,
	}
	s.channels[openChannel.ID] = openChannel

	now := time.Now().UTC()
	seedVideos := []models.Video{
		{
			ID:                 "own_big_buck_bunny",
			SourceType:         models.SourceOwn,
			SourceID:           "big_buck_bunny",
			Title:              "Big Buck Bunny (Open Movie CC-BY)",
			Description:        "Big Buck Bunny is an open-source 3D animated short film produced by the Blender Institute under Creative Commons Attribution 3.0.",
			ThumbnailURL:       "https://archive.org/services/img/BigBuckBunny_124",
			DurationSeconds:    596,
			ViewsCount:         184500,
			LikesCount:         9200,
			PublishedAt:        now.Add(-72 * time.Hour),
			ChannelID:          openChannel.ID,
			ChannelName:        openChannel.Name,
			ChannelAvatar:      openChannel.AvatarURL,
			ChannelHandle:      openChannel.Handle,
			Category:           "Documentary",
			IsPublic:           true,
			License:            "CC-BY-3.0",
			LicenseURL:         "https://creativecommons.org/licenses/by/3.0/",
			Attribution:        "Blender Foundation / Peach Open Movie Project",
			SourceURL:          "https://archive.org/details/BigBuckBunny_124",
			PlaybackMethod:     "html5",
			AvailabilityStatus: "available",
			StreamURL:          "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4",
			MP4URL:             "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4",
			Downloadable:       true,
			Status:             "ready",
			Transcript:         "Big Buck Bunny awakens in a peaceful forest meadow. Three mischievous rodents torment the woodland creatures until Bunny constructs clever traps to teach them a gentle lesson.",
			Tags:               []string{"blender", "open-source", "animation", "cc-by"},
		},
		{
			ID:                 "own_sintel",
			SourceType:         models.SourceOwn,
			SourceID:           "sintel",
			Title:              "Sintel — Blender Open Film Project",
			Description:        "Sintel is an independently produced open movie by the Blender Foundation demonstrating open-source VFX, rendering, and storytelling.",
			ThumbnailURL:       "https://archive.org/services/img/Sintel",
			DurationSeconds:    888,
			ViewsCount:         95200,
			LikesCount:         6100,
			PublishedAt:        now.Add(-120 * time.Hour),
			ChannelID:          openChannel.ID,
			ChannelName:        openChannel.Name,
			ChannelAvatar:      openChannel.AvatarURL,
			ChannelHandle:      openChannel.Handle,
			Category:           "Technology",
			IsPublic:           true,
			License:            "CC-BY-3.0",
			LicenseURL:         "https://creativecommons.org/licenses/by/3.0/",
			Attribution:        "Blender Foundation / Durian Open Movie Project",
			SourceURL:          "https://archive.org/details/Sintel",
			PlaybackMethod:     "html5",
			AvailabilityStatus: "available",
			StreamURL:          "https://archive.org/download/Sintel/sintel-2048-surround_512kb.mp4",
			MP4URL:             "https://archive.org/download/Sintel/sintel-2048-surround_512kb.mp4",
			Downloadable:       true,
			Status:             "ready",
			Transcript:         "A young wanderer named Sintel searches across harsh deserts and snowy peaks for her lost companion dragon Scales.",
			Tags:               []string{"blender", "vfx", "open-movie"},
		},
		{
			ID:                 "own_elephants_dream",
			SourceType:         models.SourceOwn,
			SourceID:           "elephants_dream",
			Title:              "Elephants Dream — Blender Open Movie (CC-BY)",
			Description:        "Elephants Dream is the world's first open movie produced entirely with open-source 3D graphics tools by the Blender Foundation under CC-BY.",
			ThumbnailURL:       "https://archive.org/services/img/ElephantsDream",
			DurationSeconds:    654,
			ViewsCount:         73400,
			LikesCount:         4400,
			PublishedAt:        now.Add(-168 * time.Hour),
			ChannelID:          openChannel.ID,
			ChannelName:        openChannel.Name,
			ChannelAvatar:      openChannel.AvatarURL,
			ChannelHandle:      openChannel.Handle,
			Category:           "Science",
			IsPublic:           true,
			License:            "CC-BY-2.5",
			LicenseURL:         "https://creativecommons.org/licenses/by/2.5/",
			Attribution:        "Blender Foundation / Orange Open Movie Project",
			SourceURL:          "https://archive.org/details/ElephantsDream",
			PlaybackMethod:     "html5",
			AvailabilityStatus: "available",
			StreamURL:          "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
			MP4URL:             "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
			Downloadable:       true,
			Status:             "ready",
			Transcript:         "Proog and Emo navigate a surreal, infinite clockwork machine powered by imagination and open-source animation.",
			Tags:               []string{"blender", "animation", "open-source"},
		},
	}

	for _, v := range seedVideos {
		s.videos[v.ID] = v
	}
}

func (s *MemoryStore) Close()                       {}
func (s *MemoryStore) Ping(_ context.Context) error { return nil }

func (s *MemoryStore) CreateUser(_ context.Context, user models.UserProfile) error {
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
	s.users[user.ID] = user
	s.usersByEmail[email] = user.ID
	if user.GoogleSub != "" {
		s.usersBySub[user.GoogleSub] = user.ID
	}
	return nil
}

func (s *MemoryStore) GetUserByGoogleSub(_ context.Context, googleSub string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.usersBySub[strings.TrimSpace(googleSub)]
	if !ok {
		return nil, ErrNotFound
	}
	u := s.users[id]
	return &u, nil
}

func (s *MemoryStore) LinkGoogleAccount(_ context.Context, userID, googleSub, avatarURL, displayName string) (*models.UserProfile, error) {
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

func (s *MemoryStore) GetUserPreferences(_ context.Context, userID string) (*models.UserPreferences, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if p, ok := s.userPrefs[userID]; ok {
		return &p, nil
	}
	return &models.UserPreferences{
		UserID:                   userID,
		Theme:                    "dark",
		PreferredCategories:      []string{},
		PreferredSources:         []string{"own", "peertube", "archive", "wikimedia", "youtube"},
		AIPersonalizationEnable:  true,
		AutoplayEnabled:          true,
		PrivacyPublicPlaylists:   true,
		PrivacyShowSubscriptions: true,
		NotifyComments:           true,
		NotifySubscriptions:      true,
		NotifyUploads:            true,
	}, nil
}

func (s *MemoryStore) SaveUserPreferences(_ context.Context, prefs models.UserPreferences) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.userPrefs[prefs.UserID] = prefs
	return nil
}

func (s *MemoryStore) SaveYouTubeConnection(_ context.Context, conn models.YouTubeConnection) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ytConnections[conn.UserID] = conn
	return nil
}

func (s *MemoryStore) GetYouTubeConnection(_ context.Context, userID string) (*models.YouTubeConnection, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c, ok := s.ytConnections[userID]
	if !ok {
		return nil, ErrNotFound
	}
	return &c, nil
}

func (s *MemoryStore) DeleteYouTubeConnection(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.ytConnections, userID)
	return nil
}

func (s *MemoryStore) SaveSourceHealth(_ context.Context, h models.SourceHealth) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sourceHealth[h.Source] = h
	return nil
}

func (s *MemoryStore) ListSourceHealth(_ context.Context) ([]models.SourceHealth, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]models.SourceHealth, 0, len(s.sourceHealth))
	for _, h := range s.sourceHealth {
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Source < out[j].Source })
	return out, nil
}

func (s *MemoryStore) GetUserByEmail(_ context.Context, email string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.usersByEmail[strings.ToLower(strings.TrimSpace(email))]
	if !ok {
		return nil, ErrNotFound
	}
	u := s.users[id]
	return &u, nil
}

func (s *MemoryStore) GetUserByID(_ context.Context, id string) (*models.UserProfile, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.users[id]
	if !ok {
		return nil, ErrNotFound
	}
	return &u, nil
}

func (s *MemoryStore) ListCategories(_ context.Context) ([]models.Category, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]models.Category, len(s.categories))
	copy(out, s.categories)
	return out, nil
}

func (s *MemoryStore) UpsertChannel(_ context.Context, ch models.Channel) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if existing, ok := s.channels[ch.ID]; ok {
		if ch.Description == "" {
			ch.Description = existing.Description
		}
		if ch.BannerURL == "" {
			ch.BannerURL = existing.BannerURL
		}
		if ch.SubscribersCount == 0 {
			ch.SubscribersCount = existing.SubscribersCount
		}
	}
	s.channels[ch.ID] = ch
	return nil
}

func (s *MemoryStore) GetChannel(_ context.Context, id string, userID string) (*models.Channel, error) {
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
	out.VideosCount = int64(len(out.Videos))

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

func (s *MemoryStore) ToggleSubscription(_ context.Context, userID string, ch models.Channel) (bool, int64, error) {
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

func (s *MemoryStore) ListSubscriptions(_ context.Context, userID string) ([]models.Channel, []models.Video, error) {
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

func (s *MemoryStore) UpsertVideo(_ context.Context, v models.Video) error {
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

func (s *MemoryStore) GetVideo(_ context.Context, id string, userID string) (*models.Video, error) {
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

func (s *MemoryStore) ListVideos(_ context.Context, category string, source string, shortsOnly bool, userID string) ([]models.Video, error) {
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

func (s *MemoryStore) ListUserVideos(_ context.Context, userID string) ([]models.Video, error) {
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

func (s *MemoryStore) ToggleLike(_ context.Context, userID, videoID string) (bool, int64, error) {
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

func (s *MemoryStore) ListLikedVideos(_ context.Context, userID string) ([]models.Video, error) {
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
	sort.Slice(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *MemoryStore) ListComments(_ context.Context, videoID string) ([]models.Comment, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src := s.comments[videoID]
	out := make([]models.Comment, len(src))
	copy(out, src)
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (s *MemoryStore) AddComment(_ context.Context, c models.Comment) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.videos[c.VideoID]; !ok {
		return ErrNotFound
	}
	s.comments[c.VideoID] = append(s.comments[c.VideoID], c)
	return nil
}

func (s *MemoryStore) RecordWatchHistory(_ context.Context, userID, videoID string, positionSec int, completed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.history[userID] == nil {
		s.history[userID] = make(map[string]models.WatchHistoryEntry)
	}
	if _, exists := s.history[userID][videoID]; !exists {
		if v, ok := s.videos[videoID]; ok {
			v.ViewsCount++
			s.videos[videoID] = v
		}
	}
	s.history[userID][videoID] = models.WatchHistoryEntry{
		VideoID:         videoID,
		PositionSeconds: positionSec,
		Completed:       completed,
		WatchedAt:       time.Now().UTC(),
	}
	return nil
}

func (s *MemoryStore) ListWatchHistory(_ context.Context, userID string) ([]models.Video, error) {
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
			list = append(list, itemWithTime{v: dec, t: entry.WatchedAt})
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *MemoryStore) ClearWatchHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.history, userID)
	return nil
}

func (s *MemoryStore) ToggleWatchLater(_ context.Context, userID, videoID string) (bool, error) {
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

func (s *MemoryStore) ListWatchLater(_ context.Context, userID string) ([]models.Video, error) {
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
	sort.Slice(list, func(i, j int) bool { return list[i].t.After(list[j].t) })
	out := make([]models.Video, 0, len(list))
	for _, it := range list {
		out = append(out, it.v)
	}
	return out, nil
}

func (s *MemoryStore) CreatePlaylist(_ context.Context, pl models.Playlist) (*models.Playlist, error) {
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

func (s *MemoryStore) ListUserPlaylists(_ context.Context, userID string) ([]models.Playlist, error) {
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

func (s *MemoryStore) GetPlaylist(_ context.Context, playlistID string) (*models.Playlist, error) {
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

func (s *MemoryStore) AddPlaylistItem(_ context.Context, userID, playlistID, videoID string) error {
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

func (s *MemoryStore) RemovePlaylistItem(_ context.Context, userID, playlistID, videoID string) error {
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

func (s *MemoryStore) SaveWatchSession(_ context.Context, state models.WatchSyncState) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.watchSessions[state.RoomCode] = state
	return nil
}

func (s *MemoryStore) GetWatchSession(_ context.Context, roomCode string) (*models.WatchSyncState, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st, ok := s.watchSessions[roomCode]
	if !ok {
		return nil, ErrNotFound
	}
	return &st, nil
}

func (s *MemoryStore) decorateVideoLocked(v models.Video, userID string) models.Video {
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
		}
	}
	return v
}
