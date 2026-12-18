export interface TabTransitionSample {
  from: string;
  to: string;
  durationMs: number;
  preservedScroll: boolean;
  timestamp: number;
}

declare global {
  interface Window {
    __TUBEPLUS_PERF__?: {
      startupMs?: number;
      tabTransitions: TabTransitionSample[];
    };
  }
}

function ensureStore() {
  if (typeof window === 'undefined') return null;
  if (!window.__TUBEPLUS_PERF__) {
    window.__TUBEPLUS_PERF__ = { tabTransitions: [] };
  }
  return window.__TUBEPLUS_PERF__;
}

export function markStartupComplete(): void {
  const store = ensureStore();
  if (!store || typeof performance === 'undefined') return;
  if (store.startupMs === undefined) {
    store.startupMs = Math.round(performance.now() * 10) / 10;
  }
}

export function recordTabTransition(from: string, to: string, startMs: number, preservedScroll: boolean): void {
  const store = ensureStore();
  if (!store || typeof performance === 'undefined') return;
  requestAnimationFrame(() => {
    const durationMs = Math.round((performance.now() - startMs) * 10) / 10;
    store.tabTransitions.push({
      from,
      to,
      durationMs,
      preservedScroll,
      timestamp: Date.now(),
    });
    if (store.tabTransitions.length > 50) {
      store.tabTransitions.splice(0, store.tabTransitions.length - 50);
    }
  });
}
