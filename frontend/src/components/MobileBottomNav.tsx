import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  YouTubeCreateCircleIcon,
  YouTubeHomeIcon,
  YouTubeLibraryIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

interface MobileBottomNavProps {
  onOpenCreate?: () => void;
}

/* Matches YouTube Android 5-tab bottom navigation: Home, Shorts, Create (+), Subscriptions, You */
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
    `flex flex-col items-center justify-center gap-0.5 flex-1 h-[50px] min-w-0 px-1 text-[10px] leading-[12px] tracking-tight transition-colors select-none ${
      isShorts
        ? isActive
          ? 'text-white font-medium'
          : 'text-white/75 font-normal'
        : isActive
          ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
          : 'text-[#0f0f0f]/80 dark:text-[#f1f1f1]/80 font-normal'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-[#0f0f0f] border-white/10 text-white'
          : 'bg-white dark:bg-[#0f0f0f] border-black/[0.08] dark:border-white/[0.08] text-[#0f0f0f] dark:text-[#f1f1f1]'
      }`}
    >
      <div className="flex items-center justify-around h-[50px]">
        <NavLink to="/" end onClick={handleHomeClick} className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeHomeIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Home</span>
            </>
          )}
        </NavLink>

        <NavLink
          to="/shorts"
          onClick={(e) => {
            if (isShorts) e.preventDefault();
          }}
          className={({ isActive }) => tabClass(isActive)}
        >
          {({ isActive }) => (
            <>
              <YouTubeShortsIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Shorts</span>
            </>
          )}
        </NavLink>

        <button
          type="button"
          onClick={() => onOpenCreate?.()}
          aria-label="Create"
          className={`flex flex-col items-center justify-center flex-1 h-[52px] min-w-0 px-1 transition-transform active:scale-95 ${
            isShorts ? 'text-white' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
        >
          <span
            className={`w-9 h-9 rounded-full flex items-center justify-center ${
              isShorts ? 'bg-white/15' : 'bg-black/[0.06] dark:bg-white/[0.12]'
            }`}
          >
            <YouTubeCreateCircleIcon className="w-6 h-6" />
          </span>
        </button>

        <NavLink
          to="/subscriptions"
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
              <YouTubeSubscriptionsIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Subscriptions</span>
            </>
          )}
        </NavLink>

        <NavLink
          to="/profile"
          onClick={(e) => {
            if (location.pathname === '/profile') {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          className={() => tabClass(isYouActive)}
        >
          <>
            {user?.avatarUrl && !avatarError ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName || user.username}
                onError={() => setAvatarError(true)}
                className={`w-6 h-6 rounded-full object-cover shrink-0 ${
                  isYouActive
                    ? isShorts
                      ? 'ring-2 ring-white'
                      : 'ring-2 ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                    : ''
                }`}
              />
            ) : (
              <YouTubeLibraryIcon className="w-6 h-6 shrink-0" filled={isYouActive} />
            )}
            <span className="truncate max-w-full">You</span>
          </>
        </NavLink>
      </div>
    </nav>
  );
}
