import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Image as ImageIcon, UploadCloud, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useToast } from '../context/ToastContext';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORIES = ['Technology', 'Education', 'Programming', 'Music', 'Gaming', 'Science', 'Entertainment', 'Sports', 'News'];
const ALLOWED_VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.mkv'];
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const ALLOWED_THUMB_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_THUMB_BYTES = 5 * 1024 * 1024;

export function UploadModal({ open, onClose }: UploadModalProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [thumbFile, setThumbFile] = useState<File | null>(null);
  const [thumbPreview, setThumbPreview] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Programming');
  const [transcript, setTranscript] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [processingNote, setProcessingNote] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!thumbFile) {
      setThumbPreview('');
      return;
    }
    const url = URL.createObjectURL(thumbFile);
    setThumbPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [thumbFile]);

  if (!open) return null;

  const validateVideoFile = (chosen: File | null): string | null => {
    if (!chosen) return null;
    const name = chosen.name.toLowerCase();
    if (!ALLOWED_VIDEO_EXTS.some((ext) => name.endsWith(ext))) {
      return 'Unsupported file format. Please choose an MP4, WebM, MOV, or MKV video.';
    }
    if (chosen.size <= 0) {
      return 'Selected video file is empty.';
    }
    if (chosen.size > MAX_VIDEO_BYTES) {
      return 'Video exceeds the 250 MB maximum upload size.';
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a video file (MP4, WebM, MOV, or MKV).');
      return;
    }
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    if (!title.trim()) {
      setError('Please enter a video title.');
      return;
    }
    setError('');
    setUploading(true);
    setProcessingNote('Uploading video...');
    setProgress(0);
    try {
      const fd = new FormData();
      fd.append('video', file);
      if (thumbFile) {
        fd.append('thumbnail', thumbFile);
      }
      fd.append('title', title.trim());
      fd.append('description', description.trim());
      fd.append('category', category);
      fd.append('transcript', transcript.trim());
      fd.append('isPublic', isPublic ? 'true' : 'false');

      const created = await api.uploadMediaWithProgress(fd, (pct) => {
        setProgress(pct);
        if (pct >= 100) {
          setProcessingNote('Finalizing upload & starting HLS processing...');
        }
      });
      await qc.invalidateQueries({ queryKey: ['creator-dashboard'] });
      await qc.invalidateQueries({ queryKey: ['my-videos'] });
      showToast('Video uploaded! Processing adaptive HLS stream...');
      onClose();
      setFile(null);
      setThumbFile(null);
      setTitle('');
      setDescription('');
      setTranscript('');
      setProgress(0);
      setProcessingNote('');
      navigate(`/watch/${encodeURIComponent(created.id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed or was interrupted');
      setProcessingNote('');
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
                const err = validateVideoFile(chosen);
                if (err) {
                  setError(err);
                  setFile(null);
                  return;
                }
                setError('');
                setFile(chosen);
                if (chosen && !title) {
                  setTitle(chosen.name.replace(/\.[^.]+$/, ''));
                }
              }}
            />
          </label>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
              Custom Thumbnail (optional — JPEG, PNG, WebP, max 5 MB)
            </label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#444] text-xs font-medium cursor-pointer hover:bg-[#f2f2f2] dark:hover:bg-[#2a2a2a]">
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span>{thumbFile ? 'Change thumbnail' : 'Choose thumbnail'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  className="hidden"
                  onChange={(e) => {
                    const chosen = e.target.files?.[0] || null;
                    if (!chosen) return;
                    if (!ALLOWED_THUMB_TYPES.includes(chosen.type)) {
                      setError('Thumbnail must be a JPEG, PNG, or WebP image.');
                      return;
                    }
                    if (chosen.size > MAX_THUMB_BYTES) {
                      setError('Thumbnail must be 5 MB or smaller.');
                      return;
                    }
                    setError('');
                    setThumbFile(chosen);
                  }}
                />
              </label>
              {thumbPreview && (
                <div className="relative w-24 aspect-video rounded-md overflow-hidden bg-black shrink-0">
                  <img src={thumbPreview} alt="Thumbnail preview" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setThumbFile(null)}
                    aria-label="Remove thumbnail"
                    className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              {!thumbPreview && (
                <span className="text-[11px] text-[#888]">Auto-generated from video if omitted</span>
              )}
            </div>
          </div>

          {uploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
                <span>{processingNote || 'Uploading video...'}</span>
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
