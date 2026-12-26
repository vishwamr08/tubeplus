import { Component, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { MiniPlayerProvider } from './context/MiniPlayerContext';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MiniPlayerDock } from './components/MiniPlayerDock';
import { CreateSheet } from './components/CreateSheet';
import { useAuth } from './context/AuthContext';
import { HomePage } from './pages/HomePage';
import { ShortsPage } from './pages/ShortsPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { ProfilePage } from './pages/ProfilePage';
import { initNativeShell } from './native/capacitor';
import { localStore } from './utils/localStore';
import { initStandaloneRecoveryCoordinator } from './utils/historyRecoveryCoordinator';
import { initSyncOutboxListeners } from './api/client';
import { WifiOff } from 'lucide-react';

const WatchPage = lazy(() => import('./pages/WatchPage').then((m) => ({ default: m.WatchPage })));
const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const ChannelPage = lazy(() => import('./pages/ChannelPage').then((m) => ({ default: m.ChannelPage })));
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const LikedVideosPage = lazy(() => import('./pages/LikedVideosPage').then((m) => ({ default: m.LikedVideosPage })));
const AuthModal = lazy(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })));
const UploadModal = lazy(() => import('./components/UploadModal').then((m) => ({ default: m.UploadModal })));

const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage })));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsPage = lazy(() => import('./pages/TermsPage').then((m) => ({ default: m.TermsPage })));

type PersistentTab = 'home' | 'shorts' | 'subscriptions' | 'profile';

