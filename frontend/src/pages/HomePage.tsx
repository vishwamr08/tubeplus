import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Clock, Loader2, PlayCircle, RefreshCw, Sparkles, ThumbsUp, Tv, Youtube } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBar, type HomeSortOption } from '../components/CategoryBar';
import { VideoGrid } from '../components/VideoGrid';
import { ShortsShelf } from '../components/ShortsShelf';
import { VideoGridSkeleton, ShortsGridSkeleton } from '../components/LoadingSkeleton';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { openOAuthUrl } from '../native/capacitor';
import { useToast } from '../context/ToastContext';
import { useDeviceSettings } from '../utils/settings';

const HOME_CATEGORY_KEY = 'tubeplus_home_category';
const HOME_SORT_KEY = 'tubeplus_home_sort';
const HOME_SCROLL_PREFIX = 'tubeplus_home_scroll:';

const SOURCE_LIMITS = {
  home: 30,
  subscriptions: 30,
  liked: 30,
  shorts: 20,
  recommendations: 10,
};

// Ranking priorities for account-specific feed
const RANKING_PRIORITIES = {
  subscribedChannelUploads: 100, // High priority for subscribed channel uploads
  likedVideos: 80, // High priority for liked videos
  recentUploads: 60, // Medium-high priority for recent uploads
  categoryMatches: 40, // Medium priority for category matches
  trendingLocal: 20, // Lower priority for trending local
};

// Helper function to get priority score for a video based on account data
function getVideoPriority(video: VideoItem): number {
  let priority = 0;
  
  // Check personalizedReason from backend - this already tells us the source
  if (video.personalizedReason) {
    // Subscribed channel uploads
    if (video.personalizedReason.includes('From your subscription')) {
      priority += RANKING_PRIORITIES.subscribedChannelUploads;
    }
    // Liked videos
    if (video.personalizedReason.includes('Liked Videos') || video.personalizedReason.includes('Liked on YouTube')) {
      priority += RANKING_PRIORITIES.likedVideos;
    }
    // Recent uploads
    if (video.personalizedReason.includes('Recent')) {
      const daysSincePublish = (Date.now() - new Date(video.publishedAt || 0).valueOf()) / (1000 * 60 * 60 * 24);
      if (daysSincePublish <= 7) {
        priority += RANKING_PRIORITIES.recentUploads;
      } else if (daysSincePublish <= 30) {
        priority += RANKING_PRIORITIES.recentUploads * 0.5;
      }
    }
    // Category matches
    if (video.personalizedReason.includes('Matches your interest')) {
      priority += RANKING_PRIORITIES.categoryMatches;
    }
    // Trending local
    if (video.personalizedReason.includes('Trending in India')) {
      priority += RANKING_PRIORITIES.trendingLocal;
    }
  }
  
  return priority;
}

const DEFAULT_CATEGORIES = [
  'All',
  'For You',
  'Subscriptions',
  'Trending',
  'Music',
  'Technology',
  'Gaming',
  'Education',
  'Entertainment',
  'Sports',
  'News',
  'Science',
  'Movies and trailers',
  'Live streams',
  'Programming',
];

