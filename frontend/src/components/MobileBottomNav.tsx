import { NavLink } from 'react-router-dom';
import { Flame, Home, ListVideo, Tv, UserCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { resolveMediaUrl } from '../utils/format';

export function MobileBottomNav() {
  const { user } = useAuth();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[52px] py-1.5 px-1 text-[10px] font-medium transition-colors active:scale-95 ${
      isActive
        ? 'text-[#0f0f0f] dark:text-[#ffffff]'
        : 'text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur border-t border-black/10 dark:border-white/10 pb-safe"
    >
      <div className="flex items-stretch justify-around max-w-lg mx-auto">
        <NavLink to="/" end className={linkClass}>
          {({ isActive }) => (
            <>
              <Home className={`w-[22px] h-[22px] ${isActive ? 'stroke-[2.4]' : 'stroke-[1.75]'}`} />
              <span className="truncate">Home</span>
            </>
          )}
        </NavLink>
        <NavLink to="/shorts" className={linkClass}>
          {({ isActive }) => (
            <>
              <Flame className={`w-[22px] h-[22px] ${isActive ? 'text-[#ff0000] stroke-[2.4]' : 'stroke-[1.75]'}`} />
              <span className="truncate">Shorts</span>
            </>
          )}
        </NavLink>
        <NavLink to="/subscriptions" className={linkClass}>
          {({ isActive }) => (
            <>
              <Tv className={`w-[22px] h-[22px] ${isActive ? 'stroke-[2.4]' : 'stroke-[1.75]'}`} />
              <span className="truncate">Subscriptions</span>
            </>
          )}
        </NavLink>
        <NavLink to="/library" className={linkClass}>
          {({ isActive }) => (
            <>
              <ListVideo className={`w-[22px] h-[22px] ${isActive ? 'stroke-[2.4]' : 'stroke-[1.75]'}`} />
              <span className="truncate">Library</span>
            </>
          )}
        </NavLink>
        <NavLink to="/profile" className={linkClass}>
          {({ isActive }) => (
            <>
              {user?.avatarUrl ? (
                <img
                  src={resolveMediaUrl(user.avatarUrl)}
                  alt={user.displayName || user.username}
                  className={`w-[22px] h-[22px] rounded-full object-cover ${
                    isActive ? 'ring-2 ring-[#0f0f0f] dark:ring-white' : ''
                  }`}
                />
              ) : (
                <UserCircle className={`w-[22px] h-[22px] ${isActive ? 'stroke-[2.4]' : 'stroke-[1.75]'}`} />
              )}
              <span className="truncate">You</span>
            </>
          )}
        </NavLink>
      </div>
    </nav>
  );
}
