package state

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

var _ Store = (*PostgresStore)(nil)

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	// Simple protocol avoids prepared statement collisions on Supabase PgBouncer Transaction Pooler (:6543).
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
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

func isValidUUID(id string) bool {
	_, err := uuid.Parse(strings.TrimSpace(id))
	return err == nil
}

// EnsureSchema applies SQL migrations from a filesystem directory.
func (s *PostgresStore) EnsureSchema(ctx context.Context, migrationsDir string) error {
	if migrationsDir == "" {
		migrationsDir = "./migrations"
	}
	return s.EnsureSchemaFS(ctx, os.DirFS(migrationsDir))
}

// EnsureSchemaFS applies missing SQL migration files safely in lexical order using an advisory lock.
func (s *PostgresStore) EnsureSchemaFS(ctx context.Context, fsys fs.FS) error {
	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		return fmt.Errorf("read migrations fs: %w", err)
	}
	var files []string
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".sql") {
			files = append(files, entry.Name())
		}
	}
	sort.Strings(files)
	if len(files) == 0 {
		return nil
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("acquire migration connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, `SELECT pg_advisory_lock(72839104)`); err != nil {
		return fmt.Errorf("acquire migration advisory lock: %w", err)
	}
	defer func() { _, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(72839104)`) }()

	if _, err := conn.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)`); err != nil {
		return fmt.Errorf("create schema_migrations table: %w", err)
	}

	for _, name := range files {
		var already bool
		if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = $1)`, name).Scan(&already); err != nil {
			return fmt.Errorf("check migration %s: %w", name, err)
		}
		if already {
			continue
		}
		rawSQL, err := fs.ReadFile(fsys, name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		if _, err := conn.Exec(ctx, string(rawSQL)); err != nil {
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
		if _, err := conn.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING`, name); err != nil {
			return fmt.Errorf("record migration %s: %w", name, err)
		}
	}
	return nil
}

