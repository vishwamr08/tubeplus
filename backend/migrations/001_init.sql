-- TubePlus Supabase PostgreSQL Schema
-- Milestone 4: 15 core tables, foreign keys, indexes, and Row-Level Security (RLS)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. profiles
CREATE TABLE IF NOT EXISTS profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar_url TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. user_preferences
CREATE TABLE IF NOT EXISTS user_preferences (
    user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    theme TEXT NOT NULL DEFAULT 'dark',
    preferred_categories TEXT[] NOT NULL DEFAULT '{}',
    preferred_sources TEXT[] NOT NULL DEFAULT ARRAY['youtube', 'peertube', 'own'],
    ai_personalization_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    autoplay_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. video_categories
CREATE TABLE IF NOT EXISTS video_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. channels
CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    owner_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('youtube', 'peertube', 'own')),
    source_id TEXT NOT NULL,
    name TEXT NOT NULL,
    handle TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    banner_url TEXT NOT NULL DEFAULT '',
    subscribers_count BIGINT NOT NULL DEFAULT 0,
    videos_count BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_type, source_id)
);

-- 5. videos
CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    owner_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    category_id UUID REFERENCES video_categories(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('youtube', 'peertube', 'own')),
    source_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    duration_seconds INT NOT NULL DEFAULT 0,
    views_count BIGINT NOT NULL DEFAULT 0,
    likes_count BIGINT NOT NULL DEFAULT 0,
    is_short BOOLEAN NOT NULL DEFAULT FALSE,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    downloadable BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('processing', 'ready', 'failed')),
    transcript TEXT NOT NULL DEFAULT '',
    tags TEXT[] NOT NULL DEFAULT '{}',
    published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (source_type, source_id)
);

-- 6. video_sources (separate source metadata & playable asset references)
CREATE TABLE IF NOT EXISTS video_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('youtube', 'peertube', 'own')),
    source_id TEXT NOT NULL,
    instance_url TEXT NOT NULL DEFAULT '',
    hls_path TEXT NOT NULL DEFAULT '',
    mp4_path TEXT NOT NULL DEFAULT '',
    captions_path TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL DEFAULT 'video/mp4',
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (video_id)
);

-- 7. watch_history
CREATE TABLE IF NOT EXISTS watch_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    position_seconds INT NOT NULL DEFAULT 0,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    watched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, video_id)
);

-- 8. playlists
CREATE TABLE IF NOT EXISTS playlists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. playlist_items
CREATE TABLE IF NOT EXISTS playlist_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    position INT NOT NULL DEFAULT 0,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (playlist_id, video_id)
);

-- 10. subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, channel_id)
);

-- 11. liked_videos
CREATE TABLE IF NOT EXISTS liked_videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, video_id)
);

-- 12. watch_later
CREATE TABLE IF NOT EXISTS watch_later (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, video_id)
);

-- 13. comments
CREATE TABLE IF NOT EXISTS comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    likes_count BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. watch_sessions (Watch Together rooms)
CREATE TABLE IF NOT EXISTS watch_sessions (
    room_code CHAR(6) PRIMARY KEY,
    host_user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('youtube', 'peertube', 'own')),
    source_id TEXT NOT NULL,
    video_title TEXT NOT NULL DEFAULT '',
    position_ms BIGINT NOT NULL DEFAULT 0,
    anchor_ms BIGINT NOT NULL DEFAULT 0,
    is_playing BOOLEAN NOT NULL DEFAULT FALSE,
    playback_rate DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. watch_session_members
