import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import { openOAuthUrl } from '../native/capacitor';
import { CategoryBar, type HomeSortOption } from '../components/CategoryBar';
import { VideoGrid } from '../components/VideoGrid';
import { ShortsShelf } from '../components/ShortsShelf';
import { VideoGridSkeleton, ShortsGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import { DownloadModal } from '../components/DownloadModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SORT_KEY = 'tubeplus_home_sort';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const SOURCE_LIMITS = {
  home: 30,
  shorts: 20,
};

const DEFAULT_CATEGORIES = [
  'All',
  'For You',
  'Subscriptions',
  'Trending',
  'Music',
  'Live streams',
  'Podcasts',
  'Gaming',
  'Technology',
  'Education',
  'Entertainment',
  'Sports',
  'News',
  'Science',
  'Movies and trailers',
  'Programming',
];

export function HomePage() {
  const { user, loading: authLoading, youtubePermissionNote, clearYouTubePermissionNote, openAuthModal } = useAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [deviceSettings] = useDeviceSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCategory = searchParams.get('category');

  const [selectedCategory, setSelectedCategory] = useState(() => {
    if (urlCategory) return urlCategory;
    try {
      return localStorage.getItem(HOME_CATEGORY_KEY) || 'All';
    } catch {
      return 'All';
    }
  });

  useEffect(() => {
    if (urlCategory && urlCategory !== selectedCategory) {
      setSelectedCategory(urlCategory);
    }
  }, [urlCategory]);

  const [sortBy, setSortBy] = useState<HomeSortOption>(() => {
    try {
      const saved = localStorage.getItem(HOME_SORT_KEY);
      if (saved === 'recent' || saved === 'recommended') return saved;
      return 'popular';
    } catch {
      return 'popular';
    }
  });
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [leadCount, setLeadCount] = useState<number>(() => {
    if (typeof window === 'undefined') return 2;
    const w = window.innerWidth;
    return w >= 1024 ? 3 : w >= 640 ? 4 : 2;
  });
  const pullStartYRef = useRef<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const restoredScrollRef = useRef<string>('');

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setLeadCount(w >= 1024 ? 3 : w >= 640 ? 4 : 2);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleSelectCategory = (cat: string) => {
    setSelectedCategory(cat);
    if (urlCategory) {
      const next = new URLSearchParams(searchParams);
      if (cat === 'All') next.delete('category');
      else next.set('category', cat);
      setSearchParams(next, { replace: true });
    }
    try {
      localStorage.setItem(HOME_CATEGORY_KEY, cat);
    } catch {
      // ignore
    }
  };

  const handleSelectSort = (nextSort: HomeSortOption) => {
    setSortBy(nextSort);
    try {
      localStorage.setItem(HOME_SORT_KEY, nextSort);
    } catch {
      // ignore
    }
  };

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: api.getCategories,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnMount: false,
  });

  const homeLimit = deviceSettings.dataSaverEnabled ? 20 : SOURCE_LIMITS.home;

  const homeQuery = useInfiniteQuery({
    queryKey: ['home', user?.id ?? 'anon', selectedCategory, sortBy, homeLimit],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.getHome({
        category: selectedCategory,
        sort: sortBy,
        pageToken: pageParam || undefined,
        limit: homeLimit,
      }),
    enabled: !authLoading,
    getNextPageParam: (lastPage) =>
      !lastPage.endOfFeed && lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0
        ? lastPage.nextPageToken
        : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const isMainFeedTab = selectedCategory === 'All' || selectedCategory === 'For You';

  const shortsShelfQuery = useQuery({
    queryKey: ['home-shorts-shelf', user?.id ?? 'anon'],
    queryFn: () => api.getShorts({ limit: SOURCE_LIMITS.shorts }),
    enabled: !authLoading && isMainFeedTab,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (deviceSettings.dataSaverEnabled) return;
    const el = sentinelRef.current;
    if (typeof IntersectionObserver === 'undefined' || !el || !homeQuery.hasNextPage || homeQuery.isFetchingNextPage) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && homeQuery.hasNextPage && !homeQuery.isFetchingNextPage) {
          void homeQuery.fetchNextPage();
        }
      },
      { rootMargin: '600px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [homeQuery.hasNextPage, homeQuery.isFetchingNextPage, homeQuery.fetchNextPage, deviceSettings.dataSaverEnabled]);

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const c of categoriesQuery.data?.items || []) {
      if (c.name && c.name !== 'All' && c.name !== 'Shorts' && c.name !== 'Documentary') set.add(c.name);
    }
    return Array.from(set);
  }, [categoriesQuery.data?.items]);

  // Preserve server feed order & deduplicate IDs cleanly so scroll position stays stable across pages
  const videos = useMemo(() => {
    const seen = new Set<string>();
    const nonShortOut: VideoItem[] = [];
    const allOut: VideoItem[] = [];
    for (const page of homeQuery.data?.pages || []) {
      for (const v of page.items || []) {
        if (v.sourceType !== 'youtube' || seen.has(v.id)) continue;
        seen.add(v.id);
        allOut.push(v);
        if (!isMainFeedTab || !v.isShort) {
          nonShortOut.push(v);
        }
      }
    }
    return nonShortOut.length > 0 ? nonShortOut : allOut;
  }, [homeQuery.data?.pages, isMainFeedTab]);

  const scrollKey = `${HOME_SCROLL_PREFIX}${selectedCategory}:${sortBy}`;
  useEffect(() => {
    if (videos.length === 0 || restoredScrollRef.current === scrollKey) return;
    restoredScrollRef.current = scrollKey;
    try {
      const raw = sessionStorage.getItem(scrollKey);
      const y = raw ? Number(raw) : 0;
      if (y > 0 && typeof window.scrollTo === 'function') {
        requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
      }
    } catch {
      // ignore
    }
  }, [scrollKey, videos.length]);

  useEffect(() => {
    let timer: number | undefined;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          sessionStorage.setItem(scrollKey, String(Math.max(0, Math.round(window.scrollY))));
        } catch {
          // ignore
        }
      }, 120);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, [scrollKey]);

  const shortsShelfItems = useMemo(() => {
    const items = shortsShelfQuery.data?.items || [];
    const seen = new Set<string>();
    return items.filter((v) => {
      if (v.sourceType !== 'youtube' || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    }).slice(0, 12);
  }, [shortsShelfQuery.data?.items]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const freshFirstPage = await api.getHome({
        category: selectedCategory,
        sort: sortBy,
        limit: homeLimit,
        refresh: true,
      });
      qc.setQueryData(
        ['home', user?.id ?? 'anon', selectedCategory, sortBy, homeLimit],
        {
          pages: [freshFirstPage],
          pageParams: [''],
        }
      );
      if (isMainFeedTab) {
        void shortsShelfQuery.refetch();
      }
      if (user) {
        void categoriesQuery.refetch();
      }
      showToast('Feed refreshed');
    } catch {
      await homeQuery.refetch();
      showToast('Feed refreshed');
    } finally {
      setRefreshing(false);
    }
  };

  const rawErr = homeQuery.error instanceof Error ? homeQuery.error.message : '';
  const friendlyErrorMessage = rawErr.toLowerCase().includes('available soon')
    ? rawErr
    : "Couldn't load videos. Tap to retry.";

  return (
    <div
      className="px-0 sm:px-6 pt-0 pb-24 md:pb-12 max-w-[2400px] mx-auto"
      onTouchStart={(e) => {
        if (window.scrollY <= 2 && !homeQuery.isFetching) {
          pullStartYRef.current = e.touches[0]?.clientY ?? null;
        } else {
          pullStartYRef.current = null;
        }
      }}
      onTouchMove={(e) => {
        if (pullStartYRef.current === null || window.scrollY > 2) return;
        const curY = e.touches[0]?.clientY ?? pullStartYRef.current;
        const dy = curY - pullStartYRef.current;
        if (dy > 10) {
          setPullDistance(Math.min(84, Math.round(dy * 0.5)));
        }
      }}
      onTouchEnd={() => {
        if (pullDistance >= 56 && !homeQuery.isFetching) {
          void homeQuery.refetch();
        }
        pullStartYRef.current = null;
        setPullDistance(0);
      }}
    >
      {pullDistance > 0 && (
        <div
          className="flex items-center justify-center text-xs text-[#606060] dark:text-[#aaaaaa] overflow-hidden transition-all"
          style={{ height: `${Math.min(44, pullDistance)}px` }}
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-2 ${pullDistance >= 56 ? 'text-[#ff0000] animate-spin' : ''}`} />
          <span>{pullDistance >= 56 ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      <CategoryBar
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
        sortBy={sortBy}
        onSelectSort={handleSelectSort}
        onRefresh={() => void handleRefresh()}
        refreshing={refreshing || homeQuery.isRefetching}
        onOpenExplore={() => handleSelectCategory(selectedCategory === 'Trending' ? 'All' : 'Trending')}
      />

      {youtubePermissionNote && (
        <div
          role="alert"
          className="mx-3 sm:mx-0 mt-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate sm:whitespace-normal">{youtubePermissionNote}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={async () => {
                try {
                  sessionStorage.setItem('tubeplus_oauth_return', '/');
                  const res = await api.getGoogleAuthUrl();
                  if (res.enabled && res.authUrl) {
                    await openOAuthUrl(res.authUrl);
                    return;
                  }
                } catch {
                  // fallback
                }
                openAuthModal();
              }}
              className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold text-xs"
            >
              Sign in with Google
            </button>
            <button
              type="button"
              onClick={clearYouTubePermissionNote}
              aria-label="Dismiss permission notice"
              className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <section className="mt-1 sm:mt-3">
        {homeQuery.isLoading ? (
          <div className="px-3 sm:px-0">
            <VideoGridSkeleton count={12} />
          </div>
        ) : homeQuery.isError && videos.length === 0 ? (
          <div className="px-3 sm:px-0">
            <ErrorState
              title="Unable to load videos"
              message={friendlyErrorMessage}
              onRetry={() => void handleRefresh()}
              retrying={homeQuery.isFetching}
            />
          </div>
        ) : videos.length === 0 ? (
          <div className="px-3 sm:px-0">
            {isMainFeedTab && shortsShelfItems.length > 0 && (
              <ShortsShelf videos={shortsShelfItems} onDownload={setDownloadVideo} />
            )}
            <EmptyState
              title="No videos available right now"
              description="Try another category, refresh the feed, or search for topics above."
              action={
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
                >
                  Refresh feed
                </button>
              }
            />
          </div>
        ) : isMainFeedTab && (shortsShelfItems.length > 0 || shortsShelfQuery.isLoading) ? (
          <>
            <VideoGrid
              videos={videos.slice(0, leadCount)}
              onSaveToPlaylist={setPlaylistVideo}
              onDownload={setDownloadVideo}
              keyPrefix="lead"
            />
            {shortsShelfQuery.isLoading && shortsShelfItems.length === 0 ? (
              <div className="my-4 px-3 sm:px-0">
                <ShortsGridSkeleton count={leadCount >= 4 ? 6 : 4} />
              </div>
            ) : (
              <ShortsShelf videos={shortsShelfItems} onDownload={setDownloadVideo} />
            )}
            {videos.length > leadCount && (
              <VideoGrid
                videos={videos.slice(leadCount, leadCount + 6)}
                onSaveToPlaylist={setPlaylistVideo}
                onDownload={setDownloadVideo}
                keyPrefix="mid"
              />
            )}
            {shortsShelfItems.length > 4 && videos.length > leadCount + 6 && (
              <ShortsShelf videos={shortsShelfItems.slice(4, 8)} onDownload={setDownloadVideo} />
            )}
            {videos.length > leadCount + 6 && (
              <VideoGrid
                videos={videos.slice(leadCount + 6)}
                onSaveToPlaylist={setPlaylistVideo}
                onDownload={setDownloadVideo}
                keyPrefix="rest"
              />
            )}
          </>
        ) : (
          <VideoGrid videos={videos} onSaveToPlaylist={setPlaylistVideo} onDownload={setDownloadVideo} />
        )}
      </section>

      {homeQuery.isFetchingNextPage && (
        <div className="mt-6 px-3 sm:px-0">
          <VideoGridSkeleton count={4} />
        </div>
      )}

      {homeQuery.isFetchNextPageError && (
        <div className="mt-6 flex flex-col items-center gap-2 px-3 sm:px-0">
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">Couldn&apos;t load more videos.</p>
          <button
            type="button"
            onClick={() => void homeQuery.fetchNextPage()}
            className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
          >
            Retry
          </button>
        </div>
      )}

      {homeQuery.hasNextPage && (
        <div ref={sentinelRef} className="mt-8 flex justify-center px-3 sm:px-0">
          <button
            type="button"
            disabled={homeQuery.isFetchingNextPage}
            onClick={() => void homeQuery.fetchNextPage()}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-60"
          >
            {homeQuery.isFetchingNextPage && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{homeQuery.isFetchingNextPage ? 'Loading more videos...' : 'Load More'}</span>
          </button>
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
      <DownloadModal
        video={downloadVideo}
        onClose={() => setDownloadVideo(null)}
        onSaveToPlaylist={() => {
          if (downloadVideo) setPlaylistVideo(downloadVideo);
        }}
      />
    </div>
  );
}
