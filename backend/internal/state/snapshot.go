package state

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type storeSnapshot struct {
	Users         map[string]models.UserProfile                  `json:"users,omitempty"`
	UsersByEmail  map[string]string                              `json:"usersByEmail,omitempty"`
	UsersBySub    map[string]string                              `json:"usersBySub,omitempty"`
	UserPrefs     map[string]models.UserPreferences              `json:"userPrefs,omitempty"`
	YTConnections map[string]models.YouTubeConnection            `json:"ytConnections,omitempty"`
	Channels      map[string]models.Channel                      `json:"channels,omitempty"`
	Videos        map[string]models.Video                        `json:"videos,omitempty"`
	Comments      map[string][]models.Comment                    `json:"comments,omitempty"`
	History       map[string]map[string]models.WatchHistoryEntry `json:"history,omitempty"`
	WatchLater    map[string]map[string]time.Time                `json:"watchLater,omitempty"`
	Likes         map[string]map[string]time.Time                `json:"likes,omitempty"`
	Subscriptions map[string]map[string]time.Time                `json:"subscriptions,omitempty"`
	Playlists     map[string]models.Playlist                     `json:"playlists,omitempty"`
	PlaylistItems map[string][]string                            `json:"playlistItems,omitempty"`
	Dislikes      map[string]map[string]time.Time                `json:"dislikes,omitempty"`
	CommentLikes  map[string]map[string]time.Time                `json:"commentLikes,omitempty"`
	Notifications map[string][]models.Notification               `json:"notifications,omitempty"`
	SearchHistory map[string][]models.SearchHistoryItem          `json:"searchHistory,omitempty"`
	DeletedUsers  map[string]bool                                `json:"deletedUsers,omitempty"`
	Downloads     map[string]map[string]models.DownloadRecord    `json:"downloads,omitempty"`
	RecFeedback   map[string][]models.RecommendationFeedback     `json:"recFeedback,omitempty"`
}

// EnableSnapshot loads persisted runtime state from disk (if present) and schedules
// periodic background saves so user sessions, history, saved videos, and playlists survive restarts.
func (s *EphemeralStore) EnableSnapshot(filePath string) error {
	if filePath == "" {
		return nil
	}
	s.mu.Lock()
	s.snapshotPath = filePath
	s.stopSnapshot = make(chan struct{})
	s.mu.Unlock()

	if raw, err := os.ReadFile(filePath); err == nil && len(raw) > 0 {
		var snap storeSnapshot
		if json.Unmarshal(raw, &snap) == nil {
			s.mu.Lock()
			if snap.Users != nil {
				s.users = snap.Users
			}
			if snap.UsersByEmail != nil {
				s.usersByEmail = snap.UsersByEmail
			}
			if snap.UsersBySub != nil {
				s.usersBySub = snap.UsersBySub
			}
			if snap.UserPrefs != nil {
				s.userPrefs = snap.UserPrefs
			}
			if snap.YTConnections != nil {
				s.ytConnections = snap.YTConnections
			}
			if snap.Channels != nil {
				s.channels = snap.Channels
			}
			if snap.Videos != nil {
				s.videos = snap.Videos
			}
			if snap.Comments != nil {
				s.comments = snap.Comments
			}
			if snap.History != nil {
				s.history = snap.History
			}
			if snap.WatchLater != nil {
				s.watchLater = snap.WatchLater
			}
			if snap.Likes != nil {
				s.likes = snap.Likes
			}
			if snap.Subscriptions != nil {
				s.subscriptions = snap.Subscriptions
			}
			if snap.Playlists != nil {
				s.playlists = snap.Playlists
			}
			if snap.PlaylistItems != nil {
				s.playlistItems = snap.PlaylistItems
			}
			if snap.Dislikes != nil {
				s.dislikes = snap.Dislikes
			}
			if snap.CommentLikes != nil {
				s.commentLikes = snap.CommentLikes
			}
			if snap.Notifications != nil {
				s.notifications = snap.Notifications
			}
			if snap.SearchHistory != nil {
				s.searchHistory = snap.SearchHistory
			}
			if snap.DeletedUsers != nil {
				s.deletedUsers = snap.DeletedUsers
			}
			if snap.Downloads != nil {
				s.downloads = snap.Downloads
			}
			if snap.RecFeedback != nil {
				s.recFeedback = snap.RecFeedback
			}
			s.mu.Unlock()
		}
	}

	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				_ = s.SaveSnapshot()
			case <-s.stopSnapshot:
				_ = s.SaveSnapshot()
				return
			}
		}
	}()

	return nil
}

// SaveSnapshot writes the current runtime state atomically to the configured snapshot file.
func (s *EphemeralStore) SaveSnapshot() error {
	s.mu.RLock()
	path := s.snapshotPath
	if path == "" {
		s.mu.RUnlock()
		return nil
	}
	snap := storeSnapshot{
		Users:         s.users,
		UsersByEmail:  s.usersByEmail,
		UsersBySub:    s.usersBySub,
		UserPrefs:     s.userPrefs,
		YTConnections: s.ytConnections,
		Channels:      s.channels,
		Videos:        s.videos,
		Comments:      s.comments,
		History:       s.history,
		WatchLater:    s.watchLater,
		Likes:         s.likes,
		Subscriptions: s.subscriptions,
		Playlists:     s.playlists,
		PlaylistItems: s.playlistItems,
		Dislikes:      s.dislikes,
		CommentLikes:  s.commentLikes,
		Notifications: s.notifications,
		SearchHistory: s.searchHistory,
		DeletedUsers:  s.deletedUsers,
		Downloads:     s.downloads,
		RecFeedback:   s.recFeedback,
	}
	raw, err := json.Marshal(snap)
	s.mu.RUnlock()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