func (s *PostgresStore) CreateUser(ctx context.Context, user models.UserProfile) error {
	if !isValidUUID(user.ID) {
		user.ID = uuid.NewString()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if user.AuthProvider == "" {
		user.AuthProvider = "local"
	}
	var googleSub any
	if user.GoogleSub != "" {
		googleSub = user.GoogleSub
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO profiles (id, username, email, password_hash, display_name, avatar_url, role, google_sub, auth_provider)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		user.ID, user.Username, strings.ToLower(strings.TrimSpace(user.Email)), user.PasswordHash, user.DisplayName, user.AvatarURL, user.Role, googleSub, user.AuthProvider,
	)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") || strings.Contains(err.Error(), "23505") {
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
		SELECT id::text, username, email, password_hash, display_name, avatar_url, COALESCE(bio, ''), role, COALESCE(google_sub, ''), COALESCE(auth_provider, 'local'), created_at
		FROM profiles WHERE LOWER(email) = LOWER($1)`, strings.TrimSpace(email),
	).Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Bio, &u.Role, &u.GoogleSub, &u.AuthProvider, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *PostgresStore) GetUserByID(ctx context.Context, id string) (*models.UserProfile, error) {
	if !isValidUUID(id) {
		return nil, ErrNotFound
	}
	var u models.UserProfile
	err := s.pool.QueryRow(ctx, `
		SELECT id::text, username, email, password_hash, display_name, avatar_url, COALESCE(bio, ''), role, COALESCE(google_sub, ''), COALESCE(auth_provider, 'local'), created_at
		FROM profiles WHERE id = $1::uuid`, id,
	).Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Bio, &u.Role, &u.GoogleSub, &u.AuthProvider, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *PostgresStore) GetUserByGoogleSub(ctx context.Context, googleSub string) (*models.UserProfile, error) {
	var u models.UserProfile
	err := s.pool.QueryRow(ctx, `
		SELECT id::text, username, email, password_hash, display_name, avatar_url, COALESCE(bio, ''), role, COALESCE(google_sub, ''), COALESCE(auth_provider, 'local'), created_at
		FROM profiles WHERE google_sub = $1`, strings.TrimSpace(googleSub),
	).Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Bio, &u.Role, &u.GoogleSub, &u.AuthProvider, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

func (s *PostgresStore) LinkGoogleAccount(ctx context.Context, userID, googleSub, avatarURL, displayName string) (*models.UserProfile, error) {
	if !isValidUUID(userID) {
		return nil, ErrNotFound
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var curSub string
	if err := tx.QueryRow(ctx, `SELECT COALESCE(google_sub, '') FROM profiles WHERE id = $1::uuid`, userID).Scan(&curSub); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if curSub != "" && curSub != googleSub {
		return nil, ErrConflict
	}

	_, err = tx.Exec(ctx, `
		UPDATE profiles SET
			google_sub = $2,
			auth_provider = CASE WHEN auth_provider = 'local' THEN 'google+local' ELSE auth_provider END,
			avatar_url = CASE WHEN avatar_url = '' AND $3 <> '' THEN $3 ELSE avatar_url END,
			display_name = CASE WHEN display_name = '' AND $4 <> '' THEN $4 ELSE display_name END,
			updated_at = NOW()
		WHERE id = $1::uuid`, userID, googleSub, avatarURL, displayName)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return s.GetUserByID(ctx, userID)
}

func (s *PostgresStore) GetUserPreferences(ctx context.Context, userID string) (*models.UserPreferences, error) {
	defaultPrefs := &models.UserPreferences{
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
		HistoryPaused:            false,
	}
	if !isValidUUID(userID) {
		return defaultPrefs, nil
	}
	var p models.UserPreferences
	err := s.pool.QueryRow(ctx, `
		SELECT user_id::text, theme, COALESCE(preferred_categories, '{}'), COALESCE(preferred_sources, '{}'),
			ai_personalization_enabled, autoplay_enabled,
			COALESCE(pip_enabled, TRUE), COALESCE(NULLIF(default_quality, ''), 'auto'), COALESCE(NULLIF(download_quality, ''), '720p'),
			COALESCE(data_saver_enabled, FALSE), COALESCE(NULLIF(language, ''), 'en'),
			COALESCE(privacy_public_playlists, TRUE), COALESCE(privacy_show_subscriptions, TRUE),
			COALESCE(notify_comments, TRUE), COALESCE(notify_subscriptions, TRUE), COALESCE(notify_uploads, TRUE),
			COALESCE(history_paused, FALSE)
		FROM user_preferences WHERE user_id = $1::uuid`, userID,
	).Scan(
		&p.UserID, &p.Theme, &p.PreferredCategories, &p.PreferredSources,
		&p.AIPersonalizationEnable, &p.AutoplayEnabled,
		&p.PictureInPictureEnabled, &p.DefaultPlaybackQuality, &p.DownloadQuality,
		&p.DataSaverEnabled, &p.Language,
		&p.PrivacyPublicPlaylists, &p.PrivacyShowSubscriptions,
		&p.NotifyComments, &p.NotifySubscriptions, &p.NotifyUploads,
		&p.HistoryPaused,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return defaultPrefs, nil
	}
	return &p, err
}

func (s *PostgresStore) SaveUserPreferences(ctx context.Context, prefs models.UserPreferences) error {
	if !isValidUUID(prefs.UserID) {
		return ErrNotFound
	}
	cats := prefs.PreferredCategories
	if cats == nil {
		cats = []string{}
	}
	srcs := prefs.PreferredSources
	if srcs == nil {
		srcs = []string{"youtube"}
	}
	defQ := strings.TrimSpace(prefs.DefaultPlaybackQuality)
	if defQ == "" {
		defQ = "auto"
	}
	dlQ := strings.TrimSpace(prefs.DownloadQuality)
	if dlQ == "" {
		dlQ = "720p"
	}
	lang := strings.TrimSpace(prefs.Language)
	if lang != "en" {
		lang = "en"
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_preferences (
			user_id, theme, preferred_categories, preferred_sources, ai_personalization_enabled, autoplay_enabled,
			pip_enabled, default_quality, download_quality, data_saver_enabled, language,
			privacy_public_playlists, privacy_show_subscriptions, notify_comments, notify_subscriptions, notify_uploads, history_paused, updated_at
		)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NOW())
		ON CONFLICT (user_id) DO UPDATE SET
			theme = EXCLUDED.theme,
			preferred_categories = EXCLUDED.preferred_categories,
			preferred_sources = EXCLUDED.preferred_sources,
			ai_personalization_enabled = EXCLUDED.ai_personalization_enabled,
			autoplay_enabled = EXCLUDED.autoplay_enabled,
			pip_enabled = EXCLUDED.pip_enabled,
			default_quality = EXCLUDED.default_quality,
			download_quality = EXCLUDED.download_quality,
			data_saver_enabled = EXCLUDED.data_saver_enabled,
			language = EXCLUDED.language,
			privacy_public_playlists = EXCLUDED.privacy_public_playlists,
			privacy_show_subscriptions = EXCLUDED.privacy_show_subscriptions,
			notify_comments = EXCLUDED.notify_comments,
			notify_subscriptions = EXCLUDED.notify_subscriptions,
			notify_uploads = EXCLUDED.notify_uploads,
			history_paused = EXCLUDED.history_paused,
			updated_at = NOW()`,
		prefs.UserID, prefs.Theme, cats, srcs, prefs.AIPersonalizationEnable, prefs.AutoplayEnabled,
		prefs.PictureInPictureEnabled, defQ, dlQ, prefs.DataSaverEnabled, lang,
		prefs.PrivacyPublicPlaylists, prefs.PrivacyShowSubscriptions, prefs.NotifyComments, prefs.NotifySubscriptions, prefs.NotifyUploads, prefs.HistoryPaused,
	)
	return err
}

