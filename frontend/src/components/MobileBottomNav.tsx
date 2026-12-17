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

/* Matches YouTube mobile 5-tab pivot bar: Home, Shorts, Create, Subscriptions, You */
export function MobileBottomNav({ onOpenCreate }: MobileBottomNavProps) {
  const { user, openAuthModal } = useAuth();
  const location = useLocation();
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);

  const isShorts = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');
  const isYouActive =
    location.pathname === '/library' ||
    location.pathname === '/history' ||
    location.pathname === '/playlists' ||
    location.pathname.startsWith('/playlists/') ||
    location.pathname === '/your-videos' ||
    location.pathname === '/watch-later' ||
    location.pathname === '/liked' ||
    location.pathname === '/downloads' ||
    location.pathname === '/profile';

  const tabClass = (isActive: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 h-14 min-w-0 px-1 text-[11px] leading-[13px] transition-colors ${
      isShorts
        ? isActive
          ? 'text-white font-medium'
          : 'text-white/80 font-normal'
        : isActive
          ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
          : 'text-[#0f0f0f]/80 dark:text-[#f1f1f1]/85 font-normal'
    }`;

  const handleCreateClick = () => {
    if (!user) {
      openAuthModal();
      return;
    }
    onOpenCreate?.();
  };

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-[#0f0f0f]/95 border-white/15 text-white backdrop-blur-xl'
          : 'ytm-frosted-pivot border-black/10 dark:border-white/15 text-[#0f0f0f] dark:text-[#f1f1f1]'
      }`}
    >
      <div className="flex items-center justify-around h-14">
        <NavLink to="/" end className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeHomeIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Home</span>
            </>
          )}
        </NavLink>

        <NavLink to="/shorts" className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeShortsIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Shorts</span>
            </>
          )}
        </NavLink>

        <button
          type="button"
          onClick={handleCreateClick}
          aria-label="Create"
          className={`flex flex-col items-center justify-center flex-1 h-14 min-w-0 px-1 transition-transform active:scale-95 ${
            isShorts ? 'text-white' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
        >
          <span
            className={`w-9 h-9 rounded-full flex items-center justify-center ${
              isShorts
                ? 'bg-white/15'
                : 'bg-black/[0.06] dark:bg-white/[0.12]'
            }`}
          >
            <YouTubeCreateCircleIcon className="w-6 h-6" />
          </span>
        </button>

        <NavLink to="/subscriptions" className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeSubscriptionsIcon className="w-6 h-6 shrink-0" filled={isActive} />
              <span className="truncate max-w-full">Subscriptions</span>
            </>
          )}
        </NavLink>

        <NavLink to="/library" className={() => tabClass(isYouActive)}>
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
