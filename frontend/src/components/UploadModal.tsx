import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UploadCloud, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES = ['Technology', 'Education', 'Programming', 'Music', 'Gaming', 'Science', 'Entertainment', 'Sports', 'News'];

export function UploadModal({ open, onClose }: UploadModalProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Programming');
  const [transcript, setTranscript] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a video file (MP4, WebM, MOV, or MKV).');
      return;
    }
    setError('');
    setUploading(true);
    setProgress(0);
    try {
      const fd = new FormData();
      fd.append('video', file);
      fd.append('title', title.trim() || file.name.replace(/\.[^.]+$/, ''));
      fd.append('description', description.trim());
      fd.append('category', category);
      fd.append('transcript', transcript.trim());
      fd.append('isPublic', isPublic ? 'true' : 'false');

      const created = await api.uploadMediaWithProgress(fd, (pct) => setProgress(pct));
      await qc.invalidateQueries({ queryKey: ['creator-dashboard'] });
      await qc.invalidateQueries({ queryKey: ['my-videos'] });
      showToast('Video uploaded! Processing adaptive HLS stream...');
      onClose();
      setFile(null);
      setTitle('');
      setDescription('');
      setTranscript('');
      setProgress(0);
      navigate(`/watch/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed or was interrupted');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="w-full max-w-xl rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-5 sm:p-6 pb-safe relative max-h-[92dvh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 className="text-xl font-bold mb-1">Upload to TubePlus Creator Studio</h2>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-4">
          Authorized uploads are stored separately from YouTube discovery, processed via FFmpeg/HLS, and managed in Your Videos.
        </p>

        {error && (
          <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#ccc] dark:border-[#444] rounded-xl p-6 cursor-pointer hover:bg-[#f9f9f9] dark:hover:bg-[#2a2a2a] transition-colors">
            <UploadCloud className="w-10 h-10 text-[#606060] dark:text-[#aaaaaa] mb-2" />
            <span className="text-sm font-medium">{file ? file.name : 'Select video file (MP4, WebM, MOV, MKV)'}</span>
            <span className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
              {file ? `${(file.size / (1024 * 1024)).toFixed(2)} MB` : 'Max size configured by server (default 250 MB)'}
            </span>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv"
              className="hidden"
              onChange={(e) => {
                const chosen = e.target.files?.[0] || null;
                setFile(chosen);
                if (chosen && !title) {
                  setTitle(chosen.name.replace(/\.[^.]+$/, ''));
                }
              }}
            />
          </label>

          {uploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
                <span>Uploading video...</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#e5e5e5] dark:bg-[#303030] overflow-hidden">
                <div className="h-full bg-[#065fd4] transition-all duration-150" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add a title that describes your video"
              className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-white dark:bg-[#212121] text-sm outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2.5 self-end pb-2 cursor-pointer text-sm">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="w-4 h-4 accent-[#065fd4]"
              />
              <span>Public visibility</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tell viewers about your video"
              className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">
              Authorized Transcript (optional, enables AI Video Summary)
            </label>
            <textarea
              rows={2}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Paste transcript or key notes..."
              className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full text-sm font-medium hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading}
              className="px-5 py-2 rounded-full bg-[#065fd4] hover:bg-[#0553ba] text-white text-sm font-medium disabled:opacity-60"
            >
              {uploading ? `Uploading (${progress}%)...` : 'Publish video'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