func (s *PostgresStore) SaveYouTubeConnection(ctx context.Context, conn models.YouTubeConnection) error {
	if !isValidUUID(conn.UserID) {
		return ErrNotFound
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO youtube_connections (user_id, channel_id, channel_title, channel_handle, description, thumbnail_url, subscriber_count, hidden_subscriber_count, view_count, video_count, uploads_playlist_id, likes_playlist_id, last_synced_at, scope, access_token, refresh_token, token_expiry, connected_at, updated_at)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), $13, $14, $15, $16, NOW(), NOW())
		ON CONFLICT (user_id) DO UPDATE SET
			channel_id = EXCLUDED.channel_id,
			channel_title = EXCLUDED.channel_title,
			channel_handle = EXCLUDED.channel_handle,
			description = EXCLUDED.description,
			thumbnail_url = EXCLUDED.thumbnail_url,
			subscriber_count = EXCLUDED.subscriber_count,
			hidden_subscriber_count = EXCLUDED.hidden_subscriber_count,
			view_count = EXCLUDED.view_count,
			video_count = EXCLUDED.video_count,
			uploads_playlist_id = CASE WHEN EXCLUDED.uploads_playlist_id <> '' THEN EXCLUDED.uploads_playlist_id ELSE youtube_connections.uploads_playlist_id END,
			likes_playlist_id = CASE WHEN EXCLUDED.likes_playlist_id <> '' THEN EXCLUDED.likes_playlist_id ELSE youtube_connections.likes_playlist_id END,
			last_synced_at = NOW(),
			scope = CASE WHEN EXCLUDED.scope <> '' THEN EXCLUDED.scope ELSE youtube_connections.scope END,
			access_token = EXCLUDED.access_token,
			refresh_token = CASE WHEN EXCLUDED.refresh_token <> '' THEN EXCLUDED.refresh_token ELSE youtube_connections.refresh_token END,
			token_expiry = EXCLUDED.token_expiry,
			updated_at = NOW()`,
		conn.UserID, conn.ChannelID, conn.ChannelTitle, conn.ChannelHandle, conn.Description, conn.ThumbnailURL,
		conn.SubscriberCount, conn.HiddenSubscriberCount, conn.ViewCount, conn.VideoCount, conn.UploadsPlaylistID, conn.LikesPlaylistID, conn.Scope, conn.AccessToken, conn.RefreshToken, conn.TokenExpiry,
	)
	return err
}

func (s *PostgresStore) GetYouTubeConnection(ctx context.Context, userID string) (*models.YouTubeConnection, error) {
	if !isValidUUID(userID) {
		return nil, ErrNotFound
	}
	var c models.YouTubeConnection
	var expiry *time.Time
	var lastSynced *time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT user_id::text, channel_id, channel_title, channel_handle, description, thumbnail_url, subscriber_count, COALESCE(hidden_subscriber_count, FALSE), COALESCE(view_count, 0), video_count, COALESCE(uploads_playlist_id, ''), COALESCE(likes_playlist_id, ''), last_synced_at, scope, connected_at, access_token, refresh_token, token_expiry
		FROM youtube_connections WHERE user_id = $1::uuid`, userID,
	).Scan(&c.UserID, &c.ChannelID, &c.ChannelTitle, &c.ChannelHandle, &c.Description, &c.ThumbnailURL, &c.SubscriberCount, &c.HiddenSubscriberCount, &c.ViewCount, &c.VideoCount, &c.UploadsPlaylistID, &c.LikesPlaylistID, &lastSynced, &c.Scope, &c.ConnectedAt, &c.AccessToken, &c.RefreshToken, &expiry)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if expiry != nil {
		c.TokenExpiry = *expiry
	}
	c.LastSyncedAt = lastSynced
	return &c, err
}

func (s *PostgresStore) DeleteYouTubeConnection(ctx context.Context, userID string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM youtube_connections WHERE user_id = $1::uuid`, userID)
	return err
}

func (s *PostgresStore) SaveSourceHealth(ctx context.Context, h models.SourceHealth) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO source_sync_status (source_type, healthy, item_count, last_sync_at, last_error)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (source_type) DO UPDATE SET
			healthy = EXCLUDED.healthy,
			item_count = EXCLUDED.item_count,
			last_sync_at = EXCLUDED.last_sync_at,
			last_error = EXCLUDED.last_error`,
		string(h.Source), h.Healthy, h.ItemCount, h.LastSyncAt, h.LastError,
	)
	return err
}

func (s *PostgresStore) ListSourceHealth(ctx context.Context) ([]models.SourceHealth, error) {
	rows, err := s.pool.Query(ctx, `SELECT source_type, healthy, item_count, last_sync_at, last_error FROM source_sync_status ORDER BY source_type ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.SourceHealth
	for rows.Next() {
		var h models.SourceHealth
		var st string
		if rows.Scan(&st, &h.Healthy, &h.ItemCount, &h.LastSyncAt, &h.LastError) == nil {
			h.Source = models.SourceType(st)
			h.Enabled = true
			out = append(out, h)
		}
	}
	return out, rows.Err()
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
	if ch.OwnerUserID != "" && isValidUUID(ch.OwnerUserID) {
		owner = ch.OwnerUserID
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO channels (id, owner_user_id, source_type, source_id, name, handle, description, avatar_url, banner_url, subscribers_count, hidden_subscriber_count, view_count, videos_count)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		ON CONFLICT (id) DO UPDATE SET
			name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE channels.name END,
			handle = CASE WHEN EXCLUDED.handle <> '' THEN EXCLUDED.handle ELSE channels.handle END,
			description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE channels.description END,
			avatar_url = CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE channels.avatar_url END,
			banner_url = CASE WHEN EXCLUDED.banner_url <> '' THEN EXCLUDED.banner_url ELSE channels.banner_url END,
			subscribers_count = CASE WHEN EXCLUDED.hidden_subscriber_count THEN 0 WHEN EXCLUDED.subscribers_count > 0 THEN EXCLUDED.subscribers_count ELSE channels.subscribers_count END,
			hidden_subscriber_count = EXCLUDED.hidden_subscriber_count OR channels.hidden_subscriber_count,
			view_count = CASE WHEN EXCLUDED.view_count > 0 THEN EXCLUDED.view_count ELSE channels.view_count END,
			videos_count = CASE WHEN EXCLUDED.videos_count > 0 THEN EXCLUDED.videos_count ELSE channels.videos_count END,
			updated_at = NOW()`,
		ch.ID, owner, string(ch.SourceType), ch.SourceID, ch.Name, ch.Handle, ch.Description, ch.AvatarURL, ch.BannerURL, ch.SubscribersCount, ch.HiddenSubscriberCount, ch.ViewCount, ch.VideosCount,
	)
	return err
}

