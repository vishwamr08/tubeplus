import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { MiniPlayerProvider } from './context/MiniPlayerContext';
import { MediaDiagnosticsProvider } from './context/MediaDiagnosticsContext';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MiniPlayerDock } from './components/MiniPlayerDock';
import { initNativeShell } from './native/capacitor';
import { localStore } from './utils/localStore';
import { WifiOff, X } from 'lucide-react';

const AuthModal = lazy(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })));
const UploadModal = lazy(() => import('./components/UploadModal').then((m) => ({ default: m.UploadModal })));
const AIDiscoveryModal = lazy(() => import('./components/AIDiscoveryModal').then((m) => ({ default: m.AIDiscoveryModal })));
const WatchTogetherPanel = lazy(() => import('./components/WatchTogetherPanel').then((m) => ({ default: m.WatchTogetherPanel })));

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const WatchPage = lazy(() => import('./pages/WatchPage').then((m) => ({ default: m.WatchPage })));
const ShortsPage = lazy(() => import('./pages/ShortsPage').then((m) => ({ default: m.ShortsPage })));
const ChannelPage = lazy(() => import('./pages/ChannelPage').then((m) => ({ default: m.ChannelPage })));
const SubscriptionsPage = lazy(() => import('./pages/SubscriptionsPage').then((m) => ({ default: m.SubscriptionsPage })));
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const LikedVideosPage = lazy(() => import('./pages/LikedVideosPage').then((m) => ({ default: m.LikedVideosPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const DiagnosticsPage = lazy(() => import('./pages/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage })));
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage })));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsPage = lazy(() => import('./pages/TermsPage').then((m) => ({ default: m.TermsPage })));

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [wtModalOpen, setWtModalOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [inPip, setInPip] = useState(false);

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
  const hideMobileHeader =
    location.pathname === '/settings' ||
    location.pathname === '/profile' ||
    isSearchRoute ||
    isShortsRoute;

  return (
    <div className="min-h-screen overflow-x-clip bg-white text-[#0f0f0f] dark:bg-[#0f0f0f] dark:text-[#f1f1f1] flex flex-col">
      {!isOnline && !inPip && (
        <div
          role="status"
          className="bg-amber-600 text-white text-xs font-medium px-3 py-1.5 flex items-center justify-center gap-2 z-50"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>You are offline — check your connection to stream YouTube videos or play saved downloads.</span>
        </div>
      )}
      {!inPip && (
        <Header
          onToggleSidebar={handleToggleSidebar}
          onOpenUpload={() => setUploadOpen(true)}
          onOpenAI={() => setAiOpen(true)}
          onOpenWatchTogether={() => setWtModalOpen(true)}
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
            onOpenAI={() => setAiOpen(true)}
            onOpenWatchTogether={() => setWtModalOpen(true)}
          />
        )}

        <main className="flex-1 min-w-0">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/watch/:id" element={<WatchPage />} />
              <Route path="/shorts" element={<ShortsPage />} />
              <Route path="/channel/:id" element={<ChannelPage />} />
              <Route path="/subscriptions" element={<SubscriptionsPage />} />
              <Route path="/library" element={<LibraryPage section="library" />} />
              <Route path="/history" element={<LibraryPage section="history" />} />
              <Route path="/playlists" element={<LibraryPage section="playlists" />} />
              <Route path="/playlists/:id" element={<LibraryPage section="playlist-detail" />} />
              <Route path="/your-videos" element={<LibraryPage section="your-videos" />} />
              <Route path="/watch-later" element={<LibraryPage section="watch-later" />} />
              <Route path="/liked" element={<LikedVideosPage />} />
              <Route path="/downloads" element={<LibraryPage section="downloads" />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/diagnostics" element={<DiagnosticsPage />} />
              <Route path="/auth/callback" element={<AuthCallbackPage />} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Suspense>
        </main>
      </div>

      {!inPip && !isWatchRoute && <MobileBottomNav onOpenCreate={() => setUploadOpen(true)} />}
      <Suspense fallback={null}>
        <AuthModal />
        {uploadOpen && <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />}
        {aiOpen && <AIDiscoveryModal open={aiOpen} onClose={() => setAiOpen(false)} />}
      </Suspense>
      <MiniPlayerDock />

      {wtModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-5 pb-safe relative max-h-[92dvh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setWtModalOpen(false)}
              className="absolute right-3 top-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
            <h3 className="font-bold text-base mb-3 pr-10">Join a Watch Together Room</h3>
            <Suspense fallback={<div className="py-6 text-xs text-[#888]">Loading room...</div>}>
              <WatchTogetherPanel />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <MediaDiagnosticsProvider>
              <MiniPlayerProvider>
                <BrowserRouter>
                  <AppShell />
                </BrowserRouter>
              </MiniPlayerProvider>
            </MediaDiagnosticsProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
