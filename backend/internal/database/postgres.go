package database

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 10
	cfg.MinConns = 1
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return &PostgresStore{pool: pool}, nil
}

func (s *PostgresStore) Close() { s.pool.Close() }

func (s *PostgresStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func (s *PostgresStore) CreateUser(ctx context.Context, user models.UserProfile) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	_, err = tx.Exec(ctx, `
		INSERT INTO profiles (id, username, email, password_hash, display_name, avatar_url, role)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		user.ID, user.Username, strings.ToLower(strings.TrimSpace(user.Email)), user.PasswordHash, user.DisplayName, user.AvatarURL, user.Role,
	)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			return ErrConflict
		}
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, user.ID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) GetUserByEmail(ctx context.Context, email string) (*models.UserProfile, error) {
	var u models.UserProfile
	err := s.pool.QueryRow(ctx, `
		SELECT id::text, username, email, password_hash, display_name, avatar_url, role, created_at
		FROM profiles WHERE LOWER(email) = LOWER($1)`, strings.TrimSpace(email),
	).Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Role, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *PostgresStore) GetUserByID(ctx context.Context, id string) (*models.UserProfile, error) {
	var u models.UserProfile
	err := s.pool.QueryRow(ctx, `
		SELECT id::text, username, email, password_hash, display_name, avatar_url, role, created_at
		FROM profiles WHERE id = $1::uuid`, id,
	).Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Role, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *PostgresStore) ListCategories(ctx context.Context) ([]models.Category, error) {
	rows, err := s.pool.Query(ctx, `SELECT id::text, name, slug FROM video_categories ORDER BY sort_order ASC, name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Category
	for rows.Next() {
		var c models.Category
		if err := rows.Scan(&c.ID, &c.Name, &c.Slug); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *PostgresStore) UpsertChannel(ctx context.Context, ch models.Channel) error {
	var owner any
	if ch.OwnerUserID != "" {
		owner = ch.OwnerUserID
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO channels (id, owner_user_id, source_type, source_id, name, handle, description, avatar_url, banner_url, subscribers_count, videos_count)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		ON CONFLICT (id) DO UPDATE SET
			name = EXCLUDED.name,
			handle = CASE WHEN EXCLUDED.handle <> '' THEN EXCLUDED.handle ELSE channels.handle END,
			avatar_url = CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE channels.avatar_url END,
			updated_at = NOW()`,
		ch.ID, owner, string(ch.SourceType), ch.SourceID, ch.Name, ch.Handle, ch.Description, ch.AvatarURL, ch.BannerURL, ch.SubscribersCount, ch.VideosCount,
	)
	return err
}

func (s *PostgresStore) GetChannel(ctx context.Context, id string, userID string) (*models.Channel, error) {
	var ch models.Channel
	var st string
	err := s.pool.QueryRow(ctx, `
		SELECT id, COALESCE(owner_user_id::text, ''), source_type, source_id, name, handle, description, avatar_url, banner_url, subscribers_count, videos_count
		FROM channels WHERE id = $1`, id,
	).Scan(&ch.ID, &ch.OwnerUserID, &st, &ch.SourceID, &ch.Name, &ch.Handle, &ch.Description, &ch.AvatarURL, &ch.BannerURL, &ch.SubscribersCount, &ch.VideosCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	ch.SourceType = models.SourceType(st)
	if userID != "" {
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2)`, userID, id).Scan(&ch.SubscribedByMe)
	}
	all, err := s.ListVideos(ctx, "", "", false, userID)
	if err == nil {
		for _, v := range all {
			if v.ChannelID == id {
				ch.Videos = append(ch.Videos, v)
			}
		}
	}
	ch.VideosCount = int64(len(ch.Videos))

	if ch.OwnerUserID != "" {
		plRows, plErr := s.pool.Query(ctx, `
			SELECT p.id::text, p.user_id::text, p.title, p.description, p.is_public, p.created_at, p.updated_at, COUNT(pi.id)
			FROM playlists p
			LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
			WHERE p.user_id = $1::uuid AND (p.is_public = TRUE OR p.user_id::text = $2)
			GROUP BY p.id
			ORDER BY p.updated_at DESC`, ch.OwnerUserID, userID)
		if plErr == nil {
			defer plRows.Close()
			for plRows.Next() {
				var pl models.Playlist
				if plRows.Scan(&pl.ID, &pl.UserID, &pl.Title, &pl.Description, &pl.IsPublic, &pl.CreatedAt, &pl.UpdatedAt, &pl.ItemCount) == nil {
					ch.Playlists = append(ch.Playlists, pl)
				}
			}
		}
	}
	return &ch, nil
}

func (s *PostgresStore) ToggleSubscription(ctx context.Context, userID string, ch models.Channel) (bool, int64, error) {
	if err := s.UpsertChannel(ctx, ch); err != nil {
		return false, 0, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2)`, userID, ch.ID).Scan(&exists); err != nil {
		return false, 0, err
	}
	if exists {
		if _, err := tx.Exec(ctx, `DELETE FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2`, userID, ch.ID); err != nil {
			return false, 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE channels SET subscribers_count = GREATEST(0, subscribers_count - 1) WHERE id = $1`, ch.ID); err != nil {
			return false, 0, err
		}
	} else {
		if _, err := tx.Exec(ctx, `INSERT INTO subscriptions (user_id, channel_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`, userID, ch.ID); err != nil {
			return false, 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE channels SET subscribers_count = subscribers_count + 1 WHERE id = $1`, ch.ID); err != nil {
			return false, 0, err
		}
	}
	var count int64
	if err := tx.QueryRow(ctx, `SELECT subscribers_count FROM channels WHERE id = $1`, ch.ID).Scan(&count); err != nil {
		return false, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, 0, err
	}
	return !exists, count, nil
}

func (s *PostgresStore) ListSubscriptions(ctx context.Context, userID string) ([]models.Channel, []models.Video, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id, c.source_type, c.source_id, c.name, c.handle, c.description, c.avatar_url, c.banner_url, c.subscribers_count, c.videos_count
		FROM channels c
		JOIN subscriptions s ON s.channel_id = c.id
		WHERE s.user_id = $1::uuid
		ORDER BY s.created_at DESC`, userID)
	if err != nil {
		return nil, nil, err
	}
	var channels []models.Channel
	chSet := make(map[string]struct{})
	for rows.Next() {
		var c models.Channel
		var st string
		if err := rows.Scan(&c.ID, &st, &c.SourceID, &c.Name, &c.Handle, &c.Description, &c.AvatarURL, &c.BannerURL, &c.SubscribersCount, &c.VideosCount); err == nil {
			c.SourceType = models.SourceType(st)
			c.SubscribedByMe = true
			channels = append(channels, c)
			chSet[c.ID] = struct{}{}
		}
	}
	rows.Close()

	all, err := s.ListVideos(ctx, "", "", false, userID)
	if err != nil {
		return channels, nil, err
	}
	var videos []models.Video
	for _, v := range all {
		if _, ok := chSet[v.ChannelID]; ok {
			videos = append(videos, v)
		}
	}
	return channels, videos, nil
}

