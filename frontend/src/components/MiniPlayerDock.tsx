import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Maximize2, X } from 'lucide-react';
import type HlsType from 'hls.js';
import { useMiniPlayer } from '../context/MiniPlayerContext';
import { resolveMediaUrl } from '../utils/format';

export function MiniPlayerDock() {
  const { miniVideo, miniTime, closeMiniPlayer } = useMiniPlayer();
  const videoRef = useRef<HTMLVideoElement>(null);
  const miniId = useId();

  useEffect(() => {
    const onOtherPlayer = (e: Event) => {
      const custom = e as CustomEvent<{ id?: string }>;
      if (custom.detail?.id && custom.detail.id !== miniId && videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
    };
    window.addEventListener('tubeplus-active-player', onOtherPlayer);
    return () => window.removeEventListener('tubeplus-active-player', onOtherPlayer);
  }, [miniId]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !miniVideo || miniVideo.sourceType === 'youtube') return;

    const hlsUrl = resolveMediaUrl(miniVideo.hlsUrl);
    const directUrl = resolveMediaUrl(miniVideo.streamUrl || miniVideo.mp4Url);
    let hls: HlsType | null = null;
    let cancelled = false;

    if (hlsUrl) {
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled || !el) return;
        if (Hls.isSupported()) {
          hls = new Hls();
          hls.loadSource(hlsUrl);
          hls.attachMedia(el);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (miniTime > 0) el.currentTime = miniTime;
            void el.play().catch(() => {});
          });
        } else if (directUrl) {
          el.src = directUrl;
        }
      });
    } else if (directUrl) {
      el.src = directUrl;
      el.addEventListener(
        'loadedmetadata',
        () => {
          if (miniTime > 0) el.currentTime = miniTime;
          void el.play().catch(() => {});
        },
        { once: true }
      );
    }

    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [miniVideo, miniTime]);

  if (!miniVideo || miniVideo.sourceType === 'youtube') return null;

  return (
    <div className="fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))] inset-x-3 md:inset-x-auto md:bottom-4 md:right-4 z-50 md:w-80 rounded-xl overflow-hidden bg-[#181818] text-white shadow-2xl border border-white/10">
      <div className="relative aspect-video bg-black">
        <video
          ref={videoRef}
          controls
          playsInline
          onPlay={() =>
            window.dispatchEvent(new CustomEvent('tubeplus-active-player', { detail: { id: miniId } }))
          }
          className="w-full h-full object-contain"
        />
        <div className="absolute top-2 right-2 flex gap-1">
          <Link
            to={`/watch/${encodeURIComponent(miniVideo.id)}`}
            onClick={closeMiniPlayer}
            className="p-1.5 rounded-full bg-black/70 hover:bg-black text-white"
            title="Expand player"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </Link>
          <button
            type="button"
            onClick={closeMiniPlayer}
            className="p-1.5 rounded-full bg-black/70 hover:bg-black text-white"
            title="Close miniplayer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="px-3 py-2">
        <div className="text-xs font-medium truncate">{miniVideo.title}</div>
        <div className="text-[11px] text-[#aaaaaa] truncate">{miniVideo.channelName}</div>
      </div>
    </div>
  );
}
