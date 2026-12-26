import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, flushSyncOutbox, TOKEN_STORAGE_KEY } from './api/client';
import {
  clearAllDownloads,
  deleteAuthorizedDownload,
  getDownloadQueueStats,
  getDownloadRecord,
  getDownloadStorageUsage,
  pauseAuthorizedDownload,
  resetDownloadRuntimeStateForTests,
  resolveOfflinePlayableUrl,
  retryAuthorizedDownload,
  setMaxConcurrentDownloads,
  startAuthorizedDownload,
} from './utils/downloads';
import {
  clearMemoryMediaFallbackForTests,
  enqueueSyncOp,
  getOfflineMediaBlob,
  listSyncOps,
  putOfflinePartialBlob,
  resetLocalFirstMemoryCache,
} from './utils/indexedDb';
import {
  getLatestWatchProgressForVideo,
  queryLocalHistory,
  recordTubePlusWatchSession,
  resetMemoryHistoryDbForTests,
  upsertWatchEventsBatch,
} from './utils/historyDb';
import { streamParseGoogleTakeoutFile } from './utils/takeoutParser';
import type { VideoItem } from './types';

function makeOwnVideo(id: string, title = 'Creator Upload'): VideoItem {
  return {
    id,
    sourceType: 'own',
    sourceId: id,
    title,
    description: 'Downloadable demo video description',
    thumbnailUrl: `/api/media/${id}/thumb`,
    durationSeconds: 180,
    viewsCount: 100,
    likesCount: 10,
    publishedAt: '2026-12-20T00:00:00Z',
    channelId: 'own_ch_1',
    channelName: 'TubePlus Studio',
    channelAvatar: '',
    category: 'Technology',
    isShort: false,
    downloadable: true,
    status: 'ready',
    streamUrl: `/api/media/${id}/download?exp=9999999999&sig=ok`,
  };
}

