import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { resolveMediaUrl } from '../utils/format';

export function SubscriptionsPage() {
  const { user, openAuthModal } = useAuth();
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);

  const subsQuery = useQuery({
    queryKey: ['subscriptions', user?.id],
    queryFn: api.getSubscriptions,
    enabled: Boolean(user),
  });

  if (!user) {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Don’t miss new videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in to see updates from your favorite TubePlus, PeerTube, and YouTube channels.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
        >
          Sign in
        </button>
      </div>
    );
  }

  const channels = subsQuery.data?.channels || [];
  const videos = subsQuery.data?.videos || [];

  return (
    <div className="px-4 sm:px-6 py-4 pb-12">
      <h1 className="text-xl font-bold mb-4">Subscriptions</h1>

      {channels.length > 0 && (
        <div className="flex gap-4 overflow-x-auto pb-4 mb-6 border-b border-[#e5e5e5] dark:border-[#303030]">
          {channels.map((ch) => (
            <Link
              key={ch.id}
              to={`/channel/${encodeURIComponent(ch.id)}`}
              className="flex flex-col items-center gap-1.5 w-20 shrink-0"
            >
              {ch.avatarUrl ? (
                <img
                  src={resolveMediaUrl(ch.avatarUrl)}
                  alt={ch.name}
                  className="w-14 h-14 rounded-full object-cover bg-[#272727]"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#3ea6ff] text-white font-bold flex items-center justify-center">
                  {ch.name.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="text-xs text-center truncate w-full">{ch.name}</span>
            </Link>
          ))}
        </div>
      )}

      {subsQuery.isLoading ? (
        <div className="text-sm text-[#606060]">Loading subscriptions...</div>
      ) : videos.length === 0 ? (
        <div className="py-12 text-center text-[#606060] dark:text-[#aaaaaa]">
          No subscription videos yet. Subscribe to channels while watching videos!
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
          {videos.map((v) => (
            <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} />
          ))}
        </div>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
