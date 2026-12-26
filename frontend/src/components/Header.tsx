import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  FileText,
  LogOut,
  Moon,
  MoreVertical,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  Tv,
  UserCircle,
  Video,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { formatRelativeTime, resolveMediaUrl } from '../utils/format';
import { SearchBar } from './SearchBar';
import { YouTubeCastIcon, YouTubeMenuIcon } from './YouTubeIcons';
import { TubePlusWordmark } from './TubePlusBrand';
import { CastSheet } from './CastSheet';

interface HeaderProps {
  onToggleSidebar: () => void;
  onOpenUpload: () => void;
  hideOnMobile?: boolean;
}

export function Header({
  onToggleSidebar,
  onOpenUpload,
  hideOnMobile = false,
}: HeaderProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [debouncedQ, setDebouncedQ] = useState(searchParams.get('q') || '');
  const [searchFocused, setSearchFocused] = useState(false);
  const [listening, setListening] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const { user, openAuthModal, signInWithGoogle, signingInWithGoogle, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  const searchWrapperRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(searchParams.get('q') || '');
    setDebouncedQ(searchParams.get('q') || '');
  }, [searchParams]);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(query.trim()), 200);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(target)) {
        setSearchFocused(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const suggestionsQ = useQuery({
    queryKey: ['search-suggestions', debouncedQ, user?.id],
    queryFn: () => api.getSearchSuggestions(debouncedQ),
    enabled: (searchFocused || mobileSearchOpen) && (debouncedQ.length > 0 || Boolean(user)),
  });

  const searchHistoryQ = useQuery({
    queryKey: ['search-history', user?.id],
    queryFn: api.getSearchHistory,
    enabled: Boolean(user) && (searchFocused || mobileSearchOpen) && debouncedQ.length === 0,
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
      ]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
      showToast('Switched channel');
      setUserMenuOpen(false);
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to switch channel'),
  });

  const clearSearchHistoryMutation = useMutation({
    mutationFn: api.clearSearchHistory,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['search-history'] });
      void qc.invalidateQueries({ queryKey: ['search-suggestions'] });
      showToast('Search history cleared');
    },
  });

  const deleteSearchHistoryItemMutation = useMutation({
    mutationFn: (idOrQuery: string) => api.deleteSearchHistoryItem(idOrQuery),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['search-history'] });
      void qc.invalidateQueries({ queryKey: ['search-suggestions'] });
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
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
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
      showToast('Voice search is not supported in this browser.');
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
        setSearchFocused(false);
        setMobileSearchOpen(false);
        navigate(`/search?q=${encodeURIComponent(spoken)}`);
      }
    };
    rec.onerror = () => setListening(false);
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
      className={`sticky top-0 z-40 pt-safe min-h-[48px] md:min-h-[56px] px-2 sm:px-4 items-center justify-between gap-2 ${
        mobileSearchOpen ? 'bg-white dark:bg-[#0f0f0f] border-b border-black/[0.06] dark:border-white/[0.08]' : 'yt-frosted-header'
      } ${hideOnMobile ? 'hidden md:flex' : 'flex'}`}
    >
      {mobileSearchOpen ? (
        <div ref={searchWrapperRef} className="w-full h-12 flex items-center">
          <SearchBar
            mobile
            query={query}
            debouncedQ={debouncedQ}
            listening={listening}
            showDropdown={showDropdown}
            recentItems={recentItems}
            suggestionItems={suggestionItems}
            onQueryChange={setQuery}
            onFocus={() => setSearchFocused(true)}
            onSubmit={handleSubmit}
            onRunSearch={runSearch}
            onClearHistory={() => clearSearchHistoryMutation.mutate()}
            onDeleteHistoryItem={(idOrQ) => deleteSearchHistoryItemMutation.mutate(idOrQ)}
            onVoiceSearch={handleVoiceSearch}
            onCloseMobile={() => {
              setMobileSearchOpen(false);
              setSearchFocused(false);
            }}
          />
        </div>
      ) : (
        <>
          {/* Left: Desktop Guide menu + Original TubePlus Brand Wordmark */}
          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 h-12 md:h-14">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="hidden md:flex w-10 h-10 items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Guide menu"
            >
              <YouTubeMenuIcon className="w-6 h-6" />
            </button>

            <Link
              to="/"
              onClick={(e) => {
                if (location.pathname === '/') {
                  e.preventDefault();
                  window.dispatchEvent(new CustomEvent('tubeplus-home-refresh'));
                }
              }}
              className="flex items-center min-h-[40px] px-1 sm:px-1.5 py-1 rounded-lg"
              aria-label="TubePlus Home"
            >
              <TubePlusWordmark />
            </Link>
          </div>

          {/* Center: Desktop Pill Search Bar */}
          <div ref={searchWrapperRef} className="hidden md:flex flex-1 justify-center max-w-2xl">
            <SearchBar
              query={query}
              debouncedQ={debouncedQ}
              listening={listening}
              showDropdown={showDropdown}
              recentItems={recentItems}
              suggestionItems={suggestionItems}
              onQueryChange={setQuery}
              onFocus={() => setSearchFocused(true)}
              onSubmit={handleSubmit}
              onRunSearch={runSearch}
              onClearHistory={() => clearSearchHistoryMutation.mutate()}
              onDeleteHistoryItem={(idOrQ) => deleteSearchHistoryItemMutation.mutate(idOrQ)}
              onVoiceSearch={handleVoiceSearch}
            />
          </div>

          {/* Right: Create, Notifications, Search, and Profile Avatar (consistent YouTube mobile & desktop layout) */}
          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 h-12 md:h-14">
            <button
              type="button"
              onClick={() => setCastOpen(true)}
              className="hidden md:flex w-10 h-10 items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Cast"
              title="Cast"
            >
              <YouTubeCastIcon className="w-[22px] h-[22px]" />
            </button>

            {user ? (
              <>
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="inline-flex items-center justify-center gap-1.5 w-9 h-9 md:w-auto md:h-9 md:px-3.5 rounded-full md:bg-black/5 md:dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 text-[14px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] transition-colors shrink-0"
                  aria-label="Create or upload video"
                  title="Create"
                >
                  <Plus className="w-[22px] h-[22px] md:w-5 md:h-5" />
                  <span className="hidden md:inline">Create</span>
                </button>

                <div ref={notifRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setNotifOpen((p) => !p)}
                    className="relative w-9 h-9 md:w-10 md:h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                    aria-label="Notifications"
                    title="Notifications"
                  >
                    <Bell className="w-[20px] h-[20px] md:w-[22px] md:h-[22px]" />
                    {unreadCount > 0 && (
                      <span className="absolute top-0.5 right-0 min-w-[16px] h-[16px] px-1 rounded-full bg-[#cc0000] text-white text-[9.5px] font-bold flex items-center justify-center ring-[1.5px] ring-white dark:ring-[#0f0f0f] leading-none">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="fixed sm:absolute left-2 right-2 sm:left-auto sm:right-0 top-14 sm:top-12 sm:w-96 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden z-50">
                      <div className="flex items-center justify-between px-4 py-3 border-b border-black/10 dark:border-white/10">
                        <span className="font-medium text-[15px]">Notifications</span>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={() => markAllReadMutation.mutate()}
                            className="inline-flex items-center gap-1 text-[12px] text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Mark all read
                          </button>
                        )}
                      </div>
                      <div className="max-h-96 overflow-y-auto divide-y divide-black/5 dark:divide-white/5">
                        {notifications.length === 0 ? (
                          <div className="py-10 text-center text-[14px] text-[#606060] dark:text-[#aaaaaa]">
                            Your notifications live here
                          </div>
                        ) : (
                          notifications.map((n) => (
                            <div
                              key={n.id}
                              className={`flex items-start gap-3 px-4 py-3 hover:bg-black/5 dark:hover:bg-white/5 ${
                                !n.isRead ? 'bg-blue-500/5' : ''
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!n.isRead) markReadMutation.mutate(n.id);
                                  if (n.link) navigate(n.link);
                                  setNotifOpen(false);
                                }}
                                className="flex-1 text-left"
                              >
                                <div className="text-[13px] font-medium flex items-center gap-1.5">
                                  {!n.isRead && <span className="w-1.5 h-1.5 rounded-full bg-[#3ea6ff] shrink-0" />}
                                  <span>{n.title}</span>
                                </div>
                                <p className="text-[12px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 line-clamp-2">
                                  {n.message}
                                </p>
                                <span className="text-[11px] text-[#888888] mt-1 block">
                                  {formatRelativeTime(n.createdAt)}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteNotifMutation.mutate(n.id)}
                                className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[#888888]"
                                aria-label="Delete notification"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setMobileSearchOpen(true);
                    setSearchFocused(true);
                  }}
                  className="md:hidden w-9 h-9 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Search"
                >
                  <Search className="w-[21px] h-[21px]" />
                </button>

                {/* Signed-in Profile Avatar Menu (visible on both mobile & desktop) */}
                <div ref={userMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen((p) => !p)}
                    className="w-9 h-9 md:w-10 md:h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                    aria-label="Account menu"
                  >
                    {user.avatarUrl && !avatarError ? (
                      <img
                        src={resolveMediaUrl(user.avatarUrl)}
                        alt={user.displayName || user.username}
                        className="w-7 h-7 md:w-8 md:h-8 rounded-full object-cover"
                        onError={() => setAvatarError(true)}
                      />
                    ) : (
                      <span className="w-7 h-7 md:w-8 md:h-8 rounded-full bg-[#065fd4] text-white font-semibold text-xs flex items-center justify-center">
                        {(user.displayName || user.username || 'U').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </button>

                  {userMenuOpen && (
                    <div className="absolute right-0 top-12 w-72 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-2xl py-2 z-50 text-[14px]">
                      <div className="px-4 py-3 border-b border-black/10 dark:border-white/10 flex items-center gap-3">
                        {user.avatarUrl && !avatarError ? (
                          <img
                            src={resolveMediaUrl(user.avatarUrl)}
                            alt={user.displayName || user.username}
                            className="w-10 h-10 rounded-full object-cover shrink-0"
                            onError={() => setAvatarError(true)}
                          />
                        ) : (
                          <span className="w-10 h-10 rounded-full bg-[#065fd4] text-white font-semibold flex items-center justify-center shrink-0">
                            {(user.displayName || user.username || 'U').charAt(0).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{user.displayName || user.username}</div>
                          <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] truncate">
                            {ytAccountQ.data?.channel?.channelHandle || `@${user.username}`}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setUserMenuOpen(false);
                              navigate('/channel/me');
                            }}
                            className="text-[12px] text-[#065fd4] dark:text-[#3ea6ff] hover:underline mt-1"
                          >
                            View your channel
                          </button>
                        </div>
                      </div>

                      {ytConnected && (
                        <div className="px-4 py-2 border-b border-black/10 dark:border-white/10 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[12px]">
                            <span className="flex items-center gap-1.5 min-w-0 text-[#0f0f0f] dark:text-[#f1f1f1]">
                              <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                              <span className="truncate">Channel: {ytAccountQ.data?.channel?.channelTitle}</span>
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Synced
                            </span>
                          </div>
                          {ytAccountQ.data?.channel?.availableChannels && ytAccountQ.data.channel.availableChannels.length > 1 && (
                            <div className="space-y-0.5 pt-1">
                              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Switch channel:</div>
                              {ytAccountQ.data.channel.availableChannels.map((ch) => {
                                const isCur = ch.sourceId === ytAccountQ.data?.channel?.channelId;
                                return (
                                  <button
                                    key={ch.id}
                                    type="button"
                                    onClick={() => selectChannelMutation.mutate(ch.sourceId || ch.id)}
                                    className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[12px] text-left"
                                  >
                                    <span className="truncate">{ch.name}</span>
                                    {isCur && <Check className="w-3.5 h-3.5 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="py-1 border-b border-black/10 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false);
                            onOpenUpload();
                          }}
                          className="w-full text-left flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <Video className="w-4 h-4 shrink-0" />
                          <span>Upload video</span>
                        </button>
                        <Link
                          to="/profile?tab=creator"
                          onClick={() => setUserMenuOpen(false)}
                          className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <Tv className="w-4 h-4 shrink-0" />
                          <span>Your videos</span>
                        </Link>
                        <button
                          type="button"
                          disabled={signingInWithGoogle}
                          onClick={() => {
                            setUserMenuOpen(false);
                            void signInWithGoogle();
                          }}
                          className="w-full text-left flex items-center justify-between gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                        >
                          <span className="flex items-center gap-3">
                            <ArrowLeftRight className="w-4 h-4 shrink-0" />
                            <span>Switch account</span>
                          </span>
                          <ChevronRight className="w-4 h-4 text-[#888888]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false);
                            logout();
                            showToast('Signed out');
                          }}
                          className="w-full text-left flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <LogOut className="w-4 h-4 shrink-0" />
                          <span>Sign out</span>
                        </button>
                      </div>

                      <div className="py-1">
                        <button
                          type="button"
                          onClick={() => {
                            toggleTheme();
                            showToast(theme === 'dark' ? 'Light theme enabled' : 'Dark theme enabled');
                          }}
                          className="w-full text-left flex items-center justify-between gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <span className="flex items-center gap-3">
                            {theme === 'dark' ? <Moon className="w-4 h-4 shrink-0" /> : <Sun className="w-4 h-4 shrink-0" />}
                            <span>Appearance: {theme === 'dark' ? 'Dark' : 'Light'}</span>
                          </span>
                          <ChevronRight className="w-4 h-4 text-[#888888]" />
                        </button>
                        <Link
                          to="/settings"
                          onClick={() => setUserMenuOpen(false)}
                          className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          <Settings className="w-4 h-4 shrink-0" />
                          <span>Settings</span>
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              /* Signed-out: Create, Search, 3-dot theme/settings menu, and Sign-In */
              <div className="flex items-center gap-0.5 sm:gap-2">
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                  aria-label="Create or upload video"
                  title="Create"
                >
                  <Plus className="w-[21px] h-[21px]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileSearchOpen(true);
                    setSearchFocused(true);
                  }}
                  className="md:hidden w-9 h-9 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                  aria-label="Search"
                >
                  <Search className="w-[20px] h-[20px]" />
                </button>
                <div ref={userMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen((p) => !p)}
                    className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                    aria-label="More options"
                    title="Settings"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>
                  {userMenuOpen && (
                    <div className="absolute right-0 top-11 w-60 rounded-xl bg-white dark:bg-[#282828] border border-black/10 dark:border-white/10 shadow-2xl py-2 z-50 text-[14px]">
                      <button
                        type="button"
                        onClick={() => {
                          toggleTheme();
                          showToast(theme === 'dark' ? 'Light theme enabled' : 'Dark theme enabled');
                        }}
                        className="w-full text-left flex items-center justify-between gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <span className="flex items-center gap-3">
                          {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                          <span>Appearance: {theme === 'dark' ? 'Dark' : 'Light'}</span>
                        </span>
                      </button>
                      <Link
                        to="/settings"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <Settings className="w-4 h-4" />
                        <span>Settings</span>
                      </Link>
                      <Link
                        to="/privacy"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <Shield className="w-4 h-4" />
                        <span>Privacy</span>
                      </Link>
                      <Link
                        to="/terms"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <FileText className="w-4 h-4" />
                        <span>Terms</span>
                      </Link>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={signingInWithGoogle}
                  onClick={openAuthModal}
                  className="inline-flex items-center gap-1.5 h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-full border border-black/15 dark:border-white/20 text-[#065fd4] dark:text-[#3ea6ff] hover:bg-[#def1ff] dark:hover:bg-[#263850] text-[12px] sm:text-[14px] font-medium transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <UserCircle className="w-4 h-4 sm:w-5 sm:h-5" />
                  <span>Sign in</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
      <CastSheet open={castOpen} onClose={() => setCastOpen(false)} />
    </header>
  );
}