func (s *PostgresStore) GetChannel(ctx context.Context, id string, userID string) (*models.Channel, error) {
	var ch models.Channel
	var st string
	err := s.pool.QueryRow(ctx, `
		SELECT id, COALESCE(owner_user_id::text, ''), source_type, source_id, name, handle, description, avatar_url, banner_url, subscribers_count, COALESCE(hidden_subscriber_count, FALSE), COALESCE(view_count, 0), videos_count
		FROM channels WHERE id = $1`, id,
	).Scan(&ch.ID, &ch.OwnerUserID, &st, &ch.SourceID, &ch.Name, &ch.Handle, &ch.Description, &ch.AvatarURL, &ch.BannerURL, &ch.SubscribersCount, &ch.HiddenSubscriberCount, &ch.ViewCount, &ch.VideosCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	ch.SourceType = models.SourceType(st)
	if isValidUUID(userID) {
		_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2)`, userID, id).Scan(&ch.SubscribedByMe)
	}
	chRows, chErr := s.pool.Query(ctx, videoSelectBase+`
		WHERE v.channel_id = $1 AND v.status = 'ready' AND (v.is_public = TRUE OR ($2 <> '' AND v.owner_user_id::text = $2))
		ORDER BY v.published_at DESC
		LIMIT 200`, id, userID)
	if chErr == nil {
		for chRows.Next() {
			if v, scanErr := scanVideoRow(chRows); scanErr == nil {
				ch.Videos = append(ch.Videos, v)
			}
		}
		chRows.Close()
		s.decoratePostgresVideosBatch(ctx, ch.Videos, userID)
	}
	if ch.SourceType == models.SourceOwn || ch.VideosCount == 0 {
		ch.VideosCount = int64(len(ch.Videos))
	}

	if isValidUUID(ch.OwnerUserID) {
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
	if !isValidUUID(userID) {
		return false, 0, ErrForbidden
	}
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
	if !isValidUUID(userID) {
		return []models.Channel{}, []models.Video{}, nil
	}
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
	for rows.Next() {
		var c models.Channel
		var st string
		if err := rows.Scan(&c.ID, &st, &c.SourceID, &c.Name, &c.Handle, &c.Description, &c.AvatarURL, &c.BannerURL, &c.SubscribersCount, &c.VideosCount); err == nil {
			c.SourceType = models.SourceType(st)
			c.SubscribedByMe = true
			channels = append(channels, c)
		}
	}
	rows.Close()

	subRows, subErr := s.pool.Query(ctx, videoSelectBase+`
		JOIN subscriptions s ON s.channel_id = v.channel_id
		WHERE s.user_id = $1::uuid AND v.status = 'ready' AND (v.is_public = TRUE OR v.owner_user_id = $1::uuid)
		ORDER BY v.published_at DESC
		LIMIT 150`, userID)
	if subErr != nil {
		return channels, nil, subErr
	}
	var videos []models.Video
	for subRows.Next() {
		if v, scanErr := scanVideoRow(subRows); scanErr == nil {
			videos = append(videos, v)
		}
	}
	subRows.Close()
	s.decoratePostgresVideosBatch(ctx, videos, userID)
	return channels, videos, subRows.Err()
}

func (s *PostgresStore) UpsertVideo(ctx context.Context, v models.Video) error {
	if v.ChannelID == "" {
		v.ChannelID = "unknown_channel"
	}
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

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var owner any
	if isValidUUID(v.OwnerUserID) {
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
	metaJSON := []byte("{}")
	if v.MediaMetadata != nil {
		if b, mErr := json.Marshal(v.MediaMetadata); mErr == nil {
			metaJSON = b
		}
	}
	playbackMethod := v.PlaybackMethod
	if playbackMethod == "" {
		if v.SourceType == models.SourceYouTube {
			playbackMethod = "youtube_iframe"
		} else {
			playbackMethod = "html5"
		}
	}
	avail := v.AvailabilityStatus
	if avail == "" {
		avail = "available"
	}
	status := v.Status
	if status == "" {
		status = "ready"
	}
	pubAt := v.PublishedAt
	if pubAt.IsZero() {
		pubAt = time.Now().UTC()
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO videos (id, owner_user_id, channel_id, category_id, source_type, source_id, title, description, thumbnail_url, duration_seconds, views_count, likes_count, is_short, is_public, downloadable, status, transcript, tags, published_at, source_url, license, license_url, attribution, playback_method, availability_status, media_metadata)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26::jsonb)
		ON CONFLICT (id) DO UPDATE SET
			title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE videos.title END,
			description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE videos.description END,
			thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE videos.thumbnail_url END,
			duration_seconds = GREATEST(videos.duration_seconds, EXCLUDED.duration_seconds),
			views_count = GREATEST(videos.views_count, EXCLUDED.views_count),
			is_public = EXCLUDED.is_public,
			status = EXCLUDED.status,
			source_url = CASE WHEN EXCLUDED.source_url <> '' THEN EXCLUDED.source_url ELSE videos.source_url END,
			license = CASE WHEN EXCLUDED.license <> '' THEN EXCLUDED.license ELSE videos.license END,
			license_url = CASE WHEN EXCLUDED.license_url <> '' THEN EXCLUDED.license_url ELSE videos.license_url END,
			attribution = CASE WHEN EXCLUDED.attribution <> '' THEN EXCLUDED.attribution ELSE videos.attribution END,
			playback_method = EXCLUDED.playback_method,
			availability_status = EXCLUDED.availability_status,
			media_metadata = CASE WHEN EXCLUDED.media_metadata <> '{}'::jsonb THEN EXCLUDED.media_metadata ELSE videos.media_metadata END,
			updated_at = NOW()`,
		v.ID, owner, v.ChannelID, catID, string(v.SourceType), v.SourceID, v.Title, v.Description, v.ThumbnailURL, v.DurationSeconds, v.ViewsCount, v.LikesCount, v.IsShort, v.IsPublic, v.Downloadable, status, v.Transcript, tags, pubAt,
		v.SourceURL, v.License, v.LicenseURL, v.Attribution, playbackMethod, avail, string(metaJSON),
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
		v.duration_seconds, v.views_count, v.likes_count, COALESCE(v.dislikes_count, 0), v.is_short, v.is_public, v.downloadable, v.status, v.transcript,
		COALESCE(v.tags, '{}'), v.published_at, COALESCE(vs.hls_path, ''), COALESCE(vs.mp4_path, ''), COALESCE(vs.captions_path, ''),
		COALESCE(v.source_url, ''), COALESCE(v.license, ''), COALESCE(v.license_url, ''), COALESCE(v.attribution, ''),
		COALESCE(v.playback_method, 'html5'), COALESCE(v.availability_status, 'available'), COALESCE(v.media_metadata::text, '{}')
	FROM videos v
	JOIN channels c ON c.id = v.channel_id
	LEFT JOIN video_categories vc ON vc.id = v.category_id
	LEFT JOIN video_sources vs ON vs.video_id = v.id
`

func scanVideoRow(scanner interface{ Scan(dest ...any) error }) (models.Video, error) {
	var v models.Video
	var st string
	var metaStr string
	err := scanner.Scan(
		&v.ID, &v.OwnerUserID, &v.ChannelID, &v.ChannelName, &v.ChannelAvatar, &v.ChannelHandle, &v.SubscribersCount,
		&v.Category, &st, &v.SourceID, &v.Title, &v.Description, &v.ThumbnailURL,
		&v.DurationSeconds, &v.ViewsCount, &v.LikesCount, &v.DislikesCount, &v.IsShort, &v.IsPublic, &v.Downloadable, &v.Status, &v.Transcript,
		&v.Tags, &v.PublishedAt, &v.HLSURL, &v.MP4URL, &v.CaptionsURL,
		&v.SourceURL, &v.License, &v.LicenseURL, &v.Attribution, &v.PlaybackMethod, &v.AvailabilityStatus, &metaStr,
	)
	if err != nil {
		return v, err
	}
	v.SourceType = models.SourceType(st)
	v.StreamURL = v.MP4URL
	if v.Tags == nil {
		v.Tags = []string{}
	}
	if v.SourceType == models.SourceYouTube && v.SourceID != "" {
		if v.EmbedURL == "" {
			v.EmbedURL = "https://www.youtube.com/embed/" + v.SourceID
		}
		if v.PlaybackMethod == "" {
			v.PlaybackMethod = "youtube_iframe"
		}
	}
	if metaStr != "" && metaStr != "{}" {
		var mm models.MediaMetadata
		if json.Unmarshal([]byte(metaStr), &mm) == nil {
			v.MediaMetadata = &mm
		}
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
	s.decoratePostgresVideosBatch(ctx, out, userID)
	return out, nil
}

func (s *PostgresStore) ListUserVideos(ctx context.Context, userID string) ([]models.Video, error) {
	if !isValidUUID(userID) {
		return []models.Video{}, nil
	}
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
	s.decoratePostgresVideosBatch(ctx, out, userID)
	return out, rows.Err()
}

func (s *PostgresStore) ToggleLike(ctx context.Context, userID, videoID string) (bool, int64, error) {
	if !isValidUUID(userID) {
		return false, 0, ErrForbidden
	}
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
		dtag, _ := tx.Exec(ctx, `DELETE FROM video_reactions WHERE user_id = $1::uuid AND video_id = $2 AND reaction = 'dislike'`, userID, videoID)
		if dtag.RowsAffected() > 0 {
			_, _ = tx.Exec(ctx, `UPDATE videos SET dislikes_count = GREATEST(0, dislikes_count - 1) WHERE id = $1`, videoID)
		}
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

func (s *PostgresStore) ListLikedVideos(ctx context.Context, userID string) ([]models.Video, error) {
	if !isValidUUID(userID) {
		return []models.Video{}, nil
	}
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
	s.decoratePostgresVideosBatch(ctx, out, userID)
	return out, rows.Err()
}

func (s *PostgresStore) ListComments(ctx context.Context, videoID, userID string) ([]models.Comment, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id::text, c.video_id, COALESCE(c.parent_id::text, ''), c.user_id::text, p.display_name, p.avatar_url,
			c.content, c.likes_count, COALESCE(c.reported_count, 0), c.created_at, COALESCE(c.updated_at, c.created_at),
			($2 <> '' AND EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id::text = $2))
		FROM comments c
		JOIN profiles p ON p.id = c.user_id
		WHERE c.video_id = $1
		ORDER BY c.created_at DESC`, videoID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Comment
	for rows.Next() {
		var c models.Comment
		if rows.Scan(&c.ID, &c.VideoID, &c.ParentID, &c.UserID, &c.AuthorName, &c.AuthorAvatar, &c.Content, &c.LikesCount, &c.ReportedCount, &c.CreatedAt, &c.UpdatedAt, &c.LikedByMe) == nil {
			out = append(out, c)
		}
	}
	return out, rows.Err()
}

func (s *PostgresStore) AddComment(ctx context.Context, c models.Comment) error {
	if !isValidUUID(c.UserID) {
		return ErrForbidden
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO comments (id, video_id, parent_id, user_id, content)
		VALUES ($1::uuid, $2, NULLIF($3, '')::uuid, $4::uuid, $5)`, c.ID, c.VideoID, c.ParentID, c.UserID, c.Content)
	return err
}

func (s *PostgresStore) RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error {
	return s.RecordWatchHistoryWithStats(ctx, userID, videoID, positionSec, 0, 0, completed)
}

func (s *PostgresStore) RecordWatchHistoryWithStats(ctx context.Context, userID, videoID string, positionSec, watchedDurationSec, durationSec int, completed bool) error {
	if !isValidUUID(userID) || strings.TrimSpace(videoID) == "" {
		return nil
	}
	if prefs, pErr := s.GetUserPreferences(ctx, userID); pErr == nil && prefs != nil && prefs.HistoryPaused {
		return nil
	}
	if positionSec < 0 {
		positionSec = 0
	}
	if watchedDurationSec < 0 {
		watchedDurationSec = 0
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var prevWatched, prevDur int
	var prevPct float64
	var prevCompleted bool
	var exists bool
	scanErr := tx.QueryRow(ctx, `
		SELECT COALESCE(watched_duration_seconds, 0), COALESCE(duration_seconds, 0), COALESCE(completion_percent, 0), COALESCE(completed, FALSE)
		FROM watch_history WHERE user_id = $1::uuid AND video_id = $2`, userID, videoID).
		Scan(&prevWatched, &prevDur, &prevPct, &prevCompleted)
	if scanErr == nil {
		exists = true
	} else if !errors.Is(scanErr, pgx.ErrNoRows) {
		return scanErr
	}

	effDur := durationSec
	if effDur <= 0 {
		effDur = prevDur
	}
	if effDur <= 0 {
		var dbDur int
		if tx.QueryRow(ctx, `SELECT COALESCE(duration_seconds, 0) FROM videos WHERE id = $1`, videoID).Scan(&dbDur) == nil && dbDur > 0 {
			effDur = dbDur
		}
	}
	totalWatched := prevWatched + watchedDurationSec
	if watchedDurationSec == 0 && positionSec > totalWatched {
		totalWatched = positionSec
	}
	pct := prevPct
	if effDur > 0 {
		best := positionSec
		if totalWatched > best && totalWatched <= effDur {
			best = totalWatched
		}
		calc := float64(best) * 100.0 / float64(effDur)
		if calc > 100 {
			calc = 100
		}
		if calc > pct {
			pct = calc
		}
	}
	finalCompleted := completed || prevCompleted || pct >= 90.0

	if _, err := tx.Exec(ctx, `
		INSERT INTO watch_history (user_id, video_id, position_seconds, watched_duration_seconds, duration_seconds, completion_percent, watch_count, completed, watched_at)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, 1, $7, NOW())
		ON CONFLICT (user_id, video_id) DO UPDATE SET
			position_seconds = EXCLUDED.position_seconds,
			watched_duration_seconds = GREATEST(watch_history.watched_duration_seconds, EXCLUDED.watched_duration_seconds),
			duration_seconds = GREATEST(watch_history.duration_seconds, EXCLUDED.duration_seconds),
			completion_percent = GREATEST(watch_history.completion_percent, EXCLUDED.completion_percent),
			completed = watch_history.completed OR EXCLUDED.completed,
			watched_at = NOW()`,
		userID, videoID, positionSec, totalWatched, effDur, pct, finalCompleted); err != nil {
		return err
	}
	if !exists {
		_, _ = tx.Exec(ctx, `UPDATE videos SET views_count = views_count + 1 WHERE id = $1`, videoID)
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) ListWatchHistory(ctx context.Context, userID string) ([]models.Video, error) {
	if !isValidUUID(userID) {
		return []models.Video{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT v.id, COALESCE(v.owner_user_id::text, ''), v.channel_id, c.name, c.avatar_url, c.handle, c.subscribers_count,
			COALESCE(vc.name, ''), v.source_type, v.source_id, v.title, v.description, v.thumbnail_url,
			v.duration_seconds, v.views_count, v.likes_count, COALESCE(v.dislikes_count, 0), v.is_short, v.is_public, v.downloadable, v.status, v.transcript,
			COALESCE(v.tags, '{}'), v.published_at, COALESCE(vs.hls_path, ''), COALESCE(vs.mp4_path, ''), COALESCE(vs.captions_path, ''),
			COALESCE(v.source_url, ''), COALESCE(v.license, ''), COALESCE(v.license_url, ''), COALESCE(v.attribution, ''),
			COALESCE(v.playback_method, 'html5'), COALESCE(v.availability_status, 'available'), COALESCE(v.media_metadata::text, '{}'),
			wh.position_seconds, COALESCE(wh.watched_duration_seconds, 0), COALESCE(wh.duration_seconds, 0), COALESCE(wh.completion_percent, 0), COALESCE(wh.completed, FALSE), wh.watched_at
		FROM watch_history wh
		JOIN videos v ON v.id = wh.video_id
		JOIN channels c ON c.id = v.channel_id
		LEFT JOIN video_categories vc ON vc.id = v.category_id
		LEFT JOIN video_sources vs ON vs.video_id = v.id
		WHERE wh.user_id = $1::uuid AND (v.is_public = TRUE OR v.owner_user_id = $1::uuid)
		ORDER BY wh.watched_at DESC
		LIMIT 100`, userID)
	if err != nil {
		return nil, err
	}
	var out []models.Video
	for rows.Next() {
		var v models.Video
		var st, metaStr string
		var pos, watchedDur, histDur int
		var pct float64
		var completed bool
		var watchedAt time.Time
		if err := rows.Scan(
			&v.ID, &v.OwnerUserID, &v.ChannelID, &v.ChannelName, &v.ChannelAvatar, &v.ChannelHandle, &v.SubscribersCount,
			&v.Category, &st, &v.SourceID, &v.Title, &v.Description, &v.ThumbnailURL,
			&v.DurationSeconds, &v.ViewsCount, &v.LikesCount, &v.DislikesCount, &v.IsShort, &v.IsPublic, &v.Downloadable, &v.Status, &v.Transcript,
			&v.Tags, &v.PublishedAt, &v.HLSURL, &v.MP4URL, &v.CaptionsURL,
			&v.SourceURL, &v.License, &v.LicenseURL, &v.Attribution, &v.PlaybackMethod, &v.AvailabilityStatus, &metaStr,
			&pos, &watchedDur, &histDur, &pct, &completed, &watchedAt,
		); err == nil {
			v.SourceType = models.SourceType(st)
			v.StreamURL = v.MP4URL
			if v.Tags == nil {
				v.Tags = []string{}
			}
			if v.DurationSeconds <= 0 && histDur > 0 {
				v.DurationSeconds = histDur
			}
			if v.SourceType == models.SourceYouTube && v.SourceID != "" {
				if v.EmbedURL == "" {
					v.EmbedURL = "https://www.youtube.com/embed/" + v.SourceID
				}
				if v.PlaybackMethod == "" {
					v.PlaybackMethod = "youtube_iframe"
				}
			}
			if metaStr != "" && metaStr != "{}" {
				var mm models.MediaMetadata
				if json.Unmarshal([]byte(metaStr), &mm) == nil {
					v.MediaMetadata = &mm
				}
			}
			v.WatchProgressSeconds = pos
			v.WatchDurationSeconds = watchedDur
			v.CompletionPercent = pct
			v.Completed = completed
			wat := watchedAt
			v.WatchedAt = &wat
			out = append(out, v)
		}
	}
	rows.Close()
	s.decoratePostgresVideosBatch(ctx, out, userID)
	return out, rows.Err()
}