func (s *PostgresStore) UpsertVideo(ctx context.Context, v models.Video) error {
	if v.ChannelID != "" {
		if err := s.UpsertChannel(ctx, models.Channel{
			ID:         v.ChannelID,
			SourceType: v.SourceType,
			SourceID:   v.ChannelID,
			Name:       v.ChannelName,
			Handle:     v.ChannelHandle,
			AvatarURL:  v.ChannelAvatar,
		}); err != nil {
			return err
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var owner any
	if v.OwnerUserID != "" {
		owner = v.OwnerUserID
	}
	var catID any
	if v.Category != "" {
		var cid string
		if err := tx.QueryRow(ctx, `SELECT id::text FROM video_categories WHERE LOWER(name) = LOWER($1)`, v.Category).Scan(&cid); err == nil {
			catID = cid
		}
	}

	tags := v.Tags
	if tags == nil {
		tags = []string{}
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO videos (id, owner_user_id, channel_id, category_id, source_type, source_id, title, description, thumbnail_url, duration_seconds, views_count, likes_count, is_short, is_public, downloadable, status, transcript, tags, published_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
		ON CONFLICT (id) DO UPDATE SET
			title = EXCLUDED.title,
			description = EXCLUDED.description,
			thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE videos.thumbnail_url END,
			duration_seconds = GREATEST(videos.duration_seconds, EXCLUDED.duration_seconds),
			is_public = EXCLUDED.is_public,
			status = EXCLUDED.status,
			updated_at = NOW()`,
		v.ID, owner, v.ChannelID, catID, string(v.SourceType), v.SourceID, v.Title, v.Description, v.ThumbnailURL, v.DurationSeconds, v.ViewsCount, v.LikesCount, v.IsShort, v.IsPublic, v.Downloadable, v.Status, v.Transcript, tags, v.PublishedAt,
	)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO video_sources (video_id, source_type, source_id, hls_path, mp4_path, captions_path, mime_type)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (video_id) DO UPDATE SET
			hls_path = CASE WHEN EXCLUDED.hls_path <> '' THEN EXCLUDED.hls_path ELSE video_sources.hls_path END,
			mp4_path = CASE WHEN EXCLUDED.mp4_path <> '' THEN EXCLUDED.mp4_path ELSE video_sources.mp4_path END`,
		v.ID, string(v.SourceType), v.SourceID, v.HLSURL, v.MP4URL, v.CaptionsURL, v.MimeType,
	)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

const videoSelectBase = `
	SELECT v.id, COALESCE(v.owner_user_id::text, ''), v.channel_id, c.name, c.avatar_url, c.handle, c.subscribers_count,
		COALESCE(vc.name, ''), v.source_type, v.source_id, v.title, v.description, v.thumbnail_url,
		v.duration_seconds, v.views_count, v.likes_count, v.is_short, v.is_public, v.downloadable, v.status, v.transcript,
		COALESCE(v.tags, '{}'), v.published_at, COALESCE(vs.hls_path, ''), COALESCE(vs.mp4_path, ''), COALESCE(vs.captions_path, '')
	FROM videos v
	JOIN channels c ON c.id = v.channel_id
	LEFT JOIN video_categories vc ON vc.id = v.category_id
	LEFT JOIN video_sources vs ON vs.video_id = v.id
`

func scanVideoRow(scanner interface{ Scan(dest ...any) error }) (models.Video, error) {
	var v models.Video
	var st string
	err := scanner.Scan(
		&v.ID, &v.OwnerUserID, &v.ChannelID, &v.ChannelName, &v.ChannelAvatar, &v.ChannelHandle, &v.SubscribersCount,
		&v.Category, &st, &v.SourceID, &v.Title, &v.Description, &v.ThumbnailURL,
		&v.DurationSeconds, &v.ViewsCount, &v.LikesCount, &v.IsShort, &v.IsPublic, &v.Downloadable, &v.Status, &v.Transcript,
		&v.Tags, &v.PublishedAt, &v.HLSURL, &v.MP4URL, &v.CaptionsURL,
	)
	if err != nil {
		return v, err
	}
	v.SourceType = models.SourceType(st)
	v.StreamURL = v.MP4URL
	if v.Tags == nil {
		v.Tags = []string{}
	}
	return v, nil
}

func (s *PostgresStore) GetVideo(ctx context.Context, id string, userID string) (*models.Video, error) {
	v, err := scanVideoRow(s.pool.QueryRow(ctx, videoSelectBase+` WHERE v.id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if !v.IsPublic && v.OwnerUserID != userID {
		return nil, ErrForbidden
	}
	s.decoratePostgresVideo(ctx, &v, userID)
	return &v, nil
}

func (s *PostgresStore) ListVideos(ctx context.Context, category string, source string, shortsOnly bool, userID string) ([]models.Video, error) {
	rows, err := s.pool.Query(ctx, videoSelectBase+`
		WHERE v.status = 'ready'
			AND (v.is_public = TRUE OR ($4 <> '' AND v.owner_user_id::text = $4))
			AND ($1 = '' OR LOWER($1) = 'all' OR LOWER(COALESCE(vc.name, '')) = LOWER($1))
			AND ($2 = '' OR $2 = 'all' OR v.source_type = $2)
			AND ($3 = FALSE OR v.is_short = TRUE)
		ORDER BY v.published_at DESC
		LIMIT 100`, category, source, shortsOnly, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		if v, err := scanVideoRow(rows); err == nil {
			out = append(out, v)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		s.decoratePostgresVideo(ctx, &out[i], userID)
	}
	return out, nil
}

func (s *PostgresStore) ListUserVideos(ctx context.Context, userID string) ([]models.Video, error) {
	rows, err := s.pool.Query(ctx, videoSelectBase+`
		WHERE v.owner_user_id = $1::uuid
		ORDER BY v.published_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		if v, err := scanVideoRow(rows); err == nil {
			out = append(out, v)
		}
	}
	rows.Close()
	for i := range out {
		s.decoratePostgresVideo(ctx, &out[i], userID)
	}
	return out, rows.Err()
}

func (s *PostgresStore) ToggleLike(ctx context.Context, userID, videoID string) (bool, int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM liked_videos WHERE user_id = $1::uuid AND video_id = $2)`, userID, videoID).Scan(&exists); err != nil {
		return false, 0, err
	}
	if exists {
		if _, err := tx.Exec(ctx, `DELETE FROM liked_videos WHERE user_id = $1::uuid AND video_id = $2`, userID, videoID); err != nil {
			return false, 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE videos SET likes_count = GREATEST(0, likes_count - 1) WHERE id = $1`, videoID); err != nil {
			return false, 0, err
		}
	} else {
		if _, err := tx.Exec(ctx, `INSERT INTO liked_videos (user_id, video_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`, userID, videoID); err != nil {
			return false, 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE videos SET likes_count = likes_count + 1 WHERE id = $1`, videoID); err != nil {
			return false, 0, err
		}
	}
	var count int64
	if err := tx.QueryRow(ctx, `SELECT likes_count FROM videos WHERE id = $1`, videoID).Scan(&count); err != nil {
		return false, 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, 0, err
	}
	return !exists, count, nil
}

// ListLikedVideos uses a single JOIN query and closes rows before decoration (zero nested pool queries).
func (s *PostgresStore) ListLikedVideos(ctx context.Context, userID string) ([]models.Video, error) {
	rows, err := s.pool.Query(ctx, videoSelectBase+`
		JOIN liked_videos lv ON lv.video_id = v.id
		WHERE lv.user_id = $1::uuid AND (v.is_public = TRUE OR v.owner_user_id = $1::uuid)
		ORDER BY lv.created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		if v, err := scanVideoRow(rows); err == nil {
			v.LikedByMe = true
			out = append(out, v)
		}
	}
	rows.Close()
	for i := range out {
		s.decoratePostgresVideo(ctx, &out[i], userID)
	}
	return out, rows.Err()
}

func (s *PostgresStore) ListComments(ctx context.Context, videoID string) ([]models.Comment, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id::text, c.video_id, c.user_id::text, p.display_name, p.avatar_url, c.content, c.likes_count, c.created_at
		FROM comments c
		JOIN profiles p ON p.id = c.user_id
		WHERE c.video_id = $1
		ORDER BY c.created_at DESC`, videoID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Comment
	for rows.Next() {
		var c models.Comment
		if rows.Scan(&c.ID, &c.VideoID, &c.UserID, &c.AuthorName, &c.AuthorAvatar, &c.Content, &c.LikesCount, &c.CreatedAt) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

func (s *PostgresStore) AddComment(ctx context.Context, c models.Comment) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO comments (id, video_id, user_id, content)
		VALUES ($1::uuid, $2, $3::uuid, $4)`, c.ID, c.VideoID, c.UserID, c.Content)
	return err
}

func (s *PostgresStore) RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO watch_history (user_id, video_id, position_seconds, completed, watched_at)
		VALUES ($1::uuid, $2, $3, $4, NOW())
		ON CONFLICT (user_id, video_id) DO UPDATE SET
			position_seconds = EXCLUDED.position_seconds,
			completed = EXCLUDED.completed,
			watched_at = NOW()`, userID, videoID, positionSec, completed)
	return err
}

// ListWatchHistory uses a single JOIN query (zero nested pool queries).
func (s *PostgresStore) ListWatchHistory(ctx context.Context, userID string) ([]models.Video, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT v.id, COALESCE(v.owner_user_id::text, ''), v.channel_id, c.name, c.avatar_url, c.handle, c.subscribers_count,
			COALESCE(vc.name, ''), v.source_type, v.source_id, v.title, v.description, v.thumbnail_url,
			v.duration_seconds, v.views_count, v.likes_count, v.is_short, v.is_public, v.downloadable, v.status, v.transcript,
			COALESCE(v.tags, '{}'), v.published_at, COALESCE(vs.hls_path, ''), COALESCE(vs.mp4_path, ''), COALESCE(vs.captions_path, ''),
			wh.position_seconds
		FROM watch_history wh
		JOIN videos v ON v.id = wh.video_id
		JOIN channels c ON c.id = v.channel_id
		LEFT JOIN video_categories vc ON vc.id = v.category_id
		LEFT JOIN video_sources vs ON vs.video_id = v.id
		WHERE wh.user_id = $1::uuid AND (v.is_public = TRUE OR v.owner_user_id = $1::uuid)
		ORDER BY wh.watched_at DESC
		LIMIT 50`, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		var v models.Video
		var st string
		var pos int
		if err := rows.Scan(
			&v.ID, &v.OwnerUserID, &v.ChannelID, &v.ChannelName, &v.ChannelAvatar, &v.ChannelHandle, &v.SubscribersCount,
			&v.Category, &st, &v.SourceID, &v.Title, &v.Description, &v.ThumbnailURL,
			&v.DurationSeconds, &v.ViewsCount, &v.LikesCount, &v.IsShort, &v.IsPublic, &v.Downloadable, &v.Status, &v.Transcript,
			&v.Tags, &v.PublishedAt, &v.HLSURL, &v.MP4URL, &v.CaptionsURL, &pos,
		); err == nil {
			v.SourceType = models.SourceType(st)
			v.StreamURL = v.MP4URL
			v.WatchProgressSeconds = pos
			out = append(out, v)
		}
	}
	rows.Close()
	for i := range out {
		s.decoratePostgresVideo(ctx, &out[i], userID)
	}
	return out, rows.Err()
}

