import { memo } from 'react';
import type { VideoItem } from '../types';
import { VideoCard } from './VideoCard';

interface VideoGridProps {
  videos: VideoItem[];
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
  columns?: 3 | 4;
  keyPrefix?: string;
}

export const VideoGrid = memo(function VideoGrid({
  videos,
  onSaveToPlaylist,
  onDownload,
  columns = 4,
  keyPrefix = '',
}: VideoGridProps) {
  const gridCols =
    columns === 4
      ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1440px]:grid-cols-4 gap-x-0 sm:gap-x-4 gap-y-2 sm:gap-y-8'
      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-0 sm:gap-x-4 gap-y-2 sm:gap-y-8';

  return (
    <div className={gridCols}>
      {videos.map((video, idx) => (
        <VideoCard
          key={keyPrefix ? `${keyPrefix}-${video.id}` : video.id}
          video={video}
          eager={idx < 4}
          onSaveToPlaylist={onSaveToPlaylist}
          onDownload={onDownload}
        />
      ))}
    </div>
  );
});
