package state

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/migrations"
)

// PostgresStore persists users, watch history, imported Takeout history,
// permanent per-account Takeout import status, resumable import jobs, and the
// video metadata recovery cache in Supabase PostgreSQL / PostgreSQL.
// It embeds *EphemeralStore for transient catalogue / in-memory discovery caches.
type PostgresStore struct {
	*EphemeralStore
	pool *pgxpool.Pool
}

// NewPostgresStore connects to PostgreSQL, verifies connectivity, and runs safe idempotent migrations.
func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(strings.TrimSpace(databaseURL))
	if err != nil {
		return nil, fmt.Errorf("invalid DATABASE_URL: %w", err)
	}
	// Compatible with Supabase transaction pooler (PgBouncer port 6543) as well as direct connections (5432)
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	cfg.MaxConns = 12
	cfg.MinConns = 1
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.HealthCheckPeriod = 30 * time.Second

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("failed creating postgres pool: %w", err)
	}
	pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("failed pinging postgres: %w", err)
	}

	ps := &PostgresStore{
		EphemeralStore: NewEphemeralStore(),
		pool:           pool,
	}
	if err := ps.runMigrations(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("failed running postgres migrations: %w", err)
	}
	return ps, nil
}

func (p *PostgresStore) runMigrations(ctx context.Context) error {
	migCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for _, script := range []string{
		migrations.HistoryAndDownloadsSQL,
		migrations.TakeoutPermanentStorageSQL,
	} {
		if _, err := p.pool.Exec(migCtx, script); err != nil {
			// Ignore duplicate-policy races when multiple instances boot simultaneously
			if strings.Contains(strings.ToLower(err.Error()), "already exists") {
				continue
			}
			return err
		}
	}
	return nil
}

func (p *PostgresStore) Close() {
	if p.pool != nil {
		p.pool.Close()
	}
	p.EphemeralStore.Close()
}

func (p *PostgresStore) Ping(ctx context.Context) error {
	return p.pool.Ping(ctx)
}

func (p *PostgresStore) Pool() *pgxpool.Pool {
	return p.pool
}

// ==================== User Identity Persistence ====================

func (p *PostgresStore) CreateUser(ctx context.Context, user models.UserProfile) error {
	email := strings.ToLower(strings.TrimSpace(user.Email))
	var googleSub *string
	if strings.TrimSpace(user.GoogleSub) != "" {
		g := strings.TrimSpace(user.GoogleSub)
		googleSub = &g
	}
	_, err := p.pool.Exec(ctx, `
		insert into public.app_users (id, username, email, password_hash, display_name, avatar_url, bio, role, google_sub, auth_provider, created_at, updated_at)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
		on conflict (id) do nothing
	`, user.ID, user.Username, email, user.PasswordHash, user.DisplayName, user.AvatarURL, user.Bio, user.Role, googleSub, user.AuthProvider, nonZeroTime(user.CreatedAt))
	if err != nil {
		return err
	}
	_ = p.EphemeralStore.CreateUser(ctx, user)
	return nil
}

func (p *PostgresStore) GetUserByEmail(ctx context.Context, email string) (*models.UserProfile, error) {
	row := p.pool.QueryRow(ctx, `
		select id, username, email, password_hash, display_name, avatar_url, bio, role, coalesce(google_sub,''), auth_provider, created_at
		from public.app_users where lower(email) = lower($1)
	`, strings.TrimSpace(email))
	return scanUserRow(row)
}

func (p *PostgresStore) GetUserByID(ctx context.Context, id string) (*models.UserProfile, error) {
	row := p.pool.QueryRow(ctx, `
		select id, username, email, password_hash, display_name, avatar_url, bio, role, coalesce(google_sub,''), auth_provider, created_at
		from public.app_users where id = $1
	`, strings.TrimSpace(id))
	return scanUserRow(row)
}

func (p *PostgresStore) GetUserByGoogleSub(ctx context.Context, googleSub string) (*models.UserProfile, error) {
	row := p.pool.QueryRow(ctx, `
		select id, username, email, password_hash, display_name, avatar_url, bio, role, coalesce(google_sub,''), auth_provider, created_at
		from public.app_users where google_sub = $1
	`, strings.TrimSpace(googleSub))
	return scanUserRow(row)
}

func (p *PostgresStore) LinkGoogleAccount(ctx context.Context, userID, googleSub, avatarURL, displayName string) (*models.UserProfile, error) {
	_, err := p.pool.Exec(ctx, `
		update public.app_users
		set google_sub = $2,
		    avatar_url = case when avatar_url = '' then $3 else avatar_url end,
		    display_name = case when display_name = '' then $4 else display_name end,
		    auth_provider = 'google',
		    updated_at = now()
		where id = $1
	`, userID, strings.TrimSpace(googleSub), strings.TrimSpace(avatarURL), strings.TrimSpace(displayName))
	if err != nil {
		return nil, err
	}
	return p.GetUserByID(ctx, userID)
}

func (p *PostgresStore) UpdateUserProfile(ctx context.Context, userID, displayName, username, avatarURL, bio string) (*models.UserProfile, error) {
	_, err := p.pool.Exec(ctx, `
		update public.app_users
		set display_name = case when $2 <> '' then $2 else display_name end,
		    username = case when $3 <> '' then $3 else username end,
		    avatar_url = case when $4 <> '' then $4 else avatar_url end,
		    bio = $5,
		    updated_at = now()
		where id = $1
	`, userID, strings.TrimSpace(displayName), strings.TrimSpace(username), strings.TrimSpace(avatarURL), strings.TrimSpace(bio))
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return nil, ErrConflict
		}
		return nil, err
	}
	return p.GetUserByID(ctx, userID)
}

