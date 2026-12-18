import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  YouTubeCreateOutlineIcon,
  YouTubeHomeIcon,
  YouTubeShortsIcon,
} from './YouTubeIcons';

interface MobileBottomNavProps {
  onOpenCreate?: () => void;
}

/* Matches YouTube Mobile Recording (00:00-03:12): 4 icon-only slots (Home, Shorts, Create (+), You) */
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
    `flex items-center justify-center flex-1 h-[48px] min-w-0 transition-colors select-none ${
      isShorts
        ? isActive
          ? 'text-white'
          : 'text-white/75'
        : isActive
          ? 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          : 'text-[#0f0f0f]/80 dark:text-[#f1f1f1]/80'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-[#0f0f0f] border-white/[0.08] text-white'
          : 'bg-white dark:bg-[#0f0f0f] border-black/[0.08] dark:border-white/[0.08] text-[#0f0f0f] dark:text-[#f1f1f1]'
      }`}
    >
      <div className="flex items-center justify-around h-[48px]">
        <NavLink
          to="/"
          end
          aria-label="Home"
          onClick={handleHomeClick}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => <YouTubeHomeIcon className="w-[24px] h-[24px] shrink-0" filled={isActive} />}
        </NavLink>

        <NavLink
          to="/shorts"
          aria-label="Shorts"
          onClick={(e) => {
            if (isShorts) e.preventDefault();
          }}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => <YouTubeShortsIcon className="w-[24px] h-[24px] shrink-0" filled={isActive} />}
        </NavLink>

        <button
          type="button"
          onClick={() => onOpenCreate?.()}
          aria-label="Create"
          className={`flex items-center justify-center flex-1 h-[48px] min-w-0 transition-transform active:scale-95 ${
            isShorts ? 'text-white' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
        >
          <YouTubeCreateOutlineIcon className="w-[25px] h-[25px]" />
        </button>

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
              src={user.avatarUrl}
              alt={user.displayName || user.username}
              onError={() => setAvatarError(true)}
              className={`w-[24px] h-[24px] rounded-full object-cover shrink-0 ${
                isYouActive
                  ? isShorts
                    ? 'ring-[1.5px] ring-white'
                    : 'ring-[1.5px] ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                  : 'ring-1 ring-black/15 dark:ring-white/25'
              }`}
            />
          ) : (
            <span
              className={`w-[24px] h-[24px] rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold ${
                user
                  ? 'bg-[#272727] text-white'
                  : 'bg-transparent'
              } ${
                isYouActive
                  ? isShorts
                    ? 'ring-[1.75px] ring-white'
                    : 'ring-[1.75px] ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                  : isShorts
                    ? 'ring-[1.5px] ring-white/80'
                    : 'ring-[1.5px] ring-[#0f0f0f]/75 dark:ring-[#f1f1f1]/80'
              }`}
            >
              {user ? (user.displayName || user.username || 'Y').charAt(0).toUpperCase() : ''}
            </span>
          )}
        </NavLink>
      </div>
    </nav>
  );
}
