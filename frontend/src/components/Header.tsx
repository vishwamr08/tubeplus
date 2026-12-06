import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bell,
  Menu,
  Mic,
  Moon,
  PlusSquare,
  Search,
  Sparkles,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';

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
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get('q') || '');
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

  useEffect(() => {
    setQuery(searchParams.get('q') || '');
  }, [searchParams]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    const qs = new URLSearchParams({ q: trimmed });
    if (aiSearch) qs.set('ai', 'true');
    navigate(`/search?${qs.toString()}`);
    setMobileSearchOpen(false);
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

  return (
    <header className="sticky top-0 z-40 h-14 px-3 sm:px-4 bg-white dark:bg-[#0f0f0f] flex items-center justify-between gap-2 border-b border-transparent">
      {mobileSearchOpen ? (
        <form onSubmit={handleSubmit} className="flex items-center w-full gap-2">
          <button
            type="button"
            onClick={() => setMobileSearchOpen(false)}
            className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
            aria-label="Close search"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="flex flex-1 items-center border border-[#ccc] dark:border-[#303030] rounded-full overflow-hidden bg-white dark:bg-[#121212]">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={aiSearch ? 'Ask AI: e.g. beginner C tutorials...' : 'Search'}
              className="w-full px-4 py-1.5 text-sm bg-transparent outline-none"
              autoFocus
            />
            <button
              type="submit"
              className="px-4 py-2 bg-[#f8f8f8] dark:bg-[#222222] border-l border-[#ccc] dark:border-[#303030]"
              aria-label="Search"
            >
              <Search className="w-5 h-5" />
            </button>
          </div>
        </form>
      ) : (
        <>
          {/* Left: Hamburger + TubePlus Logo */}
          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
              aria-label="Toggle navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <Link to="/" className="flex items-center gap-1.5 select-none" aria-label="TubePlus Home">
              <div className="w-8 h-[22px] rounded-[6px] bg-[#ff0000] flex items-center justify-center">
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-white ml-0.5" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </div>
              <span className="text-[19px] font-bold tracking-tight text-[#0f0f0f] dark:text-[#f1f1f1]">
                TubePlus
              </span>
              <span className="hidden sm:inline-block text-[10px] font-medium text-[#606060] dark:text-[#aaaaaa] self-start mt-0.5">
                AI
              </span>
            </Link>
          </div>

          {/* Center: Search bar + AI mode + Voice search */}
          <div className="hidden md:flex items-center flex-1 max-w-[640px] mx-4 gap-2">
            <form
              onSubmit={handleSubmit}
              className="flex flex-1 items-center h-10 rounded-full border border-[#ccc] dark:border-[#303030] bg-white dark:bg-[#121212] focus-within:border-[#1c62b9] overflow-hidden"
            >
              <input
                type="text"
                value={query}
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

          {/* Right: Mobile search, AI Assistant, Watch Together, Upload, Theme, Notifications, Profile */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              className="md:hidden p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
              aria-label="Open search"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onOpenAI}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
              title="Open AI Discovery Assistant"
            >
              <Sparkles className="w-4 h-4 text-blue-500" />
              <span className="hidden lg:inline">Discover AI</span>
            </button>

            <button
              type="button"
              onClick={onOpenWatchTogether}
              className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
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
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors text-sm font-medium"
              title="Create / Upload video"
            >
              <PlusSquare className="w-5 h-5" />
              <span className="hidden lg:inline">Create</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((p) => !p)}
                className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors relative"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl bg-white dark:bg-[#282828] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-xl p-4 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-[#e5e5e5] dark:border-[#3f3f3f]">
                    <span className="font-medium text-sm">Notifications</span>
                  </div>
                  <div className="py-6 text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
                    {user
                      ? 'Subscriptions and upload processing updates appear here.'
                      : 'Sign in to receive updates from channels you follow.'}
                  </div>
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
                      Your videos
                    </Link>
                    <Link
                      to="/library"
                      onClick={() => setUserMenuOpen(false)}
                      className="block px-4 py-2 hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
                    >
                      Library & Playlists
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
                className="ml-1 flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#ccc] dark:border-[#3f3f3f] text-sm font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:bg-[#def1ff] dark:hover:bg-[#263850] transition-colors"
              >
                <User className="w-4 h-4" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </>
      )}
    </header>
  );
}
