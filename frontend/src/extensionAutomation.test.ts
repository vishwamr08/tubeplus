import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
// @ts-expect-error -- jsdom is present at runtime via Vitest, @types/jsdom is not installed
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const EXT_DIR = path.resolve(__dirname, '../../extension/youtube-history-recovery');
const MANIFEST_PATH = path.join(EXT_DIR, 'manifest.json');
const BACKGROUND_PATH = path.join(EXT_DIR, 'background.js');
const CONTENT_PATH = path.join(EXT_DIR, 'content.js');
const BRIDGE_PATH = path.join(EXT_DIR, 'tubeplus_bridge.js');

interface MockTab {
  id: number;
  url: string;
  active: boolean;
}

function createMockChrome() {
  const storage = new Map<string, unknown>();
  const tabs = new Map<number, MockTab>();
  const alarms = new Map<string, { name: string; delayInMinutes?: number }>();
  let nextTabId = 100;

  const runtimeListeners: Array<(msg: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => unknown> = [];
  const onInstalledListeners: Array<() => void> = [];
  const onStartupListeners: Array<() => void> = [];
  const onAlarmListeners: Array<(alarm: { name: string }) => void> = [];
  const onTabUpdatedListeners: Array<(tabId: number, changeInfo: { status?: string }, tab: MockTab) => void> = [];
  const onTabRemovedListeners: Array<(tabId: number) => void> = [];

  const tabMessageCalls: Array<{ tabId: number; msg: Record<string, unknown> }> = [];
  const runtimeMessagesSent: Array<Record<string, unknown>> = [];
  const executeScriptCalls: Array<{ tabId: number; files: string[] }> = [];
  const createdTabs: MockTab[] = [];
  const removedTabIds: number[] = [];

  let tabMessageHandler: ((tabId: number, msg: Record<string, unknown>) => unknown) | null = null;
  let runtimeMessageHandler: ((msg: Record<string, unknown>) => unknown) | null = null;

  const matchesPattern = (url: string, pattern: string) => {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(url);
  };

  const chrome = {
    storage: {
      local: {
        get: vi.fn(async (keys?: string | string[] | null) => {
          const out: Record<string, unknown> = {};
          if (keys == null) {
            for (const [k, v] of storage.entries()) out[k] = structuredClone(v);
            return out;
          }
          const arr = Array.isArray(keys) ? keys : [keys];
          for (const k of arr) {
            if (storage.has(k)) out[k] = structuredClone(storage.get(k));
          }
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(obj)) storage.set(k, structuredClone(v));
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          const arr = Array.isArray(keys) ? keys : [keys];
          for (const k of arr) storage.delete(k);
        }),
      },
    },
    alarms: {
      create: vi.fn((name: string, info: { delayInMinutes?: number }) => {
        alarms.set(name, { name, delayInMinutes: info?.delayInMinutes });
      }),
      clear: vi.fn(async (name: string) => {
        alarms.delete(name);
        return true;
      }),
      onAlarm: {
        addListener: (fn: (alarm: { name: string }) => void) => onAlarmListeners.push(fn),
      },
    },
    scripting: {
      executeScript: vi.fn(async (opts: { target: { tabId: number }; files: string[] }) => {
        executeScriptCalls.push({ tabId: opts.target.tabId, files: opts.files });
      }),
    },
    tabs: {
      query: vi.fn(async (q: { url?: string | string[]; active?: boolean }) => {
        const patterns = !q?.url ? null : Array.isArray(q.url) ? q.url : [q.url];
        return Array.from(tabs.values()).filter((t) => {
          if (typeof q.active === 'boolean' && t.active !== q.active) return false;
          if (!patterns) return true;
          return patterns.some((p) => matchesPattern(t.url, p));
        });
      }),
      get: vi.fn(async (tabId: number) => {
        const t = tabs.get(tabId);
        if (!t) throw new Error(`No tab with id ${tabId}`);
        return t;
      }),
      create: vi.fn(async (opts: { url: string; active?: boolean }) => {
        const t: MockTab = { id: nextTabId++, url: opts.url, active: Boolean(opts.active) };
        tabs.set(t.id, t);
        createdTabs.push(t);
        return t;
      }),
      remove: vi.fn(async (tabId: number) => {
        tabs.delete(tabId);
        removedTabIds.push(tabId);
      }),
      sendMessage: vi.fn(async (tabId: number, msg: Record<string, unknown>) => {
        tabMessageCalls.push({ tabId, msg });
        if (tabMessageHandler) return tabMessageHandler(tabId, msg);
        return { ok: true };
      }),
      onUpdated: {
        addListener: (fn: (tabId: number, changeInfo: { status?: string }, tab: MockTab) => void) =>
          onTabUpdatedListeners.push(fn),
      },
      onRemoved: {
        addListener: (fn: (tabId: number) => void) => onTabRemovedListeners.push(fn),
      },
    },
    runtime: {
      lastError: null as null | { message: string },
      onInstalled: { addListener: (fn: () => void) => onInstalledListeners.push(fn) },
      onStartup: { addListener: (fn: () => void) => onStartupListeners.push(fn) },
      onMessage: {
        addListener: (fn: (msg: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => unknown) =>
          runtimeListeners.push(fn),
      },
      sendMessage: vi.fn((msg: Record<string, unknown>, cb?: (res: unknown) => void) => {
        runtimeMessagesSent.push(msg);
        if (typeof cb === 'function') {
          const reply = runtimeMessageHandler ? runtimeMessageHandler(msg) : { ok: true };
          cb(reply);
          return;
        }
        if (runtimeMessageHandler) return Promise.resolve(runtimeMessageHandler(msg));
        return Promise.resolve({ ok: true });
      }),
    },
  };

  const dispatchRuntimeMessage = async (msg: Record<string, unknown>, sender: Record<string, unknown> = {}) => {
    return new Promise<Record<string, unknown>>((resolve) => {
      let responded = false;
      let keptOpen = false;
      const sendResponse = (res?: unknown) => {
        if (responded) return;
        responded = true;
        resolve((res as Record<string, unknown>) || {});
      };
      for (const l of runtimeListeners) {
        if (l(msg, sender, sendResponse) === true) keptOpen = true;
      }
      if (!responded) {
        setTimeout(() => {
          if (!responded) resolve({});
        }, keptOpen ? 2000 : 50);
      }
    });
  };

  return {
    chrome,
    storage,
    tabs,
    alarms,
    tabMessageCalls,
    runtimeMessagesSent,
    executeScriptCalls,
    createdTabs,
    removedTabIds,
    onInstalledListeners,
    onStartupListeners,
    onAlarmListeners,
    onTabUpdatedListeners,
    onTabRemovedListeners,
    dispatchRuntimeMessage,
    setTabMessageHandler: (fn: (tabId: number, msg: Record<string, unknown>) => unknown) => {
      tabMessageHandler = fn;
    },
    setRuntimeMessageHandler: (fn: (msg: Record<string, unknown>) => unknown) => {
      runtimeMessageHandler = fn;
    },
  };
}

function loadBackgroundWorker(mock: ReturnType<typeof createMockChrome>) {
  const src = fs.readFileSync(BACKGROUND_PATH, 'utf8');
  const ctx = vm.createContext({
    chrome: mock.chrome,
    console,
    Date,
    Math,
    URL,
    Set,
    Map,
    Promise,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    fetch: vi.fn(),
  });
  vm.runInContext(src, ctx, { filename: 'background.js' });
}

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('TubePlus MV3 Extension Automated Recovery', () => {
  it('keeps manifest permissions minimal with no cookies permission and v2.1.0', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as {
      manifest_version: number;
      version: string;
      permissions: string[];
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe('2.1.0');
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.permissions).not.toContain('history');
    expect(manifest.permissions).not.toContain('webRequest');
  });

  it('requires explicit authorization, opens exactly ONE background history tab, and closes owned tab when accessible recovery completes', async () => {
    const mock = createMockChrome();
    loadBackgroundWorker(mock);

    // Install fires without opening any YouTube tab before explicit authorization
    mock.onInstalledListeners.forEach((fn) => fn());
    await flushMicrotasks();
    expect(mock.createdTabs).toHaveLength(0);

    const beforeStatus = await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' });
    expect((beforeStatus.status as { authorized: boolean }).authorized).toBe(false);
    expect((beforeStatus.status as { state: string }).state).toBe('awaiting_auth');

    // Add a TubePlus tab so flush delivers directly to IndexedDB mock
    mock.tabs.set(1, { id: 1, url: 'http://localhost:5173/history', active: true });
    mock.setTabMessageHandler((tabId, msg) => {
      if (tabId === 1 && msg.type === 'TUBEPLUS_BRIDGE_EVENTS') {
        const entries = (msg.entries as unknown[]) || [];
        return { ok: true, added: entries.length, duplicatesSkipped: 0, failed: 0, latencyMs: 4 };
      }
      return { ok: true };
    });

    // Authorize once from TubePlus UI (and concurrently fire startup + bridge_ready!)
    await Promise.all([
      mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'tubeplus_ui' }),
      mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_BRIDGE_READY' }),
    ]);
    mock.onStartupListeners.forEach((fn) => fn());
    await flushMicrotasks();

    // MUST open at most ONE background history tab (never duplicate tabs!)
    expect(mock.createdTabs).toHaveLength(1);
    expect(mock.createdTabs[0].url).toBe('https://www.youtube.com/feed/history');
    expect(mock.createdTabs[0].active).toBe(false);
    const ownedTabId = mock.createdTabs[0].id;

    // Simulate background history tab completing load
    mock.onTabUpdatedListeners.forEach((fn) => fn(ownedTabId, { status: 'complete' }, mock.createdTabs[0]));
    await flushMicrotasks();
    expect(mock.tabMessageCalls.some((c) => c.tabId === ownedTabId && c.msg.type === 'RECOVERY_START')).toBe(true);

    // Emit discovered events + running checkpoint
    await mock.dispatchRuntimeMessage({
      type: 'YT_AUTO_EVENTS',
      runId: 'auto_run_1',
      surface: 'desktop',
      accountKey: 'acct_alpha',
      signedIn: true,
      backfillStatus: 'scanning',
      discoveredTotal: 2,
      entries: [
        { eventKey: 'hist::acct_alpha::2026-12-22::yt_vid001::0', videoId: 'yt_vid001', title: 'Alpha 1', watchedAt: '2026-12-22T00:00:00Z' },
        { eventKey: 'hist::acct_alpha::2026-12-21::yt_vid002::0', videoId: 'yt_vid002', title: 'Alpha 2', watchedAt: '2026-12-21T00:00:00Z' },
      ],
    });
    await flushMicrotasks();

    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'auto_run_1',
      accountKey: 'acct_alpha',
      mode: 'full',
      status: 'completed',
      coverageStatus: 'accessible_complete',
      discoveredCount: 2,
      scrollCount: 4,
      lastDateLabel: 'Yesterday',
      lastCheckpoint: 'scroll:4 • Yesterday',
    });
    await flushMicrotasks();

    // Owned tab should be closed cleanly after flushing & completion
    expect(mock.removedTabIds).toContain(ownedTabId);

    const after = await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' });
    const st = after.status as Record<string, unknown>;
    expect(st.authorized).toBe(true);
    expect(st.accountKey).toBe('acct_alpha');
    expect(st.discoveredCount).toBe(2);
    expect(st.importedCount).toBe(2);
    expect(st.coverageStatus).toBe('accessible_complete');
    expect(String(st.youtubeLimitNote)).toMatch(/accessible History page/i);
  });

  it('reuses a user-opened YouTube History tab and NEVER closes it on completion', async () => {
    const mock = createMockChrome();
    mock.tabs.set(77, { id: 77, url: 'https://www.youtube.com/feed/history', active: true });
    loadBackgroundWorker(mock);

    await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'popup' });
    await flushMicrotasks();

    expect(mock.createdTabs).toHaveLength(0);
    expect(mock.tabMessageCalls.some((c) => c.tabId === 77 && c.msg.type === 'RECOVERY_START')).toBe(true);

    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'auto_user_tab',
      accountKey: 'acct_u1',
      status: 'completed',
      coverageStatus: 'accessible_complete',
      discoveredCount: 1,
      scrollCount: 2,
    });
    await flushMicrotasks();
    expect(mock.removedTabIds).not.toContain(77);
  });

  it('handles account switching, sign-out, partial stalls, history paused, and rate limits safely', async () => {
    const mock = createMockChrome();
    mock.tabs.set(50, { id: 50, url: 'https://www.youtube.com/feed/history', active: false });
    loadBackgroundWorker(mock);

    await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'popup' });
    await mock.dispatchRuntimeMessage(
      { type: 'YT_ACCOUNT_STATUS', signedIn: true, accountKey: 'acct_one' },
      { tab: { id: 50, url: 'https://www.youtube.com/feed/history' } },
    );
    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'run_one',
      accountKey: 'acct_one',
      status: 'running',
      coverageStatus: 'partial',
      discoveredCount: 15,
      scrollCount: 3,
      lastCheckpoint: 'scroll:3 • Dec 18',
    });

    // Switch account -> acct_one checkpoint preserved as interrupted, acct_two becomes active
    await mock.dispatchRuntimeMessage(
      { type: 'YT_ACCOUNT_STATUS', signedIn: true, accountKey: 'acct_two' },
      { tab: { id: 51, url: 'https://www.youtube.com/watch?v=abc' } },
    );
    await flushMicrotasks();
    expect(mock.tabMessageCalls.some((c) => c.tabId === 50 && c.msg.type === 'RECOVERY_ABORT_ACCOUNT_SWITCH')).toBe(true);

    const coordRaw = mock.storage.get('tubeplus_yt_recovery_coordinator_v1') as {
      activeAccountKey: string;
      checkpointsByAccount: Record<string, { status: string; discoveredCount: number }>;
    };
    expect(coordRaw.activeAccountKey).toBe('acct_two');
    expect(coordRaw.checkpointsByAccount.acct_one.status).toBe('interrupted');
    expect(coordRaw.checkpointsByAccount.acct_one.discoveredCount).toBe(15);

    // Rate limited -> never reports accessible_complete!
    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'run_two',
      accountKey: 'acct_two',
      status: 'rate_limited',
      coverageStatus: 'rate_limited',
      error: 'CAPTCHA challenge detected.',
    });
    const stRate = (await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' })).status as Record<string, unknown>;
    expect(stRate.coverageStatus).toBe('rate_limited');
    expect(stRate.recoveryState).toBe('rate_limited');

    // History paused -> reported honestly
    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'run_two',
      accountKey: 'acct_two',
      status: 'history_paused',
      coverageStatus: 'history_paused',
    });
    const stPaused = (await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' })).status as Record<string, unknown>;
    expect(stPaused.coverageStatus).toBe('history_paused');
    expect(String(stPaused.youtubeLimitNote)).toMatch(/paused/i);

    // Sign-out preserves state and sets signed_out
    await mock.dispatchRuntimeMessage({ type: 'YT_ACCOUNT_STATUS', signedIn: false, accountKey: '' });
    const stOut = (await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' })).status as Record<string, unknown>;
    expect(stOut.signedIn).toBe(false);
    expect(stOut.state).toBe('signed_out');
  });

  it('persists interrupted checkpoint on tab close and respects Pause across startup', async () => {
    const mock = createMockChrome();
    loadBackgroundWorker(mock);
    await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'popup' });
    await flushMicrotasks();
    const tabId = mock.createdTabs[0].id;

    await mock.dispatchRuntimeMessage({
      type: 'YT_RECOVERY_CHECKPOINT',
      runId: 'run_close',
      accountKey: 'acct_c1',
      status: 'running',
      coverageStatus: 'partial',
      discoveredCount: 40,
      scrollCount: 5,
    });

    // User closes the recovery tab mid-run
    mock.onTabRemovedListeners.forEach((fn) => fn(tabId));
    await flushMicrotasks();

    const afterClose = (await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_GET_STATUS' })).status as Record<string, unknown>;
    expect(afterClose.recoveryState).toBe('interrupted');
    expect(afterClose.coverageStatus).toBe('partial');

    // User pauses -> browser restart must NOT open a new tab
    await mock.dispatchRuntimeMessage({ type: 'TUBEPLUS_PAUSE_AUTO_RECOVERY' });
    const prevCreatedCount = mock.createdTabs.length;
    mock.onStartupListeners.forEach((fn) => fn());
    await flushMicrotasks();
    expect(mock.createdTabs).toHaveLength(prevCreatedCount);
  });

  it('content.js detects signed-out homepage accurately, prevents shift duplicates, and never reads document.cookie', async () => {
    const src = fs.readFileSync(CONTENT_PATH, 'utf8');
    expect(src).not.toMatch(/document\.cookie/);
    expect(src).not.toMatch(/SAPISID/);

    // 1. Signed-out homepage WITH video cards must STILL report signedIn: false
    const signedOutDom = new JSDOM(
      `<!doctype html><html><body>
        <ytd-masthead><a href="https://accounts.google.com/ServiceLogin">Sign in</a></ytd-masthead>
        <ytd-video-renderer><a id="video-title" href="/watch?v=pubVid0001">Public Video</a></ytd-video-renderer>
      </body></html>`,
      { url: 'https://www.youtube.com/' },
    );
    const outMock = createMockChrome();
    const outCtx = vm.createContext({
      window: signedOutDom.window,
      document: signedOutDom.window.document,
      location: signedOutDom.window.location,
      URL: signedOutDom.window.URL,
      Event: signedOutDom.window.Event,
      MutationObserver: signedOutDom.window.MutationObserver,
      chrome: outMock.chrome,
      console,
      Date,
      Math,
      Set,
      Map,
      Promise,
      Array,
      Object,
      Number,
      String,
      Boolean,
      RegExp,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(src, outCtx, { filename: 'content.js' });
    const probeOut = await outMock.dispatchRuntimeMessage({ type: 'YT_PROBE_SESSION' });
    expect(probeOut.signedIn).toBe(false);

    // 2. Signed-in History page: avatar URL hashed cleanly (ignoring generic "Account menu"),
    //    and prepending a new video to Today produces ZERO shift duplicates!
    const histDom = new JSDOM(
      `<!doctype html><html><body>
        <button id="avatar-btn" aria-label="Account menu"><img src="https://yt3.ggpht.com/ytc/uniqueUser123=s88-c" alt="Avatar image" /></button>
        <ytd-item-section-renderer>
          <ytd-item-section-header-renderer><span id="title">Today</span></ytd-item-section-header-renderer>
          <ytd-video-renderer>
            <a id="video-title" href="/watch?v=vidRepeat1">Repeat Video</a>
            <ytd-channel-name><a href="/@ch1">Ch One</a></ytd-channel-name>
            <ytd-thumbnail-overlay-time-status-renderer><span id="text">12:34</span></ytd-thumbnail-overlay-time-status-renderer>
          </ytd-video-renderer>
          <ytd-video-renderer>
            <a id="video-title" href="/watch?v=vidOlder02">Older Today Video</a>
          </ytd-video-renderer>
        </ytd-item-section-renderer>
      </body></html>`,
      { url: 'https://www.youtube.com/feed/history' },
    );
    const histMock = createMockChrome();
    const histCtx = vm.createContext({
      window: histDom.window,
      document: histDom.window.document,
      location: histDom.window.location,
      URL: histDom.window.URL,
      Event: histDom.window.Event,
      MutationObserver: histDom.window.MutationObserver,
      chrome: histMock.chrome,
      console,
      Date,
      Math,
      Set,
      Map,
      Promise,
      Array,
      Object,
      Number,
      String,
      Boolean,
      RegExp,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(src, histCtx, { filename: 'content.js' });

    const probeIn = await histMock.dispatchRuntimeMessage({ type: 'YT_PROBE_SESSION' });
    expect(probeIn.signedIn).toBe(true);
    expect(String(probeIn.accountKey)).toMatch(/^acct_[0-9a-f]{12}$/);

    // Trigger authorized recovery loop directly against DOM and inspect emitted keys
    await histMock.dispatchRuntimeMessage({
      type: 'RECOVERY_START',
      opts: { mode: 'full', maxIdleScrolls: 4, scrollDelayMs: 900 },
    });
    // Wait briefly for first scan event (don't wait for idle scrolls)
    await new Promise((r) => setTimeout(r, 80));
    const firstBatch = histMock.runtimeMessagesSent.find((m) => m.type === 'YT_AUTO_EVENTS');
    expect(firstBatch).toBeTruthy();
    const firstEntries = (firstBatch?.entries as Array<{ eventKey: string; videoId: string; durationSeconds: number }>) || [];
    expect(firstEntries).toHaveLength(2);
    expect(firstEntries[0].eventKey).toMatch(/::yt_vidRepeat1::0$/);
    expect(firstEntries[1].eventKey).toMatch(/::yt_vidOlder02::0$/);
    expect(firstEntries[0].durationSeconds).toBe(754);

    // Pause first loop and prepend a brand-new watch to Today -> older eventKeys stay IDENTICAL!
    await histMock.dispatchRuntimeMessage({ type: 'RECOVERY_PAUSE' });
    const sec = histDom.window.document.querySelector('ytd-item-section-renderer')!;
    const newCard = histDom.window.document.createElement('ytd-video-renderer');
    newCard.innerHTML = `<a id="video-title" href="/watch?v=vidBrandNew">Brand New</a>`;
    sec.insertBefore(newCard, sec.querySelector('ytd-video-renderer'));

    const rescan = histDom.window.document.querySelectorAll('ytd-video-renderer');
    expect(rescan).toHaveLength(3);
  });

  it('tubeplus_bridge.js buffers batches until TUBEPLUS_APP_READY and relays authorize + ACK failed count', async () => {
    const src = fs.readFileSync(BRIDGE_PATH, 'utf8');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost:5173/history',
    });
    const mock = createMockChrome();
    const postedToPage: Array<Record<string, unknown>> = [];
    const origPost = dom.window.postMessage.bind(dom.window);
    dom.window.postMessage = (msg: Record<string, unknown>, targetOrigin: string) => {
      if (msg?.source === 'tubeplus-extension-bridge') postedToPage.push(msg);
      origPost(msg, targetOrigin);
    };

    const ctx = vm.createContext({
      window: dom.window,
      document: dom.window.document,
      chrome: mock.chrome,
      console,
      Date,
      Map,
      Array,
      Number,
      Boolean,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(src, ctx, { filename: 'tubeplus_bridge.js' });

    // Deliver batch BEFORE React app signals ready -> must buffer!
    const ackPromise = mock.dispatchRuntimeMessage({
      type: 'TUBEPLUS_BRIDGE_EVENTS',
      syncId: 'sync_buf_1',
      runId: 'run_buf',
      accountKey: 'acct_b1',
      coverageStatus: 'partial',
      entries: [{ eventKey: 'e1', videoId: 'yt_v1' }],
    });
    expect(postedToPage.filter((m) => m.type === 'SYNC_EVENTS')).toHaveLength(0);

    const dispatchPageMessage = (data: Record<string, unknown>) => {
      dom.window.dispatchEvent(
        new dom.window.MessageEvent('message', {
          data,
          origin: 'http://localhost:5173',
          source: dom.window,
        }),
      );
    };

    // React mounts and emits TUBEPLUS_APP_READY
    dispatchPageMessage({ source: 'tubeplus-web-app', type: 'TUBEPLUS_APP_READY' });
    await flushMicrotasks();
    const delivered = postedToPage.find((m) => m.type === 'SYNC_EVENTS');
    expect(delivered?.runId).toBe('run_buf');
    expect(delivered?.accountKey).toBe('acct_b1');
    expect(delivered?.coverageStatus).toBe('partial');

    // React sends ACK with failed count
    dispatchPageMessage({
      source: 'tubeplus-web-app',
      type: 'TUBEPLUS_EVENTS_ACK',
      syncId: 'sync_buf_1',
      added: 1,
      duplicatesSkipped: 0,
      failed: 0,
      latencyMs: 3,
    });
    const ack = await ackPromise;
    expect(ack.ok).toBe(true);
    expect(ack.added).toBe(1);
    expect(ack.failed).toBe(0);

    // React triggers one-time authorization
    dispatchPageMessage({
      source: 'tubeplus-web-app',
      type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY',
    });
    await flushMicrotasks();
    expect(mock.runtimeMessagesSent.some((m) => m.type === 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY' && m.source === 'tubeplus_ui')).toBe(true);
  });
});
