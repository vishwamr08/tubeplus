import { api, getStoredToken } from '../api/client';
import type {
  HistorySourceCapability,
  HistorySourcesResponse,
  ImportedWatchHistorySummary,
  UserProfile,
  YouTubeConnection,
} from '../types';
import {
  getAccountCheckpoint,
  getAllWatchEvents,
  getLocalHistoryReport,
  LOCAL_HISTORY_DB_UPDATED_EVENT,
  refreshHistoryPersonalizationCache,
  saveAccountCheckpoint,
  upsertWatchEventsBatch,
  type AccountCheckpoint,
  type RawHistoryEventInput,
  type SourceCheckSummary,
} from './historyDb';
import { enrichMissingHistoryMetadata } from './historyMetadata';
import { getIDBValue, hydrateLocalFirstFromIDB, normalizeScope, queryTakeoutArchive } from './indexedDb';
import { localStore } from './localStore';

export const STANDALONE_RECOVERY_STATUS_EVENT = 'tubeplus-standalone-recovery-status';
const STATUS_STORAGE_KEY = 'tubeplus_standalone_recovery_status_v1';

export type RecoveryTrigger =
  | 'startup'
  | 'auth_success'
  | 'account_switch'
  | 'reconnect'
  | 'resume_interrupted'
  | 'permission_change'
  | 'online'
  | 'manual';

export interface StandaloneRecoveryStatus {
  accountKey: string;
  userId?: string;
  email?: string;
  channelTitle?: string;
  channelId?: string;
  youtubeConnected: boolean;
  youtubeHasReadScope: boolean;
  grantedScopes: string[];
  state: 'idle' | 'running' | 'completed' | 'partial' | 'unavailable' | 'interrupted' | 'error' | 'offline';
  activeStage: string | null;
  trigger: RecoveryTrigger | null;
  lastRunId: string | null;
  lastRunAt: string | null;
  lastSuccessfulAt: string | null;
  lastCheckpoint: string | null;
  migratedCount: number;
  recoveredCount: number;
  duplicatesSkipped: number;
  enrichedCount: number;
  totalLocalEvents: number;
  uniqueVideos: number;
  repeatedWatches: number;
  dataPortabilityEnabled: boolean;
  dataPortabilityConnected: boolean;
  dataPortabilityJobId: string | null;
  dataPortabilityState: string | null;
  externalYouTubeObservable: boolean;
  externalYouTubeNote: string;
  coverageSummary: string;
  sources: HistorySourceCapability[];
  lastError: string | null;
  updatedAt: string;
}

const DEFAULT_EXTERNAL_NOTE =
  'TubePlus cannot observe future watches made on youtube.com outside TubePlus because browser same-origin rules and Google APIs do not expose live YouTube watch activity.';

const DEFAULT_STATUS: StandaloneRecoveryStatus = {
  accountKey: 'guest',
  youtubeConnected: false,
  youtubeHasReadScope: false,
  grantedScopes: [],
  state: 'idle',
  activeStage: null,
  trigger: null,
  lastRunId: null,
  lastRunAt: null,
  lastSuccessfulAt: null,
  lastCheckpoint: null,
  migratedCount: 0,
  recoveredCount: 0,
  duplicatesSkipped: 0,
  enrichedCount: 0,
  totalLocalEvents: 0,
  uniqueVideos: 0,
  repeatedWatches: 0,
  dataPortabilityEnabled: false,
  dataPortabilityConnected: false,
  dataPortabilityJobId: null,
  dataPortabilityState: null,
  externalYouTubeObservable: false,
  externalYouTubeNote: DEFAULT_EXTERNAL_NOTE,
  coverageSummary: 'Ready to recover accessible history automatically without any browser extension.',
  sources: [],
  lastError: null,
  updatedAt: new Date().toISOString(),
};

let currentStatus: StandaloneRecoveryStatus = loadPersistedStatus();
let activeAccountContext: {
  accountKey: string;
  user?: UserProfile | null;
  youtubeConnected?: boolean;
  youtubeHasReadScope?: boolean;
  youtubeChannel?: YouTubeConnection | null;
} = { accountKey: 'guest' };

const inFlightByAccount = new Map<string, Promise<StandaloneRecoveryStatus>>();
let coordinatorAbortToken = 0;