const TAB_ORDER: Record<PersistentTab, number> = {
  home: 0,
  shorts: 1,
  subscriptions: 2,
  profile: 3,
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function PageFallback() {
  return (
    <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 animate-pulse">
      {Array.from({ length: 8 }).map((_, idx) => (
        <div key={idx} className="space-y-3">
          <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
          <div className="h-4 w-3/4 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
        </div>
      ))}
    </div>
  );
}

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    const saved = localStore.getSidebarCollapsed();
    if (typeof saved === 'boolean') return saved;
    return typeof window !== 'undefined' ? window.innerWidth < 1312 : false;
  });
  const [userToggledSidebar, setUserToggledSidebar] = useState(false);
  const { user, openAuthModal } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [inPip, setInPip] = useState(false);

  useEffect(() => {
    const cleanupRecovery = initStandaloneRecoveryCoordinator();
    const cleanupOutbox = initSyncOutboxListeners();
    return () => {
      cleanupRecovery();
      cleanupOutbox();
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (!userToggledSidebar) {
        setSidebarCollapsed(window.innerWidth < 1312);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [userToggledSidebar]);

  useEffect(() => {
    return initNativeShell({
      onNavigate: (path) => navigate(path),
      onOnlineChange: (online) => setIsOnline(online),
      onPiPChange: (active) => setInPip(active),
    });
  }, [navigate]);

  const isWatchRoute = location.pathname.startsWith('/watch');
  const isShortsRoute = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');

  const handleToggleSidebar = () => {
    if (window.innerWidth < 768 || isWatchRoute) {
      setMobileMenuOpen((p) => !p);
    } else {
      setUserToggledSidebar(true);
      setSidebarCollapsed((p) => {
        const next = !p;
        localStore.setSidebarCollapsed(next);
        return next;
      });
    }
  };

  const isSearchRoute = location.pathname === '/search';
  const isChannelRoute = location.pathname.startsWith('/channel/');
  const hideMobileHeader =
    location.pathname === '/settings' ||
    location.pathname === '/profile' ||
    location.pathname === '/history' ||
    location.pathname === '/liked' ||
    location.pathname === '/downloads' ||
    location.pathname === '/watch-later' ||
    location.pathname === '/playlists' ||
    location.pathname.startsWith('/playlists/') ||
    location.pathname === '/your-videos' ||
    isSearchRoute ||
    isShortsRoute ||
    isChannelRoute ||
    isWatchRoute;

  const activePersistentTab: PersistentTab | null =
    location.pathname === '/'
      ? 'home'
      : isShortsRoute
        ? 'shorts'
        : location.pathname === '/subscriptions'
          ? 'subscriptions'
          : location.pathname === '/profile'
            ? 'profile'
            : null;

  const [mountedTabs, setMountedTabs] = useState<Partial<Record<PersistentTab, boolean>>>(() =>
    activePersistentTab ? { [activePersistentTab]: true } : {}
  );
  const [tabTransitionClass, setTabTransitionClass] = useState<string>('');
  const prevTabRef = useRef<PersistentTab | null>(activePersistentTab);
  const activeTabRef = useRef<PersistentTab | null>(activePersistentTab);
  const scrollByTabRef = useRef<Partial<Record<PersistentTab, number>>>({});

  useEffect(() => {
    const onScroll = () => {
      if (activeTabRef.current) {
        scrollByTabRef.current[activeTabRef.current] = window.scrollY;
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const prevTab = prevTabRef.current;
    activeTabRef.current = activePersistentTab;
    if (activePersistentTab) {
      setMountedTabs((prev) => (prev[activePersistentTab] ? prev : { ...prev, [activePersistentTab]: true }));
      if (prevTab && prevTab !== activePersistentTab) {
        setTabTransitionClass(
          TAB_ORDER[activePersistentTab] > TAB_ORDER[prevTab] ? 'yt-tab-enter-right' : 'yt-tab-enter-left'
        );
      } else {
        setTabTransitionClass('');
      }
      prevTabRef.current = activePersistentTab;
      const savedY = activePersistentTab === 'shorts' ? 0 : scrollByTabRef.current[activePersistentTab] ?? 0;
      window.scrollTo({ top: savedY, behavior: 'auto' });
    }
  }, [activePersistentTab]);

  return (
    <div className="min-h-screen overflow-x-clip bg-white text-[#0f0f0f] dark:bg-[#0f0f0f] dark:text-[#f1f1f1] flex flex-col">
      {!isOnline && !inPip && (
        <div
          role="status"
          className="bg-amber-600 text-white text-xs font-medium px-3 py-1.5 flex items-center justify-center gap-2 z-50"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>You are offline — check your connection to stream videos or play saved downloads.</span>
        </div>
      )}
      {!inPip && (
        <Header
          onToggleSidebar={handleToggleSidebar}
          onOpenUpload={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            setUploadOpen(true);
          }}
          hideOnMobile={hideMobileHeader}
        />
      )}

      <div className="flex flex-1 min-w-0">
        {!inPip && (
          <Sidebar
            collapsed={sidebarCollapsed}
            hidePermanent={isWatchRoute}
            mobileOpen={mobileMenuOpen}
            onCloseMobile={() => setMobileMenuOpen(false)}
          />
        )}

        <main className="flex-1 min-w-0 isolate">
          {mountedTabs.home && (
            <div
              className={activePersistentTab === 'home' ? `min-w-0 ${tabTransitionClass}` : 'hidden'}
              aria-hidden={activePersistentTab !== 'home'}
            >
              <HomePage
                isTabActive={activePersistentTab === 'home'}
                onOpenExplore={() => setMobileMenuOpen(true)}
              />
            </div>
          )}
          {mountedTabs.shorts && (
            <div
              className={activePersistentTab === 'shorts' ? `min-w-0 ${tabTransitionClass}` : 'hidden'}
              aria-hidden={activePersistentTab !== 'shorts'}
            >
              <ShortsPage isTabActive={activePersistentTab === 'shorts'} />
            </div>
          )}
          {mountedTabs.subscriptions && (
            <div
              className={activePersistentTab === 'subscriptions' ? `min-w-0 ${tabTransitionClass}` : 'hidden'}
              aria-hidden={activePersistentTab !== 'subscriptions'}
            >
              <SubscriptionsPage isTabActive={activePersistentTab === 'subscriptions'} />
            </div>
          )}
          {mountedTabs.profile && (
            <div
              className={activePersistentTab === 'profile' ? `min-w-0 ${tabTransitionClass}` : 'hidden'}
              aria-hidden={activePersistentTab !== 'profile'}
            >
              <ProfilePage isTabActive={activePersistentTab === 'profile'} />
            </div>
          )}

          {activePersistentTab === null && (
            <div key={location.pathname} className="yt-route-enter min-w-0">
              <Suspense fallback={<PageFallback />}>
                <Routes>
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/watch/:id" element={<WatchPage />} />
                  <Route path="/channel/:id" element={<ChannelPage />} />
                  <Route path="/library" element={<LibraryPage section="library" />} />
                  <Route path="/history" element={<LibraryPage section="history" />} />
                  <Route path="/playlists" element={<LibraryPage section="playlists" />} />
                  <Route path="/playlists/:id" element={<LibraryPage section="playlist-detail" />} />
                  <Route path="/your-videos" element={<LibraryPage section="your-videos" />} />
                  <Route path="/watch-later" element={<LibraryPage section="watch-later" />} />
                  <Route path="/liked" element={<LikedVideosPage />} />
                  <Route path="/downloads" element={<LibraryPage section="downloads" />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/auth/callback" element={<AuthCallbackPage />} />
                  <Route path="/privacy" element={<PrivacyPolicyPage />} />
                  <Route path="/terms" element={<TermsPage />} />
                  <Route path="*" element={<HomePage onOpenExplore={() => setMobileMenuOpen(true)} />} />
                </Routes>
              </Suspense>
            </div>
          )}
        </main>
      </div>

      {!inPip && !isWatchRoute && <MobileBottomNav onOpenCreate={() => setCreateSheetOpen(true)} />}
      <CreateSheet
        open={createSheetOpen}
        onClose={() => setCreateSheetOpen(false)}
        onUploadVideo={() => {
          if (!user) {
            openAuthModal();
            return;
          }
          setUploadOpen(true);
        }}
      />
      <Suspense fallback={null}>
        <AuthModal />
        {uploadOpen && <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />}
      </Suspense>
      <MiniPlayerDock />
    </div>
  );
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Something went wrong while rendering.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-white dark:bg-[#0f0f0f] text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-center p-6 text-center">
          <div className="max-w-md space-y-4">
            <h1 className="text-lg font-bold">Unable to display this screen</h1>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">{this.state.message}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="px-5 py-2 rounded-full bg-[#ff0033] text-white text-sm font-medium"
              >
                Back to Home
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <MiniPlayerProvider>
              <BrowserRouter>
                <AppErrorBoundary>
                  <AppShell />
                </AppErrorBoundary>
              </BrowserRouter>
            </MiniPlayerProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
