package state

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

// ==================== EphemeralStore Complete Platform Methods ====================

func (s *EphemeralStore) UpdateUserProfile(_ context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[userID]
	if !ok {
		return nil, ErrNotFound
	}
	if username = strings.TrimSpace(username); username != "" && !strings.EqualFold(username, u.Username) {
		for id, other := range s.users {
			if id != userID && strings.EqualFold(other.Username, username) {
				return nil, ErrConflict
			}
		}
		u.Username = username
	}
	if displayName = strings.TrimSpace(displayName); displayName != "" {
		u.DisplayName = displayName
	}
	if avatarURL != "" {
		u.AvatarURL = strings.TrimSpace(avatarURL)
	}
	u.Bio = strings.TrimSpace(bio)
	s.users[userID] = u
	return &u, nil
}

func (s *EphemeralStore) UpdateUserPassword(_ context.Context, userID, passwordHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[userID]
	if !ok {
		return ErrNotFound
	}
	u.PasswordHash = passwordHash
	s.users[userID] = u
	return nil
}

func (s *EphemeralStore) DeleteUserAccount(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[userID]
	if !ok {
		return ErrNotFound
	}
	s.deletedUsers[userID] = true
	delete(s.users, userID)
	delete(s.usersByEmail, strings.ToLower(u.Email))
	if u.GoogleSub != "" {
		delete(s.usersBySub, u.GoogleSub)
	}
	delete(s.userPrefs, userID)
	delete(s.ytConnections, userID)
	delete(s.dpConnections, userID)
	delete(s.history, userID)
	delete(s.watchLater, userID)
	delete(s.likes, userID)
	delete(s.dislikes, userID)
	delete(s.subscriptions, userID)
	delete(s.commentLikes, userID)
	delete(s.notifications, userID)
	delete(s.searchHistory, userID)
	delete(s.downloads, userID)
	delete(s.recFeedback, userID)
	delete(s.importedHistory, userID)
	delete(s.importedKeys, userID)
	delete(s.importedStats, userID)
	delete(s.recoveryReports, userID)
	s.markSnapshotDirtyLocked()
	for plID, pl := range s.playlists {
		if pl.UserID == userID {
			delete(s.playlists, plID)
			delete(s.playlistItems, plID)
		}
	}
	for vID, v := range s.videos {
		if v.OwnerUserID == userID {
			delete(s.videos, vID)
		}
	}
	return nil
}

func (s *EphemeralStore) CreatePasswordReset(_ context.Context, userID, tokenHash string, expiresAt int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.users[userID]; !ok {
		return ErrNotFound
	}
	s.passwordResets[tokenHash] = passwordResetEntry{UserID: userID, ExpiresAt: expiresAt}
	return nil
}

func (s *EphemeralStore) ConsumePasswordReset(_ context.Context, tokenHash string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.passwordResets[tokenHash]
	if !ok {
		return "", ErrNotFound
	}
	delete(s.passwordResets, tokenHash)
	if time.Now().Unix() > entry.ExpiresAt {
		return "", ErrForbidden
	}
	return entry.UserID, nil
}

func (s *EphemeralStore) UpdateVideoMetadata(_ context.Context, userID, videoID, title, description, category string, tags []string, isPublic bool, status string) (*models.Video, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.videos[videoID]
	if !ok {
		return nil, ErrNotFound
	}
	if v.OwnerUserID != userID {
		return nil, ErrForbidden
	}
	if title = strings.TrimSpace(title); title != "" {
		v.Title = title
	}
	v.Description = description
	if category = strings.TrimSpace(category); category != "" {
		v.Category = category
	}
	v.Tags = tags
	v.IsPublic = isPublic
	if status == "draft" || status == "ready" {
		v.Status = status
	}
	s.videos[videoID] = v
	res := s.decorateVideoLocked(v, userID)
	return &res, nil
}

func (s *EphemeralStore) DeleteUserVideo(_ context.Context, userID, videoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.videos[videoID]
	if !ok {
		return ErrNotFound
	}
	if v.OwnerUserID != userID {
		return ErrForbidden
	}
	delete(s.videos, videoID)
	delete(s.comments, videoID)
	for plID, items := range s.playlistItems {
		filtered := items[:0]
		for _, id := range items {
			if id != videoID {
				filtered = append(filtered, id)
			}
		}
		s.playlistItems[plID] = filtered
	}
	return nil
}

