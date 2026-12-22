import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { LocalHistoryLibrary } from './components/LocalHistoryLibrary';
import { api, TOKEN_STORAGE_KEY } from './api/client';
import {
  getAccountCheckpoint,
  getCachedHistoryPersonalization,
  getLocalHistoryReport,
  queryLocalHistory,
  recordTubePlusWatchSession,
  refreshHistoryPersonalizationCache,
  resetMemoryHistoryDbForTests,
  saveAccountCheckpoint,
  upsertWatchEventsBatch,
} from './utils/historyDb';
import {
  migrateLegacyHistoryRecords,
  resetRecoveryCoordinatorForTests,
  setRecoveryAccountContext,
  triggerStandaloneRecovery,
} from './utils/historyRecoveryCoordinator';
import { localStore } from './utils/localStore';
import { buildUserInterestProfile, rankAndDiversifyHomeFeed, scoreCandidateWithBreakdown } from './utils/recommendations';
import { resetLocalFirstMemoryCache, setIDBValue } from './utils/indexedDb';
import type { UserProfile, VideoItem } from './types';

const TEST_USER_A: UserProfile = {
  id: 'u_alpha',
  username: 'alpha',
  email: 'alpha@example.com',
  displayName: 'Alpha User',
  avatarUrl: '',
  role: 'user',
  googleSub: 'sub_alpha',
  createdAt: '2026-01-01T00:00:00Z',
};

const TEST_USER_B: UserProfile = {
  id: 'u_beta',
  username: 'beta',
  email: 'beta@example.com',
  displayName: 'Beta User',
  avatarUrl: '',
  role: 'user',
  googleSub: 'sub_beta',
  createdAt: '2026-01-01T00:00:00Z',
};

