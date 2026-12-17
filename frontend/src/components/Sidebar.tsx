import { useEffect, useMemo, useState } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  FileText,
  Gamepad2,
  History,
  ListVideo,
  Music2,
  Newspaper,
  Podcast,
  Radio,
  Settings,
  Shield,
  ThumbsUp,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { ChannelDetail } from '../types';
import { ChannelAvatar } from './ChannelAvatar';
import {
  YouTubeHomeIcon,
  YouTubeLibraryIcon,
  YouTubeLogoMark,
  YouTubeMenuIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

interface SidebarProps {
  collapsed: boolean;
  hidePermanent?: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const primaryItems = [
  { to: '/', label: 'Home', icon: YouTubeHomeIcon, end: true },
  { to: '/shorts', label: 'Shorts', icon: YouTubeShortsIcon },
  { to: '/subscriptions', label: 'Subscriptions', icon: YouTubeSubscriptionsIcon },
];

const exploreCategories = [
  { slug: 'Music', label: 'Music', icon: Music2 },
  { slug: 'Live', label: 'Live', icon: Radio },
  { slug: 'Gaming', label: 'Gaming', icon: Gamepad2 },
  { slug: 'News', label: 'News', icon: Newspaper },
  { slug: 'Sports', label: 'Sports', icon: Trophy },
  { slug: 'Podcasts', label: 'Podcasts', icon: Podcast },
];

export function Sidebar({
  collapsed,
  hidePermanent = false,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [subsExpanded, setSubsExpanded] = useState(false);
  const activeCategory = new URLSearchParams(location.search).get('category') || '';

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const ytSubsQ = useQuery({
    queryKey: ['sidebar-yt-subs', user?.id],
    queryFn: () => api.getYouTubeSubscriptionsFeed({ page: 1, limit: 1, channelsOnly: true }),
    enabled: Boolean(user) && (!collapsed || mobileOpen),
    staleTime: 5 * 60_000,
  });

  const localSubsQ = useQuery({
    queryKey: ['subscriptions', user?.id, 'channelsOnly'],
    queryFn: () => api.getSubscriptions({ channelsOnly: true }),
    enabled: Boolean(user) && (!collapsed || mobileOpen),
    staleTime: 5 * 60_000,
  });

  const subscribedChannels = useMemo(() => {
    const seen = new Set<string>();
    const out: ChannelDetail[] = [];
    for (const ch of [...(ytSubsQ.data?.channels || []), ...(localSubsQ.data?.channels || [])]) {
      const key = ch.sourceId || ch.id;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(ch);
    }
    return out;
  }, [ytSubsQ.data?.channels, localSubsQ.data?.channels]);

  const youItems = [
    { to: '/history', label: 'History', icon: History },
    { to: '/playlists', label: 'Playlists', icon: ListVideo },
    { to: '/your-videos', label: 'Your videos', icon: Video },
    { to: '/watch-later', label: 'Watch later', icon: Clock },
    { to: '/liked', label: 'Liked videos', icon: ThumbsUp },
    { to: '/downloads', label: 'Downloads', icon: Download },
  ];

  const rowClass = (isActive: boolean) =>
    `flex items-center gap-5 md:gap-6 px-3 min-h-[48px] md:min-h-0 md:h-10 rounded-[10px] text-[15px] md:text-[14px] transition-colors ${
      isActive
        ? 'bg-black/10 dark:bg-white/15 font-medium text-[#0f0f0f] dark:text-[#f1f1f1]'
        : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 font-normal'
    }`;

  const renderExpandedSections = (closeOnNav = false) => (
    <div className="px-3 py-2 flex flex-col gap-1">
      {/* Primary Section */}
      <div className="space-y-0.5 pb-3 border-b border-black/10 dark:border-white/10">
        {primaryItems.map((item) => {
          const IconComp = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={closeOnNav ? onCloseMobile : undefined}
              className={({ isActive }) => rowClass(isActive)}
            >
              {({ isActive }) => (
                <>
                  <IconComp className="w-6 h-6 shrink-0" filled={isActive} />
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>

      {/* You Section */}
      <div className="py-3 border-b border-black/10 dark:border-white/10 space-y-0.5">
        <Link
          to="/library"
          onClick={closeOnNav ? onCloseMobile : undefined}
          className={`flex items-center gap-2 px-3 h-10 rounded-[10px] text-[16px] font-medium hover:bg-black/5 dark:hover:bg-white/10 ${
            location.pathname === '/library' ? 'bg-black/5 dark:bg-white/10' : ''
          }`}
        >
          <span>You</span>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
        </Link>
        {youItems.map((item) => {
          const Icon = item.icon;
          const [basePath, qs] = item.to.split('?');
          const active =
            location.pathname === basePath &&
            (!qs || location.search.includes(qs));
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={closeOnNav ? onCloseMobile : undefined}
              className={rowClass(active)}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </div>

      {/* Subscriptions Section */}
      {user && subscribedChannels.length > 0 && (
        <div className="py-3 border-b border-black/10 dark:border-white/10 space-y-0.5">
          <div className="px-3 pb-1 text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
            Subscriptions
          </div>
          {(subsExpanded ? subscribedChannels : subscribedChannels.slice(0, 7)).map((ch) => {
            const targetId = ch.sourceId || ch.id;
            const active = location.pathname === `/channel/${targetId}`;
            return (
              <Link
                key={targetId}
                to={`/channel/${encodeURIComponent(targetId)}`}
                onClick={closeOnNav ? onCloseMobile : undefined}
                className={rowClass(active)}
              >
                <ChannelAvatar src={ch.avatarUrl} name={ch.name} size="xs" />
                <span className="truncate flex-1">{ch.name}</span>
              </Link>
            );
          })}
          {subscribedChannels.length > 7 && (
            <button
              type="button"
              onClick={() => setSubsExpanded((p) => !p)}
              className="w-full flex items-center gap-6 px-3 h-10 rounded-[10px] text-[14px] hover:bg-black/5 dark:hover:bg-white/10"
            >
              {subsExpanded ? <ChevronUp className="w-5 h-5 shrink-0" /> : <ChevronDown className="w-5 h-5 shrink-0" />}
              <span>{subsExpanded ? 'Show fewer' : `Show ${subscribedChannels.length - 7} more`}</span>
            </button>
          )}
        </div>
      )}

      {/* Explore Section */}
      <div className="py-3 border-b border-black/10 dark:border-white/10 space-y-0.5">
        <div className="px-3 pb-1 text-[16px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">
          Explore
        </div>
        {exploreCategories.map((cat) => {
          const Icon = cat.icon;
          const active = location.pathname === '/' && activeCategory === cat.slug;
          return (
            <button
              key={cat.slug}
              type="button"
              onClick={() => {
                navigate(`/?category=${encodeURIComponent(cat.slug)}`);
                if (closeOnNav) onCloseMobile();
              }}
              className={`w-full text-left ${rowClass(active)}`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="truncate">{cat.label}</span>
            </button>
          );
        })}
      </div>

      {/* Settings & Legal */}
      <div className="py-3 space-y-0.5">
        <NavLink
          to="/settings"
          onClick={closeOnNav ? onCloseMobile : undefined}
          className={({ isActive }) => rowClass(isActive)}
        >
          <Settings className="w-5 h-5 shrink-0" />
          <span>Settings</span>
        </NavLink>
        <NavLink
          to="/privacy"
          onClick={closeOnNav ? onCloseMobile : undefined}
          className={({ isActive }) => rowClass(isActive)}
        >
          <Shield className="w-5 h-5 shrink-0" />
          <span>Privacy</span>
        </NavLink>
        <NavLink
          to="/terms"
          onClick={closeOnNav ? onCloseMobile : undefined}
          className={({ isActive }) => rowClass(isActive)}
        >
          <FileText className="w-5 h-5 shrink-0" />
          <span>Terms</span>
        </NavLink>
      </div>

      <div className="px-3 py-3 text-[12px] text-[#606060] dark:text-[#717171] space-y-1">
        <div className="flex flex-wrap gap-x-2 gap-y-0.5">
          <Link to="/privacy" onClick={closeOnNav ? onCloseMobile : undefined} className="hover:underline">Privacy</Link>
          <Link to="/terms" onClick={closeOnNav ? onCloseMobile : undefined} className="hover:underline">Terms</Link>
          <Link to="/settings" onClick={closeOnNav ? onCloseMobile : undefined} className="hover:underline">Settings</Link>
        </div>
        <div>© 2026 TubePlus</div>
      </div>
    </div>
  );

  const miniRail = (
    <nav
      aria-label="Mini sidebar navigation"
      className="hidden md:flex flex-col items-center w-[72px] shrink-0 py-1 sticky top-14 h-[calc(100vh-56px)] bg-white dark:bg-[#0f0f0f] z-30"
    >
      {primaryItems.map((item) => {
        const IconComp = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-1.5 w-[68px] py-4 px-0.5 rounded-[10px] text-[10px] font-normal transition-colors ${
                isActive
                  ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
                  : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <IconComp className="w-6 h-6" filled={isActive} />
                <span className="truncate max-w-full">{item.label}</span>
              </>
            )}
          </NavLink>
        );
      })}
      <NavLink
        to="/library"
        className={({ isActive }) =>
          `flex flex-col items-center justify-center gap-1.5 w-[68px] py-4 px-0.5 rounded-[10px] text-[10px] font-normal transition-colors ${
            isActive
              ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
              : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10'
          }`
        }
      >
        {({ isActive }) => (
          <>
            <YouTubeLibraryIcon className="w-6 h-6" filled={isActive} />
            <span>You</span>
          </>
        )}
      </NavLink>
    </nav>
  );

  return (
    <>
      {!hidePermanent &&
        (collapsed ? (
          miniRail
        ) : (
          <aside
            aria-label="Sidebar navigation"
            className="hidden md:block w-[240px] shrink-0 sticky top-14 h-[calc(100vh-56px)] overflow-y-auto bg-white dark:bg-[#0f0f0f] z-30"
          >
            {renderExpandedSections(false)}
          </aside>
        ))}

      {mobileOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation drawer"
          className="fixed inset-0 z-[70] bg-black/60 flex"
          onClick={onCloseMobile}
        >
          <div
            className="w-[74vw] max-w-[290px] md:w-[240px] h-full bg-white dark:bg-[#212121] md:dark:bg-[#0f0f0f] overflow-y-auto shadow-2xl pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between min-h-[48px] pt-safe px-3 sm:px-4 border-b border-black/10 dark:border-white/10">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onCloseMobile}
                  className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Close guide"
                >
                  <YouTubeMenuIcon className="w-6 h-6" />
                </button>
                <Link to="/" onClick={onCloseMobile} className="flex items-center gap-1.5">
                  <YouTubeLogoMark className="w-[28px] h-[20px]" />
                  <span className="text-[18px] font-bold tracking-[-0.04em]">TubePlus</span>
                </Link>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 md:hidden"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderExpandedSections(true)}
          </div>
        </div>
      )}
    </>
  );
}