func (p *PostgresStore) DeleteUserAccount(ctx context.Context, userID string) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, stmt := range []string{
		`delete from public.imported_watch_history where user_id = $1`,
		`delete from public.takeout_import_status where user_id = $1`,
		`delete from public.takeout_import_jobs where user_id = $1`,
		`delete from public.watch_history where user_id = $1`,
		`delete from public.app_users where id = $1`,
	} {
		if _, err := tx.Exec(ctx, stmt, userID); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	_ = p.EphemeralStore.DeleteUserAccount(ctx, userID)
	return nil
}

func scanUserRow(row pgx.Row) (*models.UserProfile, error) {
	var u models.UserProfile
	if err := row.Scan(&u.ID, &u.Username, &u.Email, &u.PasswordHash, &u.DisplayName, &u.AvatarURL, &u.Bio, &u.Role, &u.GoogleSub, &u.AuthProvider, &u.CreatedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &u, nil
}

// ==================== TubePlus Native Watch History Persistence ====================

func (p *PostgresStore) RecordWatchHistory(ctx context.Context, userID, videoID string, positionSec int, completed bool) error {
	return p.RecordWatchHistoryWithStats(ctx, userID, videoID, positionSec, 0, 0, completed)
}

func (p *PostgresStore) RecordWatchHistoryWithStats(ctx context.Context, userID, videoID string, positionSec, watchedDurationSec, durationSec int, completed bool) error {
	if err := p.EphemeralStore.RecordWatchHistoryWithStats(ctx, userID, videoID, positionSec, watchedDurationSec, durationSec, completed); err != nil {
		return err
	}
	v, _ := p.EphemeralStore.GetVideo(ctx, videoID, userID)
	title := videoID
	sourceType := "youtube"
	thumb := ""
	chID := ""
	chName := ""
	chAvatar := ""
	desc := ""
	isShort := false
	if v != nil {
		title = v.Title
		sourceType = string(v.SourceType)
		thumb = v.ThumbnailURL
		chID = v.ChannelID
		chName = v.ChannelName
		chAvatar = v.ChannelAvatar
		desc = v.Description
		isShort = v.IsShort
		if durationSec <= 0 {
			durationSec = v.DurationSeconds
		}
	}
	pct := float32(0)
	if durationSec > 0 && positionSec > 0 {
		pct = float32(positionSec) * 100 / float32(durationSec)
		if pct > 100 {
			pct = 100
		}
	}
	if completed && pct < 90 {
		pct = 100
	}
	_, err := p.pool.Exec(ctx, `
		insert into public.watch_history (
			user_id, video_id, source_type, title, description, thumbnail_url,
			channel_id, channel_name, channel_avatar, duration_seconds,
			position_seconds, watched_duration_seconds, completion_percent, completed, is_short,
			watched_at, last_watched_at, updated_at
		) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),now(),now())
		on conflict (user_id, video_id) do update set
			title = case when excluded.title <> excluded.video_id then excluded.title else watch_history.title end,
			thumbnail_url = case when excluded.thumbnail_url <> '' then excluded.thumbnail_url else watch_history.thumbnail_url end,
			channel_name = case when excluded.channel_name <> '' then excluded.channel_name else watch_history.channel_name end,
			channel_avatar = case when excluded.channel_avatar <> '' then excluded.channel_avatar else watch_history.channel_avatar end,
			duration_seconds = greatest(watch_history.duration_seconds, excluded.duration_seconds),
			position_seconds = excluded.position_seconds,
			watched_duration_seconds = greatest(watch_history.watched_duration_seconds, excluded.watched_duration_seconds),
			completion_percent = greatest(watch_history.completion_percent, excluded.completion_percent),
			completed = watch_history.completed or excluded.completed,
			last_watched_at = now(),
			updated_at = now()
	`, userID, videoID, sourceType, title, desc, thumb, chID, chName, chAvatar, durationSec, positionSec, watchedDurationSec, pct, completed, isShort)
	return err
}

func (p *PostgresStore) ListWatchHistory(ctx context.Context, userID string) ([]models.Video, error) {
	rows, err := p.pool.Query(ctx, `
		select video_id, source_type, title, description, thumbnail_url, channel_id, channel_name, channel_avatar,
		       duration_seconds, position_seconds, watched_duration_seconds, completion_percent, completed, is_short, last_watched_at
		from public.watch_history
		where user_id = $1
		order by last_watched_at desc
		limit 500
	`, userID)
	if err != nil {
		return p.EphemeralStore.ListWatchHistory(ctx, userID)
	}
	defer rows.Close()
	out := make([]models.Video, 0)
	for rows.Next() {
		var v models.Video
		var src string
		var pct float32
		var watchedAt time.Time
		if err := rows.Scan(&v.ID, &src, &v.Title, &v.Description, &v.ThumbnailURL, &v.ChannelID, &v.ChannelName, &v.ChannelAvatar,
			&v.DurationSeconds, &v.WatchProgressSeconds, &v.WatchDurationSeconds, &pct, &v.Completed, &v.IsShort, &watchedAt); err != nil {
			continue
		}
		v.SourceType = models.SourceType(src)
		v.SourceID = strings.TrimPrefix(v.ID, "yt_")
		v.CompletionPercent = float64(pct)
		v.WatchedAt = &watchedAt
		v.PublishedAt = watchedAt
		v.Status = "ready"
		v.AvailabilityStatus = "available"
		v.PlaybackMethod = "youtube_iframe"
		if v.SourceType == models.SourceOwn {
			v.PlaybackMethod = "hls"
		}
		out = append(out, v)
	}
	return out, nil
}

func (p *PostgresStore) DeleteWatchHistoryItem(ctx context.Context, userID, videoID string) error {
	_, err := p.pool.Exec(ctx, `delete from public.watch_history where user_id = $1 and video_id = $2`, userID, videoID)
	_ = p.EphemeralStore.DeleteWatchHistoryItem(ctx, userID, videoID)
	return err
}

func (p *PostgresStore) ClearWatchHistory(ctx context.Context, userID string) error {
	_, err := p.pool.Exec(ctx, `delete from public.watch_history where user_id = $1`, userID)
	_ = p.EphemeralStore.ClearWatchHistory(ctx, userID)
	return err
}

// ==================== Imported Takeout History (Permanent Batch Storage) ====================

func (p *PostgresStore) SaveImportedHistory(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry) error {
	return p.SaveImportedHistoryWithMeta(ctx, userID, source, entries, len(entries))
}

func (p *PostgresStore) SaveImportedHistoryWithMeta(ctx context.Context, userID, source string, entries []models.ImportedWatchHistoryEntry, _ int) error {
	for i := range entries {
		if source != "" {
			entries[i].Source = source
		}
	}
	_, _, _, err := p.UpsertImportedHistoryBatch(ctx, userID, "", entries)
	return err
}

func (p *PostgresStore) UpsertImportedHistoryBatch(ctx context.Context, userID, batchID string, entries []models.ImportedWatchHistoryEntry) (added int, updated int, skipped int, err error) {
	if userID == "" || len(entries) == 0 {
		return 0, 0, 0, nil
	}
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return 0, 0, 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	now := time.Now().UTC()
	for _, e := range entries {
		if e.VideoID == "" && e.SourceID == "" {
			skipped++
			continue
		}
		if e.SourceID == "" {
			e.SourceID = strings.TrimPrefix(e.VideoID, "yt_")
		}
		if e.VideoID == "" {
			e.VideoID = "yt_" + e.SourceID
		}
		eventKey := canonicalImportedDedupeKey(e)
		src := e.Source
		if src == "" {
			src = "google_takeout"
		}
		metaStatus := e.MetadataStatus
		if metaStatus == "" {
			if strings.HasPrefix(e.SourceID, "missing_") {
				metaStatus = models.MetadataStatusUnavailable
			} else if !isPlaceholderEntryTitle(e.Title) && e.ChannelName != "" {
				metaStatus = models.MetadataStatusResolved
			} else {
				metaStatus = models.MetadataStatusPending
			}
		}
		var watchedPtr *time.Time
		if !e.WatchedAt.IsZero() && e.WatchedAt.Year() >= 2005 {
			tw := e.WatchedAt.UTC()
			watchedPtr = &tw
		}
		avail := e.Availability
		if avail == "" {
			avail = "available"
		}
		prec := e.TimestampPrecision
		if prec == "" {
			if watchedPtr != nil {
				prec = "exact"
			} else {
				prec = "unknown"
			}
		}
		var inserted bool
		err := tx.QueryRow(ctx, `
			insert into public.imported_watch_history (
				user_id, event_key, video_id, source_id, title, original_title,
				video_url, thumbnail_url, channel_name, channel_url, channel_id, channel_avatar,
				playlist_id, playlist_title, duration_seconds, is_short,
				watched_at, imported_at, date_label, availability, timestamp_precision,
				metadata_status, metadata_attempts, metadata_error, import_batch_id, recovery_run_id, source,
				created_at, updated_at
			) values (
				$1,$2,$3,$4,$5,$6,
				$7,$8,$9,$10,$11,$12,
				$13,$14,$15,$16,
				$17,$18,$19,$20,$21,
				$22,$23,$24,$25,$26,$27,
				now(),now()
			)
			on conflict (user_id, event_key) do update set
				title = case
					when (imported_watch_history.title = '' or lower(imported_watch_history.title) in ('unavailable','[unavailable video]','unavailable video'))
					     and excluded.title <> '' and lower(excluded.title) not in ('unavailable','[unavailable video]','unavailable video')
					then excluded.title else imported_watch_history.title end,
				original_title = case when imported_watch_history.original_title = '' then excluded.original_title else imported_watch_history.original_title end,
				thumbnail_url = case when imported_watch_history.thumbnail_url = '' then excluded.thumbnail_url else imported_watch_history.thumbnail_url end,
				channel_name = case when imported_watch_history.channel_name = '' then excluded.channel_name else imported_watch_history.channel_name end,
				channel_url = case when imported_watch_history.channel_url = '' then excluded.channel_url else imported_watch_history.channel_url end,
				channel_id = case when imported_watch_history.channel_id = '' then excluded.channel_id else imported_watch_history.channel_id end,
				channel_avatar = case when imported_watch_history.channel_avatar = '' then excluded.channel_avatar else imported_watch_history.channel_avatar end,
				playlist_id = case when imported_watch_history.playlist_id = '' then excluded.playlist_id else imported_watch_history.playlist_id end,
				playlist_title = case when imported_watch_history.playlist_title = '' then excluded.playlist_title else imported_watch_history.playlist_title end,
				duration_seconds = greatest(imported_watch_history.duration_seconds, excluded.duration_seconds),
				is_short = imported_watch_history.is_short or excluded.is_short,
				watched_at = coalesce(imported_watch_history.watched_at, excluded.watched_at),
				metadata_status = case when excluded.metadata_status = 'resolved' then 'resolved' else imported_watch_history.metadata_status end,
				updated_at = now()
			returning (xmax = 0) as inserted
		`, userID, eventKey, e.VideoID, e.SourceID, e.Title, e.OriginalTitle,
			e.VideoURL, e.ThumbnailURL, e.ChannelName, e.ChannelURL, e.ChannelID, e.ChannelAvatar,
			e.PlaylistID, e.PlaylistTitle, e.DurationSeconds, e.IsShort,
			watchedPtr, nonZeroOr(e.ImportedAt, now), e.DateLabel, avail, prec,
			metaStatus, e.MetadataAttempts, e.MetadataError, batchID, e.RecoveryRunID, src,
		).Scan(&inserted)
		if err != nil {
			return added, updated, skipped, err
		}
		if inserted {
			added++
		} else {
			skipped++
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return added, updated, skipped, err
	}
	return added, updated, skipped, nil
}

func (p *PostgresStore) GetImportedHistory(ctx context.Context, userID string, limit int) (*models.ImportedWatchHistorySummary, error) {
	return p.QueryImportedHistory(ctx, userID, "", "all", "all", 0, limit)
}

func (p *PostgresStore) QueryImportedHistory(ctx context.Context, userID, query, kind, dateGroup string, offset, limit int) (*models.ImportedWatchHistorySummary, error) {
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	if offset < 0 {
		offset = 0
	}

	var totalCount, uniqueVideos, unavailCount, deletedCount, privateCount, metaPending, metaResolved int
	var latestImport *time.Time
	_ = p.pool.QueryRow(ctx, `
		select
			count(*),
			count(distinct video_id),
			count(*) filter (where availability = 'unavailable'),
			count(*) filter (where availability = 'deleted'),
			count(*) filter (where availability = 'private'),
			count(*) filter (where metadata_status = 'resolved'),
			count(*) filter (where source_id not like 'missing_%' and metadata_status in ('pending','failed')),
			max(imported_at)
		from public.imported_watch_history
		where user_id = $1
	`, userID).Scan(&totalCount, &uniqueVideos, &unavailCount, &deletedCount, &privateCount, &metaResolved, &metaPending, &latestImport)

	where := []string{"user_id = $1"}
	args := []any{userID}
	argIdx := 2
	if q := strings.TrimSpace(query); q != "" {
		where = append(where, fmt.Sprintf("(lower(title) like $%d or lower(channel_name) like $%d or lower(video_id) like $%d)", argIdx, argIdx, argIdx))
		args = append(args, "%"+strings.ToLower(q)+"%")
		argIdx++
	}
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "shorts":
		where = append(where, "(is_short = true or lower(video_url) like '%/shorts/%')")
	case "videos":
		where = append(where, "(is_short = false and lower(video_url) not like '%/shorts/%')")
	}
	now := time.Now()
	startToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	switch strings.ToLower(strings.TrimSpace(dateGroup)) {
	case "today":
		where = append(where, fmt.Sprintf("watched_at >= $%d", argIdx))
		args = append(args, startToday)
		argIdx++
	case "yesterday":
		where = append(where, fmt.Sprintf("watched_at >= $%d and watched_at < $%d", argIdx, argIdx+1))
		args = append(args, startToday.AddDate(0, 0, -1), startToday)
		argIdx += 2
	case "week":
		where = append(where, fmt.Sprintf("watched_at >= $%d", argIdx))
		args = append(args, startToday.AddDate(0, 0, -7))
		argIdx++
	case "month":
		where = append(where, fmt.Sprintf("watched_at >= $%d", argIdx))
		args = append(args, startToday.AddDate(0, 0, -30))
		argIdx++
	case "older":
		where = append(where, fmt.Sprintf("(watched_at is null or watched_at < $%d)", argIdx))
		args = append(args, startToday.AddDate(0, 0, -30))
		argIdx++
	}

	whereSQL := strings.Join(where, " and ")
	var totalMatched int
	_ = p.pool.QueryRow(ctx, `select count(*) from public.imported_watch_history where `+whereSQL, args...).Scan(&totalMatched)

	argsWithPage := append(args, limit, offset)
	rows, err := p.pool.Query(ctx, fmt.Sprintf(`
		select event_key, video_id, source_id, title, original_title, video_url, thumbnail_url,
		       channel_name, channel_url, channel_id, channel_avatar, playlist_id, playlist_title,
		       duration_seconds, is_short, watched_at, imported_at, date_label, availability,
		       timestamp_precision, metadata_status, metadata_attempts, metadata_last_attempt_at,
		       metadata_error, import_batch_id, recovery_run_id, source, created_at, updated_at
		from public.imported_watch_history
		where %s
		order by watched_at desc nulls last, created_at desc
		limit $%d offset $%d
	`, whereSQL, argIdx, argIdx+1), argsWithPage...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]models.ImportedWatchHistoryEntry, 0, limit)
	for rows.Next() {
		e, sErr := scanImportedEntryRow(rows)
		if sErr == nil {
			items = append(items, e)
		}
	}

	chRows, err := p.pool.Query(ctx, `
		select channel_name from public.imported_watch_history
		where user_id = $1 and channel_name <> ''
		group by channel_name order by count(*) desc limit 8
	`, userID)
	topChannels := []string{}
	if err == nil {
		for chRows.Next() {
			var cn string
			if chRows.Scan(&cn) == nil && cn != "" {
				topChannels = append(topChannels, cn)
			}
		}
		chRows.Close()
	}

	importStatus, _ := p.GetTakeoutImportStatus(ctx, userID)
	nextOffset := offset + len(items)
	return &models.ImportedWatchHistorySummary{
		Source:           "google_takeout",
		ImportedAt:       latestImport,
		Count:            totalCount,
		UniqueVideos:     uniqueVideos,
		RepeatedViews:    maxInt(0, totalCount-uniqueVideos),
		UnavailableCount: unavailCount,
		DeletedCount:     deletedCount,
		PrivateCount:     privateCount,
		TotalParsed:      totalCount,
		MetadataPending:  metaPending,
		MetadataResolved: metaResolved,
		PersistenceMode:  "postgresql",
		TotalMatched:     totalMatched,
		Offset:           offset,
		NextOffset:       nextOffset,
		HasMore:          nextOffset < totalMatched,
		Items:            items,
		TopChannels:      topChannels,
		ImportStatus:     importStatus,
	}, nil
}

