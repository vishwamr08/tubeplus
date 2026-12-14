interface IconProps {
  className?: string;
  filled?: boolean;
}

/** Exact hamburger SVG path extracted from YouTube masthead (#menu-icon) */
export function YouTubeMenuIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M21,6H3V5h18V6z M21,11H3v1h18V11z M21,17H3v1h18V17z" />
    </svg>
  );
}

/** Exact YouTube play squircle geometry (#FF0033) extracted from yt-ringo2-svg */
export function YouTubeLogoMark({ className = 'w-[29px] h-[20px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 29 20" className={className} aria-hidden="true">
      <path
        d="M14.4848 20C14.4848 20 23.5695 20 25.8229 19.4C27.0917 19.06 28.0459 18.08 28.3808 16.87C29 14.65 29 9.98 29 9.98C29 9.98 29 5.34 28.3808 3.14C28.0459 1.9 27.0917 0.94 25.8229 0.61C23.5695 0 14.4848 0 14.4848 0C14.4848 0 5.42037 0 3.17711 0.61C1.9286 0.94 0.954148 1.9 0.59888 3.14C0 5.34 0 9.98 0 9.98C0 9.98 0 14.65 0.59888 16.87C0.954148 18.08 1.9286 19.06 3.17711 19.4C5.42037 20 14.4848 20 14.4848 20Z"
        fill="#FF0033"
      />
      <path d="M19 10L11.5 5.75V14.25L19 10Z" fill="white" />
    </svg>
  );
}

export function YouTubeCreateCircleIcon({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 8v8M8 12h8" strokeLinecap="round" />
    </svg>
  );
}

export function YouTubeHomeIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12 3.1 4 9.5V21h6v-6h4v6h6V9.5L12 3.1z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5 4 9.9V20.5h5.5v-6h5v6H20V9.9L12 3.5z" />
    </svg>
  );
}

export function YouTubeShortsIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M17.77 10.32c-.77-.32-1.2-.5-1.2-.5L18 9.06c1.84-.96 2.53-3.23 1.56-5.06s-3.24-2.53-5.07-1.56L6 6.94c-1.29.68-2.07 2.04-2 3.49.07 1.42.93 2.67 2.22 3.25.03.01 1.2.5 1.2.5L6 14.93c-1.83.97-2.53 3.24-1.56 5.07.97 1.83 3.24 2.53 5.07 1.56l8.5-4.5c1.29-.68 2.06-2.04 1.99-3.49-.07-1.42-.94-2.68-2.23-3.25zM10 14.65v-5.3L15 12l-5 2.65z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
      <path d="M16.95 10.64 15.8 10.1l1.7-.92a3.25 3.25 0 0 0-3.03-5.75l-7.95 4.2a3.25 3.25 0 0 0 .19 5.83l1.14.52-1.7.91a3.25 3.25 0 0 0 3.03 5.75l7.95-4.2a3.25 3.25 0 0 0-.18-5.8Z" />
      <path d="M10.25 9.5v5l4.4-2.5-4.4-2.5Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function YouTubeSubscriptionsIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M4 6h16v2H4V6zm2-3h12v2H6V3zm14 7H4c-1.1 0-2 .9-2 2v7c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-7c0-1.1-.9-2-2-2zm-10 8.5v-6l5.5 3-5.5 3z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 4h12" />
      <path d="M4 7h16" />
      <rect x="3" y="10" width="18" height="10.5" rx="2" />
      <path d="M10.25 13v4.5l4.25-2.25-4.25-2.25Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function YouTubeLibraryIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7v12a1 1 0 0 0 1 1h12" />
      <rect x="7" y="3.5" width="13.5" height="13.5" rx="2" />
      <path d="M12 7.75v5l4.25-2.5L12 7.75Z" fill="currentColor" stroke="none" />
    </svg>
  );
}
