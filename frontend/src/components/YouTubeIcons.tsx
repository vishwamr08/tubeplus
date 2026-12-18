interface IconProps {
  className?: string;
  filled?: boolean;
}

export function YouTubeMenuIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21 6H3V5h18v1zm0 5H3v1h18v-1zm0 6H3v1h18v-1z" />
    </svg>
  );
}

export function YouTubeLogoMark({ className = 'w-[29px] h-[20px]' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 29 20" fill="none" aria-hidden="true">
      <path
        d="M27.97 3.124a3.512 3.512 0 0 0-2.473-2.487C23.314.05 14.5.05 14.5.05s-8.814 0-10.997.587A3.512 3.512 0 0 0 1.03 3.124C.443 5.318.443 10 .443 10s0 4.682.587 6.876a3.512 3.512 0 0 0 2.473 2.487C5.686 19.95 14.5 19.95 14.5 19.95s8.814 0 10.997-.587a3.512 3.512 0 0 0 2.473-2.487c.587-2.194.587-6.876.587-6.876s0-4.682-.587-6.876Z"
        fill="#FF0033"
      />
      <path d="M11.688 14.273 19.01 10l-7.322-4.273v8.546Z" fill="#FFFFFF" />
    </svg>
  );
}

export function YouTubeWordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 select-none ${className}`}>
      <YouTubeLogoMark className="w-[29px] h-[20px] shrink-0" />
      <span
        className="text-[20px] font-bold leading-none tracking-[-0.045em] text-[#0f0f0f] dark:text-white"
        style={{ fontFamily: "'Roboto Condensed', 'Roboto', Arial, sans-serif" }}
      >
        YouTube
      </span>
    </span>
  );
}

export function YouTubeVerifiedIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zM9.8 17.3l-4.2-4.1L7 11.8l2.8 2.7L17 7.4l1.4 1.4-8.6 8.5z" />
    </svg>
  );
}

export function YouTubeShareIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M15 5.63 20.66 12 15 18.37V14h-1c-3.96 0-7.14 1-9.75 3.09 1.84-4.07 5.11-6.4 9.89-7.1l.86-.13V5.63M14 3v6C6.22 10.13 3.11 15.33 2 21c2.78-3.97 6.44-6 12-6v6l8-9-8-9z" />
    </svg>
  );
}

export function YouTubeSortIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21 6H3V5h18v1zm-6 5H3v1h12v-1zm-6 6H3v1h6v-1z" />
    </svg>
  );
}

export function YouTubeWatchLaterIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M14.97 16.95 10 13.87V7h2v5.76l4.03 2.49-1.06 1.7zM12 3c-4.96 0-9 4.04-9 9s4.04 9 9 9 9-4.04 9-9-4.04-9-9-9m0-1c5.52 0 10 4.48 10 10s-4.48 10-10 10S2 17.52 2 12 6.48 2 12 2z" />
    </svg>
  );
}

export function YouTubeYourVideosIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m10 8 6 4-6 4V8zm11-5v18H3V3h18zm-1 1H4v16h16V4z" />
    </svg>
  );
}

export function YouTubeCreateCircleIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 1c4.97 0 9 4.03 9 9s-4.03 9-9 9-9-4.03-9-9 4.03-9 9-9zm-.5 4v4.5H7v1h4.5V17h1v-4.5H17v-1h-4.5V7h-1z" />
    </svg>
  );
}

export function YouTubeHomeIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 3.5 4 10v11h5.5v-6.5h5V21H20V10l-8-6.5Z" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m12 4.44 7 5.6V20h-4v-6H9v6H5v-9.96l7-5.6ZM12 3 4 9.4V21h6v-6h4v6h6V9.4L12 3Z" />
    </svg>
  );
}

export function YouTubeShortsIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m17.77 10.32-1.2-.5L18 9.06a3.74 3.74 0 0 0-3.5-6.62L6 6.94a3.74 3.74 0 0 0-.23 6.74l1.2.49L6 14.93a3.75 3.75 0 0 0 3.5 6.63l8.5-4.5a3.74 3.74 0 0 0-.23-6.74ZM10 14.65V9.35L15 12l-5 2.65Z" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 14.65v-5.3L15 12l-5 2.65Zm7.77-4.33-1.2-.5L18 9.06a3.74 3.74 0 0 0-3.5-6.62L6 6.94a3.74 3.74 0 0 0-.23 6.74l1.2.49L6 14.93a3.75 3.75 0 0 0 3.5 6.63l8.5-4.5a3.74 3.74 0 0 0-.23-6.74Zm-.24 5.83-8.5 4.5a2.75 2.75 0 0 1-2.56-4.86l1.15-.6 1.75-.91-1.82-.76-1.2-.49A2.74 2.74 0 0 1 6.47 7.82l8.5-4.5a2.74 2.74 0 0 1 2.56 4.86l-1.46.77-1.74.91 1.82.76 1.2.5a2.74 2.74 0 0 1 .18 4.94Z" />
    </svg>
  );
}

export function YouTubeSubscriptionsIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20 7H4V6h16v1Zm2 2H2v12h20V9Zm-12 9v-6l5 3-5 3Zm7-15H7v1h10V3Z" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10 18v-6l5 3-5 3Zm7-15H7v1h10V3Zm3 3H4v1h16V6Zm2 3H2v12h20V9ZM3 10h18v10H3V10Z" />
    </svg>
  );
}

export function YouTubeLibraryIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return filled ? (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 4.5a3 3 0 1 1-3 3 3 3 0 0 1 3-3Zm0 13.7a7.8 7.8 0 0 1-5.8-2.6 4.8 4.8 0 0 1 4.1-2.3h3.4a4.8 4.8 0 0 1 4.1 2.3 7.8 7.8 0 0 1-5.8 2.6Z" />
    </svg>
  ) : (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 18a8 8 0 0 1-5.55-2.25 4.5 4.5 0 0 1 3.55-1.75h4a4.5 4.5 0 0 1 3.55 1.75A8 8 0 0 1 12 20Zm-3-9.5a3 3 0 1 1 3 3 3 3 0 0 1-3-3Zm9.2 6.53a5.5 5.5 0 0 0-3.32-1.89 4 4 0 1 0-5.76 0 5.5 5.5 0 0 0-3.32 1.89A8 8 0 1 1 18.2 17Z" />
    </svg>
  );
}

export function YouTubeHistoryIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M14.97 16.95 10 13.87V7h2v5.76l4.03 2.49-1.06 1.7zM22 12c0 5.51-4.49 10-10 10S2 17.51 2 12h1c0 4.96 4.04 9 9 9s9-4.04 9-9-4.04-9-9-9C8.81 3 5.92 4.64 4.28 7.38c-.11.18-.22.37-.31.56L3.94 8H8v1H1.96V3h1v4.74c.04-.09.07-.17.11-.25.11-.22.23-.42.35-.63C5.22 3.86 8.51 2 12 2c5.51 0 10 4.49 10 10z" />
    </svg>
  );
}

export function YouTubePlaylistsIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M22 7H2v1h20V7zm-9 5H2v-1h11v1zm0 4H2v-1h11v1zm2 3v-8l7 4-7 4z" />
    </svg>
  );
}

export function YouTubeDownloadsIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17 18v1H6v-1h11zm-.5-6.6-.7-.7-3.8 3.7V4h-1v10.4l-3.8-3.8-.7.7 5 5 5-4.9z" />
    </svg>
  );
}

export function YouTubeLikedIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.77 11h-4.23l1.52-4.94C16.38 5.03 15.54 4 14.38 4c-.58 0-1.14.24-1.52.65L7 11H3v10h14.43c1.06 0 1.98-.67 2.19-1.61l1.34-6c.27-1.22-.77-2.39-2.19-2.39zM7 20H4v-8h3v8zm12.98-6.83-1.34 6c-.1.48-.61.83-1.21.83H8v-8.61l5.6-6.06c.19-.21.48-.33.78-.33.61 0 1.07.53.91 1.08l-1.52 4.92-.3 1h5.3c.72 0 1.32.57 1.21 1.17z" />
    </svg>
  );
}

export function YouTubeCastIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M1 18v3h3c0-1.66-1.34-3-3-3Zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7Zm0-4v2a9 9 0 0 1 9 9h2c0-6.08-4.93-11-11-11Zm20-7H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2Z" />
    </svg>
  );
}

export function YouTubeLiveSignalIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7.76 16.24C6.67 15.16 6 13.66 6 12s.67-3.16 1.76-4.24l1.42 1.42C8.45 9.9 8 10.9 8 12s.45 2.1 1.17 2.83l-1.41 1.41Zm8.48 0 1.41-1.41C18.55 14.1 19 13.1 19 12s-.45-2.1-1.17-2.83l-1.41-1.42C17.33 8.84 18 10.34 18 12s-.67 3.16-1.76 4.24ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7.07 7.07-1.41-1.41A7.96 7.96 0 0 0 20 12c0-2.21-.9-4.21-2.34-5.66l1.41-1.41A9.97 9.97 0 0 1 22 12c0 2.76-1.12 5.26-2.93 7.07ZM6.34 17.66l-1.41 1.41A9.97 9.97 0 0 1 2 12c0-2.76 1.12-5.26 2.93-7.07l1.41 1.41A7.96 7.96 0 0 0 4 12c0 2.21.9 4.21 2.34 5.66Z" />
    </svg>
  );
}

export function YouTubeCreateOutlineIcon({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm0 18.5c-4.69 0-8.5-3.81-8.5-8.5S7.31 3.5 12 3.5s8.5 3.81 8.5 8.5-3.81 8.5-8.5 8.5Zm.75-13.25h-1.5v4h-4v1.5h4v4h1.5v-4h4v-1.5h-4v-4Z" />
    </svg>
  );
}

export function YouTubeMoreHorizontalIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="18.5" cy="12" r="1.5" />
    </svg>
  );
}

export function YouTubePlayCountIcon({ className = 'w-3 h-3' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M5 3.2 12.5 8 5 12.8V3.2Z" strokeLinejoin="round" />
    </svg>
  );
}

export function YouTubeCommentIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H9.4L4.8 20.6A.5.5 0 0 1 4 20.2V5.5Z" />
      <path d="M8 8.5h8M8 12h5" />
    </svg>
  );
}

export function YouTubeBookmarkIcon({ className = 'w-5 h-5', filled = false }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

export function YouTubeHeartIcon({ className = 'w-6 h-6', filled = false }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20.3s-7.5-4.7-9.4-9.1C1.3 8.1 3.3 4.8 6.8 4.5c2-.2 3.8.8 5.2 2.5 1.4-1.7 3.2-2.7 5.2-2.5 3.5.3 5.5 3.6 4.2 6.7-1.9 4.4-9.4 9.1-9.4 9.1Z" />
    </svg>
  );
}