CREATE TABLE IF NOT EXISTS watch_session_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code CHAR(6) NOT NULL REFERENCES watch_sessions(room_code) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (room_code, user_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_videos_source ON videos(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos(channel_id);
CREATE INDEX IF NOT EXISTS idx_videos_category ON videos(category_id);
CREATE INDEX IF NOT EXISTS idx_videos_published ON videos(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_watch_history_user_time ON watch_history(user_id, watched_at DESC);
CREATE INDEX IF NOT EXISTS idx_playlist_items_pl_pos ON playlist_items(playlist_id, position);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_liked_videos_user ON liked_videos(user_id);
CREATE INDEX IF NOT EXISTS idx_watch_later_user ON watch_later(user_id);
CREATE INDEX IF NOT EXISTS idx_comments_video_time ON comments(video_id, created_at DESC);

-- Seed default categories
INSERT INTO video_categories (name, slug, sort_order) VALUES
    ('Programming', 'programming', 1),
    ('Education', 'education', 2),
    ('Science', 'science', 3),
    ('Technology', 'technology', 4),
    ('Music', 'music', 5),
    ('Documentary', 'documentary', 6),
    ('Gaming', 'gaming', 7)
ON CONFLICT (slug) DO NOTHING;

-- Row-Level Security (RLS) for Supabase
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE watch_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE playlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE liked_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE watch_later ENABLE ROW LEVEL SECURITY;
ALTER TABLE comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE watch_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE watch_session_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE video_categories ENABLE ROW LEVEL SECURITY;

-- Public read policies for catalog data
DROP POLICY IF EXISTS "Public read categories" ON video_categories;
CREATE POLICY "Public read categories" ON video_categories FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Public read channels" ON channels;
CREATE POLICY "Public read channels" ON channels FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Public read ready videos" ON videos;
CREATE POLICY "Public read ready videos" ON videos FOR SELECT USING ((status = 'ready' AND is_public = TRUE) OR owner_user_id = auth.uid());
DROP POLICY IF EXISTS "Public read video sources" ON video_sources;
CREATE POLICY "Public read video sources" ON video_sources FOR SELECT USING (
    EXISTS (SELECT 1 FROM videos v WHERE v.id = video_id AND ((v.status = 'ready' AND v.is_public = TRUE) OR v.owner_user_id = auth.uid()))
);
DROP POLICY IF EXISTS "Public read comments" ON comments;
CREATE POLICY "Public read comments" ON comments FOR SELECT USING (TRUE);

-- Protect password_hash from ever being queried via Supabase PostgREST anon/authenticated roles
DO $$ BEGIN
    REVOKE SELECT (password_hash) ON profiles FROM anon, authenticated;
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

-- Note on auth.uid(): TubePlus Go backend authenticates users via bcrypt + JWT
-- and connects server-side using DATABASE_URL (postgres/service role). Direct
-- PostgREST access remains restricted by the RLS policies above.

-- User-scoped RLS policies
DROP POLICY IF EXISTS "Users read own profile" ON profiles;
CREATE POLICY "Users read own profile" ON profiles FOR SELECT USING (id = auth.uid());
DROP POLICY IF EXISTS "Users update own profile" ON profiles;
CREATE POLICY "Users update own profile" ON profiles FOR UPDATE USING (id = auth.uid());
DROP POLICY IF EXISTS "Users manage own preferences" ON user_preferences;
CREATE POLICY "Users manage own preferences" ON user_preferences FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own videos" ON videos;
CREATE POLICY "Users manage own videos" ON videos FOR ALL USING (owner_user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own watch history" ON watch_history;
CREATE POLICY "Users manage own watch history" ON watch_history FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users read public or own playlists" ON playlists;
CREATE POLICY "Users read public or own playlists" ON playlists FOR SELECT USING (is_public = TRUE OR user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own playlists" ON playlists;
CREATE POLICY "Users manage own playlists" ON playlists FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own playlist items" ON playlist_items;
CREATE POLICY "Users manage own playlist items" ON playlist_items FOR ALL
    USING (EXISTS (SELECT 1 FROM playlists p WHERE p.id = playlist_id AND p.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users manage own subscriptions" ON subscriptions;
CREATE POLICY "Users manage own subscriptions" ON subscriptions FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own liked videos" ON liked_videos;
CREATE POLICY "Users manage own liked videos" ON liked_videos FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own watch later" ON watch_later;
CREATE POLICY "Users manage own watch later" ON watch_later FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users manage own comments" ON comments;
CREATE POLICY "Users manage own comments" ON comments FOR ALL USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users read watch sessions" ON watch_sessions;
CREATE POLICY "Users read watch sessions" ON watch_sessions FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Hosts manage watch sessions" ON watch_sessions;
CREATE POLICY "Hosts manage watch sessions" ON watch_sessions FOR ALL USING (host_user_id = auth.uid());
DROP POLICY IF EXISTS "Members manage watch membership" ON watch_session_members;
CREATE POLICY "Members manage watch membership" ON watch_session_members FOR ALL USING (user_id = auth.uid());