func (p *PostgresStore) DeleteImportedHistoryItem(ctx context.Context, userID, videoID string) error {
	trimmed := strings.TrimSpace(videoID)
	rawTarget := strings.TrimPrefix(trimmed, "yt_")
	_, err := p.pool.Exec(ctx, `
		delete from public.imported_watch_history
		where user_id = $1 and (event_key = $2 or video_id = $2 or source_id = $3)
	`, userID, trimmed, rawTarget)
	return err
}

func (p *PostgresStore) ClearImportedHistory(ctx context.Context, userID string) error {
	_, err := p.pool.Exec(ctx, `delete from public.imported_watch_history where user_id = $1`, userID)
	return err
}

func scanImportedEntryRow(rows pgx.Rows) (models.ImportedWatchHistoryEntry, error) {
	var e models.ImportedWatchHistoryEntry
	var watchedPtr, lastAttemptPtr *time.Time
	err := rows.Scan(
		&e.EventKey, &e.VideoID, &e.SourceID, &e.Title, &e.OriginalTitle, &e.VideoURL, &e.ThumbnailURL,
		&e.ChannelName, &e.ChannelURL, &e.ChannelID, &e.ChannelAvatar, &e.PlaylistID, &e.PlaylistTitle,
		&e.DurationSeconds, &e.IsShort, &watchedPtr, &e.ImportedAt, &e.DateLabel, &e.Availability,
		&e.TimestampPrecision, &e.MetadataStatus, &e.MetadataAttempts, &lastAttemptPtr,
		&e.MetadataError, &e.ImportBatchID, &e.RecoveryRunID, &e.Source, &e.CreatedAt, &e.UpdatedAt,
	)
	e.ID = e.EventKey
	if watchedPtr != nil {
		e.WatchedAt = watchedPtr.UTC()
	}
	e.MetadataLastAttemptAt = lastAttemptPtr
	return e, err
}

