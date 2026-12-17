package state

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

func (s *PostgresStore) UpdateUserProfile(ctx context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error) {
	if !isValidUUID(userID) {
		return nil, ErrNotFound
	}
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
	if !isValidUUID(userID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) {
		return nil, ErrForbidden
	}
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
	if !isValidUUID(userID) {
		return ErrForbidden
	}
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
	if !isValidUUID(userID) {
		return false, 0, 0, ErrForbidden
	}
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
	if !isValidUUID(userID) || !isValidUUID(commentID) {
		return nil, ErrForbidden
	}
	var c models.Comment
	err := s.pool.QueryRow(ctx, `
		UPDATE comments c
		SET content = $3, updated_at = NOW()
		FROM profiles p
		WHERE c.id = $1::uuid AND c.user_id = $2::uuid AND p.id = c.user_id
		RETURNING c.id::text, c.video_id, c.user_id::text, p.display_name, p.avatar_url, c.content, c.likes_count, c.created_at, c.updated_at
	`, commentID, userID, strings.TrimSpace(content)).Scan(&c.ID, &c.VideoID, &c.UserID, &c.AuthorName, &c.AuthorAvatar, &c.Content, &c.LikesCount, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrForbidden
		}
		return nil, err
	}
	return &c, nil
}

func (s *PostgresStore) DeleteComment(ctx context.Context, userID, commentID string) error {
	if !isValidUUID(userID) || !isValidUUID(commentID) {
		return ErrForbidden
	}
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
	if !isValidUUID(userID) || !isValidUUID(commentID) {
		return false, 0, ErrForbidden
	}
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
		_, err = tx.Exec(ctx, `INSERT INTO comment_likes (user_id, comment_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`, userID, commentID)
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
	if !isValidUUID(commentID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `UPDATE comments SET reported_count = reported_count + 1 WHERE id=$1::uuid`, commentID)
	return err
}

func (s *PostgresStore) UpdatePlaylist(ctx context.Context, userID, playlistID, title, description string, isPublic bool) (*models.Playlist, error) {
	if !isValidUUID(userID) || !isValidUUID(playlistID) {
		return nil, ErrForbidden
	}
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
	if !isValidUUID(userID) || !isValidUUID(playlistID) {
		return ErrForbidden
	}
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
	if !isValidUUID(userID) || !isValidUUID(playlistID) {
		return ErrNotFound
	}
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
	if !isValidUUID(n.UserID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO notifications (user_id, type, title, message, link)
		VALUES ($1::uuid, $2, $3, $4, $5)
	`, n.UserID, n.Type, n.Title, n.Message, n.Link)
	return err
}

func (s *PostgresStore) ListNotifications(ctx context.Context, userID string, limit int) ([]models.Notification, int, error) {
	if !isValidUUID(userID) {
		return []models.Notification{}, 0, nil
	}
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
	if !isValidUUID(userID) || !isValidUUID(notifID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `UPDATE notifications SET is_read=TRUE WHERE user_id=$1::uuid`, userID)
	return err
}

func (s *PostgresStore) DeleteNotification(ctx context.Context, userID, notifID string) error {
	if !isValidUUID(userID) || !isValidUUID(notifID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) || query == "" {
		return nil
	}
	if source == "" {
		source = "all"
	}
	_, err := s.pool.Exec(ctx, `INSERT INTO search_history (user_id, query, source) VALUES ($1::uuid, $2, $3)`, userID, query, source)
	return err
}

func (s *PostgresStore) ListSearchHistory(ctx context.Context, userID string, limit int) ([]models.SearchHistoryItem, error) {
	if !isValidUUID(userID) {
		return []models.SearchHistoryItem{}, nil
	}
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

func (s *PostgresStore) DeleteSearchHistoryItem(ctx context.Context, userID, idOrQuery string) error {
	if !isValidUUID(userID) || strings.TrimSpace(idOrQuery) == "" {
		return nil
	}
	trimmed := strings.TrimSpace(idOrQuery)
	if isValidUUID(trimmed) {
		_, err := s.pool.Exec(ctx, `DELETE FROM search_history WHERE user_id=$1::uuid AND (id=$2::uuid OR LOWER(query)=LOWER($3))`, userID, trimmed, trimmed)
		return err
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM search_history WHERE user_id=$1::uuid AND LOWER(query)=LOWER($2)`, userID, trimmed)
	return err
}

