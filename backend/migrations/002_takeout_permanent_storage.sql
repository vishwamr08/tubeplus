-- TubePlus migration 002: Permanent YouTube Takeout import status, resumable jobs,
-- incremental history storage, and metadata recovery cache.
-- Fully additive & idempotent — never deletes existing history records.
-- Apply automatically on backend startup when DATABASE_URL is set, or manually via:
--   psql "$DATABASE_URL" -f backend/migrations/002_takeout_permanent_storage.sql

create extension if not exists "pgcrypto";

-- Extend existing imported_watch_history table safely
alter table public.imported_watch_history
  add column if not exists original_title text not null default '',
  add column if not exists thumbnail_url text not null default '',
  add column if not exists playlist_id text not null default '',
  add column if not exists playlist_title text not null default '',
  add column if not exists import_batch_id text not null default '',
  add column if not exists metadata_status text not null default 'pending',
  add column if not exists metadata_attempts integer not null default 0,
  add column if not exists metadata_last_attempt_at timestamptz,
  add column if not exists metadata_error text not null default '',
  add column if not exists is_short boolean not null default false,
  add column if not exists duration_seconds integer not null default 0,
  add column if not exists channel_avatar text not null default '',
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_imported_watch_history_metadata_queue
  on public.imported_watch_history (user_id, metadata_status, metadata_attempts, watched_at desc nulls last)
  where metadata_status in ('pending', 'failed') and source_id not like 'missing_%';

create index if not exists idx_imported_watch_history_batch
  on public.imported_watch_history (user_id, import_batch_id);

create index if not exists idx_imported_watch_history_dedupe_ts
  on public.imported_watch_history (user_id, video_id, watched_at)
  where watched_at is not null;

-- Account-specific permanent Takeout import status (source of truth for one-time initial upload)
create table if not exists public.takeout_import_status (
  user_id text primary key,
  google_sub text not null default '',
  status text not null default 'NOT_IMPORTED'
    check (status in ('NOT_IMPORTED', 'UPLOAD_PENDING', 'PROCESSING', 'COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED')),
  initial_completed_at timestamptz,
  last_successful_import_at timestamptz,
  active_job_id text not null default '',
  total_records_detected integer not null default 0,
  valid_video_records integer not null default 0,
  successfully_imported integer not null default 0,
  failed_records integer not null default 0,
  duplicate_records_skipped integer not null default 0,
  metadata_recovered integer not null default 0,
  metadata_unavailable integer not null default 0,
  processing_checkpoint text not null default '',
  import_version integer not null default 1,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Individual Takeout import jobs (supports progress polling, crash recovery, and checkpoint resume)
create table if not exists public.takeout_import_jobs (
  job_id text primary key,
  user_id text not null,
  google_sub text not null default '',
  filename text not null default '',
  source_entry text not null default '',
  file_format text not null default '',
  file_size_bytes bigint not null default 0,
  staged_file_path text not null default '',
  status text not null default 'UPLOAD_PENDING'
    check (status in ('NOT_IMPORTED', 'UPLOAD_PENDING', 'PROCESSING', 'COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED')),
  phase text not null default 'uploaded'
    check (phase in ('uploaded', 'validating', 'parsing', 'saving', 'recovering_metadata', 'completed', 'partially_completed', 'failed')),
  total_records_detected integer not null default 0,
  valid_video_records integer not null default 0,
  records_processed integer not null default 0,
  successfully_imported integer not null default 0,
  existing_records_skipped integer not null default 0,
  metadata_recovered integer not null default 0,
  metadata_unavailable integer not null default 0,
  failed_records integer not null default 0,
  last_completed_batch integer not null default -1,
  processing_checkpoint text not null default '',
  import_version integer not null default 1,
  is_incremental boolean not null default false,
  duration_ms bigint not null default 0,
  last_error text not null default '',
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_takeout_import_jobs_user
  on public.takeout_import_jobs (user_id, updated_at desc);

-- Shared video metadata cache so resolved YouTube videos are never re-fetched unnecessarily
create table if not exists public.takeout_video_metadata_cache (
  video_id text primary key,
  title text not null default '',
  channel_name text not null default '',
  channel_id text not null default '',
  channel_url text not null default '',
  channel_avatar text not null default '',
  thumbnail_url text not null default '',
  duration_seconds integer not null default 0,
  is_short boolean not null default false,
  availability text not null default 'available',
  metadata_status text not null default 'pending'
    check (metadata_status in ('resolved', 'unavailable', 'pending', 'failed')),
  provider text not null default '',
  attempts integer not null default 0,
  last_error text not null default '',
  expires_at timestamptz not null default (now() + interval '30 days'),
  updated_at timestamptz not null default now()
);

create index if not exists idx_takeout_meta_cache_expires
  on public.takeout_video_metadata_cache (expires_at);

-- Users table for cross-device account identity persistence when PostgreSQL is enabled
create table if not exists public.app_users (
  id text primary key,
  username text not null unique,
  email text not null unique,
  password_hash text not null default '',
  display_name text not null default '',
  avatar_url text not null default '',
  bio text not null default '',
  role text not null default 'user',
  google_sub text unique,
  auth_provider text not null default 'local',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security (Supabase service-role / direct DATABASE_URL bypasses RLS; anon/auth users stay isolated)
alter table public.takeout_import_status enable row level security;
alter table public.takeout_import_jobs enable row level security;
alter table public.takeout_video_metadata_cache enable row level security;
alter table public.app_users enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'takeout_import_status' and policyname = 'Users manage own takeout_import_status'
  ) then
    create policy "Users manage own takeout_import_status" on public.takeout_import_status
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'takeout_import_jobs' and policyname = 'Users manage own takeout_import_jobs'
  ) then
    create policy "Users manage own takeout_import_jobs" on public.takeout_import_jobs
      for all using (auth.uid()::text = user_id) with check (auth.uid()::text = user_id);
  end if;
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'takeout_video_metadata_cache' and policyname = 'Authenticated users read metadata cache'
  ) then
    create policy "Authenticated users read metadata cache" on public.takeout_video_metadata_cache
      for select using (auth.role() = 'authenticated');
  end if;
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'app_users' and policyname = 'Users read own app_users'
  ) then
    create policy "Users read own app_users" on public.app_users
      for select using (auth.uid()::text = id);
  end if;
end $$;
