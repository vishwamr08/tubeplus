package state

import (
	"crypto/sha256"
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type storeSnapshot struct {
	Users           map[string]models.UserProfile                  `json:"users,omitempty"`
	UsersByEmail    map[string]string                              `json:"usersByEmail,omitempty"`
	UsersBySub      map[string]string                              `json:"usersBySub,omitempty"`
	UserPrefs       map[string]models.UserPreferences              `json:"userPrefs,omitempty"`
	YTConnections   map[string]models.YouTubeConnection            `json:"ytConnections,omitempty"`
	DPConnections   map[string]models.DataPortabilityConnection    `json:"dpConnections,omitempty"`
	Channels        map[string]models.Channel                      `json:"channels,omitempty"`
	Videos          map[string]models.Video                        `json:"videos,omitempty"`
	Comments        map[string][]models.Comment                    `json:"comments,omitempty"`
	History         map[string]map[string]models.WatchHistoryEntry `json:"history,omitempty"`
	WatchLater      map[string]map[string]time.Time                `json:"watchLater,omitempty"`
	Likes           map[string]map[string]time.Time                `json:"likes,omitempty"`
	Subscriptions   map[string]map[string]time.Time                `json:"subscriptions,omitempty"`
	Playlists       map[string]models.Playlist                     `json:"playlists,omitempty"`
	PlaylistItems   map[string][]string                            `json:"playlistItems,omitempty"`
	Dislikes        map[string]map[string]time.Time                `json:"dislikes,omitempty"`
	CommentLikes    map[string]map[string]time.Time                `json:"commentLikes,omitempty"`
	Notifications   map[string][]models.Notification               `json:"notifications,omitempty"`
	SearchHistory   map[string][]models.SearchHistoryItem          `json:"searchHistory,omitempty"`
	DeletedUsers    map[string]bool                                `json:"deletedUsers,omitempty"`
	Downloads       map[string]map[string]models.DownloadRecord    `json:"downloads,omitempty"`
	RecFeedback     map[string][]models.RecommendationFeedback     `json:"recFeedback,omitempty"`
	ImportedHistory map[string]models.ImportedWatchHistoryRecord   `json:"importedHistory,omitempty"`
	RecoveryReports map[string]models.HistoryRecoveryReport        `json:"recoveryReports,omitempty"`
	TakeoutStatuses map[string]models.TakeoutImportStatusRecord    `json:"takeoutStatuses,omitempty"`
	TakeoutJobs     map[string]models.TakeoutImportJob             `json:"takeoutJobs,omitempty"`
	MetadataCache   map[string]models.TakeoutMetadataCacheEntry    `json:"metadataCache,omitempty"`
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
			s.applySnapshotLocked(&snap)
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
			case <-s.triggerSnapCh:
				_ = s.SaveSnapshot()
			case <-s.stopSnapshot:
				_ = s.SaveSnapshot()
				return
			}
		}
	}()

	return nil
}

// triggerAsyncSnapshotLocked requests an out-of-band snapshot save while the caller holds s.mu.
func (s *EphemeralStore) triggerAsyncSnapshotLocked() {
	s.snapSeq++
	if s.triggerSnapCh == nil {
		return
	}
	select {
	case s.triggerSnapCh <- struct{}{}:
	default:
	}
}

// triggerAsyncSnapshot requests an out-of-band snapshot save without blocking HTTP handlers.
func (s *EphemeralStore) triggerAsyncSnapshot() {
	s.mu.Lock()
	s.triggerAsyncSnapshotLocked()
	s.mu.Unlock()
}

// SetRemoteSnapshotSave registers an optional callback invoked after a changed snapshot is written locally.
func (s *EphemeralStore) SetRemoteSnapshotSave(fn func(filePath string) error) {
	s.mu.Lock()
	s.saveRemoteFn = fn
	s.mu.Unlock()
}

func (s *EphemeralStore) applySnapshotLocked(snap *storeSnapshot) {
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
	if snap.DPConnections != nil {
		s.dpConnections = snap.DPConnections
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
	if snap.ImportedHistory != nil {
		s.importedHistory = snap.ImportedHistory
		s.importedKeys = make(map[string]map[string]struct{}, len(snap.ImportedHistory))
		s.importedStats = make(map[string]importedHistoryCachedStats, len(snap.ImportedHistory))
	}
	if snap.RecoveryReports != nil {
		s.recoveryReports = snap.RecoveryReports
	}
	if snap.TakeoutStatuses != nil {
		s.takeoutStatuses = snap.TakeoutStatuses
	}
	if snap.TakeoutJobs != nil {
		s.takeoutJobs = snap.TakeoutJobs
	}
	if snap.MetadataCache != nil {
		s.metadataCache = snap.MetadataCache
	}
}

func (s *EphemeralStore) markSnapshotDirtyLocked() {
	s.snapSeq++
}

// LoadSnapshotBytes hydrates runtime state from serialized snapshot JSON bytes.
func (s *EphemeralStore) LoadSnapshotBytes(raw []byte) error {
	if len(raw) == 0 {
		return nil
	}
	var snap storeSnapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.applySnapshotLocked(&snap)
	s.lastSnapHash = sha256.Sum256(raw)
	s.hasSnapHash = true
	return nil
}

// SaveSnapshot writes the current runtime state atomically to the configured snapshot file when changed.
func (s *EphemeralStore) SaveSnapshot() error {
	s.snapWriteMu.Lock()
	defer s.snapWriteMu.Unlock()
	s.mu.RLock()
	path := s.snapshotPath
	saveRemoteFn := s.saveRemoteFn
	prevHash := s.lastSnapHash
	hasHash := s.hasSnapHash
	seq := s.snapSeq
	lastSavedSeq := s.lastSavedSeq
	if path == "" || (hasHash && seq == lastSavedSeq) {
		s.mu.RUnlock()
		return nil
	}
	snap := storeSnapshot{
		Users:           s.users,
		UsersByEmail:    s.usersByEmail,
		UsersBySub:      s.usersBySub,
		UserPrefs:       s.userPrefs,
		YTConnections:   s.ytConnections,
		DPConnections:   s.dpConnections,
		Channels:        s.channels,
		Videos:          s.videos,
		Comments:        s.comments,
		History:         s.history,
		WatchLater:      s.watchLater,
		Likes:           s.likes,
		Subscriptions:   s.subscriptions,
		Playlists:       s.playlists,
		PlaylistItems:   s.playlistItems,
		Dislikes:        s.dislikes,
		CommentLikes:    s.commentLikes,
		Notifications:   s.notifications,
		SearchHistory:   s.searchHistory,
		DeletedUsers:    s.deletedUsers,
		Downloads:       s.downloads,
		RecFeedback:     s.recFeedback,
		ImportedHistory: s.importedHistory,
		RecoveryReports: s.recoveryReports,
		TakeoutStatuses: s.takeoutStatuses,
		TakeoutJobs:     s.takeoutJobs,
		MetadataCache:   s.metadataCache,
	}
	raw, err := json.Marshal(snap)
	s.mu.RUnlock()
	if err != nil {
		return err
	}
	hash := sha256.Sum256(raw)
	if hasHash && hash == prevHash {
		s.mu.Lock()
		if seq > s.lastSavedSeq {
			s.lastSavedSeq = seq
		}
		s.mu.Unlock()
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	s.mu.Lock()
	s.lastSnapHash = hash
	s.hasSnapHash = true
	if seq > s.lastSavedSeq {
		s.lastSavedSeq = seq
	}
	s.mu.Unlock()
	if saveRemoteFn != nil {
		return saveRemoteFn(path)
	}
	return nil
}