func (s *PostgresStore) DeleteWatchHistoryItem(ctx context.Context, userID, videoID string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM watch_history WHERE user_id=$1::uuid AND video_id=$2`, userID, videoID)
	return err
}

func (s *PostgresStore) ClearWatchHistory(ctx context.Context, userID string) error {
	if !isValidUUID(userID) {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM watch_history WHERE user_id = $1::uuid`, userID)
	return err
}

func (s *PostgresStore) ToggleWatchLater(ctx context.Context, userID, videoID string) (bool, error) {
	if !isValidUUID(userID) {
		return false, ErrForbidden
	}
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

func (s *PostgresStore) ListWatchLater(ctx context.Context, userID string) ([]models.Video, error) {
	if !isValidUUID(userID) {
		return []models.Video{}, nil
	}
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
	s.decoratePostgresVideosBatch(ctx, out, userID)
	return out, rows.Err()
}

func (s *PostgresStore) CreatePlaylist(ctx context.Context, pl models.Playlist) (*models.Playlist, error) {
	if !isValidUUID(pl.UserID) {
		return nil, ErrForbidden
	}
	if !isValidUUID(pl.ID) {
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
	if !isValidUUID(userID) {
		return []models.Playlist{}, nil
	}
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

func (s *PostgresStore) GetPlaylist(ctx context.Context, playlistID string) (*models.Playlist, error) {
	if !isValidUUID(playlistID) {
		return nil, ErrNotFound
	}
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
	if !isValidUUID(userID) || !isValidUUID(playlistID) {
		return ErrNotFound
	}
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
	if !isValidUUID(userID) || !isValidUUID(playlistID) {
		return ErrNotFound
	}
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
	if !isValidUUID(state.HostUserID) {
		return ErrForbidden
	}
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
	if !isValidUUID(userID) {
		return
	}
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM liked_videos WHERE user_id = $1::uuid AND video_id = $2)`, userID, v.ID).Scan(&v.LikedByMe)
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM video_reactions WHERE user_id = $1::uuid AND video_id = $2 AND reaction = 'dislike')`, userID, v.ID).Scan(&v.DislikedByMe)
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM watch_later WHERE user_id = $1::uuid AND video_id = $2)`, userID, v.ID).Scan(&v.InWatchLater)
	_ = s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM subscriptions WHERE user_id = $1::uuid AND channel_id = $2)`, userID, v.ChannelID).Scan(&v.SubscribedToChannel)
	var pos, watchedDur int
	var pct float64
	var completed bool
	var watchedAt time.Time
	if s.pool.QueryRow(ctx, `
		SELECT COALESCE(position_seconds, 0), COALESCE(watched_duration_seconds, 0), COALESCE(completion_percent, 0), COALESCE(completed, FALSE), watched_at
		FROM watch_history WHERE user_id = $1::uuid AND video_id = $2`, userID, v.ID).
		Scan(&pos, &watchedDur, &pct, &completed, &watchedAt) == nil {
		v.WatchProgressSeconds = pos
		v.WatchDurationSeconds = watchedDur
		v.CompletionPercent = pct
		v.Completed = completed
		wat := watchedAt
		v.WatchedAt = &wat
	}
}

