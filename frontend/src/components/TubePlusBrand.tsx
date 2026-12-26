import { APP_NAME } from '../config/site';

/**
 * Recognizable YouTube-style red play-button TubePlus brand mark:
 * crisp red rounded rectangle (#FF0033) with a centered white play triangle.
 */
export function TubePlusLogoMark({
  className = 'w-[30px] h-[21px]',
  title,
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 32 22"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect x="0" y="0" width="32" height="22" rx="6" fill="#FF0033" />
      <path d="M13 6.2L21.5 11L13 15.8V6.2Z" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * Square TubePlus app icon variant (for splash screen, favicons, OAuth/modal square slots).
 */
export function TubePlusAppIcon({
  className = 'w-10 h-10',
  title,
}: {
  className?: string;
  title?: string;
}) {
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
      <rect width="64" height="64" rx="14" fill="#0F0F0F" />
      <rect x="6" y="13.5" width="52" height="37" rx="10.5" fill="#FF0033" />
      <path d="M27 24L41.5 32L27 40V24Z" fill="#FFFFFF" />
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
    <span className={`inline-flex items-center gap-1.5 select-none ${className}`}>
      <TubePlusLogoMark
        className={compact ? 'w-[26px] h-[18px] shrink-0' : 'w-[30px] h-[21px] shrink-0'}
      />
      <span
        className={`${
          compact ? 'text-[18px]' : 'text-[20px]'
        } font-bold leading-none tracking-[-0.04em] text-[#0f0f0f] dark:text-white`}
        style={{ fontFamily: "'Roboto Condensed', 'Roboto', Arial, sans-serif" }}
      >
        {APP_NAME}
      </span>
    </span>
  );
}
