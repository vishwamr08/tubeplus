import React, { createContext, useContext, useState } from 'react';
import type { VideoItem } from '../types';

interface MiniPlayerContextValue {
  miniVideo: VideoItem | null;
  miniTime: number;
  setMiniPlayer: (video: VideoItem | null, currentTime?: number) => void;
  closeMiniPlayer: () => void;
}

const MiniPlayerContext = createContext<MiniPlayerContextValue | undefined>(undefined);

export function MiniPlayerProvider({ children }: { children: React.ReactNode }) {
  const [miniVideo, setMiniVideo] = useState<VideoItem | null>(null);
  const [miniTime, setMiniTime] = useState(0);

  const setMiniPlayer = (video: VideoItem | null, currentTime = 0) => {
    setMiniVideo(video);
    setMiniTime(currentTime);
  };

  const closeMiniPlayer = () => {
    setMiniVideo(null);
    setMiniTime(0);
  };

  return (
    <MiniPlayerContext.Provider value={{ miniVideo, miniTime, setMiniPlayer, closeMiniPlayer }}>
      {children}
    </MiniPlayerContext.Provider>
  );
}

export function useMiniPlayer() {
  const ctx = useContext(MiniPlayerContext);
  if (!ctx) throw new Error('useMiniPlayer must be used within MiniPlayerProvider');
  return ctx;
}
