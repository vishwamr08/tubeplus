import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { PlusCircle, UserCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { resolveMediaUrl } from '../utils/format';
import {
  YouTubeHomeIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

interface MobileBottomNavProps {
  onOpenCreate?: () => void;
}

/* YouTube-style 5-item mobile bottom navigation: Home, Shorts, Create, Subscriptions, You */
export function MobileBottomNav({ onOpenCreate }: MobileBottomNavProps) {
  const { user } = useAuth();
  const location = useLocation();
  const [avatarError, setAvatarError] = useState(false);

  const handleHomeClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (location.pathname === '/') {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent('tubeplus-home-refresh'));
    }
  };

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);

  const isShorts = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');
  const isYouActive =
    location.pathname === '/profile' ||
    location.pathname === '/library' ||
    location.pathname === '/history' ||
    location.pathname === '/playlists' ||
    location.pathname.startsWith('/playlists/') ||
    location.pathname === '/your-videos' ||
    location.pathname === '/watch-later' ||
    location.pathname === '/liked' ||
    location.pathname === '/downloads';

  const tabClass = (isActive: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 h-[56px] min-w-0 px-0.5 text-[9.5px] sm:text-[10px] leading-[12px] tracking-[-0.015em] transition-colors select-none active:scale-95 ${
      isShorts
        ? isActive
          ? 'text-white font-semibold'
          : 'text-white/75 font-normal'
        : isActive
          ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-semibold'
          : 'text-[#606060] dark:text-[#aaaaaa] font-normal'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-[#0f0f0f] border-white/[0.1] text-white'
          : 'bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur border-black/[0.08] dark:border-white/[0.08] text-[#0f0f0f] dark:text-[#f1f1f1]'
      }`}
    >
      <div className="flex items-center justify-around h-[56px]">
        <NavLink
          to="/"
          end
          aria-label="Home"
          onClick={handleHomeClick}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => (
            <>
              <YouTubeHomeIcon className="w-[22px] h-[22px] shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Home</span>
            </>
          )}
        </NavLink>

        <NavLink
          to="/shorts"
          aria-label="Shorts"
          onClick={(e) => {
            if (isShorts) e.preventDefault();
          }}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => (
            <>
              <YouTubeShortsIcon className="w-[22px] h-[22px] shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Shorts</span>
            </>
          )}
        </NavLink>

        <button
          type="button"
          onClick={() => onOpenCreate?.()}
          aria-label="Create"
          className={`flex flex-col items-center justify-center flex-1 h-[56px] min-w-0 px-0.5 transition-transform active:scale-95 ${
            isShorts ? 'text-white' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
        >
          <PlusCircle className="w-[34px] h-[34px] shrink-0" strokeWidth={1.35} />
        </button>

        <NavLink
          to="/subscriptions"
          aria-label="Subscriptions"
          onClick={(e) => {
            if (location.pathname === '/subscriptions') {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => (
            <>
              <YouTubeSubscriptionsIcon className="w-[22px] h-[22px] shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Subscriptions</span>
            </>
          )}
        </NavLink>

        <NavLink
          to="/profile"
          aria-label="You"
          onClick={(e) => {
            if (location.pathname === '/profile') {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          className={() => tabClass(isYouActive)}
        >
          {user?.avatarUrl && !avatarError ? (
            <img
              src={resolveMediaUrl(user.avatarUrl)}
              alt={user.displayName || user.username}
              onError={() => setAvatarError(true)}
              className={`w-[22px] h-[22px] rounded-full object-cover shrink-0 ${
                isYouActive
                  ? isShorts
                    ? 'ring-[1.5px] ring-white'
                    : 'ring-[1.5px] ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                  : 'ring-1 ring-black/15 dark:ring-white/25'
              }`}
            />
          ) : user ? (
            <span
              className={`w-[22px] h-[22px] rounded-full shrink-0 flex items-center justify-center text-[10px] font-semibold bg-[#065fd4] text-white ${
                isYouActive
                  ? isShorts
                    ? 'ring-[1.5px] ring-white'
                    : 'ring-[1.5px] ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                  : ''
              }`}
            >
              {(user.displayName || user.username || 'Y').charAt(0).toUpperCase()}
            </span>
          ) : (
            <UserCircle className={`w-[22px] h-[22px] shrink-0 ${isYouActive ? 'stroke-[2.2]' : 'stroke-[1.65]'}`} />
          )}
          <span className="truncate max-w-full">You</span>
        </NavLink>
      </div>
    </nav>
  );
}
