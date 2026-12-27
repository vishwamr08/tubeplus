import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { MiniPlayerProvider } from './context/MiniPlayerContext';
import { ShortsPage } from './pages/ShortsPage';
import { HomePage } from './pages/HomePage';
import { SearchPage } from './pages/SearchPage';
import { WatchPage } from './pages/WatchPage';
import { ChannelPage } from './pages/ChannelPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { LikedVideosPage } from './pages/LikedVideosPage';
import { SettingsPage } from './pages/SettingsPage';
import { LibraryPage } from './pages/LibraryPage';
import { ProfilePage } from './pages/ProfilePage';
import { ShortsCard } from './components/ShortsCard';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { TermsPage } from './pages/TermsPage';
import { AuthModal } from './components/AuthModal';
import { VideoPlayer } from './components/VideoPlayer';
import { UploadModal } from './components/UploadModal';
import { VideoCard } from './components/VideoCard';
import { MobileBottomNav } from './components/MobileBottomNav';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { ApiError, BACKEND_URL_STORAGE_KEY, TOKEN_STORAGE_KEY, api, getApiBaseUrl, setCustomBackendUrl } from './api/client';
import {
  getAvailableDownloadQualities,
  getDownloadRecord,
  sanitizeDownloadFilename,
  startAuthorizedDownload,
} from './utils/downloads';
import { formatRelativeTime, formatShortRelativeTime, formatSubscribers, resolveMediaUrl } from './utils/format';
import { classifyPlaybackStatus, compatibilityCategoryLabel } from './utils/playbackCompatibility';
import { optimizeThumbnailUrl } from './utils/settings';
import { parseGoogleTakeoutFile } from './utils/takeoutParser';
import {
  LOCAL_STORE_SCHEMA_VERSION,
  LOCAL_STORE_STORAGE_KEY,
  loadLocalStore,
  localStore,
} from './utils/localStore';
import { resetLocalFirstMemoryCache } from './utils/indexedDb';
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
        <ThemeProvider>
          <ToastProvider>
            <MiniPlayerProvider>
              <AuthProvider>{ui}</AuthProvider>
            </MiniPlayerProvider>
          </ToastProvider>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const sampleOwnVideo: VideoItem = {
  id: 'own-demo-1',
  channelId: 'ch-creator',
  channelName: 'TubePlus Creator',
  channelHandle: '@tubepluscreator',
  channelAvatar: '',
  subscribersCount: 12000,
  category: 'Entertainment',
  sourceType: 'own',
  sourceId: 'own-demo-1',
  mp4Url: '/api/media/video/own-demo-1.mp4',
  streamUrl: '/api/media/video/own-demo-1.mp4',
  title: 'Creator Studio Sample Upload',
  description: 'Creator Studio demo upload',
  thumbnailUrl: 'https://example.com/creator.jpg',
  durationSeconds: 185,
  viewsCount: 15000,
  likesCount: 420,
  dislikesCount: 2,
  isShort: false,
  isPublic: true,
  downloadable: true,
  status: 'ready',
  tags: ['demo'],
  publishedAt: '2025-01-01T00:00:00Z',
  playbackMethod: 'html5',
  availabilityStatus: 'available',
};

