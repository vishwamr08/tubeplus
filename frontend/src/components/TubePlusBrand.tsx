import { useId } from 'react';
import { APP_NAME } from '../config/site';

/**
 * Original TubePlus geometric brand mark:
 * Deep teal-to-indigo squircle housing a stylized play triangle paired with a crisp plus (+) emblem.
 * Intentionally distinct from YouTube's red play rectangle and Google trademarks.
 */
export function TubePlusLogoMark({
  className = 'w-7 h-7',
  title,
}: {
  className?: string;
  title?: string;
}) {
  const gradId = useId();
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0EA5E9" />
          <stop offset="52%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#4F46E5" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${gradId})`} />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="15.25"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />
      {/* Stylized play chevron */}
      <path
        d="M19 20.5C19 18.6 21.1 17.4 22.7 18.4L40.2 29.1C41.7 30 41.7 32.2 40.2 33.1L22.7 43.8C21.1 44.8 19 43.6 19 41.7V20.5Z"
        fill="#FFFFFF"
      />
      {/* Crisp plus badge representing "Plus" discovery & personal library */}
      <circle cx="46" cy="18" r="9.5" fill="#0F172A" fillOpacity="0.88" />
      <path
        d="M46 13.5V22.5M41.5 18H50.5"
        stroke="#38BDF8"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TubePlusWordmark({
  className = '',
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      <TubePlusLogoMark className={compact ? 'w-6 h-6 shrink-0' : 'w-7 h-7 shrink-0'} />
      <span
        className={`${
          compact ? 'text-[17px]' : 'text-[19px]'
        } font-bold leading-none tracking-[-0.03em] text-[#0f0f0f] dark:text-white`}
      >
        Tube<span className="text-[#0284c7] dark:text-[#38bdf8]">Plus</span>
      </span>
      <span className="sr-only">{APP_NAME}</span>
    </span>
  );
}