func (s *EphemeralStore) ToggleDislike(_ context.Context, userID, videoID string) (bool, int64, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.videos[videoID]
	if !ok {
		return false, 0, 0, ErrNotFound
	}
	if s.dislikes[userID] == nil {
		s.dislikes[userID] = make(map[string]time.Time)
	}
	var disliked bool
	if _, exists := s.dislikes[userID][videoID]; exists {
		delete(s.dislikes[userID], videoID)
		if v.DislikesCount > 0 {
			v.DislikesCount--
		}
		disliked = false
	} else {
		s.dislikes[userID][videoID] = time.Now().UTC()
		v.DislikesCount++
		disliked = true
		if lm, ok := s.likes[userID]; ok {
			if _, wasLiked := lm[videoID]; wasLiked {
				delete(lm, videoID)
				if v.LikesCount > 0 {
					v.LikesCount--
				}
			}
		}
	}
	s.videos[videoID] = v
	return disliked, v.LikesCount, v.DislikesCount, nil
}

func (s *EphemeralStore) UpdateComment(_ context.Context, userID, commentID, content string) (*models.Comment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	content = strings.TrimSpace(content)
	if content == "" {
		return nil, ErrForbidden
	}
	for vid, list := range s.comments {
		for i := range list {
			if list[i].ID == commentID {
				if list[i].UserID != userID {
					return nil, ErrForbidden
				}
				list[i].Content = content
				list[i].UpdatedAt = time.Now().UTC()
				s.comments[vid] = list
				c := list[i]
				return &c, nil
			}
		}
	}
	return nil, ErrNotFound
}

func (s *EphemeralStore) DeleteComment(_ context.Context, userID, commentID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for vid, list := range s.comments {
		for i := range list {
			if list[i].ID == commentID {
				if list[i].UserID != userID {
					return ErrForbidden
				}
				next := make([]models.Comment, 0, len(list)-1)
				for _, c := range list {
					if c.ID != commentID && c.ParentID != commentID {
						next = append(next, c)
					}
				}
				s.comments[vid] = next
				return nil
			}
		}
	}
	return ErrNotFound
}

func (s *EphemeralStore) ToggleCommentLike(_ context.Context, userID, commentID string) (bool, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for vid, list := range s.comments {
		for i := range list {
			if list[i].ID == commentID {
				if s.commentLikes[userID] == nil {
					s.commentLikes[userID] = make(map[string]time.Time)
				}
				var liked bool
				if _, ok := s.commentLikes[userID][commentID]; ok {
					delete(s.commentLikes[userID], commentID)
					if list[i].LikesCount > 0 {
						list[i].LikesCount--
					}
				} else {
					s.commentLikes[userID][commentID] = time.Now().UTC()
					list[i].LikesCount++
					liked = true
				}
				s.comments[vid] = list
				return liked, list[i].LikesCount, nil
			}
		}
	}
	return false, 0, ErrNotFound
}

func (s *EphemeralStore) ReportComment(_ context.Context, commentID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for vid, list := range s.comments {
		for i := range list {
			if list[i].ID == commentID {
				list[i].ReportedCount++
				s.comments[vid] = list
				return nil
			}
		}
	}
	return ErrNotFound
}

func (s *EphemeralStore) DeleteWatchHistoryItem(_ context.Context, userID, videoID string) error {
	s.mu.Lock()
	if m, ok := s.history[userID]; ok {
		delete(m, videoID)
	}
	s.markSnapshotDirtyLocked()
	s.mu.Unlock()
	s.triggerAsyncSnapshot()
	return nil
}

func (s *EphemeralStore) UpdatePlaylist(_ context.Context, userID, playlistID, title, description string, isPublic bool) (*models.Playlist, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return nil, ErrNotFound
	}
	if pl.UserID != userID {
		return nil, ErrForbidden
	}
	if title = strings.TrimSpace(title); title != "" {
		pl.Title = title
	}
	pl.Description = description
	pl.IsPublic = isPublic
	pl.UpdatedAt = time.Now().UTC()
	pl.ItemCount = len(s.playlistItems[playlistID])
	s.playlists[playlistID] = pl
	return &pl, nil
}

func (s *EphemeralStore) DeletePlaylist(_ context.Context, userID, playlistID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return ErrNotFound
	}
	if pl.UserID != userID {
		return ErrForbidden
	}
	delete(s.playlists, playlistID)
	delete(s.playlistItems, playlistID)
	return nil
}

