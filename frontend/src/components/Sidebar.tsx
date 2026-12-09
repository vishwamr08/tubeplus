import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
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
  const activeCategory = new URLSearchParams(location.search).get('category') || '';
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-5 px-3 min-h-[44px] py-2.5 rounded-xl text-sm transition-colors active:bg-[#e5e5e5] dark:active:bg-[#3f3f3f] ${
      isActive
        ? 'bg-[#f2f2f2] dark:bg-[#272727] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]'
        : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
    }`;

  const miniLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-1 py-4 px-0.5 rounded-xl text-[9.5px] leading-tight text-center transition-colors ${
      isActive
        ? 'bg-[#f2f2f2] dark:bg-[#272727] font-medium'
        : 'hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
    }`;

  const fullNav = (
    <nav className="flex flex-col gap-1 p-3 select-none">
      {primaryItems.map((item) => (
        <NavLink key={item.to} to={item.to} end={item.end} className={linkClass} onClick={onCloseMobile}>
          {({ isActive }) => (
            <>
              <item.icon filled={isActive} className="w-5 h-5 shrink-0" />
              <span className="truncate flex-1">{item.label}</span>
            </>
          )}
        </NavLink>
      ))}

      <hr className="my-2.5 border-[#e5e5e5] dark:border-[#303030]" />

      <div className="px-3 py-1 text-xs font-medium text-[#606060] dark:text-[#aaaaaa] uppercase tracking-wider">
        You
      </div>
      {libraryItems.map((item) => (
        <NavLink key={item.to} to={item.to} className={linkClass} onClick={onCloseMobile}>
          <item.icon className="w-5 h-5 shrink-0" />
          <span className="truncate">{item.label}</span>
        </NavLink>
      ))}

      <hr className="my-2.5 border-[#e5e5e5] dark:border-[#303030]" />

      <div className="px-3 py-1 text-xs font-medium text-[#606060] dark:text-[#aaaaaa] uppercase tracking-wider">
        Explore
      </div>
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
            className={`flex items-center gap-5 px-3 min-h-[42px] py-2 rounded-xl text-sm text-left transition-colors ${
              isCatActive
                ? 'bg-[#f2f2f2] dark:bg-[#272727] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
            }`}
          >
            <item.icon className="w-5 h-5 shrink-0" />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}

      <hr className="my-2.5 border-[#e5e5e5] dark:border-[#303030]" />

      <div className="px-3 py-1 text-xs font-medium text-[#606060] dark:text-[#aaaaaa] uppercase tracking-wider">
        More
      </div>
      <NavLink to="/library" className={linkClass} onClick={onCloseMobile}>
        <YouTubeLibraryIcon className="w-5 h-5 shrink-0" />
        <span className="truncate">Library</span>
      </NavLink>
      <NavLink to="/profile" className={linkClass} onClick={onCloseMobile}>
        <UserCircle className="w-5 h-5 shrink-0" />
        <span className="truncate">Profile</span>
      </NavLink>
      <NavLink to="/settings" className={linkClass} onClick={onCloseMobile}>
        <Settings className="w-5 h-5 shrink-0" />
        <span className="truncate">Settings</span>
      </NavLink>
      <button
        type="button"
        onClick={() => {
          onCloseMobile();
          onOpenWatchTogether();
        }}
        className="flex items-center gap-5 px-3 py-2.5 rounded-xl text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
      >
        <Users className="w-5 h-5 shrink-0" />
        <span className="truncate">Watch Together</span>
      </button>
      <button
        type="button"
        onClick={() => {
          onCloseMobile();
          onOpenAI();
        }}
        className="flex items-center gap-5 px-3 py-2.5 rounded-xl text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#272727] transition-colors"
      >
        <Sparkles className="w-5 h-5 shrink-0 text-blue-500" />
        <span className="truncate">AI Discovery</span>
      </button>
    </nav>
  );

  return (
    <>
      {!hidePermanent && (
        <aside
          className={`hidden md:block shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto bg-white dark:bg-[#0f0f0f] ${
            collapsed ? 'w-[78px]' : 'w-[240px]'
          }`}
        >
          {collapsed ? (
            <nav className="flex flex-col gap-1 p-1.5 select-none">
              {primaryItems.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={miniLinkClass}>
                  {({ isActive }) => (
                    <>
                      <item.icon filled={isActive} className="w-5 h-5" />
                      <span className="truncate max-w-full">{item.label}</span>
                    </>
                  )}
                </NavLink>
              ))}
              <NavLink to="/library" className={miniLinkClass}>
                {({ isActive }) => (
                  <>
                    <YouTubeLibraryIcon filled={isActive} className="w-5 h-5" />
                    <span>Library</span>
                  </>
                )}
              </NavLink>
              <NavLink to="/settings" className={miniLinkClass}>
                <Settings className="w-5 h-5" />
                <span>Settings</span>
              </NavLink>
            </nav>
          ) : (
            fullNav
          )}
        </aside>
      )}

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Navigation drawer">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px]" onClick={onCloseMobile} />
          <div className="relative w-72 max-w-[85vw] h-full bg-white dark:bg-[#0f0f0f] overflow-y-auto z-10 shadow-2xl pt-safe pb-safe">
            <div className="h-14 px-4 flex items-center justify-between gap-3 border-b border-[#e5e5e5] dark:border-[#303030]">
              <div className="flex items-center gap-3">
                <div className="w-7 h-5 rounded bg-[#ff0000] flex items-center justify-center">
                  <svg viewBox="0 0 24 24" className="w-3 h-3 fill-white ml-0.5">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
                <span className="font-bold text-lg">TubePlus</span>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
                aria-label="Close navigation menu"
              >
                <span className="text-lg leading-none">×</span>
              </button>
            </div>
            {fullNav}
          </div>
        </div>
      )}
    </>
  );
}