function loadPersistedStatus(): StandaloneRecoveryStatus {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_STATUS };
  try {
    const raw = localStorage.getItem(STATUS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATUS };
    const parsed = JSON.parse(raw) as Partial<StandaloneRecoveryStatus>;
    // Never leave stale "running" state across reloads without resuming
    return {
      ...DEFAULT_STATUS,
      ...parsed,
      state: parsed.state === 'running' ? 'interrupted' : parsed.state || 'idle',
      activeStage: null,
      externalYouTubeObservable: false,
    };
  } catch {
    return { ...DEFAULT_STATUS };
  }
}

function emitStatus(patch: Partial<StandaloneRecoveryStatus>): StandaloneRecoveryStatus {
  currentStatus = {
    ...currentStatus,
    ...patch,
    externalYouTubeObservable: false,
    updatedAt: new Date().toISOString(),
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STATUS_STORAGE_KEY, JSON.stringify(currentStatus));
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STANDALONE_RECOVERY_STATUS_EVENT, { detail: currentStatus }));
  }
  return currentStatus;
}

export function getStandaloneRecoveryStatus(): StandaloneRecoveryStatus {
  return currentStatus;
}

export function deriveAccountKey(user?: UserProfile | null, channel?: YouTubeConnection | null): string {
  if (!user?.id) return 'guest';
  if (channel?.channelId) return `acct_${user.id}_${channel.channelId}`;
  return `acct_${user.id}`;
}

export function resetRecoveryCoordinatorForTests(): void {
  coordinatorAbortToken++;
  inFlightByAccount.clear();
  activeAccountContext = { accountKey: 'guest' };
  currentStatus = { ...DEFAULT_STATUS };
}

function buildFallbackLocalSources(opts: {
  authenticated: boolean;
  localPlaybackCount: number;
  legacyMigratedCount: number;
  storedImportsCount: number;
  online: boolean;
}): HistorySourceCapability[] {
  const checkedAt = new Date().toISOString();
  return [
    {
      id: 'tubeplus_playback',
      name: 'TubePlus In-App Playback',
      category: 'local_playback',
      authSupported: true,
      historicalAccessible: true,
      paginationSupported: true,
      timestampsAvailable: true,
      suitableForThirdParty: true,
      status: 'available',
      itemCount: opts.localPlaybackCount,
      reason: 'Automatically captures videos and Shorts watched inside TubePlus locally in IndexedDB.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'local_legacy_migration',
      name: 'Previously Stored Local TubePlus Records',
      category: 'account_storage',
      authSupported: true,
      historicalAccessible: true,
      paginationSupported: true,
      timestampsAvailable: true,
      suitableForThirdParty: true,
      status: opts.legacyMigratedCount > 0 ? 'synced' : 'available',
      itemCount: opts.legacyMigratedCount,
      reason: 'Existing IndexedDB records (including any legacy extension or Takeout archives) are migrated automatically and preserved.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'tubeplus_stored_imports',
      name: 'Previously Authorized Stored Datasets',
      category: 'account_storage',
      authSupported: opts.authenticated,
      historicalAccessible: opts.storedImportsCount > 0,
      paginationSupported: true,
      timestampsAvailable: true,
      suitableForThirdParty: true,
      status: opts.storedImportsCount > 0 ? 'synced' : opts.online && opts.authenticated ? 'not_connected' : 'unavailable',
      itemCount: opts.storedImportsCount,
      reason: opts.online
        ? 'Previously authorized datasets stored on your TubePlus account are recovered automatically.'
        : 'Offline — will check account-stored datasets when back online.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'youtube_data_api_watch_history',
      name: 'YouTube Data API v3 (watchHistory / HL)',
      category: 'unavailable_api',
      authSupported: true,
      historicalAccessible: false,
      paginationSupported: false,
      timestampsAvailable: false,
      suitableForThirdParty: false,
      status: 'unavailable',
      reason:
        'Google deprecated and disabled YouTube Data API v3 watchHistory (HL) in 2016. OAuth youtube.readonly tokens cannot retrieve private YouTube watch history.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'google_data_portability',
      name: 'Google Data Portability API (myactivity.youtube)',
      category: 'official_api',
      authSupported: true,
      historicalAccessible: false,
      paginationSupported: false,
      timestampsAvailable: true,
      suitableForThirdParty: false,
      status: 'requires_approval',
      requiresSeparateOAuth: true,
      regionRestriction: 'EEA, UK, and Switzerland only',
      reason:
        'Requires separate OAuth approval from Google and is restricted to EEA, UK, and Switzerland accounts.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'google_my_activity_web',
      name: 'Google My Activity Interface',
      category: 'unavailable_api',
      authSupported: false,
      historicalAccessible: false,
      paginationSupported: false,
      timestampsAvailable: false,
      suitableForThirdParty: false,
      status: 'unavailable',
      reason: 'Google does not offer a public REST API for My Activity. Scraping private pages or extracting cookies is not permitted.',
      lastCheckedAt: checkedAt,
    },
    {
      id: 'google_takeout_fallback',
      name: 'Google Takeout Export (Optional Fallback)',
      category: 'manual_fallback',
      authSupported: false,
      historicalAccessible: true,
      paginationSupported: false,
      timestampsAvailable: true,
      suitableForThirdParty: true,
      status: 'manual_fallback',
      reason: 'Optional manual fallback only; not required for automatic TubePlus operation.',
      lastCheckedAt: checkedAt,
    },
  ];
}

