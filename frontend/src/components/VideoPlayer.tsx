import { forwardRef, memo, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import {
  AlertCircle,
  Captions,
  Download,
  ExternalLink,
  Gauge,
  Loader2,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Settings,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { formatDuration, resolveMediaUrl } from '../utils/format';
import { classifyPlaybackStatus, compatibilityCategoryLabel } from '../utils/playbackCompatibility';
import { TubePlusAudioEngine } from '../audio/AudioEngine';
import { useMediaDiagnostics } from '../context/MediaDiagnosticsContext';
import {
  enterNativePiP,
  isNativeApp,
  openExternalUrl,
  openNativeMedia3Player,
  setNativePiPState,
} from '../native/capacitor';
import { optimizeThumbnailUrl, useDeviceSettings } from '../utils/settings';

export function extractYouTubeVideoID(video: VideoItem): string {
  const candidates = [video.sourceId, video.embedUrl, video.sourceUrl, video.id].filter(Boolean) as string[];
  for (const raw of candidates) {
    const trimmed = raw.trim().replace(/^yt_/, '');
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
      return trimmed;
    }
    try {
      const u = new URL(trimmed);
      const vParam = u.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const parts = u.pathname.split('/').filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === 'embed' || p === 'shorts' || p === 'live');
      if (embedIdx >= 0 && parts[embedIdx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[embedIdx + 1])) {
        return parts[embedIdx + 1];
      }
      if (u.hostname.includes('youtu.be') && parts[0] && /^[a-zA-Z0-9_-]{11}$/.test(parts[0])) {
        return parts[0];
      }
    } catch {
      // not a URL; check next candidate
    }
  }
  return video.sourceId?.trim().replace(/^yt_/, '') || '';
}

