-- Migration 007: Language & Data-Saving Mode Preferences + User Feedback
-- Non-destructive incremental migration preserving all existing rows.

ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS data_saver_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en';

CREATE TABLE IF NOT EXISTS user_feedback (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'general',
    message TEXT NOT NULL,
    app_version TEXT NOT NULL DEFAULT '1.0.0',
    platform TEXT NOT NULL DEFAULT 'web',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
