import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Network } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export const NATIVE_DEEP_LINK_BASE = 'com.tubeplus.app://app';

export interface NativeDownloadEvent {
  videoId: string;
  status: 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedBytesPerSec?: number;
  quality: string;
  fileUri: string;
  error: string;
}

interface TubePlusNativePlugin {
  setPipState(opts: { enabled: boolean; playing: boolean; aspectWidth?: number; aspectHeight?: number }): Promise<{ ok: boolean }>;
  isPipSupported(): Promise<{ supported: boolean }>;
  enterPip(opts?: { aspectWidth?: number; aspectHeight?: number }): Promise<{ entered: boolean }>;
  openMedia3Player(opts: { url: string; title: string; positionSeconds?: number; enterPip?: boolean }): Promise<void>;
  startDownload(opts: { videoId: string; url: string; quality: string; authToken?: string }): Promise<{ started: boolean; filePath: string }>;
  pauseDownload(opts: { videoId: string }): Promise<void>;
  cancelDownload(opts: { videoId: string }): Promise<void>;
  exportDownload(opts: { videoId: string; filename?: string }): Promise<{ exported: boolean; uri?: string }>;
  deleteDownload(opts: { videoId: string }): Promise<{ deleted: boolean }>;
  getStorageStats(): Promise<{ usedBytes: number; availableBytes: number; fileCount: number }>;
  addListener(eventName: 'pipModeChanged', cb: (data: { active: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'downloadProgress', cb: (data: NativeDownloadEvent) => void): Promise<PluginListenerHandle>;
}

const TubePlusNative = registerPlugin<TubePlusNativePlugin>('TubePlusNative');

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function convertNativeFileSrc(fileUri: string): string {
  if (!fileUri) return '';
  if (!isNativeApp()) return fileUri;
  try {
    return Capacitor.convertFileSrc(fileUri);
  } catch {
    return fileUri;
  }
}

export async function isNativePiPSupported(): Promise<boolean> {
  if (!isNativeApp()) return typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);
  try {
    const res = await TubePlusNative.isPipSupported();
    return Boolean(res.supported);
  } catch {
    return false;
  }
}

export async function setNativePiPState(opts: {
  enabled: boolean;
  playing: boolean;
  aspectWidth?: number;
  aspectHeight?: number;
}): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await TubePlusNative.setPipState(opts);
  } catch {
    // ignore if unavailable
  }
}

export async function enterNativePiP(aspectWidth = 16, aspectHeight = 9): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await TubePlusNative.enterPip({ aspectWidth, aspectHeight });
    return Boolean(res.entered);
  } catch {
    return false;
  }
}

export async function openNativeMedia3Player(opts: {
  url: string;
  title: string;
  positionSeconds?: number;
  enterPip?: boolean;
}): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await TubePlusNative.openMedia3Player(opts);
    return true;
  } catch {
    return false;
  }
}

export async function startNativeDownload(opts: {
  videoId: string;
  url: string;
  quality: string;
  authToken?: string;
}): Promise<{ started: boolean; filePath: string }> {
  return TubePlusNative.startDownload(opts);
}

export async function exportNativeDownload(videoId: string, filename?: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const res = await TubePlusNative.exportDownload({ videoId, filename });
    return Boolean(res.exported);
  } catch {
    return false;
  }
}

export async function pauseNativeDownload(videoId: string): Promise<void> {
  return TubePlusNative.pauseDownload({ videoId });
}

export async function cancelNativeDownload(videoId: string): Promise<void> {
  return TubePlusNative.cancelDownload({ videoId });
}

export async function deleteNativeDownload(videoId: string): Promise<boolean> {
  try {
    const res = await TubePlusNative.deleteDownload({ videoId });
    return Boolean(res.deleted);
  } catch {
    return false;
  }
}

export async function getNativeStorageStats(): Promise<{ usedBytes: number; availableBytes: number; fileCount: number } | null> {
  if (!isNativeApp()) return null;
  try {
    return await TubePlusNative.getStorageStats();
  } catch {
    return null;
  }
}

