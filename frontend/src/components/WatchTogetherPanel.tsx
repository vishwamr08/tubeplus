import { useEffect, useRef, useState } from 'react';
import { Copy, LogOut, Radio, Users } from 'lucide-react';
import { api, getWatchTogetherWsUrl } from '../api/client';
import type { VideoItem, WatchSyncState } from '../types';
import type { PlayerHandle } from './VideoPlayer';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface WatchTogetherPanelProps {
  video?: VideoItem;
  playerRef?: React.RefObject<PlayerHandle | null>;
  initialRoomCode?: string;
  onSyncRemoteVideo?: (videoId: string) => void;
  onRoomChange?: (roomCode: string) => void;
}

export function WatchTogetherPanel({
  video,
  playerRef,
  initialRoomCode = '',
  onSyncRemoteVideo,
  onRoomChange,
}: WatchTogetherPanelProps) {
  const { user, openAuthModal } = useAuth();
  const { showToast } = useToast();

  const [roomCode, setRoomCode] = useState(initialRoomCode.toUpperCase());
  const [joinInput, setJoinInput] = useState(initialRoomCode.toUpperCase());
  const [connected, setConnected] = useState(false);
  const [syncState, setSyncState] = useState<WatchSyncState | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const offsetRef = useRef(0);
  const reconnectTimerRef = useRef<number | undefined>(undefined);
  const manualLeaveRef = useRef(false);

  const isHost = Boolean(syncState && user && syncState.hostUserId === user.id);

  const applyAnchorState = (state: WatchSyncState) => {
    setSyncState(state);
    if (video && state.videoId && state.videoId !== video.id && onSyncRemoteVideo) {
      onSyncRemoteVideo(state.videoId);
      return;
    }
    const player = playerRef?.current;
    if (!player) return;

    const serverNow = Date.now() + offsetRef.current;
    const elapsedMs = state.isPlaying ? Math.max(0, serverNow - state.anchorMs) * (state.playbackRate || 1) : 0;
    const targetSec = (state.positionMs + elapsedMs) / 1000;
    const currentSec = player.getCurrentTime();

    if (Math.abs(targetSec - currentSec) > 0.75) {
      player.seekTo(targetSec);
    }
    if (state.isPlaying && player.isPaused()) {
      player.play();
    } else if (!state.isPlaying && !player.isPaused()) {
      player.pause();
    }
  };

  const connectRoom = (code: string) => {
    const clean = code.trim().toUpperCase();
    if (clean.length !== 6) {
      showToast('Enter a valid 6-character room code');
      return;
    }
    manualLeaveRef.current = false;
    wsRef.current?.close();

    const ws = new WebSocket(getWatchTogetherWsUrl(clean));
    wsRef.current = ws;
    setRoomCode(clean);
    onRoomChange?.(clean);

    let pingInterval: number | undefined;

    ws.onopen = () => {
      setConnected(true);
      ws.send(JSON.stringify({ type: 'ping', clientMs: Date.now() }));
      pingInterval = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping', clientMs: Date.now() }));
        }
      }, 10000);
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as {
          type: string;
          clientMs?: number;
          serverMs?: number;
          state?: WatchSyncState;
          error?: string;
        };
        if (msg.type === 'pong' && msg.clientMs && msg.serverMs) {
          const rtt = Math.max(0, Date.now() - msg.clientMs);
          const offset = msg.serverMs - (msg.clientMs + rtt / 2);
          offsetRef.current = offset;
          setClockOffsetMs(Math.round(offset));
        } else if (msg.type === 'state' && msg.state) {
          applyAnchorState(msg.state);
        } else if (msg.type === 'error' && msg.error) {
          showToast(msg.error);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (pingInterval) window.clearInterval(pingInterval);
      setConnected(false);
      if (!manualLeaveRef.current) {
        reconnectTimerRef.current = window.setTimeout(() => connectRoom(clean), 2500);
      }
    };
  };

  useEffect(() => {
    if (initialRoomCode && initialRoomCode.length === 6) {
      connectRoom(initialRoomCode);
    }
    return () => {
      manualLeaveRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [initialRoomCode]);

  const handleCreateRoom = async () => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (!video) {
      showToast('Open a video first to start a Watch Together room');
      return;
    }
    try {
      const res = await api.createWatchRoom({
        videoId: video.id,
        sourceType: video.sourceType,
        sourceId: video.sourceId,
        videoTitle: video.title,
      });
      setJoinInput(res.roomCode);
      connectRoom(res.roomCode);
      showToast(`Room ${res.roomCode} created`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create room');
    }
  };

  const emitHostControl = (action: 'play' | 'pause' | 'seek') => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const positionMs = Math.round((playerRef?.current?.getCurrentTime() || 0) * 1000);
    ws.send(
      JSON.stringify({
        type: 'control',
        action,
        positionMs,
        isPlaying: action === 'play' ? true : action === 'pause' ? false : !(playerRef?.current?.isPaused() ?? true),
      })
    );
  };

  const leaveRoom = () => {
    manualLeaveRef.current = true;
    wsRef.current?.close();
    setConnected(false);
    setRoomCode('');
    setSyncState(null);
    onRoomChange?.('');
  };

  return (
    <div className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] bg-[#f9f9f9] dark:bg-[#181818] p-3.5 text-sm">
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2 font-medium">
          <Users className="w-4 h-4 text-[#ff0000]" />
          <span>Watch Together</span>
          {connected && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-green-500/15 text-green-500">
              <Radio className="w-3 h-3" /> Live
            </span>
          )}
        </div>
        {connected && (
          <button
            type="button"
            onClick={leaveRoom}
            className="text-xs text-red-500 hover:underline flex items-center gap-1"
          >
            <LogOut className="w-3.5 h-3.5" /> Leave
          </button>
        )}
      </div>

      {!connected ? (
        <div className="flex flex-col gap-2.5">
          {video && (
            <button
              type="button"
              onClick={handleCreateRoom}
              className="w-full py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium text-xs hover:opacity-90 transition-opacity"
            >
              Create 6-char room for this video
            </button>
          )}
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={6}
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
              placeholder="Room code (e.g. A7K9P2)"
              className="flex-1 px-3 py-1.5 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs uppercase tracking-widest outline-none"
            />
            <button
              type="button"
              onClick={() => connectRoom(joinInput)}
              className="px-3.5 py-1.5 rounded-lg bg-[#065fd4] text-white text-xs font-medium hover:bg-[#0553ba]"
            >
              Join
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-white dark:bg-[#222] border border-[#e5e5e5] dark:border-[#303030]">
            <div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">Room Code</div>
              <div className="font-mono font-bold tracking-widest text-base">{roomCode}</div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const url = `${window.location.origin}/watch/${encodeURIComponent(syncState?.videoId || video?.id || '')}?room=${roomCode}`;
                await navigator.clipboard.writeText(url);
                showToast('Watch Together invite copied');
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#303030] text-xs font-medium"
            >
              <Copy className="w-3.5 h-3.5" /> Invite
            </button>
          </div>

          <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] flex items-center justify-between">
            <span>{isHost ? 'You are host (controls broadcast)' : 'Synced to host anchor'}</span>
            <span>Clock offset: {clockOffsetMs}ms</span>
          </div>

          {isHost && playerRef && (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => emitHostControl('play')}
                className="py-1.5 rounded-lg bg-[#272727] text-white text-xs hover:bg-[#3f3f3f]"
              >
                Sync Play
              </button>
              <button
                type="button"
                onClick={() => emitHostControl('pause')}
                className="py-1.5 rounded-lg bg-[#272727] text-white text-xs hover:bg-[#3f3f3f]"
              >
                Sync Pause
              </button>
              <button
                type="button"
                onClick={() => emitHostControl('seek')}
                className="py-1.5 rounded-lg bg-[#272727] text-white text-xs hover:bg-[#3f3f3f]"
              >
                Sync Time
              </button>
            </div>
          )}

          {syncState?.participants && syncState.participants.length > 0 && (
            <div className="pt-1">
              <div className="text-[11px] font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">
                Participants ({syncState.participants.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {syncState.participants.map((p) => (
                  <span
                    key={p.userId}
                    className="px-2 py-0.5 rounded-full text-xs bg-[#e5e5e5] dark:bg-[#2a2a2a]"
                  >
                    {p.displayName} {p.isHost ? '(Host)' : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
