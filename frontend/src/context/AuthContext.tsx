import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, getStoredToken, setStoredToken, setStoredYouTubeSyncToken } from '../api/client';
import type { TakeoutImportStatusRecord, UserProfile, YouTubeConnection } from '../types';
import { saveDeviceSettings, normalizeLanguage } from '../utils/settings';
import { isNativeApp, openOAuthUrl } from '../native/capacitor';
import { setRecoveryAccountContext } from '../utils/historyRecoveryCoordinator';

interface SessionOptions {
  youtubeConnected?: boolean;
  youtubeHasReadScope?: boolean;
  grantedScopes?: string[];
  youtubeChannel?: YouTubeConnection;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  takeoutStatus: TakeoutImportStatusRecord | null;
  refreshTakeoutStatus: () => Promise<TakeoutImportStatusRecord | null>;
  authModalOpen: boolean;
  signingInWithGoogle: boolean;
  googleAuthError: string | null;
  youtubePermissionNote: string | null;
  clearGoogleAuthError: () => void;
  clearYouTubePermissionNote: () => void;
  setYouTubePermissionNote: (note: string | null) => void;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  signInWithGoogle: (returnTo?: string) => Promise<void>;
  setSession: (token: string, user: UserProfile, opts?: SessionOptions) => void;
  logout: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const CACHED_PROFILE_KEY = 'tubeplus_cached_profile_v1';

function readCachedProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(CACHED_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (!parsed?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: UserProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(CACHED_PROFILE_KEY);
      return;
    }
    localStorage.setItem(
      CACHED_PROFILE_KEY,
      JSON.stringify({
        id: profile.id,
        username: profile.username,
        email: profile.email,
        displayName: profile.displayName,
        avatarUrl: profile.avatarUrl,
        role: profile.role,
        googleSub: profile.googleSub,
        createdAt: profile.createdAt,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(getStoredToken()));
  const [takeoutStatus, setTakeoutStatus] = useState<TakeoutImportStatusRecord | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [signingInWithGoogle, setSigningInWithGoogle] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null);
  const [youtubePermissionNote, setYoutubePermissionNote] = useState<string | null>(null);
  const googleAuthLockRef = useRef(false);

  const syncUserPrefsToDevice = async () => {
    try {
      const prefs = await api.getPreferences();
      saveDeviceSettings({
        pipEnabled: prefs.pipEnabled ?? true,
        autoplayEnabled: prefs.autoplayEnabled ?? true,
        aiPersonalizationEnabled: prefs.aiPersonalizationEnabled ?? true,
        defaultQuality: (prefs.defaultQuality as 'auto' | '1080p' | '720p' | '480p' | '360p') || 'auto',
        downloadQuality: (prefs.downloadQuality as 'highest' | '1080p' | '720p' | '480p' | '360p') || '720p',
        dataSaverEnabled: prefs.dataSaverEnabled ?? false,
        language: normalizeLanguage(prefs.language),
        historyPaused: prefs.historyPaused ?? false,
      });
    } catch {
      // keep local device settings if offline or unauthorized
    }
  };

  const refreshTakeoutStatus = async (): Promise<TakeoutImportStatusRecord | null> => {
    if (!getStoredToken()) {
      setTakeoutStatus(null);
      return null;
    }
    try {
      const st = await api.getTakeoutStatus();
      setTakeoutStatus(st);
      qc.setQueryData(['takeout-status', st.userId], st);
      return st;
    } catch {
      return null;
    }
  };

  const refreshProfile = async () => {
    try {
      const profile = await api.getProfile();
      setUser(profile);
      writeCachedProfile(profile);
      void syncUserPrefsToDevice();
      void refreshTakeoutStatus();
      setRecoveryAccountContext({
        user: profile,
        trigger: 'reconnect',
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setStoredToken(null);
        writeCachedProfile(null);
        setUser(null);
      } else {
        // Offline or transient startup error: preserve the signed-in user identity for offline Downloads & History
        const cached = readCachedProfile();
        if (cached) {
          setUser((prev) => prev || cached);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const onAuthExpired = () => {
      setStoredToken(null);
      writeCachedProfile(null);
      setUser(null);
    };
    window.addEventListener('tubeplus-auth-expired', onAuthExpired);
    if (!getStoredToken()) {
      setLoading(false);
      return () => window.removeEventListener('tubeplus-auth-expired', onAuthExpired);
    }
    void refreshProfile();
    return () => window.removeEventListener('tubeplus-auth-expired', onAuthExpired);
  }, []);

  const clearUserScopedCache = () => {
    for (const key of [
      'home',
      'home-shorts-shelf',
      'shorts-feed',
      'subscriptions',
      'youtube-subscriptions-feed',
      'sidebar-yt-subs',
      'youtube-account',
      'youtube-account-status',
      'youtube-account-details',
      'history',
      'imported-history',
      'takeout-status',
      'watch-later',
      'liked',
      'youtube-liked',
      'user-playlists',
      'user-preferences',
      'recommendations',
      'recommendation-feedback',
      'creator-dashboard',
      'notifications',
    ]) {
      qc.removeQueries({ queryKey: [key] });
    }
  };

  const setSession = (token: string, nextUser: UserProfile, opts?: SessionOptions) => {
    const switchingUser = Boolean(user?.id && user.id !== nextUser.id);
    clearUserScopedCache();
    setStoredToken(token);
    if (switchingUser && (!opts || opts.youtubeConnected === false)) {
      setStoredYouTubeSyncToken(null);
    }
    setUser(nextUser);
    writeCachedProfile(nextUser);
    setGoogleAuthError(null);
    setSigningInWithGoogle(false);
    googleAuthLockRef.current = false;
    if (opts && typeof opts.youtubeConnected === 'boolean') {
      const hasRead =
        typeof opts.youtubeHasReadScope === 'boolean' ? opts.youtubeHasReadScope : opts.youtubeConnected;
      const accountState = {
        connected: opts.youtubeConnected,
        googleLinked: Boolean(nextUser.googleSub),
        hasReadScope: hasRead,
        grantedScopes: opts.grantedScopes,
        channel: opts.youtubeChannel,
      };
      qc.setQueryData(['youtube-account'], accountState);
      qc.setQueryData(['youtube-account-status'], accountState);
    }
    setAuthModalOpen(false);
    void syncUserPrefsToDevice();
    void refreshTakeoutStatus();
    setRecoveryAccountContext({
      user: nextUser,
      youtubeConnected: opts?.youtubeConnected,
      youtubeHasReadScope: opts?.youtubeHasReadScope ?? opts?.youtubeConnected,
      youtubeChannel: opts?.youtubeChannel ?? null,
      trigger: switchingUser ? 'account_switch' : 'auth_success',
    });
  };

  const signInWithGoogle = async (returnTo?: string) => {
    if (googleAuthLockRef.current) return;
    googleAuthLockRef.current = true;
    setGoogleAuthError(null);
    setSigningInWithGoogle(true);
    try {
      const current = `${window.location.pathname}${window.location.search}`;
      const resolvedReturn =
        returnTo || (!current.startsWith('/auth') ? current : '/');
      try {
        sessionStorage.setItem('tubeplus_oauth_return', resolvedReturn || '/');
      } catch {
        // ignore storage errors
      }
      const res = await api.getGoogleAuthUrl();
      if (!res.enabled || !res.authUrl) {
        const msg = res.error || 'Google sign-in is temporarily unavailable.';
        setGoogleAuthError(msg);
        setAuthModalOpen(true);
        return;
      }
      await openOAuthUrl(res.authUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start Google Sign-In';
      setGoogleAuthError(msg);
      setAuthModalOpen(true);
    } finally {
      if (!isNativeApp()) {
        setSigningInWithGoogle(false);
        googleAuthLockRef.current = false;
      } else {
        setSigningInWithGoogle(false);
        googleAuthLockRef.current = false;
      }
    }
  };

  const logout = () => {
    void api.logout().catch(() => {});
    setStoredToken(null);
    setStoredYouTubeSyncToken(null);
    writeCachedProfile(null);
    setUser(null);
    setTakeoutStatus(null);
    setGoogleAuthError(null);
    setYoutubePermissionNote(null);
    clearUserScopedCache();
    setRecoveryAccountContext({
      user: null,
      youtubeConnected: false,
      youtubeHasReadScope: false,
      youtubeChannel: null,
      trigger: 'account_switch',
    });
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        takeoutStatus,
        refreshTakeoutStatus,
        authModalOpen,
        signingInWithGoogle,
        googleAuthError,
        youtubePermissionNote,
        clearGoogleAuthError: () => setGoogleAuthError(null),
        clearYouTubePermissionNote: () => setYoutubePermissionNote(null),
        setYouTubePermissionNote: setYoutubePermissionNote,
        openAuthModal: () => {
          setGoogleAuthError(null);
          setAuthModalOpen(true);
        },
        closeAuthModal: () => {
          setGoogleAuthError(null);
          setAuthModalOpen(false);
        },
        signInWithGoogle,
        setSession,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
