-- Migration 006: Complete YouTube Channel Identity, Playlists & Sync Tracking
-- Non-destructive incremental migration preserving all existing rows.

ALTER TABLE youtube_connections ADD COLUMN IF NOT EXISTS uploads_playlist_id TEXT NOT NULL DEFAULT '';
ALTER TABLE youtube_connections ADD COLUMN IF NOT EXISTS likes_playlist_id TEXT NOT NULL DEFAULT '';
ALTER TABLE youtube_connections ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
