import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { UserCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { resolveMediaUrl } from '../utils/format';
import {
  YouTubeCreateCircleIcon,
  YouTubeHomeIcon,
  YouTubeShortsIcon,
  YouTubeSubscriptionsIcon,
} from './YouTubeIcons';

interface MobileBottomNavProps {
  onOpenCreate?: () => void;
}

export function MobileBottomNav({ onOpenCreate }: MobileBottomNavProps) {
  const { user, openAuthModal } = useAuth();
  const location = useLocation();
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [user?.avatarUrl]);
  const isShorts = location.pathname === '/shorts' || location.pathname.startsWith('/shorts/');

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[52px] py-1 px-1 text-[10px] font-medium transition-colors active:scale-95 ${
      isShorts
        ? isActive
          ? 'text-white'
          : 'text-white/75 hover:text-white'
        : isActive
        ? 'text-[#0f0f0f] dark:text-[#ffffff]'
        : 'text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className={`md:hidden fixed inset-x-0 bottom-0 z-40 pb-safe border-t ${
        isShorts
          ? 'bg-black border-white/10 text-white'
          : 'bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur-xl border-black/10 dark:border-white/10'
      }`}
    >
      <div className="flex items-stretch justify-around max-w-lg mx-auto">
        <NavLink to="/" end className={linkClass}>
          {({ isActive }) => (
            <>
              <YouTubeHomeIcon className="w-6 h-6" filled={isActive} />
              <span className="truncate">Home</span>
            </>
          )}
        </NavLink>
        <NavLink to="/shorts" className={linkClass}>
          {({ isActive }) => (
            <>
              <YouTubeShortsIcon className="w-6 h-6" filled={isActive} />
              <span className="truncate">Shorts</span>
            </>
          )}
        </NavLink>
        <button
          type="button"
          onClick={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            onOpenCreate?.();
          }}
          aria-label="Create"
          className={`flex flex-col items-center justify-center flex-1 min-h-[52px] py-1 px-1 transition-colors active:scale-95 ${
            isShorts
              ? 'text-white'
              : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
          }`}
        >
          <YouTubeCreateCircleIcon className="w-8 h-8" />
        </button>
        <NavLink to="/subscriptions" className={linkClass}>
          {({ isActive }) => (
            <>
              <YouTubeSubscriptionsIcon className="w-6 h-6" filled={isActive} />
              <span className="truncate">Subscriptions</span>
            </>
          )}
        </NavLink>
        <NavLink to="/profile" className={linkClass}>
          {({ isActive }) => (
            <>
              {user?.avatarUrl && !avatarError ? (
                <img
                  src={resolveMediaUrl(user.avatarUrl)}
                  alt={user.displayName || user.username}
                  onError={() => setAvatarError(true)}
                  className={`w-6 h-6 rounded-full object-cover ${
                    isActive ? 'ring-2 ring-[#0f0f0f] dark:ring-white' : ''
                  }`}
                />
              ) : (
                <UserCircle className={`w-6 h-6 ${isActive ? 'stroke-[2.2]' : 'stroke-[1.65]'}`} />
              )}
              <span className="truncate">You</span>
            </>
          )}
        </NavLink>
      </div>
    </nav>
  );
}
