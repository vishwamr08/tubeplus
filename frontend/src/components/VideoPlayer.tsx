import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Captions,
  Download,
  ExternalLink,
  Gauge,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VideoItem } from '../types';
import { formatDuration, resolveMediaUrl } from '../utils/format';
import { TubePlusAudioEngine } from '../audio/AudioEngine';
import { useMediaDiagnostics } from '../context/MediaDiagnosticsContext';

export interface PlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  isPaused: () => boolean;
}

interface VideoPlayerProps {
  video: VideoItem;
  initialTimeSeconds?: number;
  onProgress?: (seconds: number, duration: number) => void;
  onPlayStateChange?: (playing: boolean, currentTimeSeconds: number) => void;
  onSeeked?: (currentTimeSeconds: number) => void;
  onMinimize?: (currentTimeSeconds: number) => void;
  onNext?: () => void;
  onPrevious?: () => void;
  hasNext?: boolean;
  hasPrevious?: boolean;
  syncLockedByGuest?: boolean;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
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
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

export const VideoPlayer = forwardRef<PlayerHandle, VideoPlayerProps>(function VideoPlayer(
  {
    video,
    initialTimeSeconds = 0,
    onProgress,
    onPlayStateChange,
    onSeeked,
    onMinimize,
    onNext,
    onPrevious,
    hasNext = false,
    hasPrevious = false,
  },
  ref
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const ytContainerRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const audioEngineRef = useRef<TubePlusAudioEngine | null>(null);
  const suppressSyncEmitRef = useRef(false);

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
  const [ytErrorCode, setYtErrorCode] = useState<number | null>(null);
  const [outputDeviceLabel, setOutputDeviceLabel] = useState<string>('Unavailable');

  const isYouTube = video.sourceType === 'youtube';
  const hlsSrc = resolveMediaUrl(video.hlsUrl);
  const directSrc = resolveMediaUrl(video.streamUrl || video.mp4Url);
  const captionsSrc = resolveMediaUrl(video.captionsUrl);

  useImperativeHandle(ref, () => ({
    play: () => {
      suppressSyncEmitRef.current = true;
      if (isYouTube) {
        ytPlayerRef.current?.playVideo();
      } else {
        void videoRef.current?.play().catch(() => {});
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
    getCurrentTime: () => {
      if (isYouTube) return ytPlayerRef.current?.getCurrentTime() || 0;
      return videoRef.current?.currentTime || 0;
    },
    isPaused: () => {
      if (isYouTube) return (ytPlayerRef.current?.getPlayerState() ?? 2) !== 1;
      return videoRef.current?.paused ?? true;
    },
  }));

  // Enumerate audio output device name if exposed by browser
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

  // Official YouTube IFrame Player API integration (Source A)
  useEffect(() => {
    if (!isYouTube || !ytContainerRef.current) return;
    setYtErrorCode(null);

    let destroyed = false;
    let progressTimer: number | undefined;

    const initPlayer = () => {
      if (destroyed || !ytContainerRef.current || !window.YT?.Player) return;
      ytContainerRef.current.innerHTML = '';
      const hostEl = document.createElement('div');
      ytContainerRef.current.appendChild(hostEl);

      ytPlayerRef.current = new window.YT.Player(hostEl, {
        videoId: video.sourceId,
        playerVars: {
          autoplay: 1,
          rel: 0,
          modestbranding: 1,
          start: Math.floor(initialTimeSeconds || 0),
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            const d = e.target.getDuration();
            if (d > 0) setDuration(d);
            progressTimer = window.setInterval(() => {
              if (destroyed || !ytPlayerRef.current) return;
              const cur = ytPlayerRef.current.getCurrentTime();
              const dur = ytPlayerRef.current.getDuration() || video.durationSeconds;
              setCurrentTime(cur);
              onProgress?.(cur, dur);
            }, 5000);
          },
          onStateChange: (e) => {
            if (suppressSyncEmitRef.current) return;
            const cur = e.target.getCurrentTime();
            if (e.data === 1) {
              setPlaying(true);
              onPlayStateChange?.(true, cur);
            } else if (e.data === 2) {
              setPlaying(false);
              onPlayStateChange?.(false, cur);
            } else if (e.data === 0 && onNext) {
              onNext();
            }
          },
          onError: (e) => {
            setYtErrorCode(e.data);
          },
        },
      });
    };

    if (window.YT?.Player) {
      initPlayer();
    } else {
      const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
      if (!existing) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevCallback?.();
        initPlayer();
      };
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
        source: `YouTube (${video.sourceId})`,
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
      if (progressTimer) window.clearInterval(progressTimer);
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
  }, [isYouTube, video.sourceId]);

  // HTML5 + HLS.js + Web Audio DSP Engine (TubePlus & Authorized Sources)
  useEffect(() => {
    if (isYouTube) return;
    const el = videoRef.current;
    if (!el) return;

    hlsRef.current?.destroy();
    hlsRef.current = null;
    setQualities([]);
    setSelectedQuality(-1);

    if (!audioEngineRef.current) {
      audioEngineRef.current = new TubePlusAudioEngine();
    }
    audioEngineRef.current.attach(el, dsp);

    const applyInitialSeek = () => {
      if (initialTimeSeconds > 1 && el.duration && initialTimeSeconds < el.duration - 2) {
        el.currentTime = initialTimeSeconds;
      }
    };

    if (hlsSrc && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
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
        applyInitialSeek();
        void el.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && directSrc) {
          hls.destroy();
          el.src = directSrc;
        }
      });
    } else if (hlsSrc && el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = hlsSrc;
      el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
    } else if (directSrc) {
      el.src = directSrc;
      el.addEventListener('loadedmetadata', applyInitialSeek, { once: true });
    }

    return () => {
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [isYouTube, hlsSrc, directSrc, video.id]);

  // Sync live DSP slider adjustments immediately
  useEffect(() => {
    audioEngineRef.current?.applySettings(dsp);
  }, [dsp]);

  // Clean up Web Audio context on unmount
  useEffect(() => {
    return () => {
      audioEngineRef.current?.detach();
      audioEngineRef.current = null;
    };
  }, []);

  // Emit real runtime Media Pipeline Diagnostics every 2s for HTML5 / HLS playback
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
          source: video.sourceType === 'own' ? 'TubePlus Library' : video.sourceType,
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
          source: video.sourceType === 'own' ? 'TubePlus Library' : video.sourceType,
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

  // Keyboard shortcuts for HTML5 player
  useEffect(() => {
    if (isYouTube) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const el = videoRef.current;
      if (!el) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        audioEngineRef.current?.resume();
        if (el.paused) void el.play();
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
    if (el.paused) void el.play();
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
    const el = videoRef.current;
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

  const handleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void containerRef.current?.requestFullscreen();
    }
  };

  if (isYouTube) {
    return (
      <div className="space-y-1.5">
        <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black">
          {ytErrorCode !== null ? (
            <div className="w-full h-full flex flex-col items-center justify-center text-white p-6 text-center gap-3">
              <p className="text-base font-medium">
                {ytErrorCode === 101 || ytErrorCode === 150
                  ? 'The video owner has disabled embedded playback on external sites.'
                  : 'This YouTube video is unavailable or restricted.'}
              </p>
              <a
                href={`https://www.youtube.com/watch?v=${encodeURIComponent(video.sourceId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#ff0000] text-white text-sm font-medium"
              >
                <span>Watch on YouTube</span>
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          ) : (
            <div ref={ytContainerRef} className="w-full h-full [&>iframe]:w-full [&>iframe]:h-full" />
          )}
        </div>
        <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] flex items-center justify-between px-1">
          <span>Playing via official YouTube IFrame Player API • Standard YouTube ads & playback rules apply</span>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="group relative w-full aspect-video rounded-xl overflow-hidden bg-black select-none"
    >
      <video
        ref={videoRef}
        poster={resolveMediaUrl(video.thumbnailUrl)}
        playsInline
        crossOrigin="anonymous"
        onClick={handleTogglePlay}
        onPlay={() => {
          audioEngineRef.current?.resume();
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
          setCurrentTime(el.currentTime);
          if (el.duration) setDuration(el.duration);
          if (Math.floor(el.currentTime) % 5 === 0) {
            onProgress?.(el.currentTime, el.duration || video.durationSeconds);
          }
        }}
        className="w-full h-full object-contain cursor-pointer"
      >
        {captionsSrc && (
          <track kind="captions" src={captionsSrc} srcLang="en" label="English" default={captionsOn} />
        )}
      </video>

      {/* Bottom Controls Overlay */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3 pb-2.5 pt-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.5}
          value={currentTime}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (videoRef.current) videoRef.current.currentTime = val;
            setCurrentTime(val);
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

          <div className="flex items-center gap-1 sm:gap-2 relative">
            <button
              type="button"
              onClick={() => {
                setShowDsp((p) => !p);
                setShowSettings(false);
              }}
              className={`p-1.5 rounded-full hover:bg-white/15 ${showDsp ? 'text-[#ff0000]' : ''}`}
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
                className="p-1.5 rounded-full hover:bg-white/15"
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
                className="p-1.5 rounded-full hover:bg-white/15"
                title="Miniplayer / Background playback"
                aria-label="Miniplayer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handlePiP}
              className="p-1.5 rounded-full hover:bg-white/15"
              title="Picture-in-Picture"
              aria-label="Picture in Picture"
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSettings((p) => !p);
                setShowDsp(false);
              }}
              className="p-1.5 rounded-full hover:bg-white/15 flex items-center gap-1"
              title="Playback settings"
              aria-label="Playback settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleFullscreen}
              className="p-1.5 rounded-full hover:bg-white/15"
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
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
