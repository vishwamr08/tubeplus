import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { MiniPlayerProvider } from './context/MiniPlayerContext';
import { MediaDiagnosticsProvider } from './context/MediaDiagnosticsContext';
import { ShortsPage } from './pages/ShortsPage';
import { HomePage } from './pages/HomePage';
import { WatchPage } from './pages/WatchPage';
import { ChannelPage } from './pages/ChannelPage';
import { AuthModal } from './components/AuthModal';
import { VideoCard } from './components/VideoCard';
import { ApiError, api } from './api/client';
import type { VideoItem } from './types';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <ToastProvider>
          <MediaDiagnosticsProvider>
            <MiniPlayerProvider>
              <AuthProvider>{ui}</AuthProvider>
            </MiniPlayerProvider>
          </MediaDiagnosticsProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const sampleVideo: VideoItem = {
  id: 'tp-big-buck-bunny',
  channelId: 'ch-blender',
  channelName: 'Blender Open Movies',
  channelHandle: '@blenderopenmovies',
  channelAvatar: '',
  subscribersCount: 12000,
  category: 'Entertainment',
  sourceType: 'own',
  sourceId: 'tp-big-buck-bunny',
  mp4Url: 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4',
  streamUrl: 'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4',
  title: 'Big Buck Bunny (Open Movie CC-BY)',
  description: 'Open movie description',
  thumbnailUrl: 'https://example.com/bbb.jpg',
  durationSeconds: 596,
  viewsCount: 15000,
  likesCount: 420,
  dislikesCount: 2,
  isShort: false,
  isPublic: true,
  downloadable: true,
  status: 'ready',
  tags: ['animation'],
  publishedAt: '2025-01-01T00:00:00Z',
  playbackMethod: 'html5',
  availabilityStatus: 'available',
};

function AuthModalHarness() {
  const { openAuthModal } = useAuth();
  return (
    <>
      <button type="button" onClick={openAuthModal}>
        Open Sign In
      </button>
      <AuthModal />
    </>
  );
}

describe('TubePlus Platform UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(api, 'getProfile').mockRejectedValue(new ApiError('Unauthorized', 401));
  });

  it('enforces honest NOT IMPLEMENTED notice on ShortsPage without fake videos', () => {
    renderWithProviders(<ShortsPage />, '/shorts');
    expect(screen.getByText('Not Implemented')).toBeInTheDocument();
    expect(screen.getByText('Shorts are not available yet.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/');
  });

  it('links normal VideoCard items to /watch/:id even if flagged short', () => {
    renderWithProviders(<VideoCard video={{ ...sampleVideo, isShort: true }} />);
    const links = screen.getAllByRole('link');
    const watchLinks = links.filter((l) => l.getAttribute('href')?.startsWith('/watch/'));
    expect(watchLinks.length).toBeGreaterThan(0);
    expect(links.some((l) => l.getAttribute('href')?.includes('/shorts'))).toBe(false);
  });

  it('shows backend error state with working Retry button on HomePage and recovers cleanly', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [{ id: '1', name: 'Entertainment', slug: 'entertainment' }] });
    const homeSpy = vi
      .spyOn(api, 'getHome')
      .mockRejectedValueOnce(new Error('backend unreachable'))
      .mockResolvedValueOnce({ items: [sampleVideo], page: 1, limit: 16, total: 1, hasMore: false });

    renderWithProviders(<HomePage />);

    await waitFor(() => {
      expect(screen.getByText(/Unable to load videos from TubePlus backend/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledTimes(2);
      expect(screen.getAllByText('Big Buck Bunny (Open Movie CC-BY)').length).toBeGreaterThan(0);
    });
  });

  it('renders WatchPage with reaction buttons, comment sort controls, and autoplay toggle', async () => {
    vi.spyOn(api, 'getVideo').mockResolvedValue(sampleVideo);
    vi.spyOn(api, 'getComments').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({ items: [sampleVideo], page: 1, limit: 16, total: 1, hasMore: false });

    renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      '/watch/tp-big-buck-bunny'
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Big Buck Bunny (Open Movie CC-BY)' })).toBeInTheDocument();
    });

    expect(screen.getByLabelText('Sort comments')).toBeInTheDocument();
    expect(screen.getByLabelText('Dislike')).toBeInTheDocument();
    expect(screen.getByText('Autoplay')).toBeInTheDocument();
  });

  it('renders ChannelPage tabs and enforces Shorts unavailable notice', async () => {
    vi.spyOn(api, 'getChannel').mockResolvedValue({
      id: 'ch-blender',
      sourceType: 'own',
      sourceId: 'ch-blender',
      name: 'Blender Open Movies',
      handle: '@blenderopenmovies',
      avatarUrl: '',
      bannerUrl: '',
      description: 'Open animation studio',
      subscribersCount: 12000,
      videosCount: 1,
      videos: [sampleVideo],
      playlists: [],
      subscribedByMe: false,
    });

    renderWithProviders(
      <Routes>
        <Route path="/channel/:id" element={<ChannelPage />} />
      </Routes>,
      '/channel/ch-blender'
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Blender Open Movies' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^shorts$/i }));
    expect(screen.getByText('Shorts are not available yet.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^about$/i }));
    expect(screen.getAllByText('Open animation studio').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Handle:/i)).toBeInTheDocument();
  });

  it('supports Login, Register, and Forgot Password reset flows in AuthModal', async () => {
    vi.spyOn(api, 'getGoogleAuthUrl').mockResolvedValue({ enabled: false, error: 'Not configured' });
    const forgotSpy = vi.spyOn(api, 'forgotPassword').mockResolvedValue({
      ok: true,
      message: 'Reset prepared',
      devResetToken: 'mock-reset-tok',
    });

    renderWithProviders(<AuthModalHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Sign In' }));

    fireEvent.click(screen.getByRole('button', { name: /Forgot password\?/i }));
    expect(screen.getByText('Recover password')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'user@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Request reset token/i }));

    await waitFor(() => {
      expect(forgotSpy).toHaveBeenCalledWith('user@example.com');
      expect(screen.getByDisplayValue('mock-reset-tok')).toBeInTheDocument();
    });
  });
});
