import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Share2, ThumbsUp } from 'lucide-react';
import { api } from '../api/client';
import { formatViews, resolveMediaUrl } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function ShortsPage() {
  const [searchParams] = useSearchParams();
  const requestedId = searchParams.get('v');
  const qc = useQueryClient();
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();
  const [index, setIndex] = useState(0);

  const shortsQuery = useQuery({
    queryKey: ['shorts'],
    queryFn: () => api.getHome({ shorts: true, limit: 20 }),
  });

  const items = shortsQuery.data?.items || [];

  useEffect(() => {
    if (requestedId && items.length > 0) {
      const found = items.findIndex((i) => i.id === requestedId);
      if (found >= 0) setIndex(found);
    }
  }, [requestedId, items.length]);

  const current = items[index];

  const likeMutation = useMutation({
    mutationFn: (id: string) => api.toggleLike(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['shorts'] }),
  });

  const goPrev = () => setIndex((i) => Math.max(0, i - 1));
  const goNext = () => setIndex((i) => Math.min(items.length - 1, i + 1));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'j') goNext();
      if (e.key === 'ArrowUp' || e.key === 'k') goPrev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items.length]);

  if (shortsQuery.isLoading) {
    return (
      <div className="h-[calc(100vh-4rem)] flex items-center justify-center">
        <div className="w-[340px] h-[600px] rounded-2xl bg-[#e5e5e5] dark:bg-[#272727] animate-pulse" />
      </div>
    );
  }

  if (!current) {
    return (
      <div className="py-20 text-center text-[#606060] dark:text-[#aaaaaa]">
        No short-form videos available right now. Upload a vertical video marked as Short or check back soon.
      </div>
    );
  }

  const directSrc = resolveMediaUrl(current.streamUrl || current.mp4Url);
  const embedSrc = resolveMediaUrl(current.embedUrl);

  return (
    <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center gap-6 px-4 py-4">
      <div className="relative w-full max-w-[380px] aspect-[9/16] max-h-[82vh] rounded-2xl overflow-hidden bg-black shadow-2xl">
        {current.sourceType === 'youtube' ? (
          <iframe
            src={`https://www.youtube.com/embed/${encodeURIComponent(current.sourceId.replace(/^yt_/, ''))}?autoplay=1&loop=1&playlist=${encodeURIComponent(current.sourceId.replace(/^yt_/, ''))}`}
            title={current.title}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            className="w-full h-full border-0"
          />
        ) : !directSrc && current.sourceType === 'peertube' && embedSrc ? (
          <iframe
            src={embedSrc}
            title={current.title}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            className="w-full h-full border-0"
          />
        ) : (
          <video
            key={current.id}
            src={directSrc}
            poster={resolveMediaUrl(current.thumbnailUrl)}
            controls
            autoPlay
            loop
            playsInline
            className="w-full h-full object-cover"
          />
        )}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent p-4 text-white">
          <Link
            to={`/channel/${encodeURIComponent(current.channelId)}`}
            className="pointer-events-auto inline-flex items-center gap-2 mb-2"
          >
            <div className="w-8 h-8 rounded-full bg-[#ff0000] flex items-center justify-center text-xs font-bold">
              {current.channelName.charAt(0).toUpperCase()}
            </div>
            <span className="text-sm font-medium">{current.channelName}</span>
          </Link>
          <p className="text-sm font-medium line-clamp-2">{current.title}</p>
          <p className="text-xs text-white/75 mt-1">{formatViews(current.viewsCount)}</p>
        </div>
      </div>

      {/* Right Rail Controls */}
      <div className="flex flex-col items-center gap-4">
        <button
          type="button"
          onClick={() => {
            if (!user) {
              openAuthModal();
              return;
            }
            likeMutation.mutate(current.id);
          }}
          className="flex flex-col items-center gap-1"
        >
          <span
            className={`p-3 rounded-full ${
              current.likedByMe
                ? 'bg-blue-600 text-white'
                : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
            }`}
          >
            <ThumbsUp className="w-5 h-5" />
          </span>
          <span className="text-xs">{current.likesCount}</span>
        </button>

        <button
          type="button"
          onClick={async () => {
            const url = `${window.location.origin}/shorts?v=${encodeURIComponent(current.id)}`;
            await navigator.clipboard.writeText(url);
            showToast('Short link copied');
          }}
          className="flex flex-col items-center gap-1"
        >
          <span className="p-3 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]">
            <Share2 className="w-5 h-5" />
          </span>
          <span className="text-xs">Share</span>
        </button>

        <div className="flex flex-col gap-2 pt-4">
          <button
            type="button"
            disabled={index === 0}
            onClick={goPrev}
            className="p-3 rounded-full bg-[#f2f2f2] dark:bg-[#272727] disabled:opacity-30"
            aria-label="Previous Short"
          >
            <ChevronUp className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={index >= items.length - 1}
            onClick={goNext}
            className="p-3 rounded-full bg-[#f2f2f2] dark:bg-[#272727] disabled:opacity-30"
            aria-label="Next Short"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
