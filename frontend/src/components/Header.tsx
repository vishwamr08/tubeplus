import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCheck,
  Clock,
  Menu,
  Mic,
  Moon,
  PlusSquare,
  Search,
  Sparkles,
  Sun,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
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
}

export function Header({
  onToggleSidebar,
  onOpenUpload,
  onOpenAI,
  onOpenWatchTogether,
}: HeaderProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');
  const [debouncedQ, setDebouncedQ] = useState(searchParams.get('q') || '');
  const [searchFocused, setSearchFocused] = useState(false);
  const [aiSearch, setAiSearch] = useState(searchParams.get('ai') === 'true');
  const [listening, setListening] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const { user, openAuthModal, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);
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
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSearchFocused(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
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
    searchFocused &&
    ((debouncedQ.length === 0 && recentItems.length > 0) || (debouncedQ.length > 0 && suggestionItems.length > 0));

  const unreadCount = notifQ.data?.unreadCount || 0;
  const notifications = notifQ.data?.items || [];

  return (
    <header className="sticky top-0 z-40 pt-safe min-h-[56px] px-2 sm:px-4 bg-white dark:bg-[#0f0f0f] flex items-center justify-between gap-1.5 sm:gap-2 border-b border-[#e5e5e5]/60 dark:border-[#272727]/60">
      {mobileSearchOpen ? (
        <form onSubmit={handleSubmit} className="flex items-center w-full gap-1.5 py-1.5 relative">
          <button
            type="button"
            onClick={() => setMobileSearchOpen(false)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
            aria-label="Close search"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex flex-1 min-w-0 items-center h-11 border border-[#ccc] dark:border-[#303030] rounded-full overflow-hidden bg-white dark:bg-[#121212]">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={aiSearch ? 'Ask AI to find YouTube videos...' : 'Search YouTube videos'}
              className="w-full min-w-0 px-3.5 py-2 text-sm bg-transparent outline-none"
              autoFocus
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
                aria-label="Clear search"
              >
                <X className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setAiSearch((prev) => !prev)}
              className={`px-2.5 h-full flex items-center gap-1 text-xs font-medium border-l border-[#e5e5e5] dark:border-[#303030] shrink-0 ${
                aiSearch
                  ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                  : 'text-[#606060] dark:text-[#aaaaaa]'
              }`}
              aria-label="Toggle AI Search"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
            <button
              type="submit"
              className="px-3.5 h-full flex items-center justify-center bg-[#f8f8f8] dark:bg-[#222222] border-l border-[#ccc] dark:border-[#303030] shrink-0"
              aria-label="Search"
            >
              <Search className="w-5 h-5" />
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="min-w-[40px] min-h-[40px] sm:min-w-[44px] sm:min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
              aria-label="Toggle navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <Link to="/" className="flex items-center gap-1.5 select-none min-h-[40px]" aria-label="TubePlus Home">
              <div className="w-7 h-[20px] sm:w-8 sm:h-[22px] rounded-[6px] bg-[#ff0000] flex items-center justify-center shrink-0">
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-white ml-0.5" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </div>
              <span className="text-[17px] sm:text-[19px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                TubePlus
              </span>
              <span className="hidden sm:inline-block text-[10px] font-medium text-[#606060] dark:text-[#aaaaaa] self-start mt-0.5">
                AI
              </span>
            </Link>
          </div>

          <div ref={searchBoxRef} className="hidden md:flex items-center flex-1 max-w-[640px] mx-4 gap-2 relative">
            <form
              onSubmit={handleSubmit}
              className="flex flex-1 items-center h-10 rounded-full border border-[#ccc] dark:border-[#303030] bg-white dark:bg-[#121212] focus-within:border-[#1c62b9] overflow-hidden"
            >
              <input
                type="text"
                value={query}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={aiSearch ? 'Natural language AI search (e.g. "beginner C tutorials")' : 'Search'}
                className="w-full px-4 text-[15px] bg-transparent outline-none text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#888]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="p-1.5 mr-1 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setAiSearch((prev) => !prev)}
                title={aiSearch ? 'AI Query Enhancement enabled' : 'Enable AI Natural-Language Search'}
                className={`px-2.5 h-full flex items-center gap-1 text-xs font-medium transition-colors border-l border-[#e5e5e5] dark:border-[#303030] ${
                  aiSearch
                    ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                    : 'text-[#606060] dark:text-[#aaaaaa] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI</span>
              </button>
              <button
                type="submit"
                className="h-full px-5 bg-[#f8f8f8] dark:bg-[#222222] hover:bg-[#f0f0f0] dark:hover:bg-[#303030] border-l border-[#ccc] dark:border-[#303030] flex items-center justify-center"
                aria-label="Search"
              >
                <Search className="w-5 h-5" />
              </button>
            </form>

            {showDropdown && (
              <div className="absolute left-0 right-12 top-11 rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl py-2 z-50">
                {debouncedQ.length === 0 ? (
                  <>
                    <div className="px-4 py-1 flex items-center justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
                      <span>Recent searches</span>
                      <button
                        type="button"
                        onClick={() => clearSearchHistoryMutation.mutate()}
                        className="text-blue-500 hover:underline"
                      >
                        Clear history
                      </button>
                    </div>
                    {recentItems.slice(0, 8).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => runSearch(item.query)}
                        className="w-full px-4 py-2 flex items-center gap-3 text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#303030]"
                      >
                        <Clock className="w-4 h-4 text-[#888] shrink-0" />
                        <span className="truncate">{item.query}</span>
                      </button>
                    ))}
                  </>
                ) : (
                  suggestionItems.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => runSearch(s)}
                      className="w-full px-4 py-2 flex items-center gap-3 text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#303030]"
                    >
                      <Search className="w-4 h-4 text-[#888] shrink-0" />
                      <span className="truncate">{s}</span>
                    </button>
                  ))
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleVoiceSearch}
              className={`p-2.5 rounded-full transition-colors ${
                listening
                  ? 'bg-[#ff0000] text-white animate-pulse'
                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
              }`}
              title="Search with your voice"
              aria-label="Voice search"
            >
              <Mic className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              className="md:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
              aria-label="Open search"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onOpenAI}
              className="hidden sm:flex items-center gap-1.5 px-3 min-h-[40px] rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
              title="Open AI Discovery Assistant"
            >
              <Sparkles className="w-4 h-4 text-blue-500" />
              <span className="hidden lg:inline">Discover AI</span>
            </button>

            <button
              type="button"
              onClick={onOpenWatchTogether}
              className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
              title="Watch Together Room"
              aria-label="Watch Together"
            >
              <Users className="w-5 h-5" />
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
              className="flex items-center gap-1.5 px-2 sm:px-3 min-h-[40px] rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors text-sm font-medium"
              title="Create / Upload video"
              aria-label="Create or upload video"
            >
              <PlusSquare className="w-5 h-5" />
              <span className="hidden lg:inline">Create</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((p) => !p)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors relative"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#ff0000] text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="fixed inset-x-3 top-14 sm:inset-x-auto sm:top-auto sm:absolute sm:right-0 sm:mt-2 sm:w-96 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl p-3 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-[#e5e5e5] dark:border-[#3f3f3f]">
                    <span className="font-medium text-sm">TubePlus Notifications</span>
                    {user && unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => markAllReadMutation.mutate()}
                        className="inline-flex items-center gap-1 text-xs text-blue-500 hover:underline"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Mark all read</span>
                      </button>
                    )}
                  </div>
                  {!user ? (
                    <div className="py-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
                      Sign in to receive TubePlus subscription, comment, and upload updates.
                    </div>
                  ) : notifications.length === 0 ? (
                    <div className="py-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
                      No notifications yet. Activity from your TubePlus channels appears here.
                    </div>
                  ) : (
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#e5e5e5] dark:divide-[#3a3a3a]">
                      {notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`py-2.5 px-1.5 flex items-start gap-2 ${
                            !n.isRead ? 'bg-blue-500/5' : ''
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
                              <div className="text-xs font-semibold flex items-center gap-1.5">
                                {!n.isRead && <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />}
                                <span className="truncate">{n.title}</span>
                              </div>
                              {n.message && (
                                <p className="text-xs text-[#606060] dark:text-[#aaaaaa] line-clamp-2 mt-0.5">
                                  {n.message}
                                </p>
                              )}
                              <div className="text-[10px] text-[#888] mt-1">{formatRelativeTime(n.createdAt)}</div>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteNotifMutation.mutate(n.id)}
                            className="p-1 rounded hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f] text-[#888]"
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
              <div className="relative" ref={userRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((p) => !p)}
                  className="ml-1 w-8 h-8 rounded-full overflow-hidden bg-[#ff0000] text-white font-medium text-sm flex items-center justify-center focus:outline-none ring-1 ring-black/10 dark:ring-white/10"
                  aria-label="Account menu"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.displayName} className="w-full h-full object-cover" />
                  ) : (
                    (user.displayName || user.username || 'U').charAt(0).toUpperCase()
                  )}
                </button>
                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-60 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl py-2 z-50 text-sm">
                    <div className="px-4 py-2.5 border-b border-[#e5e5e5] dark:border-[#3f3f3f]">
                      <div className="font-medium truncate">{user.displayName || user.username}</div>
                      <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">{user.email}</div>
                    </div>
                    <Link
                      to="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Profile & YouTube Account
                    </Link>
                    <Link
                      to="/your-videos"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Creator Studio (Your videos)
                    </Link>
                    <Link
                      to="/library"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Library & Playlists
                    </Link>
                    <Link
                      to="/settings"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Settings & Privacy
                    </Link>
                    <Link
                      to="/diagnostics"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Media Diagnostics
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        toggleTheme();
                      }}
                      className="w-full text-left px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Appearance: {theme === 'dark' ? 'Dark' : 'Light'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        logout();
                        showToast('Signed out');
                      }}
                      className="w-full text-left px-4 py-2 text-red-500 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                className="ml-0.5 sm:ml-1 flex items-center gap-1.5 px-2.5 sm:px-3 min-h-[38px] rounded-full border border-[#ccc] dark:border-[#3f3f3f] text-xs sm:text-sm font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:bg-[#def1ff] dark:hover:bg-[#263850] transition-colors whitespace-nowrap"
                aria-label="Sign in"
              >
                <User className="w-4 h-4 shrink-0" />
                <span className="hidden min-[360px]:inline">Sign in</span>
              </button>
            )}
          </div>
        </>
      )}
    </header>
  );
}