// ==================== Takeout Import Status, Jobs & Metadata Cache ====================

func (p *PostgresStore) GetTakeoutImportStatus(ctx context.Context, userID string) (*models.TakeoutImportStatusRecord, error) {
	var st models.TakeoutImportStatusRecord
	var statusStr string
	err := p.pool.QueryRow(ctx, `
		select user_id, google_sub, status, initial_completed_at, last_successful_import_at,
		       active_job_id, total_records_detected, valid_video_records, successfully_imported,
		       failed_records, duplicate_records_skipped, metadata_recovered, metadata_unavailable,
		       processing_checkpoint, import_version, last_error, created_at, updated_at
		from public.takeout_import_status where user_id = $1
	`, userID).Scan(
		&st.UserID, &st.GoogleSub, &statusStr, &st.InitialCompletedAt, &st.LastSuccessfulImportAt,
		&st.ActiveJobID, &st.TotalRecordsDetected, &st.ValidVideoRecords, &st.SuccessfullyImported,
		&st.FailedRecords, &st.DuplicateRecordsSkipped, &st.MetadataRecovered, &st.MetadataUnavailable,
		&st.ProcessingCheckpoint, &st.ImportVersion, &st.LastError, &st.CreatedAt, &st.UpdatedAt,
	)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		now := time.Now().UTC()
		st = models.TakeoutImportStatusRecord{
			UserID:        userID,
			Status:        models.TakeoutStateNotImported,
			ImportVersion: 1,
			CreatedAt:     now,
			UpdatedAt:     now,
		}
	} else {
		st.Status = models.TakeoutImportState(statusStr)
	}
	st.PersistenceMode = "postgresql"
	_ = p.pool.QueryRow(ctx, `
		select
			count(*),
			count(*) filter (where source_id not like 'missing_%' and metadata_status in ('pending','failed') and metadata_attempts < 3)
		from public.imported_watch_history where user_id = $1
	`, userID).Scan(&st.TotalStoredRecords, &st.MetadataPending)
	if st.Status == models.TakeoutStateNotImported && st.TotalStoredRecords > 0 {
		st.Status = models.TakeoutStateCompleted
	}
	if st.ActiveJobID != "" {
		if job, jErr := p.GetTakeoutImportJob(ctx, userID, st.ActiveJobID); jErr == nil {
			st.LatestJob = job
		}
	} else if job, jErr := p.GetLatestTakeoutImportJob(ctx, userID); jErr == nil && job != nil {
		st.LatestJob = job
	}
	return &st, nil
}

