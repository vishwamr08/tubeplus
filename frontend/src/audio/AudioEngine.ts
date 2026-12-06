import type { AudioDSPSettings } from '../types';

export interface WebAudioTelemetry {
  active: boolean;
  sampleRate: number | null;
  channelCount: number | null;
  pcmFormat: string;
  resampler: string;
  dspSummary: string;
  reasonUnavailable?: string;
}

/**
 * Web Audio API DSP graph for TubePlus-owned and CORS-permitted authorized streams:
 * MediaElementAudioSourceNode -> Bass (Lowshelf 120Hz) -> Mid (Peaking 1kHz) ->
 * Treble (Highshelf 6kHz) -> StereoPannerNode -> GainNode -> AudioContext.destination.
 */
export class TubePlusAudioEngine {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private midFilter: BiquadFilterNode | null = null;
  private trebleFilter: BiquadFilterNode | null = null;
  private panner: StereoPannerNode | null = null;
  private gainNode: GainNode | null = null;
  private attachedEl: HTMLMediaElement | null = null;
  private unavailableReason = '';

  attach(el: HTMLMediaElement, settings: AudioDSPSettings): boolean {
    if (this.attachedEl === el && this.ctx) {
      this.applySettings(settings);
      return true;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      this.unavailableReason = 'Web Audio API unavailable in this browser';
      return false;
    }

    try {
      this.detach();
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(el);

      const bass = ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 120;

      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 1.0;

      const treble = ctx.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 6000;

      const gain = ctx.createGain();

      let panner: StereoPannerNode | null = null;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        source.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(panner);
        panner.connect(gain);
      } else {
        source.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(gain);
      }
      gain.connect(ctx.destination);

      this.ctx = ctx;
      this.source = source;
      this.bassFilter = bass;
      this.midFilter = mid;
      this.trebleFilter = treble;
      this.panner = panner;
      this.gainNode = gain;
      this.attachedEl = el;
      this.unavailableReason = '';
      this.applySettings(settings);
      return true;
    } catch (err) {
      this.unavailableReason = err instanceof Error ? err.message : 'Unable to initialize Web Audio DSP';
      return false;
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  applySettings(settings: AudioDSPSettings) {
    if (!this.ctx) return;
    if (this.gainNode) this.gainNode.gain.value = Math.max(0, Math.min(2, settings.gain));
    if (this.bassFilter) this.bassFilter.gain.value = Math.max(-12, Math.min(12, settings.bassDb));
    if (this.midFilter) this.midFilter.gain.value = Math.max(-12, Math.min(12, settings.midDb));
    if (this.trebleFilter) this.trebleFilter.gain.value = Math.max(-12, Math.min(12, settings.trebleDb));
    if (this.panner) this.panner.pan.value = Math.max(-1, Math.min(1, settings.pan));
  }

  getTelemetry(settings: AudioDSPSettings): WebAudioTelemetry {
    if (!this.ctx) {
      return {
        active: false,
        sampleRate: null,
        channelCount: null,
        pcmFormat: 'Unavailable',
        resampler: 'Unavailable',
        dspSummary: 'Bypassed / Direct Browser Audio',
        reasonUnavailable: this.unavailableReason || 'Not attached',
      };
    }

    const chCount = this.ctx.destination.channelCount || null;
    return {
      active: true,
      sampleRate: this.ctx.sampleRate || null,
      channelCount: chCount,
      pcmFormat: 'Float32 PCM (Web Audio Graph)',
      resampler: `Browser AudioContext (${this.ctx.sampleRate} Hz)`,
      dspSummary: `Gain ${settings.gain.toFixed(2)}x | Bass ${settings.bassDb >= 0 ? '+' : ''}${settings.bassDb}dB | Mid ${settings.midDb >= 0 ? '+' : ''}${settings.midDb}dB | Treble ${settings.trebleDb >= 0 ? '+' : ''}${settings.trebleDb}dB | Pan ${settings.pan.toFixed(1)}`,
    };
  }

  detach() {
    try {
      this.source?.disconnect();
      this.bassFilter?.disconnect();
      this.midFilter?.disconnect();
      this.trebleFilter?.disconnect();
      this.panner?.disconnect();
      this.gainNode?.disconnect();
      if (this.ctx && this.ctx.state !== 'closed') {
        void this.ctx.close().catch(() => {});
      }
    } catch {
      // ignore cleanup errors
    }
    this.ctx = null;
    this.source = null;
    this.bassFilter = null;
    this.midFilter = null;
    this.trebleFilter = null;
    this.panner = null;
    this.gainNode = null;
    this.attachedEl = null;
  }
}
