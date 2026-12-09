import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Download,
  Globe,
  HardDrive,
  HelpCircle,
  Info,
  LogOut,
  MessageSquarePlus,
  Moon,
  PictureInPicture2,
  PlayCircle,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  UserCircle,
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
  const navigate = useNavigate();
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
    <div className="max-w-3xl mx-auto px-3 sm:px-6 pt-1 sm:py-6 pb-24 md:pb-12">
      {/* Mobile YouTube Top App Bar (matches Reference Screenshot 4) */}
      <div className="md:hidden sticky top-0 z-30 -mx-3 px-2 h-14 flex items-center gap-3 bg-white dark:bg-[#0f0f0f]">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Back"
          className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-[20px] font-bold tracking-tight">Settings</h1>
      </div>

      <div className="hidden md:block mb-6">
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1">
          Manage your TubePlus account, playback, Picture-in-Picture, offline downloads, and app preferences.
        </p>
      </div>

      {/* SECTION 1: ACCOUNT (grouped list matching Reference Screenshot 4) */}
      <section className="py-2 border-b border-[#e5e5e5] dark:border-[#272727]">
        <h2 className="px-1 py-2 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Account
        </h2>

        {user ? (
          <div className="divide-y divide-transparent">
            <Link
              to="/profile"
              className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="flex items-center gap-4 min-w-0">
                <UserCircle className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[15px] font-normal text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                    Switch or manage account
                  </div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                    {user.displayName || user.username} • {user.email}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>

            <Link
              to="/profile?tab=youtube"
              className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="flex items-center gap-4 min-w-0">
                <Youtube className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[15px] font-normal text-[#0f0f0f] dark:text-[#f1f1f1]">
                    Connected YouTube Account
                  </div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate">
                    {ytConn
                      ? `${ytConn.channelTitle} • ${formatSubscribers(ytConn.subscriberCount, ytConn.hiddenSubscriberCount)}`
                      : 'Not connected (optional read-only sync)'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] shrink-0">
                {ytConn ? 'Manage' : 'Connect'}
              </span>
            </Link>

            <button
              type="button"
              onClick={() => {
                logout();
                showToast('Signed out of TubePlus');
              }}
              className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
            >
              <div className="flex items-center gap-4">
                <LogOut className="w-[22px] h-[22px] text-red-500 shrink-0" />
                <span className="text-[15px] text-red-500">Sign out</span>
              </div>
            </button>
          </div>
        ) : (
          <div className="px-1 py-3 flex items-center justify-between gap-3">
            <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Sign in with Google to sync your profile, playlists, watch history, and YouTube channel.
            </div>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-4 min-h-[38px] py-1.5 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-xs font-semibold shrink-0"
            >
              Sign in
            </button>
          </div>
        )}

        <div className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Globe className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Languages</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Interface language (supported translations only)
              </div>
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

        <label className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-4 min-w-0">
            <Bell className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Notifications</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                In-app alerts for comments, subscribers, and uploads
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.notificationsEnabled}
            onChange={(e) => persistSetting({ notificationsEnabled: e.target.checked })}
            className="w-4 h-4 accent-[#ff0000] shrink-0"
          />
        </label>

        <label className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-4 min-w-0">
            <Sparkles className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Personalized For You</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Rank For You recommendations using your history and liked topics
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.aiPersonalizationEnabled}
            onChange={(e) => persistSetting({ aiPersonalizationEnabled: e.target.checked })}
            className="w-4 h-4 accent-[#ff0000] shrink-0"
          />
        </label>
      </section>

      {/* SECTION 2: VIDEO AND AUDIO PREFERENCES */}
      <section className="py-2 border-b border-[#e5e5e5] dark:border-[#272727]">
        <h2 className="px-1 py-2 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Video and audio preferences
        </h2>

        <div className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <SlidersHorizontal className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Video quality preferences</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Default playback resolution for adaptive streams
              </div>
            </div>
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

        <label className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-4 min-w-0">
            <PlayCircle className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Autoplay next video</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Automatically advance in your queue or Up Next list
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.autoplayEnabled}
            onChange={(e) => persistSetting({ autoplayEnabled: e.target.checked })}
            className="w-4 h-4 accent-[#ff0000] shrink-0"
          />
        </label>

        <div className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0 flex-1">
            <PictureInPicture2 className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Picture-in-Picture</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {pipSupported
                  ? 'Floating window playback when leaving the app'
                  : 'Not supported on this browser/device'}
              </div>
            </div>
          </div>
          <select
            aria-label="Picture-in-Picture"
            value={settings.pipEnabled ? 'enabled' : 'disabled'}
            onChange={(e) => persistSetting({ pipEnabled: e.target.value === 'enabled' })}
            className="px-3 py-1.5 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none shrink-0"
          >
            <option value="enabled">Enabled</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        <label className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4 cursor-pointer">
          <div className="flex items-center gap-4 min-w-0">
            <Wifi className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Data-saving mode</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Caps streams at 360p, loads lighter thumbnails, disables background Shorts prefetch
              </div>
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

        <div className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Download className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Download quality</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {storageStats.fileCount} offline file{storageStats.fileCount === 1 ? '' : 's'} • {formatBytes(storageStats.usedBytes)}
                {storageStats.availableBytes !== null ? ` • ${formatBytes(storageStats.availableBytes)} free` : ''}
              </div>
            </div>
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

        <Link
          to="/downloads"
          className="min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
        >
          <div className="flex items-center gap-4 min-w-0">
            <HardDrive className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Downloads library</div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </Link>

        <div className="min-h-[54px] px-1 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {theme === 'dark' ? (
              <Moon className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            ) : (
              <Sun className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Appearance</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                {theme === 'dark' ? 'Dark theme enabled' : 'Light theme enabled'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              toggleTheme();
              showToast(`Switched to ${theme === 'dark' ? 'light' : 'dark'} theme`);
            }}
            className="px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium shrink-0"
          >
            {theme === 'dark' ? 'Dark' : 'Light'}
          </button>
        </div>
      </section>

      {/* SECTION 3: HELP AND POLICIES */}
      <section className="py-2 space-y-1">
        <h2 className="px-1 py-2 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Help and policies
        </h2>

        <button
          type="button"
          onClick={() => void handleClearCache()}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4 min-w-0">
            <Trash2 className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div>
              <div className="text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1]">Clear Cache</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Remove temporary app caches without deleting downloads
              </div>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setLegalModal('help')}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4">
            <HelpCircle className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <span className="text-[15px]">Help</span>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setLegalModal('feedback')}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4">
            <MessageSquarePlus className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <span className="text-[15px]">Feedback</span>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setLegalModal('privacy')}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4">
            <Shield className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <span className="text-[15px]">Privacy Policy</span>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setLegalModal('terms')}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4">
            <Shield className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <span className="text-[15px]">Terms and Conditions</span>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setLegalModal('about')}
          className="w-full min-h-[52px] px-1 py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors"
        >
          <div className="flex items-center gap-4">
            <Info className="w-[22px] h-[22px] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0" />
            <div>
              <div className="text-[15px]">About TubePlus</div>
              <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Version 1.0.0 • {isNativeApp() ? 'Android App' : 'Web App'}
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
        </button>

        {/* Backend URL Configuration + Privacy Summary */}
        <div className="pt-3 mt-2 border-t border-[#e5e5e5] dark:border-[#272727] space-y-3">
          <div className="px-1 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
              <Server className="w-3.5 h-3.5" />
              <span>TubePlus Backend Server URL (HTTPS) {isNativeApp() ? '— Android Configured' : ''}</span>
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

          <div className="rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-3.5 text-xs text-[#606060] dark:text-[#aaaaaa] space-y-1">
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
