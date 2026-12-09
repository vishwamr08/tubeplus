import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  HelpCircle,
  Info,
  LogOut,
  MessageSquarePlus,
  Moon,
  PictureInPicture2,
  PlayCircle,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  User as UserIcon,
  Wifi,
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
  SUPPORTED_LANGUAGES,
  useDeviceSettings,
  type DownloadQualitySetting,
  type LanguageSetting,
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
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | 'about' | 'help' | 'feedback' | null>(null);
  const [fbCategory, setFbCategory] = useState('general');
  const [fbMessage, setFbMessage] = useState('');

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

  const feedbackMutation = useMutation({
    mutationFn: () =>
      api.submitFeedback({
        category: fbCategory,
        message: fbMessage.trim(),
        appVersion: '1.0.0',
        platform: isNativeApp() ? 'android' : 'web',
      }),
    onSuccess: () => {
      setFbMessage('');
      setLegalModal(null);
      showToast('Thank you! Your feedback has been submitted.');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to submit feedback right now'),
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
        dataSaverEnabled: next.dataSaverEnabled,
        language: next.language,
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

          <label className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] cursor-pointer">
            <div className="flex items-start gap-2.5">
              <Wifi className="w-4 h-4 text-[#888] mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">Data-saving mode</div>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  Caps adaptive video quality at 360p, loads lighter thumbnails, and disables background Shorts preloading and auto-prefetch.
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Data-saving mode"
              checked={settings.dataSaverEnabled}
              onChange={(e) => persistSetting({ dataSaverEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#ff0000] shrink-0"
            />
          </label>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a]">
            <div className="flex items-start gap-2.5">
              <Globe className="w-4 h-4 text-[#888] mt-0.5 shrink-0" />
              <div>
                <div className="font-medium">Language</div>
                <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                  Interface language (only fully supported translations are listed).
                </p>
              </div>
            </div>
            <select
              aria-label="Interface language"
              value={settings.language}
              onChange={(e) => persistSetting({ language: e.target.value as LanguageSetting })}
              className="px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none shrink-0"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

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
            <div>
              App version: <strong className="text-[#0f0f0f] dark:text-[#f1f1f1]">1.0.0</strong>{' '}
              <span className="px-2 py-0.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] ml-1">
                {isNativeApp() ? 'Android App' : 'Web App'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" onClick={() => setLegalModal('about')} className="hover:underline inline-flex items-center gap-1">
                <Info className="w-3.5 h-3.5" />
                <span>About TubePlus</span>
              </button>
              <button type="button" onClick={() => setLegalModal('help')} className="hover:underline inline-flex items-center gap-1">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Help</span>
              </button>
              <button type="button" onClick={() => setLegalModal('feedback')} className="hover:underline inline-flex items-center gap-1">
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Feedback</span>
              </button>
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

          <div className="pt-3 border-t border-[#e5e5e5] dark:border-[#2a2a2a] rounded-xl bg-[#f8f8f8] dark:bg-[#141414] p-3.5 text-xs text-[#606060] dark:text-[#aaaaaa] space-y-1">
            <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#ff0000]" />
              <span>Privacy Information</span>
            </div>
            <p>
              TubePlus stores your watch history, playlists, and preferences under your authenticated profile, uses official Google OAuth read-only permissions when you connect YouTube, and never embeds secrets in the client or APK.{' '}
              <Link to="/profile?tab=settings" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                Manage profile privacy
              </Link>
              .
            </p>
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
            <h2 className="text-lg font-bold pr-8">
              {legalModal === 'privacy'
                ? 'TubePlus Privacy Policy'
                : legalModal === 'terms'
                ? 'TubePlus Terms and Conditions'
                : legalModal === 'about'
                ? 'About TubePlus'
                : legalModal === 'help'
                ? 'TubePlus Help & Support'
                : 'Send Feedback'}
            </h2>
            {legalModal === 'about' ? (
              <div className="text-xs text-[#606060] dark:text-[#cccccc] space-y-2.5 leading-relaxed">
                <p>
                  <strong>TubePlus v1.0.0</strong> is an independent video discovery, Shorts, Watch Together, and Creator Studio application built with React, Go, and Capacitor.
                </p>
                <p>
                  TubePlus integrates with the official YouTube Data API v3 and official YouTube IFrame Player API for public discovery and playback. TubePlus is an independent project and is not an official YouTube or Google LLC product.
                </p>
                <div className="pt-2 flex flex-wrap gap-2">
                  <Link
                    to="/diagnostics"
                    onClick={() => setLegalModal(null)}
                    className="px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#2f2f2f] font-medium"
                  >
                    Open Media Diagnostics
                  </Link>
                </div>
              </div>
            ) : legalModal === 'help' ? (
              <div className="text-xs text-[#606060] dark:text-[#cccccc] space-y-3 leading-relaxed">
                <div>
                  <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Connecting your YouTube account</div>
                  <p>Open Profile → Connected YouTube Channel to authorize read-only access for your subscriptions, playlists, and liked videos.</p>
                </div>
                <div>
                  <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Unavailable or restricted videos</div>
                  <p>Some YouTube creators disable external embedding. When embedding is disabled, TubePlus displays an honest notice with an external Watch on YouTube link.</p>
                </div>
                <div>
                  <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Offline downloads & Data Saver</div>
                  <p>Offline downloads apply exclusively to authorized TubePlus Creator uploads. Enable Data-saving mode to reduce thumbnail sizes, cap adaptive streams at 360p, and disable automatic background preloading.</p>
                </div>
                <div className="pt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setLegalModal('feedback')}
                    className="px-3.5 py-1.5 rounded-full bg-[#065fd4] text-white font-medium"
                  >
                    Send Feedback
                  </button>
                  <Link
                    to="/diagnostics"
                    onClick={() => setLegalModal(null)}
                    className="px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#2f2f2f] font-medium"
                  >
                    Media Diagnostics
                  </Link>
                </div>
              </div>
            ) : legalModal === 'feedback' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (fbMessage.trim().length < 5) {
                    showToast('Please enter at least 5 characters');
                    return;
                  }
                  feedbackMutation.mutate();
                }}
                className="space-y-3 text-xs"
              >
                <div>
                  <label className="block font-medium mb-1">Category</label>
                  <select
                    aria-label="Feedback category"
                    value={fbCategory}
                    onChange={(e) => setFbCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#f2f2f2] dark:bg-[#2a2a2a] outline-none"
                  >
                    <option value="general">General feedback</option>
                    <option value="bug">Bug report</option>
                    <option value="playback">Playback issue</option>
                    <option value="feature">Feature request</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Details</label>
                  <textarea
                    rows={4}
                    required
                    minLength={5}
                    maxLength={2000}
                    value={fbMessage}
                    onChange={(e) => setFbMessage(e.target.value)}
                    placeholder="Describe what happened or what we can improve..."
                    className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setLegalModal(null)}
                    className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#2a2a2a] font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={feedbackMutation.isPending || fbMessage.trim().length < 5}
                    className="px-4 py-2 rounded-full bg-[#065fd4] text-white font-medium disabled:opacity-60"
                  >
                    {feedbackMutation.isPending ? 'Sending...' : 'Submit Feedback'}
                  </button>
                </div>
              </form>
            ) : legalModal === 'privacy' ? (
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