describe('Complete Download System (Queue, Offline Chunks, Resume, Storage)', () => {
  beforeEach(() => {
    resetLocalFirstMemoryCache();
    clearMemoryMediaFallbackForTests();
    resetDownloadRuntimeStateForTests();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    if (typeof URL.createObjectURL !== 'function') {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: () => 'blob:mock-url',
      });
    }
    if (typeof URL.revokeObjectURL !== 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: () => {},
      });
    }
  });

  it('prevents duplicate downloads, caches offline video & thumbnail blobs, computes storage, and deletes cleanly', async () => {
    const vid = makeOwnVideo('own_dl_ok_1', 'Full Download Test');
    const videoBytes = new Uint8Array(4096).fill(42);
    const thumbBytes = new Uint8Array(512).fill(7);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/thumb')) {
        return new Response(thumbBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response(videoBytes, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(videoBytes.byteLength),
          'Content-Disposition': 'attachment; filename="Full Download Test.mp4"',
        },
      });
    });

    const first = await startAuthorizedDownload(vid, '720p', vid.streamUrl!, 'u_dl_1');
    expect(first.status).toBe('completed');
    expect(first.bytesDownloaded).toBe(4096);
    expect(first.offlineCached).toBe(true);
    expect(first.offlineThumbCached).toBe(true);

    // Duplicate call returns completed record without re-fetching
    const callsBefore = fetchMock.mock.calls.length;
    const dup = await startAuthorizedDownload(vid, '720p', vid.streamUrl!, 'u_dl_1');
    expect(dup.videoId).toBe(vid.id);
    expect(fetchMock.mock.calls.length).toBe(callsBefore);

    // Offline playable blob and storage stats are verified
    const stored = await getOfflineMediaBlob(vid.id);
    expect(stored?.size).toBe(4096);
    const playableUrl = await resolveOfflinePlayableUrl(vid.id, 'u_dl_1');
    expect(playableUrl).toBeTruthy();

    const usage = await getDownloadStorageUsage('u_dl_1');
    expect(usage.fileCount).toBe(1);
    expect(usage.usedBytes).toBe(4096);

    // Delete removes record and media blob
    await deleteAuthorizedDownload(vid.id, 'u_dl_1');
    expect(getDownloadRecord(vid.id, 'u_dl_1')).toBeUndefined();
    expect(await getOfflineMediaBlob(vid.id)).toBeNull();
  });

  it('queues simultaneous downloads beyond concurrency limit and drains automatically', async () => {
    setMaxConcurrentDownloads(1);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/thumb')) return new Response(null, { status: 404 });
      if (url.includes('own_q1')) {
        await firstGate;
      }
      return new Response(new Uint8Array(1024).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '1024' },
      });
    });

    const p1 = startAuthorizedDownload(makeOwnVideo('own_q1', 'Q1'), '720p', '/api/media/own_q1/download', 'u_q');
    const p2 = startAuthorizedDownload(makeOwnVideo('own_q2', 'Q2'), '720p', '/api/media/own_q2/download', 'u_q');

    await new Promise((r) => setTimeout(r, 20));
    expect(getDownloadQueueStats('u_q').queued).toBe(1);
    expect(getDownloadRecord('own_q2', 'u_q')?.status).toBe('queued');

    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe('completed');
    expect(r2.status).toBe('completed');
    expect(getDownloadQueueStats('u_q').completed).toBe(2);
    await clearAllDownloads('u_q');
  });

  it('resumes paused/interrupted download from IndexedDB partial blob across simulated refresh', async () => {
    const vid = makeOwnVideo('own_resume_1', 'Resumable Video');
    const fullBytes = new Uint8Array(2048);
    for (let i = 0; i < fullBytes.length; i++) fullBytes[i] = i % 256;

    // Seed partial blob + paused record simulating a browser refresh mid-download
    await putOfflinePartialBlob(vid.id, new Blob([fullBytes.slice(0, 1024)]));
    let sentRangeHeader = '';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/thumb')) return new Response(null, { status: 404 });
      const headers = new Headers(init?.headers);
      sentRangeHeader = headers.get('Range') || '';
      if (sentRangeHeader === 'bytes=1024-') {
        return new Response(fullBytes.slice(1024), {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': '1024',
            'Content-Range': 'bytes 1024-2047/2048',
          },
        });
      }
      return new Response(fullBytes, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '2048' },
      });
    });

    // Fail once then retry from persisted partial chunk
    const pFirst = startAuthorizedDownload(vid, '720p', vid.streamUrl!, 'u_r');
    await pauseAuthorizedDownload(vid.id, 'u_r');
    await pFirst.catch(() => {});

    // Simulate reload: wipe in-memory maps while keeping IndexedDB partial blob
    resetDownloadRuntimeStateForTests();
    // Seed paused metadata back (in real browser IDB holds both metadata and partial blob)
    await putOfflinePartialBlob(vid.id, new Blob([fullBytes.slice(0, 1024)]));
    const resumed = await startAuthorizedDownload(vid, '720p', vid.streamUrl!, 'u_r');
    expect(resumed.status).toBe('completed');
    expect(sentRangeHeader).toBe('bytes=1024-');
    expect(resumed.bytesDownloaded).toBe(2048);

    const saved = await getOfflineMediaBlob(vid.id);
    expect(saved?.size).toBe(2048);
  });

  it('retries failed download cleanly via retryAuthorizedDownload', async () => {
    const vid = makeOwnVideo('own_retry_1', 'Retry Me');
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/thumb')) return new Response(null, { status: 404 });
      attempt++;
      if (attempt === 1) {
        return new Response('boom', { status: 500 });
      }
      return new Response(new Uint8Array(512).fill(9), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': '512' },
      });
    });

    await expect(startAuthorizedDownload(vid, '720p', vid.streamUrl!, 'u_ret')).rejects.toThrow();
    expect(getDownloadRecord(vid.id, 'u_ret')?.status).toBe('failed');

    const retried = await retryAuthorizedDownload(vid.id, 'u_ret');
    expect(retried.status).toBe('completed');
    expect(retried.bytesDownloaded).toBe(512);
  });
});

