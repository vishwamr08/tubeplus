-- Migration 005: Channel Statistics (View Count, Hidden Subscriber Count) & Playback/Download Settings
-- Non-destructive incremental migration preserving all existing rows.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS view_count BIGINT NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS hidden_subscriber_count BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE youtube_connections ADD COLUMN IF NOT EXISTS view_count BIGINT NOT NULL DEFAULT 0;
ALTER TABLE youtube_connections ADD COLUMN IF NOT EXISTS hidden_subscriber_count BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS pip_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS default_quality TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS download_quality TEXT NOT NULL DEFAULT '720p';

CREATE INDEX IF NOT EXISTS idx_channels_source_id ON channels(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_videos_public_ready_published ON videos(source_type, status, is_public, published_at DESC);
