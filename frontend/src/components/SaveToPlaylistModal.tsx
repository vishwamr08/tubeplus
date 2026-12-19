import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { api } from '../api/client';
import type { VideoItem } from '../types';
import { useToast } from '../context/ToastContext';

interface SaveToPlaylistModalProps {
  video: VideoItem | null;
  onClose: () => void;
}

export function SaveToPlaylistModal({ video, onClose }: SaveToPlaylistModalProps) {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const playlistsQuery = useQuery({
    queryKey: ['user-playlists'],
    queryFn: api.getPlaylists,
    enabled: Boolean(video),
  });

  const addMutation = useMutation({
    mutationFn: ({ playlistId, videoId }: { playlistId: string; videoId: string }) =>
      api.addToPlaylist(playlistId, videoId, video || undefined),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['user-playlists'] });
      showToast('Added to playlist');
      onClose();
    },
    onError: () => showToast('Could not add to playlist'),
  });

  const createMutation = useMutation({
    mutationFn: (title: string) => api.createPlaylist({ title, isPublic: false }),
    onSuccess: async (pl) => {
      if (video) {
        await api.addToPlaylist(pl.id, video.id, video);
      }
      await qc.invalidateQueries({ queryKey: ['user-playlists'] });
      setNewTitle('');
      setCreating(false);
      showToast(`Saved to "${pl.title}"`);
      onClose();
    },
    onError: () => showToast('Failed to create playlist'),
  });

  if (!video) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    createMutation.mutate(newTitle.trim());
  };

  const modal = (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="w-full max-w-sm rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] relative max-h-[85dvh] overflow-y-auto">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-medium text-base">Save video to...</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col gap-1 max-h-56 overflow-y-auto mb-3">
          {playlistsQuery.isLoading && <div className="text-sm text-[#606060] py-3">Loading playlists...</div>}
          {playlistsQuery.data?.items.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => addMutation.mutate({ playlistId: pl.id, videoId: video.id })}
              className="flex items-center justify-between px-3 py-2 rounded-lg text-sm hover:bg-[#f2f2f2] dark:hover:bg-[#303030] text-left"
            >
              <span className="truncate font-medium">{pl.title}</span>
              <span className="text-xs text-[#606060] dark:text-[#aaaaaa]">{pl.itemCount} videos</span>
            </button>
          ))}
          {!playlistsQuery.isLoading && playlistsQuery.data?.items.length === 0 && (
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa] py-2">No playlists yet.</div>
          )}
        </div>

        {creating ? (
          <form onSubmit={handleCreate} className="flex flex-col gap-2 pt-2 border-t border-[#e5e5e5] dark:border-[#3f3f3f]">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Enter playlist name..."
              className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-3 py-1.5 rounded-full text-xs hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="px-4 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium"
              >
                Create
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#303030] border-t border-[#e5e5e5] dark:border-[#3f3f3f]"
          >
            <Plus className="w-4 h-4" />
            <span>Create new playlist</span>
          </button>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modal, document.body);
  }
  return modal;
}
