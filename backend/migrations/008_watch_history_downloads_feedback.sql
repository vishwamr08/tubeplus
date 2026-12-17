-- Migration 008: Watch History Metrics, Pause Toggle, Downloads Metadata, and Recommendation Feedback
-- Non-destructive incremental migration preserving all existing tables and rows.

-- 1. Watch history pause preference
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS history_paused BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Rich watch history duration, completion, and rewatch tracking
ALTER TABLE watch_history ADD COLUMN IF NOT EXISTS watched_duration_seconds INT NOT NULL DEFAULT 0;
ALTER TABLE watch_history ADD COLUMN IF NOT EXISTS duration_seconds INT NOT NULL DEFAULT 0;
ALTER TABLE watch_history ADD COLUMN IF NOT EXISTS completion_percent DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE watch_history ADD COLUMN IF NOT EXISTS watch_count INT NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_watch_history_user_completed ON watch_history(user_id, completed, watched_at DESC);

-- 3. Downloads metadata persistence (synced across sessions while respecting DRM/device storage)
CREATE TABLE IF NOT EXISTS downloads_metadata (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    channel_id TEXT NOT NULL DEFAULT '',
    channel_name TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT 'own',
    quality TEXT NOT NULL DEFAULT 'original',
    mime_type TEXT NOT NULL DEFAULT 'video/mp4',
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'completed',
    error_message TEXT NOT NULL DEFAULT '',
    local_file_uri TEXT NOT NULL DEFAULT '',
    downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, video_id)
);

CREATE INDEX IF NOT EXISTS idx_downloads_metadata_user_time ON downloads_metadata(user_id, downloaded_at DESC);

-- 4. Recommendation feedback (Not interested / Don't recommend channel)
CREATE TABLE IF NOT EXISTS recommendation_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL DEFAULT '',
    channel_id TEXT NOT NULL DEFAULT '',
    feedback_type TEXT NOT NULL CHECK (feedback_type IN ('not_interested', 'dont_recommend_channel')),
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, video_id, channel_id, feedback_type)
);

CREATE INDEX IF NOT EXISTS idx_rec_feedback_user ON recommendation_feedback(user_id, feedback_type, created_at DESC);

-- RLS Policies
ALTER TABLE downloads_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE recommendation_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own downloads metadata" ON downloads_metadata;
CREATE POLICY "Users manage own downloads metadata" ON downloads_metadata FOR ALL USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users manage own recommendation feedback" ON recommendation_feedback;
CREATE POLICY "Users manage own recommendation feedback" ON recommendation_feedback FOR ALL USING (user_id = auth.uid());