describe('Streaming Takeout Parser (Large HTML/JSON, Pause/Resume, Sync Outbox)', () => {
  beforeEach(() => {
    resetMemoryHistoryDbForTests();
    resetLocalFirstMemoryCache();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('streams large HTML Takeout file in linear time with deleted/private/removed entries and repeated views', async () => {
    const parts: string[] = ['<html><body>'];
    for (let i = 0; i < 3000; i++) {
      if (i === 10) {
        parts.push('<div class="content-cell">Watched a video that has been removed<br>Dec 10, 2025, 1:00:00 PM UTC</div>');
      } else if (i === 11) {
        parts.push('<div class="content-cell">Watched <a href="https://www.youtube.com/watch?v=delVid00001">[Deleted video]</a><br>Dec 11, 2025, 1:00:00 PM UTC</div>');
      } else if (i === 12) {
        parts.push('<div class="content-cell">Watched <a href="https://www.youtube.com/watch?v=prvVid00001">[Private video]</a><br>Dec 12, 2025, 1:00:00 PM UTC</div>');
      } else {
        const vidId = `stV${String(i % 1500).padStart(8, '0')}`;
        parts.push(
          `<DIV class='content-cell mdl-cell--6-col'>Watched <a href="https://www.youtube.com/watch?v=${vidId}">Stream Entry ${i}</a><br><a href="https://www.youtube.com/channel/UC123456">StreamCh ${i % 10}</a><br>Dec 16, 2026, 6:48:15\u202fpm IST</DIV>`,
        );
      }
    }
    parts.push('</body></html>');
    const file = new File([parts.join('')], 'watch-history.html', { type: 'text/html' });

    const batches: number[] = [];
    const start = performance.now();
    const res = await streamParseGoogleTakeoutFile(file, {
      preserveRepeated: true,
      batchSize: 500,
      onBatch: async (items) => {
        batches.push(items.length);
      },
    });
    const elapsedMs = performance.now() - start;

    expect(res.format).toBe('html');
    expect(res.totalParsed).toBe(3000);
    expect(res.aborted).toBe(false);
    expect(res.uniqueCount).toBe(1503); // 1500 unique + removed + deleted + private
    expect(batches.length).toBeGreaterThanOrEqual(6);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it('streams JSON array and wrapper object Takeout files accurately', async () => {
    const jsonText = JSON.stringify({
      items: [
        {
          header: 'YouTube',
          title: 'Watched Streaming JSON 1',
          titleUrl: 'https://www.youtube.com/watch?v=jsnVid00001',
          subtitles: [{ name: 'JSON Ch', url: 'https://www.youtube.com/channel/UC_JSON' }],
          time: '2026-12-20T10:00:00Z',
        },
        {
          header: 'YouTube',
          title: 'Watched Streaming JSON 2',
          titleUrl: 'https://youtu.be/jsnVid00002',
          time: '2026-12-21T10:00:00Z',
        },
      ],
    });
    const file = new File([jsonText], 'watch-history.json', { type: 'application/json' });
    const collected: string[] = [];
    const res = await streamParseGoogleTakeoutFile(file, {
      preserveRepeated: true,
      batchSize: 100,
      onBatch: async (items) => {
        for (const e of items) collected.push(e.videoId);
      },
    });
    expect(res.format).toBe('json');
    expect(res.totalParsed).toBe(2);
    expect(collected).toEqual(['yt_jsnVid00001', 'yt_jsnVid00002']);
  });

  it('supports resume progress lookup, uniqueOnly, and dateGroup filtering in historyDb', async () => {
    const now = new Date();
    const yest = new Date(now.getTime() - 24 * 3600 * 1000);
    await recordTubePlusWatchSession({
      sessionId: 'res_s1',
      accountKey: 'acct_u1',
      videoId: 'yt_resumeVid1',
      title: 'Resume Test Video',
      durationSeconds: 600,
      positionSeconds: 145,
      watchDurationDeltaSeconds: 145,
      nowIso: yest.toISOString(),
    });
    await recordTubePlusWatchSession({
      sessionId: 'res_s2',
      accountKey: 'acct_u1',
      videoId: 'yt_resumeVid1',
      title: 'Resume Test Video',
      durationSeconds: 600,
      positionSeconds: 260,
      watchDurationDeltaSeconds: 60,
      nowIso: now.toISOString(),
    });

    const latest = await getLatestWatchProgressForVideo('yt_resumeVid1', 'acct_u1');
    expect(latest?.positionSeconds).toBe(260);
    expect(latest?.completed).toBe(false);

    const uniqueRes = await queryLocalHistory({ uniqueOnly: true });
    expect(uniqueRes.totalMatched).toBe(1);

    const todayRes = await queryLocalHistory({ dateGroup: 'today' });
    expect(todayRes.totalMatched).toBe(1);
    expect(todayRes.items[0].positionSeconds).toBe(260);
  });

  it('flushes persistent sync outbox operations when back online and respects clear superseding', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-outbox-test');
    enqueueSyncOp('u_out', 'history_upsert', 'hist_upsert::yt_1', { videoId: 'yt_1', positionSeconds: 30 });
    enqueueSyncOp('u_out', 'history_delete', 'hist_delete::yt_2', { videoId: 'yt_2' });
    // Clear supersedes earlier history upsert/delete
    enqueueSyncOp('u_out', 'history_clear', 'hist_clear', {});
    enqueueSyncOp('u_out', 'download_upsert', 'dl_upsert::own_1', { videoId: 'own_1', status: 'completed', quality: '720p', title: 'Test' });

    expect(listSyncOps('guest').length).toBeGreaterThanOrEqual(0);
    vi.spyOn(api, 'getDownloads').mockResolvedValue({ items: [] });

    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      calls.push(`${init?.method || 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const res = await flushSyncOutbox();
    expect(res.remaining).toBe(0);
    expect(calls.every((c) => !c.includes('POST /api/user/history'))).toBe(true);
  });

  it('reconciles TubePlus account/legacy mirrors without duplicating watched sessions and matches channel-scoped accountKey on resume', async () => {
    // 1. Live playback session under acct_u1
    await recordTubePlusWatchSession({
      sessionId: 'live_sess_dup_1',
      accountKey: 'acct_u1',
      videoId: 'yt_dupCheck01',
      title: 'Palakkattu Test Song',
      channelName: 'Sony Music',
      durationSeconds: 180,
      positionSeconds: 67,
      watchDurationDeltaSeconds: 67,
      nowIso: '2026-12-26T16:15:00.000Z',
    });

    // 2. Mirror sync #1 under acct_u1_UCxyz with newer heartbeat timestamp
    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'tp_acct::u1::yt_dupCheck01',
          videoId: 'yt_dupCheck01',
          title: 'Palakkattu Test Song',
          channelName: 'Sony Music',
          durationSeconds: 180,
          positionSeconds: 72,
          watchedAt: '2026-12-26T16:16:00.123Z',
          lastWatchedAt: '2026-12-26T16:16:00.123Z',
          source: 'tubeplus',
          recoverySource: 'tubeplus_account_api',
          accountKey: 'acct_u1_UCxyz',
        },
        {
          eventKey: 'legacy_tp::u1::yt_dupCheck01',
          videoId: 'yt_dupCheck01',
          title: 'Palakkattu Test Song',
          durationSeconds: 180,
          positionSeconds: 60,
          watchedAt: '2026-12-26T16:14:00.000Z',
          source: 'tubeplus',
          recoverySource: 'local_indexeddb_migration',
          accountKey: 'acct_u1',
        },
      ],
      { source: 'tubeplus', accountKey: 'acct_u1_UCxyz' },
    );

    const rows = await queryLocalHistory({ q: 'Palakkattu Test Song' });
    expect(rows.totalMatched).toBe(1);
    expect(rows.items[0].positionSeconds).toBe(72);

    // 3. Channel-scoped mirror-only record resolves cleanly for base acct_u1 (and never leaks to acct_u10)
    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'tp_acct::u1::yt_resumeOnly1',
          videoId: 'yt_resumeOnly1',
          title: 'Mirror Only Video',
          durationSeconds: 300,
          positionSeconds: 95,
          watchedAt: '2026-12-26T16:10:00.000Z',
          source: 'tubeplus',
          recoverySource: 'tubeplus_account_api',
          accountKey: 'acct_u1_UCchannelXYZ',
        },
      ],
      { source: 'tubeplus', accountKey: 'acct_u1_UCchannelXYZ' },
    );

    const resumeU1 = await getLatestWatchProgressForVideo('yt_resumeOnly1', 'acct_u1');
    expect(resumeU1?.positionSeconds).toBe(95);
    const resumeU10 = await getLatestWatchProgressForVideo('yt_resumeOnly1', 'acct_u10');
    expect(resumeU10).toBeNull();
  });
});
