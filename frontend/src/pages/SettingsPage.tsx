import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HardDrive,
  LogOut,
  Moon,
  PictureInPicture2,
  PlayCircle,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  User as UserIcon,
  X,
  Youtube,
} from 'lucide-react';
import { api, getApiBaseUrl, setCustomBackendUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { formatBytes, formatSubscribers } from '../utils/format';
import { getDownloadStorageUsage, useDownloads } from '../utils/downloads';
import {
  useDeviceSettings,
  type DownloadQualitySetting,
  type PlaybackQualitySetting,
} from '../utils/settings';
import { isNativeApp, isNativePiPSupported } from '../native/capacitor';

export function SettingsPage() {
  const { user, openAuthModal, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [settings, updateSettings] = useDeviceSettings();
  const downloads = useDownloads(user?.id);

  const [pipSupported, setPipSupported] = useState(true);
  const [storageStats, setStorageStats] = useState<{
    usedBytes: number;
    availableBytes: number | null;
    fileCount: number;
  }>({ usedBytes: 0, availableBytes: null, fileCount: 0 });
  const [backendUrlInput, setBackendUrlInput] = useState(() => getApiBaseUrl());
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  const ytAccountQ = useQuery({
    queryKey: ['youtube-account', user?.id],
    queryFn: api.getYouTubeAccount,
    enabled: Boolean(user),
  });

  const prefsQ = useQuery({
    queryKey: ['user-preferences', user?.id],
    queryFn: api.getPreferences,
    enabled: Boolean(user),
  });

  const saveBackendPrefsMutation = useMutation({
    mutationFn: api.savePreferences,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['user-preferences'] });
    },
  });

  useEffect(() => {
    void isNativePiPSupported().then(setPipSupported);
  }, []);

  useEffect(() => {
    void getDownloadStorageUsage(user?.id).then(setStorageStats);
  }, [user?.id, downloads.length]);

  const persistSetting = (patch: Partial<typeof settings>) => {
    const next = updateSettings(patch);
    if (user && prefsQ.data) {
      saveBackendPrefsMutation.mutate({
        ...prefsQ.data,
        theme,
        pipEnabled: next.pipEnabled,
        defaultQuality: next.defaultQuality,
        autoplayEnabled: next.autoplayEnabled,
        downloadQuality: next.downloadQuality,
        aiPersonalizationEnabled: next.aiPersonalizationEnabled,
        notifyComments: next.notificationsEnabled,
        notifySubscriptions: next.notificationsEnabled,
        notifyUploads: next.notificationsEnabled,
      });
    }
    showToast('Setting saved');
  };

  const handleClearCache = async () => {
    qc.clear();
    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {
        // ignore cache API errors
      }
    }
    showToast('Application cache cleared');
  };

  const handleSaveBackendUrl = () => {
    try {
      setCustomBackendUrl(backendUrlInput);
      void qc.invalidateQueries();
      showToast(backendUrlInput.trim() ? 'Backend HTTPS URL updated' : 'Backend URL reset to default');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid HTTPS backend URL');
    }
  };

  const ytConn = ytAccountQ.data?.connected ? ytAccountQ.data.channel : undefined;

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-24 md:pb-12 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
          Manage your TubePlus account, playback, Picture-in-Picture, offline downloads, and app preferences.
        </p>
      </div>

      {/* SECTION 1: ACCOUNT */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 space-y-4">
        <div className="text-xs font-bold uppercase tracking-wider text-[#ff0000] flex items-center gap-2">
          <UserIcon className="w-4 h-4" />
          <span>Account</span>
        </div>

        {user ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#e5e5e5] dark:border-[#2a2a2a]">
              <div className="flex items-center gap-3 min-w-0">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt={user.displayName} className="w-11 h-11 rounded-full object-cover shrink-0" />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-[#ff0000] text-white font-bold flex items-center justify-center shrink-0">
                    {(user.displayName || user.username).charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{user.displayName || user.username}</div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">{user.email}</div>
                  <div className="text-[11px] text-blue-500 flex items-center gap-1 mt-0.5">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{user.googleSub ? 'Google Account Connected' : `Signed in (${user.authProvider || 'local'})`}</span>
                  </div>
                </div>
              </div>
              <Link
                to="/profile"
                className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
              >
                Manage Profile
              </Link>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#e5e5e5] dark:border-[#2a2a2a]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#ff0000]/10 text-[#ff0000] flex items-center justify-center shrink-0">
                  <Youtube className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium">Connected YouTube Account</div>
                  {ytConn ? (
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                      {ytConn.channelTitle} • {formatSubscribers(ytConn.subscriberCount, ytConn.hiddenSubscriberCount)}
                    </div>
                  ) : (
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                      Not connected (optional read-only YouTube channel sync)
                    </div>
                  )}
                </div>
              </div>
              <Link
                to="/profile?tab=youtube"
                className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
              >
                {ytConn ? 'Manage Channel' : 'Connect YouTube'}
              </Link>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  logout();
                  showToast('Signed out of TubePlus');
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-red-500/10 hover:bg-red-500/20 text-red-500 text-xs font-medium"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">
              Sign in with Google to sync your profile, playlists, watch history, and YouTube channel.
            </div>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-5 py-2.5 rounded-full bg-[#ff0000] text-white text-xs font-medium"
            >
              Sign in
            </button>
          </div>
        )}
      </section>

      {/* SECTION 2: PLAYBACK */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 space-y-4">
        <div className="text-xs font-bold uppercase tracking-wider text-[#ff0000] flex items-center gap-2">
          <PlayCircle className="w-4 h-4" />
          <span>Playback</span>
        </div>

        <div className="space-y-4 text-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="font-medium flex items-center gap-2">
                <PictureInPicture2 className="w-4 h-4 text-[#888]" />
                <span>Picture-in-Picture</span>
              </div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                {pipSupported
                  ? 'Continue watching supported TubePlus & Media3 playback in a floating window when leaving the app.'
                  : 'Picture-in-Picture is not supported by this browser/device.'}
              </p>
            </div>
            <select
              aria-label="Picture-in-Picture"
              value={settings.pipEnabled ? 'enabled' : 'disabled'}
              onChange={(e) => persistSetting({ pipEnabled: e.target.value === 'enabled' })}
              className="px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none shrink-0"
            >
              <option value="enabled">Enable Picture-in-Picture</option>
              <option value="disabled">Disable Picture-in-Picture</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a]">
            <div>
              <div className="font-medium">Default playback quality</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Preferred resolution for adaptive TubePlus streams (embedded videos adjust quality automatically).
              </p>
            </div>
            <select
              aria-label="Default playback quality"
              value={settings.defaultQuality}
              onChange={(e) => persistSetting({ defaultQuality: e.target.value as PlaybackQualitySetting })}
              className="px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none shrink-0"
            >
              <option value="auto">Auto</option>
              <option value="1080p">1080p</option>
              <option value="720p">720p</option>
              <option value="480p">480p</option>
              <option value="360p">360p</option>
            </select>
          </div>

          <label className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] cursor-pointer">
            <div>
              <div className="font-medium">Autoplay next video</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Automatically advance to the next video in your queue or Up Next list.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.autoplayEnabled}
              onChange={(e) => persistSetting({ autoplayEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#ff0000]"
            />
          </label>

          <label className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] cursor-pointer">
            <div>
              <div className="font-medium">TubePlus personalized For You ranking</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Rank For You recommendations using your TubePlus watch history and liked categories.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.aiPersonalizationEnabled}
              onChange={(e) => persistSetting({ aiPersonalizationEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#ff0000]"
            />
          </label>
        </div>
      </section>

      {/* SECTION 3: DOWNLOADS */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 space-y-4">
        <div className="text-xs font-bold uppercase tracking-wider text-[#ff0000] flex items-center gap-2">
          <Download className="w-4 h-4" />
          <span>Downloads</span>
        </div>

        <div className="space-y-4 text-sm">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-medium">Downloaded videos</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {storageStats.fileCount} authorized offline video{storageStats.fileCount === 1 ? '' : 's'} saved on this device.
              </p>
            </div>
            <Link
              to="/downloads"
              className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
            >
              Open Downloads
            </Link>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a]">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-4 h-4 text-[#888]" />
              <div>
                <div className="font-medium">Storage usage</div>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  Used: {formatBytes(storageStats.usedBytes)}
                  {storageStats.availableBytes !== null ? ` • Available: ${formatBytes(storageStats.availableBytes)}` : ''}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a]">
            <div>
              <div className="font-medium">Download quality for authorized media</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Applies only to TubePlus uploads and explicitly authorized downloadable streams.
              </p>
            </div>
            <select
              aria-label="Download quality"
              value={settings.downloadQuality}
              onChange={(e) => persistSetting({ downloadQuality: e.target.value as DownloadQualitySetting })}
              className="px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none shrink-0"
            >
              <option value="highest">Highest available</option>
              <option value="1080p">1080p</option>
              <option value="720p">720p</option>
              <option value="480p">480p</option>
              <option value="360p">360p</option>
            </select>
          </div>
        </div>
      </section>

      {/* SECTION 4: APP */}
      <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 space-y-4">
        <div className="text-xs font-bold uppercase tracking-wider text-[#ff0000] flex items-center gap-2">
          <Smartphone className="w-4 h-4" />
          <span>App</span>
        </div>

        <div className="space-y-4 text-sm">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              {theme === 'dark' ? <Moon className="w-4 h-4 text-[#888]" /> : <Sun className="w-4 h-4 text-[#888]" />}
              <div>
                <div className="font-medium">Dark theme</div>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  TubePlus red-and-black dark appearance ({theme === 'dark' ? 'Enabled' : 'Light mode'}).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                showToast(`Switched to ${theme === 'dark' ? 'light' : 'dark'} theme`);
              }}
              className="px-4 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
            >
              {theme === 'dark' ? 'Dark (Switch to Light)' : 'Light (Switch to Dark)'}
            </button>
          </div>

          <label className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] cursor-pointer">
            <div>
              <div className="font-medium">Notifications</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                In-app alerts for comments, new subscribers, and creator upload processing.
              </p>
            </div>
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) => persistSetting({ notificationsEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#ff0000]"
            />
          </label>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a]">
            <div>
              <div className="font-medium">Clear cache</div>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Clears temporary app caches without signing you out or deleting downloads.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Cache</span>
            </button>
          </div>

          <div className="pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] space-y-2">
            <div className="font-medium text-xs text-[#606060] dark:text-[#aaaaaa]">
              TubePlus Backend Server URL (HTTPS) {isNativeApp() ? '— Android Configured' : ''}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={backendUrlInput}
                onChange={(e) => setBackendUrlInput(e.target.value)}
                placeholder="https://tubeplus-backend.onrender.com"
                className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs outline-none"
              />
              <button
                type="button"
                onClick={handleSaveBackendUrl}
                className="px-4 min-h-[40px] py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium shrink-0"
              >
                Save Server URL
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] flex flex-wrap items-center justify-between gap-3 text-xs text-[#606060] dark:text-[#aaaaaa]">
            <div>App version: <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">1.0.0</strong></div>
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => setLegalModal('privacy')} className="hover:underline inline-flex items-center gap-1">
                <Shield className="w-3.5 h-3.5" />
                <span>Privacy Policy</span>
              </button>
              <button type="button" onClick={() => setLegalModal('terms')} className="hover:underline inline-flex items-center gap-1">
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Terms and Conditions</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {legalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setLegalModal(null)}>
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] p-5 space-y-3 relative max-h-[85dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              className="absolute right-3 top-3 p-2 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
            <h2 className="text-lg font-bold">
              {legalModal === 'privacy' ? 'TubePlus Privacy Policy' : 'TubePlus Terms and Conditions'}
            </h2>
            {legalModal === 'privacy' ? (
              <div className="text-xs text-[#606060] dark:text-[#cccccc] space-y-2 leading-relaxed">
                <p>
                  TubePlus uses Google OAuth 2.0 (`openid`, `email`, `profile`) to authenticate your account and optionally requests read-only YouTube access (`youtube.readonly`) to display your channel metadata, playlists, and subscriptions.
                </p>
                <p>
                  Your Google Client Secret is stored exclusively on the backend server and is never included in the Android APK or web client. Your watch history, TubePlus playlists, likes, and saved videos are isolated to your authenticated user ID.
                </p>
                <p>
                  You can disconnect your YouTube channel or permanently delete your TubePlus account at any time from Profile & Security, or revoke access directly in{' '}
                  <a
                    href="https://myaccount.google.com/permissions"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-500 hover:underline"
                  >
                    Google Account Permissions
                  </a>
                  . See the{' '}
                  <a
                    href="https://policies.google.com/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-500 hover:underline"
                  >
                    Google Privacy Policy
                  </a>
                  .
                </p>
              </div>
            ) : (
              <div className="text-xs text-[#606060] dark:text-[#cccccc] space-y-2 leading-relaxed">
                <p>
                  TubePlus plays public YouTube videos exclusively through the official YouTube IFrame Player API and retrieves public metadata, channel statistics, and comments via the official YouTube Data API v3.
                </p>
                <p>
                  Offline downloads in TubePlus are restricted strictly to user-owned TubePlus Creator uploads and explicitly authorized downloadable media. TubePlus does not bypass YouTube embedding restrictions, ads, or stream protections.
                </p>
                <p>
                  By using YouTube features inside TubePlus, you also agree to the{' '}
                  <a
                    href="https://www.youtube.com/t/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-500 hover:underline"
                  >
                    YouTube Terms of Service
                  </a>
                  .
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
