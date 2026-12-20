import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  EXTENSION_BRIDGE_SOURCE,
  getAutoSyncStatus,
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

  it('updates LocalHistoryLibrary automatically via extension postMessage without manual refresh', async () => {
    render(
      <MemoryRouter initialEntries={['/history']}>
        <ToastProvider>
          <LocalHistoryLibrary />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/No local watch history imported yet/i)).toBeInTheDocument();
    });

    // Simulate MV3 bridge delivering live sync event via window.postMessage
    const ackSpy = vi.fn();
    window.addEventListener('message', (e) => {
      if (e.data?.type === 'TUBEPLUS_EVENTS_ACK') ackSpy(e.data);
    });

    window.postMessage(
      {
        source: EXTENSION_BRIDGE_SOURCE,
        type: 'BRIDGE_CONNECTED',
        version: '2.0.0',
        status: { state: 'idle', queuedEvents: 0 },
      },
      window.location.origin,
    );

    window.postMessage(
      {
        source: EXTENSION_BRIDGE_SOURCE,
        type: 'SYNC_EVENTS',
        syncId: 'sync_live_ui_1',
        sentAtMs: Date.now(),
        entries: [
          {
            eventKey: 'watch::acct_live::liveVid999::2026-12-20T06:40',
            videoId: 'liveVid999',
            title: 'Real-Time Synced Documentary',
            channelName: 'Live Sync Studio',
            durationText: '09:15',
            watchedAt: '2026-12-20T06:40:00Z',
            dateLabel: 'Today',
            timestampPrecision: 'exact',
            availability: 'available',
          },
        ],
      },
      window.location.origin,
    );

    await waitFor(() => {
      expect(screen.getByText('Real-Time Synced Documentary')).toBeInTheDocument();
      expect(screen.getByText('09:15')).toBeInTheDocument();
      expect(screen.getByText(/Auto-sync active/i)).toBeInTheDocument();
      expect(ackSpy).toHaveBeenCalled();
    });

    // Simulate signed-out state from extension
    window.postMessage(
      {
        source: EXTENSION_BRIDGE_SOURCE,
        type: 'SYNC_STATUS',
        status: {
          state: 'signed_out',
          signedIn: false,
          lastError: 'Signed out of YouTube. Sign in to resume automatic history sync.',
        },
      },
      window.location.origin,
    );

    await waitFor(() => {
      expect(screen.getByText(/YouTube signed out/i)).toBeInTheDocument();
      expect(getAutoSyncStatus().signedIn).toBe(false);
    });
  });

  it('measures real synthetic p50, p95, and max ingestion latency across 50 batches and checks midnight offsets', async () => {
    const { parseYouTubeDate, getHistoryDateGroupLabel } = await import('./utils/historyDates');
    // Midnight timezone offsets
    const istMidnight = parseYouTubeDate('2026-12-20T00:15:00+05:30', '', new Date(2026, 11, 20, 12, 0, 0));
    expect(istMidnight.precision).toBe('exact');
    expect(istMidnight.iso).toBe('2026-12-19T18:45:00.000Z');
    const negOffset = parseYouTubeDate('2026-12-19T23:55:00-05:00', '', new Date(2026, 11, 20, 12, 0, 0));
    expect(negOffset.precision).toBe('exact');
    expect(negOffset.iso).toBe('2026-12-20T04:55:00.000Z');
    expect(getHistoryDateGroupLabel('2026-12-20T00:15:00+05:30', '', 'exact', new Date(2026, 11, 20, 12, 0, 0))).toBe('Today');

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
});
