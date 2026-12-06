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

const CATEGORIES = ['Education', 'Programming', 'Music', 'Gaming', 'Science', 'Documentary', 'Entertainment'];

export function UploadModal({ open, onClose }: UploadModalProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Programming');
  const [transcript, setTranscript] = useState('');
  const [isShort, setIsShort] = useState(false);
  const [uploading, setUploading] = useState(false);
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
    try {
      const fd = new FormData();
      fd.append('video', file);
      fd.append('title', title.trim() || file.name.replace(/\.[^.]+$/, ''));
      fd.append('description', description.trim());
      fd.append('category', category);
      fd.append('transcript', transcript.trim());
      fd.append('isShort', isShort ? 'true' : 'false');

      const created = await api.uploadMedia(fd);
      await qc.invalidateQueries({ queryKey: ['home'] });
      await qc.invalidateQueries({ queryKey: ['my-videos'] });
      showToast('Video uploaded! Processing HLS stream...');
      onClose();
      setFile(null);
      setTitle('');
      setDescription('');
      setTranscript('');
      navigate(`/watch/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-6 relative max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 p-1.5 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 className="text-xl font-bold mb-1">Upload to TubePlus Library</h2>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-4">
          Authorized media is validated, transcoded to adaptive HLS (when FFmpeg is available), and served ad-free.
        </p>

        {error && (
          <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#ccc] dark:border-[#444] rounded-xl p-6 cursor-pointer hover:bg-[#f9f9f9] dark:hover:bg-[#2a2a2a] transition-colors">
            <UploadCloud className="w-10 h-10 text-[#606060] dark:text-[#aaaaaa] mb-2" />
            <span className="text-sm font-medium">{file ? file.name : 'Select video file (MP4, WebM, MOV)'}</span>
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
                checked={isShort}
                onChange={(e) => setIsShort(e.target.checked)}
                className="w-4 h-4 accent-[#ff0000]"
              />
              <span>Publish as Short (vertical)</span>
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
              placeholder="Paste transcript or key lecture notes..."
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
              {uploading ? 'Uploading...' : 'Publish video'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