func (s *PostgresStore) ClearWatchHistory(ctx context.Context, userID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM watch_history WHERE user_id = $1::uuid`, userID)
	return err
}

func (s *PostgresStore) ToggleWatchLater(ctx context.Context, userID, videoID string) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM watch_later WHERE user_id = $1::uuid AND video_id = $2)`, userID, videoID).Scan(&exists); err != nil {
		return false, err
	}
	if exists {
		if _, err := tx.Exec(ctx, `DELETE FROM watch_later WHERE user_id = $1::uuid AND video_id = $2`, userID, videoID); err != nil {
			return false, err
		}
	} else {
		if _, err := tx.Exec(ctx, `INSERT INTO watch_later (user_id, video_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`, userID, videoID); err != nil {
			return false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return !exists, nil
}

// ListWatchLater uses a single JOIN query (zero nested pool queries).
func (s *PostgresStore) ListWatchLater(ctx context.Context, userID string) ([]models.Video, error) {
	rows, err := s.pool.Query(ctx, videoSelectBase+`
		JOIN watch_later wl ON wl.video_id = v.id
		WHERE wl.user_id = $1::uuid AND (v.is_public = TRUE OR v.owner_user_id = $1::uuid)
		ORDER BY wl.added_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		if v, err := scanVideoRow(rows); err == nil {
			v.InWatchLater = true
			out = append(out, v)
		}
	}
	rows.Close()
	for i := range out {
		s.decoratePostgresVideo(ctx, &out[i], userID)
	}
	return out, rows.Err()
}

func (s *PostgresStore) CreatePlaylist(ctx context.Context, pl models.Playlist) (*models.Playlist, error) {
	if pl.ID == "" {
		pl.ID = uuid.NewString()
	}
	err := s.pool.QueryRow(ctx, `
		INSERT INTO playlists (id, user_id, title, description, is_public)
		VALUES ($1::uuid, $2::uuid, $3, $4, $5)
		RETURNING created_at, updated_at`,
		pl.ID, pl.UserID, pl.Title, pl.Description, pl.IsPublic,
	).Scan(&pl.CreatedAt, &pl.UpdatedAt)
	return &pl, err
}

func (s *PostgresStore) ListUserPlaylists(ctx context.Context, userID string) ([]models.Playlist, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT p.id::text, p.user_id::text, p.title, p.description, p.is_public, p.created_at, p.updated_at, COUNT(pi.id)
		FROM playlists p
		LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
		WHERE p.user_id = $1::uuid
		GROUP BY p.id
		ORDER BY p.updated_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Playlist
	for rows.Next() {
		var pl models.Playlist
		if rows.Scan(&pl.ID, &pl.UserID, &pl.Title, &pl.Description, &pl.IsPublic, &pl.CreatedAt, &pl.UpdatedAt, &pl.ItemCount) == nil {
			out = append(out, pl)
		}
	}
	return out, rows.Err()
}

// GetPlaylist fetches playlist metadata and items via a single JOIN query (zero nested pool queries).
func (s *PostgresStore) GetPlaylist(ctx context.Context, playlistID string) (*models.Playlist, error) {
	var pl models.Playlist
	err := s.pool.QueryRow(ctx, `
		SELECT id::text, user_id::text, title, description, is_public, created_at, updated_at
		FROM playlists WHERE id = $1::uuid`, playlistID,
	).Scan(&pl.ID, &pl.UserID, &pl.Title, &pl.Description, &pl.IsPublic, &pl.CreatedAt, &pl.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, videoSelectBase+`
		JOIN playlist_items pi ON pi.video_id = v.id
		WHERE pi.playlist_id = $1::uuid
		ORDER BY pi.position ASC, pi.added_at ASC`, playlistID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		if v, err := scanVideoRow(rows); err == nil {
			pl.Items = append(pl.Items, v)
		}
	}
	pl.ItemCount = len(pl.Items)
	return &pl, rows.Err()
}

func (s *PostgresStore) AddPlaylistItem(ctx context.Context, userID, playlistID, videoID string) error {
	var owner string
	err := s.pool.QueryRow(ctx, `SELECT user_id::text FROM playlists WHERE id = $1::uuid`, playlistID).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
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
	if _, err := tx.Exec(ctx, `INSERT INTO playlist_items (playlist_id, video_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`, playlistID, videoID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE playlists SET updated_at = NOW() WHERE id = $1::uuid`, playlistID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) RemovePlaylistItem(ctx context.Context, userID, playlistID, videoID string) error {
	var owner string
	err := s.pool.QueryRow(ctx, `SELECT user_id::text FROM playlists WHERE id = $1::uuid`, playlistID).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if owner != userID {
		return ErrForbidden
	}
	_, err = s.pool.Exec(ctx, `DELETE FROM playlist_items WHERE playlist_id = $1::uuid AND video_id = $2`, playlistID, videoID)
	return err
}

func (s *PostgresStore) SaveWatchSession(ctx context.Context, state models.WatchSyncState) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO watch_sessions (room_code, host_user_id, video_id, source_type, source_id, video_title, position_ms, anchor_ms, is_playing, playback_rate, updated_at)
		VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
		ON CONFLICT (room_code) DO UPDATE SET
			video_id = EXCLUDED.video_id,
			position_ms = EXCLUDED.position_ms,
			anchor_ms = EXCLUDED.anchor_ms,
			is_playing = EXCLUDED.is_playing,
			playback_rate = EXCLUDED.playback_rate,
			updated_at = NOW()`,
		state.RoomCode, state.HostUserID, state.VideoID, string(state.SourceType), state.SourceID, state.VideoTitle, state.PositionMs, state.AnchorMs, state.IsPlaying, state.PlaybackRate,
	)
	return err
}

func (s *PostgresStore) GetWatchSession(ctx context.Context, roomCode string) (*models.WatchSyncState, error) {
	var st models.WatchSyncState
	var src string
	err := s.pool.QueryRow(ctx, `
		SELECT room_code, host_user_id::text, video_id, source_type, source_id, video_title, position_ms, anchor_ms, is_playing, playback_rate
		FROM watch_sessions WHERE room_code = $1`, roomCode,
	).Scan(&st.RoomCode, &st.HostUserID, &st.VideoID, &src, &st.SourceID, &st.VideoTitle, &st.PositionMs, &st.AnchorMs, &st.IsPlaying, &st.PlaybackRate)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	st.SourceType = models.SourceType(src)
	return &st, err
}

func (s *PostgresStore) decoratePostgresVideo(ctx context.Context, v *models.Video, userID string) {
	if userID == "" {
		return
	}
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM liked_videos WHERE user_id = $1::uuid AND video_id = $2)`, userID, v.ID).Scan(&v.LikedByMe)
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM watch_later WHERE user_id = $1::uuid AND video_id = $2)`, userID, v.ID).Scan(&v.InWatchLater)
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2)`, userID, v.ChannelID).Scan(&v.SubscribedToChannel)
	_ = s.pool.QueryRow(ctx, `SELECT COALESCE(position_seconds, 0) FROM watch_history WHERE user_id = $1::uuid AND video_id = $2`, userID, v.ID).Scan(&v.WatchProgressSeconds)
}
