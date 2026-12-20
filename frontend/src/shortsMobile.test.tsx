import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { MiniPlayerProvider } from './context/MiniPlayerContext';
import { ShortsPage } from './pages/ShortsPage';
import { api } from './api/client';
import type { VideoItem } from './types';

function renderShorts() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/shorts']}>
        <ThemeProvider>
          <ToastProvider>
            <MiniPlayerProvider>
              <AuthProvider>
                <ShortsPage />
              </AuthProvider>
            </MiniPlayerProvider>
          </ToastProvider>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const sampleShort: VideoItem = {
  id: 'yt_shortTest1',
  sourceType: 'youtube',
  sourceId: 'shortTest11',
  title: 'Awesome Coding Trick #shorts',
  description: 'Detailed explanation for this coding Short.',
  channelId: 'UC_SHORT_CH',
  channelName: 'Code Shorts',
  channelHandle: '@codeshorts',
  channelAvatar: '',
  category: 'Shorts',
  thumbnailUrl: 'https://i.ytimg.com/vi/shortTest11/hqdefault.jpg',
  durationSeconds: 38,
  viewsCount: 250000,
  likesCount: 15000,
  commentsCount: 420,
  publishedAt: new Date(Date.now() - 3600 * 1000).toISOString(),
  playbackMethod: 'youtube_iframe',
  isShort: true,
  downloadable: false,
  status: 'ready',
  availabilityStatus: 'available',
  tags: ['coding', 'shorts'],
};

describe('Shorts Mobile UI Sheets & Controls', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [sampleShort],
      page: 1,
      limit: 20,
      total: 1,
      hasMore: false,
    });
    vi.spyOn(api, 'getComments').mockResolvedValue({
      items: [],
      source: 'youtube',
    });
  });

  it('opens Description bottom sheet when tapping the Short title/description area', async () => {
    renderShorts();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open description' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Open description' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Description' })).toBeInTheDocument();
    });
    expect(screen.getByText('Detailed explanation for this coding Short.')).toBeInTheDocument();
    expect(screen.getByText('250K')).toBeInTheDocument();
    expect(screen.getByText('#coding')).toBeInTheDocument();
  });

  it('opens mobile three-dot Overflow Options sheet with Quality, Captions, and actions', async () => {
    renderShorts();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'More Short actions' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'More Short actions' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Options' })).toBeInTheDocument();
    });
    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(screen.getByText('Quality')).toBeInTheDocument();
    expect(screen.getByText('Captions')).toBeInTheDocument();
    expect(screen.getByText('Playback speed')).toBeInTheDocument();
    expect(screen.getByText('Save to Watch later')).toBeInTheDocument();
    expect(screen.getByText('Save to playlist')).toBeInTheDocument();
    expect(screen.getByText('Open in regular player')).toBeInTheDocument();
  });

  it('opens separate Video context menu on right-click and supports Not interested feedback', async () => {
    const fbSpy = vi.spyOn(api, 'saveRecommendationFeedback').mockResolvedValue({ ok: true } as never);
    renderShorts();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Play Short|Pause Short/i })).toBeInTheDocument();
    });

    fireEvent.contextMenu(screen.getByRole('button', { name: /Play Short|Pause Short/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Video menu' })).toBeInTheDocument();
    });
    expect(screen.getByText('Loop Short')).toBeInTheDocument();
    expect(screen.getByText('Copy link')).toBeInTheDocument();
    expect(screen.getByText('Not interested')).toBeInTheDocument();
    expect(screen.getByText("Don't recommend this channel")).toBeInTheDocument();

    fireEvent.click(screen.getByText('Not interested'));
    await waitFor(() => {
      expect(fbSpy).toHaveBeenCalledWith({
        videoId: 'yt_shortTest1',
        feedbackType: 'not_interested',
      });
    });
  });

  it('opens Comments bottom sheet independently with header and close button', async () => {
    renderShorts();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Comments' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Comments' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Comments' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });
});
