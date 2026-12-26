import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Clock, Download, HardDrive, ListPlus, Loader2, Pause, Play, ShieldCheck, Trash2, X } from 'lucide-react';
import type { VideoItem } from '../types';
import { decodeHtmlEntities, formatBytes, resolveMediaUrl } from '../utils/format';
import {
  cancelAuthorizedDownload,
  deleteAuthorizedDownload,
  getAvailableDownloadQualities,
  getDownloadStorageUsage,
  pauseAuthorizedDownload,
  saveOfflineDownloadToDevice,
  startAuthorizedDownload,
  useDownloads,
} from '../utils/downloads';
import { useDeviceSettings } from '../utils/settings';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface DownloadModalProps {
  video: VideoItem | null;
  onClose: () => void;
  onSaveToWatchLater?: () => void;
  onSaveToPlaylist?: () => void;
}

export function DownloadModal({ video, onClose, onSaveToWatchLater, onSaveToPlaylist }: DownloadModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [settings] = useDeviceSettings();
  const downloads = useDownloads(user?.id);
  const [qualities, setQualities] = useState<Array<{ label: string; quality: string; url: string; mimeType?: string; fileSizeBytes?: number }>>([]);
  const [blockedReason, setBlockedReason] = useState<string>('');
  const [selectedQuality, setSelectedQuality] = useState<string>('');
  const [loadingQualities, setLoadingQualities] = useState(false);
  const [starting, setStarting] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloadSuccess, setDownloadSuccess] = useState('');
  const [remainingBytes, setRemainingBytes] = useState<number | null>(null);

  const existing = video ? downloads.find((d) => d.videoId === video.id) : undefined;
  const directUrl = video ? resolveMediaUrl(video.streamUrl || video.mp4Url) : '';
  const isCandidate = Boolean(video && (video.downloadable || video.sourceType === 'own') && video.sourceType !== 'youtube');

  useEffect(() => {
    if (!video) return;
    setQualities([]);
    setSelectedQuality('');
    setBlockedReason('');
    setDownloadError('');
    setDownloadSuccess('');
    void getDownloadStorageUsage(user?.id).then((st) => setRemainingBytes(st.availableBytes));
    if (!isCandidate) {
      setBlockedReason(
        'Offline downloads are only supported for TubePlus Creator uploads and explicitly authorized media in compliance with content licensing terms.'
      );
      return;
    }
    setLoadingQualities(true);
    void getAvailableDownloadQualities(video)
      .then((res) => {
        if (!res.downloadable || res.options.length === 0) {
          setQualities([]);
          setBlockedReason(res.reason || 'This video does not have an authorized downloadable source.');
          return;
        }
        setBlockedReason('');
        setQualities(res.options);
        const preferred = res.options.find((o) => o.label.toLowerCase().includes(settings.downloadQuality));
        setSelectedQuality(preferred?.label || res.options[0]?.label || 'Original Quality');
      })
      .catch((err) => {
        setQualities([]);
        setBlockedReason(err instanceof Error ? err.message : 'Unable to check download availability right now.');
      })
      .finally(() => setLoadingQualities(false));
  }, [video?.id, isCandidate, settings.downloadQuality, user?.id]);

  if (!video) return null;

  const handleStart = async () => {
    const matchPaused =
      existing?.status === 'paused'
        ? qualities.find((q) => q.quality === existing.quality || q.label === existing.quality)
        : undefined;
    const selectedOption = qualities.find((q) => q.label === selectedQuality || q.quality === selectedQuality);
    const fallbackUrl = existing?.status === 'paused' ? existing.downloadUrl : directUrl;
    const target =
      matchPaused ||
      selectedOption ||
      qualities[0] ||
      (fallbackUrl
        ? {
            label: existing?.quality || 'Original Quality',
            quality: existing?.quality || 'original',
            url: fallbackUrl,
          }
        : null);
    setDownloadError('');
    setDownloadSuccess('');
    setStarting(true);
    try {
      const res = await startAuthorizedDownload(video, target?.quality || target?.label || 'original', target?.url || '', user?.id || 'guest');
      if (res.status === 'completed') {
        const okMsg = res.filename ? `Downloaded "${res.filename}"` : 'Download complete';
        setDownloadSuccess(okMsg);
        showToast(okMsg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start download';
      setDownloadError(msg);
      showToast(msg);
    } finally {
      setStarting(false);
    }
  };

  const canDownload = isCandidate && qualities.length > 0 && !blockedReason;

  const modal = (
    <div className="fixed inset-0 z-[120] isolate [transform:translateZ(0)] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] relative max-h-[90dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
          aria-label="Close download dialog"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2.5 pr-10 mb-3">
          <div className="w-9 h-9 rounded-full bg-[#ff0000]/15 text-[#ff0000] flex items-center justify-center shrink-0">
            <Download className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold">Download Video</h2>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">{decodeHtmlEntities(video.title)}</p>
          </div>
        </div>

        {!canDownload && !loadingQualities && !existing ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#f8f8f8] dark:bg-[#181818] border border-[#e5e5e5] dark:border-[#303030] p-4 space-y-2 text-sm">
              <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                Offline download unavailable for this video
              </div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
                {blockedReason}
              </p>
              <Link
                to="/your-videos"
                onClick={onClose}
                className="inline-block text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
              >
                Upload &amp; download your own MP4/WebM in Your videos →
              </Link>
            </div>

            <div className="flex flex-col gap-2">
              {onSaveToWatchLater && (
                <button
                  type="button"
                  onClick={() => {
                    onSaveToWatchLater();
                    onClose();
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
                >
                  <Clock className="w-4 h-4" />
                  <span>Save to Watch Later instead</span>
                </button>
              )}
              {onSaveToPlaylist && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSaveToPlaylist();
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
                >
                  <ListPlus className="w-4 h-4" />
                  <span>Add to TubePlus Playlist</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Authorized TubePlus media — plays offline in Library → Downloads.</span>
              </div>
            </div>

            {remainingBytes !== null && (
              <div className="flex items-center gap-1.5 text-xs text-[#606060] dark:text-[#aaaaaa]">
                <HardDrive className="w-3.5 h-3.5" />
                <span>Remaining device storage: {formatBytes(remainingBytes)}</span>
              </div>
            )}

            {existing ? (
              <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold capitalize">{existing.status}</span>
                  <span className="tabular-nums">
                    {existing.progress}%
                    {existing.totalBytes > 0
                      ? ` • ${formatBytes(existing.bytesDownloaded)} / ${formatBytes(existing.totalBytes)}`
                      : existing.bytesDownloaded > 0
                      ? ` • ${formatBytes(existing.bytesDownloaded)}`
                      : ''}
                    {existing.status === 'downloading' && existing.speedBytesPerSec
                      ? ` • ${formatBytes(existing.speedBytesPerSec)}/s`
                      : ''}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#e5e5e5] dark:bg-[#333] overflow-hidden">
                  <div
                    className={`h-full transition-all ${existing.status === 'failed' ? 'bg-red-500' : 'bg-[#ff0000]'}`}
                    style={{ width: `${Math.max(4, existing.progress)}%` }}
                  />
                </div>
                {(existing.error || downloadError) && (
                  <p className="text-xs text-red-500 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{existing.error || downloadError}</span>
                  </p>
                )}
                {downloadSuccess && existing.status === 'completed' && !existing.error && (
                  <p className="text-xs text-emerald-500 font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{downloadSuccess}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {existing.status === 'downloading' && (
                    <button
                      type="button"
                      onClick={() => void pauseAuthorizedDownload(video.id, user?.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}
                  {existing.status === 'queued' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#065fd4] dark:text-[#3ea6ff] font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      <span>Queued — starts automatically when a slot opens</span>
                    </span>
                  )}
                  {(existing.status === 'paused' || existing.status === 'failed') && (
                    <button
                      type="button"
                      disabled={starting}
                      onClick={() => void handleStart()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#ff0033] text-white text-xs font-medium disabled:opacity-60"
                    >
                      {starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{starting ? 'Retrying...' : existing.status === 'paused' ? 'Resume' : 'Retry'}</span>
                    </button>
                  )}
                  {(existing.status === 'downloading' || existing.status === 'queued' || existing.status === 'paused') && (
                    <button
                      type="button"
                      onClick={async () => {
                        await cancelAuthorizedDownload(video.id, user?.id);
                        showToast('Download cancelled');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}
                  {existing.status === 'completed' && (
                    <>
                      <span className="inline-flex items-center gap-1.5 text-xs text-emerald-500 font-medium">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{existing.offlineCached === false ? `Synced (${existing.quality})` : `Saved offline (${existing.quality})`}</span>
                      </span>
                      {existing.offlineCached === false && canDownload && (
                        <button
                          type="button"
                          disabled={starting}
                          onClick={() => void handleStart()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#065fd4] text-white text-xs font-medium disabled:opacity-60"
                        >
                          {starting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          <span>{starting ? 'Downloading...' : 'Save for offline'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void saveOfflineDownloadToDevice(video.id, user?.id).then((ok) => {
                          if (ok) showToast(existing.filename ? `Saved "${existing.filename}"` : 'Saved to device');
                          else showToast('File could not be saved again');
                        })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Save file</span>
                      </button>
                      <Link
                        to={`/watch/${encodeURIComponent(video.id)}?offline=1`}
                        onClick={onClose}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#0f0f0f] dark:bg-white text-white dark:text-[#0f0f0f] text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Play Offline</span>
                      </Link>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteAuthorizedDownload(video.id, user?.id);
                      showToast('Download deleted');
                    }}
                    className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-red-500/10 text-red-500 text-xs font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <div className="text-sm font-bold text-[#0f0f0f] dark:text-[#f1f1f1] mb-2">
                    Download quality
                  </div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mb-2">
                    Authorized offline media resolution{qualities.length > 1 ? 's' : ''}
                  </div>
                  {loadingQualities ? (
                    <div className="text-xs text-[#888]">Inspecting available source resolutions...</div>
                  ) : (
                    <div className="space-y-1.5">
                      {qualities.map((q) => (
                        <label
                          key={q.label}
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border cursor-pointer text-sm transition-colors ${
                            selectedQuality === q.label
                              ? 'border-[#065fd4] dark:border-[#3ea6ff] bg-[#065fd4]/10 dark:bg-[#3ea6ff]/10'
                              : 'border-[#e5e5e5] dark:border-[#303030]'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              name="dl-quality"
                              checked={selectedQuality === q.label}
                              onChange={() => setSelectedQuality(q.label)}
                              className="accent-[#065fd4] dark:accent-[#3ea6ff]"
                            />
                            <span>{q.label}</span>
                          </div>
                          {q.fileSizeBytes ? (
                            <span className="text-xs text-[#606060] dark:text-[#aaaaaa] tabular-nums">
                              {formatBytes(q.fileSizeBytes)}
                            </span>
                          ) : null}
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 py-2.5 px-4 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loadingQualities || qualities.length === 0 || starting}
                    onClick={() => void handleStart()}
                    className="flex-1 py-2.5 px-4 rounded-full bg-[#065fd4] dark:bg-[#3ea6ff] text-white dark:text-[#0f0f0f] disabled:opacity-50 text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    <span>{starting ? 'Downloading...' : 'Download'}</span>
                  </button>
                </div>
                {downloadError && (
                  <div className="mt-2 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-500 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{downloadError}</span>
                  </div>
                )}
                {downloadSuccess && !downloadError && (
                  <div className="mt-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-500 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{downloadSuccess}</span>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modal, document.body);
  }
  return modal;
}