func (p *PostgresStore) SaveTakeoutImportStatus(ctx context.Context, st models.TakeoutImportStatusRecord) error {
	_, err := p.pool.Exec(ctx, `
		insert into public.takeout_import_status (
			user_id, google_sub, status, initial_completed_at, last_successful_import_at,
			active_job_id, total_records_detected, valid_video_records, successfully_imported,
			failed_records, duplicate_records_skipped, metadata_recovered, metadata_unavailable,
			processing_checkpoint, import_version, last_error, created_at, updated_at
		) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now(),now())
		on conflict (user_id) do update set
			google_sub = case when excluded.google_sub <> '' then excluded.google_sub else takeout_import_status.google_sub end,
			status = excluded.status,
			initial_completed_at = coalesce(takeout_import_status.initial_completed_at, excluded.initial_completed_at),
			last_successful_import_at = coalesce(excluded.last_successful_import_at, takeout_import_status.last_successful_import_at),
			active_job_id = excluded.active_job_id,
			total_records_detected = excluded.total_records_detected,
			valid_video_records = excluded.valid_video_records,
			successfully_imported = excluded.successfully_imported,
			failed_records = excluded.failed_records,
			duplicate_records_skipped = excluded.duplicate_records_skipped,
			metadata_recovered = excluded.metadata_recovered,
			metadata_unavailable = excluded.metadata_unavailable,
			processing_checkpoint = excluded.processing_checkpoint,
			import_version = greatest(takeout_import_status.import_version, excluded.import_version),
			last_error = excluded.last_error,
			updated_at = now()
	`, st.UserID, st.GoogleSub, string(st.Status), st.InitialCompletedAt, st.LastSuccessfulImportAt,
		st.ActiveJobID, st.TotalRecordsDetected, st.ValidVideoRecords, st.SuccessfullyImported,
		st.FailedRecords, st.DuplicateRecordsSkipped, st.MetadataRecovered, st.MetadataUnavailable,
		st.ProcessingCheckpoint, maxInt(1, st.ImportVersion), st.LastError,
	)
	return err
}

