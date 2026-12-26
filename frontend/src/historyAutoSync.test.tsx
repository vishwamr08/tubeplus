import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from './context/ToastContext';
import { LocalHistoryLibrary } from './components/LocalHistoryLibrary';
import {
  getLocalHistoryReport,
  queryLocalHistory,
  resetMemoryHistoryDbForTests,
} from './utils/historyDb';
import {
  ingestAutoSyncBatch,
  initHistorySyncBridge,
  resetSyncBridgeForTests,
} from './utils/historySyncBridge';

describe('Automatic Watch History Sync Bridge', () => {
  let cleanup: (() => void) | null = null;

  beforeEach(() => {
    resetMemoryHistoryDbForTests();
    resetSyncBridgeForTests();
    localStorage.clear();
    cleanup = initHistorySyncBridge();
  });

  afterEach(() => {
    cleanup?.();
    cleanup = null;
  });

  it('ingests automatic watch events in sub-second time and ignores duplicate syncId messages', async () => {
    const sentAtMs = Date.now();
    const first = await ingestAutoSyncBatch({
      syncId: 'sync_latency_1',
      sentAtMs,
      entries: [
        {
          eventKey: 'watch::acct_a::vidAuto001::2026-12-20T06:00',
          videoId: 'vidAuto001',
          title: 'Live Auto Captured Video',
          channelName: 'Auto Channel',
          durationSeconds: 325,
          watchedAt: '2026-12-20T06:00:10Z',
          dateLabel: 'Today',
          timestampPrecision: 'exact',
          accountKey: 'acct_a',
        },
        {
          eventKey: 'watch::acct_a::vidAuto001::2026-12-20T06:15',
          videoId: 'vidAuto001',
          title: 'Live Auto Captured Video',
          channelName: 'Auto Channel',
          durationSeconds: 325,
          watchedAt: '2026-12-20T06:15:10Z',
          dateLabel: 'Today',
          timestampPrecision: 'exact',
          accountKey: 'acct_a',
        },
      ],
    });

    expect(first.added).toBe(2);
    expect(first.latencyMs).toBeLessThan(1000); // Sub-second target verified!

    // Duplicate delivery with same syncId is ignored cleanly
    const dup = await ingestAutoSyncBatch({
      syncId: 'sync_latency_1',
      sentAtMs: Date.now(),
      entries: [
        {
          eventKey: 'watch::acct_a::vidAuto001::2026-12-20T06:00',
          videoId: 'vidAuto001',
          title: 'Live Auto Captured Video',
        },
      ],
    });
    expect(dup.added).toBe(0);
    expect(dup.duplicatesSkipped).toBe(1);

    const rep = await getLocalHistoryReport();
    expect(rep.totalEvents).toBe(2);
    expect(rep.uniqueVideos).toBe(1);
    expect(rep.repeatedViews).toBe(1);
    expect(rep.exactTimestamps).toBe(2);
  });

  it('separates multiple YouTube accounts cleanly by non-PII accountKey', async () => {
    await ingestAutoSyncBatch({
      syncId: 'sync_acct_a',
      entries: [
        {
          eventKey: 'acct_a::v1',
          videoId: 'acctAVid001',
          title: 'Account A Video',
          watchedAt: '2026-12-20T06:00:00Z',
          accountKey: 'acct_a',
        },
      ],
    });
    await ingestAutoSyncBatch({
      syncId: 'sync_acct_b',
      entries: [
        {
          eventKey: 'acct_b::v2',
          videoId: 'acctBVid001',
          title: 'Account B Video',
          watchedAt: '2026-12-20T06:01:00Z',
          accountKey: 'acct_b',
        },
      ],
    });

    const onlyA = await queryLocalHistory({ accountKey: 'acct_a' });
    const onlyB = await queryLocalHistory({ accountKey: 'acct_b' });
    expect(onlyA.items.map((e) => e.sourceId)).toEqual(['acctAVid001']);
    expect(onlyB.items.map((e) => e.sourceId)).toEqual(['acctBVid001']);
  });

  it('renders standalone LocalHistoryLibrary without extension install prompts or auth buttons', async () => {
    render(
      <MemoryRouter initialEntries={['/history']}>
        <ToastProvider>
          <LocalHistoryLibrary />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/No watch history recorded yet/i)).toBeInTheDocument();
      expect(screen.getByText(/Standalone Automatic Recovery/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Enable Automatic Recovery/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Paste Extension JSON/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Install the TubePlus Chrome extension/i)).not.toBeInTheDocument();
    expect(screen.getByText(/cannot observe future watches made on youtube\.com/i)).toBeInTheDocument();
  });

  it('measures real synthetic p50, p95, and max ingestion latency across 50 batches and checks midnight offsets', async () => {
    const { parseYouTubeDate, getHistoryDateGroupLabel } = await import('./utils/historyDates');
    // Midnight timezone offsets
    const refDate = new Date(2026, 11, 20, 12, 0, 0);
    const istMidnight = parseYouTubeDate('2026-12-20T00:15:00+05:30', '', refDate);
    expect(istMidnight.precision).toBe('exact');
    expect(istMidnight.iso).toBe('2026-12-19T18:45:00.000Z');
    const negOffset = parseYouTubeDate('2026-12-19T23:55:00-05:00', '', refDate);
    expect(negOffset.precision).toBe('exact');
    expect(negOffset.iso).toBe('2026-12-20T04:55:00.000Z');
    const istLocal = new Date(istMidnight.ms!);
    const istSameDayRef = new Date(istLocal.getFullYear(), istLocal.getMonth(), istLocal.getDate(), 12, 0, 0);
    const istNextDayRef = new Date(istLocal.getFullYear(), istLocal.getMonth(), istLocal.getDate() + 1, 12, 0, 0);
    expect(getHistoryDateGroupLabel('2026-12-20T00:15:00+05:30', '', 'exact', istSameDayRef)).toBe('Today');
    expect(getHistoryDateGroupLabel('2026-12-20T00:15:00+05:30', '', 'exact', istNextDayRef)).toBe('Yesterday');

    const samples: number[] = [];
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now();
      await ingestAutoSyncBatch({
        syncId: `bench_${i}`,
        sentAtMs: Date.now(),
        entries: [
          {
            eventKey: `bench::evt_${i}`,
            videoId: `benchVid${String(i).padStart(3, '0')}`,
            title: `Latency Sample ${i}`,
            channelName: 'Bench Channel',
            watchedAt: '2026-12-20T06:00:00Z',
            timestampPrecision: 'exact',
            availability: 'available',
          },
        ],
      });
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const p50 = samples[Math.floor(samples.length * 0.5)];
    const p95 = samples[Math.floor(samples.length * 0.95)];
    const max = samples[samples.length - 1];
    console.log(`SYNTHETIC_INGEST_LATENCY_MS p50=${p50.toFixed(2)} p95=${p95.toFixed(2)} max=${max.toFixed(2)}`);
    expect(p95).toBeLessThan(1000);
    expect(max).toBeLessThan(1000);
  });

  it('merges hydrated metadata on dedup hit, reconciles watch:: with hist:: same-day, and accumulates runId stats', async () => {
    const { upsertWatchEventsBatch } = await import('./utils/historyDb');
    // 1. Live watch:: event initially arrives without channelName/duration
    const first = await upsertWatchEventsBatch(
      [
        {
          eventKey: 'watch::acct_h::vidHydrate1::2026-12-22T07:00',
          videoId: 'vidHydrate1',
          title: 'YouTube video (vidHydrate1)',
          watchedAt: '2026-12-22T07:00:15.000Z',
          dateLabel: 'Today',
          timestampPrecision: 'exact',
          accountKey: 'acct_h',
        },
      ],
      { source: 'chrome_extension', runId: 'run_shared_1', coverageStatus: 'partial', discoveredCount: 1 },
    );
    expect(first.added).toBe(1);

    // 2. Retry fires with real metadata -> updates existing row without adding duplicate!
    const retry = await upsertWatchEventsBatch(
      [
        {
          eventKey: 'watch::acct_h::vidHydrate1::2026-12-22T07:00',
          videoId: 'vidHydrate1',
          title: 'Real Hydrated Title',
          channelName: 'Hydrated Channel',
          durationSeconds: 420,
          watchedAt: '2026-12-22T07:00:00.000Z',
          dateLabel: 'Today',
          timestampPrecision: 'exact',
          accountKey: 'acct_h',
        },
      ],
      { source: 'chrome_extension', runId: 'run_shared_1', coverageStatus: 'partial', discoveredCount: 2 },
    );
    expect(retry.added).toBe(0);
    expect(retry.updated).toBe(1);
    expect(retry.duplicatesSkipped).toBe(1);

    // 3. History scan sees vidHydrate1 TWICE today: 1st matches watch::, 2nd is kept as repeated watch!
    const histScan = await upsertWatchEventsBatch(
      [
        {
          eventKey: 'hist::acct_h::2026-12-22::yt_vidHydrate1::0',
          videoId: 'yt_vidHydrate1',
          title: 'Real Hydrated Title',
          watchedAt: '2026-12-22T00:00:00.000Z',
          dateLabel: 'Today',
          timestampPrecision: 'date',
          accountKey: 'acct_h',
        },
        {
          eventKey: 'hist::acct_h::2026-12-22::yt_vidHydrate1::1',
          videoId: 'yt_vidHydrate1',
          title: 'Real Hydrated Title',
          watchedAt: '2026-12-22T00:00:00.000Z',
          dateLabel: 'Today',
          timestampPrecision: 'date',
          accountKey: 'acct_h',
        },
      ],
      { source: 'chrome_extension', runId: 'run_shared_1', coverageStatus: 'accessible_complete', discoveredCount: 3 },
    );
    expect(histScan.added).toBe(1);
    expect(histScan.duplicatesSkipped).toBe(1);

    const rows = await queryLocalHistory({ q: 'Real Hydrated Title' });
    expect(rows.totalMatched).toBe(2);
    expect(rows.items[0].channelName).toBe('Hydrated Channel');
    expect(rows.items[0].durationSeconds).toBe(420);

    const rep = await getLocalHistoryReport();
    expect(rep.importedCount).toBe(2);
    expect(rep.duplicatesSkipped).toBe(2);
    expect(rep.discoveredCount).toBe(3);
    expect(rep.coverageStatus).toBe('accessible_complete');
    expect(rep.accounts).toEqual(['acct_h']);
  });

  it('renders standalone automatic recovery status metrics and expands honest source matrix', async () => {
    const {
      resetRecoveryCoordinatorForTests,
      STANDALONE_RECOVERY_STATUS_EVENT,
    } = await import('./utils/historyRecoveryCoordinator');
    resetRecoveryCoordinatorForTests();
    render(
      <MemoryRouter initialEntries={['/history']}>
        <ToastProvider>
          <LocalHistoryLibrary />
        </ToastProvider>
      </MemoryRouter>,
    );

    window.dispatchEvent(
      new CustomEvent(STANDALONE_RECOVERY_STATUS_EVENT, {
        detail: {
          accountKey: 'acct_standalone_1',
          userId: 'u_sa_1',
          email: 'sa@example.com',
          channelTitle: 'Standalone Studio',
          youtubeConnected: true,
          youtubeHasReadScope: true,
          grantedScopes: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/youtube.readonly'],
          state: 'completed',
          activeStage: null,
          trigger: 'auth_success',
          lastRunId: 'sa_run_1',
          lastRunAt: '2026-12-22T07:00:00.000Z',
          lastSuccessfulAt: '2026-12-22T07:01:00.000Z',
          lastCheckpoint: 'account_history:3',
          migratedCount: 1,
          recoveredCount: 2,
          duplicatesSkipped: 1,
          enrichedCount: 0,
          totalLocalEvents: 3,
          uniqueVideos: 2,
          repeatedWatches: 1,
          dataPortabilityEnabled: false,
          dataPortabilityConnected: false,
          dataPortabilityJobId: null,
          dataPortabilityState: null,
          externalYouTubeObservable: false,
          externalYouTubeNote:
            'TubePlus cannot observe future watches made on youtube.com outside TubePlus because browser same-origin rules and Google APIs do not expose live YouTube watch activity.',
          coverageSummary:
            'Recovered all accessible supported sources (3 local events). Private youtube.com watch history is NOT exposed by YouTube Data API v3.',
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
              reason: 'Deprecated since 2016.',
              lastCheckedAt: '2026-12-22T07:01:00.000Z',
            },
          ],
          lastError: null,
          updatedAt: '2026-12-22T07:01:00.000Z',
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText('Standalone Studio (read scope granted)')).toBeInTheDocument();
      expect(screen.getByText(/account_history:3/i)).toBeInTheDocument();
      expect(screen.getByText(/Up to date/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Authorize Data Portability/i })).not.toBeInTheDocument();
    screen.getByRole('button', { name: /Sources \(1\)/i }).click();
    await waitFor(() => {
      expect(screen.getByText(/YouTube Data API v3 \(watchHistory \/ HL\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Deprecated since 2016/i)).toBeInTheDocument();
    });
  });
});
