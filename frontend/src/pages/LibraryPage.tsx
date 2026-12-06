import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListVideo, Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { VideoCard } from '../components/VideoCard';
import { SaveToPlaylistModal } from '../components/SaveToPlaylistModal';
import type { VideoItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface LibraryPageProps {
  section: 'library' | 'history' | 'playlists' | 'playlist-detail' | 'your-videos' | 'watch-later' | 'liked';
}

export function LibraryPage({ section }: LibraryPageProps) {
  const { id = '' } = useParams();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [playlistVideo, setPlaylistVideo] = useState<VideoItem | null>(null);
  const [newPlTitle, setNewPlTitle] = useState('');

  const historyQ = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user) && (section === 'library' || section === 'history'),
  });

  const watchLaterQ = useQuery({
    queryKey: ['watch-later', user?.id],
    queryFn: api.getWatchLater,
    enabled: Boolean(user) && (section === 'library' || section === 'watch-later'),
  });

  const likedQ = useQuery({
    queryKey: ['liked', user?.id],
    queryFn: api.getLikedVideos,
    enabled: Boolean(user) && (section === 'library' || section === 'liked'),
  });

  const playlistsQ = useQuery({
    queryKey: ['user-playlists', user?.id],
    queryFn: api.getPlaylists,
    enabled: Boolean(user) && (section === 'library' || section === 'playlists'),
  });

  const myVideosQ = useQuery({
    queryKey: ['my-videos', user?.id],
    queryFn: api.getMyVideos,
    enabled: Boolean(user) && (section === 'library' || section === 'your-videos'),
  });

  const playlistDetailQ = useQuery({
    queryKey: ['playlist', id],
    queryFn: () => api.getPlaylist(id),
    enabled: section === 'playlist-detail' && Boolean(id),
  });

  const clearHistoryMutation = useMutation({
    mutationFn: api.clearHistory,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['history'] });
      showToast('Watch history cleared');
    },
  });

  const createPlaylistMutation = useMutation({
    mutationFn: (title: string) => api.createPlaylist({ title, isPublic: false }),
    onSuccess: () => {
      setNewPlTitle('');
      void qc.invalidateQueries({ queryKey: ['user-playlists'] });
      showToast('Playlist created');
    },
  });

  const removeItemMutation = useMutation({
    mutationFn: ({ playlistId, videoId }: { playlistId: string; videoId: string }) =>
      api.removeFromPlaylist(playlistId, videoId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['playlist', id] });
      showToast('Removed from playlist');
    },
  });

  if (!user && section !== 'playlist-detail') {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Enjoy your favorite videos</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in to access your watch history, Watch later, liked videos, uploads, and playlists.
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

  if (section === 'playlist-detail') {
    const pl = playlistDetailQ.data;
    if (playlistDetailQ.isLoading) return <div className="p-6 text-sm text-[#606060]">Loading playlist...</div>;
    if (!pl) return <div className="p-6 text-sm text-[#606060]">Playlist not found.</div>;
    return (
      <div className="px-4 sm:px-6 py-4 pb-12 max-w-6xl mx-auto">
        <div className="mb-6">
          <h1 className="text-2xl font-bold">{pl.title}</h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
            {pl.itemCount} videos {pl.description ? `• ${pl.description}` : ''}
          </p>
        </div>
        {!pl.items || pl.items.length === 0 ? (
          <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">This playlist has no videos yet.</div>
        ) : (
          <div className="flex flex-col gap-4">
            {pl.items.map((v) => (
              <div key={v.id} className="flex items-start gap-2">
                <div className="flex-1">
                  <VideoCard video={v} layout="row" />
                </div>
                {user && user.id === pl.userId && (
                  <button
                    type="button"
                    onClick={() => removeItemMutation.mutate({ playlistId: pl.id, videoId: v.id })}
                    className="p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] text-red-500"
                    title="Remove from playlist"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const renderGrid = (items: VideoItem[] | undefined, emptyText: string) => {
    if (!items || items.length === 0) {
      return <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-4">{emptyText}</div>;
    }
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-8">
        {items.map((v) => (
          <VideoCard key={v.id} video={v} onSaveToPlaylist={setPlaylistVideo} />
        ))}
      </div>
    );
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlTitle.trim()) return;
    createPlaylistMutation.mutate(newPlTitle.trim());
  };

  const continueWatching = (historyQ.data?.items || []).filter(
    (v) => (v.watchProgressSeconds || 0) > 0 && (v.durationSeconds === 0 || (v.watchProgressSeconds || 0) < v.durationSeconds - 5)
  );

  return (
    <div className="px-4 sm:px-6 py-4 pb-12 space-y-8">
      {section === 'library' && continueWatching.length > 0 && (
        <section>
          <h1 className="text-xl font-bold mb-4">Continue watching</h1>
          {renderGrid(continueWatching.slice(0, 4), '')}
        </section>
      )}

      {(section === 'library' || section === 'history') && (
        <section>
          <div className="flex items-center justify-between mb-4">
            <h1 className="text-xl font-bold">Watch history</h1>
            {(historyQ.data?.items.length || 0) > 0 && (
              <button
                type="button"
                onClick={() => clearHistoryMutation.mutate()}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
              >
                Clear watch history
              </button>
            )}
          </div>
          {renderGrid(
            section === 'library' ? historyQ.data?.items.slice(0, 4) : historyQ.data?.items,
            'Videos you watch appear here.'
          )}
        </section>
      )}

      {(section === 'library' || section === 'watch-later') && (
        <section>
          <h1 className="text-xl font-bold mb-4">Watch later</h1>
          {renderGrid(
            section === 'library' ? watchLaterQ.data?.items.slice(0, 4) : watchLaterQ.data?.items,
            'No videos saved to Watch later.'
          )}
        </section>
      )}

      {(section === 'library' || section === 'liked') && (
        <section>
          <h1 className="text-xl font-bold mb-4">Liked videos</h1>
          {renderGrid(
            section === 'library' ? likedQ.data?.items.slice(0, 4) : likedQ.data?.items,
            'Videos you like appear here.'
          )}
        </section>
      )}

      {(section === 'library' || section === 'your-videos') && (
        <section>
          <h1 className="text-xl font-bold mb-4">Your videos</h1>
          {renderGrid(myVideosQ.data?.items, 'You have not uploaded any videos to TubePlus yet.')}
        </section>
      )}

      {(section === 'library' || section === 'playlists') && (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h1 className="text-xl font-bold">Playlists</h1>
            <form onSubmit={handleCreatePlaylist} className="flex items-center gap-2">
              <input
                type="text"
                value={newPlTitle}
                onChange={(e) => setNewPlTitle(e.target.value)}
                placeholder="New playlist title..."
                className="px-3 py-1.5 rounded-full border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs outline-none"
              />
              <button
                type="submit"
                className="flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" /> Create
              </button>
            </form>
          </div>
          {!playlistsQ.data?.items.length ? (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">No playlists created yet.</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {playlistsQ.data.items.map((pl) => (
                <Link
                  key={pl.id}
                  to={`/playlists/${encodeURIComponent(pl.id)}`}
                  className="p-4 rounded-xl border border-[#e5e5e5] dark:border-[#303030] hover:bg-[#f9f9f9] dark:hover:bg-[#1e1e1e] flex items-center gap-3"
                >
                  <div className="w-12 h-12 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] flex items-center justify-center shrink-0">
                    <ListVideo className="w-6 h-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium truncate">{pl.title}</div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">{pl.itemCount} videos</div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      <SaveToPlaylistModal video={playlistVideo} onClose={() => setPlaylistVideo(null)} />
    </div>
  );
}
