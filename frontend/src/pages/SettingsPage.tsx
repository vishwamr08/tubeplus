import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  Clock,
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
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  Sun,
  ThumbsUp,
  Trash2,
  UserCircle,
  Wifi,
  X,
} from 'lucide-react';
import { api, getApiBaseUrl, setCustomBackendUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { SettingsNavRow, SettingsSelectRow, SettingsToggleRow } from '../components/SettingsRow';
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
    onSuccess: (res) => {
      if (user?.id) {
        qc.setQueryData(['user-preferences', user.id], res);
      }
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

  useEffect(() => {
    if (prefsQ.data && typeof prefsQ.data.historyPaused === 'boolean' && prefsQ.data.historyPaused !== settings.historyPaused) {
      updateSettings({ historyPaused: prefsQ.data.historyPaused });
    }
  }, [prefsQ.data?.historyPaused]);

  const persistSetting = (patch: Partial<typeof settings>) => {
    const next = updateSettings(patch);
    if (user) {
      saveBackendPrefsMutation.mutate({
        userId: user.id,
        preferredCategories: prefsQ.data?.preferredCategories || [],
        preferredSources: prefsQ.data?.preferredSources || ['youtube', 'own'],
        ...(prefsQ.data || {}),
        theme,
        pipEnabled: next.pipEnabled,
        defaultQuality: next.defaultQuality,
        autoplayEnabled: next.autoplayEnabled,
        downloadQuality: next.downloadQuality,
        aiPersonalizationEnabled: next.aiPersonalizationEnabled,
        dataSaverEnabled: next.dataSaverEnabled,
        language: next.language,
        historyPaused: next.historyPaused,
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
      {/* Mobile YouTube Top App Bar (matches Recording 01:57 frame_00118s.png) */}
      <div className="md:hidden sticky top-0 pt-safe z-30 -mx-3 px-2 h-12 flex items-center gap-3 yt-frosted-header">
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

      {/* SECTION 1: ACCOUNT (grouped flat list matching Recording 00:32) */}
      <section className="pt-1 pb-2 border-b border-black/[0.08] dark:border-white/[0.08]">
        <h2 className="px-1.5 pt-2 pb-1.5 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Account
        </h2>

        {user ? (
          <>
            <SettingsNavRow
              to="/profile"
              icon={<UserCircle className="w-[22px] h-[22px]" />}
              label="Switch or manage account"
              subtitle={`${user.displayName || user.username} • ${user.email}`}
            />
            <SettingsNavRow
              to="/profile?tab=youtube"
              icon={<RefreshCw className="w-[22px] h-[22px]" />}
              label="Connected account & sync"
              subtitle={
                ytConn
                  ? `${ytConn.channelTitle} • ${formatSubscribers(ytConn.subscriberCount, ytConn.hiddenSubscriberCount)}`
                  : user.googleSub
                  ? 'Google account linked — manage sync permissions'
                  : 'Link Google account for read-only library & subscription sync'
              }
              trailing={
                <span className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] shrink-0">
                  Manage
                </span>
              }
            />
            <SettingsNavRow
              to="/history"
              icon={<Clock className="w-[22px] h-[22px]" />}
              label="Manage all history"
              subtitle="Watch history, Shorts history, and search history"
            />
            <SettingsNavRow
              to="/profile?tab=settings"
              icon={<Shield className="w-[22px] h-[22px]" />}
              label="Your data in TubePlus"
              subtitle="Categories, sources, and account controls"
            />
            <SettingsNavRow
              icon={<LogOut className="w-[22px] h-[22px] text-red-500" />}
              label="Sign out"
              labelClassName="text-red-500"
              showChevron={false}
              onClick={() => {
                logout();
                showToast('Signed out of TubePlus');
              }}
            />
          </>
        ) : (
          <div className="px-1.5 py-3 flex items-center justify-between gap-3">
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

        <SettingsSelectRow
          icon={<Globe className="w-[22px] h-[22px]" />}
          label="Languages"
          subtitle="Supported interface language"
          ariaLabel="Interface language"
          value={settings.language}
          options={SUPPORTED_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
          onChange={(val) => persistSetting({ language: val as LanguageSetting })}
        />

        <SettingsToggleRow
          icon={<Bell className="w-[22px] h-[22px]" />}
          label="Notifications"
          subtitle="In-app alerts for comments, subscribers, and uploads"
          checked={settings.notificationsEnabled}
          onChange={(checked) => persistSetting({ notificationsEnabled: checked })}
        />

        <SettingsToggleRow
          icon={<Clock className="w-[22px] h-[22px]" />}
          label="Pause watch history"
          subtitle="Keep new videos from being saved to your watch history"
          checked={settings.historyPaused}
          onChange={(checked) => persistSetting({ historyPaused: checked })}
        />

        <SettingsToggleRow
          icon={<ThumbsUp className="w-[22px] h-[22px]" />}
          label="Personalized For You"
          subtitle="Rank recommendations using watch history and liked topics"
          checked={settings.aiPersonalizationEnabled}
          onChange={(checked) => persistSetting({ aiPersonalizationEnabled: checked })}
        />
      </section>

      {/* SECTION 2: VIDEO AND AUDIO PREFERENCES */}
      <section className="py-2 border-b border-black/[0.08] dark:border-white/[0.08]">
        <h2 className="px-1.5 py-2 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Video and audio preferences
        </h2>

        <SettingsSelectRow
          icon={<SlidersHorizontal className="w-[22px] h-[22px]" />}
          label="Video quality preferences"
          subtitle="Default playback resolution for adaptive streams"
          ariaLabel="Default playback quality"
          value={settings.defaultQuality}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: '1080p', label: '1080p' },
            { value: '720p', label: '720p' },
            { value: '480p', label: '480p' },
            { value: '360p', label: '360p' },
          ]}
          onChange={(val) => persistSetting({ defaultQuality: val as PlaybackQualitySetting })}
        />

        <SettingsToggleRow
          icon={<PlayCircle className="w-[22px] h-[22px]" />}
          label="Autoplay next video"
          subtitle="Automatically advance in your queue or Up Next list"
          checked={settings.autoplayEnabled}
          onChange={(checked) => persistSetting({ autoplayEnabled: checked })}
        />

        <SettingsSelectRow
          icon={<PictureInPicture2 className="w-[22px] h-[22px]" />}
          label="Picture-in-Picture"
          subtitle={
            pipSupported
              ? 'Floating window playback when leaving the app'
              : 'Not supported on this browser/device'
          }
          ariaLabel="Picture-in-Picture"
          value={settings.pipEnabled ? 'enabled' : 'disabled'}
          options={[
            { value: 'enabled', label: 'Enabled' },
            { value: 'disabled', label: 'Disabled' },
          ]}
          onChange={(val) => persistSetting({ pipEnabled: val === 'enabled' })}
        />

        <SettingsToggleRow
          icon={<Wifi className="w-[22px] h-[22px]" />}
          label="Data-saving mode"
          ariaLabel="Data-saving mode"
          subtitle="Caps streams at 360p, loads lighter thumbnails, disables background Shorts prefetch"
          checked={settings.dataSaverEnabled}
          onChange={(checked) => persistSetting({ dataSaverEnabled: checked })}
        />

        <SettingsSelectRow
          icon={<Download className="w-[22px] h-[22px]" />}
          label="Download quality"
          subtitle={`${storageStats.fileCount} offline file${storageStats.fileCount === 1 ? '' : 's'} • ${formatBytes(storageStats.usedBytes)}${
            storageStats.availableBytes !== null ? ` • ${formatBytes(storageStats.availableBytes)} free` : ''
          }`}
          ariaLabel="Download quality"
          value={settings.downloadQuality}
          options={[
            { value: 'highest', label: 'Highest' },
            { value: '1080p', label: '1080p' },
            { value: '720p', label: '720p' },
            { value: '480p', label: '480p' },
            { value: '360p', label: '360p' },
          ]}
          onChange={(val) => persistSetting({ downloadQuality: val as DownloadQualitySetting })}
        />

        <SettingsNavRow
          to="/downloads"
          icon={<HardDrive className="w-[22px] h-[22px]" />}
          label="Downloads library"
        />

        <SettingsNavRow
          icon={theme === 'dark' ? <Moon className="w-[22px] h-[22px]" /> : <Sun className="w-[22px] h-[22px]" />}
          label="Appearance"
          subtitle={theme === 'dark' ? 'Dark theme' : 'Light theme'}
          trailing={
            <span className="text-[13px] font-medium text-[#606060] dark:text-[#aaaaaa]">
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
          }
          onClick={() => {
            toggleTheme();
            showToast(`Switched to ${theme === 'dark' ? 'light' : 'dark'} theme`);
          }}
        />
      </section>

      {/* SECTION 3: HELP AND POLICIES */}
      <section className="py-2 space-y-0.5">
        <h2 className="px-1.5 py-2 text-[16px] font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          Help and policies
        </h2>

        <SettingsNavRow
          icon={<Trash2 className="w-[22px] h-[22px]" />}
          label="Clear Cache"
          subtitle="Remove temporary app caches without deleting downloads"
          showChevron={false}
          onClick={() => void handleClearCache()}
        />

        <SettingsNavRow
          icon={<HelpCircle className="w-[22px] h-[22px]" />}
          label="Help"
          onClick={() => setLegalModal('help')}
        />

        <SettingsNavRow
          icon={<MessageSquarePlus className="w-[22px] h-[22px]" />}
          label="Feedback"
          onClick={() => setLegalModal('feedback')}
        />

        <SettingsNavRow
          to="/privacy"
          icon={<Shield className="w-[22px] h-[22px]" />}
          label="Privacy Policy"
        />

        <SettingsNavRow
          to="/terms"
          icon={<Shield className="w-[22px] h-[22px]" />}
          label="Terms and Conditions"
        />

        <SettingsNavRow
          icon={<Info className="w-[22px] h-[22px]" />}
          label="About TubePlus"
          subtitle={`Version 1.0.0 • ${isNativeApp() ? 'Android App' : 'Web App'}`}
          onClick={() => setLegalModal('about')}
        />

        {/* Android Backend URL Configuration (native app only) + Privacy Summary */}
        <div className="pt-3 mt-2 border-t border-black/[0.08] dark:border-white/[0.08] space-y-3">
          {isNativeApp() && (
            <div className="px-1 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
                <Server className="w-3.5 h-3.5" />
                <span>TubePlus Backend Server URL (HTTPS) — Android Configured</span>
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
          )}

          <div className="rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-3.5 text-xs text-[#606060] dark:text-[#aaaaaa] space-y-1">
            <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#ff0000]" />
              <span>Privacy Information</span>
            </div>
            <p>
              TubePlus stores your watch history, playlists, and preferences under your authenticated profile, uses official Google OAuth read-only permissions when you connect YouTube, and never embeds secrets in the client or APK.{' '}
              <Link to="/privacy" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                Read Privacy Policy
              </Link>
              {' • '}
              <Link to="/terms" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                Read Terms of Service
              </Link>
              {' • '}
              <Link to="/profile?tab=settings" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                Manage profile privacy
              </Link>
              .
            </p>
          </div>
        </div>
      </section>

      {legalModal &&
        createPortal(
          <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4" onClick={() => setLegalModal(null)}>
            <div
              className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3 relative max-h-[85dvh] overflow-y-auto shadow-2xl"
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
                  <strong>TubePlus</strong> is an independent video streaming application built with React, Go, and Capacitor.
                </p>
                <p>
                  TubePlus integrates with the official YouTube Data API v3 and official YouTube IFrame Player API for public discovery and playback. TubePlus is an independent project and is not an official YouTube or Google LLC product.
                </p>
              </div>
            ) : legalModal === 'help' ? (
              <div className="text-xs text-[#606060] dark:text-[#cccccc] space-y-3 leading-relaxed">
                <div>
                  <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Google Sign-In &amp; YouTube access</div>
                  <p>Sign in with Google once to authorize read-only access for your subscriptions, playlists, and liked videos.</p>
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
                  TubePlus uses Google OAuth 2.0 (<code>openid</code>, <code>email</code>, <code>profile</code>) to authenticate your account and read-only YouTube access (<code>youtube.readonly</code>) to display your channel metadata, playlists, and subscriptions.
                </p>
                <p>
                  Your Google Client Secret stays strictly on the backend server. Plaintext YouTube OAuth tokens are never returned in API JSON; the stateless backend encrypts connection cookies/headers with AES-256-GCM. Local watch history, playback sessions, and per-account recovery checkpoints are stored in browser IndexedDB with no browser extension required.
                </p>
                <p>
                  You can disconnect your YouTube channel or delete your TubePlus account from Profile &amp; Security, or revoke access at{' '}
                  <a
                    href="https://myaccount.google.com/permissions"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-500 hover:underline"
                  >
                    Google Account Permissions
                  </a>
                  . Read the full{' '}
                  <Link
                    to="/privacy"
                    onClick={() => setLegalModal(null)}
                    className="text-blue-500 hover:underline"
                  >
                    Privacy Policy
                  </Link>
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
        </div>,
        document.body
      )}
    </div>
  );
}
