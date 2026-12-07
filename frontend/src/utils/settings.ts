import { useEffect, useState } from 'react';
import { setNativePiPState } from '../native/capacitor';

export type PlaybackQualitySetting = 'auto' | '1080p' | '720p' | '480p' | '360p';
export type DownloadQualitySetting = 'highest' | '1080p' | '720p' | '480p' | '360p';

export interface DeviceSettings {
  pipEnabled: boolean;
  defaultQuality: PlaybackQualitySetting;
  autoplayEnabled: boolean;
  downloadQuality: DownloadQualitySetting;
  aiPersonalizationEnabled: boolean;
  notificationsEnabled: boolean;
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
};

export function loadDeviceSettings(): DeviceSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<DeviceSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveDeviceSettings(patch: Partial<DeviceSettings>): DeviceSettings {
  const next = { ...loadDeviceSettings(), ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  void setNativePiPState({ enabled: next.pipEnabled, playing: false });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: next }));
  }
  return next;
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
    return () => window.removeEventListener(SETTINGS_EVENT, onChange);
  }, []);

  const update = (patch: Partial<DeviceSettings>) => {
    const next = saveDeviceSettings(patch);
    setSettings(next);
    return next;
  };

  return [settings, update];
}
