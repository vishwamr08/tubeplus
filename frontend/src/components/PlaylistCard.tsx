import { memo } from 'react';
import { Link } from 'react-router-dom';
import { ListVideo, MoreHorizontal } from 'lucide-react';
import type { Playlist } from '../types';
import { decodeHtmlEntities, resolveMediaUrl } from '../utils/format';

interface PlaylistCardProps {
  playlist: Playlist;
  layout?: 'grid' | 'row';
}

export const PlaylistCard = memo(function PlaylistCard({ playlist, layout = 'grid' }: PlaylistCardProps) {
  const to = `/playlists/${encodeURIComponent(playlist.id)}`;
  const decodedTitle = decodeHtmlEntities(playlist.title);
  const hasKnownCount = playlist.itemCount > 0 || !playlist.id.startsWith('ytpl_');

  if (layout === 'row') {
    return (
      <Link
        to={to}
        className="flex items-center gap-3.5 p-1.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors group"
      >
        <div className="relative w-32 sm:w-36 shrink-0 pt-1">
          <div className="mx-2 h-1 rounded-t bg-[#383838]" />
          <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
            {playlist.thumbnailUrl ? (
              <img
                src={resolveMediaUrl(playlist.thumbnailUrl)}
                alt={decodedTitle}
                loading="lazy"
                className="w-full h-full object-cover"
              />
            ) : (
              <ListVideo className="w-6 h-6 text-[#aaaaaa]" />
            )}
            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-semibold inline-flex items-center gap-1">
              <ListVideo className="w-3 h-3" />
              <span>{hasKnownCount ? playlist.itemCount : 'Playlist'}</span>
            </span>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold line-clamp-2 text-[#0f0f0f] dark:text-[#f1f1f1]">
            {decodedTitle}
          </div>
          <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 truncate">
            {playlist.isPublic ? 'Public' : 'Private'}
            {hasKnownCount
              ? ` • ${playlist.itemCount} ${playlist.itemCount === 1 ? 'video' : 'videos'}`
              : ' • YouTube playlist'}
          </div>
        </div>
        <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
      </Link>
    );
  }

  return (
    <Link
      to={to}
      className="group block rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-3 hover:bg-[#ececec] dark:hover:bg-[#222222] transition-colors"
    >
      <div className="pt-1 mb-2.5">
        <div className="mx-3 h-1 rounded-t bg-black/15 dark:bg-white/15" />
        <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
          {playlist.thumbnailUrl ? (
            <img
              src={resolveMediaUrl(playlist.thumbnailUrl)}
              alt={decodedTitle}
              loading="lazy"
              className="w-full h-full object-cover"
            />
          ) : (
            <ListVideo className="w-8 h-8 text-[#aaaaaa]" />
          )}
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[11px] font-semibold inline-flex items-center gap-1">
            <ListVideo className="w-3 h-3" />
            <span>
              {hasKnownCount
                ? `${playlist.itemCount} ${playlist.itemCount === 1 ? 'video' : 'videos'}`
                : 'Playlist'}
            </span>
          </span>
        </div>
      </div>
      <div className="font-semibold text-sm line-clamp-1 text-[#0f0f0f] dark:text-[#f1f1f1]">
        {decodedTitle}
      </div>
      <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
        {playlist.isPublic ? 'Public playlist' : 'Private playlist'}
      </div>
    </Link>
  );
});
