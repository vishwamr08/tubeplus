import { useEffect, useState } from 'react';
import {
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Gauge,
  Lock,
  PictureInPicture2,
  Repeat,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { BottomSheet } from './BottomSheet';

export interface QualityOption {
  id: string;
  label: string;
}

interface PlaybackSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  playbackRate: number;
  onSelectRate: (rate: number) => void;
  qualityLabel: string;
  qualityOptions: QualityOption[];
  selectedQualityId: string;
  onSelectQuality: (id: string) => void;
  captionsAvailable: boolean;
  captionsOn: boolean;
  onToggleCaptions: () => void;
  locked: boolean;
  onToggleLock: () => void;
  loopEnabled: boolean;
  onToggleLoop: () => void;
  pipSupported: boolean;
  onTriggerPiP: () => void;
  audioTracks?: Array<{ index: number; label: string }>;
  selectedAudioTrack?: number;
  onSelectAudioTrack?: (idx: number) => void;
  initialSubView?: 'main' | 'quality' | 'speed' | 'audio';
}

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export function PlaybackSettingsSheet({
  open,
  onClose,
  playbackRate,
  onSelectRate,
  qualityLabel,
  qualityOptions,
  selectedQualityId,
  onSelectQuality,
  captionsAvailable,
  captionsOn,
  onToggleCaptions,
  locked,
  onToggleLock,
  loopEnabled,
  onToggleLoop,
  pipSupported,
  onTriggerPiP,
  audioTracks = [],
  selectedAudioTrack = 0,
  onSelectAudioTrack,
  initialSubView = 'main',
}: PlaybackSettingsSheetProps) {
  const [subView, setSubView] = useState<'main' | 'quality' | 'speed' | 'audio'>(initialSubView);

  useEffect(() => {
    if (open) {
      setSubView(initialSubView || 'main');
    }
  }, [open, initialSubView]);

  const handleClose = () => {
    setSubView('main');
    onClose();
  };

  const rowCls =
    'w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left transition-colors';

  return (
    <BottomSheet
      open={open}
      onClose={handleClose}
      title={
        subView === 'quality'
          ? 'Quality'
          : subView === 'speed'
          ? 'Playback speed'
          : subView === 'audio'
          ? 'Audio track'
          : undefined
      }
      showCloseButton={subView !== 'main'}
      headerRight={
        subView !== 'main' ? (
          <button
            type="button"
            onClick={() => setSubView('main')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-black/[0.06] dark:bg-white/[0.1]"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
        ) : undefined
      }
      zIndexClass="z-[85]"
    >
      {subView === 'main' && (
        <div className="py-1.5 text-[15px]">
          <button type="button" onClick={() => setSubView('quality')} className={rowCls}>
            <span className="flex items-center gap-4 min-w-0">
              <SlidersHorizontal className="w-5 h-5 shrink-0" />
              <span>Quality</span>
            </span>
            <span className="flex items-center gap-1.5 text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
              <span>{qualityLabel}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button type="button" onClick={() => setSubView('speed')} className={rowCls}>
            <span className="flex items-center gap-4 min-w-0">
              <Gauge className="w-5 h-5 shrink-0" />
              <span>Playback speed</span>
            </span>
            <span className="flex items-center gap-1.5 text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
              <span>{playbackRate === 1 ? 'Normal' : `${playbackRate}x`}</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleCaptions();
              handleClose();
            }}
            className={rowCls}
          >
            <span className="flex items-center gap-4 min-w-0">
              <Captions className="w-5 h-5 shrink-0" />
              <span>Captions</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
              {!captionsAvailable ? 'Unavailable' : captionsOn ? 'On' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleLock();
              handleClose();
            }}
            className={rowCls}
          >
            <span className="flex items-center gap-4 min-w-0">
              <Lock className="w-5 h-5 shrink-0" />
              <span>Lock screen</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
              {locked ? 'Locked' : 'Off'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onToggleLoop();
              handleClose();
            }}
            className={rowCls}
          >
            <span className="flex items-center gap-4 min-w-0">
              <Repeat className="w-5 h-5 shrink-0" />
              <span>Loop video</span>
            </span>
            <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
              {loopEnabled ? 'On' : 'Off'}
            </span>
          </button>

          {audioTracks.length > 1 && onSelectAudioTrack && (
            <button type="button" onClick={() => setSubView('audio')} className={rowCls}>
              <span className="flex items-center gap-4 min-w-0">
                <Volume2 className="w-5 h-5 shrink-0" />
                <span>Audio track</span>
              </span>
              <span className="flex items-center gap-1.5 text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">
                <span>{audioTracks.find((t) => t.index === selectedAudioTrack)?.label || 'Default'}</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          )}

          {pipSupported && (
            <button
              type="button"
              onClick={() => {
                onTriggerPiP();
                handleClose();
              }}
              className={rowCls}
            >
              <span className="flex items-center gap-4 min-w-0">
                <PictureInPicture2 className="w-5 h-5 shrink-0" />
                <span>Picture-in-Picture</span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            </button>
          )}
        </div>
      )}

      {subView === 'quality' && (
        <div className="py-1.5 text-[15px]">
          {qualityOptions.map((opt) => {
            const active = selectedQualityId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onSelectQuality(opt.id);
                  handleClose();
                }}
                className={rowCls}
              >
                <span className="flex items-center gap-3">
                  <span className="w-5 h-5 flex items-center justify-center">
                    {active && <Check className="w-4 h-4 text-[#3ea6ff]" />}
                  </span>
                  <span className={active ? 'font-semibold' : ''}>{opt.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {subView === 'speed' && (
        <div className="py-1.5 text-[15px]">
          {SPEED_OPTIONS.map((rate) => {
            const active = playbackRate === rate;
            return (
              <button
                key={rate}
                type="button"
                onClick={() => {
                  onSelectRate(rate);
                  handleClose();
                }}
                className={rowCls}
              >
                <span className="flex items-center gap-3">
                  <span className="w-5 h-5 flex items-center justify-center">
                    {active && <Check className="w-4 h-4 text-[#3ea6ff]" />}
                  </span>
                  <span className={active ? 'font-semibold' : ''}>{rate === 1 ? 'Normal (1x)' : `${rate}x`}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {subView === 'audio' && (
        <div className="py-1.5 text-[15px]">
          {audioTracks.map((tr) => {
            const active = selectedAudioTrack === tr.index;
            return (
              <button
                key={tr.index}
                type="button"
                onClick={() => {
                  onSelectAudioTrack?.(tr.index);
                  handleClose();
                }}
                className={rowCls}
              >
                <span className="flex items-center gap-3">
                  <span className="w-5 h-5 flex items-center justify-center">
                    {active && <Check className="w-4 h-4 text-[#3ea6ff]" />}
                  </span>
                  <span className={active ? 'font-semibold' : ''}>{tr.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
}