export function HomePage() {
  const { user } = useAuth();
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
  const [pullDistance, setPullDistance] = useState(0);
  const [leadCount, setLeadCount] = useState<number>(() => {
    if (typeof window === 'undefined') return 2;
    const w = window.innerWidth;
    return w >= 1536 ? 8 : w >= 1024 ? 6 : w >= 640 ? 4 : 2;
  });
  const pullStartYRef = useRef<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const restoredScrollRef = useRef<string>('');

  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setLeadCount(w >= 1536 ? 8 : w >= 1024 ? 6 : w >= 640 ? 4 : 2);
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
    getNextPageParam: (lastPage) =>
      !lastPage.endOfFeed && lastPage.nextPageToken && (lastPage.items?.length ?? 0) > 0
        ? lastPage.nextPageToken
        : undefined,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnMount: false,
  });

  const isMainFeedTab = selectedCategory === 'All' || selectedCategory === 'For You';

  const ytSubFeedQuery = useQuery({
    queryKey: ['youtube-subscriptions-feed', user?.id, 'preview'],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: SOURCE_LIMITS.subscriptions }),
    enabled: Boolean(user) && isMainFeedTab && homeQuery.isSuccess,
    staleTime: 5 * 60_000,
  });

  const shortsShelfQuery = useQuery({
    queryKey: ['home-shorts-shelf', user?.id ?? 'anon'],
    queryFn: () => api.getShorts({ limit: SOURCE_LIMITS.shorts }),
    enabled: isMainFeedTab,
    staleTime: 5 * 60_000,
  });

  const recQuery = useQuery({
    queryKey: ['recommendations', user?.id],
    queryFn: () => api.getRecommendations(),
    enabled: Boolean(user) && selectedCategory === 'All' && sortBy === 'recommended',
  });

  const historyQuery = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user) && isMainFeedTab,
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
      { rootMargin: '250px' }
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

  const videos = useMemo(() => {
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    const channelCount = new Map<string, number>();
    for (const page of homeQuery.data?.pages || []) {
      for (const v of page.items || []) {
        if (v.sourceType !== 'youtube' || seen.has(v.id)) continue;
        seen.add(v.id);
        // Compute priority for diversity-aware ranking
        const priority = getVideoPriority(v);
        // Track channel occurrence to avoid excessive repetition
        const chKey = v.channelId || v.channelName;
        const currentCount = channelCount.get(chKey) || 0;
        // Allow inclusion if: has some priority, or is recent, or channel hasn't been over-represented
        const hasPriority = priority > 0;
        const isRecent = v.publishedAt ? (Date.now() - new Date(v.publishedAt).valueOf()) / (1000 * 60 * 60 * 24) <= 7 : false;
        // Include if: has priority, or is recent, or channel hasn't been over-represented
        if (hasPriority || isRecent || currentCount < 3) {
          out.push(v);
          channelCount.set(chKey, (currentCount || 0) + 1);
        }
      }
    }
    // Sort by a blend of priority, recency, and channel diversity
    out.sort((a, b) => {
      const priorityA = getVideoPriority(a);
      const priorityB = getVideoPriority(b);
      // Prefer higher priority, but break ties by recency and then channel diversity
      if (priorityA !== priorityB) return priorityB - priorityA;
      const recA = a.publishedAt ? (Date.now() - new Date(a.publishedAt).valueOf()) / (1000 * 60 * 60 * 24) : 9999;
      const recB = b.publishedAt ? (Date.now() - new Date(b.publishedAt).valueOf()) / (1000 * 60 * 60 * 24) : 9999;
      if (recA !== recB) return recB - recA; // newer first
      // Channel diversity: prefer less-represented channels
      const chA = a.channelId || a.channelName;
      const chB = b.channelId || b.channelName;
      const countA = channelCount.get(chA) || 0;
      const countB = channelCount.get(chB) || 0;
      return countB - countA; // less-represented channels first
    });
    return out;
  }, [homeQuery.data?.pages]);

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

  const historyItems = historyQuery.data?.items || [];
  const continueWatching = useMemo(
    () =>
      historyItems
        .filter((v) => (v.watchProgressSeconds || 0) > 0 && (v.durationSeconds === 0 || (v.watchProgressSeconds || 0) < v.durationSeconds - 5))
        .slice(0, 4),
    [historyItems]
  );

  const firstPage = homeQuery.data?.pages?.[0];
  const isPersonalizedFeed = Boolean(firstPage?.personalized);

  const ytLikedShelfQuery = useQuery({
    queryKey: ['youtube-liked', user?.id, 'shelf'],
    queryFn: () => api.getYouTubeLikedVideos({ limit: SOURCE_LIMITS.liked }),
    enabled: Boolean(user) && isMainFeedTab && homeQuery.isSuccess,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const subPreviewItems = ytSubFeedQuery.data?.connected ? ytSubFeedQuery.data.items.slice(0, 6) : [];
  const ytLikedPreviewItems = ytLikedShelfQuery.data?.connected ? (ytLikedShelfQuery.data.items || []).slice(0, 6) : [];
  const shortsShelfItems = useMemo(() => {
    const items = shortsShelfQuery.data?.items || [];
    const seen = new Set<string>();
    return items.filter((v) => {
      if (v.sourceType !== 'youtube' || seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    }).slice(0, 12);
  }, [shortsShelfQuery.data?.items]);

  const handleConnectYouTube = async () => {
    try {
      const res = await api.getYouTubeConnectUrl();
      if (!res.enabled || !res.authUrl) {
        showToast(res.error || 'YouTube account connection is currently unavailable.');
        return;
      }
      await openOAuthUrl(res.authUrl);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start YouTube connection');
    }
  };

  const handleRefresh = async () => {
    try {
      // Invalidate and refetch the home feed
      await homeQuery.refetch();
      // Invalidate related queries
      if (user) {
        await Promise.allSettled([
          categoriesQuery.refetch(),
          recQuery.isError ? recQuery.refetch() : Promise.resolve(),
        ]);
      }
      showToast('Feed refreshed');
    } catch (err) {
      showToast('Failed to refresh feed. Please try again.');
    }
  };

  const rawErr = homeQuery.error instanceof Error ? homeQuery.error.message : '';
  const friendlyErrorMessage = rawErr.toLowerCase().includes('available soon')
    ? rawErr
    : "Couldn't load videos. Tap to retry.";

  return (
    <div
      className="px-3 sm:px-6 pt-0 pb-24 md:pb-12 max-w-[2400px] mx-auto"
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
        onRefresh={() => void homeQuery.refetch()}
        refreshing={homeQuery.isFetching}
      />

      <section className="mt-3">
        {homeQuery.isLoading ? (
          <>
            <VideoGridSkeleton count={12} />
          </>
        ) : homeQuery.isError ? (
          <ErrorState
            title="Unable to load videos"
            message={friendlyErrorMessage}
            onRetry={() => void handleRefresh()}
            retrying={homeQuery.isFetching}
          />
        ) : videos.length === 0 ? (
          <>
            {isMainFeedTab && shortsShelfItems.length > 0 && <ShortsShelf videos={shortsShelfItems} />}
            <EmptyState
              title="No videos available right now"
              description="Try another category, refresh the feed, or search for topics above."
              action={
                <button
                  type="button"
                  onClick={() => void homeQuery.refetch()}
                  className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-sm font-medium"
                >
                  Refresh feed
                </button>
              }
            />
          </>
        ) : isMainFeedTab && (shortsShelfItems.length > 0 || shortsShelfQuery.isLoading) ? (
          <>
            <VideoGrid videos={videos.slice(0, leadCount)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="lead" />
            {shortsShelfQuery.isLoading && shortsShelfItems.length === 0 ? (
              <div className="my-4">
                <ShortsGridSkeleton count={leadCount >= 4 ? 6 : 4} />
              </div>
            ) : (
              <ShortsShelf videos={shortsShelfItems} />
            )}
            {videos.length > leadCount && (
              <VideoGrid videos={videos.slice(leadCount)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="rest" />
            )}
          </>
        ) : (
          <VideoGrid videos={videos} onSaveToPlaylist={setPlaylistVideo} />
        )}
      </section>

      {isPersonalizedFeed ? (
        <div className="mt-5 px-3.5 py-2.5 rounded-2xl bg-blue-600/10 border border-blue-500/25 text-xs text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="w-3.5 h-3.5 text-[#ff0000] shrink-0" />
            <span>
              Personalized For You
              {firstPage?.channelTitle ? ` • Connected as ${firstPage.channelTitle}` : ''}
            </span>
            {firstPage?.feedBreakdown && (
              <span className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                ({firstPage.feedBreakdown.subscriptions ?? 0} subscriptions •{' '}
                {firstPage.feedBreakdown.liked_related ?? 0} liked-inspired •{' '}
                {firstPage.feedBreakdown.discovery ?? 0} trending)
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Link to="/subscriptions" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Subscriptions
            </Link>
            <Link to="/liked" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Liked Videos
            </Link>
          </div>
        </div>
      ) : user && ytSubFeedQuery.data && !ytSubFeedQuery.data.connected && isMainFeedTab ? (
        <div className="mt-5 px-3.5 py-2.5 rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] text-xs text-[#606060] dark:text-[#aaaaaa] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Youtube className="w-4 h-4 text-[#ff0000] shrink-0" />
            <span>Generic discovery mode — connect your YouTube account to load your subscriptions and personalized feed.</span>
          </div>
          <button
            type="button"
            onClick={() => void handleConnectYouTube()}
            className="px-3.5 py-1.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-medium hover:opacity-90 shrink-0"
          >
            Connect YouTube Account
          </button>
        </div>
      ) : null}

      {user && isMainFeedTab && subPreviewItems.length > 0 && (
        <section className="mt-6 mb-6">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Tv className="w-4 h-4 text-[#ff0000]" />
              <h2 className="text-base font-bold">From your YouTube subscriptions</h2>
            </div>
            <Link to="/subscriptions" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              See all
            </Link>
          </div>
          <VideoGrid videos={subPreviewItems} onSaveToPlaylist={setPlaylistVideo} keyPrefix="subprev" />
        </section>
      )}

      {user && isMainFeedTab && ytLikedPreviewItems.length > 0 && (
        <section className="mt-6 mb-6">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <ThumbsUp className="w-4 h-4 text-[#ff0000]" />
              <h2 className="text-base font-bold">Liked on YouTube</h2>
            </div>
            <Link to="/liked" className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              See all
            </Link>
          </div>
          <VideoGrid videos={ytLikedPreviewItems} onSaveToPlaylist={setPlaylistVideo} keyPrefix="ytliked" />
        </section>
      )}

      {user && isMainFeedTab && continueWatching.length > 0 && (
        <section className="mt-6 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <PlayCircle className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Continue watching</h2>
          </div>
          <VideoGrid videos={continueWatching} onSaveToPlaylist={setPlaylistVideo} keyPrefix="cw" />
        </section>
      )}

      {user && isMainFeedTab && historyItems.length > 0 && (
        <section className="mt-6 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            <h2 className="text-base font-bold">Recently watched</h2>
          </div>
          <VideoGrid videos={historyItems.slice(0, 4)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="rw" />
        </section>
      )}

      {user && selectedCategory === 'All' && recQuery.data && recQuery.data.items.length > 0 && sortBy === 'recommended' && (
        <section className="mt-6 mb-6">
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <Sparkles className="w-4 h-4 text-[#ff0000]" />
            <h2 className="text-base font-bold">Recommended for you</h2>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">• {recQuery.data.reason}</span>
          </div>
          <VideoGrid videos={recQuery.data.items.slice(0, 4)} onSaveToPlaylist={setPlaylistVideo} keyPrefix="rec" />
        </section>
      )}

      {homeQuery.isFetchingNextPage && (
        <div className="mt-6">
          <VideoGridSkeleton count={4} />
        </div>
      )}

      {homeQuery.hasNextPage && (
        <div ref={sentinelRef} className="mt-8 flex justify-center">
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

      <footer className="mt-10 pt-5 border-t border-[#e5e5e5] dark:border-[#272727] flex flex-wrap items-center justify-between gap-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">TubePlus</span>
          <Link to="/privacy" className="hover:underline text-[#065fd4] dark:text-[#3ea6ff]">
            Privacy Policy
          </Link>
          <Link to="/terms" className="hover:underline text-[#065fd4] dark:text-[#3ea6ff]">
            Terms of Service
          </Link>
        </div>
        <span>Independent video discovery powered by official YouTube APIs</span>
      </footer>
    </div>
  );
}
