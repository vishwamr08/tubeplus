import { memo, useEffect, useState } from 'react';
import { resolveMediaUrl } from '../utils/format';

interface ChannelAvatarProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isLive?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ChannelAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-xl',
  xl: 'w-20 h-20 sm:w-28 sm:h-28 text-2xl sm:text-3xl',
};

export const ChannelAvatar = memo(function ChannelAvatar({
  src,
  name,
  size = 'sm',
  isLive = false,
  className = '',
}: ChannelAvatarProps) {
  const [failed, setFailed] = useState(false);
  const resolved = resolveMediaUrl(src);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);
  const initial = (name || 'T').trim().charAt(0).toUpperCase();
  const sizeCls = SIZE_CLASSES[size];

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${sizeCls} rounded-full overflow-hidden flex items-center justify-center font-semibold select-none ${
          isLive ? 'ring-2 ring-[#ff0033] ring-offset-2 ring-offset-[var(--tp-bg)]' : ''
        } ${resolved && !failed ? 'bg-[#272727]' : 'bg-[#3ea6ff] text-white'}`}
      >
        {resolved && !failed ? (
          <img
            src={resolved}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{initial}</span>
        )}
      </div>
      {isLive && (
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-1 py-[1px] rounded bg-[#ff0033] text-white text-[9px] font-bold tracking-wide leading-none uppercase shadow">
          LIVE
        </span>
      )}
    </div>
  );
});
