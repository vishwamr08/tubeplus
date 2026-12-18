import { memo, useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { formatDuration, resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';
import { YouTubeLiveSignalIcon } from './YouTubeIcons';

interface VideoThumbnailProps {
  src?: string;
  alt: string;
  durationSeconds?: number;
  showDuration?: boolean;
  isLive?: boolean;
  progressPct?: number;
  aspectRatio?: 'video' | 'shorts';
  eager?: boolean;
  className?: string;
  roundedClassName?: string;
  children?: React.ReactNode;
}

function getFallbackThumbUrl(currentUrl: string): string | null {
  if (!currentUrl.includes('ytimg.com/vi/')) return null;
  if (/\/maxresdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
    return currentUrl.replace(/\/maxresdefault(\.[a-z]+)(\?.*)?$/i, '/hqdefault$1$2');
  }
  if (/\/sddefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
    return currentUrl.replace(/\/sddefault(\.[a-z]+)(\?.*)?$/i, '/hqdefault$1$2');
  }
  if (/\/hqdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
    return currentUrl.replace(/\/hqdefault(\.[a-z]+)(\?.*)?$/i, '/mqdefault$1$2');
  }
  if (/\/mqdefault(\.[a-z]+)(\?.*)?$/i.test(currentUrl)) {
    return currentUrl.replace(/\/mqdefault(\.[a-z]+)(\?.*)?$/i, '/default$1$2');
  }
  return null;
}

export const VideoThumbnail = memo(function VideoThumbnail({
  src,
  alt,
  durationSeconds = 0,
  showDuration = true,
  isLive = false,
  progressPct = 0,
  aspectRatio = 'video',
  eager = false,
  className = '',
  roundedClassName = 'rounded-none sm:rounded-xl',
  children,
}: VideoThumbnailProps) {
  const [deviceSettings] = useDeviceSettings();
  const initialSrc = optimizeThumbnailUrl(resolveMediaUrl(src), deviceSettings.dataSaverEnabled);
  const [activeSrc, setActiveSrc] = useState(initialSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setActiveSrc(initialSrc);
    setFailed(false);
  }, [initialSrc]);

  const ratioClass = aspectRatio === 'shorts' ? 'aspect-[9/16]' : 'aspect-video';
  const clampedProgress = Math.max(0, Math.min(100, progressPct));

  return (
    <div
      className={`relative w-full overflow-hidden bg-[#181818] select-none ${ratioClass} ${roundedClassName} ${className}`}
    >
      {activeSrc && !failed ? (
        <img
          src={activeSrc}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding={eager ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          onError={() => {
            const nextFallback = getFallbackThumbUrl(activeSrc);
            if (nextFallback && nextFallback !== activeSrc) {
              setActiveSrc(nextFallback);
            } else {
              setFailed(true);
            }
          }}
          className="w-full h-full object-cover"
        />
      ) : (
        <div
          aria-label={alt}
          className="w-full h-full flex items-center justify-center bg-[#202020] text-[#888888]"
        >
          <Film className="w-8 h-8 opacity-40" aria-hidden="true" />
        </div>
      )}

      {isLive ? (
        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#cc0000]/95 text-white text-[11px] font-semibold leading-4 tracking-wide uppercase">
          <YouTubeLiveSignalIcon className="w-3 h-3" />
          <span>LIVE</span>
        </span>
      ) : showDuration && durationSeconds > 0 ? (
        <span className="absolute bottom-2 right-2 px-1.5 py-[1px] rounded-[4px] bg-black/80 text-white text-[12px] font-medium leading-4 tabular-nums">
          {formatDuration(durationSeconds)}
        </span>
      ) : null}

      {clampedProgress > 0 && (
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/30">
          <div className="h-full bg-[#ff0033]" style={{ width: `${clampedProgress}%` }} />
        </div>
      )}

      {children}
    </div>
  );
});
