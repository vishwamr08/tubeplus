import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  ListVideo,
  LogOut,
  Moon,
  MoreVertical,
  PlaySquare,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  User,
  UserCircle,
  Users,
} from 'lucide-react';
import { YouTubeLogoMark, YouTubeMenuIcon } from './YouTubeIcons';
import { SearchBar } from './SearchBar';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { formatRelativeTime } from '../utils/format';

interface HeaderProps {
  onToggleSidebar: () => void;
  onOpenUpload: () => void;
  onOpenAI: () => void;
  onOpenWatchTogether: () => void;
  hideOnMobile?: boolean;
}

export function Header({
  onToggleSidebar,
  onOpenUpload,
  onOpenAI,
  onOpenWatchTogether,
  hideOnMobile = false,
}: HeaderProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [debouncedQ, setDebouncedQ] = useState(searchParams.get('q') || '');
  const [searchFocused, setSearchFocused] = useState(false);
  const aiSearch = searchParams.get('ai') === 'true';
  const [listening, setListening] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { user, openAuthModal, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(searchParams.get('q') || '');
  }, [searchParams]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQ(query.trim()), 200);
    return () => window.clearTimeout(id);
  }, [query]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserMenuOpen(false);
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) setToolsMenuOpen(false);
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSearchFocused(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setUserMenuOpen(false);
        setToolsMenuOpen(false);
        setSearchFocused(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const suggestionsQ = useQuery({
    queryKey: ['search-suggestions', debouncedQ, user?.id],
    queryFn: () => api.getSearchSuggestions(debouncedQ),
    enabled: searchFocused && (debouncedQ.length > 0 || Boolean(user)),
  });

  const searchHistoryQ = useQuery({
    queryKey: ['search-history', user?.id],
    queryFn: api.getSearchHistory,
    enabled: Boolean(user) && searchFocused && debouncedQ.length === 0,
  });

  const ytAccountQ = useQuery({
    queryKey: ['youtube-account-status', user?.id],
    queryFn: api.getYouTubeAccount,
    enabled: Boolean(user) && userMenuOpen,
    staleTime: 5 * 60_000,
  });

  const selectChannelMutation = useMutation({
    mutationFn: (channelId: string) => api.selectYouTubeChannel(channelId),
    onSuccess: () => {
      for (const k of [
        'youtube-account',
        'youtube-account-status',
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'sidebar-yt-subs',
        'home',
      ]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
      showToast('Switched active channel');
    },
    onError: () => showToast('Could not switch channel'),
  });

  const clearSearchHistoryMutation = useMutation({
    mutationFn: api.clearSearchHistory,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['search-history'] });
      void qc.invalidateQueries({ queryKey: ['search-suggestions'] });
      showToast('Search history cleared');
    },
  });

  const notifQ = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: api.getNotifications,
    enabled: Boolean(user),
    refetchInterval: 30_000,
  });

  const markReadMutation = useMutation({
    mutationFn: api.markNotificationRead,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllReadMutation = useMutation({
    mutationFn: api.markAllNotificationsRead,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const deleteNotifMutation = useMutation({
    mutationFn: api.deleteNotification,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const runSearch = (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setQuery(trimmed);
    setSearchFocused(false);
    setMobileSearchOpen(false);
    const qs = new URLSearchParams({ q: trimmed });
    if (aiSearch) qs.set('ai', 'true');
    navigate(`/search?${qs.toString()}`);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  const handleVoiceSearch = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice search is not supported in this browser. Type your query or use AI Discovery.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (ev) => {
      const spoken = ev.results[0]?.[0]?.transcript || '';
      if (spoken) {
        setQuery(spoken);
        navigate(`/search?q=${encodeURIComponent(spoken)}&ai=true`);
      }
    };
    rec.onerror = () => {
      setListening(false);
      showToast('Could not capture voice input.');
    };
    rec.onend = () => setListening(false);
    rec.start();
  };

  const recentItems = searchHistoryQ.data?.items || [];
  const suggestionItems = suggestionsQ.data?.items || [];
  const showDropdown =
    (searchFocused || mobileSearchOpen) &&
    ((debouncedQ.length === 0 && recentItems.length > 0) || (debouncedQ.length > 0 && suggestionItems.length > 0));

  const unreadCount = notifQ.data?.unreadCount || 0;
  const notifications = notifQ.data?.items || [];
  const ytConnected = Boolean(ytAccountQ.data?.connected && ytAccountQ.data?.channel);

  return (
    <header
      className={`sticky top-0 z-40 pt-safe h-14 px-2 sm:px-4 yt-frosted-header items-center justify-between gap-2 ${
        hideOnMobile ? 'hidden md:flex' : 'flex'
      }`}
    >
      {mobileSearchOpen ? (
        <SearchBar
          mobile
          query={query}
          debouncedQ={debouncedQ}
          aiSearch={aiSearch}
          listening={listening}
          showDropdown={Boolean(showDropdown)}
          recentItems={recentItems}
          suggestionItems={suggestionItems}
          onQueryChange={setQuery}
          onFocus={() => setSearchFocused(true)}
          onSubmit={handleSubmit}
          onRunSearch={runSearch}
          onClearHistory={() => clearSearchHistoryMutation.mutate()}
          onVoiceSearch={handleVoiceSearch}
          onCloseMobile={() => {
            setMobileSearchOpen(false);
            setSearchFocused(false);
          }}
        />
      ) : (
        <>
          {/* Left: Hamburger + TubePlus Logo (exact YouTube 56px masthead spacing) */}
          <div className="flex items-center gap-1 sm:gap-3.5 shrink-0">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="hidden md:flex w-10 h-10 items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors text-[#0f0f0f] dark:text-[#f1f1f1]"
              aria-label="Toggle navigation menu"
            >
              <YouTubeMenuIcon className="w-6 h-6" />
            </button>
            <Link
              to="/"
              className="flex items-center gap-1.5 select-none h-10 px-1 sm:px-0.5"
              aria-label="TubePlus Home"
            >
              <YouTubeLogoMark className="w-[29px] h-[20px] shrink-0" />
              <span className="text-[20px] sm:text-[19px] font-bold tracking-[-0.04em] text-[#0f0f0f] dark:text-[#f1f1f1] leading-none">
                TubePlus
              </span>
            </Link>
          </div>

          {/* Center: Desktop YouTube Search Bar + Mic (640px input + 40px mic + 12px gap) */}
          <div
            ref={searchBoxRef}
            className="hidden md:flex items-center flex-1 max-w-[692px] mx-4"
          >
            <SearchBar
              query={query}
              debouncedQ={debouncedQ}
              aiSearch={aiSearch}
              listening={listening}
              showDropdown={Boolean(showDropdown)}
              recentItems={recentItems}
              suggestionItems={suggestionItems}
              onQueryChange={setQuery}
              onFocus={() => setSearchFocused(true)}
              onSubmit={handleSubmit}
              onRunSearch={runSearch}
              onClearHistory={() => clearSearchHistoryMutation.mutate()}
              onVoiceSearch={handleVoiceSearch}
            />
          </div>

          {/* Right: Create + Notifications + User Avatar / Sign in */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              className="md:hidden order-3 w-10 h-10 flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
              aria-label="Open search"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  openAuthModal();
                  return;
                }
                onOpenUpload();
              }}
              className="hidden sm:flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors text-[14px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]"
              title="Create / Upload video"
              aria-label="Create or upload video"
            >
              <Plus className="w-[18px] h-[18px] stroke-[2]" />
              <span>Create</span>
            </button>

            <div className="relative order-1 md:order-2" ref={notifRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((p) => !p)}
                className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors relative"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5 stroke-[1.8]" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#e1002d] text-white text-[10px] font-bold flex items-center justify-center leading-none">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="fixed inset-x-3 top-14 sm:inset-x-auto sm:top-auto sm:absolute sm:right-0 sm:mt-2 sm:w-[400px] rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-[0_4px_32px_rgba(0,0,0,0.28)] overflow-hidden z-50">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-black/10 dark:border-white/10">
                    <span className="font-medium text-base">Notifications</span>
                    {user && unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => markAllReadMutation.mutate()}
                        className="inline-flex items-center gap-1 text-xs text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>
                  {!user ? (
                    <div className="py-8 px-4 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
                      Sign in to receive TubePlus subscription, comment, and upload updates.
                    </div>
                  ) : notifications.length === 0 ? (
                    <div className="py-8 px-4 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
                      Your notifications live here. Subscribe to channels to stay updated.
                    </div>
                  ) : (
                    <div className="max-h-96 overflow-y-auto divide-y divide-black/5 dark:divide-white/5">
                      {notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`py-3 px-4 flex items-start gap-2.5 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] ${
                            !n.isRead ? 'bg-[#065fd4]/[0.05] dark:bg-[#3ea6ff]/[0.06]' : ''
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.isRead) markReadMutation.mutate(n.id);
                                setNotifOpen(false);
                                if (n.link) navigate(n.link);
                              }}
                              className="text-left w-full"
                            >
                              <div className="text-sm font-medium flex items-center gap-1.5">
                                {!n.isRead && <span className="w-1.5 h-1.5 rounded-full bg-[#065fd4] dark:bg-[#3ea6ff] shrink-0" />}
                                <span className="truncate">{n.title}</span>
                              </div>
                              {n.message && (
                                <p className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-0.5">
                                  {n.message}
                                </p>
                              )}
                              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mt-1">
                                {formatRelativeTime(n.createdAt)}
                              </div>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteNotifMutation.mutate(n.id)}
                            className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[#606060] dark:text-[#aaaaaa]"
                            aria-label="Delete notification"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {user ? (
              <div className="relative hidden md:block md:order-3" ref={userRef}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  onClick={() => setUserMenuOpen((p) => !p)}
                  className="ml-1 w-8 h-8 rounded-full overflow-hidden bg-[#ff0000] text-white font-medium text-sm flex items-center justify-center focus:outline-none ring-1 ring-black/10 dark:ring-white/15"
                  aria-label="Account menu"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.displayName} className="w-full h-full object-cover" />
                  ) : (
                    (user.displayName || user.username || 'U').charAt(0).toUpperCase()
                  )}
                </button>
                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-[300px] rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-[0_4px_32px_rgba(0,0,0,0.3)] py-2 z-50 text-sm">
                    <div className="px-4 py-3 flex items-start gap-3 border-b border-black/10 dark:border-white/10">
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-[#ff0000] text-white font-medium flex items-center justify-center shrink-0">
                        {user.avatarUrl ? (
                          <img src={user.avatarUrl} alt={user.displayName} className="w-full h-full object-cover" />
                        ) : (
                          (user.displayName || user.username || 'U').charAt(0).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[15px] truncate">{user.displayName || user.username}</div>
                        <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">{user.email}</div>
                        <Link
                          to={ytConnected && ytAccountQ.data?.channel?.channelId ? `/channel/yt_${encodeURIComponent(ytAccountQ.data.channel.channelId)}` : '/profile'}
                          onClick={() => setUserMenuOpen(false)}
                          className="inline-block mt-1.5 text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                        >
                          View your channel
                        </Link>
                      </div>
                    </div>

                    {/* Connected Channel & Brand Account Switcher */}
                    <div className="px-4 py-2 border-b border-black/10 dark:border-white/10 space-y-1.5">
                      {ytConnected ? (
                        <>
                          <div className="flex items-center justify-between gap-2 py-1 text-xs">
                            <span className="flex items-center gap-2 min-w-0">
                              <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                              <span className="truncate">Channel: {ytAccountQ.data?.channel?.channelTitle}</span>
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Synced
                            </span>
                          </div>
                          {ytAccountQ.data?.channel?.availableChannels && ytAccountQ.data.channel.availableChannels.length > 1 && (
                            <div className="space-y-1 pt-1">
                              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Switch channel:</div>
                              {ytAccountQ.data.channel.availableChannels.map((ch) => {
                                const isCur = ch.sourceId === ytAccountQ.data?.channel?.channelId;
                                return (
                                  <button
                                    key={ch.id}
                                    type="button"
                                    onClick={() => selectChannelMutation.mutate(ch.sourceId || ch.id)}
                                    className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-xs text-left"
                                  >
                                    <span className="truncate">{ch.name}</span>
                                    {isCur && <Check className="w-3.5 h-3.5 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </>
                      ) : ytAccountQ.isFetching ? (
                        <div className="py-1 text-xs text-[#606060] dark:text-[#aaaaaa]">
                          Checking synced account...
                        </div>
                      ) : user.googleSub && !ytAccountQ.data?.hasReadScope ? (
                        <Link
                          to="/profile"
                          onClick={() => setUserMenuOpen(false)}
                          className="w-full flex items-center justify-between gap-2 py-1 text-xs text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          <span className="truncate">Additional read permission needed for library sync</span>
                        </Link>
                      ) : (
                        <Link
                          to="/profile"
                          onClick={() => setUserMenuOpen(false)}
                          className="w-full flex items-center justify-between gap-2 py-1 text-xs hover:text-[#065fd4] dark:hover:text-[#3ea6ff]"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <UserCircle className="w-4 h-4 shrink-0" />
                            <span className="truncate">Manage Google account & sync</span>
                          </span>
                        </Link>
                      )}
                    </div>

                    <div className="py-1 border-b border-black/10 dark:border-white/10">
                      <Link
                        to="/profile"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <UserCircle className="w-4 h-4 shrink-0" />
                        <span>Your Profile</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          openAuthModal();
                        }}
                        className="w-full text-left flex items-center justify-between px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <span className="flex items-center gap-3">
                          <ArrowLeftRight className="w-4 h-4 shrink-0" />
                          <span>Switch account</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#888]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          logout();
                          showToast('Signed out');
                        }}
                        className="w-full text-left flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <LogOut className="w-4 h-4 shrink-0" />
                        <span>Sign out</span>
                      </button>
                    </div>

                    <div className="py-1 border-b border-black/10 dark:border-white/10">
                      <Link
                        to="/your-videos"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <PlaySquare className="w-4 h-4 shrink-0" />
                        <span>Creator Studio</span>
                      </Link>
                      <Link
                        to="/library"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <ListVideo className="w-4 h-4 shrink-0" />
                        <span>Library & Playlists</span>
                      </Link>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          toggleTheme();
                        }}
                        className="w-full text-left flex items-center justify-between px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <span className="flex items-center gap-3">
                          {theme === 'dark' ? <Moon className="w-4 h-4 shrink-0" /> : <Sun className="w-4 h-4 shrink-0" />}
                          <span>Appearance: {theme === 'dark' ? 'Dark' : 'Light'}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#888]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          onOpenAI();
                        }}
                        className="w-full text-left flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <Sparkles className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />
                        <span>AI Discovery</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          onOpenWatchTogether();
                        }}
                        className="w-full text-left flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <Users className="w-4 h-4 shrink-0" />
                        <span>Watch Together</span>
                      </button>
                      <Link
                        to="/settings"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                      >
                        <Settings className="w-4 h-4 shrink-0" />
                        <span>Settings</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 order-2 md:order-3" ref={toolsRef}>
                <div className="relative hidden sm:block">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={toolsMenuOpen}
                    onClick={() => setToolsMenuOpen((p) => !p)}
                    className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors"
                    aria-label="TubePlus tools and appearance"
                    title="More tools & appearance"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>
                  {toolsMenuOpen && (
                    <div className="absolute right-0 mt-2 w-60 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-[0_4px_32px_rgba(0,0,0,0.28)] py-2 z-50 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          toggleTheme();
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-3"
                      >
                        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                        <span>Appearance: {theme === 'dark' ? 'Dark' : 'Light'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          onOpenAI();
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-3"
                      >
                        <Sparkles className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff]" />
                        <span>AI Discovery</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          onOpenWatchTogether();
                        }}
                        className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-3"
                      >
                        <Users className="w-4 h-4" />
                        <span>Watch Together</span>
                      </button>
                      <Link
                        to="/settings"
                        onClick={() => setToolsMenuOpen(false)}
                        className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] flex items-center gap-3"
                      >
                        <Settings className="w-4 h-4" />
                        <span>Settings</span>
                      </Link>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="ml-0.5 flex items-center gap-1.5 px-3.5 h-9 rounded-full border border-black/15 dark:border-white/20 text-[14px] font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:bg-[#def1ff] dark:hover:bg-[#263850] transition-colors whitespace-nowrap"
                  aria-label="Sign in"
                >
                  <User className="w-4 h-4 shrink-0" />
                  <span className="hidden min-[360px]:inline">Sign in</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </header>
  );
}