describe('Standalone Automatic History Recovery & Tracking', () => {
  beforeEach(() => {
    resetMemoryHistoryDbForTests();
    resetRecoveryCoordinatorForTests();
    resetLocalFirstMemoryCache();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
  });

  it('migrates legacy TubePlus local records AND strictly preserves existing chrome_extension records', async () => {
    // Pre-existing legacy extension record in v2 DB
    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'ext_keep_1',
          videoId: 'extVid001',
          title: 'Preserved Legacy Extension Video',
          channelName: 'Legacy Ext Channel',
          watchedAt: '2026-12-10T10:00:00Z',
          dateLabel: 'Dec 10',
          timestampPrecision: 'exact',
          accountKey: 'acct_u_alpha',
        },
      ],
      { source: 'chrome_extension', accountKey: 'acct_u_alpha' },
    );

    // Pre-existing localStore watchHistory record (v1)
    localStore.recordWatchHistory(
      {
        id: 'yt_legacy001',
        sourceType: 'youtube',
        sourceId: 'legacy001',
        title: 'Legacy Local Video',
        description: '',
        channelId: 'ch_leg',
        channelName: 'Legacy Channel',
        channelAvatar: '',
        category: 'Education',
        thumbnailUrl: 'https://i.ytimg.com/vi/legacy001/mqdefault.jpg',
        durationSeconds: 300,
        viewsCount: 100,
        likesCount: 10,
        publishedAt: '2026-12-01T00:00:00Z',
        playbackMethod: 'youtube_iframe',
        isShort: false,
        downloadable: false,
        status: 'ready',
        watchedAt: '2026-12-15T12:00:00Z',
      },
      120,
      false,
      'u_alpha',
    );

    const mig = await migrateLegacyHistoryRecords('u_alpha', 'acct_u_alpha', 'mig_run_1');
    expect(mig.added).toBeGreaterThanOrEqual(1);

    const extRows = await queryLocalHistory({ source: 'chrome_extension' });
    expect(extRows.items.map((e) => e.title)).toContain('Preserved Legacy Extension Video');

    const localRows = await queryLocalHistory({ q: 'Legacy Local Video' });
    expect(localRows.items).toHaveLength(1);
    expect(localRows.items[0].recoverySource).toBe('local_indexeddb_migration');
  });

  it('deduplicates concurrent recovery jobs per account and resumes interrupted checkpoints automatically', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-alpha');

    await saveAccountCheckpoint({
      accountKey: 'acct_u_alpha',
      userId: 'u_alpha',
      status: 'interrupted',
      importsResumeOffset: 0,
      sourcesChecked: {},
      totalEvents: 0,
      uniqueVideos: 0,
      repeatedWatches: 0,
      duplicatesSkipped: 0,
      interrupted: true,
      updatedAt: '2026-12-22T06:00:00Z',
    });

    const sourcesSpy = vi.spyOn(api, 'getHistorySources').mockResolvedValue({
      googleAuthenticated: true,
      googleEmail: 'alpha@example.com',
      youtubeConnected: true,
      youtubeHasReadScope: true,
      youtubeChannelId: 'UC_ALPHA',
      youtubeChannelTitle: 'Alpha Channel',
      grantedScopes: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/youtube.readonly'],
      dataPortabilityEnabled: false,
      dataPortabilityConnected: false,
      externalYouTubeObservable: false,
      externalYouTubeNote: 'Not observable.',
      checkedAt: '2026-12-22T07:00:00Z',
      sources: [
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
          reason: 'Deprecated in 2016.',
          lastCheckedAt: '2026-12-22T07:00:00Z',
        },
      ],
    });
    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [
        {
          id: 'yt_acct_v1',
          sourceType: 'youtube',
          sourceId: 'acct_v1',
          title: 'Account Synced History Video',
          description: '',
          channelId: 'UC_DEV',
          channelName: 'Dev Channel',
          channelAvatar: '',
          category: 'Programming',
          thumbnailUrl: 'https://i.ytimg.com/vi/acct_v1/mqdefault.jpg',
          durationSeconds: 600,
          viewsCount: 5000,
          likesCount: 200,
          publishedAt: '2026-12-10T00:00:00Z',
          playbackMethod: 'youtube_iframe',
          isShort: false,
          downloadable: false,
          status: 'ready',
          watchedAt: '2026-12-22T06:30:00Z',
        },
      ],
    });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue({
      source: 'google_takeout',
      count: 0,
      items: [],
      hasMore: false,
    });

    // Fire two concurrent recovery triggers -> mutex ensures only 1 backend probe
    const [r1, r2] = await Promise.all([
      triggerStandaloneRecovery('startup', { user: TEST_USER_A }),
      triggerStandaloneRecovery('auth_success', { user: TEST_USER_A }),
    ]);

    expect(sourcesSpy).toHaveBeenCalledTimes(1);
    expect(r1.trigger).toBe('resume_interrupted');
    expect(r2.state).toBe('completed');
    expect(r2.totalLocalEvents).toBe(1);

    const cp = await getAccountCheckpoint('acct_u_alpha');
    expect(cp?.status).toBe('completed');
    expect(cp?.interrupted).toBe(false);
    expect(cp?.totalEvents).toBe(1);
  });

  it('handles offline mode gracefully and separates switched accounts cleanly', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    const offlineStatus = await triggerStandaloneRecovery('startup', { user: TEST_USER_A });
    expect(offlineStatus.state).toBe('offline');
    expect(offlineStatus.coverageSummary).toMatch(/Offline mode/i);

    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-b');
    vi.spyOn(api, 'getHistorySources').mockRejectedValue(new Error('network blip'));
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue({ source: 'google_takeout', count: 0, items: [] });

    setRecoveryAccountContext({ user: TEST_USER_B, trigger: 'account_switch' });
    await waitFor(async () => {
      const cpB = await getAccountCheckpoint('acct_u_beta');
      expect(cpB).not.toBeNull();
    });

    // Beta's personalization cache must NOT contain Alpha's events
    expect(getCachedHistoryPersonalization('acct_u_beta')?.normalEvents || []).toHaveLength(0);
  });

  it('tracks TubePlus viewing sessions (start, progress, completion, duration, repeated watches) locally', async () => {
    // Session 1: start -> progress -> complete
    await recordTubePlusWatchSession({
      sessionId: 'sess_1',
      accountKey: 'guest',
      videoId: 'yt_go_tut_1',
      title: 'Go Concurrency Deep Dive',
      channelName: 'Go Academy',
      durationSeconds: 600,
      positionSeconds: 10,
      watchDurationDeltaSeconds: 10,
      eventKind: 'start',
      nowIso: '2026-12-22T08:00:00Z',
    });
    await recordTubePlusWatchSession({
      sessionId: 'sess_1',
      accountKey: 'guest',
      videoId: 'yt_go_tut_1',
      title: 'Go Concurrency Deep Dive',
      channelName: 'Go Academy',
      durationSeconds: 600,
      positionSeconds: 300,
      watchDurationDeltaSeconds: 60,
      eventKind: 'progress',
      nowIso: '2026-12-22T08:05:00Z',
    });
    await recordTubePlusWatchSession({
      sessionId: 'sess_1',
      accountKey: 'guest',
      videoId: 'yt_go_tut_1',
      title: 'Go Concurrency Deep Dive',
      channelName: 'Go Academy',
      durationSeconds: 600,
      positionSeconds: 590,
      watchDurationDeltaSeconds: 30,
      completed: true,
      eventKind: 'complete',
      nowIso: '2026-12-22T08:10:00Z',
    });

    // Session 2: re-watch creates a preserved repeated watch entry
    await recordTubePlusWatchSession({
      sessionId: 'sess_2',
      accountKey: 'guest',
      videoId: 'yt_go_tut_1',
      title: 'Go Concurrency Deep Dive',
      channelName: 'Go Academy',
      durationSeconds: 600,
      positionSeconds: 45,
      watchDurationDeltaSeconds: 45,
      eventKind: 'start',
      nowIso: '2026-12-22T10:00:00Z',
    });

    const rows = await queryLocalHistory({ q: 'Go Concurrency Deep Dive' });
    expect(rows.totalMatched).toBe(2);
    const s2 = rows.items.find((r) => r.watchSessionId === 'sess_2');
    const s1 = rows.items.find((r) => r.watchSessionId === 'sess_1');
    expect(s1?.completed).toBe(true);
    expect(s1?.completionPercent).toBeGreaterThanOrEqual(90);
    expect(s1?.lastWatchedAt).toBe('2026-12-22T08:10:00Z');
    expect(s1?.watchSource).toBe('tubeplus_player');
    expect(s2?.duplicateStatus).toBe('repeated_watch');
  });

  it('personalizes Home feed from IndexedDB history + ytLikedCache while strictly separating Shorts', async () => {
    await recordTubePlusWatchSession({
      sessionId: 'pers_normal_1',
      accountKey: 'acct_u_alpha',
      videoId: 'yt_rust_1',
      title: 'Rust Async Runtime Systems Programming Tutorial',
      channelName: 'Systems Lab',
      channelId: 'ch_sys',
      durationSeconds: 900,
      completed: true,
      isShort: false,
      nowIso: '2026-12-22T09:00:00Z',
    });
    await recordTubePlusWatchSession({
      sessionId: 'pers_short_1',
      accountKey: 'acct_u_alpha',
      videoId: 'yt_short_99',
      title: 'Funny Cat Jump #shorts',
      channelName: 'Cat Clips',
      channelId: 'ch_cat',
      durationSeconds: 20,
      completed: true,
      isShort: true,
      nowIso: '2026-12-22T09:05:00Z',
    });
    setIDBValue('ytLikedCache::u_alpha', {
      items: [
        {
          id: 'yt_liked_go_1',
          sourceType: 'youtube',
          sourceId: 'liked_go_1',
          title: 'Golang Backend Concurrency Explained',
          description: '',
          channelId: 'ch_sys',
          channelName: 'Systems Lab',
          channelAvatar: '',
          category: 'Programming',
          thumbnailUrl: 'https://i.ytimg.com/vi/liked_go_1/mqdefault.jpg',
          durationSeconds: 700,
          viewsCount: 10000,
          likesCount: 900,
          publishedAt: '2026-12-20T00:00:00Z',
          playbackMethod: 'youtube_iframe',
          isShort: false,
          downloadable: false,
          status: 'ready',
        },
      ],
    });
    await refreshHistoryPersonalizationCache('acct_u_alpha_UC_ALPHA');

    // Note: lookup by acct_u_alpha MUST match channel-scoped acct_u_alpha_UC_ALPHA!
    const profile = buildUserInterestProfile('u_alpha', { shortsOnly: false });
    expect(profile.hasHistory).toBe(true);
    expect(profile.hasLiked).toBe(true);
    expect(profile.historyChannelIds.has('ch_sys')).toBe(true);
    expect(profile.historyChannelIds.has('ch_cat')).toBe(false); // Short kept strictly separate!

    const candidates: VideoItem[] = [
      {
        id: 'yt_cand_short',
        sourceType: 'youtube',
        sourceId: 'cand_short',
        title: 'Rust Macro in 15 Seconds #shorts',
        description: '',
        channelId: 'ch_sys',
        channelName: 'Systems Lab',
        channelAvatar: '',
        category: 'Shorts',
        thumbnailUrl: 'https://i.ytimg.com/vi/cand_short/mqdefault.jpg',
        durationSeconds: 15,
        viewsCount: 50000,
        likesCount: 5000,
        publishedAt: '2026-12-22T00:00:00Z',
        playbackMethod: 'youtube_iframe',
        isShort: true,
        downloadable: false,
        status: 'ready',
      },
      {
        id: 'yt_cand_cooking',
        sourceType: 'youtube',
        sourceId: 'cand_cooking',
        title: 'Easy Pasta Recipe Dinner',
        description: '',
        channelId: 'ch_food',
        channelName: 'Kitchen Daily',
        channelAvatar: '',
        category: 'Food',
        thumbnailUrl: 'https://i.ytimg.com/vi/cand_cooking/mqdefault.jpg',
        durationSeconds: 600,
        viewsCount: 90000,
        likesCount: 4000,
        publishedAt: '2026-12-22T00:00:00Z',
        playbackMethod: 'youtube_iframe',
        isShort: false,
        downloadable: false,
        status: 'ready',
      },
      {
        id: 'yt_cand_systems',
        sourceType: 'youtube',
        sourceId: 'cand_systems',
        title: 'Systems Programming with Rust and Go Backend',
        description: '',
        channelId: 'ch_sys',
        channelName: 'Systems Lab',
        channelAvatar: '',
        category: 'Programming',
        thumbnailUrl: 'https://i.ytimg.com/vi/cand_systems/mqdefault.jpg',
        durationSeconds: 800,
        viewsCount: 5000,
        likesCount: 400,
        publishedAt: '2026-12-22T00:00:00Z',
        playbackMethod: 'youtube_iframe',
        isShort: false,
        downloadable: false,
        status: 'ready',
      },
    ];

    const ranked = rankAndDiversifyHomeFeed(candidates, profile, { shortsOnly: false });
    expect(ranked.some((v) => v.id === 'yt_cand_short')).toBe(false);
    expect(ranked[0].id).toBe('yt_cand_systems');
    const systemsScore = scoreCandidateWithBreakdown(candidates[2], profile);
    const cookingScore = scoreCandidateWithBreakdown(candidates[1], profile);
    expect(systemsScore.total).toBeGreaterThan(cookingScore.total);
    expect(systemsScore.historySimilarity).toBeGreaterThan(0);
    expect(systemsScore.likedSimilarity).toBeGreaterThan(0);
  });

  it('handles large datasets (2,000+ events), channel/type filters, and never fabricates missing timestamps', async () => {
    const bulk = Array.from({ length: 2100 }, (_, i) => ({
      eventKey: `bulk::${i}`,
      videoId: `bulkVid${String(i).padStart(5, '0')}`,
      title: `Bulk Video ${i}`,
      channelName: i % 3 === 0 ? 'Alpha Channel' : 'Beta Channel',
      watchedAt: i === 2099 ? null : new Date(Date.UTC(2026, 11, 20) - i * 60_000).toISOString(),
      timestampPrecision: i === 2099 ? 'unknown' : 'exact',
      isShort: i % 10 === 0,
      availability: 'available',
    }));
    const res = await upsertWatchEventsBatch(bulk, { source: 'google_takeout', chunkSize: 500 });
    expect(res.added).toBe(2100);

    const rep = await getLocalHistoryReport();
    expect(rep.totalEvents).toBe(2100);
    expect(rep.unknownDates).toBe(1);
    expect(rep.channels?.[0]?.name).toBe('Beta Channel');

    const onlyAlpha = await queryLocalHistory({ channel: 'Alpha Channel', limit: 25 });
    expect(onlyAlpha.totalMatched).toBe(700);
    const onlyShorts = await queryLocalHistory({ type: 'shorts', limit: 25 });
    expect(onlyShorts.totalMatched).toBe(210);

    render(
      <MemoryRouter initialEntries={['/history']}>
        <ToastProvider>
          <LocalHistoryLibrary />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Filter by channel')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Filter by channel'), { target: { value: 'Alpha Channel' } });
    await waitFor(() => {
      expect(screen.getAllByText('Alpha Channel').length).toBeGreaterThanOrEqual(1);
    });
  });
});
