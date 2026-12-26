-- TubePlus Supabase PostgreSQL schema for Watch History, Takeout Imports, and Downloads
-- Apply manually in Supabase SQL Editor or via psql "$DATABASE_URL" -f backend/migrations/001_history_and_downloads.sql
-- Note: The live TubePlus Go backend currently runs in stateless snapshot mode when DATABASE_URL is unset.

create extension if not exists "pgcrypto";

create table if not exists public.watch_history (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  video_id text not null,
  source_type text not null default 'youtube',
  title text not null,
  description text not null default '',
  thumbnail_url text not null default '',
  channel_id text not null default '',
  channel_name text not null default '',
  channel_avatar text not null default '',
  duration_seconds integer not null default 0,
  position_seconds integer not null default 0,
  watched_duration_seconds integer not null default 0,
  completion_percent real not null default 0,
  completed boolean not null default false,
  is_short boolean not null default false,
  watched_at timestamptz not null default now(),
  last_watched_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, video_id)
);

create index if not exists idx_watch_history_user_last_watched
  on public.watch_history (user_id, last_watched_at desc);

create table if not exists public.imported_watch_history (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  event_key text not null,
  video_id text not null,
  source_id text not null,
  title text not null,
  video_url text not null default '',
  channel_name text not null default '',
  channel_url text not null default '',
  channel_id text not null default '',
  watched_at timestamptz,
  imported_at timestamptz not null default now(),
  date_label text not null default '',
  availability text not null default 'available',
  timestamp_precision text not null default 'unknown',
  recovery_run_id text not null default '',
  source text not null default 'google_takeout',
  unique (user_id, event_key)
);

create index if not exists idx_imported_watch_history_user_watched
  on public.imported_watch_history (user_id, watched_at desc nulls last);

create index if not exists idx_imported_watch_history_user_video
  on public.imported_watch_history (user_id, video_id);

create index if not exists idx_imported_watch_history_user_channel
  on public.imported_watch_history (user_id, channel_name);

create table if not exists public.history_recovery_runs (
  run_id text primary key,
  user_id text not null,
  source text not null default 'google_takeout',
  status text not null default 'in_progress',
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  batches_received integer not null default 0,
  last_batch_index integer not null default -1,
  total_received integer not null default 0,
  new_events_added integer not null default 0,
  duplicates_skipped integer not null default 0,
  resume_cursor text not null default '',
  note text not null default ''
);

create index if not exists idx_history_recovery_runs_user
  on public.history_recovery_runs (user_id, updated_at desc);

create table if not exists public.video_downloads (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  video_id text not null,
  title text not null,
  description text not null default '',
  channel_id text not null default '',
  channel_name text not null default '',
  thumbnail_url text not null default '',
  duration_seconds integer not null default 0,
  source_type text not null default 'own',
  quality text not null default 'original',
  mime_type text not null default 'video/mp4',
  filename text not null default '',
  file_size_bytes bigint not null default 0,
  bytes_downloaded bigint not null default 0,
  progress integer not null default 0,
  status text not null default 'completed',
  error_message text not null default '',
  local_file_uri text not null default '',
  downloaded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, video_id),
  check (status in ('queued', 'downloading', 'paused', 'completed', 'failed', 'cancelled'))
);

create index if not exists idx_video_downloads_user_updated
  on public.video_downloads (user_id, updated_at desc);

alter table public.watch_history enable row level security;
alter table public.imported_watch_history enable row level security;
alter table public.history_recovery_runs enable row level security;
alter table public.video_downloads enable row level security;

create policy "Users manage own watch_history" on public.watch_history
  for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);

create policy "Users manage own imported_watch_history" on public.imported_watch_history
  for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);

create policy "Users manage own history_recovery_runs" on public.history_recovery_runs
  for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);

create policy "Users manage own video_downloads" on public.video_downloads
  for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
