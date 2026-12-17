import { useEffect, useState } from 'react';
import { setNativePiPState } from '../native/capacitor';

export type PlaybackQualitySetting = 'auto' | '1080p' | '720p' | '480p' | '360p';
export type DownloadQualitySetting = 'highest' | '1080p' | '720p' | '480p' | '360p';
export type LanguageSetting = 'en';

export const SUPPORTED_LANGUAGES: Array<{ code: LanguageSetting; label: string }> = [
  { code: 'en', label: 'English' },
];

export interface DeviceSettings {
  pipEnabled: boolean;
  defaultQuality: PlaybackQualitySetting;
  autoplayEnabled: boolean;
  downloadQuality: DownloadQualitySetting;
  aiPersonalizationEnabled: boolean;
  notificationsEnabled: boolean;
  dataSaverEnabled: boolean;
  language: LanguageSetting;
  historyPaused: boolean;
}

const SETTINGS_KEY = 'tubeplus_settings_v1';
const SETTINGS_EVENT = 'tubeplus-settings-changed';

const DEFAULT_SETTINGS: DeviceSettings = {
  pipEnabled: true,
  defaultQuality: 'auto',
  autoplayEnabled: true,
  downloadQuality: '720p',
  aiPersonalizationEnabled: true,
  notificationsEnabled: true,
  dataSaverEnabled: false,
  language: 'en',
  historyPaused: false,
};

export function normalizeLanguage(raw?: string): LanguageSetting {
  return raw === 'en' ? 'en' : 'en';
}

export function loadDeviceSettings(): DeviceSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<DeviceSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      language: normalizeLanguage(parsed.language),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveDeviceSettings(patch: Partial<DeviceSettings>): DeviceSettings {
  const merged = { ...loadDeviceSettings(), ...patch };
  const next: DeviceSettings = {
    ...merged,
    language: normalizeLanguage(merged.language),
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next.language;
  }
  void setNativePiPState({ enabled: next.pipEnabled, playing: false });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next }));
  }
  return next;
}

export function optimizeThumbnailUrl(url: string, dataSaverEnabled: boolean): string {
  if (!url || !dataSaverEnabled) return url;
  if (url.includes('i.ytimg.com/vi/') || url.includes('i9.ytimg.com/vi/')) {
    return url.replace(/\/(maxresdefault|sddefault|hqdefault)(\.[a-z]+)(\?.*)?$/i, '/mqdefault$2$3');
  }
  return url;
}

export function useDeviceSettings(): [DeviceSettings, (patch: Partial<DeviceSettings>) => DeviceSettings] {
  const [settings, setSettings] = useState<DeviceSettings>(() => loadDeviceSettings());

  useEffect(() => {
    const onChange = (e: Event) => {
      const custom = e as CustomEvent<DeviceSettings>;
      if (custom.detail) {
        setSettings(custom.detail);
      } else {
        setSettings(loadDeviceSettings());
      }
    };
    window.addEventListener(SETTINGS_EVENT, onChange);
    return () => window.removeEventListener('tubeplus-settings-changed', onChange);
  }, []);

  const update = (patch: Partial<DeviceSettings>) => {
    const next = saveDeviceSettings(patch);
    setSettings(next);
    return next;
  };

  return [settings, update];
}