func (s *PostgresStore) ClearSearchHistory(ctx context.Context, userID string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM search_history WHERE user_id=$1::uuid`, userID)
	return err
}

func (s *PostgresStore) GetCreatorDashboard(ctx context.Context, userID string) (*models.CreatorDashboard, error) {
	if !isValidUUID(userID) {
		return &models.CreatorDashboard{Videos: []models.Video{}}, nil
	}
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
		SELECT COALESCE(SUM(GREATEST(wh.position_seconds, COALESCE(wh.watched_duration_seconds, 0))), 0)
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

func (s *PostgresStore) UpsertDownload(ctx context.Context, d models.DownloadRecord) error {
	if !isValidUUID(d.UserID) || strings.TrimSpace(d.VideoID) == "" {
		return nil
	}
	if !isValidUUID(d.ID) {
		d.ID = uuid.NewString()
	}
	if d.DownloadedAt.IsZero() {
		d.DownloadedAt = time.Now().UTC()
	}
	if d.Status == "" {
		d.Status = "completed"
	}
	if d.Quality == "" {
		d.Quality = "original"
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO downloads_metadata (id, user_id, video_id, title, channel_id, channel_name, thumbnail_url, source_type, quality, mime_type, file_size_bytes, status, error_message, local_file_uri, downloaded_at, updated_at)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW())
		ON CONFLICT (user_id, video_id) DO UPDATE SET
			title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE downloads_metadata.title END,
			channel_id = CASE WHEN EXCLUDED.channel_id <> '' THEN EXCLUDED.channel_id ELSE downloads_metadata.channel_id END,
			channel_name = CASE WHEN EXCLUDED.channel_name <> '' THEN EXCLUDED.channel_name ELSE downloads_metadata.channel_name END,
			thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE downloads_metadata.thumbnail_url END,
			quality = EXCLUDED.quality,
			mime_type = CASE WHEN EXCLUDED.mime_type <> '' THEN EXCLUDED.mime_type ELSE downloads_metadata.mime_type END,
			file_size_bytes = CASE WHEN EXCLUDED.file_size_bytes > 0 THEN EXCLUDED.file_size_bytes ELSE downloads_metadata.file_size_bytes END,
			status = EXCLUDED.status,
			error_message = EXCLUDED.error_message,
			local_file_uri = CASE WHEN EXCLUDED.local_file_uri <> '' THEN EXCLUDED.local_file_uri ELSE downloads_metadata.local_file_uri END,
			downloaded_at = EXCLUDED.downloaded_at,
			updated_at = NOW()`,
		d.ID, d.UserID, d.VideoID, d.Title, d.ChannelID, d.ChannelName, d.ThumbnailURL, string(d.SourceType), d.Quality, d.MimeType, d.FileSizeBytes, d.Status, d.ErrorMessage, d.LocalFileURI, d.DownloadedAt,
	)
	return err
}

func (s *PostgresStore) ListDownloads(ctx context.Context, userID string) ([]models.DownloadRecord, error) {
	if !isValidUUID(userID) {
		return []models.DownloadRecord{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id::text, user_id::text, video_id, title, channel_id, channel_name, thumbnail_url, source_type, quality, mime_type, file_size_bytes, status, error_message, local_file_uri, downloaded_at, updated_at
		FROM downloads_metadata
		WHERE user_id = $1::uuid
		ORDER BY downloaded_at DESC
		LIMIT 100`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.DownloadRecord{}
	for rows.Next() {
		var rec models.DownloadRecord
		var st string
		if rows.Scan(&rec.ID, &rec.UserID, &rec.VideoID, &rec.Title, &rec.ChannelID, &rec.ChannelName, &rec.ThumbnailURL, &st, &rec.Quality, &rec.MimeType, &rec.FileSizeBytes, &rec.Status, &rec.ErrorMessage, &rec.LocalFileURI, &rec.DownloadedAt, &rec.UpdatedAt) == nil {
			rec.SourceType = models.SourceType(st)
			out = append(out, rec)
		}
	}
	return out, rows.Err()
}

func (s *PostgresStore) DeleteDownload(ctx context.Context, userID, videoID string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM downloads_metadata WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID)
	return err
}

func (s *PostgresStore) SaveRecommendationFeedback(ctx context.Context, fb models.RecommendationFeedback) error {
	if !isValidUUID(fb.UserID) {
		return nil
	}
	if !isValidUUID(fb.ID) {
		fb.ID = uuid.NewString()
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO recommendation_feedback (id, user_id, video_id, channel_id, feedback_type, reason)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6)
		ON CONFLICT (user_id, video_id, channel_id, feedback_type) DO NOTHING`,
		fb.ID, fb.UserID, fb.VideoID, fb.ChannelID, fb.FeedbackType, fb.Reason,
	)
	return err
}

func (s *PostgresStore) ListRecommendationFeedback(ctx context.Context, userID string) ([]models.RecommendationFeedback, error) {
	if !isValidUUID(userID) {
		return []models.RecommendationFeedback{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id::text, user_id::text, video_id, channel_id, feedback_type, reason, created_at
		FROM recommendation_feedback
		WHERE user_id = $1::uuid
		ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.RecommendationFeedback{}
	for rows.Next() {
		var fb models.RecommendationFeedback
		if rows.Scan(&fb.ID, &fb.UserID, &fb.VideoID, &fb.ChannelID, &fb.FeedbackType, &fb.Reason, &fb.CreatedAt) == nil {
			out = append(out, fb)
		}
	}
	return out, rows.Err()
}

func (s *PostgresStore) DeleteRecommendationFeedback(ctx context.Context, userID, videoID, channelID, feedbackType string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		DELETE FROM recommendation_feedback
		WHERE user_id = $1::uuid
		  AND ($2 = '' OR video_id = $2)
		  AND ($3 = '' OR channel_id = $3)
		  AND ($4 = '' OR feedback_type = $4)`,
		userID, videoID, channelID, feedbackType,
	)
	return err
}
