import { NavLink } from 'react-router-dom';
import { Flame, Home, ListVideo, Tv, UserCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function MobileBottomNav() {
  const { user } = useAuth();

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 min-h-[52px] py-1.5 px-1 text-[11px] font-medium transition-colors active:scale-95 ${
      isActive
        ? 'text-[#ff0000]'
        : 'text-[#606060] dark:text-[#aaaaaa] hover:text-[#0f0f0f] dark:hover:text-[#f1f1f1]'
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur border-t border-[#e5e5e5] dark:border-[#272727] pb-safe"
    >
      <div className="flex items-stretch justify-around max-w-lg mx-auto">
        <NavLink to="/" end className={linkClass}>
          <Home className="w-5 h-5" />
          <span className="truncate">Home</span>
        </NavLink>
        <NavLink to="/shorts" className={linkClass}>
          <Flame className="w-5 h-5" />
          <span className="truncate">Shorts</span>
        </NavLink>
        <NavLink to="/subscriptions" className={linkClass}>
          <Tv className="w-5 h-5" />
          <span className="truncate">Subscriptions</span>
        </NavLink>
        <NavLink to="/library" className={linkClass}>
          <ListVideo className="w-5 h-5" />
          <span className="truncate">Library</span>
        </NavLink>
        <NavLink to="/profile" className={linkClass}>
          <UserCircle className="w-5 h-5" />
          <span className="truncate">{user ? 'You' : 'Profile'}</span>
        </NavLink>
      </div>
    </nav>
  );
}
