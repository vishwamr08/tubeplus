import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  YouTubeHomeIcon,
  YouTubeLibraryIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

/* Matches m.youtube.com pivotBarRenderer: 48px bar, 4 tabs (Home, Shorts, Subscriptions, You) */
export function MobileBottomNav() {
  const { user } = useAuth();
  const location = useLocation();
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);

  const isShorts = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');
  const isYouActive =
    location.pathname === '/library' ||
    location.pathname === '/history' ||
    location.pathname === '/liked' ||
    location.pathname === '/profile';

  const tabClass = (isActive: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 h-12 min-w-0 px-1 text-[11px] leading-[13px] transition-colors ${
      isShorts
        ? isActive
          ? 'text-white font-medium'
          : 'text-white/80 font-normal'
        : isActive
          ? 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
          : 'text-[#0f0f0f]/80 dark:text-[#f1f1f1]/85 font-normal'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed bottom-0 left-0 right-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-[#0f0f0f] border-white/20 text-white'
          : 'bg-white dark:bg-[#0f0f0f] border-black/10 dark:border-white/20 text-[#0f0f0f] dark:text-[#f1f1f1]'
      }`}
    >
      <div className="flex items-center justify-around h-12">
        <NavLink to="/" end className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeHomeIcon className="w-6 h-6" filled={isActive} />
              <span className="truncate max-w-full">Home</span>
            </>
          )}
        </NavLink>

        <NavLink to="/shorts" className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeShortsIcon className="w-6 h-6" filled={isActive} />
              <span className="truncate max-w-full">Shorts</span>
            </>
          )}
        </NavLink>

        <NavLink to="/subscriptions" className={({ isActive }) => tabClass(isActive)}>
          {({ isActive }) => (
            <>
              <YouTubeSubscriptionsIcon className="w-6 h-6" filled={isActive} />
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
                className={`w-6 h-6 rounded-full object-cover ${
                  isYouActive
                    ? isShorts
                      ? 'ring-2 ring-white'
                      : 'ring-2 ring-[#0f0f0f] dark:ring-[#f1f1f1]'
                    : ''
                }`}
              />
            ) : (
              <YouTubeLibraryIcon className="w-6 h-6" filled={isYouActive} />
            )}
            <span className="truncate max-w-full">You</span>
          </>
        </NavLink>
      </div>
    </nav>
  );
}