function isSameOriginMedia(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('blob:')) return true;
  try {
    return new URL(url, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function describeYouTubeAvailabilityReason(status?: string): string | null {
  switch (status) {
    case 'embed_disabled':
      return 'Embedding is disabled by the YouTube video owner for external sites.';
    case 'private':
      return 'This YouTube video is private and cannot be played externally.';
    case 'age_restricted':
      return 'This YouTube video is age-restricted and can only be watched on YouTube.';
    case 'region_restricted':
      return 'This YouTube video is restricted in this region.';
    default:
      return null;
  }
}

export function describeYouTubeError(code: number): string {
  switch (code) {
    case 2:
      return 'Invalid YouTube video ID or playback parameter.';
    case 5:
      return 'The YouTube HTML5 player encountered a playback error. Check your connection and try again.';
    case 100:
      return 'This YouTube video is unavailable (removed, deleted, or private).';
    case 101:
    case 150:
      return 'Embedding is disabled by the YouTube video owner for external sites.';
    case 153:
      return 'YouTube embedded playback requires an eligible referrer/client configuration.';
    default:
      return `This YouTube video is unavailable or restricted (code ${code}).`;
  }
}

export interface PlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  setMuted: (mute: boolean) => void;
  isMuted: () => boolean;
  getCurrentTime: () => number;
  isPaused: () => boolean;
}

interface VideoPlayerProps {
  video: VideoItem;
  offlineSrc?: string | null;
  initialTimeSeconds?: number;
  variant?: 'default' | 'shorts';
  onProgress?: (seconds: number, duration: number) => void;
  onPlayStateChange?: (playing: boolean, currentTimeSeconds: number) => void;
  onSeeked?: (currentTimeSeconds: number) => void;
  onMinimize?: (currentTimeSeconds: number) => void;
  onNext?: () => void;
  onPrevious?: () => void;
  hasNext?: boolean;
  hasPrevious?: boolean;
  autoplayEnabled?: boolean;
  onToggleAutoplay?: (next: boolean) => void;
  syncLockedByGuest?: boolean;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          width?: string | number;
          height?: string | number;
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      ready?: (cb: () => void) => void;
      PlayerState?: { PLAYING: number; PAUSED: number; ENDED: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  mute?: () => void;
  unMute?: () => void;
  isMuted?: () => boolean;
  setVolume?: (volume: number) => void;
  getVolume?: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getIframe?: () => HTMLIFrameElement;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  setPlaybackQuality?: (quality: string) => void;
  loadModule?: (module: string) => void;
  unloadModule?: (module: string) => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  destroy: () => void;
}

export const VideoPlayer = memo(forwardRef<PlayerHandle, VideoPlayerProps>(function VideoPlayer(
  {
    video,
    offlineSrc = null,
    initialTimeSeconds = 0,
    variant = 'default',
    onProgress,
    onPlayStateChange,
    onSeeked,
    onMinimize,
    onNext,
    onPrevious,
    hasNext = false,
    hasPrevious = false,
    autoplayEnabled = true,
    onToggleAutoplay,
  },
  ref
) {
  const [deviceSettings] = useDeviceSettings();
  const playerInstanceId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const ytWrapperRef = useRef<HTMLDivElement>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const audioEngineRef = useRef<TubePlusAudioEngine | null>(null);
  const suppressSyncEmitRef = useRef(false);
  const latestTimeRef = useRef(initialTimeSeconds || 0);
  const lockedSourcesRef = useRef<{ key: string; hls: string; direct: string }>({ key: '', hls: '', direct: '' });

  const { dsp, setDsp, resetDsp, setSnapshot } = useMediaDiagnostics();

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialTimeSeconds);
  const [duration, setDuration] = useState(video.durationSeconds || 0);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [qualities, setQualities] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1);
  const [showSettings, setShowSettings] = useState(false);
  const [showDsp, setShowDsp] = useState(false);

  const [ytErrorMsg, setYtErrorMsg] = useState<string | null>(null);
  const [ytErrorCode, setYtErrorCode] = useState<number | undefined>(undefined);
  const [ytPermanentError, setYtPermanentError] = useState(false);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytFallbackIframe, setYtFallbackIframe] = useState(false);
  const [ytRetryKey, setYtRetryKey] = useState(0);
  const [ytQualities, setYtQualities] = useState<string[]>([]);
  const [ytQuality, setYtQuality] = useState<string>('default');
  const [ytCaptionsOn, setYtCaptionsOn] = useState<boolean>(false);
  const [ytMenuOpen, setYtMenuOpen] = useState<boolean>(false);

  const [isOffline, setIsOffline] = useState<boolean>(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [audioTracks, setAudioTracks] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(0);
  const [forceNoCors, setForceNoCors] = useState(false);
  const [preferDirect, setPreferDirect] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [outputDeviceLabel, setOutputDeviceLabel] = useState<string>('Unavailable');

  const isYouTube = !offlineSrc && video.sourceType === 'youtube';
  const ytVideoId = isYouTube ? extractYouTubeVideoID(video) : '';
  const sourceLockKey = `${video.id}::${offlineSrc || ''}::${preferDirect ? 'direct' : 'hls'}`;
  const rawHls = offlineSrc || preferDirect ? '' : resolveMediaUrl(video.hlsUrl);
  const rawDirect = offlineSrc || resolveMediaUrl(video.streamUrl || video.mp4Url);
  if (lockedSourcesRef.current.key !== sourceLockKey) {
    lockedSourcesRef.current = { key: sourceLockKey, hls: rawHls, direct: rawDirect };
  }
  const hlsSrc = lockedSourcesRef.current.hls;
  const directSrc = lockedSourcesRef.current.direct;
  const captionsSrc = resolveMediaUrl(video.captionsUrl);
  const useCorsAnonymous = !offlineSrc && !forceNoCors && isSameOriginMedia(hlsSrc || directSrc);

  const announceActivePlayer = () => {
    window.dispatchEvent(new CustomEvent('tubeplus-active-player', { detail: { id: playerInstanceId } }));
  };

  useEffect(() => {
    const onOtherPlayer = (e: Event) => {
      const custom = e as CustomEvent<{ id?: string }>;
      if (!custom.detail?.id || custom.detail.id === playerInstanceId) return;
      suppressSyncEmitRef.current = true;
      if (isYouTube) {
        try {
          ytPlayerRef.current?.pauseVideo();
        } catch {
          // ignore
        }
      } else if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      window.setTimeout(() => {
        suppressSyncEmitRef.current = false;
      }, 200);
    };
    window.addEventListener('tubeplus-active-player', onOtherPlayer);
    return () => window.removeEventListener('tubeplus-active-player', onOtherPlayer);
  }, [playerInstanceId, isYouTube]);

  useImperativeHandle(ref, () => ({
    play: () => {
      suppressSyncEmitRef.current = true;
      if (isYouTube) {
        ytPlayerRef.current?.playVideo();
      } else {
        void Promise.resolve(videoRef.current?.play()).catch(() => {});
      }
      window.setTimeout(() => {
        suppressSyncEmitRef.current = false;
      }, 250);
    },
    pause: () => {
      suppressSyncEmitRef.current = true;
      if (isYouTube) {
        ytPlayerRef.current?.pauseVideo();
      } else {
        videoRef.current?.pause();
      }
      window.setTimeout(() => {
        suppressSyncEmitRef.current = false;
      }, 250);
    },
    seekTo: (seconds: number) => {
      suppressSyncEmitRef.current = true;
      if (isYouTube) {
        ytPlayerRef.current?.seekTo(seconds, true);
      } else if (videoRef.current) {
        videoRef.current.currentTime = seconds;
      }
      setCurrentTime(seconds);
      window.setTimeout(() => {
        suppressSyncEmitRef.current = false;
      }, 300);
    },
    setPlaybackRate: (rate: number) => {
      setPlaybackRateState(rate);
      if (isYouTube) {
        ytPlayerRef.current?.setPlaybackRate(rate);
      } else if (videoRef.current) {
        videoRef.current.playbackRate = rate;
      }
    },
    setMuted: (mute: boolean) => {
      setMuted(mute);
      if (isYouTube) {
        if (mute) ytPlayerRef.current?.mute?.();
        else ytPlayerRef.current?.unMute?.();
      } else if (videoRef.current) {
        videoRef.current.muted = mute;
      }
    },
    isMuted: () => {
      if (isYouTube) return ytPlayerRef.current?.isMuted?.() ?? muted;
      return videoRef.current?.muted ?? muted;
    },
    getCurrentTime: () => {
      if (isYouTube) return ytPlayerRef.current?.getCurrentTime() || 0;
      return videoRef.current?.currentTime || 0;
    },
    isPaused: () => {
      if (isYouTube) return (ytPlayerRef.current?.getPlayerState() ?? 2) !== 1;
      return videoRef.current?.paused ?? true;
    },
  }));

  // Enumerate audio output device label if exposed by browser
  useEffect(() => {
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devs) => {
          const out = devs.find((d) => d.kind === 'audiooutput' && d.label);
          if (out?.label) setOutputDeviceLabel(out.label);
        })
        .catch(() => {});
    }
  }, []);

  // Sync native Android PiP eligibility state
  useEffect(() => {
    const activeSupportedPlayback = playing && !ytErrorMsg && !mediaError && (!isYouTube || Boolean(ytVideoId));
    const aspectWidth = variant === 'shorts' ? 9 : 16;
    const aspectHeight = variant === 'shorts' ? 16 : 9;
    void setNativePiPState({
      enabled: deviceSettings.pipEnabled,
      playing: activeSupportedPlayback,
      aspectWidth,
      aspectHeight,
    });
    return () => {
      void setNativePiPState({ enabled: deviceSettings.pipEnabled, playing: false });
    };
  }, [deviceSettings.pipEnabled, playing, ytErrorMsg, mediaError, isYouTube, ytVideoId, variant]);

  // Reset state whenever video changes
  useEffect(() => {
    const blockedReason = isYouTube ? describeYouTubeAvailabilityReason(video.availabilityStatus) : null;
    const permanentlyBlocked = Boolean(blockedReason);
    setForceNoCors(false);
    setPreferDirect(false);
    setMediaError(null);
    setMediaLoading(!isYouTube);
    setAudioTracks([]);
    setSelectedAudioTrack(0);
    setYtPermanentError(permanentlyBlocked);
    setYtErrorMsg(blockedReason);
    setYtErrorCode(undefined);
    setYtFallbackIframe(false);
    setYtQualities([]);
    setYtQuality('default');
    setYtMenuOpen(false);
    setPlaying(false);
    latestTimeRef.current = initialTimeSeconds || 0;
    setCurrentTime(initialTimeSeconds || 0);
    setDuration(video.durationSeconds || 0);
  }, [video.id, isYouTube, video.availabilityStatus]);

  // Network offline / online auto-recovery
  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      if (isYouTube && ytErrorMsg && !ytPermanentError) {
        setYtErrorMsg(null);
        setYtErrorCode(undefined);
        setYtRetryKey((k) => k + 1);
      } else if (!isYouTube && hlsRef.current) {
        setMediaError(null);
        setMediaLoading(true);
        hlsRef.current.startLoad();
      } else if (!isYouTube && mediaError) {
        setMediaError(null);
        setRetryCount((c) => c + 1);
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [isYouTube, ytErrorMsg, ytPermanentError, mediaError]);

  // Official YouTube IFrame Player API integration
  useEffect(() => {
    if (!isYouTube) return;
    if (!ytVideoId) {
      setYtLoading(false);
      setYtPermanentError(true);
      setYtErrorMsg('Missing or invalid YouTube video ID.');
      return;
    }
    const preBlockedReason = describeYouTubeAvailabilityReason(video.availabilityStatus);
    if (preBlockedReason) {
      setYtLoading(false);
      setYtPermanentError(true);
      setYtErrorMsg(preBlockedReason);
      return;
    }
    if (!ytContainerRef.current) return;

    setYtErrorMsg(null);
    setYtFallbackIframe(false);
    setYtLoading(true);

    let destroyed = false;
    let progressTimer: number | undefined;
    let readyPoll: number | undefined;
    let loadTimeout: number | undefined;

    const initPlayer = () => {
      if (destroyed || !ytContainerRef.current || !window.YT?.Player || ytPlayerRef.current) return;
      window.clearInterval(readyPoll);
      window.clearTimeout(loadTimeout);
      ytContainerRef.current.innerHTML = '';
      const hostEl = document.createElement('div');
      hostEl.className = 'w-full h-full';
      ytContainerRef.current.appendChild(hostEl);

      ytPlayerRef.current = new window.YT.Player(hostEl, {
        width: '100%',
        height: '100%',
        videoId: ytVideoId,
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          fs: 1,
          controls: 1,
          rel: 0,
          enablejsapi: 1,
          start: Math.floor(initialTimeSeconds || 0),
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            if (destroyed) return;
            setYtLoading(false);
            const iframe = e.target.getIframe?.();
            if (iframe) {
              iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
              iframe.setAttribute('allowfullscreen', 'true');
              iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
              iframe.className = 'w-full h-full border-0';
            }
            const d = e.target.getDuration();
            if (d > 0) setDuration(d);
            try {
              const lvls = e.target.getAvailableQualityLevels?.() || [];
              if (lvls.length > 0) setYtQualities(lvls);
              if (deviceSettings.dataSaverEnabled && lvls.includes('medium')) {
                e.target.setPlaybackQuality?.('medium');
                setYtQuality('medium');
              } else if (deviceSettings.defaultQuality && deviceSettings.defaultQuality !== 'auto') {
                const mapQ: Record<string, string> = { '1080p': 'hd1080', '720p': 'hd720', '480p': 'large', '360p': 'medium' };
                const targetYtQ = mapQ[deviceSettings.defaultQuality];
                if (targetYtQ && lvls.includes(targetYtQ)) {
                  e.target.setPlaybackQuality?.(targetYtQ);
                  setYtQuality(targetYtQ);
                } else {
                  const q = e.target.getPlaybackQuality?.();
                  if (q) setYtQuality(q);
                }
              } else {
                const q = e.target.getPlaybackQuality?.();
                if (q) setYtQuality(q);
              }
            } catch {
              // ignore if unavailable
            }
            if (e.target.isMuted?.()) setMuted(true);
            if (typeof e.target.getVolume === 'function') {
              setVolume((e.target.getVolume() || 100) / 100);
            }
            let tick = 0;
            progressTimer = window.setInterval(() => {
              if (destroyed || !ytPlayerRef.current) return;
              try {
                const cur = ytPlayerRef.current.getCurrentTime();
                const dur = ytPlayerRef.current.getDuration() || video.durationSeconds;
                latestTimeRef.current = cur;
                setCurrentTime(cur);
                if (dur > 0) setDuration(dur);
                tick += 1;
                if (tick % 5 === 0) {
                  onProgress?.(cur, dur);
                }
              } catch {
                // ignore destroyed iframe reads
              }
            }, 1000);
          },
          onStateChange: (e) => {
            const cur = e.target.getCurrentTime();
            latestTimeRef.current = cur;
            try {
              const lvls = e.target.getAvailableQualityLevels?.() || [];
              if (lvls.length > 0) setYtQualities(lvls);
            } catch {
              // ignore
            }
            if (e.data === 1) {
              announceActivePlayer();
              setPlaying(true);
              setYtLoading(false);
              if (!suppressSyncEmitRef.current) onPlayStateChange?.(true, cur);
            } else if (e.data === 2) {
              setPlaying(false);
              if (!suppressSyncEmitRef.current) onPlayStateChange?.(false, cur);
            } else if (e.data === 0 && autoplayEnabled && onNext) {
              onNext();
            }
          },
          onError: (e) => {
            setYtLoading(false);
            setYtErrorCode(e.data);
            if (e.data === 2 || e.data === 100 || e.data === 101 || e.data === 150) {
              setYtPermanentError(true);
            }
            setYtErrorMsg(describeYouTubeError(e.data));
          },
        },
      });
    };

    if (window.YT?.Player) {
      initPlayer();
    } else if (window.YT?.ready) {
      window.YT.ready(initPlayer);
    } else {
      const existing = document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]');
      if (!existing) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        tag.async = true;
        tag.onerror = () => {
          if (!destroyed) {
            setYtLoading(false);
            setYtFallbackIframe(true);
          }
        };
        document.head.appendChild(tag);
      }
      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevCallback?.();
        initPlayer();
      };
      readyPoll = window.setInterval(() => {
        if (window.YT?.Player) initPlayer();
      }, 250);
      loadTimeout = window.setTimeout(() => {
        if (!destroyed && !ytPlayerRef.current) {
          window.clearInterval(readyPoll);
          setYtLoading(false);
          setYtFallbackIframe(true);
        }
      }, 8000);
    }

    setSnapshot({
      videoId: video.id,
      title: video.title,
      sourceType: video.sourceType,
      playbackMethod: 'Official YouTube IFrame Player API',
      updatedAt: new Date().toISOString(),
      audio: {
        source: 'YouTube IFrame (cross-origin managed)',
        codec: 'Unavailable',
        bitrate: 'Unavailable',
        sampleRate: 'Unavailable',
        channels: 'Unavailable',
        decoder: 'YouTube IFrame Sandbox',
        pcmFormat: 'Unavailable',
        resampler: 'Unavailable',
        dspConfig: 'Unavailable (controlled by YouTube IFrame)',
        bufferStatus: 'Unavailable',
        outputDevice: outputDeviceLabel,
      },
      video: {
        source: `YouTube (${ytVideoId})`,
        container: 'Unavailable',
        codec: 'Unavailable',
        resolution: 'Unavailable',
        frameRate: 'Unavailable',
        bitrate: 'Unavailable',
        selectedQuality: 'Auto (YouTube Player)',
        bufferHealth: 'Unavailable',
        droppedFrames: 'Unavailable',
        decoder: 'YouTube IFrame Sandbox',
      },
    });

    return () => {
      destroyed = true;
      window.clearInterval(progressTimer);
      window.clearInterval(readyPoll);
      window.clearTimeout(loadTimeout);
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore cleanup error
      }
      ytPlayerRef.current = null;
    };
  }, [isYouTube, ytVideoId, ytRetryKey, video.availabilityStatus]);

  // TubePlus-Native HTML5 + HLS.js Player (strictly for sourceType === 'own')
  useEffect(() => {
    if (isYouTube) return;
    const el = videoRef.current;
    if (!el) return;

    hlsRef.current?.destroy();
    hlsRef.current = null;
    setQualities([]);
    setSelectedQuality(-1);
    setMediaError(null);

    if (!hlsSrc && !directSrc) {
      setMediaLoading(false);
      setMediaError('No playable stream URL returned for this uploaded video.');
      return;
    }

    setMediaLoading(true);

    if (useCorsAnonymous) {
      if (!audioEngineRef.current) {
        audioEngineRef.current = new TubePlusAudioEngine();
      }
      audioEngineRef.current.attach(el, dsp);
    } else {
      audioEngineRef.current?.detach();
    }

    const applyInitialSeek = () => {
      setMediaLoading(false);
      const targetSec = latestTimeRef.current > 1 ? latestTimeRef.current : initialTimeSeconds;
      if (targetSec > 1 && el.duration && targetSec < el.duration - 2) {
        el.currentTime = targetSec;
      }
    };

    let cancelled = false;
    if (hlsSrc) {
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled) return;
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxMaxBufferLength: deviceSettings.dataSaverEnabled ? 15 : 30,
          });
          hlsRef.current = hls;
          hls.loadSource(hlsSrc);
          hls.attachMedia(el);
          hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
            const levels = data.levels.map((lvl, idx) => ({
              index: idx,
              label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
            }));
            setQualities(levels);
            const targetHeight = deviceSettings.dataSaverEnabled
              ? 360
              : deviceSettings.defaultQuality !== 'auto'
              ? parseInt(deviceSettings.defaultQuality, 10)
              : 0;
            if (targetHeight > 0 && data.levels.length > 0) {
              let bestIdx = 0;
              let bestDiff = Infinity;
              data.levels.forEach((lvl, idx) => {
                const h = lvl.height || 0;
                const diff = Math.abs(h - targetHeight);
                if (h <= targetHeight && diff < bestDiff) {
                  bestDiff = diff;
                  bestIdx = idx;
                }
              });
              hls.currentLevel = bestIdx;
              setSelectedQuality(bestIdx);
            }
            applyInitialSeek();
            void Promise.resolve(el.play()).catch(() => {});
          });
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
            const tracks = (data.audioTracks || []).map((tr, idx) => ({
              index: idx,
              label: tr.name || tr.lang || `Audio ${idx + 1}`,
            }));
            setAudioTracks(tracks);
            setSelectedAudioTrack(hls.audioTrack >= 0 ? hls.audioTrack : 0);
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            hls.destroy();
            hlsRef.current = null;
            if (directSrc && !preferDirect) {
              setForceNoCors(true);
              setPreferDirect(true);
              return;
            }
            setMediaLoading(false);
            setMediaError('Adaptive stream failed to load.');
          });
        } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
          el.src = hlsSrc;
          el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
          void Promise.resolve(el.play()).catch(() => {});
        } else if (directSrc) {
          el.src = directSrc;
          el.load();
          el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
          void Promise.resolve(el.play()).catch(() => {});
        }
      });
    } else if (directSrc) {
      el.src = directSrc;
      el.load();
      el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
      void Promise.resolve(el.play()).catch(() => {});
    }

    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [isYouTube, hlsSrc, directSrc, useCorsAnonymous, preferDirect, retryCount, video.id]);

  // Sync Web Audio DSP updates
  useEffect(() => {
    audioEngineRef.current?.applySettings(dsp);
  }, [dsp]);

  useEffect(() => {
    return () => {
      audioEngineRef.current?.detach();
      audioEngineRef.current = null;
    };
  }, []);

  // Runtime Media Diagnostics for TubePlus-native HTML5/HLS uploads
  useEffect(() => {
    if (isYouTube) return;
    const emit = () => {
      const el = videoRef.current;
      if (!el) return;
      const meta = video.mediaMetadata;
      const audioTelem = audioEngineRef.current?.getTelemetry(dsp);

      let bufferSec = 0;
      if (el.buffered && el.buffered.length > 0) {
        const end = el.buffered.end(el.buffered.length - 1);
        bufferSec = Math.max(0, end - el.currentTime);
      }
      const qStats = typeof el.getVideoPlaybackQuality === 'function' ? el.getVideoPlaybackQuality() : null;
      const dropped = qStats ? `${qStats.droppedVideoFrames} / ${qStats.totalVideoFrames}` : 'Unavailable';

      const w = el.videoWidth || meta?.width || 0;
      const h = el.videoHeight || meta?.height || 0;
      const resStr = w > 0 && h > 0 ? `${w}x${h}` : 'Unavailable';

      const activeLevel =
        hlsRef.current && hlsRef.current.currentLevel >= 0
          ? qualities.find((q) => q.index === hlsRef.current?.currentLevel)?.label || 'Auto'
          : qualities.length > 0
          ? 'Auto'
          : h > 0
          ? `${h}p (Direct)`
          : 'Unavailable';

      setSnapshot({
        videoId: video.id,
        title: video.title,
        sourceType: video.sourceType,
        playbackMethod: hlsSrc ? 'HLS.js Adaptive Streaming' : 'HTML5 Direct Media',
        updatedAt: new Date().toISOString(),
        audio: {
          source: 'TubePlus Creator Upload',
          codec: meta?.audioCodec ? meta.audioCodec.toUpperCase() : 'Unavailable',
          bitrate: meta?.bitrateKbps ? `${meta.bitrateKbps} kbps (Container)` : 'Unavailable',
          sampleRate: audioTelem?.sampleRate
            ? `${audioTelem.sampleRate} Hz`
            : meta?.sampleRate
            ? `${meta.sampleRate} Hz`
            : 'Unavailable',
          channels: audioTelem?.channelCount
            ? `${audioTelem.channelCount} ch`
            : meta?.channels
            ? `${meta.channels} ch`
            : 'Unavailable',
          decoder: hlsSrc ? 'MSE / Browser Audio Decoder' : 'Browser Native Audio Decoder',
          pcmFormat: audioTelem?.pcmFormat || 'Unavailable',
          resampler: audioTelem?.resampler || 'Unavailable',
          dspConfig: audioTelem?.dspSummary || 'Unavailable',
          bufferStatus: `${bufferSec.toFixed(1)}s buffered`,
          outputDevice: outputDeviceLabel,
        },
        video: {
          source: 'TubePlus Creator Upload',
          container: meta?.container || (hlsSrc ? 'mpegts / hls' : 'Unavailable'),
          codec: meta?.videoCodec ? meta.videoCodec.toUpperCase() : 'Unavailable',
          resolution: resStr,
          frameRate: meta?.fps ? `${meta.fps} fps` : 'Unavailable',
          bitrate: meta?.bitrateKbps ? `${meta.bitrateKbps} kbps` : 'Unavailable',
          selectedQuality: activeLevel,
          bufferHealth: `${bufferSec.toFixed(1)}s ahead`,
          droppedFrames: dropped,
          decoder: hlsSrc ? 'HLS.js + MSE Video Decoder' : 'Browser Hardware/Software Video Decoder',
        },
      });
    };

    emit();
    const timer = window.setInterval(emit, 2000);
    return () => window.clearInterval(timer);
  }, [isYouTube, video.id, dsp, qualities, outputDeviceLabel, hlsSrc]);

  // Unified keyboard shortcuts for both YouTube IFrame and TubePlus HTML5 players
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (isYouTube) {
        const yt = ytPlayerRef.current;
        if (!yt) return;
        if (e.key === ' ' || e.key.toLowerCase() === 'k') {
          e.preventDefault();
          if (yt.getPlayerState() === 1) yt.pauseVideo();
          else yt.playVideo();
        } else if (e.key.toLowerCase() === 'j' || e.key === 'ArrowLeft') {
          yt.seekTo(Math.max(0, yt.getCurrentTime() - 10), true);
        } else if (e.key.toLowerCase() === 'l' || e.key === 'ArrowRight') {
          yt.seekTo(yt.getCurrentTime() + 10, true);
        } else if (e.key.toLowerCase() === 'm') {
          if (yt.isMuted?.()) {
            yt.unMute?.();
            setMuted(false);
          } else {
            yt.mute?.();
            setMuted(true);
          }
        } else if (e.key.toLowerCase() === 'f') {
          if (document.fullscreenElement) void document.exitFullscreen();
          else void ytWrapperRef.current?.requestFullscreen();
        }
        return;
      }

      const el = videoRef.current;
      if (!el) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        audioEngineRef.current?.resume();
        if (el.paused) void Promise.resolve(el.play()).catch(() => {});
        else el.pause();
      } else if (e.key.toLowerCase() === 'j' || e.key === 'ArrowLeft') {
        el.currentTime = Math.max(0, el.currentTime - 10);
      } else if (e.key.toLowerCase() === 'l' || e.key === 'ArrowRight') {
        el.currentTime = Math.min(el.duration || 0, el.currentTime + 10);
      } else if (e.key.toLowerCase() === 'm') {
        el.muted = !el.muted;
        setMuted(el.muted);
      } else if (e.key.toLowerCase() === 'f') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void containerRef.current?.requestFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isYouTube]);

  const handleTogglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    audioEngineRef.current?.resume();
    if (el.paused) void Promise.resolve(el.play()).catch(() => {});
    else el.pause();
  };

  const handleToggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };

  const handleVolumeChange = (val: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = val;
    el.muted = val === 0;
    setVolume(val);
    setMuted(val === 0);
  };

  const handleRateChange = (rate: number) => {
    setPlaybackRateState(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
    setShowSettings(false);
  };

  const handleQualityChange = (idx: number) => {
    setSelectedQuality(idx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = idx;
    }
    setShowSettings(false);
  };

  const handlePiP = async () => {
    if (!deviceSettings.pipEnabled) {
      return;
    }
    const el = videoRef.current;
    if (isNativeApp()) {
      const mediaUrl = directSrc || hlsSrc;
      if (!isYouTube && mediaUrl) {
        el?.pause();
        const launched = await openNativeMedia3Player({
          url: mediaUrl,
          title: video.title,
          positionSeconds: el?.currentTime || 0,
          enterPip: true,
        });
        if (launched) return;
      }
      await enterNativePiP(16, 9);
      return;
    }
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await el.requestPictureInPicture();
      }
    } catch {
      // ignore unsupported
    }
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = Boolean(
        document.fullscreenElement ||
          (document as unknown as { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
      );
      const orient = screen.orientation as unknown as {
        lock?: (o: string) => Promise<void>;
        unlock?: () => void;
      } | undefined;
      if (active) {
        void orient?.lock?.('landscape').catch(() => {});
      } else {
        try {
          orient?.unlock?.();
        } catch {
          // ignore unsupported orientation unlock
        }
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  const handleFullscreen = () => {
    const doc = document as unknown as {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const target = containerRef.current as unknown as {
      requestFullscreen?: () => Promise<void>;
      webkitRequestFullscreen?: () => Promise<void>;
    } | null;
    if (document.fullscreenElement || doc.webkitFullscreenElement) {
      if (document.exitFullscreen) {
        void document.exitFullscreen();
      } else {
        void doc.webkitExitFullscreen?.();
      }
    } else if (target) {
      if (target.requestFullscreen) {
        void target.requestFullscreen();
      } else {
        void target.webkitRequestFullscreen?.();
      }
    }
  };

  if (isYouTube) {
    const watchOnYtUrl =
      video.sourceUrl ||
      (ytVideoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(ytVideoId)}` : 'https://www.youtube.com');
    const isShortsVariant = variant === 'shorts';

    return (
      <div className={isShortsVariant ? 'w-full h-full' : 'space-y-1.5'} ref={ytWrapperRef}>
        <div
          className={
            isShortsVariant
              ? 'relative w-full h-full overflow-hidden bg-black [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0'
              : 'relative w-full aspect-video rounded-none sm:rounded-xl overflow-hidden bg-[#121212] [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0'
          }
        >
          {ytErrorMsg ? (
            <div className="relative w-full h-full flex items-center justify-center p-4 sm:p-6 overflow-hidden">
              {video.thumbnailUrl && (
                <img
                  src={resolveMediaUrl(video.thumbnailUrl)}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover opacity-30 blur-md scale-105"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/75 to-black/65" />

              <div className="relative z-10 w-full max-w-lg flex flex-col sm:flex-row items-center gap-4 text-white text-center sm:text-left">
                {video.thumbnailUrl && (
                  <img
                    src={resolveMediaUrl(video.thumbnailUrl)}
                    alt={video.title}
                    className="w-40 sm:w-44 aspect-video rounded-lg object-cover shadow-lg border border-white/15 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-red-400 font-semibold uppercase tracking-wide">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {compatibilityCategoryLabel(
                        classifyPlaybackStatus(video.availabilityStatus, ytErrorCode, ytErrorMsg)
                      )}
                    </span>
                  </div>
                  <div className="text-sm sm:text-base font-bold line-clamp-2">{video.title}</div>
                  <div className="text-xs text-white/75 truncate">{video.channelName}</div>
                  <p className="text-xs text-white/85 leading-relaxed">{ytErrorMsg}</p>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                    {!ytPermanentError && (
                      <button
                        type="button"
                        onClick={() => {
                          setYtErrorMsg(null);
                          setYtErrorCode(undefined);
                          setYtRetryKey((k) => k + 1);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-medium"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>Retry</span>
                      </button>
                    )}
                    {ytVideoId && (
                      <a
                        href={watchOnYtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          if (isNativeApp()) {
                            e.preventDefault();
                            void openExternalUrl(watchOnYtUrl);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#ff0000] hover:bg-[#cc0000] text-white text-xs sm:text-sm font-medium shadow"
                      >
                        <span>Watch on YouTube</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : ytFallbackIframe && ytVideoId ? (
            <iframe
              src={`https://www.youtube.com/embed/${encodeURIComponent(ytVideoId)}?autoplay=1&playsinline=1&rel=0&enablejsapi=1`}
              title={video.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              className="w-full h-full border-0"
            />
          ) : (
            <>
              {ytLoading && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/45 text-white gap-2 pointer-events-none">
                  {video.thumbnailUrl && (
                    <img
                      src={resolveMediaUrl(video.thumbnailUrl)}
                      alt=""
                      className={`absolute inset-0 w-full h-full object-cover ${
                        isShortsVariant ? 'opacity-75' : 'opacity-40'
                      }`}
                    />
                  )}
                  <Loader2 className="relative z-10 w-7 h-7 animate-spin drop-shadow" />
                  <span className="relative z-10 text-xs text-white/95 drop-shadow">Loading official YouTube player...</span>
                </div>
              )}
              <div ref={ytContainerRef} className="w-full h-full [&>iframe]:w-full [&>iframe]:h-full" />
            </>
          )}
        </div>
        {!isShortsVariant && !ytErrorMsg && (
          <div className="hidden sm:flex relative rounded-b-xl bg-[#181818] text-white px-3 py-2 flex-col gap-2 border border-white/10">
            {isOffline && (
              <div className="flex items-center gap-2 text-xs text-amber-300 bg-amber-500/15 px-2.5 py-1 rounded-lg">
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span>Offline — player will recover automatically when network returns.</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={duration > 0 ? duration : 100}
                step={1}
                value={Math.min(currentTime, duration > 0 ? duration : currentTime)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCurrentTime(val);
                  try {
                    ytPlayerRef.current?.seekTo(val, true);
                  } catch {
                    // ignore
                  }
                }}
                aria-label="YouTube seek bar"
                className="w-full h-1 accent-[#ff0000] cursor-pointer"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                {hasPrevious && onPrevious && (
                  <button
                    type="button"
                    onClick={onPrevious}
                    className="p-1.5 rounded-full hover:bg-white/10"
                    title="Previous video"
                    aria-label="Previous video"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    try {
                      if (playing) ytPlayerRef.current?.pauseVideo();
                      else ytPlayerRef.current?.playVideo();
                    } catch {
                      // ignore
                    }
                  }}
                  className="p-1.5 rounded-full hover:bg-white/10"
                  title={playing ? 'Pause' : 'Play'}
                  aria-label={playing ? 'Pause' : 'Play'}
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-white" />}
                </button>
                {hasNext && onNext && (
                  <button
                    type="button"
                    onClick={onNext}
                    className="p-1.5 rounded-full hover:bg-white/10"
                    title="Next video"
                    aria-label="Next video"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                )}
                <span className="tabular-nums text-white/80 ml-1">
                  {formatDuration(currentTime)} / {formatDuration(duration)}
                </span>
              </div>

              <div className="flex items-center gap-1.5 relative">
                {onToggleAutoplay && (
                  <button
                    type="button"
                    onClick={() => onToggleAutoplay(!autoplayEnabled)}
                    className={`px-2 py-1 rounded-full text-[11px] font-medium border ${
                      autoplayEnabled ? 'border-white/40 bg-white/15 text-white' : 'border-white/15 text-white/60'
                    }`}
                    title="Toggle autoplay"
                  >
                    Autoplay {autoplayEnabled ? 'On' : 'Off'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const nextCap = !ytCaptionsOn;
                    setYtCaptionsOn(nextCap);
                    try {
                      if (nextCap) {
                        ytPlayerRef.current?.loadModule?.('captions');
                        ytPlayerRef.current?.setOption?.('captions', 'reload', true);
                      } else {
                        ytPlayerRef.current?.unloadModule?.('captions');
                      }
                    } catch {
                      // ignore if unsupported
                    }
                  }}
                  className={`p-1.5 rounded-full hover:bg-white/10 ${ytCaptionsOn ? 'text-red-400' : ''}`}
                  title="Captions"
                  aria-label="Toggle YouTube captions"
                >
                  <Captions className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setYtMenuOpen((v) => !v)}
                  className="px-2 py-1 rounded-full hover:bg-white/10 inline-flex items-center gap-1 text-[11px]"
                  title="Speed & Resolution"
                  aria-label="Player speed and quality"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{playbackRate}x</span>
                </button>
                <button
                  type="button"
                  onClick={handleFullscreen}
                  className="p-1.5 rounded-full hover:bg-white/10"
                  title="Fullscreen"
                  aria-label="Fullscreen"
                >
                  <Maximize className="w-4 h-4" />
                </button>

                {ytMenuOpen && (
                  <div className="absolute right-0 bottom-10 w-52 rounded-xl bg-[#1f1f1f] border border-white/15 shadow-xl p-2 text-xs z-30">
                    <div className="px-2 py-1 text-white/60">Speed</div>
                    <div className="grid grid-cols-5 gap-1 px-1 pb-2">
                      {[0.5, 1, 1.25, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setPlaybackRateState(r);
                            try {
                              ytPlayerRef.current?.setPlaybackRate(r);
                            } catch {
                              // ignore
                            }
                            setYtMenuOpen(false);
                          }}
                          className={`py-1 rounded ${playbackRate === r ? 'bg-white text-black font-medium' : 'hover:bg-white/10'}`}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                    {ytQualities.length > 0 && (
                      <>
                        <div className="px-2 py-1 border-t border-white/10 text-white/60">Resolution</div>
                        <div className="flex flex-col gap-0.5 px-1 max-h-36 overflow-y-auto">
                          {ytQualities.map((q) => (
                            <button
                              key={q}
                              type="button"
                              onClick={() => {
                                setYtQuality(q);
                                try {
                                  ytPlayerRef.current?.setPlaybackQuality?.(q);
                                } catch {
                                  // ignore
                                }
                                setYtMenuOpen(false);
                              }}
                              className={`text-left px-2 py-1 rounded uppercase ${
                                ytQuality === q ? 'bg-white text-black font-medium' : 'hover:bg-white/10'
                              }`}
                            >
                              {q}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {!isShortsVariant && (
          <div className="hidden sm:flex text-[11px] text-[#606060] dark:text-[#aaaaaa] flex-wrap items-center justify-between gap-2 px-1">
            <span>Playing via official YouTube IFrame Player API • Standard YouTube ads & playback rules apply</span>
            {ytVideoId && (
              <a
                href={`https://www.youtube.com/watch?v=${encodeURIComponent(ytVideoId)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (isNativeApp()) {
                    e.preventDefault();
                    void openExternalUrl(`https://www.youtube.com/watch?v=${encodeURIComponent(ytVideoId)}`);
                  }
                }}
                className="inline-flex items-center gap-1 hover:text-blue-500"
              >
                <span>Open on YouTube</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={
        variant === 'shorts'
          ? 'group relative w-full h-full overflow-hidden bg-black select-none'
          : 'group relative w-full aspect-video rounded-none sm:rounded-xl overflow-hidden bg-black select-none'
      }
    >
      <video
        key={`${video.id}-${forceNoCors ? 'nocors' : 'cors'}`}
        ref={videoRef}
        poster={optimizeThumbnailUrl(resolveMediaUrl(video.thumbnailUrl), deviceSettings.dataSaverEnabled)}
        preload={deviceSettings.dataSaverEnabled ? 'metadata' : 'auto'}
        playsInline
        crossOrigin={useCorsAnonymous ? 'anonymous' : undefined}
        onClick={handleTogglePlay}
        onLoadStart={() => {
          setMediaLoading(true);
          setMediaError(null);
        }}
        onWaiting={() => setMediaLoading(true)}
        onLoadedMetadata={() => {
          setMediaLoading(false);
          if (videoRef.current?.duration) setDuration(videoRef.current.duration);
        }}
        onCanPlay={() => setMediaLoading(false)}
        onPlay={() => {
          announceActivePlayer();
          setMediaLoading(false);
          if (useCorsAnonymous) audioEngineRef.current?.resume();
          setPlaying(true);
          if (!suppressSyncEmitRef.current) {
            onPlayStateChange?.(true, videoRef.current?.currentTime || 0);
          }
        }}
        onPause={() => {
          setPlaying(false);
          if (!suppressSyncEmitRef.current) {
            onPlayStateChange?.(false, videoRef.current?.currentTime || 0);
          }
        }}
        onEnded={() => {
          if (onNext) onNext();
        }}
        onSeeked={() => {
          if (!suppressSyncEmitRef.current) {
            onSeeked?.(videoRef.current?.currentTime || 0);
          }
        }}
        onTimeUpdate={() => {
          const el = videoRef.current;
          if (!el) return;
          latestTimeRef.current = el.currentTime;
          setCurrentTime(el.currentTime);
          if (el.duration) setDuration(el.duration);
          if (Math.floor(el.currentTime) % 5 === 0) {
            onProgress?.(el.currentTime, el.duration || video.durationSeconds);
          }
        }}
        onError={() => {
          if (useCorsAnonymous && directSrc) {
            setForceNoCors(true);
            setPreferDirect(true);
            return;
          }
          const code = videoRef.current?.error?.code;
          const msg =
            code === 2
              ? 'Network error loading media stream.'
              : code === 3
              ? 'Media decoding failed in this browser.'
              : code === 4
              ? 'Video format or source URL could not be loaded.'
              : 'Unable to play this video source.';
          setMediaLoading(false);
          setMediaError(msg);
        }}
        className="w-full h-full object-contain cursor-pointer"
      >
        {captionsSrc && (
          <track kind="captions" src={captionsSrc} srcLang="en" label="English" default={captionsOn} />
        )}
      </video>

      {!playing && !mediaLoading && !mediaError && (
        <button
          type="button"
          onClick={handleTogglePlay}
          aria-label="Play video"
          className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-black/70 hover:bg-[#ff0000] text-white flex items-center justify-center transition-colors shadow-xl"
        >
          <Play className="w-8 h-8 fill-white ml-1" />
        </button>
      )}

      {mediaLoading && !mediaError && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/50 text-white gap-2">
          <Loader2 className="w-8 h-8 animate-spin" />
          <span className="text-xs text-white/80">Buffering video...</span>
        </div>
      )}

      {mediaError && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/85 text-white p-6 text-center gap-3">
          <AlertCircle className="w-8 h-8 text-red-400" />
          <div className="text-[11px] uppercase tracking-wide font-semibold text-red-400">
            {compatibilityCategoryLabel(classifyPlaybackStatus(undefined, undefined, mediaError))}
          </div>
          <p className="text-sm font-medium max-w-md">{mediaError}</p>
          <button
            type="button"
            onClick={() => {
              setMediaError(null);
              setForceNoCors(false);
              setPreferDirect(false);
              setRetryCount((c) => c + 1);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#065fd4] hover:bg-[#0556bf] text-white text-sm font-medium"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Bottom Controls Overlay */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3 pb-2.5 pt-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 100}
          step={0.5}
          value={currentTime}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (videoRef.current) videoRef.current.currentTime = val;
            setCurrentTime(val);
            onSeeked?.(val);
          }}
          className="w-full h-1 accent-[#ff0000] cursor-pointer mb-2"
          aria-label="Seek video"
        />

        <div className="flex items-center justify-between text-white text-xs gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2.5">
            {hasPrevious && onPrevious && (
              <button
                type="button"
                onClick={onPrevious}
                className="p-1.5 rounded-full hover:bg-white/15"
                title="Previous video"
                aria-label="Previous video"
              >
                <SkipBack className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleTogglePlay}
              className="p-1.5 rounded-full hover:bg-white/15"
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
            </button>

            {hasNext && onNext && (
              <button
                type="button"
                onClick={onNext}
                className="p-1.5 rounded-full hover:bg-white/15"
                title="Next video"
                aria-label="Next video"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleMute}
                className="p-1.5 rounded-full hover:bg-white/15"
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="hidden sm:block w-16 h-1 accent-white cursor-pointer"
                aria-label="Volume"
              />
            </div>

            <span className="tabular-nums">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-2 relative">
            <button
              type="button"
              onClick={() => {
                setShowDsp((p) => !p);
                setShowSettings(false);
              }}
              className={`hidden sm:flex p-1.5 rounded-full hover:bg-white/15 ${showDsp ? 'text-[#ff0000]' : ''}`}
              title="Audio DSP & Equalizer"
              aria-label="Audio DSP"
            >
              <Sliders className="w-4 h-4" />
            </button>

            {captionsSrc && (
              <button
                type="button"
                onClick={() => {
                  const next = !captionsOn;
                  setCaptionsOn(next);
                  const tracks = videoRef.current?.textTracks;
                  if (tracks && tracks.length > 0) {
                    tracks[0].mode = next ? 'showing' : 'hidden';
                  }
                }}
                className={`p-1.5 rounded-full hover:bg-white/15 ${captionsOn ? 'text-red-400' : ''}`}
                title="Captions"
                aria-label="Toggle captions"
              >
                <Captions className="w-4 h-4" />
              </button>
            )}

            {video.downloadable && directSrc && (
              <a
                href={directSrc}
                download={`${video.title.replace(/[^a-z0-9_-]/gi, '_')}.mp4`}
                className="hidden sm:flex p-1.5 rounded-full hover:bg-white/15"
                title="Download authorized video"
                aria-label="Download video"
              >
                <Download className="w-4 h-4" />
              </a>
            )}

            {onMinimize && (
              <button
                type="button"
                onClick={() => onMinimize(videoRef.current?.currentTime || 0)}
                className="hidden sm:flex p-1.5 rounded-full hover:bg-white/15"
                title="Miniplayer / Background playback"
                aria-label="Miniplayer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            )}

            {deviceSettings.pipEnabled && (
              <button
                type="button"
                onClick={handlePiP}
                className="flex p-1.5 rounded-full hover:bg-white/15"
                title={isNativeApp() ? 'Picture-in-Picture (Media3)' : 'Picture-in-Picture'}
                aria-label="Picture in Picture"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowSettings((p) => !p);
                setShowDsp(false);
              }}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center p-1.5 rounded-full hover:bg-white/15 gap-1"
              title="Playback settings"
              aria-label="Playback settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleFullscreen}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center p-1.5 rounded-full hover:bg-white/15"
              title="Fullscreen"
              aria-label="Fullscreen"
            >
              <Maximize className="w-4 h-4" />
            </button>

            {showDsp && (
              <div className="absolute right-0 bottom-10 w-60 rounded-xl bg-[#1f1f1f] border border-white/10 shadow-xl p-3 text-xs z-30 space-y-2">
                <div className="flex items-center justify-between font-medium">
                  <span>Audio DSP</span>
                  <button type="button" onClick={resetDsp} className="text-[11px] text-blue-400 hover:underline">
                    Reset
                  </button>
                </div>
                <label className="block">
                  <div className="flex justify-between text-white/75">
                    <span>Gain</span>
                    <span>{dsp.gain.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={dsp.gain}
                    onChange={(e) => setDsp((p) => ({ ...p, gain: Number(e.target.value) }))}
                    className="w-full accent-[#ff0000]"
                  />
                </label>
                <label className="block">
                  <div className="flex justify-between text-white/75">
                    <span>Bass</span>
                    <span>{dsp.bassDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={dsp.bassDb}
                    onChange={(e) => setDsp((p) => ({ ...p, bassDb: Number(e.target.value) }))}
                    className="w-full accent-[#ff0000]"
                  />
                </label>
                <label className="block">
                  <div className="flex justify-between text-white/75">
                    <span>Mid EQ</span>
                    <span>{dsp.midDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={dsp.midDb}
                    onChange={(e) => setDsp((p) => ({ ...p, midDb: Number(e.target.value) }))}
                    className="w-full accent-[#ff0000]"
                  />
                </label>
                <label className="block">
                  <div className="flex justify-between text-white/75">
                    <span>Treble</span>
                    <span>{dsp.trebleDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={dsp.trebleDb}
                    onChange={(e) => setDsp((p) => ({ ...p, trebleDb: Number(e.target.value) }))}
                    className="w-full accent-[#ff0000]"
                  />
                </label>
                <label className="block">
                  <div className="flex justify-between text-white/75">
                    <span>Stereo Pan</span>
                    <span>{dsp.pan.toFixed(1)}</span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.1}
                    value={dsp.pan}
                    onChange={(e) => setDsp((p) => ({ ...p, pan: Number(e.target.value) }))}
                    className="w-full accent-[#ff0000]"
                  />
                </label>
              </div>
            )}

            {showSettings && (
              <div className="absolute right-0 bottom-10 w-52 rounded-xl bg-[#1f1f1f] border border-white/10 shadow-xl p-2 text-xs z-30">
                <div className="px-2 py-1 text-white/60 flex items-center gap-1.5">
                  <Gauge className="w-3.5 h-3.5" />
                  <span>Playback speed</span>
                </div>
                <div className="grid grid-cols-5 gap-1 px-1 pb-2">
                  {[0.5, 1, 1.25, 1.5, 2].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleRateChange(r)}
                      className={`py-1 rounded ${
                        playbackRate === r ? 'bg-white text-black font-medium' : 'hover:bg-white/10'
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>

                {qualities.length > 0 && (
                  <>
                    <div className="px-2 py-1 border-t border-white/10 text-white/60">Quality</div>
                    <div className="flex flex-col gap-0.5 px-1">
                      <button
                        type="button"
                        onClick={() => handleQualityChange(-1)}
                        className={`text-left px-2 py-1 rounded ${
                          selectedQuality === -1 ? 'bg-white text-black font-medium' : 'hover:bg-white/10'
                        }`}
                      >
                        Auto
                      </button>
                      {qualities.map((q) => (
                        <button
                          key={q.index}
                          type="button"
                          onClick={() => handleQualityChange(q.index)}
                          className={`text-left px-2 py-1 rounded ${
                            selectedQuality === q.index ? 'bg-white text-black font-medium' : 'hover:bg-white/10'
                          }`}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {audioTracks.length > 1 && (
                  <>
                    <div className="px-2 py-1 border-t border-white/10 text-white/60">Audio Track</div>
                    <div className="flex flex-col gap-0.5 px-1">
                      {audioTracks.map((tr) => (
                        <button
                          key={tr.index}
                          type="button"
                          onClick={() => {
                            setSelectedAudioTrack(tr.index);
                            if (hlsRef.current) hlsRef.current.audioTrack = tr.index;
                            setShowSettings(false);
                          }}
                          className={`text-left px-2 py-1 rounded ${
                            selectedAudioTrack === tr.index ? 'bg-white text-black font-medium' : 'hover:bg-white/10'
                          }`}
                        >
                          {tr.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}));