func (p *PostgresStore) SaveTakeoutImportJob(ctx context.Context, job models.TakeoutImportJob) error {
	_, err := p.pool.Exec(ctx, `
		insert into public.takeout_import_jobs (
			job_id, user_id, google_sub, filename, source_entry, file_format, file_size_bytes,
			staged_file_path, status, phase, total_records_detected, valid_video_records,
			records_processed, successfully_imported, existing_records_skipped,
			metadata_recovered, metadata_unavailable, failed_records, last_completed_batch,
			processing_checkpoint, import_version, is_incremental, duration_ms, last_error,
			started_at, updated_at, completed_at
		) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,now(),$26)
		on conflict (job_id) do update set
			source_entry = excluded.source_entry,
			file_format = excluded.file_format,
			staged_file_path = excluded.staged_file_path,
			status = excluded.status,
			phase = excluded.phase,
			total_records_detected = excluded.total_records_detected,
			valid_video_records = excluded.valid_video_records,
			records_processed = excluded.records_processed,
			successfully_imported = excluded.successfully_imported,
			existing_records_skipped = excluded.existing_records_skipped,
			metadata_recovered = excluded.metadata_recovered,
			metadata_unavailable = excluded.metadata_unavailable,
			failed_records = excluded.failed_records,
			last_completed_batch = excluded.last_completed_batch,
			processing_checkpoint = excluded.processing_checkpoint,
			duration_ms = excluded.duration_ms,
			last_error = excluded.last_error,
			updated_at = now(),
			completed_at = excluded.completed_at
	`, job.JobID, job.UserID, job.GoogleSub, job.Filename, job.SourceEntry, job.FileFormat, job.FileSizeBytes,
		job.StagedFilePath, string(job.Status), job.Phase, job.TotalRecordsDetected, job.ValidVideoRecords,
		job.RecordsProcessed, job.SuccessfullyImported, job.ExistingRecordsSkipped,
		job.MetadataRecovered, job.MetadataUnavailable, job.FailedRecords, job.LastCompletedBatch,
		job.ProcessingCheckpoint, maxInt(1, job.ImportVersion), job.IsIncremental, job.DurationMs, job.LastError,
		nonZeroTime(job.StartedAt), job.CompletedAt,
	)
	return err
}

func (p *PostgresStore) GetTakeoutImportJob(ctx context.Context, userID, jobID string) (*models.TakeoutImportJob, error) {
	row := p.pool.QueryRow(ctx, `
		select job_id, user_id, google_sub, filename, source_entry, file_format, file_size_bytes,
		       staged_file_path, status, phase, total_records_detected, valid_video_records,
		       records_processed, successfully_imported, existing_records_skipped,
		       metadata_recovered, metadata_unavailable, failed_records, last_completed_batch,
		       processing_checkpoint, import_version, is_incremental, duration_ms, last_error,
		       started_at, updated_at, completed_at
		from public.takeout_import_jobs where job_id = $1 and user_id = $2
	`, jobID, userID)
	return scanTakeoutJobRow(row)
}