export function listenNativeDownloads(cb: (ev: NativeDownloadEvent) => void): () => void {
  if (!isNativeApp()) return () => {};
  const handlePromise = TubePlusNative.addListener('downloadProgress', cb);
  return () => {
    void handlePromise.then((h) => h.remove()).catch(() => {});
  };
}

export function getOAuthRedirectOrigin(): string {
  return isNativeApp() ? NATIVE_DEEP_LINK_BASE : window.location.origin;
}

export async function openOAuthUrl(authUrl: string): Promise<void> {
  if (isNativeApp()) {
    await Browser.open({ url: authUrl });
    return;
  }
  window.location.href = authUrl;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isNativeApp()) {
    await Browser.open({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function exitAnyFullscreen(): boolean {
  const doc = document as unknown as {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void>;
  };
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
    return true;
  }
  if (doc.webkitFullscreenElement) {
    void doc.webkitExitFullscreen?.().catch(() => {});
    return true;
  }
  return false;
}

export function initNativeShell(opts: {
  onNavigate: (path: string) => void;
  onOnlineChange: (online: boolean) => void;
  onPiPChange?: (active: boolean) => void;
}): () => void {
  const cleanups: Array<() => void> = [];

  const handleOnline = () => opts.onOnlineChange(true);
  const handleOffline = () => opts.onOnlineChange(false);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  cleanups.push(() => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  });

  const handlePipDomEvent = (e: Event) => {
    const custom = e as CustomEvent<{ active?: boolean }>;
    opts.onPiPChange?.(Boolean(custom.detail?.active));
  };
  window.addEventListener('tubeplus-pip-change', handlePipDomEvent);
  cleanups.push(() => {
    window.removeEventListener('tubeplus-pip-change', handlePipDomEvent);
  });

  if (!isNativeApp()) {
    return () => {
      for (const fn of cleanups) fn();
    };
  }

  void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
  void StatusBar.setBackgroundColor({ color: '#0f0f0f' }).catch(() => {});
  void SplashScreen.hide().catch(() => {});

  void Network.getStatus()
    .then((st) => opts.onOnlineChange(st.connected))
    .catch(() => {});

  const netHandlePromise = Network.addListener('networkStatusChange', (st) => {
    opts.onOnlineChange(st.connected);
  });

  const backHandlePromise = App.addListener('backButton', ({ canGoBack }) => {
    if (exitAnyFullscreen()) {
      return;
    }
    if (window.location.pathname === '/') {
      void App.exitApp();
      return;
    }
    if (!canGoBack) {
      opts.onNavigate('/');
      return;
    }
    window.history.back();
  });

  let lastHandledDeepLink = '';
  const handleDeepLinkUrl = (url?: string | null) => {
    if (!url || !url.startsWith(NATIVE_DEEP_LINK_BASE)) return;
    if (url === lastHandledDeepLink) return;
    lastHandledDeepLink = url;
    void Browser.close().catch(() => {});
    const relative = url.slice(NATIVE_DEEP_LINK_BASE.length) || '/';
    opts.onNavigate(relative.startsWith('/') ? relative : `/${relative}`);
  };

  void App.getLaunchUrl()
    .then((res) => handleDeepLinkUrl(res?.url))
    .catch(() => {});

  const urlHandlePromise = App.addListener('appUrlOpen', ({ url }) => {
    handleDeepLinkUrl(url);
  });

  const browserHandlePromise = Browser.addListener('browserFinished', () => {
    window.dispatchEvent(new CustomEvent('tubeplus-oauth-browser-closed'));
  });

  return () => {
    for (const fn of cleanups) fn();
    void netHandlePromise.then((h) => h.remove()).catch(() => {});
    void backHandlePromise.then((h) => h.remove()).catch(() => {});
    void urlHandlePromise.then((h) => h.remove()).catch(() => {});
    void browserHandlePromise.then((h) => h.remove()).catch(() => {});
  };
}