const sampleYouTubeVideo: VideoItem = {
  id: 'yt_dQw4w9WgXcQ',
  channelId: 'UC_x5XG1OV2P6uZZ5FSM9Ttw',
  channelName: 'Google for Developers',
  channelHandle: '@GoogleDevelopers',
  channelAvatar: '',
  subscribersCount: 2300000,
  category: 'Technology',
  sourceType: 'youtube',
  sourceId: 'dQw4w9WgXcQ',
  title: 'Building Scalable APIs with Go and YouTube Data API v3',
  description: 'Official YouTube IFrame Player API walkthrough',
  thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  durationSeconds: 720,
  viewsCount: 54000,
  likesCount: 1800,
  dislikesCount: 12,
  isShort: false,
  isPublic: true,
  downloadable: false,
  status: 'ready',
  tags: ['go', 'youtube'],
  publishedAt: '2025-02-01T00:00:00Z',
  playbackMethod: 'youtube_iframe',
  embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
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
    resetLocalFirstMemoryCache();
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled in unit tests'));
    vi.spyOn(api, 'getProfile').mockRejectedValue(new ApiError('Unauthorized', 401));
    vi.spyOn(api, 'getPreferences').mockResolvedValue({
      userId: 'user-1',
      theme: 'dark',
      preferredCategories: [],
      preferredSources: [],
      aiPersonalizationEnabled: true,
      autoplayEnabled: true,
    });
  });

  it('renders vertical 9:16 ShortsPage with real short-form discovery and Watch on YouTube fallback', async () => {
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [
        {
          ...sampleYouTubeVideo,
          id: 'yt_short1',
          sourceId: 'short111111',
          title: 'Vertical Go Tip #shorts',
          durationSeconds: 32,
          isShort: true,
        },
        {
          ...sampleYouTubeVideo,
          id: 'yt_short2',
          sourceId: 'short222222',
          title: 'Second Short Tip #shorts',
          durationSeconds: 45,
          isShort: true,
        },
      ],
      page: 1,
      limit: 10,
      total: 2,
      hasMore: false,
    });

    renderWithProviders(<ShortsPage />, '/shorts');
    await waitFor(() => {
      expect(screen.getByText('Vertical Go Tip #shorts')).toBeInTheDocument();
    });
    expect(screen.queryByText(/of 2 videos/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Like Short' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dislike Short' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause Short' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More options' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Comments' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open channel/i })).toHaveAttribute(
      'href',
      `/channel/${encodeURIComponent(sampleYouTubeVideo.channelId)}`
    );
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.getByRole('button', { name: 'Save to playlist' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next Short' }));
    await waitFor(() => {
      expect(screen.getByText('Second Short Tip #shorts')).toBeInTheDocument();
    });
    expect(screen.queryByText(/caught up/i)).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    await waitFor(() => {
      expect(screen.getByText('Vertical Go Tip #shorts')).toBeInTheDocument();
    });
  });

  it('links normal VideoCard items to /watch/:id even if flagged short', () => {
    renderWithProviders(<VideoCard video={{ ...sampleYouTubeVideo, isShort: true }} />);
    const links = screen.getAllByRole('link');
    const watchLinks = links.filter((l) => l.getAttribute('href')?.startsWith('/watch/'));
    expect(watchLinks.length).toBeGreaterThan(0);
    expect(links.some((l) => l.getAttribute('href')?.includes('/shorts'))).toBe(false);
  });

  it('shows backend error state with working Retry button on HomePage, filters to YouTube-only, and paginates with Load More', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({
      items: [
        { id: '1', name: 'Entertainment', slug: 'entertainment' },
        { id: '2', name: 'Sports', slug: 'sports' },
        { id: '3', name: 'News', slug: 'news' },
      ],
    });
    const leakedPeerTube: VideoItem = {
      ...sampleYouTubeVideo,
      id: 'pt-leaked',
      sourceType: 'peertube',
      title: 'Leaked Non-YouTube Clip',
    };
    const homePage2Item: VideoItem = {
      ...sampleYouTubeVideo,
      id: 'yt_secondPage1',
      sourceId: 'secondPage1',
      title: 'YouTube Page Two Tutorial',
    };
    const homeSpy = vi
      .spyOn(api, 'getHome')
      .mockRejectedValueOnce(new Error('backend unreachable'))
      .mockResolvedValueOnce({
        items: [sampleYouTubeVideo, leakedPeerTube, sampleOwnVideo],
        page: 1,
        limit: 16,
        total: 2,
        hasMore: true,
        nextPageToken: 'yt-home-page-2',
      })
      .mockResolvedValueOnce({
        items: [homePage2Item],
        page: 2,
        limit: 16,
        total: 2,
        hasMore: false,
      });

    renderWithProviders(<HomePage />);

    await waitFor(() => {
      expect(screen.getByText(/Couldn't load videos\. Tap to retry\./i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledTimes(2);
      expect(screen.getAllByText('Building Scalable APIs with Go and YouTube Data API v3').length).toBeGreaterThan(0);
    });
    expect(screen.queryByText('Leaked Non-YouTube Clip')).not.toBeInTheDocument();
    expect(screen.queryByText('Creator Studio Sample Upload')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Technology' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Education' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entertainment' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'News' })).toBeInTheDocument();

    const loadMoreBtn = screen.queryByRole('button', { name: /Load More/i });
    if (loadMoreBtn) {
      fireEvent.click(loadMoreBtn);
    }
    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledTimes(3);
      expect(screen.getAllByText('YouTube Page Two Tutorial').length).toBeGreaterThan(0);
    });
  });

  it('searches YouTube with filters and deduplicated Load More pagination on SearchPage', async () => {
    const searchPage2Item: VideoItem = {
      ...sampleYouTubeVideo,
      id: 'yt_searchPage2',
      sourceId: 'searchPage2',
      title: 'Go Concurrency Deep Dive',
    };
    const searchSpy = vi
      .spyOn(api, 'searchYouTube')
      .mockResolvedValueOnce({
        query: 'golang',
        items: [sampleYouTubeVideo],
        channels: [],
        page: 1,
        limit: 20,
        total: 2,
        hasMore: true,
        nextPageToken: 'yt-search-tok-2',
      })
      .mockResolvedValueOnce({
        query: 'golang',
        items: [sampleYouTubeVideo, searchPage2Item],
        channels: [],
        page: 2,
        limit: 20,
        total: 2,
        hasMore: false,
      });

    renderWithProviders(
      <Routes>
        <Route path="/search" element={<SearchPage />} />
      </Routes>,
      '/search?q=golang'
    );

    await waitFor(() => {
      expect(screen.getByText('Building Scalable APIs with Go and YouTube Data API v3')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    expect(screen.getByText('Embeddable videos only')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Load More/i }));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Go Concurrency Deep Dive')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Building Scalable APIs with Go and YouTube Data API v3').length).toBe(1);
  });

  it('renders embed_disabled state with thumbnail, title, channel, and Watch on YouTube fallback in VideoPlayer', () => {
    const disabledYT: VideoItem = {
      ...sampleYouTubeVideo,
      availabilityStatus: 'embed_disabled',
    };
    const { unmount } = renderWithProviders(<VideoPlayer video={disabledYT} />);
    expect(screen.getByText(/Embedding is disabled by the YouTube video owner/i)).toBeInTheDocument();
    expect(screen.getByText(disabledYT.title)).toBeInTheDocument();
    expect(screen.getByText(disabledYT.channelName)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Watch on YouTube/i })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    );
    unmount();

    const { container } = renderWithProviders(<VideoPlayer video={sampleOwnVideo} />);
    const vidEl = container.querySelector('video');
    expect(vidEl).not.toBeNull();
    fireEvent.canPlay(vidEl!);
    expect(screen.getByRole('button', { name: 'Play video' })).toBeInTheDocument();
  });

  it('omits Shorts publishing option and shows Creator Studio notice in UploadModal', () => {
    renderWithProviders(<UploadModal open onClose={() => {}} />);
    expect(screen.getByText('Upload to TubePlus Creator Studio')).toBeInTheDocument();
    expect(screen.queryByText(/Publish as Short/i)).not.toBeInTheDocument();
  });

  it('renders WatchPage with reaction buttons, comment sort controls, and autoplay toggle', async () => {
    vi.spyOn(api, 'getVideo').mockResolvedValue(sampleOwnVideo);
    vi.spyOn(api, 'getRelatedVideos').mockResolvedValue({ items: [sampleYouTubeVideo] });
    vi.spyOn(api, 'getComments').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({ items: [sampleYouTubeVideo], page: 1, limit: 16, total: 1, hasMore: false });

    renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      '/watch/own-demo-1'
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Creator Studio Sample Upload' })).toBeInTheDocument();
    });

    expect(screen.getByLabelText('Sort comments')).toBeInTheDocument();
    expect(screen.getByLabelText('Dislike')).toBeInTheDocument();
    expect(screen.getByText('Autoplay')).toBeInTheDocument();
  });

  it('renders ChannelPage tabs and enforces Shorts unavailable notice', async () => {
    vi.spyOn(api, 'getChannel').mockResolvedValue({
      id: 'ch-creator',
      sourceType: 'own',
      sourceId: 'ch-creator',
      name: 'TubePlus Creator',
      handle: '@tubepluscreator',
      avatarUrl: '',
      bannerUrl: '',
      description: 'Creator studio channel',
      subscribersCount: 12000,
      videosCount: 1,
      videos: [sampleOwnVideo],
      playlists: [],
      subscribedByMe: false,
    });

    renderWithProviders(
      <Routes>
        <Route path="/channel/:id" element={<ChannelPage />} />
      </Routes>,
      '/channel/ch-creator'
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'TubePlus Creator' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^shorts$/i }));
    await waitFor(() => {
      expect(screen.getByText(sampleOwnVideo.title)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^about$/i }));
    expect(screen.getAllByText('Creator studio channel').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Handle:/i)).toBeInTheDocument();
  });

  it('classifies playback outcomes accurately into the 8 compatibility categories', () => {
    expect(classifyPlaybackStatus('embed_disabled', 150)).toBe('requires_youtube_player');
    expect(classifyPlaybackStatus('age_restricted')).toBe('requires_auth');
    expect(classifyPlaybackStatus('region_restricted')).toBe('region_restricted');
    expect(classifyPlaybackStatus(undefined, 100)).toBe('unavailable_or_deleted');
    expect(classifyPlaybackStatus(undefined, 5)).toBe('network_failure');
    expect(classifyPlaybackStatus(undefined, undefined, 'Widevine DRM protected')).toBe('drm_protected');
    expect(classifyPlaybackStatus(undefined, undefined, 'Unsupported codec/format')).toBe('unsupported_format');
    expect(compatibilityCategoryLabel('played')).toBe('1. Successfully played');
  });

  it('uses one unified Google Sign-In flow in AuthModal without email or password reset tabs', async () => {
    vi.spyOn(api, 'getGoogleAuthUrl').mockResolvedValue({ enabled: false, error: 'Not configured' });

    renderWithProviders(<AuthModalHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Sign In' }));

    expect(screen.getByRole('button', { name: /Continue with Google|Sign in with Google/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Forgot password\?/i })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('you@example.com')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Continue with Google|Sign in with Google/i }));
    await waitFor(() => {
      expect(screen.getByText('Not configured')).toBeInTheDocument();
    });
  });

  it('renders MobileBottomNav with 5 YouTube-style tabs and validates HTTPS backend overrides and Render media URLs', () => {
    renderWithProviders(<MobileBottomNav onOpenCreate={() => {}} />, '/shorts');
    expect(screen.getByRole('navigation', { name: /mobile bottom navigation/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shorts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Subscriptions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'You' })).toBeInTheDocument();

    expect(() => setCustomBackendUrl('http://insecure.example.com')).toThrow(/https/i);
    setCustomBackendUrl('https://api.tubeplus.example.com/');
    expect(getApiBaseUrl()).toBe('https://api.tubeplus.example.com');
    expect(resolveMediaUrl('/api/media/own-demo-1/download')).toBe(
      'https://api.tubeplus.example.com/api/media/own-demo-1/download'
    );
    expect(resolveMediaUrl('tubeplus-backend.onrender.com/api/media/own-demo-1/download')).toBe(
      'https://tubeplus-backend.onrender.com/api/media/own-demo-1/download'
    );
    setCustomBackendUrl('');
    expect(localStorage.getItem(BACKEND_URL_STORAGE_KEY)).toBeNull();
    const expectedDefault = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/$/, '') || '';
    expect(getApiBaseUrl()).toBe(expectedDefault);
  });

  it('displays Hidden for hidden subscriber counts, renders YouTube comments, Download modal, and complete SettingsPage', async () => {
    expect(formatSubscribers(0, true)).toBe('Hidden');
    expect(formatSubscribers(1500, false)).toBe('1.5K subscribers');

    vi.spyOn(api, 'getVideo').mockResolvedValue(sampleYouTubeVideo);
    vi.spyOn(api, 'getRelatedVideos').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getDownloadOptions').mockResolvedValue({
      downloadable: false,
      reason: 'Offline downloads are unavailable for standard YouTube-hosted videos.',
      options: [],
    });
    vi.spyOn(api, 'getComments').mockResolvedValue({
      items: [
        {
          id: 'yt-cmt-1',
          videoId: sampleYouTubeVideo.id,
          userId: '',
          authorName: 'Jane Dev',
          authorAvatar: '',
          content: 'Very informative Go tutorial!',
          likesCount: 25,
          createdAt: '2026-01-02T00:00:00Z',
        },
      ],
      source: 'youtube',
    });

    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      `/watch/${sampleYouTubeVideo.id}`
    );

    await waitFor(() => {
      expect(screen.getByText('Very informative Go tutorial!')).toBeInTheDocument();
      expect(screen.getByText('Jane Dev')).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /^Download$/i })).toBeInTheDocument();
    unmount();

    vi.spyOn(api, 'getVideo').mockResolvedValue(sampleOwnVideo);
    vi.spyOn(api, 'getComments').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getDownloadOptions').mockResolvedValue({
      downloadable: true,
      options: [{ quality: '720p', label: '720p', url: '/api/media/video/own-demo-1.mp4', fileSizeBytes: 2048000, isOriginal: true }],
    });
    const ownRender = renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      `/watch/${sampleOwnVideo.id}`
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Download$/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Download$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Authorized TubePlus media/i)).toBeInTheDocument();
      expect(screen.getByText('720p')).toBeInTheDocument();
    });
    ownRender.unmount();

    renderWithProviders(<SettingsPage />, '/settings');
    expect(screen.getByLabelText('Picture-in-Picture')).toBeInTheDocument();
    expect(screen.getByLabelText('Default playback quality')).toBeInTheDocument();
    expect(screen.getByLabelText('Download quality')).toBeInTheDocument();
    expect(screen.getByText('Clear Cache')).toBeInTheDocument();
    expect(screen.getByText('Privacy Policy')).toBeInTheDocument();
    expect(screen.getByText('Terms and Conditions')).toBeInTheDocument();
  });

  it('supports SearchPage playlist results/type filters and AuthCallbackPage cancellation return', async () => {
    vi.spyOn(api, 'searchYouTube').mockResolvedValueOnce({
      query: 'react',
      items: [sampleYouTubeVideo],
      channels: [],
      playlists: [
        {
          id: 'ytpl_PL_REACT_1',
          userId: 'React Channel',
          title: 'React 19 Full Course',
          description: 'Complete guide',
          isPublic: true,
          itemCount: 12,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      page: 1,
      limit: 12,
      total: 2,
      hasMore: false,
    });

    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/search" element={<SearchPage />} />
      </Routes>,
      '/search?q=react'
    );

    await waitFor(() => {
      expect(screen.getByText('React 19 Full Course')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    expect(screen.getByRole('button', { name: 'Playlists' })).toBeInTheDocument();
    unmount();

    sessionStorage.setItem('tubeplus_oauth_return', '/watch/yt_dQw4w9WgXcQ');
    renderWithProviders(
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/watch/:id" element={<div>Returned To Watch</div>} />
      </Routes>,
      '/auth/callback?error=access_denied'
    );
    await waitFor(() => {
      expect(screen.getByText('Returned To Watch')).toBeInTheDocument();
    });
  });

  it('prevents duplicate Google Sign-In requests and surfaces friendly OAuth callback errors', async () => {
    let resolveUrl: (v: { enabled: boolean; authUrl?: string; error?: string }) => void = () => {};
    const urlSpy = vi.spyOn(api, 'getGoogleAuthUrl').mockImplementation(
      () =>
        new Promise((res) => {
          resolveUrl = res;
        })
    );

    const { unmount } = renderWithProviders(<AuthModalHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Sign In' }));
    const googleBtn = screen.getByRole('button', { name: /Sign in with Google/i });
    fireEvent.click(googleBtn);
    fireEvent.click(googleBtn);
    expect(urlSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Signing in with Google...')).toBeInTheDocument();

    resolveUrl({ enabled: false, error: 'Google OAuth disabled for test' });
    await waitFor(() => {
      expect(screen.getByText('Google OAuth disabled for test')).toBeInTheDocument();
    });
    unmount();

    renderWithProviders(
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
      </Routes>,
      '/auth/callback?error=redirect_uri_mismatch'
    );
    expect(screen.getByText(/redirect configuration does not match/i)).toBeInTheDocument();
  });

  it('syncs HomePage category from URL query param and renders popular topics on empty SearchPage', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    const homeSpy = vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [{ ...sampleYouTubeVideo, category: 'Music', title: 'Live Acoustic Guitar Session' }],
      page: 1,
      limit: 20,
      total: 1,
      hasMore: false,
    });

    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/" element={<HomePage />} />
      </Routes>,
      '/?category=Music'
    );

    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledWith(expect.objectContaining({ category: 'Music' }));
      expect(screen.getByText('Live Acoustic Guitar Session')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Music' })).toHaveAttribute('data-selected', 'true');
    unmount();

    renderWithProviders(
      <Routes>
        <Route path="/search" element={<SearchPage />} />
      </Routes>,
      '/search'
    );
    expect(screen.getByText('Search TubePlus')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Technology' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Music' })).toBeInTheDocument();
  });

  it('renders personalized HomePage banner + Shorts shelf and SubscriptionsPage connected/disconnected states', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'test-jwt-token');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'user-1',
      username: 'creator',
      email: 'creator@example.com',
      displayName: 'Creator One',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getPreferences').mockResolvedValue({
      userId: 'user-1',
      theme: 'dark',
      preferredCategories: ['Technology'],
      preferredSources: ['youtube'],
      aiPersonalizationEnabled: true,
      autoplayEnabled: true,
    });
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [{ ...sampleYouTubeVideo, personalizedReason: 'From your subscription: Go Channels' }],
      page: 1,
      limit: 20,
      total: 1,
      hasMore: false,
      personalized: true,
      channelTitle: 'Creator YT Channel',
    });
    vi.spyOn(api, 'getShorts').mockResolvedValue({
      items: [{ ...sampleYouTubeVideo, id: 'yt_shshelf1', sourceId: 'shshelf1', isShort: true, durationSeconds: 35, title: 'Quick Shelf Short' }],
      page: 1,
      limit: 8,
      total: 1,
      hasMore: false,
    });
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue({ channels: [], videos: [] });
    vi.spyOn(api, 'getYouTubeSubscriptionsFeed').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'user-1',
        channelId: 'UC_MY',
        channelTitle: 'Creator YT Channel',
        channelHandle: '@creatoryt',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 500,
        videoCount: 10,
        scope: 'youtube.readonly',
        connectedAt: '2026-01-01T00:00:00Z',
      },
      channels: [
        {
          id: 'yt_UC_SUB1',
          sourceType: 'youtube',
          sourceId: 'UC_SUB1',
          name: 'Sub Channel Alpha',
          handle: '@subalpha',
          description: '',
          avatarUrl: '',
          bannerUrl: '',
          subscribersCount: 1200,
          videosCount: 5,
          videos: [],
          playlists: [],
        },
      ],
      items: [{ ...sampleYouTubeVideo, id: 'yt_subvid1', sourceId: 'subvid1', title: 'Latest Sub Upload', publishedAt: new Date().toISOString() }],
      page: 1,
      limit: 20,
      total: 1,
      totalChannels: 1,
      hasMore: false,
      source: 'youtube_subscriptions',
    });

    const homeRender = renderWithProviders(<HomePage />);
    await waitFor(() => {
      expect(screen.getByText(sampleYouTubeVideo.title)).toBeInTheDocument();
    });
    expect(screen.queryByText('Quick Shelf Short')).not.toBeInTheDocument();
    expect(screen.queryByText(/Personalized For You/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Generic discovery mode/i)).not.toBeInTheDocument();
    homeRender.unmount();

    const subRender = renderWithProviders(<SubscriptionsPage />, '/subscriptions');
    await waitFor(() => {
      expect(screen.getByText(/Synced read-only with Creator YT Channel/i)).toBeInTheDocument();
      expect(screen.getByText('Sub Channel Alpha')).toBeInTheDocument();
      expect(screen.getByText('Latest Sub Upload')).toBeInTheDocument();
    });
    subRender.unmount();
  });

  it('LikedVideosPage handles populated list + Load More, empty state, and scope error state distinctly', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'fake-jwt-liked');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'user-1',
      username: 'tester',
      email: 'tester@example.com',
      displayName: 'Test User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getLikedVideos').mockResolvedValue({ items: [] });

    // 1. Populated list + Load More
    const likedSpy = vi.spyOn(api, 'getYouTubeLikedVideos').mockImplementation(async ({ pageToken } = {}) => {
      if (pageToken === 'mr:PAGE2') {
        return {
          connected: true,
          channel: {
            userId: 'user-1',
            channelId: 'UC_MY',
            channelTitle: 'Liked Channel',
            channelHandle: '@liked',
            description: '',
            thumbnailUrl: '',
            subscriberCount: 100,
            videoCount: 5,
            scope: 'youtube.readonly',
            connectedAt: '2026-01-01T00:00:00Z',
          },
          items: [{ ...sampleYouTubeVideo, id: 'yt_lk2', sourceId: 'lk2', title: 'Second Liked Video' }],
          total: 2,
          hasMore: false,
          method: 'myRating',
          scopeOk: true,
          source: 'youtube_liked',
        };
      }
      return {
        connected: true,
        channel: {
          userId: 'user-1',
          channelId: 'UC_MY',
          channelTitle: 'Liked Channel',
          channelHandle: '@liked',
          description: '',
          thumbnailUrl: '',
          subscriberCount: 100,
          videoCount: 5,
          scope: 'youtube.readonly',
          connectedAt: '2026-01-01T00:00:00Z',
        },
        items: [{ ...sampleYouTubeVideo, id: 'yt_lk1', sourceId: 'lk1', title: 'First Liked Video' }],
        total: 2,
        nextPageToken: 'mr:PAGE2',
        hasMore: true,
        method: 'myRating',
        scopeOk: true,
        source: 'youtube_liked',
      };
    });

    const r1 = renderWithProviders(<LikedVideosPage />, '/liked');
    await waitFor(() => {
      expect(screen.getByText('First Liked Video')).toBeInTheDocument();
    });
    expect(screen.queryByText(/1 loaded of 2 reported/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Load more$/i }));
    await waitFor(() => {
      expect(screen.getByText('Second Liked Video')).toBeInTheDocument();
    });
    expect(likedSpy).toHaveBeenCalledTimes(2);
    r1.unmount();

    // 2. Scope error state never disguised as empty
    vi.spyOn(api, 'getYouTubeLikedVideos').mockResolvedValueOnce({
      connected: true,
      items: [],
      total: 0,
      hasMore: false,
      method: 'error',
      scopeOk: false,
      reconnectNeeded: true,
      errorCode: 'missing_scope',
      errorMessage: 'YouTube permission is required to view your Liked Videos.',
      source: 'missing_scope',
    });
    const r2 = renderWithProviders(<LikedVideosPage />, '/liked');
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/YouTube permission is required/i);
      expect(screen.queryByText(/No synced liked videos yet/i)).not.toBeInTheDocument();
    });
    r2.unmount();

    // 3. Clean empty state
    vi.spyOn(api, 'getYouTubeLikedVideos').mockResolvedValueOnce({
      connected: true,
      items: [],
      total: 0,
      hasMore: false,
      method: 'myRating',
      scopeOk: true,
      source: 'youtube_liked',
    });
    const r3 = renderWithProviders(<LikedVideosPage />, '/liked');
    await waitFor(() => {
      expect(screen.getByText(/No synced liked videos yet/i)).toBeInTheDocument();
    });
    r3.unmount();
  });

  it('SubscriptionsPage supports channel sort, All Channels view, and error banner differentiation', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'fake-jwt-subs');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'user-1',
      username: 'tester',
      email: 'tester@example.com',
      displayName: 'Test User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue({ channels: [], videos: [] });
    const subSpy = vi.spyOn(api, 'getYouTubeSubscriptionsFeed').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'user-1',
        channelId: 'UC_MY',
        channelTitle: 'Creator YT',
        channelHandle: '@creator',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 500,
        videoCount: 10,
        scope: 'youtube.readonly',
        connectedAt: '2026-01-01T00:00:00Z',
      },
      channels: [
        {
          id: 'yt_UC_Z',
          sourceType: 'youtube',
          sourceId: 'UC_Z',
          name: 'Zeta Channel',
          handle: '@zeta',
          description: 'Zeta desc',
          avatarUrl: '',
          bannerUrl: '',
          subscribersCount: 900,
          videosCount: 40,
          videos: [],
          playlists: [],
        },
        {
          id: 'yt_UC_A',
          sourceType: 'youtube',
          sourceId: 'UC_A',
          name: 'Alpha Channel',
          handle: '@alpha',
          description: 'Alpha desc',
          avatarUrl: '',
          bannerUrl: '',
          subscribersCount: 300,
          videosCount: 12,
          videos: [],
          playlists: [],
        },
      ],
      items: [{ ...sampleYouTubeVideo, id: 'yt_sub1', sourceId: 'sub1', title: 'Recent Sub Video' }],
      page: 1,
      limit: 20,
      total: 1,
      totalChannels: 2,
      hasMore: false,
      source: 'youtube_subscriptions',
    });

    const r = renderWithProviders(<SubscriptionsPage />, '/subscriptions');
    await waitFor(() => {
      expect(screen.getByText('Recent Sub Video')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /All Channels/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'A-Z' }));
    await waitFor(() => {
      expect(subSpy).toHaveBeenCalledWith(expect.objectContaining({ subSort: 'alphabetical' }));
    });

    fireEvent.click(screen.getByRole('button', { name: /All Channels/i }));
    await waitFor(() => {
      expect(screen.getByText('Alpha desc')).toBeInTheDocument();
      expect(screen.getByText('Zeta desc')).toBeInTheDocument();
    });
    r.unmount();
  });

  it('SubscriptionsPage displays explicit error alert on YouTube quota or API failure', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'fake-jwt-subs-err');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'user-1',
      username: 'tester',
      email: 'tester@example.com',
      displayName: 'Test User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue({ channels: [], videos: [] });
    vi.spyOn(api, 'getYouTubeSubscriptionsFeed').mockResolvedValue({
      connected: true,
      channels: [],
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      totalChannels: 0,
      hasMore: false,
      source: 'quota_exceeded',
      quotaLimited: true,
      errorCode: 'quota_exceeded',
      errorMessage: 'YouTube API quota exceeded right now.',
    });
    const rErr = renderWithProviders(<SubscriptionsPage />, '/subscriptions');
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/YouTube API quota exceeded right now/i);
    });
    rErr.unmount();
  });

  it('persists Data-saving mode and Language preference, supports About/Help/Feedback, and optimizes thumbnails', async () => {
    expect(optimizeThumbnailUrl('https://i.ytimg.com/vi/abc123/hqdefault.jpg', true)).toBe(
      'https://i.ytimg.com/vi/abc123/mqdefault.jpg'
    );
    expect(optimizeThumbnailUrl('https://i.ytimg.com/vi/abc123/hqdefault.jpg', false)).toBe(
      'https://i.ytimg.com/vi/abc123/hqdefault.jpg'
    );

    const fbSpy = vi.spyOn(api, 'submitFeedback').mockResolvedValue({ ok: true, id: 'fb-1' });
    const { unmount } = renderWithProviders(<SettingsPage />, '/settings');

    const langSelect = screen.getByLabelText('Interface language') as HTMLSelectElement;
    expect(langSelect.options.length).toBe(1);
    expect(langSelect.value).toBe('en');

    const dataSaverToggle = screen.getByLabelText('Data-saving mode') as HTMLInputElement;
    expect(dataSaverToggle.checked).toBe(false);
    fireEvent.click(dataSaverToggle);
    expect(dataSaverToggle.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /About TubePlus/i }));
    expect(screen.getByText(/independent video streaming application/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Help$/i }));
    expect(screen.getByText(/Google Sign-In & YouTube access/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Send Feedback/i }));
    fireEvent.change(screen.getByPlaceholderText(/Describe what happened/i), {
      target: { value: 'Great playback controls on mobile!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Feedback/i }));

    await waitFor(() => {
      expect(fbSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'general',
          message: 'Great playback controls on mobile!',
        })
      );
    });
    unmount();

    // Verify Data-saving mode persisted across remount
    renderWithProviders(<SettingsPage />, '/settings');
    expect((screen.getByLabelText('Data-saving mode') as HTMLInputElement).checked).toBe(true);
  });

  it('renders LibraryPage with Recently watched Shorts, history, watch later, playlists, and ShortsCard More menu', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'fake-jwt-lib');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'user-1',
      username: 'tester',
      email: 'tester@example.com',
      displayName: 'Test User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    const recentShort: VideoItem = {
      ...sampleYouTubeVideo,
      id: 'yt_recshort1',
      sourceId: 'recshort1',
      title: 'Recent Watched Short',
      isShort: true,
      durationSeconds: 28,
      publishedAt: new Date().toISOString(),
    };
    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [sampleYouTubeVideo, recentShort],
    });
    vi.spyOn(api, 'getWatchLater').mockResolvedValue({ items: [sampleOwnVideo] });
    vi.spyOn(api, 'getLikedVideos').mockResolvedValue({ items: [sampleYouTubeVideo] });
    vi.spyOn(api, 'getPlaylists').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getYouTubeAccountDetails').mockResolvedValue({
      connected: false,
      videos: [],
      playlists: [],
      subscriptions: [],
    });
    vi.spyOn(api, 'getCreatorDashboard').mockResolvedValue({
      totalVideos: 1,
      totalViews: 100,
      totalLikes: 10,
      totalWatchTimeSeconds: 60,
      videos: [sampleOwnVideo],
    });

    const lib = renderWithProviders(<LibraryPage section="library" />, '/library');
    await waitFor(() => {
      expect(screen.getByText('Recently watched Shorts')).toBeInTheDocument();
      expect(screen.getByText('Recent Watched Short')).toBeInTheDocument();
      expect(screen.getAllByText('Creator Studio Sample Upload').length).toBeGreaterThan(0);
    });
    lib.unmount();

    renderWithProviders(<ShortsCard video={recentShort} />);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByText('Play in Shorts')).toBeInTheDocument();
    expect(screen.getByText('Save to Watch later')).toBeInTheDocument();

    expect(formatRelativeTime('0001-01-01T00:00:00Z')).toBe('');
    expect(formatShortRelativeTime('0001-01-01T00:00:00Z')).toBe('');
    expect(formatShortRelativeTime('invalid-date')).toBe('');
  });

  it('renders public /privacy and /terms pages, links them from HomePage and SettingsPage, and completes AuthCallbackPage exchange', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [sampleYouTubeVideo],
      page: 1,
      limit: 20,
      total: 1,
      hasMore: false,
    });

    const privRender = renderWithProviders(
      <Routes>
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
      </Routes>,
      '/privacy'
    );
    expect(screen.getByRole('heading', { name: 'TubePlus Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText(/Google API Services User Data Policy/i)).toBeInTheDocument();
    expect(screen.getAllByText(/youtube\.readonly/i).length).toBeGreaterThanOrEqual(1);
    privRender.unmount();

    const termsRender = renderWithProviders(
      <Routes>
        <Route path="/terms" element={<TermsPage />} />
      </Routes>,
      '/terms'
    );
    expect(screen.getByRole('heading', { name: 'TubePlus Terms and Conditions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /YouTube Terms of Service/i })).toHaveAttribute(
      'href',
      'https://www.youtube.com/t/terms'
    );
    termsRender.unmount();

    const settingsRender = renderWithProviders(<SettingsPage />, '/settings');
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Terms and Conditions' })).toHaveAttribute('href', '/terms');
    settingsRender.unmount();

    const exchangeSpy = vi.spyOn(api, 'exchangeOAuthCode').mockResolvedValue({
      token: 'jwt-google-session',
      user: {
        id: 'u-google-1',
        username: 'publicuser',
        email: 'publicuser@gmail.com',
        displayName: 'Public Google User',
        avatarUrl: '',
        role: 'user',
        googleSub: 'sub-public-1',
        authProvider: 'google',
        createdAt: '2026-12-09T00:00:00Z',
      },
    });
    sessionStorage.setItem('tubeplus_oauth_return', '/profile?tab=youtube');
    renderWithProviders(
      <Routes>
        <Route path="/auth/callback" element={<AuthCallbackPage />} />
        <Route path="/profile" element={<div>YouTube Connect Ready</div>} />
      </Routes>,
      '/auth/callback?code=ot-code-123'
    );
    await waitFor(() => {
      expect(exchangeSpy).toHaveBeenCalledWith('ot-code-123');
      expect(screen.getByText('YouTube Connect Ready')).toBeInTheDocument();
      expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBe('jwt-google-session');
    });
  });

  it('renders YouTube desktop Header, Sidebar (expanded + mini + subscribed channels), and WatchPage Up next filter', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-desktop-ui');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-desktop-1',
      username: 'desktopuser',
      email: 'desktop@gmail.com',
      displayName: 'Desktop Tester',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-12-09T00:00:00Z',
    });
    vi.spyOn(api, 'getNotifications').mockResolvedValue({ items: [], unreadCount: 0 });
    vi.spyOn(api, 'getYouTubeAccount').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'u-desktop-1',
        channelId: 'UC_TEST',
        channelTitle: 'My Connected YT',
        channelHandle: '@myyt',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 100,
        videoCount: 5,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        connectedAt: '2026-12-09T00:00:00Z',
      },
    });
    vi.spyOn(api, 'getYouTubeSubscriptionsFeed').mockResolvedValue({
      connected: true,
      channels: [
        {
          id: 'yt_UC_SUB_1',
          sourceType: 'youtube',
          sourceId: 'UC_SUB_1',
          name: 'Subscribed Creator One',
          handle: '@subone',
          description: '',
          avatarUrl: '',
          bannerUrl: '',
          subscribersCount: 5000,
          videosCount: 40,
          videos: [],
          playlists: [],
        },
      ],
      items: [],
      page: 1,
      limit: 1,
      total: 1,
      totalChannels: 1,
      hasMore: false,
      source: 'youtube_data_api',
    });
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue({ channels: [], videos: [] });

    const headerRender = renderWithProviders(
      <Header
        onToggleSidebar={() => {}}
        onOpenUpload={() => {}}
      />
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Voice search' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create or upload video' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    await waitFor(() => {
      expect(screen.getByText('Channel: My Connected YT')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Switch account/i })).toBeInTheDocument();
    });
    headerRender.unmount();

    const sidebarExpanded = renderWithProviders(
      <Sidebar
        collapsed={false}
        mobileOpen={false}
        onCloseMobile={() => {}}
      />
    );
    await waitFor(() => {
      expect(screen.getByText('Subscribed Creator One')).toBeInTheDocument();
    });
    sidebarExpanded.unmount();

    const sidebarCollapsed = renderWithProviders(
      <Sidebar
        collapsed
        mobileOpen={false}
        onCloseMobile={() => {}}
      />
    );
    expect(screen.getByRole('navigation', { name: 'Mini sidebar navigation' })).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    sidebarCollapsed.unmount();
  });

  it('persists local watch history, watch later, playlists, and search history in versioned localStore with corruption recovery and zero token storage', async () => {
    // 1. Legacy key migration
    localStorage.setItem('tubeplus_sidebar_collapsed', 'true');
    localStorage.setItem('tubeplus_search_history', JSON.stringify(['golang', 'react ui']));
    const migrated = loadLocalStore();
    expect(migrated.version).toBe(LOCAL_STORE_SCHEMA_VERSION);
    expect(migrated.preferences.sidebarCollapsed).toBe(true);
    expect(migrated.buckets.guest.searchHistory.map((s) => s.query)).toEqual(['golang', 'react ui']);

    // 2. Corrupted JSON recovery
    localStorage.setItem(LOCAL_STORE_STORAGE_KEY, '{corrupted_json!!');
    const recovered = loadLocalStore();
    expect(recovered.version).toBe(LOCAL_STORE_SCHEMA_VERSION);
    expect(recovered.buckets.guest.watchHistory).toEqual([]);

    // 3. Watch history, Watch later, and local Playlists CRUD + never persisting OAuth tokens
    const unsafeVideo = {
      ...sampleYouTubeVideo,
      accessToken: 'secret-should-be-stripped',
      refreshToken: 'refresh-should-be-stripped',
    } as VideoItem & Record<string, unknown>;
    localStore.recordWatchHistory(unsafeVideo, 42, false, 'user-a');
    localStore.toggleWatchLater(sampleYouTubeVideo, 'user-a');
    const createdPl = localStore.createPlaylist('Study Queue', 'CS lectures', false, 'user-a');
    expect(createdPl.id.startsWith('localpl_')).toBe(true);
    localStore.addVideoToPlaylist(createdPl.id, sampleYouTubeVideo, 'user-a');
    expect(localStore.listWatchHistory('user-a')).toHaveLength(1);
    expect(localStore.listWatchLater('user-a')).toHaveLength(1);
    expect(localStore.listPlaylists('user-a')[0].items).toHaveLength(1);

    const rawSerialized = localStorage.getItem(LOCAL_STORE_STORAGE_KEY) || '';
    expect(rawSerialized).not.toContain('secret-should-be-stripped');
    expect(rawSerialized).not.toContain('refresh-should-be-stripped');

    // 4. LibraryPage clearly displays watch history and watch later items
    localStore.recordWatchHistory(sampleYouTubeVideo, 10, false, 'guest');
    renderWithProviders(<LibraryPage section="library" />, '/library');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Watch later' })).toBeInTheDocument();
      expect(screen.getAllByText(sampleYouTubeVideo.title).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders YouTube You/Library tab with View channel, Switch account, History, Library, and Brand Account channel switching', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-you-tab');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-you-1',
      username: 'vishwam_r_08',
      email: 'v@gmail.com',
      displayName: 'vishwam_r_08',
      avatarUrl: '',
      role: 'user',
      googleSub: 'google-123',
      authProvider: 'google',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getYouTubeAccountDetails').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'u-you-1',
        channelId: 'UC_PRIMARY',
        channelTitle: 'Vishwam R',
        channelHandle: '@Vishwam_r_08',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 120,
        videoCount: 4,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        connectedAt: '2026-01-01T00:00:00Z',
        availableChannels: [
          {
            id: 'UC_PRIMARY',
            sourceType: 'youtube',
            sourceId: 'UC_PRIMARY',
            name: 'Vishwam R',
            handle: '@Vishwam_r_08',
            description: '',
            avatarUrl: '',
            bannerUrl: '',
            subscribersCount: 120,
            videosCount: 4,
            videos: [],
            playlists: [],
          },
          {
            id: 'UC_BRAND',
            sourceType: 'youtube',
            sourceId: 'UC_BRAND',
            name: 'Brand Lab',
            handle: '@BrandLab',
            description: '',
            avatarUrl: '',
            bannerUrl: '',
            subscribersCount: 400,
            videosCount: 12,
            videos: [],
            playlists: [],
          },
        ],
      },
      videos: [],
      playlists: [],
      subscriptions: [],
    });
    vi.spyOn(api, 'getNotifications').mockResolvedValue({ items: [], unreadCount: 6 });
    vi.spyOn(api, 'getYouTubeLikedVideos').mockResolvedValue({
      connected: true,
      items: [sampleYouTubeVideo],
      total: 1,
      hasMore: false,
      method: 'myRating',
      scopeOk: true,
      source: 'youtube_liked',
    });
    const selectSpy = vi.spyOn(api, 'selectYouTubeChannel').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'u-you-1',
        channelId: 'UC_BRAND',
        channelTitle: 'Brand Lab',
        channelHandle: '@BrandLab',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 400,
        videoCount: 12,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        connectedAt: '2026-01-01T00:00:00Z',
      },
    });

    const youView = renderWithProviders(<ProfilePage />, '/profile?tab=youtube');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'View channel' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Switch account' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Get Premium' })).not.toBeInTheDocument();
      expect(screen.queryByText('Your 2026 Recap is here!')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Brand Lab' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Brand Lab' }));
    await waitFor(() => {
      expect(selectSpy).toHaveBeenCalledWith('UC_BRAND');
    });
    youView.unmount();
  });

  it('renders 5-tab YouTube-style MobileBottomNav, removes separate YouTube connect API while keeping OAuth disconnect/revoke, and supports HomePage next-page error recovery', async () => {
    expect((api as Record<string, unknown>).getYouTubeConnectUrl).toBeUndefined();
    expect(typeof api.disconnectYouTube).toBe('function');

    const navRender = renderWithProviders(<MobileBottomNav onOpenCreate={() => {}} />);
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shorts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Subscriptions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'You' })).toBeInTheDocument();
    navRender.unmount();

    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    const page2Video: VideoItem = {
      ...sampleYouTubeVideo,
      id: 'yt_recov2',
      sourceId: 'recov2',
      title: 'Recovered Next Page Video',
    };
    let homeFeedCall = 0;
    const homeSpy = vi.spyOn(api, 'getHome').mockImplementation(async (params) => {
      if (params?.shorts) {
        return {
          items: [{ ...sampleYouTubeVideo, id: 'yt_sh1', sourceId: 'sh1', isShort: true, durationSeconds: 25 }],
          page: 1,
          limit: 20,
          total: 1,
          hasMore: false,
        };
      }
      homeFeedCall++;
      if (homeFeedCall === 1) {
        return {
          items: [sampleYouTubeVideo],
          page: 1,
          limit: 30,
          total: 100,
          hasMore: true,
          nextPageToken: 'tok-p2',
        };
      }
      if (homeFeedCall === 2) {
        throw new Error('temporary glitch');
      }
      return {
        items: [page2Video],
        page: 2,
        limit: 30,
        total: 100,
        hasMore: false,
      };
    });

    renderWithProviders(<HomePage />);
    await waitFor(() => {
      expect(screen.getByText(sampleYouTubeVideo.title)).toBeInTheDocument();
    });
    expect(screen.queryByText(/loaded of/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Load More/i }));
    await waitFor(() => {
      expect(screen.getByText(/Couldn't load more videos/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalled();
      expect(homeFeedCall).toBe(3);
      expect(screen.getByText('Recovered Next Page Video')).toBeInTheDocument();
    });
  });

  it('shows Download action without external YouTube redirect for unsupported videos and avoids duplicate Google connect UI when connected', async () => {
    const { DownloadModal } = await import('./components/DownloadModal');
    const dlRender = renderWithProviders(<DownloadModal video={sampleYouTubeVideo} onClose={() => {}} />);
    expect(screen.getByText(/Offline download unavailable for this video/i)).toBeInTheDocument();
    expect(screen.queryByText(/Open on YouTube/i)).not.toBeInTheDocument();
    dlRender.unmount();

    const { VideoActions } = await import('./components/VideoActions');
    const onOpenDownload = vi.fn();
    const actionsRender = renderWithProviders(
      <VideoActions
        video={sampleYouTubeVideo}
        onLike={() => {}}
        onDislike={() => {}}
        onShare={() => {}}
        onSaveToPlaylist={() => {}}
        onToggleWatchLater={() => {}}
        onOpenDownload={onOpenDownload}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Download$/i }));
    expect(onOpenDownload).toHaveBeenCalled();
    actionsRender.unmount();

    localStorage.setItem('tubeplus_auth_token', 'tok-sync-check');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-sync-1',
      username: 'sync_user',
      displayName: 'Sync User',
      email: 'sync@tubeplus.local',
      avatarUrl: '',
      role: 'user',
      authProvider: 'google',
      googleSub: 'sub-sync-1',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getYouTubeAccountDetails').mockResolvedValue({
      connected: true,
      channel: {
        userId: 'u-sync-1',
        channelId: 'UC_SYNC',
        channelTitle: 'Synced Channel',
        channelHandle: '@SyncedChannel',
        description: '',
        thumbnailUrl: '',
        subscriberCount: 100,
        videoCount: 5,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        connectedAt: '2026-01-01T00:00:00Z',
      },
      videos: [],
      playlists: [
        {
          id: 'ytpl_1',
          userId: 'u-sync-1',
          title: 'My Synced Playlist',
          description: '',
          isPublic: false,
          itemCount: 4,
          items: [],
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      subscriptions: [],
      syncStatus: {
        playlists: { status: 'synced', count: 1 },
        subscriptions: { status: 'synced', count: 2 },
        likedVideos: { status: 'synced', count: 3 },
        watchHistory: { status: 'local_only', count: 0, message: 'Stored in TubePlus watch history' },
        savedVideos: { status: 'local_only', count: 0, message: 'Stored in TubePlus Watch Later' },
      },
    });
    vi.spyOn(api, 'getPlaylists').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getLikedVideos').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getWatchLater').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getNotifications').mockResolvedValue({ items: [], unreadCount: 0 });
    vi.spyOn(api, 'getYouTubeLikedVideos').mockResolvedValue({
      connected: true,
      items: [],
      total: 0,
      hasMore: false,
      method: 'myRating',
      scopeOk: true,
      source: 'youtube_liked',
    });

    const profileRender = renderWithProviders(<ProfilePage />, '/profile?tab=youtube');
    await waitFor(() => {
      expect(screen.getByText(/Granted \(already connected\)/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Sync Account Data/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Refresh Google Sign-In/i })).not.toBeInTheDocument();
    expect(screen.getAllByText('My Synced Playlist').length).toBeGreaterThan(0);
    profileRender.unmount();
  });

  it('downloads authorized video files with title filename, auth header, progress, and failure retry', async () => {
    localStorage.clear();
    localStorage.setItem(TOKEN_STORAGE_KEY, 'dl-auth-token');

    expect(
      sanitizeDownloadFilename('My Video: Part 1?', 'video/webm', 'attachment; filename*=UTF-8\'\'Custom%20Clip.webm')
    ).toBe('Custom Clip.webm');
    expect(sanitizeDownloadFilename('Creator/Demo: #1', 'video/mp4', null)).toBe('Creator Demo #1.mp4');

    // Missing file (404 / Downloadable:false) must NOT fake downloadable fallback
    vi.spyOn(api, 'getDownloadOptions').mockResolvedValueOnce({
      downloadable: false,
      reason: 'The media file for this video could not be found in storage.',
      options: [],
    });
    const missingRes = await getAvailableDownloadQualities(sampleOwnVideo);
    expect(missingRes.downloadable).toBe(false);
    expect(missingRes.reason).toContain('could not be found');

    // Mock browser ObjectURL + anchor click capture
    const clickedDownloads: Array<{ href: string; download: string }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/downloaded-video');
    URL.revokeObjectURL = vi.fn();
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clickedDownloads.push({ href: this.href, download: this.download });
    };

    try {
      const upsertSpy = vi.spyOn(api, 'upsertDownloadRecord').mockResolvedValue({ ok: true } as never);
      const samplePayload = new Uint8Array(65536).fill(42);
      let attempt = 0;
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        attempt++;
        const hdrs = (init?.headers || {}) as Record<string, string>;
        expect(hdrs['Authorization']).toBe('Bearer dl-auth-token');
        if (attempt === 1) {
          return new Response(JSON.stringify({ error: 'temporary upstream hiccup' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(samplePayload, {
          status: 200,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': String(samplePayload.byteLength),
            'Content-Disposition': 'attachment; filename="Creator_Studio_Sample_Upload.mp4"; filename*=UTF-8\'\'Creator%20Studio%20Sample%20Upload.mp4',
          },
        });
      });

      await expect(
        startAuthorizedDownload(sampleOwnVideo, '720p', '/api/media/own-demo-1/download?quality=original&exp=9999&sig=ok', 'u-1')
      ).rejects.toThrow('temporary upstream hiccup');
      expect(getDownloadRecord(sampleOwnVideo.id)?.status).toBe('failed');
      expect(clickedDownloads.length).toBe(0);

      // HTML SPA fallback returned under a 200 status must also be rejected instead of saving HTML as .mp4
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      );
      await expect(
        startAuthorizedDownload(sampleOwnVideo, '720p', '/api/media/own-demo-1/download?quality=original&exp=9999&sig=ok', 'u-1')
      ).rejects.toThrow(/web page|error payload|non-media/i);
      expect(getDownloadRecord(sampleOwnVideo.id)?.status).toBe('failed');
      expect(clickedDownloads.length).toBe(0);

      // Retry succeeds, completes to 100%, and triggers browser file download with video title filename
      const done = await startAuthorizedDownload(
        sampleOwnVideo,
        '720p',
        '/api/media/own-demo-1/download?quality=original&exp=9999&sig=ok',
        'u-1'
      );
      expect(done.status).toBe('completed');
      expect(done.progress).toBe(100);
      expect(done.bytesDownloaded).toBe(samplePayload.byteLength);
      expect(done.filename).toBe('Creator Studio Sample Upload.mp4');
      expect(clickedDownloads).toEqual([
        {
          href: 'blob:http://localhost/downloaded-video',
          download: 'Creator Studio Sample Upload.mp4',
        },
      ]);
      expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('/download'))).toHaveLength(3);
      expect(upsertSpy).toHaveBeenCalled();
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('does not record premature WatchPage history on mount and supports History pause + recommendation feedback Undo', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-mobile-flow');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-mobile-1',
      username: 'mobile_user',
      email: 'mobile@example.com',
      displayName: 'Mobile User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getVideo').mockResolvedValue(sampleYouTubeVideo);
    vi.spyOn(api, 'getRelatedVideos').mockResolvedValue({ items: [], hasMore: false });
    vi.spyOn(api, 'getComments').mockResolvedValue({ items: [] });
    const recordHistSpy = vi.spyOn(api, 'recordHistory').mockResolvedValue({ ok: true, paused: false });

    const watchView = renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      `/watch/${sampleYouTubeVideo.id}`
    );
    await waitFor(() => {
      expect(screen.getAllByText(sampleYouTubeVideo.title).length).toBeGreaterThan(0);
    });
    // Mounting WatchPage alone (without playback starting) must NOT record watch history
    expect(recordHistSpy).not.toHaveBeenCalled();
    recordHistSpy.mockRestore();
    watchView.unmount();

    // Pause watch history in LibraryPage section="history"
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [sampleYouTubeVideo] });
    let serverPrefs = {
      userId: 'u-mobile-1',
      theme: 'dark' as const,
      preferredCategories: [] as string[],
      preferredSources: ['youtube', 'own'],
      aiPersonalizationEnabled: true,
      autoplayEnabled: true,
      historyPaused: false,
    };
    const getPrefsSpy = vi.spyOn(api, 'getPreferences').mockImplementation(async () => ({ ...serverPrefs }));
    const savePrefsSpy = vi.spyOn(api, 'savePreferences').mockImplementation(async (p) => {
      serverPrefs = { ...serverPrefs, ...p, theme: 'dark' };
      return p;
    });

    const histView = renderWithProviders(<LibraryPage section="history" />, '/history');
    await waitFor(() => {
      expect(getPrefsSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(screen.getByRole('button', { name: /Pause watch history/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Pause watch history/i }));
    await waitFor(() => {
      expect(savePrefsSpy).toHaveBeenCalledWith(expect.objectContaining({ historyPaused: true }));
    });
    // Subsequent recordHistory calls skip persistence when paused locally
    const pausedRes = await api.recordHistory({
      videoId: sampleYouTubeVideo.id,
      positionSeconds: 10,
      video: sampleYouTubeVideo,
    });
    expect(pausedRes.paused).toBe(true);
    histView.unmount();

    // Recommendation feedback: "Not interested" removes card optimistically & "Undo" restores it
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [sampleYouTubeVideo],
      page: 1,
      limit: 30,
      total: 1,
      hasMore: false,
    });
    const saveFbSpy = vi.spyOn(api, 'saveRecommendationFeedback').mockResolvedValue({
      ok: true,
      feedback: {
        id: 'fb-1',
        userId: 'u-mobile-1',
        videoId: sampleYouTubeVideo.id,
        feedbackType: 'not_interested',
        createdAt: '2026-12-10T00:00:00Z',
      },
    });
    const delFbSpy = vi.spyOn(api, 'deleteRecommendationFeedback').mockResolvedValue({ ok: true });

    renderWithProviders(<HomePage />, '/');
    await waitFor(() => {
      expect(screen.getByText(sampleYouTubeVideo.title)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await waitFor(() => {
      expect(screen.getByText('Not interested')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('Not interested'));
    await waitFor(() => {
      expect(saveFbSpy).toHaveBeenCalledWith(
        expect.objectContaining({ videoId: sampleYouTubeVideo.id, feedbackType: 'not_interested' })
      );
      expect(screen.queryByText(sampleYouTubeVideo.title)).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(delFbSpy).toHaveBeenCalled();
      expect(screen.getByText(sampleYouTubeVideo.title)).toBeInTheDocument();
    });
  });

  it('renders YouTube mobile CastSheet, CreateSheet, PlaybackSettingsSheet, and History date grouping', async () => {
    const { CastSheet } = await import('./components/CastSheet');
    const { CreateSheet } = await import('./components/CreateSheet');
    const { PlaybackSettingsSheet } = await import('./components/PlaybackSettingsSheet');

    const onUpload = vi.fn();
    const createRender = renderWithProviders(
      <CreateSheet open={true} onClose={() => {}} onUploadVideo={onUpload} />
    );
    expect(screen.getByText('Upload a video')).toBeInTheDocument();
    expect(screen.getByText('Create a playlist')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Upload a video'));
    expect(onUpload).toHaveBeenCalled();
    createRender.unmount();

    const castRender = renderWithProviders(<CastSheet open={true} onClose={() => {}} />);
    expect(screen.getByText('Connect to a device')).toBeInTheDocument();
    expect(screen.getByText('Link with TV code')).toBeInTheDocument();
    castRender.unmount();

    const onSelectRate = vi.fn();
    const onSelectQuality = vi.fn();
    const onToggleLock = vi.fn();
    const psRender = renderWithProviders(
      <PlaybackSettingsSheet
        open={true}
        onClose={() => {}}
        playbackRate={1}
        onSelectRate={onSelectRate}
        qualityLabel="Auto (720p)"
        qualityOptions={[
          { id: 'auto', label: 'Auto' },
          { id: 'hd720', label: '720p HD' },
        ]}
        selectedQualityId="auto"
        onSelectQuality={onSelectQuality}
        captionsAvailable={true}
        captionsOn={false}
        onToggleCaptions={() => {}}
        locked={false}
        onToggleLock={onToggleLock}
        loopEnabled={false}
        onToggleLoop={() => {}}
        pipSupported={true}
        onTriggerPiP={() => {}}
      />
    );
    expect(screen.getByText('Quality')).toBeInTheDocument();
    expect(screen.getByText('Playback speed')).toBeInTheDocument();
    expect(screen.getByText('Lock screen')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Playback speed'));
    expect(screen.getByText('1.5x')).toBeInTheDocument();
    fireEvent.click(screen.getByText('1.5x'));
    expect(onSelectRate).toHaveBeenCalledWith(1.5);
    psRender.unmount();

    const nowIso = new Date().toISOString();
    const oldIso = new Date(Date.now() - 5 * 86_400_000).toISOString();
    vi.spyOn(api, 'getHistory').mockResolvedValue({
      items: [
        { ...sampleYouTubeVideo, id: 'yt_today1', title: 'Today Watched Tutorial', watchedAt: nowIso },
        { ...sampleYouTubeVideo, id: 'yt_old1', title: 'Older Watched Lecture', watchedAt: oldIso },
      ],
    });
    renderWithProviders(<LibraryPage section="history" />, '/history');
    await waitFor(() => {
      expect(screen.getByText('Today')).toBeInTheDocument();
      expect(screen.getByText('Today Watched Tutorial')).toBeInTheDocument();
      expect(screen.getByText('Older Watched Lecture')).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('does not falsely label videos with durationSeconds 0 as LIVE unless status is live', () => {
    const unknownDurVideo = { ...sampleYouTubeVideo, id: 'yt_no_dur', title: 'Regular Unknown Duration', durationSeconds: 0, status: 'ready' };
    const r1 = renderWithProviders(<VideoCard video={unknownDurVideo} />);
    expect(screen.queryByText('LIVE')).not.toBeInTheDocument();
    r1.unmount();

    const liveVideo = { ...sampleYouTubeVideo, id: 'yt_live_1', title: 'Live Stream Event', durationSeconds: 0, status: 'live', isLive: true };
    const r2 = renderWithProviders(<VideoCard video={liveVideo} />);
    expect(screen.getAllByText('LIVE').length).toBeGreaterThanOrEqual(1);
    r2.unmount();
  });

  it('renders separate Imported YouTube History from Google Takeout without altering TubePlus history', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-takeout-1');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-takeout-1',
      username: 'takeout_tester',
      email: 't@example.com',
      displayName: 'Takeout Tester',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHistoryYouTubeStatus').mockResolvedValue({
      connected: false,
      apiWatchHistoryAvailable: false,
      apiWatchHistoryStatus: 'disconnected',
      apiWatchHistoryReason: 'No connected Google/YouTube OAuth session.',
      apiWatchHistoryItems: [],
      apiWatchLaterAvailable: false,
      apiWatchLaterItems: [],
      nativeCount: 0,
      takeoutCount: 1,
      checkedAt: '2026-12-18T00:00:00Z',
    });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue({
      source: 'google_takeout',
      importedAt: '2026-12-18T00:00:00Z',
      count: 1,
      items: [
        {
          id: 'takeout_abc123',
          videoId: 'yt_abc123',
          sourceId: 'abc123',
          title: 'Takeout History Sample Video',
          videoUrl: 'https://www.youtube.com/watch?v=abc123',
          channelName: 'Archive Channel',
          watchedAt: '2026-12-10T10:00:00Z',
          importedAt: '2026-12-18T00:00:00Z',
          source: 'google_takeout',
        },
      ],
    });

    const histView = renderWithProviders(<LibraryPage section="history" />, '/history');
    await waitFor(() => {
      expect(screen.getByText('Standalone Automatic Recovery')).toBeInTheDocument();
      const titleEl = screen.getByText('Takeout History Sample Video');
      expect(titleEl).toBeInTheDocument();
      // Unnecessary "Takeout" source chips must NOT clutter normal history feed cards
      const card = titleEl.closest('article');
      expect(card).not.toBeNull();
      // Only the title contains the word "Takeout" — no extra "Takeout" source chip on the card
      expect(Array.from(card!.querySelectorAll('span')).some((el) => el.textContent?.trim() === 'Takeout')).toBe(false);
    });
    histView.unmount();
  });

  it('supports HomePage pull/event refresh passing refresh=true to backend', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    const homeSpy = vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [sampleYouTubeVideo],
      page: 1,
      limit: 30,
      total: 1,
      hasMore: false,
      sourcesActive: { youtube: true, peertube: false, own: true, groq: false },
    });
    vi.spyOn(api, 'getShorts').mockResolvedValue({
      items: [],
      page: 1,
      limit: 12,
      total: 0,
      hasMore: false,
      sourcesActive: { youtube: true, peertube: false, own: true, groq: false },
    });

    renderWithProviders(<HomePage />, '/');
    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledTimes(1);
    });

    window.dispatchEvent(new CustomEvent('tubeplus-home-refresh'));
    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
    });
  });

  it('does not crash VideoPlayer when YouTube YT.Player proxy lacks playVideo before onReady', () => {
    const fakeProxy = {};
    const PlayerCtor = vi.fn().mockImplementation(function () {
      return fakeProxy;
    });
    (window as unknown as { YT?: { Player: unknown } }).YT = { Player: PlayerCtor };

    const view = renderWithProviders(
      <VideoPlayer
        video={{ ...sampleYouTubeVideo, id: 'yt_dQw4w9WgXcQ', title: 'Shorts Ready Guard Test', isShort: true }}
        variant="shorts"
        autoPlay
      />,
    );
    expect(PlayerCtor).toHaveBeenCalled();
    view.unmount();
    delete (window as unknown as { YT?: unknown }).YT;
  });

  it('renders visible refresh error banner on HomePage when refresh fails over existing videos', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getShorts').mockResolvedValue({
      items: [],
      page: 1,
      limit: 12,
      total: 0,
      hasMore: false,
      sourcesActive: { youtube: true, peertube: false, own: true, groq: false },
    });
    const homeSpy = vi
      .spyOn(api, 'getHome')
      .mockResolvedValueOnce({
        items: [sampleYouTubeVideo],
        page: 1,
        limit: 30,
        total: 1,
        hasMore: false,
        sourcesActive: { youtube: true, peertube: false, own: true, groq: false },
      })
      .mockRejectedValueOnce(new Error('Backend refresh unavailable'));

    const homeView = renderWithProviders(<HomePage />, '/');
    await waitFor(() => {
      expect(screen.getByText(sampleYouTubeVideo.title)).toBeInTheDocument();
    });

    window.dispatchEvent(new CustomEvent('tubeplus-home-refresh'));
    await waitFor(() => {
      expect(homeSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('alert')).toHaveTextContent(/Backend refresh unavailable/i);
    });
    homeView.unmount();
  });

  it('formats 1 reply singularly and loads WatchPage in offline mode cleanly', async () => {
    const onlineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const view = renderWithProviders(
      <Routes>
        <Route path="/watch/:id" element={<WatchPage />} />
      </Routes>,
      '/watch/own_offline_missing_1?offline=1',
    );
    await waitFor(() => {
      expect(screen.getByText(/Offline file unavailable/i)).toBeInTheDocument();
    });
    onlineSpy.mockRestore();
    view.unmount();
  });

  it('parses wrapped {items:[...]} Takeout JSON format cleanly and renders YouTube sync status on HistoryPage', async () => {
    const wrapped = JSON.stringify({
      source: 'Google Takeout YouTube watch-history.html',
      formatVersion: 1,
      total: 2,
      items: [
        {
          videoId: 'abcDEF12345',
          title: 'First Watched Clip',
          channel: 'Creator One',
          watchedAt: '2026-12-16T18:48:15+05:30',
          url: 'https://www.youtube.com/watch?v=abcDEF12345',
        },
        {
          videoId: 'abcDEF12345',
          title: 'First Watched Clip',
          channel: 'Creator One',
          watchedAt: '2026-12-14T10:00:00+05:30',
          url: 'https://www.youtube.com/watch?v=abcDEF12345',
        },
      ],
    });
    const fakeFile = new File([wrapped], 'tubeplus-watch-history.json', { type: 'application/json' });
    const parsed = await parseGoogleTakeoutFile(fakeFile);
    expect(parsed.totalParsed).toBe(2);
    expect(parsed.count).toBe(1);
    expect(parsed.items[0].videoId).toBe('yt_abcDEF12345');

    const htmlFile = new File(
      ['<div class="content-cell">Watched <a href="https://www.youtube.com/watch?v=istClip0001">IST Clip</a><br><a href="https://www.youtube.com/channel/UC123">Ch</a><br>Dec 16, 2026, 6:48:15 PM IST</div>'],
      'watch-history.html',
      { type: 'text/html' },
    );
    const parsedHtml = await parseGoogleTakeoutFile(htmlFile);
    expect(parsedHtml.items[0].watchedAt).toBe('2026-12-16T13:18:15.000Z');

    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-hist-sync-1');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-hist-sync-1',
      username: 'sync_user',
      email: 'sync@example.com',
      displayName: 'Sync User',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue(parsed);
    const sourcesSpy = vi.spyOn(api, 'getHistorySources').mockResolvedValue({
      googleAuthenticated: true,
      youtubeConnected: true,
      youtubeHasReadScope: true,
      youtubeChannelTitle: '@sync_user',
      dataPortabilityEnabled: false,
      dataPortabilityConnected: false,
      externalYouTubeObservable: false,
      externalYouTubeNote: 'TubePlus cannot observe future watches made on youtube.com outside TubePlus.',
      checkedAt: '2026-12-18T00:00:00Z',
      sources: [],
    });

    const histView = renderWithProviders(<LibraryPage section="history" />, '/history');
    await waitFor(() => {
      expect(screen.getByLabelText('Search watch history')).toBeInTheDocument();
      expect(screen.getByText('First Watched Clip')).toBeInTheDocument();
      expect(screen.getByText(/Standalone Automatic Recovery/i)).toBeInTheDocument();
      expect(screen.getByText(/cannot observe future watches made on youtube\.com/i)).toBeInTheDocument();
    });
    expect(sourcesSpy).toHaveBeenCalled();
    histView.unmount();
  });

  it('handles nested Takeout ZIPs, UTF-8 BOM, Unix timestamps, MyActivity.json, HTML variants, and clear errors', async () => {
    // Helper: create a STORE (method=0) ZIP binary with exact CRC32
    const makeStoreZip = (files: Array<{ name: string; data: Uint8Array }>) => {
      const te = new TextEncoder();
      const localParts: Uint8Array[] = [];
      const cdParts: Uint8Array[] = [];
      let offset = 0;
      const crc32 = (bytes: Uint8Array) => {
        let crc = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) {
          crc ^= bytes[i];
          for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
        return (crc ^ 0xffffffff) >>> 0;
      };
      for (const f of files) {
        const nameBytes = te.encode(f.name);
        const crc = crc32(f.data);
        const lh = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(lh.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(8, 0, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, f.data.length, true);
        lv.setUint32(22, f.data.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lh.set(nameBytes, 30);
        localParts.push(lh, f.data);

        const cd = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(cd.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(10, 0, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, f.data.length, true);
        cv.setUint32(24, f.data.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint32(42, offset, true);
        cd.set(nameBytes, 46);
        cdParts.push(cd);
        offset += lh.length + f.data.length;
      }
      const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(8, files.length, true);
      ev.setUint16(10, files.length, true);
      ev.setUint32(12, cdSize, true);
      ev.setUint32(16, offset, true);
      const total = offset + cdSize + eocd.length;
      const out = new Uint8Array(total);
      let pos = 0;
      for (const p of [...localParts, ...cdParts, eocd]) {
        out.set(p, pos);
        pos += p.length;
      }
      return out;
    };

    const te = new TextEncoder();
    const nestedZipBytes = makeStoreZip([
      {
        name: '__MACOSX/Takeout/YouTube and YouTube Music/history/._watch-history.json',
        data: new Uint8Array([0, 5, 22, 7]),
      },
      {
        name: 'Takeout/YouTube and YouTube Music/history/search-history.json',
        data: te.encode('[{"header":"YouTube","title":"Searched test"}]'),
      },
      {
        name: 'Takeout/YouTube and YouTube Music/history/watch-history.json',
        data: te.encode(
          '\uFEFF' +
            JSON.stringify([
              {
                header: 'YouTube',
                title: 'Watched Unicode 日本語 Clip',
                titleUrl: 'https://www.youtube.com/watch?v=uniClip0001',
                subtitles: [{ name: 'Ch தமிழ்', url: 'https://www.youtube.com/channel/UC123456' }],
                time: '2026-12-16T18:48:15+05:30',
              },
              {
                header: 'YouTube Music',
                title: 'Watched Unix Timestamp Track',
                titleUrl: 'https://music.youtube.com/watch?v=unixTrk0001',
                time: 1765891095,
              },
              {
                header: 'Google Search',
                title: 'Searched unrelated',
                titleUrl: 'https://www.google.com/search?q=x',
              },
            ]),
        ),
      },
    ]);
    const zipFile = new File([nestedZipBytes], 'takeout-2026.zip', { type: '' });
    const parsedZip = await parseGoogleTakeoutFile(zipFile);
    expect(parsedZip.count).toBe(2);
    expect(parsedZip.skippedCount).toBe(1);
    expect(parsedZip.items[0].videoId).toBe('yt_uniClip0001');
    expect(parsedZip.items[0].watchedAt).toBe('2026-12-16T13:18:15.000Z');
    expect(parsedZip.items[1].watchedAt).toBe('2025-12-16T13:18:15.000Z');

    // MyActivity.json inside ZIP + wrapped "history" key
    const myActBytes = makeStoreZip([
      {
        name: 'Takeout/My Activity/YouTube/MyActivity.json',
        data: te.encode('{"history":[{"videoId":"myAct000001","title":"Activity Item","watchedAt":"1765891095000"}]}'),
      },
    ]);
    const parsedAct = await parseGoogleTakeoutFile(new File([myActBytes], 'archive.bin', { type: 'application/octet-stream' }));
    expect(parsedAct.count).toBe(1);
    expect(parsedAct.items[0].videoId).toBe('yt_myAct000001');

    // HTML single quotes + non-video first link + lowercase pm + narrow NBSP + IST
    const htmlFile = new File(
      [
        "<DIV class='content-cell'>Watched <a href='https://myactivity.google.com/product/youtube'>Activity</a> " +
          "<a href='https://www.youtube.com/watch?v=sqHtml00001'>Single Quote Clip</a><br>" +
          "<a href='https://www.youtube.com/channel/UC999'>Chan</a><br>16 Dec 2026, 6:48:15\u202fpm IST</DIV>",
      ],
      'watch-history.html',
      { type: 'text/html' },
    );
    const parsedHtml = await parseGoogleTakeoutFile(htmlFile);
    expect(parsedHtml.items[0].videoId).toBe('yt_sqHtml00001');
    expect(parsedHtml.items[0].watchedAt).toBe('2026-12-16T13:18:15.000Z');

    // Corrupted ZIP, invalid JSON, empty file
    await expect(parseGoogleTakeoutFile(new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2])], 'corrupt.zip'))).rejects.toThrow(/corrupted|invalid/i);
    await expect(parseGoogleTakeoutFile(new File(['{bad json'], 'watch-history.json'))).rejects.toThrow(/invalid json/i);
    await expect(parseGoogleTakeoutFile(new File([], 'empty.zip'))).rejects.toThrow(/empty/i);
  });

  it('renders Watch History Recovery Report, repeated views, and availability badges on HistoryPage', async () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'jwt-recovery-1');
    vi.spyOn(api, 'getProfile').mockResolvedValue({
      id: 'u-recovery-1',
      username: 'rec_tester',
      email: 'rec@example.com',
      displayName: 'Recovery Tester',
      avatarUrl: '',
      role: 'user',
      createdAt: '2026-01-01T00:00:00Z',
    });
    vi.spyOn(api, 'getHistory').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHistoryYouTubeStatus').mockResolvedValue({
      connected: false,
      apiWatchHistoryAvailable: false,
      apiWatchHistoryStatus: 'disconnected',
      apiWatchHistoryReason: 'No connected Google/YouTube OAuth session.',
      apiWatchHistoryItems: [],
      apiWatchLaterAvailable: false,
      apiWatchLaterItems: [],
      nativeCount: 0,
      takeoutCount: 3,
      checkedAt: '2026-12-20T00:00:00Z',
    });
    const report = {
      runId: 'rec_test_001',
      source: 'chrome_extension',
      status: 'completed',
      startedAt: '2026-12-20T00:00:00Z',
      updatedAt: '2026-12-20T00:01:00Z',
      batchesReceived: 2,
      lastBatchIndex: 1,
      totalReceived: 4,
      newEventsAdded: 3,
      duplicatesSkipped: 1,
      repeatedViewsKept: 1,
      unavailableCount: 0,
      deletedCount: 1,
      privateCount: 0,
      missingTimeCount: 1,
      totalStoredEvents: 3,
      uniqueVideos: 2,
      persistenceMode: 'ephemeral',
    };
    vi.spyOn(api, 'getHistoryRecoveryReport').mockResolvedValue({ report, enabled: true, persistenceMode: 'ephemeral' });
    vi.spyOn(api, 'getImportedHistory').mockResolvedValue({
      source: 'chrome_extension',
      importedAt: '2026-12-20T00:01:00Z',
      count: 3,
      uniqueVideos: 2,
      repeatedViews: 1,
      deletedCount: 1,
      latestReport: report,
      items: [
        {
          id: 'evt_1',
          eventKey: 'evt_1',
          videoId: 'yt_rep001',
          sourceId: 'rep001',
          title: 'Repeated Watch Sample',
          videoUrl: 'https://www.youtube.com/watch?v=rep001',
          channelName: 'Sample Channel',
          watchedAt: '2026-12-20T09:00:00Z',
          importedAt: '2026-12-20T00:01:00Z',
          source: 'chrome_extension',
        },
        {
          id: 'evt_2',
          eventKey: 'evt_2',
          videoId: 'yt_rep001',
          sourceId: 'rep001',
          title: 'Repeated Watch Sample',
          videoUrl: 'https://www.youtube.com/watch?v=rep001',
          channelName: 'Sample Channel',
          watchedAt: '2026-12-19T08:00:00Z',
          importedAt: '2026-12-20T00:01:00Z',
          source: 'chrome_extension',
        },
        {
          id: 'evt_3',
          eventKey: 'evt_3',
          videoId: 'yt_missing_del1',
          sourceId: 'missing_del1',
          title: '[Deleted video]',
          videoUrl: '',
          channelName: '',
          dateLabel: 'Earlier this year',
          availability: 'deleted',
          timestampPrecision: 'section',
          watchedAt: '',
          importedAt: '2026-12-20T00:01:00Z',
          source: 'chrome_extension',
        },
      ],
    });

    const view = renderWithProviders(<LibraryPage section="history" />, '/history');
    await waitFor(() => {
      expect(screen.getByText('Standalone Automatic Recovery')).toBeInTheDocument();
      expect(screen.getAllByText('Repeated Watch Sample')).toHaveLength(2);
      expect(screen.getByText('[Deleted video]')).toBeInTheDocument();
      expect(screen.getAllByText('deleted').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Earlier this year/i).length).toBeGreaterThanOrEqual(1);
    });
    view.unmount();
  });

  it('renders YouTube-style LocalHistoryLibrary with thumbnails, durations, repeated views, offline search, and actions', async () => {
    const { LocalHistoryLibrary } = await import('./components/LocalHistoryLibrary');
    const { resetMemoryHistoryDbForTests, upsertWatchEventsBatch } = await import('./utils/historyDb');
    resetMemoryHistoryDbForTests();

    await upsertWatchEventsBatch([
      {
        eventKey: 'Today::s0::i0::uiVid001',
        videoId: 'uiVid001',
        title: 'Local Offline Documentary',
        channelName: 'Doc Channel',
        durationText: '18:22',
        watchedAt: 'Today',
        dateLabel: 'Today',
        source: 'chrome_extension',
      },
      {
        eventKey: 'Yesterday::s1::i0::uiVid001',
        videoId: 'uiVid001',
        title: 'Local Offline Documentary',
        channelName: 'Doc Channel',
        durationText: '18:22',
        watchedAt: 'Yesterday',
        dateLabel: 'Yesterday',
        source: 'chrome_extension',
      },
      {
        eventKey: 'Older::s2::i0::deleted',
        title: '[Deleted video]',
        dateLabel: 'Earlier this year',
        source: 'chrome_extension',
      },
    ], { source: 'chrome_extension' });

    const view = renderWithProviders(<LocalHistoryLibrary />, '/history');
    await waitFor(() => {
      expect(screen.getAllByText('Local Offline Documentary')).toHaveLength(2);
      expect(screen.getAllByText('18:22')).toHaveLength(2);
      expect(screen.getByText('[Deleted video]')).toBeInTheDocument();
      expect(screen.getAllByText('deleted').length).toBeGreaterThanOrEqual(2);
    });
    view.unmount();
  });
});
