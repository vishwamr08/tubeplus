-- Incremental Migration 002: Google OAuth, YouTube Connections, Multi-Source Metadata & Diagnostics
-- Preserves all existing tables and rows from 001_init.sql.

-- 1. Google identity columns on profiles
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS google_sub TEXT UNIQUE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'local';
ALTER TABLE profiles ALTER COLUMN password_hash SET DEFAULT '';

-- 2. Extend source_type CHECK constraints safely to include archive and wikimedia
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_source_type_check;
ALTER TABLE channels ADD CONSTRAINT channels_source_type_check
    CHECK (source_type IN ('youtube', 'peertube', 'archive', 'wikimedia', 'own'));

ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_source_type_check;
ALTER TABLE videos ADD CONSTRAINT videos_source_type_check
    CHECK (source_type IN ('youtube', 'peertube', 'archive', 'wikimedia', 'own'));

ALTER TABLE video_sources DROP CONSTRAINT IF EXISTS video_sources_source_type_check;
ALTER TABLE video_sources ADD CONSTRAINT video_sources_source_type_check
    CHECK (source_type IN ('youtube', 'peertube', 'archive', 'wikimedia', 'own'));

ALTER TABLE watch_sessions DROP CONSTRAINT IF EXISTS watch_sessions_source_type_check;
ALTER TABLE watch_sessions ADD CONSTRAINT watch_sessions_source_type_check
    CHECK (source_type IN ('youtube', 'peertube', 'archive', 'wikimedia', 'own'));

-- 3. Licence, attribution, playback method, availability, and media diagnostics metadata on videos
ALTER TABLE videos ADD COLUMN IF NOT EXISTS source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS license TEXT NOT NULL DEFAULT '';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS license_url TEXT NOT NULL DEFAULT '';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS attribution TEXT NOT NULL DEFAULT '';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS playback_method TEXT NOT NULL DEFAULT 'html5';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available';
ALTER TABLE videos ADD COLUMN IF NOT EXISTS media_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 4. Separate YouTube channel OAuth connection table (backend-only token storage)
CREATE TABLE IF NOT EXISTS youtube_connections (
    user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL,
    channel_title TEXT NOT NULL DEFAULT '',
    channel_handle TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    subscriber_count BIGINT NOT NULL DEFAULT 0,
    video_count BIGINT NOT NULL DEFAULT 0,
    scope TEXT NOT NULL DEFAULT '',
    access_token TEXT NOT NULL DEFAULT '',
    refresh_token TEXT NOT NULL DEFAULT '',
    token_expiry TIMESTAMPTZ,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Discovery source health & sync log
CREATE TABLE IF NOT EXISTS source_sync_status (
    source_type TEXT PRIMARY KEY,
    healthy BOOLEAN NOT NULL DEFAULT TRUE,
    item_count INT NOT NULL DEFAULT 0,
    last_sync_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT ''
);

-- Additional indexes
CREATE INDEX IF NOT EXISTS idx_profiles_google_sub ON profiles(google_sub);
CREATE INDEX IF NOT EXISTS idx_videos_availability ON videos(availability_status);

-- RLS for new tables
ALTER TABLE youtube_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_sync_status ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own youtube connection" ON youtube_connections;
CREATE POLICY "Users manage own youtube connection" ON youtube_connections FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Public read source health" ON source_sync_status;
CREATE POLICY "Public read source health" ON source_sync_status FOR SELECT USING (TRUE);

DO $$ BEGIN
    REVOKE SELECT (access_token, refresh_token) ON youtube_connections FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
