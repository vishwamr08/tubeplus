import React, { createContext, useContext, useState } from 'react';
import type { AudioDSPSettings, MediaDiagnosticsSnapshot } from '../types';

const DEFAULT_DSP: AudioDSPSettings = {
  gain: 1.0,
  bassDb: 0,
  midDb: 0,
  trebleDb: 0,
  pan: 0,
};

const EMPTY_SNAPSHOT: MediaDiagnosticsSnapshot = {
  videoId: '',
  title: 'No active media session',
  sourceType: 'none',
  playbackMethod: 'Unavailable',
  updatedAt: '',
  audio: {
    source: 'Unavailable',
    codec: 'Unavailable',
    bitrate: 'Unavailable',
    sampleRate: 'Unavailable',
    channels: 'Unavailable',
    decoder: 'Unavailable',
    pcmFormat: 'Unavailable',
    resampler: 'Unavailable',
    dspConfig: 'Unavailable',
    bufferStatus: 'Unavailable',
    outputDevice: 'Unavailable',
  },
  video: {
    source: 'Unavailable',
    container: 'Unavailable',
    codec: 'Unavailable',
    resolution: 'Unavailable',
    frameRate: 'Unavailable',
    bitrate: 'Unavailable',
    selectedQuality: 'Unavailable',
    bufferHealth: 'Unavailable',
    droppedFrames: 'Unavailable',
    decoder: 'Unavailable',
  },
};

interface MediaDiagnosticsContextValue {
  snapshot: MediaDiagnosticsSnapshot;
  setSnapshot: (snap: MediaDiagnosticsSnapshot) => void;
  dsp: AudioDSPSettings;
  setDsp: React.Dispatch<React.SetStateAction<AudioDSPSettings>>;
  resetDsp: () => void;
}

const MediaDiagnosticsContext = createContext<MediaDiagnosticsContextValue | undefined>(undefined);

export function MediaDiagnosticsProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<MediaDiagnosticsSnapshot>(EMPTY_SNAPSHOT);
  const [dsp, setDsp] = useState<AudioDSPSettings>(DEFAULT_DSP);

  const resetDsp = () => setDsp(DEFAULT_DSP);

  return (
    <MediaDiagnosticsContext.Provider value={{ snapshot, setSnapshot, dsp, setDsp, resetDsp }}>
      {children}
    </MediaDiagnosticsContext.Provider>
  );
}

export function useMediaDiagnostics() {
  const ctx = useContext(MediaDiagnosticsContext);
  if (!ctx) throw new Error('useMediaDiagnostics must be used within MediaDiagnosticsProvider');
  return ctx;
}