/**
 * Idempotently migrates existing history records already stored in legacy TubePlus stores:
 *  - `tubeplus_local_first_v1` (`watchHistory`)
 *  - `tubeplus_takeout_archive_v1` (paginated)
 *  - `takeout_history::<scope>` KV summary
 * Existing `chrome_extension` records inside `tubeplus_watch_history_v2` are strictly preserved!
 */
export async function migrateLegacyHistoryRecords(
  userId?: string | null,
  accountKey = 'guest',
  runId?: string,
): Promise<{ added: number; duplicatesSkipped: number; failed: number }> {
  await hydrateLocalFirstFromIDB();
  const scope = normalizeScope(userId);
  let totalAdded = 0;
  let totalDups = 0;
  let totalFailed = 0;

  // 1. Legacy TubePlus playback history (`tubeplus_local_first_v1`)
  const legacyLocal = localStore.listWatchHistory(scope);
  if (legacyLocal.length > 0) {
    const batch: RawHistoryEventInput[] = legacyLocal.map((v) => ({
      eventKey: `legacy_tp::${scope}::${v.id}`,
      videoId: v.id,
      sourceId: v.id.replace(/^(yt_|own_)/, '') || v.sourceId,
      title: v.title,
      channelName: v.channelName,
      channelId: v.channelId,
      channelAvatar: v.channelAvatar,
      thumbnailUrl: v.thumbnailUrl,
      videoUrl: v.sourceUrl || (v.sourceType === 'youtube' ? `https://www.youtube.com/watch?v=${v.sourceId || v.id.replace(/^yt_/, '')}` : ''),
      durationSeconds: v.durationSeconds,
      positionSeconds: v.watchProgressSeconds,
      watchDurationSeconds: v.watchDurationSeconds,
      completionPercent: v.completionPercent,
      completed: v.completed,
      watchedAt: v.watchedAt || null,
      lastWatchedAt: v.watchedAt || null,
      timestampPrecision: v.watchedAt ? 'exact' : 'unknown',
      availability: 'available',
      source: 'tubeplus',
      watchSource: v.isShort ? 'tubeplus_shorts' : 'tubeplus_player',
      recoverySource: 'local_indexeddb_migration',
      accountKey,
      isShort: v.isShort,
    }));
    const res = await upsertWatchEventsBatch(batch, {
      source: 'tubeplus',
      runId,
      accountKey,
      coverageStatus: 'partial',
      lastCheckpoint: `migrated_local:${batch.length}`,
    });
    totalAdded += res.added;
    totalDups += res.duplicatesSkipped;
    totalFailed += res.failed;
  }

  // 2. Legacy `tubeplus_takeout_archive_v1` IndexedDB archive (paginated, max 5,000 per pass)
  let offset = 0;
  let migratedArchiveAny = false;
  const pageSize = 500;
  while (offset < 5000) {
    const page = await queryTakeoutArchive(scope, { offset, limit: pageSize });
    if (!page || page.items.length === 0) break;
    migratedArchiveAny = true;
    const batch: RawHistoryEventInput[] = page.items.map((item) => ({
      eventKey: item.eventKey || item.id || `legacy_to::${item.videoId}::${item.watchedAt || item.dateLabel || ''}`,
      videoId: item.videoId,
      sourceId: item.sourceId,
      title: item.title,
      videoUrl: item.videoUrl,
      channelName: item.channelName,
      channelId: item.channelId,
      channelUrl: item.channelUrl,
      watchedAt: item.watchedAt || null,
      dateLabel: item.dateLabel,
      timestampPrecision: item.timestampPrecision,
      availability: item.availability,
      source: item.source || 'google_takeout',
      watchSource: 'legacy_takeout_archive',
      recoverySource: 'local_indexeddb_migration',
      accountKey,
    }));
    const res = await upsertWatchEventsBatch(batch, {
      source: 'google_takeout',
      runId,
      accountKey,
      coverageStatus: 'partial',
      lastCheckpoint: `migrated_archive:${offset + page.items.length}`,
    });
    totalAdded += res.added;
    totalDups += res.duplicatesSkipped;
    totalFailed += res.failed;
    if (!page.hasMore) break;
    offset += page.items.length;
  }

  // 3. Legacy KV summary fallback (`takeout_history::<scope>`) if no archive DB existed
  if (!migratedArchiveAny) {
    const kvTakeout = getIDBValue<ImportedWatchHistorySummary>(`takeout_history::${scope}`);
    if (kvTakeout?.items?.length) {
      const batch: RawHistoryEventInput[] = kvTakeout.items.map((item) => ({
        eventKey: item.eventKey || item.id || `legacy_tokv::${item.videoId}::${item.watchedAt || item.dateLabel || ''}`,
        videoId: item.videoId,
        sourceId: item.sourceId,
        title: item.title,
        videoUrl: item.videoUrl,
        channelName: item.channelName,
        channelId: item.channelId,
        channelUrl: item.channelUrl,
        watchedAt: item.watchedAt || null,
        dateLabel: item.dateLabel,
        timestampPrecision: item.timestampPrecision,
        availability: item.availability,
        source: item.source || 'google_takeout',
        watchSource: 'legacy_takeout_summary',
        recoverySource: 'local_indexeddb_migration',
        accountKey,
      }));
      const res = await upsertWatchEventsBatch(batch, {
        source: 'google_takeout',
        runId,
        accountKey,
        coverageStatus: 'partial',
        lastCheckpoint: `migrated_summary:${batch.length}`,
      });
      totalAdded += res.added;
      totalDups += res.duplicatesSkipped;
      totalFailed += res.failed;
    }
  }

  return { added: totalAdded, duplicatesSkipped: totalDups, failed: totalFailed };
}

