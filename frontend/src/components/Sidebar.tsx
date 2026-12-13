import { useMemo, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Cpu,
  Download,
  Gamepad2,
  GraduationCap,
  History,
  ListVideo,
  Music,
  PlaySquare,
  Settings,
  Sparkles,
  ThumbsUp,
  TrendingUp,
  UserCircle,
  Users,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { ChannelDetail } from '../types';
import { ChannelAvatar } from './ChannelAvatar';
import {
  YouTubeHomeIcon,
  YouTubeLibraryIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

interface SidebarProps {
  collapsed: boolean;
  hidePermanent?: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenAI: () => void;
  onOpenWatchTogether: () => void;
}

const primaryItems = [
  { to: '/', label: 'Home', icon: YouTubeHomeIcon, end: true },
  { to: '/shorts', label: 'Shorts', icon: YouTubeShortsIcon },
  { to: '/subscriptions', label: 'Subscriptions', icon: YouTubeSubscriptionsIcon },
];

const libraryItems = [
  { to: '/history', label: 'History', icon: History },
  { to: '/playlists', label: 'Playlists', icon: ListVideo },
  { to: '/your-videos', label: 'Your videos', icon: PlaySquare },
  { to: '/watch-later', label: 'Watch later', icon: Clock },
  { to: '/liked', label: 'Liked videos', icon: ThumbsUp },
  { to: '/downloads', label: 'Downloads', icon: Download },
];

const exploreCategories = [
  { category: 'Trending', label: 'Trending', icon: TrendingUp },
  { category: 'Music', label: 'Music', icon: Music },
  { category: 'Gaming', label: 'Gaming', icon: Gamepad2 },
  { category: 'Technology', label: 'Technology', icon: Cpu },
  { category: 'Education', label: 'Education', icon: GraduationCap },
];

export function Sidebar({
  collapsed,
  hidePermanent = false,
  mobileOpen,
  onCloseMobile,
  onOpenAI,
  onOpenWatchTogether,
}: SidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, openAuthModal } = useAuth();
  const [subsExpanded, setSubsExpanded] = useState(false);
  const activeCategory = new URLSearchParams(location.search).get('category') || '';

  const ytSubsQ = useQuery({
    queryKey: ['sidebar-yt-subs', user?.id],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: 1 }),
    enabled: Boolean(user) && (!collapsed || mobileOpen),
    staleTime: 5 * 60_000,
  });

  const localSubsQ = useQuery({
    queryKey: ['subscriptions', user?.id],
    queryFn: api.getSubscriptions,
    enabled: Boolean(user) && (!collapsed || mobileOpen),
    staleTime: 5 * 60_000,
  });

  const subscribedChannels = useMemo(() => {
    const seen = new Set<string>();
    const out: ChannelDetail[] = [];
    for (const ch of [...(ytSubsQ.data?.channels || []), ...(localSubsQ.data?.channels || [])]) {
      if (!ch.id || seen.has(ch.id)) continue;
      seen.add(ch.id);
      out.push(ch);
    }
    return out;
  }, [ytSubsQ.data?.channels, localSubsQ.data?.channels]);

  const visibleSubs = subsExpanded ? subscribedChannels : subscribedChannels.slice(0, 7);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] transition-colors ${
      isActive
        ? 'bg-[#f2f2f2] dark:bg-[#272727] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]'
        : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
    }`;

  const miniLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-1.5 py-4 px-0.5 rounded-[10px] text-[10px] leading-[14px] tracking-[-0.02em] text-center transition-colors ${
      isActive
        ? 'font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
        : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
    }`;

  const fullNav = (
    <nav className="flex flex-col p-3 select-none" aria-label="Sidebar navigation">
      {/* Primary */}
      <div className="flex flex-col gap-0.5">
        {primaryItems.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={linkClass} onClick={onCloseMobile}>
            {({ isActive }) => (
              <>
                <item.icon filled={isActive} className="w-6 h-6 shrink-0" />
                <span className="truncate flex-1">{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>

      <hr className="my-3 border-black/10 dark:border-white/10" />

      {/* You section */}
      <Link
        to="/library"
        onClick={onCloseMobile}
        className="flex items-center gap-1.5 px-3 h-10 rounded-[10px] text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
      >
        <span>You</span>
        <ChevronRight className="w-4 h-4" />
      </Link>
      <div className="flex flex-col gap-0.5 mt-0.5">
        {libraryItems.map((item) => (
          <NavLink key={item.to} to={item.to} className={linkClass} onClick={onCloseMobile}>
            <item.icon className="w-5 h-5 shrink-0 stroke-[1.75]" />
            <span className="truncate">{item.label}</span>
          </NavLink>
        ))}
      </div>

      <hr className="my-3 border-black/10 dark:border-white/10" />

      {/* Subscriptions section */}
      <div className="px-3 py-1.5 text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
        Subscriptions
      </div>
      {!user ? (
        <div className="px-3 py-2 text-xs text-[#606060] dark:text-[#aaaaaa] space-y-2">
          <p>Sign in to see channels you subscribe to.</p>
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              openAuthModal();
            }}
            className="px-3 py-1.5 rounded-full border border-black/15 dark:border-white/20 text-[#065fd4] dark:text-[#3ea6ff] font-medium hover:bg-[#def1ff] dark:hover:bg-[#263850]"
          >
            Sign in
          </button>
        </div>
      ) : subscribedChannels.length === 0 ? (
        <Link
          to="/subscriptions"
          onClick={onCloseMobile}
          className="flex items-center gap-4 px-3 h-10 rounded-[10px] text-xs text-[#606060] dark:text-[#aaaaaa] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
        >
          <YouTubeSubscriptionsIcon className="w-5 h-5 shrink-0" />
          <span className="truncate">Browse subscriptions</span>
        </Link>
      ) : (
        <div className="flex flex-col gap-0.5">
          {visibleSubs.map((ch) => (
            <NavLink
              key={ch.id}
              to={`/channel/${encodeURIComponent(ch.id)}`}
              onClick={onCloseMobile}
              className={linkClass}
            >
              <ChannelAvatar src={ch.avatarUrl} name={ch.name} size="xs" />
              <span className="truncate flex-1">{ch.name}</span>
            </NavLink>
          ))}
          {subscribedChannels.length > 7 && (
            <button
              type="button"
              onClick={() => setSubsExpanded((p) => !p)}
              className="flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
            >
              {subsExpanded ? <ChevronUp className="w-5 h-5 shrink-0" /> : <ChevronDown className="w-5 h-5 shrink-0" />}
              <span>{subsExpanded ? 'Show fewer' : `Show ${subscribedChannels.length - 7} more`}</span>
            </button>
          )}
        </div>
      )}

      <hr className="my-3 border-black/10 dark:border-white/10" />

      {/* Explore */}
      <div className="px-3 py-1.5 text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
        Explore
      </div>
      <div className="flex flex-col gap-0.5">
        {exploreCategories.map((item) => {
          const isCatActive = location.pathname === '/' && activeCategory === item.category;
          return (
            <button
              key={item.category}
              type="button"
              onClick={() => {
                onCloseMobile();
                navigate(`/?category=${encodeURIComponent(item.category)}`);
              }}
              className={`flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] text-left transition-colors ${
                isCatActive
                  ? 'bg-[#f2f2f2] dark:bg-[#272727] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]'
                  : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
              }`}
            >
              <item.icon className="w-5 h-5 shrink-0 stroke-[1.75]" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      <hr className="my-3 border-black/10 dark:border-white/10" />

      {/* More from TubePlus */}
      <div className="px-3 py-1.5 text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
        More from TubePlus
      </div>
      <div className="flex flex-col gap-0.5">
        <NavLink to="/library" className={linkClass} onClick={onCloseMobile}>
          <YouTubeLibraryIcon className="w-5 h-5 shrink-0" />
          <span className="truncate">Library</span>
        </NavLink>
        <NavLink to="/profile" className={linkClass} onClick={onCloseMobile}>
          <UserCircle className="w-5 h-5 shrink-0 stroke-[1.75]" />
          <span className="truncate">Profile</span>
        </NavLink>
        <NavLink to="/settings" className={linkClass} onClick={onCloseMobile}>
          <Settings className="w-5 h-5 shrink-0 stroke-[1.75]" />
          <span className="truncate">Settings</span>
        </NavLink>
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onOpenWatchTogether();
          }}
          className="flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] text-left hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
        >
          <Users className="w-5 h-5 shrink-0 stroke-[1.75]" />
          <span className="truncate">Watch Together</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onOpenAI();
          }}
          className="flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] text-left hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
        >
          <Sparkles className="w-5 h-5 shrink-0 text-[#065fd4] dark:text-[#3ea6ff]" />
          <span className="truncate">AI Discovery</span>
        </button>
      </div>

      <div className="mt-4 pt-3 px-3 border-t border-black/10 dark:border-white/10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
        <Link to="/privacy" onClick={onCloseMobile} className="hover:underline">
          Privacy
        </Link>
        <Link to="/terms" onClick={onCloseMobile} className="hover:underline">
          Terms
        </Link>
      </div>
    </nav>
  );

  return (
    <>
      {!hidePermanent && (
        <aside
          className={`hidden md:block shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto bg-white dark:bg-[#0f0f0f] ${
            collapsed ? 'w-[72px]' : 'w-[240px]'
          }`}
        >
          {collapsed ? (
            <nav className="flex flex-col gap-0.5 px-0.5 pt-1 select-none" aria-label="Mini sidebar navigation">
              {primaryItems.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={miniLinkClass}>
                  {({ isActive }) => (
                    <>
                      <item.icon filled={isActive} className="w-6 h-6" />
                      <span className="whitespace-nowrap max-w-full">{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
              <NavLink to="/library" className={miniLinkClass}>
                {({ isActive }) => (
                  <>
                    {user?.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt="You"
                        className={`w-6 h-6 rounded-full object-cover ${isActive ? 'ring-2 ring-current' : ''}`}
                      />
                    ) : (
                      <YouTubeLibraryIcon filled={isActive} className="w-6 h-6" />
                    )}
                    <span>You</span>
                  </>
                )}
              </NavLink>
            </nav>
          ) : (
            fullNav
          )}
        </aside>
      )}

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Navigation drawer">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onCloseMobile} />
          <div className="relative w-[240px] max-w-[85vw] h-full bg-white dark:bg-[#0f0f0f] overflow-y-auto z-10 shadow-2xl pt-safe pb-safe">
            <div className="h-14 px-4 flex items-center gap-4">
              <button
                type="button"
                onClick={onCloseMobile}
                className="w-10 h-10 -ml-2 flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                aria-label="Close navigation menu"
              >
                <span className="text-xl leading-none">×</span>
              </button>
              <Link to="/" onClick={onCloseMobile} className="flex items-center gap-1.5">
                <div className="w-[29px] h-[20px] rounded-[5px] bg-[#ff0000] flex items-center justify-center">
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-white ml-0.5">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
                <span className="font-bold text-[19px] tracking-[-0.04em]">TubePlus</span>
              </Link>
            </div>
            {fullNav}
          </div>
        </div>
      )}
    </>
  );
}
