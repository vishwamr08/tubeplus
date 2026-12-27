import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { LocalHistoryLibrary } from './components/LocalHistoryLibrary';
import { LibraryPage } from './pages/LibraryPage';
import { api, TOKEN_STORAGE_KEY } from './api/client';
import {
  getYouTubeThumbnailCandidates,
  queryLocalHistory,
  resetMemoryHistoryDbForTests,
  upsertWatchEventsBatch,
} from './utils/historyDb';
import { resetLocalFirstMemoryCache } from './utils/indexedDb';
import { streamParseGoogleTakeoutFile } from './utils/takeoutParser';

function renderHistoryPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/history']}>
              <LibraryPage section="history" />
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('Complete Takeout History Import Repair (Frontend)', () => {
  beforeEach(() => {
    resetMemoryHistoryDbForTests();
    resetLocalFirstMemoryCache();
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('skips empty right-aligned cells and Products captions in real Takeout HTML and never fabricates timestamps', async () => {
    const html = `<html><body>
      <div class="outer-cell"><div class="mdl-grid">
        <div class="header-cell"><p>YouTube</p></div>
        <div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/watch?v=realVid0001">Actual Video Title</a><br><a href="https://www.youtube.com/channel/UC11111">Real Channel</a><br>Dec 10, 2026, 10:00:00 AM IST</div>
        <div class="content-cell mdl-cell--6-col mdl-typography--text-right"></div>
        <div class="content-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;YouTube<br><b>Why is this here?</b><br>&emsp;Saved because YouTube watch history was on.</div>
      </div></div>
      <div class="outer-cell"><div class="mdl-grid">
        <div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/watch?v=delTut00001">How to Fix a Deleted Video Warning</a><br><a href="https://www.youtube.com/@tut">Tutorial Ch</a><br>27/12/2026, 08:30:00 AM IST</div>
        <div class="content-cell mdl-cell--6-col mdl-typography--text-right"></div>
        <div class="content-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;YouTube</div>
      </div></div>
      <div class="outer-cell"><div class="mdl-grid">
        <div class="content-cell mdl-cell--6-col">Watched <a href="https://www.youtube.com/watch?v=noTsVid0001">Missing Timestamp Video</a><br><a href="https://www.youtube.com/@nots">NoTS Ch</a></div>
      </div></div>
    </body></html>`;

    const file = new File([html], 'watch-history.html', { type: 'text/html' });
    const collected: Array<{ sourceId: string; title: string; watchedAt: string; availability?: string; thumbnailUrl?: string }> = [];
    const res = await streamParseGoogleTakeoutFile(file, {
      preserveRepeated: true,
      batchSize: 100,
      onBatch: async (items) => {
        for (const e of items) collected.push(e);
      },
    });

    expect(res.totalParsed).toBe(3);
    expect(collected.some((e) => e.sourceId.startsWith('missing_'))).toBe(false);
    expect(collected.find((e) => e.sourceId === 'delTut00001')?.availability).toBe('available');
    const noTs = collected.find((e) => e.sourceId === 'noTsVid0001');
    expect(noTs?.watchedAt).toBe('');
    expect(noTs?.thumbnailUrl).toContain('noTsVid0001/hqdefault.jpg');
  });

  it('handles wrapper JSON with unrelated metadata array before items[] and preserves repeated viewing sessions with stable eventKeys', async () => {
    const json = JSON.stringify({
      version: 2,
      tags: ['export', 'youtube'],
      items: [
        { header: 'YouTube', title: 'Watched Repeat Session', titleUrl: 'https://www.youtube.com/watch?v=repVid00001', time: '2026-12-01T10:00:00.000Z' },
        { header: 'YouTube', title: 'Watched Repeat Session', titleUrl: 'https://www.youtube.com/watch?v=repVid00001', time: '2026-12-05T14:20:00.000Z' },
        { header: 'YouTube', title: 'Watched Playlist Clip', titleUrl: 'https://www.youtube.com/watch?v=plVid000001&list=PLxyz123456', time: '2026-12-06T09:00:00Z' },
        { header: 'YouTube', title: 'Visited Channel', titleUrl: 'https://www.youtube.com/channel/UCshouldSkip', time: '2026-12-06T09:01:00Z' },
      ],
    });
    const file = new File([json], 'watch-history.json', { type: 'application/json' });
    const rows: Array<{ sourceId: string; eventKey?: string; playlistId?: string }> = [];
    await streamParseGoogleTakeoutFile(file, {
      preserveRepeated: true,
      batchSize: 50,
      onBatch: async (items) => { rows.push(...items); },
    });
    expect(rows).toHaveLength(3);
    expect(rows[0].eventKey).not.toBe(rows[1].eventKey);
    expect(rows[2].playlistId).toBe('PLxyz123456');

    // Second parse of same file shifted with a new row on top yields IDENTICAL eventKey for repeated sessions
    const jsonShifted = JSON.stringify({
      items: [
        { header: 'YouTube', title: 'Watched Newer', titleUrl: 'https://www.youtube.com/watch?v=newVid00001', time: '2026-12-20T00:00:00Z' },
        { header: 'YouTube', title: 'Watched Repeat Session', titleUrl: 'https://www.youtube.com/watch?v=repVid00001', time: '2026-12-01T10:00:00Z' },
      ],
    });
    const shiftedRows: Array<{ sourceId: string; eventKey?: string }> = [];
    await streamParseGoogleTakeoutFile(new File([jsonShifted], 'newer.json', { type: 'application/json' }), {
      preserveRepeated: true,
      batchSize: 50,
      onBatch: async (items) => { shiftedRows.push(...items); },
    });
    expect(shiftedRows[1].eventKey).toBe(rows[0].eventKey);
  });

  it('generates full YouTube thumbnail fallback chain and falls back cleanly on image errors without Takeout chips', async () => {
    const cands = getYouTubeThumbnailCandidates('dQw4w9WgXcQ');
    expect(cands).toEqual([
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg',
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg',
    ]);

    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'thumb_fallback_1',
          videoId: 'yt_dQw4w9WgXcQ',
          sourceId: 'dQw4w9WgXcQ',
          title: 'Thumbnail Fallback Video',
          channelName: 'Rick Astley',
          thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg',
          watchedAt: '2026-12-20T10:00:00Z',
          accountKey: 'acct_u1',
        },
      ],
      { source: 'google_takeout', accountKey: 'acct_u1' },
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <LocalHistoryLibrary activeAccountKey="acct_u1" />
        </ToastProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Thumbnail Fallback Video')).toBeInTheDocument();
    });
    const card = screen.getByText('Thumbnail Fallback Video').closest('article');
    expect(card).not.toBeNull();
    expect(card?.textContent || '').not.toContain('Takeout');

    const img = screen.getByAltText('Thumbnail Fallback Video') as HTMLImageElement;
    expect(img.src).toContain('maxresdefault.jpg');
    fireEvent.error(img);
    await waitFor(() => expect(img.src).toContain('sddefault.jpg'));
    fireEvent.error(img);
    await waitFor(() => expect(img.src).toContain('hqdefault.jpg'));
    fireEvent.error(img);
    await waitFor(() => expect(img.src).toContain('mqdefault.jpg'));
    fireEvent.error(img);
    await waitFor(() => expect(img.src).toContain('/default.jpg'));
  });

  it('isolates histories strictly between two Google accounts on the same device', async () => {
    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'acctA_1',
          videoId: 'yt_alpha00001',
          title: 'Alpha Private History Video',
          channelName: 'Alpha Ch',
          watchedAt: '2026-12-20T10:00:00Z',
          accountKey: 'acct_userA',
        },
      ],
      { source: 'google_takeout', accountKey: 'acct_userA' },
    );
    await upsertWatchEventsBatch(
      [
        {
          eventKey: 'acctB_1',
          videoId: 'yt_beta000001',
          title: 'Beta Private History Video',
          channelName: 'Beta Ch',
          watchedAt: '2026-12-20T11:00:00Z',
          accountKey: 'acct_userB',
        },
      ],
      { source: 'google_takeout', accountKey: 'acct_userB' },
    );

    const resA = await queryLocalHistory({ accountKey: 'acct_userA' });
    expect(resA.items.map((e) => e.title)).toEqual(['Alpha Private History Video']);

    const { rerender } = render(
      <MemoryRouter>
        <ToastProvider>
          <LocalHistoryLibrary activeAccountKey="acct_userA" />
        </ToastProvider>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Alpha Private History Video')).toBeInTheDocument();
    });
    expect(screen.queryByText('Beta Private History Video')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ToastProvider>
          <LocalHistoryLibrary activeAccountKey="acct_userB" />
        </ToastProvider>
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('Beta Private History Video')).toBeInTheDocument();
    });
    expect(screen.queryByText('Alpha Private History Video')).not.toBeInTheDocument();
  });

  it('shows one-time upload prompt when NOT_IMPORTED and hides it permanently when backend returns COMPLETED', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok-onetime');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-onetime',
      username: 'onetime',
      email: 'one@example.com',
      displayName: 'One Time',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue({ source: 'google_takeout', count: 0, items: [] });
    vi.spyOn(api, 'getHistorySources').mockResolvedValue({
      googleAuthenticated: true,
      youtubeConnected: false,
      youtubeHasReadScope: false,
      dataPortabilityEnabled: false,
      dataPortabilityConnected: false,
      externalYouTubeObservable: false,
      externalYouTubeNote: 'Not observable.',
      checkedAt: '2026-12-27T00:00:00Z',
      sources: [],
    });

    const statusSpy = vi.spyOn(api, 'getTakeoutStatus').mockResolvedValue({
      userId: 'u-onetime',
      status: 'NOT_IMPORTED',
      totalRecordsDetected: 0,
      validVideoRecords: 0,
      successfullyImported: 0,
      failedRecords: 0,
      duplicateRecordsSkipped: 0,
      metadataRecovered: 0,
      metadataUnavailable: 0,
      metadataPending: 0,
      totalStoredRecords: 0,
      importVersion: 1,
    });

    const v1 = renderHistoryPage();
    await waitFor(() => {
      expect(screen.getByLabelText('One-time YouTube Takeout import')).toBeInTheDocument();
    });
    v1.unmount();

    // Simulate second login after COMPLETED import saved permanently in backend
    statusSpy.mockResolvedValue({
      userId: 'u-onetime',
      status: 'COMPLETED',
      initialCompletedAt: '2026-12-27T05:00:00Z',
      totalRecordsDetected: 500,
      validVideoRecords: 480,
      successfullyImported: 480,
      failedRecords: 0,
      duplicateRecordsSkipped: 0,
      metadataRecovered: 45,
      metadataUnavailable: 5,
      metadataPending: 0,
      totalStoredRecords: 480,
      importVersion: 1,
    });

    const v2 = renderHistoryPage();
    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByLabelText('One-time YouTube Takeout import')).not.toBeInTheDocument();
    v2.unmount();
  });
});
