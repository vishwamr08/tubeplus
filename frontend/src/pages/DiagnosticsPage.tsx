import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, Cpu, RefreshCw, Sliders, Volume2 } from 'lucide-react';
import { api } from '../api/client';
import { useMediaDiagnostics } from '../context/MediaDiagnosticsContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

function MetricRow({ label, value }: { label: string; value: string }) {
  const unavailable = !value || value === 'Unavailable';
  return (
    <div className="flex items-center justify-between gap-4 py-2 border-b border-[#e5e5e5] dark:border-[#2a2a2a] last:border-b-0 text-sm">
      <span className="text-[#606060] dark:text-[#aaaaaa]">{label}</span>
      <span
        className={`font-mono text-xs text-right break-all ${
          unavailable ? 'text-[#888] italic' : 'text-[#0f0f0f] dark:text-[#f1f1f1] font-medium'
        }`}
      >
        {value || 'Unavailable'}
      </span>
    </div>
  );
}

export function DiagnosticsPage() {
  const { snapshot, dsp, setDsp, resetDsp } = useMediaDiagnostics();
  const { user } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const sourcesQuery = useQuery({
    queryKey: ['sources-health'],
    queryFn: api.getSourcesHealth,
    refetchInterval: 30_000,
  });

  const syncMutation = useMutation({
    mutationFn: api.triggerDiscoverySync,
    onSuccess: () => {
      showToast('Background discovery sync triggered');
      window.setTimeout(() => void qc.invalidateQueries({ queryKey: ['sources-health'] }), 2000);
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Sync failed'),
  });

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-5 pb-24 md:pb-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Activity className="w-6 h-6 text-[#ff0000]" />
            <span>Media Pipeline Diagnostics</span>
          </h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mt-1">
            Live telemetry from FFprobe metadata and browser Web Audio / HTML5 / HLS.js pipelines. Unexposed values report as Unavailable.
          </p>
        </div>

        <div className="text-xs px-3 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727]">
          Active media: <strong>{snapshot.title || 'None'}</strong>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Audio Pipeline Diagnostics */}
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5">
          <h2 className="text-base font-bold flex items-center gap-2 mb-3">
            <Volume2 className="w-4 h-4 text-blue-500" />
            <span>Audio Pipeline Diagnostics</span>
          </h2>
          <div className="divide-y-0">
            <MetricRow label="Source" value={snapshot.audio.source} />
            <MetricRow label="Audio Codec" value={snapshot.audio.codec} />
            <MetricRow label="Bitrate" value={snapshot.audio.bitrate} />
            <MetricRow label="Sample Rate" value={snapshot.audio.sampleRate} />
            <MetricRow label="Channels" value={snapshot.audio.channels} />
            <MetricRow label="Decoder Info" value={snapshot.audio.decoder} />
            <MetricRow label="PCM Format" value={snapshot.audio.pcmFormat} />
            <MetricRow label="Resampler Info" value={snapshot.audio.resampler} />
            <MetricRow label="DSP Configuration" value={snapshot.audio.dspConfig} />
            <MetricRow label="Buffer Status" value={snapshot.audio.bufferStatus} />
            <MetricRow label="Output Device" value={snapshot.audio.outputDevice} />
          </div>
        </section>

        {/* Video Pipeline Diagnostics */}
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5">
          <h2 className="text-base font-bold flex items-center gap-2 mb-3">
            <Cpu className="w-4 h-4 text-green-500" />
            <span>Video Pipeline Diagnostics</span>
          </h2>
          <div>
            <MetricRow label="Source" value={snapshot.video.source} />
            <MetricRow label="Container" value={snapshot.video.container} />
            <MetricRow label="Video Codec" value={snapshot.video.codec} />
            <MetricRow label="Resolution" value={snapshot.video.resolution} />
            <MetricRow label="Frame Rate" value={snapshot.video.frameRate} />
            <MetricRow label="Bitrate" value={snapshot.video.bitrate} />
            <MetricRow label="Selected Quality" value={snapshot.video.selectedQuality} />
            <MetricRow label="Buffer Health" value={snapshot.video.bufferHealth} />
            <MetricRow label="Dropped Frames" value={snapshot.video.droppedFrames} />
            <MetricRow label="Decoder Info" value={snapshot.video.decoder} />
          </div>
        </section>
      </div>

      {/* Audio DSP Controls */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#ff0000]" />
            <span>Web Audio DSP Controls (TubePlus & CORS-Authorized Streams)</span>
          </h2>
          <button
            type="button"
            onClick={resetDsp}
            className="px-3 py-1 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            Reset Flat
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Gain: {dsp.gain.toFixed(2)}x</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={dsp.gain}
              onChange={(e) => setDsp((p) => ({ ...p, gain: Number(e.target.value) }))}
              className="accent-[#ff0000]"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Bass (120Hz): {dsp.bassDb >= 0 ? '+' : ''}{dsp.bassDb} dB</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={dsp.bassDb}
              onChange={(e) => setDsp((p) => ({ ...p, bassDb: Number(e.target.value) }))}
              className="accent-[#ff0000]"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Mid EQ (1kHz): {dsp.midDb >= 0 ? '+' : ''}{dsp.midDb} dB</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={dsp.midDb}
              onChange={(e) => setDsp((p) => ({ ...p, midDb: Number(e.target.value) }))}
              className="accent-[#ff0000]"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Treble (6kHz): {dsp.trebleDb >= 0 ? '+' : ''}{dsp.trebleDb} dB</span>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={dsp.trebleDb}
              onChange={(e) => setDsp((p) => ({ ...p, trebleDb: Number(e.target.value) }))}
              className="accent-[#ff0000]"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Stereo Pan: {dsp.pan.toFixed(1)}</span>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.1}
              value={dsp.pan}
              onChange={(e) => setDsp((p) => ({ ...p, pan: Number(e.target.value) }))}
              className="accent-[#ff0000]"
            />
          </label>
        </div>
      </section>

      {/* Automated Discovery & Storage Health */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-bold">Source Connectors & Scheduler Health</h2>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Storage mode: <strong>{sourcesQuery.data?.storageMode || 'local'}</strong> • Sync interval:{' '}
              <strong>{sourcesQuery.data?.syncMinutes || 30} min</strong>
            </p>
          </div>
          {user && (
            <button
              type="button"
              onClick={() => syncMutation.mutate()}
              disabled={syncMutation.isPending}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#065fd4] text-white text-xs font-medium disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Run Sync Now</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {(sourcesQuery.data?.sources || []).map((s) => (
            <div key={s.source} className="p-3 rounded-xl border border-[#e5e5e5] dark:border-[#2e2e2e]">
              <div className="flex items-center justify-between font-medium uppercase">
                <span>{s.source}</span>
                <span className={s.healthy ? 'text-green-500' : 'text-red-500'}>
                  {s.healthy ? 'Healthy' : 'Degraded'}
                </span>
              </div>
              <div className="text-[#606060] dark:text-[#aaaaaa] mt-1">Items synced: {s.itemCount}</div>
              {s.lastError && <div className="text-red-400 mt-1 truncate">{s.lastError}</div>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