function buildSourceCheckMap(sources: HistorySourceCapability[]): Record<string, SourceCheckSummary> {
  const out: Record<string, SourceCheckSummary> = {};
  for (const s of sources) {
    out[s.id] = {
      id: s.id,
      name: s.name,
      status: s.status,
      itemCount: s.itemCount,
      reason: s.reason,
      checkedAt: s.lastCheckedAt,
    };
  }
  return out;
}

/**
 * Runs the standalone automatic history recovery pipeline for the active account.
 * Deduplicated by an in-flight mutex per accountKey so concurrent triggers never race.
 */
export async function triggerStandaloneRecovery(
  trigger: RecoveryTrigger = 'manual',
  opts: {
    user?: UserProfile | null;
    youtubeConnected?: boolean;
    youtubeHasReadScope?: boolean;
    youtubeChannel?: YouTubeConnection | null;
    force?: boolean;
  } = {},
): Promise<StandaloneRecoveryStatus> {
  const user = opts.user !== undefined ? opts.user : activeAccountContext.user;
  const ytChannel = opts.youtubeChannel !== undefined ? opts.youtubeChannel : activeAccountContext.youtubeChannel;
  const accountKey = deriveAccountKey(user, ytChannel);

  if (inFlightByAccount.has(accountKey)) {
    return inFlightByAccount.get(accountKey)!;
  }

  const runToken = ++coordinatorAbortToken;
  const work = (async (): Promise<StandaloneRecoveryStatus> => {
    const isStale = () => runToken !== coordinatorAbortToken;
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const hasAuthToken = Boolean(getStoredToken());
    const runId = `sa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();

    const prevCheckpoint = await getAccountCheckpoint(accountKey);
    const effectiveTrigger: RecoveryTrigger =
      prevCheckpoint?.status === 'interrupted' && trigger === 'startup' ? 'resume_interrupted' : trigger;

    emitStatus({
      accountKey,
      userId: user?.id,
      email: user?.email,
      channelId: ytChannel?.channelId,
      channelTitle: ytChannel?.channelTitle,
      youtubeConnected: Boolean(opts.youtubeConnected ?? activeAccountContext.youtubeConnected ?? ytChannel),
      youtubeHasReadScope: Boolean(
        opts.youtubeHasReadScope ?? activeAccountContext.youtubeHasReadScope ?? currentStatus.youtubeHasReadScope,
      ),
      state: 'running',
      activeStage: 'Checking existing local history & checkpoints…',
      trigger: effectiveTrigger,
      lastRunId: runId,
      lastRunAt: nowIso,
      lastError: null,
    });

    const runningCheckpoint: AccountCheckpoint = {
      accountKey,
      userId: user?.id,
      email: user?.email,
      channelId: ytChannel?.channelId,
      channelTitle: ytChannel?.channelTitle,
      lastRunId: runId,
      lastRunAt: nowIso,
      lastSuccessfulAt: prevCheckpoint?.lastSuccessfulAt ?? null,
      lastCheckpoint: prevCheckpoint?.lastCheckpoint ?? 'starting',
      importsResumeOffset: prevCheckpoint?.importsResumeOffset ?? 0,
      dataPortabilityJobId: prevCheckpoint?.dataPortabilityJobId ?? null,
      dataPortabilityState: prevCheckpoint?.dataPortabilityState ?? null,
      status: 'running',
      sourcesChecked: prevCheckpoint?.sourcesChecked ?? {},
      totalEvents: prevCheckpoint?.totalEvents ?? 0,
      uniqueVideos: prevCheckpoint?.uniqueVideos ?? 0,
      repeatedWatches: prevCheckpoint?.repeatedWatches ?? 0,
      duplicatesSkipped: prevCheckpoint?.duplicatesSkipped ?? 0,
      interrupted: false,
      updatedAt: nowIso,
    };
    await saveAccountCheckpoint(runningCheckpoint);

    let migratedAdded = 0;
    let recoveredAdded = 0;
    let duplicatesSkipped = 0;
    let enrichedCount = 0;
    let importsOffset = prevCheckpoint?.importsResumeOffset ?? 0;
    let dpJobId = prevCheckpoint?.dataPortabilityJobId ?? null;
    let dpState = prevCheckpoint?.dataPortabilityState ?? null;
    let dpEnabled = currentStatus.dataPortabilityEnabled;
    let dpConnected = currentStatus.dataPortabilityConnected;
    let sourcesResp: HistorySourcesResponse | null = null;
    let lastError: string | null = null;
    let partial = false;
    let checkpointLabel = 'migrated_local';

    try {
      // Stage 1: Idempotently migrate legacy local TubePlus stores (preserving existing chrome_extension records!)
      const mig = await migrateLegacyHistoryRecords(user?.id, accountKey, runId);
      migratedAdded = mig.added;
      duplicatesSkipped += mig.duplicatesSkipped;
      if (isStale()) return currentStatus;

      // Stage 2: Online remote recovery (TubePlus account history, stored imports, official sources probe)
      if (isOnline && hasAuthToken && user?.id) {
        // 2a. Probe official source matrix honestly
        emitStatus({ activeStage: 'Checking authorized Google & YouTube data sources…' });
        try {
          sourcesResp = await api.getHistorySources();
          dpEnabled = Boolean(sourcesResp.dataPortabilityEnabled);
          dpConnected = Boolean(sourcesResp.dataPortabilityConnected);
          if (sourcesResp.dataPortabilityLastJobId && !dpJobId) {
            dpJobId = sourcesResp.dataPortabilityLastJobId;
            dpState = sourcesResp.dataPortabilityLastJobState || null;
          }
          emitStatus({
            youtubeConnected: sourcesResp.youtubeConnected,
            youtubeHasReadScope: sourcesResp.youtubeHasReadScope,
            grantedScopes: sourcesResp.grantedScopes || [],
            channelTitle: sourcesResp.youtubeChannelTitle || ytChannel?.channelTitle,
            channelId: sourcesResp.youtubeChannelId || ytChannel?.channelId,
            dataPortabilityEnabled: dpEnabled,
            dataPortabilityConnected: dpConnected,
            externalYouTubeNote: sourcesResp.externalYouTubeNote || DEFAULT_EXTERNAL_NOTE,
            sources: sourcesResp.sources,
          });
        } catch {
          // Proceed with local + remaining endpoints if sources probe temporarily fails
        }
        if (isStale()) return currentStatus;

        // 2b. Recover TubePlus account watch history (synced across devices)
        emitStatus({ activeStage: 'Syncing TubePlus account watch history…' });
        try {
          const histRes = await api.getHistory();
          const items = histRes.items || [];
          if (items.length > 0) {
            const batch: RawHistoryEventInput[] = items.map((v) => ({
              eventKey: `tp_acct::${user.id}::${v.id}`,
              videoId: v.id,
              sourceId: v.id.replace(/^(yt_|own_)/, '') || v.sourceId,
              title: v.title,
              channelName: v.channelName,
              channelId: v.channelId,
              channelAvatar: v.channelAvatar,
              thumbnailUrl: v.thumbnailUrl,
              videoUrl: v.sourceUrl || (v.sourceType === 'youtube' ? `https://www.youtube.com/watch?v=${v.sourceId || v.id.replace(/^yt_/, '')}` : ''),
              durationSeconds: v.durationSeconds,
              positionSeconds: v.watchProgressSeconds,
              watchDurationSeconds: v.watchDurationSeconds,
              completionPercent: v.completionPercent,
              completed: v.completed,
              watchedAt: v.watchedAt || null,
              lastWatchedAt: v.watchedAt || null,
              timestampPrecision: v.watchedAt ? 'exact' : 'unknown',
              availability: 'available',
              source: 'tubeplus',
              watchSource: v.isShort ? 'tubeplus_shorts' : 'tubeplus_player',
              recoverySource: 'tubeplus_account_api',
              accountKey,
              isShort: v.isShort,
            }));
            const r = await upsertWatchEventsBatch(batch, {
              source: 'tubeplus',
              runId,
              accountKey,
              coverageStatus: 'partial',
              lastCheckpoint: `account_history:${batch.length}`,
            });
            recoveredAdded += r.added;
            duplicatesSkipped += r.duplicatesSkipped;
            checkpointLabel = `account_history:${batch.length}`;
          }
        } catch (err) {
          partial = true;
          lastError = err instanceof Error ? err.message : 'Unable to reach TubePlus account history.';
        }
        if (isStale()) return currentStatus;

        // 2c. Paginate previously authorized imported history datasets on user's TubePlus account
        emitStatus({ activeStage: 'Recovering previously stored authorized datasets…' });
        try {
          const maxPagesPerRun = 40;
          const pageLimit = 250;
          let fetchedPages = 0;
          let needsMetaRecovery = false;
          while (fetchedPages < maxPagesPerRun) {
            const page = await api.getImportedHistory({ limit: pageLimit, offset: importsOffset });
            if (!page || !page.items || page.items.length === 0) {
              importsOffset = 0;
              break;
            }
            if ((page.metadataPending || 0) > 0) {
              needsMetaRecovery = true;
            }
            const batch: RawHistoryEventInput[] = page.items.map((item) => ({
              eventKey: item.eventKey || item.id || `acct_imp::${item.videoId}::${item.watchedAt || item.dateLabel || ''}`,
              videoId: item.videoId,
              sourceId: item.sourceId,
              title: item.title,
              originalTitle: item.originalTitle,
              videoUrl: item.videoUrl,
              thumbnailUrl: item.thumbnailUrl,
              channelName: item.channelName,
              channelId: item.channelId,
              channelUrl: item.channelUrl,
              channelAvatar: item.channelAvatar,
              playlistId: item.playlistId,
              playlistTitle: item.playlistTitle,
              durationSeconds: item.durationSeconds,
              isShort: item.isShort,
              watchedAt: item.watchedAt && !item.watchedAt.startsWith('0001-') ? item.watchedAt : null,
              dateLabel: item.dateLabel,
              timestampPrecision: item.timestampPrecision,
              availability: item.availability,
              source: item.source || 'google_takeout',
              recoverySource: 'tubeplus_account_imports',
              accountKey,
            }));
            const r = await upsertWatchEventsBatch(batch, {
              source: batch[0]?.source || 'google_takeout',
              runId,
              accountKey,
              coverageStatus: page.hasMore ? 'partial' : 'accessible_complete',
              lastCheckpoint: `imports_offset:${importsOffset + page.items.length}`,
            });
            recoveredAdded += r.added;
            duplicatesSkipped += r.duplicatesSkipped;
            importsOffset += page.items.length;
            checkpointLabel = `imports_offset:${importsOffset}`;
            fetchedPages++;
            if (!page.hasMore) {
              importsOffset = 0;
              break;
            }
            if (isStale()) {
              partial = true;
              return currentStatus;
            }
          }
          if (needsMetaRecovery) {
            void api.triggerMetadataRecovery({ limit: 100 }).catch(() => {});
          }
          if (importsOffset > 0) {
            partial = true;
          }
        } catch {
          // Non-fatal if user has no imports or backend restarted
        }
        if (isStale()) return currentStatus;

        // 2d. Optional Google Data Portability API (only when deployment enabled AND separately consented)
        if (dpEnabled && dpConnected) {
          emitStatus({ activeStage: 'Checking Google Data Portability export…' });
          try {
            if (!dpJobId) {
              const initRes = await api.startDataPortabilitySync();
              if (initRes.archiveJobId) {
                dpJobId = initRes.archiveJobId;
                dpState = initRes.state || 'IN_PROGRESS';
              } else if (initRes.reconnectNeeded) {
                dpState = initRes.state || 'token_expired';
              }
            }
            if (dpJobId) {
              const pollRes = await api.getDataPortabilityStatus(dpJobId);
              dpState = pollRes.state;
              if (pollRes.state === 'COMPLETE' && pollRes.entries?.length) {
                const batch: RawHistoryEventInput[] = pollRes.entries.map((item) => ({
                  eventKey: item.eventKey || item.id || `dp::${item.videoId}::${item.watchedAt || item.dateLabel || ''}`,
                  videoId: item.videoId,
                  sourceId: item.sourceId,
                  title: item.title,
                  videoUrl: item.videoUrl,
                  channelName: item.channelName,
                  channelId: item.channelId,
                  channelUrl: item.channelUrl,
                  watchedAt: item.watchedAt || null,
                  dateLabel: item.dateLabel,
                  timestampPrecision: item.timestampPrecision,
                  availability: item.availability,
                  source: 'google_data_portability',
                  watchSource: 'google_data_portability',
                  recoverySource: 'google_data_portability',
                  accountKey,
                }));
                const r = await upsertWatchEventsBatch(batch, {
                  source: 'google_data_portability',
                  runId,
                  accountKey,
                  coverageStatus: pollRes.hasMore ? 'partial' : 'accessible_complete',
                  lastCheckpoint: `data_portability:${dpJobId}:${batch.length}`,
                });
                recoveredAdded += r.added;
                duplicatesSkipped += r.duplicatesSkipped;
                checkpointLabel = `data_portability:${dpJobId}`;
                dpJobId = null;
              } else if (pollRes.state === 'IN_PROGRESS') {
                partial = true;
                checkpointLabel = `data_portability_pending:${dpJobId}`;
              }
            }
          } catch (err) {
            partial = true;
            lastError = err instanceof Error ? err.message : 'Google Data Portability sync interrupted.';
          }
        }
      }

      // Stage 3: Progressive metadata enrichment for recent available records (only online)
      if (isOnline && !isStale()) {
        emitStatus({ activeStage: 'Enriching video metadata…' });
        try {
          const allEvents = await getAllWatchEvents();
          const candidates = allEvents
            .filter((e) => e.availability === 'available' && (!e.durationSeconds || !e.channelAvatar || !e.channelName))
            .slice(0, 10);
          if (candidates.length > 0) {
            enrichedCount = await enrichMissingHistoryMetadata(candidates, 10);
          }
        } catch {
          // Non-fatal
        }
      }

      // Stage 4: Rebuild personalization cache & local history report
      await refreshHistoryPersonalizationCache(accountKey);
      const report = await getLocalHistoryReport(accountKey);
      const allReport = accountKey === 'guest' ? report : await getLocalHistoryReport();

      const effectiveSources =
        sourcesResp?.sources ||
        buildFallbackLocalSources({
          authenticated: Boolean(user?.id),
          localPlaybackCount: allReport.sources.tubeplus || 0,
          legacyMigratedCount: migratedAdded,
          storedImportsCount: allReport.sources.google_takeout || 0,
          online: isOnline,
        });

      const finalState: StandaloneRecoveryStatus['state'] = !isOnline
        ? 'offline'
        : partial
        ? 'partial'
        : dpEnabled && dpConnected
        ? 'completed'
        : allReport.totalEvents > 0
        ? 'completed'
        : 'unavailable';

      const coverageSummary = !isOnline
        ? `Offline mode — ${allReport.totalEvents.toLocaleString()} local history records ready. Remote sync resumes automatically when online.`
        : dpState === 'IN_PROGRESS'
        ? `Google Data Portability archive is still being prepared (job ${dpJobId || 'pending'}). TubePlus will resume automatically.`
        : partial
        ? `Partial recovery saved (${allReport.totalEvents.toLocaleString()} local events). Remaining records will resume automatically from checkpoint.`
        : `Recovered all accessible supported sources (${allReport.totalEvents.toLocaleString()} local events). Private youtube.com watch history is NOT exposed by YouTube Data API v3.`;

      const completedIso = new Date().toISOString();
      const checkpointRecord: AccountCheckpoint = {
        accountKey,
        userId: user?.id,
        email: user?.email,
        channelId: sourcesResp?.youtubeChannelId || ytChannel?.channelId,
        channelTitle: sourcesResp?.youtubeChannelTitle || ytChannel?.channelTitle,
        lastRunId: runId,
        lastRunAt: nowIso,
        lastSuccessfulAt: !isOnline ? prevCheckpoint?.lastSuccessfulAt ?? null : completedIso,
        lastCheckpoint: checkpointLabel,
        importsResumeOffset: importsOffset,
        dataPortabilityJobId: dpJobId,
        dataPortabilityState: dpState,
        status: finalState === 'offline' ? 'interrupted' : finalState,
        sourcesChecked: buildSourceCheckMap(effectiveSources),
        totalEvents: allReport.totalEvents,
        uniqueVideos: allReport.uniqueVideos,
        repeatedWatches: allReport.repeatedViews,
        duplicatesSkipped,
        lastError,
        interrupted: !isOnline || partial,
        updatedAt: completedIso,
      };
      await saveAccountCheckpoint(checkpointRecord);

      return emitStatus({
        state: finalState,
        activeStage: null,
        lastCheckpoint: checkpointLabel,
        lastSuccessfulAt: checkpointRecord.lastSuccessfulAt,
        migratedCount: migratedAdded,
        recoveredCount: recoveredAdded,
        duplicatesSkipped,
        enrichedCount,
        totalLocalEvents: allReport.totalEvents,
        uniqueVideos: allReport.uniqueVideos,
        repeatedWatches: allReport.repeatedViews,
        dataPortabilityEnabled: dpEnabled,
        dataPortabilityConnected: dpConnected,
        dataPortabilityJobId: dpJobId,
        dataPortabilityState: dpState,
        sources: effectiveSources,
        coverageSummary,
        lastError,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Standalone recovery failed unexpectedly.';
      await saveAccountCheckpoint({
        ...runningCheckpoint,
        status: 'interrupted',
        interrupted: true,
        lastError: msg,
        updatedAt: new Date().toISOString(),
      });
      return emitStatus({
        state: 'error',
        activeStage: null,
        lastError: msg,
      });
    } finally {
      inFlightByAccount.delete(accountKey);
    }
  })();

  inFlightByAccount.set(accountKey, work);
  return work;
}

