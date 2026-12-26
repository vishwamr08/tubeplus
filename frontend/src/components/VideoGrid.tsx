import { memo } from 'react';
import type { VideoItem } from '../types';
import { VideoCard } from './VideoCard';

interface VideoGridProps {
  videos: VideoItem[];
  showReason?: boolean;
  onSaveToPlaylist?: (video: VideoItem) => void;
  onDownload?: (video: VideoItem) => void;
  onNotInterested?: (video: VideoItem) => void;
  onDontRecommendChannel?: (video: VideoItem) => void;
}

export const VideoGrid = memo(function VideoGrid({
  videos,
  showReason = false,
  onSaveToPlaylist,
  onDownload,
  onNotInterested,
  onDontRecommendChannel,
}: VideoGridProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1440px]:grid-cols-4 gap-0 sm:gap-x-4 sm:gap-y-10">
      {videos.map((v, idx) => (
        <VideoCard
          key={v.id}
          video={v}
          eager={idx < 4}
          showReason={showReason}
          onSaveToPlaylist={onSaveToPlaylist}
          onDownload={onDownload}
          onNotInterested={onNotInterested}
          onDontRecommendChannel={onDontRecommendChannel}
        />
      ))}
    </div>
  );
});