func (s *PostgresStore) decoratePostgresVideosBatch(ctx context.Context, videos []models.Video, userID string) {
	if !isValidUUID(userID) || len(videos) == 0 {
		return
	}
	videoIDs := make([]string, 0, len(videos))
	chanSet := make(map[string]struct{}, len(videos))
	channelIDs := make([]string, 0, len(videos))
	for _, v := range videos {
		videoIDs = append(videoIDs, v.ID)
		if v.ChannelID != "" {
			if _, ok := chanSet[v.ChannelID]; !ok {
				chanSet[v.ChannelID] = struct{}{}
				channelIDs = append(channelIDs, v.ChannelID)
			}
		}
	}

	liked := make(map[string]bool)
	if rows, err := s.pool.Query(ctx, `SELECT video_id FROM liked_videos WHERE user_id = $1::uuid AND video_id = ANY($2::text[])`, userID, videoIDs); err == nil {
		for rows.Next() {
			var vid string
			if rows.Scan(&vid) == nil {
				liked[vid] = true
			}
		}
		rows.Close()
	}

	disliked := make(map[string]bool)
	if rows, err := s.pool.Query(ctx, `SELECT video_id FROM video_reactions WHERE user_id = $1::uuid AND reaction = 'dislike' AND video_id = ANY($2::text[])`, userID, videoIDs); err == nil {
		for rows.Next() {
			var vid string
			if rows.Scan(&vid) == nil {
				disliked[vid] = true
			}
		}
		rows.Close()
	}

	watchLater := make(map[string]bool)
	if rows, err := s.pool.Query(ctx, `SELECT video_id FROM watch_later WHERE user_id = $1::uuid AND video_id = ANY($2::text[])`, userID, videoIDs); err == nil {
		for rows.Next() {
			var vid string
			if rows.Scan(&vid) == nil {
				watchLater[vid] = true
			}
		}
		rows.Close()
	}

	subscribed := make(map[string]bool)
	if len(channelIDs) > 0 {
		if rows, err := s.pool.Query(ctx, `SELECT channel_id FROM subscriptions WHERE user_id = $1::uuid AND channel_id = ANY($2::text[])`, userID, channelIDs); err == nil {
			for rows.Next() {
				var cid string
				if rows.Scan(&cid) == nil {
					subscribed[cid] = true
				}
			}
			rows.Close()
		}
	}

	type histMeta struct {
		pos       int
		watched   int
		pct       float64
		completed bool
		at        time.Time
	}
	progress := make(map[string]histMeta)
	if rows, err := s.pool.Query(ctx, `
		SELECT video_id, COALESCE(position_seconds, 0), COALESCE(watched_duration_seconds, 0), COALESCE(completion_percent, 0), COALESCE(completed, FALSE), watched_at
		FROM watch_history WHERE user_id = $1::uuid AND video_id = ANY($2::text[])`, userID, videoIDs); err == nil {
		for rows.Next() {
			var vid string
			var hm histMeta
			if rows.Scan(&vid, &hm.pos, &hm.watched, &hm.pct, &hm.completed, &hm.at) == nil {
				progress[vid] = hm
			}
		}
		rows.Close()
	}

	for i := range videos {
		v := &videos[i]
		v.LikedByMe = liked[v.ID]
		v.DislikedByMe = disliked[v.ID]
		v.InWatchLater = watchLater[v.ID]
		v.SubscribedToChannel = subscribed[v.ChannelID]
		if hm, ok := progress[v.ID]; ok {
			v.WatchProgressSeconds = hm.pos
			v.WatchDurationSeconds = hm.watched
			v.CompletionPercent = hm.pct
			v.Completed = hm.completed
			wat := hm.at
			v.WatchedAt = &wat
		}
	}
}

func (s *PostgresStore) SaveFeedback(ctx context.Context, fb models.FeedbackItem) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_feedback (id, user_id, category, message, app_version, platform, created_at)
		VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)`,
		fb.ID, fb.UserID, fb.Category, fb.Message, fb.AppVersion, fb.Platform, fb.CreatedAt,
	)
	return err
}