export function setRecoveryAccountContext(ctx: {
  user?: UserProfile | null;
  youtubeConnected?: boolean;
  youtubeHasReadScope?: boolean;
  youtubeChannel?: YouTubeConnection | null;
  trigger?: RecoveryTrigger;
}): void {
  const prevKey = activeAccountContext.accountKey;
  const prevReadScope = activeAccountContext.youtubeHasReadScope;
  const nextKey = deriveAccountKey(ctx.user, ctx.youtubeChannel);
  const switched = prevKey !== nextKey;
  const permChanged = prevReadScope !== undefined && prevReadScope !== ctx.youtubeHasReadScope;

  activeAccountContext = {
    accountKey: nextKey,
    user: ctx.user ?? null,
    youtubeConnected: ctx.youtubeConnected,
    youtubeHasReadScope: ctx.youtubeHasReadScope,
    youtubeChannel: ctx.youtubeChannel ?? null,
  };

  if (switched || permChanged || ctx.trigger) {
    const inferred: RecoveryTrigger =
      ctx.trigger || (switched ? 'account_switch' : permChanged ? 'permission_change' : 'reconnect');
    void triggerStandaloneRecovery(inferred, {
      user: ctx.user ?? null,
      youtubeConnected: ctx.youtubeConnected,
      youtubeHasReadScope: ctx.youtubeHasReadScope,
      youtubeChannel: ctx.youtubeChannel ?? null,
    });
  }
}

export function initStandaloneRecoveryCoordinator(): () => void {
  if (typeof window === 'undefined') return () => {};

  const onOnline = () => {
    void triggerStandaloneRecovery('online');
  };
  const onOffline = () => {
    emitStatus({ state: 'offline', activeStage: null });
  };
  const onDbUpdated = () => {
    void refreshHistoryPersonalizationCache(activeAccountContext.accountKey);
  };

  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onDbUpdated);

  // Automatic startup migration + recovery / interrupted resume
  void triggerStandaloneRecovery('startup');

  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener(LOCAL_HISTORY_DB_UPDATED_EVENT, onDbUpdated);
  };
}