func (p *PostgresStore) GetLatestTakeoutImportJob(ctx context.Context, userID string) (*models.TakeoutImportJob, error) {
	row := p.pool.QueryRow(ctx, `
		select job_id, user_id, google_sub, filename, source_entry, file_format, file_size_bytes,
		       staged_file_path, status, phase, total_records_detected, valid_video_records,
		       records_processed, successfully_imported, existing_records_skipped,
		       metadata_recovered, metadata_unavailable, failed_records, last_completed_batch,
		       processing_checkpoint, import_version, is_incremental, duration_ms, last_error,
		       started_at, updated_at, completed_at
		from public.takeout_import_jobs where user_id = $1 order by updated_at desc limit 1
	`, userID)
	job, err := scanTakeoutJobRow(row)
	if errors.Is(err, ErrNotFound) {
		return nil, nil
	}
	return job, err
}

func (p *PostgresStore) ListResumableTakeoutJobs(ctx context.Context) ([]models.TakeoutImportJob, error) {
	rows, err := p.pool.Query(ctx, `
		select job_id, user_id, google_sub, filename, source_entry, file_format, file_size_bytes,
		       staged_file_path, status, phase, total_records_detected, valid_video_records,
		       records_processed, successfully_imported, existing_records_skipped,
		       metadata_recovered, metadata_unavailable, failed_records, last_completed_batch,
		       processing_checkpoint, import_version, is_incremental, duration_ms, last_error,
		       started_at, updated_at, completed_at
		from public.takeout_import_jobs
		where staged_file_path <> '' and status in ('UPLOAD_PENDING', 'PROCESSING')
		order by updated_at asc limit 20
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.TakeoutImportJob
	for rows.Next() {
		if j, err := scanTakeoutJobRow(rows); err == nil {
			out = append(out, *j)
		}
	}
	return out, nil
}

func scanTakeoutJobRow(row pgx.Row) (*models.TakeoutImportJob, error) {
	var j models.TakeoutImportJob
	var st string
	err := row.Scan(
		&j.JobID, &j.UserID, &j.GoogleSub, &j.Filename, &j.SourceEntry, &j.FileFormat, &j.FileSizeBytes,
		&j.StagedFilePath, &st, &j.Phase, &j.TotalRecordsDetected, &j.ValidVideoRecords,
		&j.RecordsProcessed, &j.SuccessfullyImported, &j.ExistingRecordsSkipped,
		&j.MetadataRecovered, &j.MetadataUnavailable, &j.FailedRecords, &j.LastCompletedBatch,
		&j.ProcessingCheckpoint, &j.ImportVersion, &j.IsIncremental, &j.DurationMs, &j.LastError,
		&j.StartedAt, &j.UpdatedAt, &j.CompletedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	j.Status = models.TakeoutImportState(st)
	j.CanResume = j.StagedFilePath != "" && (j.Status == models.TakeoutStateProcessing || j.Status == models.TakeoutStatePartiallyCompleted || j.Status == models.TakeoutStateFailed)
	return &j, nil
}

func (p *PostgresStore) GetPendingMetadataEntries(ctx context.Context, userID string, maxAttempts, limit int) ([]models.ImportedWatchHistoryEntry, error) {
	if maxAttempts <= 0 {
		maxAttempts = 3
	}
	if limit <= 0 {
		limit = 100
	}
	rows, err := p.pool.Query(ctx, `
		select distinct on (video_id)
		       event_key, video_id, source_id, title, original_title, video_url, thumbnail_url,
		       channel_name, channel_url, channel_id, channel_avatar, playlist_id, playlist_title,
		       duration_seconds, is_short, watched_at, imported_at, date_label, availability,
		       timestamp_precision, metadata_status, metadata_attempts, metadata_last_attempt_at,
		       metadata_error, import_batch_id, recovery_run_id, source, created_at, updated_at
		from public.imported_watch_history
		where user_id = $1
		  and source_id not like 'missing_%'
		  and metadata_status <> 'unavailable'
		  and metadata_attempts < $2
		  and (metadata_status in ('pending','failed') or channel_name = '' or thumbnail_url = '' or lower(title) in ('', 'unavailable', '[unavailable video]', 'unavailable video'))
		order by video_id, watched_at desc nulls last
		limit $3
	`, userID, maxAttempts, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]models.ImportedWatchHistoryEntry, 0, limit)
	for rows.Next() {
		if e, err := scanImportedEntryRow(rows); err == nil {
			out = append(out, e)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		return out[i].WatchedAt.After(out[j].WatchedAt)
	})
	return out, nil
}

func (p *PostgresStore) ApplyMetadataUpdates(ctx context.Context, userID string, updates []models.ImportedWatchHistoryEntry) (int, error) {
	if len(updates) == 0 {
		return 0, nil
	}
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	changed := 0
	for _, u := range updates {
		tag, err := tx.Exec(ctx, `
			update public.imported_watch_history set
				title = case when (title = '' or lower(title) in ('unavailable','[unavailable video]','unavailable video','[deleted video]','[private video]') or title like 'https://%' or title like 'http://%')
				             and $3 <> '' then $3 else title end,
				original_title = case when original_title = '' and $3 <> '' and title <> $3 then title else original_title end,
				channel_name = case when channel_name = '' and $4 <> '' then $4 else channel_name end,
				channel_id = case when channel_id = '' and $5 <> '' then $5 else channel_id end,
				channel_url = case when channel_url = '' and $6 <> '' then $6 else channel_url end,
				channel_avatar = case when channel_avatar = '' and $7 <> '' then $7 else channel_avatar end,
				thumbnail_url = case when thumbnail_url = '' and $8 <> '' then $8 else thumbnail_url end,
				duration_seconds = case when duration_seconds = 0 and $9 > 0 then $9 else duration_seconds end,
				is_short = is_short or $10,
				availability = case when $11 <> '' then $11 else availability end,
				metadata_status = case when $12 <> '' then $12 else metadata_status end,
				metadata_attempts = $13,
				metadata_last_attempt_at = $14,
				metadata_error = $15,
				updated_at = now()
			where user_id = $1 and video_id = $2
		`, userID, u.VideoID, u.Title, u.ChannelName, u.ChannelID, u.ChannelURL, u.ChannelAvatar,
			u.ThumbnailURL, u.DurationSeconds, u.IsShort, u.Availability, u.MetadataStatus,
			u.MetadataAttempts, u.MetadataLastAttemptAt, u.MetadataError)
		if err != nil {
			return changed, err
		}
		changed += int(tag.RowsAffected())
	}
	if err := tx.Commit(ctx); err != nil {
		return changed, err
	}
	return changed, nil
}

func (p *PostgresStore) GetMetadataCacheBatch(ctx context.Context, videoIDs []string) (map[string]models.TakeoutMetadataCacheEntry, error) {
	out := make(map[string]models.TakeoutMetadataCacheEntry, len(videoIDs))
	if len(videoIDs) == 0 {
		return out, nil
	}
	rows, err := p.pool.Query(ctx, `
		select video_id, title, channel_name, channel_id, channel_url, channel_avatar, thumbnail_url,
		       duration_seconds, is_short, availability, metadata_status, provider, attempts, last_error,
		       expires_at, updated_at
		from public.takeout_video_metadata_cache
		where video_id = any($1)
	`, videoIDs)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var c models.TakeoutMetadataCacheEntry
		if err := rows.Scan(
			&c.VideoID, &c.Title, &c.ChannelName, &c.ChannelID, &c.ChannelURL, &c.ChannelAvatar, &c.ThumbnailURL,
			&c.DurationSeconds, &c.IsShort, &c.Availability, &c.MetadataStatus, &c.Provider, &c.Attempts, &c.LastError,
			&c.ExpiresAt, &c.UpdatedAt,
		); err == nil {
			out[c.VideoID] = c
		}
	}
	return out, nil
}

func (p *PostgresStore) PutMetadataCacheBatch(ctx context.Context, entries []models.TakeoutMetadataCacheEntry) error {
	if len(entries) == 0 {
		return nil
	}
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, c := range entries {
		if _, err := tx.Exec(ctx, `
			insert into public.takeout_video_metadata_cache (
				video_id, title, channel_name, channel_id, channel_url, channel_avatar, thumbnail_url,
				duration_seconds, is_short, availability, metadata_status, provider, attempts, last_error,
				expires_at, updated_at
			) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())
			on conflict (video_id) do update set
				title = case when excluded.title <> '' then excluded.title else takeout_video_metadata_cache.title end,
				channel_name = case when excluded.channel_name <> '' then excluded.channel_name else takeout_video_metadata_cache.channel_name end,
				channel_id = case when excluded.channel_id <> '' then excluded.channel_id else takeout_video_metadata_cache.channel_id end,
				channel_url = case when excluded.channel_url <> '' then excluded.channel_url else takeout_video_metadata_cache.channel_url end,
				channel_avatar = case when excluded.channel_avatar <> '' then excluded.channel_avatar else takeout_video_metadata_cache.channel_avatar end,
				thumbnail_url = case when excluded.thumbnail_url <> '' then excluded.thumbnail_url else takeout_video_metadata_cache.thumbnail_url end,
				duration_seconds = greatest(takeout_video_metadata_cache.duration_seconds, excluded.duration_seconds),
				is_short = takeout_video_metadata_cache.is_short or excluded.is_short,
				availability = excluded.availability,
				metadata_status = excluded.metadata_status,
				provider = excluded.provider,
				attempts = excluded.attempts,
				last_error = excluded.last_error,
				expires_at = excluded.expires_at,
				updated_at = now()
		`, c.VideoID, c.Title, c.ChannelName, c.ChannelID, c.ChannelURL, c.ChannelAvatar, c.ThumbnailURL,
			c.DurationSeconds, c.IsShort, c.Availability, c.MetadataStatus, c.Provider, c.Attempts, c.LastError,
			nonZeroOr(c.ExpiresAt, time.Now().UTC().Add(24*time.Hour)),
		); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (p *PostgresStore) GetMetadataStatus(ctx context.Context, userID string) (*models.TakeoutMetadataStatus, error) {
	var st models.TakeoutMetadataStatus
	err := p.pool.QueryRow(ctx, `
		select
			count(*),
			count(*) filter (where metadata_status = 'resolved'),
			count(*) filter (where metadata_status = 'unavailable'),
			count(*) filter (where metadata_status = 'failed'),
			count(*) filter (where metadata_status = 'pending' or metadata_status = '')
		from public.imported_watch_history where user_id = $1
	`, userID).Scan(&st.Total, &st.Resolved, &st.Unavailable, &st.Failed, &st.Pending)
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func nonZeroTime(t time.Time) time.Time {
	if t.IsZero() {
		return time.Now().UTC()
	}
	return t.UTC()
}

func nonZeroOr(t, fallback time.Time) time.Time {
	if t.IsZero() {
		return fallback
	}
	return t.UTC()
}
