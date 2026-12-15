import { memo, useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { formatDuration, getSourceLabel, resolveMediaUrl } from '../utils/format';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';

interface VideoThumbnailProps {
  src?: string;
  alt: string;
  durationSeconds?: number;
  isLive?: boolean;
  progressPct?: number;
  sourceType?: 'youtube' | 'own' | 'peertube' | 'archive' | 'wikimedia';
  aspectRatio?: 'video' | 'shorts';
  eager?: boolean;
  className?: string;
  roundedClassName?: string;
  showDuration?: boolean;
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
  return null;
}

export const VideoThumbnail = memo(function VideoThumbnail({
  src,
  alt,
  durationSeconds = 0,
  isLive = false,
  progressPct = 0,
  sourceType,
  aspectRatio = 'video',
  eager = false,
  className = '',
  roundedClassName = '',
  showDuration = true,
}: VideoThumbnailProps) {
  const [deviceSettings] = useDeviceSettings();
  const initialSrc = optimizeThumbnailUrl(resolveMediaUrl(src), deviceSettings.dataSaverEnabled);
  const [activeSrc, setActiveSrc] = useState(initialSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setActiveSrc(initialSrc);
    setFailed(false);
  }, [initialSrc]);

  const ratioCls = aspectRatio === 'shorts' ? 'aspect-[9/16]' : 'aspect-video';

  return (
    <div className={`relative w-full overflow-hidden bg-[#181818] ${ratioCls} ${roundedClassName} ${className}`}>
      {activeSrc && !failed ? (
        <img
          src={activeSrc}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding={eager ? 'sync' : 'async'}
          onError={() => {
            const nextFallback = getFallbackThumbUrl(activeSrc);
            if (nextFallback && nextFallback !== activeSrc) {
              setActiveSrc(nextFallback);
            } else {
              setFailed(true);
            }
          }}
          className="w-full h-full object-cover transition-transform duration-200 md:group-hover:scale-[1.02]"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-[#181818] text-[#888]">
          <Play className="w-8 h-8" />
        </div>
      )}

      {sourceType === 'own' && (
        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded text-[11px] font-medium bg-blue-600/90 text-white">
          {getSourceLabel(sourceType)}
        </span>
      )}

      {showDuration && (isLive || durationSeconds > 0) && (
        <span
          className={`absolute bottom-2 right-2 px-1.5 py-0.5 rounded-[4px] text-[12px] leading-[16px] font-medium tracking-[0.02em] ${
            isLive ? 'bg-[#cc0000]/95 text-white' : 'bg-black/80 text-white'
          }`}
        >
          {isLive ? 'LIVE' : formatDuration(durationSeconds)}
        </span>
      )}

      {progressPct > 0 && (
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/30">
          <div className="h-full yt-progress-gradient" style={{ width: `${progressPct}%` }} />
        </div>
      )}
    </div>
  );
});
