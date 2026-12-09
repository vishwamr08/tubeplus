import { memo } from 'react';
import { Play } from 'lucide-react';
import { formatRelativeTime, formatViews } from '../utils/format';

interface VideoMetadataProps {
  channelName: string;
  channelHandle?: string;
  viewsCount: number;
  publishedAt: string;
  compact?: boolean;
  showPlayIcon?: boolean;
  onChannelClick?: () => void;
}

export const VideoMetadata = memo(function VideoMetadata({
  channelName,
  channelHandle,
  viewsCount,
  publishedAt,
  compact = false,
  showPlayIcon = true,
}: VideoMetadataProps) {
  const displayHandle = channelHandle?.trim() || channelName;
  const rel = formatRelativeTime(publishedAt);

  return (
    <div className="min-w-0">
      <div className="text-[12px] sm:text-[13px] text-[#606060] dark:text-[#aaaaaa] truncate leading-tight">
        {displayHandle}
      </div>
      <div
        className={`text-[12px] text-[#606060] dark:text-[#aaaaaa] flex items-center gap-1 mt-0.5 truncate leading-tight ${
          compact ? 'text-[11px]' : ''
        }`}
      >
        {showPlayIcon && <Play className="w-3 h-3 shrink-0 opacity-80" />}
        <span>{formatViews(viewsCount).replace(/ views?$/, '')}</span>
        {rel && (
          <>
            <span>•</span>
            <span>{rel}</span>
          </>
        )}
      </div>
    </div>
  );
});
