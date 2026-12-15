import React, { createContext, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, getStoredToken, setStoredToken } from '../api/client';
import type { UserProfile, YouTubeConnection } from '../types';
import { saveDeviceSettings, normalizeLanguage } from '../utils/settings';

interface SessionOptions {
  youtubeConnected?: boolean;
  youtubeChannel?: YouTubeConnection;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  authModalOpen: boolean;
  youtubePermissionNote: string | null;
  clearYouTubePermissionNote: () => void;
  setYouTubePermissionNote: (note: string | null) => void;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, displayName?: string) => Promise<void>;
  setSession: (token: string, user: UserProfile, opts?: SessionOptions) => void;
  logout: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(getStoredToken()));
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [youtubePermissionNote, setYoutubePermissionNote] = useState<string | null>(null);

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
      });
    } catch {
      // keep local device settings if offline or unauthorized
    }
  };

  const refreshProfile = async () => {
    try {
      const profile = await api.getProfile();
      setUser(profile);
      void syncUserPrefsToDevice();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setStoredToken(null);
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const onAuthExpired = () => {
      setStoredToken(null);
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
      'watch-later',
      'liked',
      'youtube-liked',
      'user-playlists',
      'creator-dashboard',
      'user-preferences',
      'recommendations',
      'notifications',
      'search-history',
    ]) {
      qc.removeQueries({ queryKey: [key] });
    }
  };

  const setSession = (token: string, nextUser: UserProfile, opts?: SessionOptions) => {
    clearUserScopedCache();
    setStoredToken(token);
    setUser(nextUser);
    if (opts && typeof opts.youtubeConnected === 'boolean') {
      const accountState = {
        connected: opts.youtubeConnected,
        googleLinked: Boolean(nextUser.googleSub),
        hasReadScope: opts.youtubeConnected,
        channel: opts.youtubeChannel,
      };
      qc.setQueryData(['youtube-account'], accountState);
      qc.setQueryData(['youtube-account-status'], accountState);
    }
    setAuthModalOpen(false);
    void syncUserPrefsToDevice();
  };

  const login = async (email: string, password: string) => {
    const res = await api.login({ email, password });
    setSession(res.token, res.user);
  };

  const register = async (username: string, email: string, password: string, displayName?: string) => {
    const res = await api.register({ username, email, password, displayName });
    setSession(res.token, res.user);
  };

  const logout = () => {
    void api.logout().catch(() => {});
    setStoredToken(null);
    setUser(null);
    setYoutubePermissionNote(null);
    clearUserScopedCache();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authModalOpen,
        youtubePermissionNote,
        clearYouTubePermissionNote: () => setYoutubePermissionNote(null),
        setYouTubePermissionNote: setYoutubePermissionNote,
        openAuthModal: () => setAuthModalOpen(true),
        closeAuthModal: () => setAuthModalOpen(false),
        login,
        register,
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
