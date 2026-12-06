import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Network } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';

export const NATIVE_DEEP_LINK_BASE = 'com.tubeplus.app://app';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getOAuthRedirectOrigin(): string {
  return isNativeApp() ? NATIVE_DEEP_LINK_BASE : window.location.origin;
}

export async function openOAuthUrl(authUrl: string): Promise<void> {
  if (isNativeApp()) {
    await Browser.open({ url: authUrl, presentationStyle: 'popover' });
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
    if (window.location.pathname === '/' || !canGoBack) {
      void App.exitApp();
      return;
    }
    window.history.back();
  });

  const urlHandlePromise = App.addListener('appUrlOpen', ({ url }) => {
    if (!url || !url.startsWith(NATIVE_DEEP_LINK_BASE)) return;
    void Browser.close().catch(() => {});
    const relative = url.slice(NATIVE_DEEP_LINK_BASE.length) || '/';
    opts.onNavigate(relative.startsWith('/') ? relative : `/${relative}`);
  });

  return () => {
    for (const fn of cleanups) fn();
    void netHandlePromise.then((h) => h.remove()).catch(() => {});
    void backHandlePromise.then((h) => h.remove()).catch(() => {});
    void urlHandlePromise.then((h) => h.remove()).catch(() => {});
  };
}
