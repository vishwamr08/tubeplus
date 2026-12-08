import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Youtube } from 'lucide-react';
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

  const ytDetailsQuery = useQuery({
    queryKey: ['youtube-account-details', user?.id],
    queryFn: api.getYouTubeAccountDetails,
    enabled: Boolean(user),
  });

  if (!user) {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Don’t miss new videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in to see updates from your TubePlus subscriptions and connected YouTube account.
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
  const ytDetails = ytDetailsQuery.data;

  return (
    <div className="px-3 sm:px-6 py-4 pb-24 md:pb-12 space-y-8 sm:space-y-10">
      <section>
        <h1 className="text-xl font-bold mb-1">TubePlus Subscriptions</h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-4">
          Channels followed inside TubePlus (managed in TubePlus’s database).
        </p>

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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="animate-pulse space-y-3">
                <div className="w-full aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
                <div className="h-4 w-3/4 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
              </div>
            ))}
          </div>
        ) : videos.length === 0 ? (
          <div className="py-10 text-center text-[#606060] dark:text-[#aaaaaa] border border-dashed border-[#ccc] dark:border-[#303030] rounded-xl">
            No TubePlus subscription videos yet. Subscribe to creators while watching videos!
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
            {videos.map((v) => (
              <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} />
            ))}
          </div>
        )}
      </section>

      {/* Separate Read-Only YouTube Subscriptions Section */}
      {ytDetails?.connected && (
        <section className="pt-6 border-t border-[#e5e5e5] dark:border-[#303030]">
          <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Youtube className="w-5 h-5 text-[#ff0000]" />
              <span>Connected YouTube Account Subscriptions (Read-Only)</span>
            </h2>
            <Link to="/profile" className="text-xs text-blue-500 hover:underline">
              Manage YouTube Connection
            </Link>
          </div>
          <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-4">
            Retrieved from your linked YouTube account with `youtube.readonly` scope. TubePlus does not modify your actual YouTube subscriptions.
          </p>

          {ytDetails.permissionNotes && ytDetails.permissionNotes.length > 0 && (
            <div className="mb-4 rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-600 dark:text-amber-300">
              {ytDetails.permissionNotes.join(' ')}
            </div>
          )}

          {ytDetails.subscriptions.length === 0 ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">
              No YouTube subscriptions returned by the API.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {ytDetails.subscriptions.map((ch) => (
                <div
                  key={ch.id}
                  className="p-3.5 rounded-xl border border-[#e5e5e5] dark:border-[#303030] flex items-center gap-3"
                >
                  {ch.avatarUrl ? (
                    <img src={ch.avatarUrl} alt={ch.name} className="w-11 h-11 rounded-full object-cover shrink-0" />
                  ) : (
                    <div className="w-11 h-11 rounded-full bg-[#ff0000] text-white font-bold flex items-center justify-center shrink-0">
                      {ch.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <Link to={`/channel/${encodeURIComponent(ch.id)}`} className="font-medium text-sm truncate block hover:underline">
                      {ch.name}
                    </Link>
                    <a
                      href={`https://www.youtube.com/channel/${encodeURIComponent(ch.sourceId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#606060] dark:text-[#aaaaaa] hover:text-blue-500"
                    >
                      <span>YouTube Channel</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
