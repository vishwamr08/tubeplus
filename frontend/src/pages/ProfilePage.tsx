import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CheckCircle2, Link2, Settings, Unlink, Youtube } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import type { UserPreferences } from '../types';

const ALL_CATEGORIES = ['Programming', 'Education', 'Science', 'Technology', 'Music', 'Entertainment', 'Documentary', 'Gaming'];
const ALL_SOURCES = [
  { id: 'own', label: 'TubePlus Library' },
  { id: 'peertube', label: 'PeerTube' },
  { id: 'archive', label: 'Internet Archive' },
  { id: 'wikimedia', label: 'Wikimedia Commons' },
  { id: 'youtube', label: 'YouTube' },
];

export function ProfilePage() {
  const { user, openAuthModal, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();

  const [prefs, setPrefs] = useState<UserPreferences | null>(null);

  useEffect(() => {
    if (searchParams.get('yt') === 'connected') {
      showToast('YouTube channel connected');
    } else if (searchParams.get('yt_error')) {
      showToast(searchParams.get('yt_error') || 'YouTube connection failed');
    }
  }, [searchParams]);

  const ytAccountQuery = useQuery({
    queryKey: ['youtube-account', user?.id],
    queryFn: api.getYouTubeAccount,
    enabled: Boolean(user),
  });

  const prefsQuery = useQuery({
    queryKey: ['user-preferences', user?.id],
    queryFn: api.getPreferences,
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (prefsQuery.data) {
      setPrefs(prefsQuery.data);
    }
  }, [prefsQuery.data]);

  const savePrefsMutation = useMutation({
    mutationFn: (next: UserPreferences) => api.savePreferences(next),
    onSuccess: (saved) => {
      setPrefs(saved);
      void qc.invalidateQueries({ queryKey: ['user-preferences'] });
      showToast('Preferences saved');
    },
    onError: () => showToast('Failed saving preferences'),
  });

  const disconnectYTMutation = useMutation({
    mutationFn: api.disconnectYouTube,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['youtube-account'] });
      showToast('YouTube channel disconnected');
    },
  });

  const handleConnectYouTube = async () => {
    try {
      const res = await api.getYouTubeConnectUrl();
      if (!res.enabled || !res.authUrl) {
        showToast(res.error || 'Google OAuth is not configured on backend');
        return;
      }
      window.location.href = res.authUrl;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start YouTube connection');
    }
  };

  if (!user) {
    return (
      <div className="py-20 text-center px-4">
        <h1 className="text-xl font-bold mb-2">Your TubePlus Profile</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in with Google or your TubePlus account to manage your connected YouTube channel and preferences.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
        >
          Sign in
        </button>
      </div>
    );
  }

  const ytConn = ytAccountQuery.data?.channel;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 pb-12 space-y-6">
      {/* Account Card */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt={user.displayName} className="w-16 h-16 rounded-full object-cover" />
          ) : (
            <div className="w-16 h-16 rounded-full bg-[#ff0000] text-white text-2xl font-bold flex items-center justify-center">
              {(user.displayName || user.username).charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="text-xl font-bold">{user.displayName || user.username}</h1>
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">{user.email}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727]">@{user.username}</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-500">
                <CheckCircle2 className="w-3 h-3" />
                {user.googleSub ? 'Google Identity Linked' : `Auth: ${user.authProvider || 'local'}`}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/diagnostics"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Media Diagnostics</span>
          </Link>
          <button
            type="button"
            onClick={logout}
            className="px-4 py-2 rounded-full text-xs font-medium text-red-500 bg-red-500/10 hover:bg-red-500/20"
          >
            Sign out
          </button>
        </div>
      </section>

      {/* Separate YouTube Channel Connection */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Youtube className="w-5 h-5 text-[#ff0000]" />
              <span>Connected YouTube Channel</span>
            </h2>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 max-w-xl">
              Optional separate OAuth consent requesting only read-only YouTube channel details (`youtube.readonly`). Connecting does not grant YouTube Premium or alter YouTube ads.
            </p>
          </div>

          {ytConn ? (
            <button
              type="button"
              onClick={() => disconnectYTMutation.mutate()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-red-500/10 text-red-500 hover:bg-red-500/20"
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>Disconnect YouTube</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnectYouTube}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] hover:opacity-90"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Connect YouTube Account</span>
            </button>
          )}
        </div>

        {ytConn && (
          <div className="mt-4 pt-4 border-t border-[#e5e5e5] dark:border-[#2e2e2e] flex items-center gap-4">
            {ytConn.thumbnailUrl && (
              <img src={ytConn.thumbnailUrl} alt={ytConn.channelTitle} className="w-14 h-14 rounded-full object-cover" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-bold text-base">{ytConn.channelTitle}</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {ytConn.channelHandle || ytConn.channelId} • {ytConn.subscriberCount.toLocaleString()} subscribers •{' '}
                {ytConn.videoCount.toLocaleString()} videos
              </div>
              {ytConn.description && (
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 line-clamp-2">{ytConn.description}</p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* TubePlus Preferences */}
      {prefs && (
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-5">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Settings className="w-4 h-4" />
            <span>TubePlus Preferences</span>
          </h2>

          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.autoplayEnabled}
                onChange={(e) => setPrefs({ ...prefs, autoplayEnabled: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Autoplay next video</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.aiPersonalizationEnabled}
                onChange={(e) => setPrefs({ ...prefs, aiPersonalizationEnabled: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Groq AI personalized recommendations</span>
            </label>
            <button
              type="button"
              onClick={toggleTheme}
              className="px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
            >
              Theme: {theme === 'dark' ? 'Dark' : 'Light'}
            </button>
          </div>

          <div>
            <div className="text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-2">Preferred Categories</div>
            <div className="flex flex-wrap gap-2">
              {ALL_CATEGORIES.map((cat) => {
                const active = prefs.preferredCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setPrefs({
                        ...prefs,
                        preferredCategories: active
                          ? prefs.preferredCategories.filter((c) => c !== cat)
                          : [...prefs.preferredCategories, cat],
                      })
                    }
                    className={`px-3 py-1 rounded-full text-xs font-medium ${
                      active
                        ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                        : 'bg-[#f2f2f2] dark:bg-[#272727]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-2">Preferred Sources</div>
            <div className="flex flex-wrap gap-2">
              {ALL_SOURCES.map((src) => {
                const active = prefs.preferredSources.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() =>
                      setPrefs({
                        ...prefs,
                        preferredSources: active
                          ? prefs.preferredSources.filter((s) => s !== src.id)
                          : [...prefs.preferredSources, src.id],
                      })
                    }
                    className={`px-3 py-1 rounded-full text-xs font-medium ${
                      active ? 'bg-[#065fd4] text-white' : 'bg-[#f2f2f2] dark:bg-[#272727]'
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => savePrefsMutation.mutate({ ...prefs, theme })}
              disabled={savePrefsMutation.isPending}
              className="px-5 py-2 rounded-full bg-[#065fd4] hover:bg-[#0553ba] text-white text-sm font-medium disabled:opacity-60"
            >
              {savePrefsMutation.isPending ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
