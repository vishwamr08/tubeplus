-- Migration 004: YouTube-Only Platform Schema Fixes & Indexes
-- Non-destructive incremental migration preserving all existing data.

-- 1. Allow 'draft' visibility status for Creator Studio uploads alongside processing/ready/failed
ALTER TABLE videos DROP CONSTRAINT IF EXISTS videos_status_check;
ALTER TABLE videos ADD CONSTRAINT videos_status_check
    CHECK (status IN ('processing', 'ready', 'draft', 'failed'));

-- 2. Default preferred_sources to YouTube-only for newly created preference rows
ALTER TABLE user_preferences ALTER COLUMN preferred_sources SET DEFAULT ARRAY['youtube'];

-- 3. Seed standard YouTube Home/Filter categories safely
INSERT INTO video_categories (name, slug, sort_order) VALUES
    ('Technology', 'technology', 1),
    ('Education', 'education', 2),
    ('Gaming', 'gaming', 3),
    ('Music', 'music', 4),
    ('Entertainment', 'entertainment', 5),
    ('Science', 'science', 6),
    ('Sports', 'sports', 7),
    ('News', 'news', 8),
    ('Programming', 'programming', 9)
ON CONFLICT (slug) DO NOTHING;

-- 4. Query optimization indexes for YouTube discovery & channel pages
CREATE INDEX IF NOT EXISTS idx_videos_source_published ON videos(source_type, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_channel_status ON videos(channel_id, status);
