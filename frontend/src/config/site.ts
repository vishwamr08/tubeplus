export const APP_NAME = 'TubePlus';
export const APP_TAGLINE = 'Independent video discovery, playback & personal library';
export const DEFAULT_PRODUCTION_URL = 'https://tubeplus-frontend.onrender.com';
export const SUPPORT_EMAIL = 'vishwamr948@gmail.com';
export const LEGAL_EFFECTIVE_DATE = 'December 22, 2026';

/**
 * Returns the canonical public origin for homepage, privacy, and terms links.
 * Set VITE_PUBLIC_APP_URL (e.g. https://tubeplus.app) once a custom domain is connected;
 * otherwise keeps the active origin (or Render fallback during SSR/tests).
 */
export function getPublicAppUrl(): string {
  const envUrl = (import.meta.env.VITE_PUBLIC_APP_URL as string | undefined)?.trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return DEFAULT_PRODUCTION_URL;
}
