package database

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

// ==================== MemoryStore Complete Platform Methods ====================

func (s *MemoryStore) UpdateUserProfile(_ context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error) {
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

func (s *MemoryStore) UpdateUserPassword(_ context.Context, userID, passwordHash string) error {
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

func (s *MemoryStore) DeleteUserAccount(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[userID]
	if !ok {
		return ErrNotFound
	}
	delete(s.users, userID)
	delete(s.usersByEmail, strings.ToLower(u.Email))
	if u.GoogleSub != "" {
		delete(s.usersBySub, u.GoogleSub)
	}
	delete(s.userPrefs, userID)
	delete(s.ytConnections, userID)
	delete(s.history, userID)
	delete(s.watchLater, userID)
	delete(s.likes, userID)
	delete(s.dislikes, userID)
	delete(s.subscriptions, userID)
	delete(s.commentLikes, userID)
	delete(s.notifications, userID)
	delete(s.searchHistory, userID)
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

func (s *MemoryStore) CreatePasswordReset(_ context.Context, userID, tokenHash string, expiresAt int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.users[userID]; !ok {
		return ErrNotFound
	}
	s.passwordResets[tokenHash] = passwordResetEntry{UserID: userID, ExpiresAt: expiresAt}
	return nil
}

func (s *MemoryStore) ConsumePasswordReset(_ context.Context, tokenHash string) (string, error) {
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

func (s *MemoryStore) UpdateVideoMetadata(_ context.Context, userID, videoID, title, description, category string, tags []string, isPublic bool, status string) (*models.Video, error) {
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

func (s *MemoryStore) DeleteUserVideo(_ context.Context, userID, videoID string) error {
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

func (s *MemoryStore) ToggleDislike(_ context.Context, userID, videoID string) (bool, int64, int64, error) {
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

func (s *MemoryStore) UpdateComment(_ context.Context, userID, commentID, content string) (*models.Comment, error) {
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

func (s *MemoryStore) DeleteComment(_ context.Context, userID, commentID string) error {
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

func (s *MemoryStore) ToggleCommentLike(_ context.Context, userID, commentID string) (bool, int64, error) {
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

func (s *MemoryStore) ReportComment(_ context.Context, commentID string) error {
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

func (s *MemoryStore) DeleteWatchHistoryItem(_ context.Context, userID, videoID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if m, ok := s.history[userID]; ok {
		delete(m, videoID)
	}
	return nil
}

func (s *MemoryStore) UpdatePlaylist(_ context.Context, userID, playlistID, title, description string, isPublic bool) (*models.Playlist, error) {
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

func (s *MemoryStore) DeletePlaylist(_ context.Context, userID, playlistID string) error {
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

func (s *MemoryStore) ReorderPlaylistItems(_ context.Context, userID, playlistID string, videoIDs []string) error {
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

func (s *MemoryStore) CreateNotification(_ context.Context, n models.Notification) error {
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

func (s *MemoryStore) ListNotifications(_ context.Context, userID string, limit int) ([]models.Notification, int, error) {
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

func (s *MemoryStore) MarkNotificationRead(_ context.Context, userID, notifID string) error {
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

func (s *MemoryStore) MarkAllNotificationsRead(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := s.notifications[userID]
	for i := range list {
		list[i].IsRead = true
	}
	s.notifications[userID] = list
	return nil
}

func (s *MemoryStore) DeleteNotification(_ context.Context, userID, notifID string) error {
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

func (s *MemoryStore) RecordSearchQuery(_ context.Context, userID, query, source string) error {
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

func (s *MemoryStore) ListSearchHistory(_ context.Context, userID string, limit int) ([]models.SearchHistoryItem, error) {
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

func (s *MemoryStore) ClearSearchHistory(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.searchHistory, userID)
	return nil
}

func (s *MemoryStore) GetCreatorDashboard(_ context.Context, userID string) (*models.CreatorDashboard, error) {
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

// ==================== PostgresStore Complete Platform Methods ====================

func (s *PostgresStore) UpdateUserProfile(ctx context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error) {
	_, err := s.pool.Exec(ctx, `
		UPDATE profiles
		SET display_name = COALESCE(NULLIF($2, ''), display_name),
		    username = COALESCE(NULLIF($3, ''), username),
		    avatar_url = CASE WHEN $4 <> '' THEN $4 ELSE avatar_url END,
		    bio = $5,
		    updated_at = NOW()
		WHERE id = $1::uuid
	`, userID, strings.TrimSpace(displayName), strings.TrimSpace(username), strings.TrimSpace(avatarURL), strings.TrimSpace(bio))
	if err != nil {
		if strings.Contains(err.Error(), "duplicate") || strings.Contains(err.Error(), "23505") {
			return nil, ErrConflict
		}
		return nil, err
	}
	return s.GetUserByID(ctx, userID)
}

func (s *PostgresStore) UpdateUserPassword(ctx context.Context, userID, passwordHash string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE profiles SET password_hash=$2, updated_at=NOW() WHERE id=$1::uuid`, userID, passwordHash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) DeleteUserAccount(ctx context.Context, userID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM profiles WHERE id=$1::uuid`, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) CreatePasswordReset(ctx context.Context, userID, tokenHash string, expiresAt int64) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO password_resets (token_hash, user_id, expires_at)
		VALUES ($1, $2::uuid, to_timestamp($3))
		ON CONFLICT (token_hash) DO UPDATE SET user_id=EXCLUDED.user_id, expires_at=EXCLUDED.expires_at, used_at=NULL
	`, tokenHash, userID, expiresAt)
	return err
}

func (s *PostgresStore) ConsumePasswordReset(ctx context.Context, tokenHash string) (string, error) {
	var userID string
	var exp time.Time
	var usedAt *time.Time
	err := s.pool.QueryRow(ctx, `SELECT user_id::text, expires_at, used_at FROM password_resets WHERE token_hash=$1`, tokenHash).
		Scan(&userID, &exp, &usedAt)
	if err != nil {
		return "", ErrNotFound
	}
	if usedAt != nil || time.Now().After(exp) {
		return "", ErrForbidden
	}
	_, _ = s.pool.Exec(ctx, `UPDATE password_resets SET used_at=NOW() WHERE token_hash=$1`, tokenHash)
	return userID, nil
}

func (s *PostgresStore) UpdateVideoMetadata(ctx context.Context, userID, videoID, title, description, category string, tags []string, isPublic bool, status string) (*models.Video, error) {
	if tags == nil {
		tags = []string{}
	}
	if status != "draft" && status != "ready" {
		status = "ready"
	}
	var catID any
	if cat := strings.TrimSpace(category); cat != "" {
		var cid string
		if err := s.pool.QueryRow(ctx, `SELECT id::text FROM video_categories WHERE LOWER(name) = LOWER($1)`, cat).Scan(&cid); err == nil {
			catID = cid
		}
	}
	tag, err := s.pool.Exec(ctx, `
		UPDATE videos
		SET title = COALESCE(NULLIF($3, ''), title),
		    description = $4,
		    category_id = COALESCE($5::uuid, category_id),
		    tags = $6,
		    is_public = $7,
		    status = $8,
		    updated_at = NOW()
		WHERE id = $1 AND owner_user_id = $2::uuid
	`, videoID, userID, strings.TrimSpace(title), description, catID, tags, isPublic, status)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrForbidden
	}
	return s.GetVideo(ctx, videoID, userID)
}

func (s *PostgresStore) DeleteUserVideo(ctx context.Context, userID, videoID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM videos WHERE id=$1 AND owner_user_id=$2::uuid`, videoID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrForbidden
	}
	return nil
}

func (s *PostgresStore) ToggleDislike(ctx context.Context, userID, videoID string) (bool, int64, int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, 0, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var current string
	err = tx.QueryRow(ctx, `SELECT reaction FROM video_reactions WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID).Scan(&current)
	disliked := false
	if err == nil && current == "dislike" {
		_, _ = tx.Exec(ctx, `DELETE FROM video_reactions WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID)
		_, _ = tx.Exec(ctx, `UPDATE videos SET dislikes_count = GREATEST(0, dislikes_count - 1) WHERE id=$1`, videoID)
	} else {
		tag, _ := tx.Exec(ctx, `DELETE FROM liked_videos WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID)
		if tag.RowsAffected() > 0 {
			_, _ = tx.Exec(ctx, `UPDATE videos SET likes_count = GREATEST(0, likes_count - 1) WHERE id=$1`, videoID)
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO video_reactions (user_id, video_id, reaction) VALUES ($1::uuid, $2, 'dislike')
			ON CONFLICT (user_id, video_id) DO UPDATE SET reaction='dislike'
		`, userID, videoID)
		if err != nil {
			return false, 0, 0, err
		}
		_, _ = tx.Exec(ctx, `UPDATE videos SET dislikes_count = dislikes_count + 1 WHERE id=$1`, videoID)
		disliked = true
	}

	var likes, dislikes int64
	if err := tx.QueryRow(ctx, `SELECT likes_count, dislikes_count FROM videos WHERE id=$1`, videoID).Scan(&likes, &dislikes); err != nil {
		return false, 0, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, 0, 0, err
	}
	return disliked, likes, dislikes, nil
}

func (s *PostgresStore) UpdateComment(ctx context.Context, userID, commentID, content string) (*models.Comment, error) {
	var c models.Comment
	err := s.pool.QueryRow(ctx, `
		UPDATE comments c
		SET content = $3, updated_at = NOW()
		FROM profiles p
		WHERE c.id = $1::uuid AND c.user_id = $2::uuid AND p.id = c.user_id
		RETURNING c.id::text, c.video_id, c.user_id::text, p.display_name, p.avatar_url, c.content, c.likes_count, c.created_at
	`, commentID, userID, strings.TrimSpace(content)).Scan(&c.ID, &c.VideoID, &c.UserID, &c.AuthorName, &c.AuthorAvatar, &c.Content, &c.LikesCount, &c.CreatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrForbidden
		}
		return nil, err
	}
	return &c, nil
}

func (s *PostgresStore) DeleteComment(ctx context.Context, userID, commentID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM comments WHERE id=$1::uuid AND user_id=$2::uuid`, commentID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrForbidden
	}
	return nil
}

func (s *PostgresStore) ToggleCommentLike(ctx context.Context, userID, commentID string) (bool, int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tag, err := tx.Exec(ctx, `DELETE FROM comment_likes WHERE user_id=$1::uuid AND comment_id=$2::uuid`, userID, commentID)
	liked := false
	if err == nil && tag.RowsAffected() > 0 {
		_, _ = tx.Exec(ctx, `UPDATE comments SET likes_count = GREATEST(0, likes_count - 1) WHERE id=$1::uuid`, commentID)
	} else {
		_, err = tx.Exec(ctx, `INSERT INTO comment_likes (user_id, comment_id) VALUES ($1::uuid, $2::uuid)`, userID, commentID)
		if err != nil {
			return false, 0, err
		}
		_, _ = tx.Exec(ctx, `UPDATE comments SET likes_count = likes_count + 1 WHERE id=$1::uuid`, commentID)
		liked = true
	}
	var count int64
	if err := tx.QueryRow(ctx, `SELECT likes_count FROM comments WHERE id=$1::uuid`, commentID).Scan(&count); err != nil {
		return false, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, 0, err
	}
	return liked, count, nil
}

func (s *PostgresStore) ReportComment(ctx context.Context, commentID string) error {
	_, err := s.pool.Exec(ctx, `UPDATE comments SET reported_count = reported_count + 1 WHERE id=$1::uuid`, commentID)
	return err
}

func (s *PostgresStore) DeleteWatchHistoryItem(ctx context.Context, userID, videoID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM watch_history WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID)
	return err
}

func (s *PostgresStore) UpdatePlaylist(ctx context.Context, userID, playlistID, title, description string, isPublic bool) (*models.Playlist, error) {
	tag, err := s.pool.Exec(ctx, `
		UPDATE playlists SET title=COALESCE(NULLIF($3,''),title), description=$4, is_public=$5, updated_at=NOW()
		WHERE id=$1::uuid AND user_id=$2::uuid
	`, playlistID, userID, strings.TrimSpace(title), description, isPublic)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrForbidden
	}
	return s.GetPlaylist(ctx, playlistID)
}

func (s *PostgresStore) DeletePlaylist(ctx context.Context, userID, playlistID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM playlists WHERE id=$1::uuid AND user_id=$2::uuid`, playlistID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrForbidden
	}
	return nil
}

func (s *PostgresStore) ReorderPlaylistItems(ctx context.Context, userID, playlistID string, videoIDs []string) error {
	var owner string
	if err := s.pool.QueryRow(ctx, `SELECT user_id::text FROM playlists WHERE id=$1::uuid`, playlistID).Scan(&owner); err != nil {
		return ErrNotFound
	}
	if owner != userID {
		return ErrForbidden
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for idx, vid := range videoIDs {
		_, _ = tx.Exec(ctx, `UPDATE playlist_items SET position=$3 WHERE playlist_id=$1::uuid AND video_id=$2`, playlistID, vid, idx+1)
	}
	_, _ = tx.Exec(ctx, `UPDATE playlists SET updated_at=NOW() WHERE id=$1::uuid`, playlistID)
	return tx.Commit(ctx)
}

func (s *PostgresStore) CreateNotification(ctx context.Context, n models.Notification) error {
	if n.UserID == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO notifications (user_id, type, title, message, link)
		VALUES ($1::uuid, $2, $3, $4, $5)
	`, n.UserID, n.Type, n.Title, n.Message, n.Link)
	return err
}

func (s *PostgresStore) ListNotifications(ctx context.Context, userID string, limit int) ([]models.Notification, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	var unread int
	_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id=$1::uuid AND is_read=FALSE`, userID).Scan(&unread)

	rows, err := s.pool.Query(ctx, `
		SELECT id::text, user_id::text, type, title, message, link, is_read, created_at
		FROM notifications WHERE user_id=$1::uuid ORDER BY created_at DESC LIMIT $2
	`, userID, limit)
	if err != nil {
		return nil, unread, err
	}
	defer rows.Close()
	var out []models.Notification
	for rows.Next() {
		var n models.Notification
		if err := rows.Scan(&n.ID, &n.UserID, &n.Type, &n.Title, &n.Message, &n.Link, &n.IsRead, &n.CreatedAt); err == nil {
			out = append(out, n)
		}
	}
	if out == nil {
		out = []models.Notification{}
	}
	return out, unread, nil
}

func (s *PostgresStore) MarkNotificationRead(ctx context.Context, userID, notifID string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE notifications SET is_read=TRUE WHERE id=$1::uuid AND user_id=$2::uuid`, notifID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) MarkAllNotificationsRead(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `UPDATE notifications SET is_read=TRUE WHERE user_id=$1::uuid`, userID)
	return err
}

func (s *PostgresStore) DeleteNotification(ctx context.Context, userID, notifID string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM notifications WHERE id=$1::uuid AND user_id=$2::uuid`, notifID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *PostgresStore) RecordSearchQuery(ctx context.Context, userID, query, source string) error {
	query = strings.TrimSpace(query)
	if userID == "" || query == "" {
		return nil
	}
	if source == "" {
		source = "all"
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO search_history (user_id, query, source) VALUES ($1::uuid, $2, $3)`, userID, query, source)
	return err
}

func (s *PostgresStore) ListSearchHistory(ctx context.Context, userID string, limit int) ([]models.SearchHistoryItem, error) {
	if limit <= 0 || limit > 25 {
		limit = 15
	}
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT ON (lower(query)) id::text, query, source, searched_at
		FROM search_history WHERE user_id=$1::uuid
		ORDER BY lower(query), searched_at DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var items []models.SearchHistoryItem
	for rows.Next() {
		var it models.SearchHistoryItem
		if err := rows.Scan(&it.ID, &it.Query, &it.Source, &it.SearchedAt); err == nil {
			items = append(items, it)
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].SearchedAt.After(items[j].SearchedAt) })
	if len(items) > limit {
		items = items[:limit]
	}
	return items, nil
}

func (s *PostgresStore) ClearSearchHistory(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM search_history WHERE user_id=$1::uuid`, userID)
	return err
}

func (s *PostgresStore) GetCreatorDashboard(ctx context.Context, userID string) (*models.CreatorDashboard, error) {
	videos, err := s.ListUserVideos(ctx, userID)
	if err != nil {
		return nil, err
	}
	dash := &models.CreatorDashboard{Videos: videos}
	for _, v := range videos {
		dash.TotalVideos++
		dash.TotalViews += v.ViewsCount
		dash.TotalLikes += v.LikesCount
	}
	var watchSec int64
	_ = s.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(wh.position_seconds), 0)
		FROM watch_history wh
		JOIN videos v ON v.id = wh.video_id
		WHERE v.owner_user_id = $1::uuid
	`, userID).Scan(&watchSec)
	dash.TotalWatchTimeSeconds = watchSec
	if dash.Videos == nil {
		dash.Videos = []models.Video{}
	}
	return dash, nil
}