func (s *EphemeralStore) ReorderPlaylistItems(_ context.Context, userID, playlistID string, videoIDs []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	pl, ok := s.playlists[playlistID]
	if !ok {
		return ErrNotFound
	}
	if pl.UserID != userID {
		return ErrForbidden
	}
	existing := make(map[string]bool)
	for _, id := range s.playlistItems[playlistID] {
		existing[id] = true
	}
	var ordered []string
	seen := make(map[string]bool)
	for _, id := range videoIDs {
		if existing[id] && !seen[id] {
			seen[id] = true
			ordered = append(ordered, id)
		}
	}
	for _, id := range s.playlistItems[playlistID] {
		if !seen[id] {
			ordered = append(ordered, id)
		}
	}
	s.playlistItems[playlistID] = ordered
	pl.UpdatedAt = time.Now().UTC()
	s.playlists[playlistID] = pl
	return nil
}

func (s *EphemeralStore) CreateNotification(_ context.Context, n models.Notification) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n.UserID == "" {
		return nil
	}
	if n.ID == "" {
		n.ID = uuid.NewString()
	}
	if n.CreatedAt.IsZero() {
		n.CreatedAt = time.Now().UTC()
	}
	s.notifications[n.UserID] = append([]models.Notification{n}, s.notifications[n.UserID]...)
	if len(s.notifications[n.UserID]) > 100 {
		s.notifications[n.UserID] = s.notifications[n.UserID][:100]
	}
	return nil
}

func (s *EphemeralStore) ListNotifications(_ context.Context, userID string, limit int) ([]models.Notification, int, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	all := s.notifications[userID]
	unread := 0
	for _, n := range all {
		if !n.IsRead {
			unread++
		}
	}
	if len(all) > limit {
		all = all[:limit]
	}
	out := make([]models.Notification, len(all))
	copy(out, all)
	return out, unread, nil
}

func (s *EphemeralStore) MarkNotificationRead(_ context.Context, userID, notifID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.notifications[userID]
	for i := range list {
		if list[i].ID == notifID {
			list[i].IsRead = true
			s.notifications[userID] = list
			return nil
		}
	}
	return ErrNotFound
}

func (s *EphemeralStore) MarkAllNotificationsRead(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.notifications[userID]
	for i := range list {
		list[i].IsRead = true
	}
	s.notifications[userID] = list
	return nil
}

func (s *EphemeralStore) DeleteNotification(_ context.Context, userID, notifID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.notifications[userID]
	filtered := make([]models.Notification, 0, len(list))
	found := false
	for _, n := range list {
		if n.ID == notifID {
			found = true
			continue
		}
		filtered = append(filtered, n)
	}
	if !found {
		return ErrNotFound
	}
	s.notifications[userID] = filtered
	return nil
}

func (s *EphemeralStore) RecordSearchQuery(_ context.Context, userID, query, source string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	query = strings.TrimSpace(query)
	if userID == "" || query == "" {
		return nil
	}
	if source == "" {
		source = "all"
	}
	prev := s.searchHistory[userID]
	next := make([]models.SearchHistoryItem, 0, len(prev)+1)
	next = append(next, models.SearchHistoryItem{
		ID:         uuid.NewString(),
		Query:      query,
		Source:     source,
		SearchedAt: time.Now().UTC(),
	})
	for _, item := range prev {
		if !strings.EqualFold(item.Query, query) {
			next = append(next, item)
		}
		if len(next) >= 25 {
			break
		}
	}
	s.searchHistory[userID] = next
	return nil
}

func (s *EphemeralStore) ListSearchHistory(_ context.Context, userID string, limit int) ([]models.SearchHistoryItem, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if limit <= 0 || limit > 25 {
		limit = 15
	}
	all := s.searchHistory[userID]
	if len(all) > limit {
		all = all[:limit]
	}
	out := make([]models.SearchHistoryItem, len(all))
	copy(out, all)
	return out, nil
}

func (s *EphemeralStore) ClearSearchHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.searchHistory, userID)
	return nil
}

func (s *EphemeralStore) GetCreatorDashboard(_ context.Context, userID string) (*models.CreatorDashboard, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var dash models.CreatorDashboard
	ownIDs := make(map[string]bool)
	for _, v := range s.videos {
		if v.OwnerUserID == userID {
			ownIDs[v.ID] = true
			dash.TotalVideos++
			dash.TotalViews += v.ViewsCount
			dash.TotalLikes += v.LikesCount
			dash.Videos = append(dash.Videos, s.decorateVideoLocked(v, userID))
		}
	}
	for _, hm := range s.history {
		for vid, entry := range hm {
			if ownIDs[vid] {
				dash.TotalWatchTimeSeconds += int64(entry.PositionSeconds)
			}
		}
	}
	sort.Slice(dash.Videos, func(i, j int) bool {
		return dash.Videos[i].PublishedAt.After(dash.Videos[j].PublishedAt)
	})
	if dash.Videos == nil {
		dash.Videos = []models.Video{}
	}
	return &dash, nil
}
