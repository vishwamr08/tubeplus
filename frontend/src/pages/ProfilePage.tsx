import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowLeftRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  KeyRound,
  Link2,
  ListVideo,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ThumbsUp,
  Unlink,
  User as UserIcon,
  Youtube,
} from 'lucide-react';
import { api, getApiBaseUrl, setCustomBackendUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { formatDuration, formatSubscribers, formatViews, resolveMediaUrl } from '../utils/format';
import { isNativeApp, openOAuthUrl } from '../native/capacitor';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { VideoCard } from '../components/VideoCard';
import { useDownloads } from '../utils/downloads';
import { saveDeviceSettings } from '../utils/settings';
import type { UserPreferences } from '../types';

const ALL_CATEGORIES = ['Technology', 'Education', 'Gaming', 'Music', 'Entertainment', 'Science', 'Sports', 'News', 'Programming'];
const ALL_SOURCES = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'own', label: 'TubePlus Creator Studio' },
];

export function ProfilePage({ defaultTab = 'profile' }: { defaultTab?: 'profile' | 'youtube' | 'settings' }) {
  const { user, openAuthModal, logout, refreshProfile } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [backendUrlInput, setBackendUrlInput] = useState(() => getApiBaseUrl());

  const handleSaveBackendUrl = () => {
    try {
      setCustomBackendUrl(backendUrlInput);
      void qc.invalidateQueries();
      showToast(backendUrlInput.trim() ? 'Backend HTTPS URL updated' : 'Backend URL reset to default');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid HTTPS backend URL');
    }
  };
  const [activeTab, setActiveTab] = useState<'profile' | 'youtube' | 'settings'>(defaultTab);

  // Profile edit form state
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bio, setBio] = useState('');

  // Password change state
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState<'recents' | 'downloaded' | 'playlists' | 'watch-later'>('recents');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const downloads = useDownloads(user?.id);

  const [prefs, setPrefs] = useState<UserPreferences | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'youtube' || tabParam === 'settings' || tabParam === 'profile') {
      setActiveTab(tabParam);
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, searchParams]);

  useEffect(() => {
    if (user) {
      setDisplayName(user.displayName || '');
      setUsername(user.username || '');
      setAvatarUrl(user.avatarUrl || '');
      setBio(user.bio || '');
    }
  }, [user]);

  useEffect(() => {
    const ytState = searchParams.get('yt');
    const ytErr = searchParams.get('yt_error');
    if (ytState === 'connected') {
      for (const k of [
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'home',
        'home-shorts-shelf',
        'shorts-feed',
      ]) {
        qc.removeQueries({ queryKey: [k] });
      }
      showToast('YouTube channel connected');
      setActiveTab('youtube');
    } else if (ytErr) {
      const msg =
        ytErr === 'access_denied'
          ? 'YouTube account connection was cancelled.'
          : ytErr.toLowerCase().includes('redirect_uri_mismatch')
          ? 'YouTube account connection could not be completed right now.'
          : ytErr;
      showToast(msg || 'YouTube connection failed');
      setActiveTab('youtube');
    }
  }, [qc, searchParams]);

  const ytDetailsQuery = useQuery({
    queryKey: ['youtube-account-details', user?.id],
    queryFn: api.getYouTubeAccountDetails,
    enabled: Boolean(user),
  });

  const prefsQuery = useQuery({
    queryKey: ['user-preferences', user?.id],
    queryFn: api.getPreferences,
    enabled: Boolean(user),
  });

  const playlistsSummaryQ = useQuery({
    queryKey: ['user-playlists', user?.id],
    queryFn: api.getPlaylists,
    enabled: Boolean(user),
  });

  const historySummaryQ = useQuery({
    queryKey: ['history', user?.id],
    queryFn: api.getHistory,
    enabled: Boolean(user),
  });

  const likedSummaryQ = useQuery({
    queryKey: ['liked', user?.id],
    queryFn: api.getLikedVideos,
    enabled: Boolean(user),
  });

  const watchLaterSummaryQ = useQuery({
    queryKey: ['watch-later', user?.id],
    queryFn: api.getWatchLater,
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (prefsQuery.data) {
      setPrefs(prefsQuery.data);
    }
  }, [prefsQuery.data]);

  const updateProfileMutation = useMutation({
    mutationFn: () => api.updateProfile({ displayName, username, avatarUrl, bio }),
    onSuccess: async () => {
      await refreshProfile();
      showToast('Profile updated');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Failed updating profile'),
  });

  const changePasswordMutation = useMutation({
    mutationFn: () => api.changePassword(curPw, newPw),
    onSuccess: () => {
      setCurPw('');
      setNewPw('');
      showToast('Password updated');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Failed changing password'),
  });

  const deleteAccountMutation = useMutation({
    mutationFn: api.deleteAccount,
    onSuccess: () => {
      logout();
      showToast('Account deleted');
      navigate('/');
    },
    onError: () => showToast('Failed deleting account'),
  });

  const savePrefsMutation = useMutation({
    mutationFn: (next: UserPreferences) => api.savePreferences(next),
    onSuccess: (saved) => {
      setPrefs(saved);
      saveDeviceSettings({
        pipEnabled: saved.pipEnabled ?? true,
        autoplayEnabled: saved.autoplayEnabled ?? true,
        aiPersonalizationEnabled: saved.aiPersonalizationEnabled ?? true,
        dataSaverEnabled: saved.dataSaverEnabled ?? false,
        language: saved.language === 'en' ? 'en' : 'en',
      });
      void qc.invalidateQueries({ queryKey: ['user-preferences'] });
      showToast('Settings & preferences saved');
    },
    onError: () => showToast('Failed saving preferences'),
  });

  const refreshYTMutation = useMutation({
    mutationFn: api.refreshYouTubeAccount,
    onSuccess: () => {
      for (const k of [
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'home',
        'home-shorts-shelf',
        'shorts-feed',
      ]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
      showToast('YouTube channel info refreshed');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Refresh failed'),
  });

  const disconnectYTMutation = useMutation({
    mutationFn: api.disconnectYouTube,
    onSuccess: () => {
      for (const k of [
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'home',
        'home-shorts-shelf',
        'shorts-feed',
      ]) {
        qc.removeQueries({ queryKey: [k] });
      }
      showToast('YouTube channel disconnected');
    },
  });

  const handleConnectYouTube = async () => {
    try {
      const res = await api.getYouTubeConnectUrl();
      if (!res.enabled || !res.authUrl) {
        showToast(res.error || 'YouTube account connection is temporarily unavailable.');
        return;
      }
      await openOAuthUrl(res.authUrl);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start YouTube connection');
    }
  };

  if (!user) {
    return (
      <div className="py-16 sm:py-20 text-center px-4 max-w-md mx-auto pb-24 md:pb-12">
        <h1 className="text-xl font-bold mb-2">Your TubePlus Profile & Settings</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
          Sign in with Google or your TubePlus account to manage your profile, connected YouTube channel, and privacy settings.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-6 min-h-[44px] py-2.5 rounded-full bg-[#065fd4] text-white text-sm font-medium"
        >
          Sign in
        </button>

        {isNativeApp() && (
          <div className="mt-8 p-4 rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] text-left space-y-2">
            <div className="text-sm font-bold">Android Backend Server (HTTPS)</div>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
              Enter your deployed TubePlus backend HTTPS URL (required unless baked in via VITE_API_BASE_URL).
            </p>
            <input
              type="url"
              value={backendUrlInput}
              onChange={(e) => setBackendUrlInput(e.target.value)}
              placeholder="https://tubeplus-backend.onrender.com"
              className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs outline-none"
            />
            <button
              type="button"
              onClick={handleSaveBackendUrl}
              className="w-full min-h-[42px] py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
            >
              Save Backend URL
            </button>
          </div>
        )}
      </div>
    );
  }

  const ytDetails = ytDetailsQuery.data;
  const ytConn = ytDetails?.channel;
  const historyAll = historySummaryQ.data?.items ?? [];
  const shortsHistory = historyAll.filter((v) => v.isShort || (v.durationSeconds > 0 && v.durationSeconds <= 65));
  const videoHistory = historyAll.filter((v) => !v.isShort && (v.durationSeconds === 0 || v.durationSeconds > 65));
  const likedItems = likedSummaryQ.data?.items ?? [];
  const watchLaterItems = watchLaterSummaryQ.data?.items ?? [];
  const playlistsList = playlistsSummaryQ.data?.items ?? [];

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 pt-2 sm:py-6 pb-24 md:pb-12 space-y-5">
      {/* Mobile YouTube "You" Top App Bar (matches Reference Screenshot 2) */}
      <div className="md:hidden flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => setAccountMenuOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[13px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <span>Accounts</span>
          <ChevronDown className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-0.5">
          <Link
            to="/profile?tab=settings"
            aria-label="Notifications"
            className="relative w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Bell className="w-5 h-5" />
          </Link>
          <Link
            to="/search"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-5 h-5" />
          </Link>
          <Link
            to="/settings"
            aria-label="Settings"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Settings className="w-5 h-5" />
          </Link>
        </div>
      </div>

      {accountMenuOpen && (
        <div className="md:hidden rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-3 flex flex-wrap items-center gap-2 text-xs">
          <Link
            to="/diagnostics"
            onClick={() => setAccountMenuOpen(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-[#272727] font-medium"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Media Diagnostics</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen(false);
              logout();
              openAuthModal();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-[#272727] font-medium"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Switch account</span>
          </button>
          <button
            type="button"
            onClick={logout}
            className="px-3.5 py-2 rounded-full text-red-500 bg-red-500/10 font-medium"
          >
            Sign out
          </button>
        </div>
      )}

      {/* YouTube "You" Profile Identity Header + Dual Pills */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            <ChannelAvatar src={user.avatarUrl} name={user.displayName || user.username} size="xl" />
            <div className="min-w-0 flex-1">
              <h1 className="text-[20px] sm:text-2xl font-bold truncate leading-tight">
                {user.displayName || user.username}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#606060] dark:text-[#aaaaaa]">
                <span>@{user.username}</span>
                <span>•</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('youtube')}
                  className="inline-flex items-center gap-0.5 hover:text-[#0f0f0f] dark:hover:text-white"
                >
                  <span>View channel</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-1 hidden sm:flex flex-wrap items-center gap-2 text-xs text-[#606060] dark:text-[#aaaaaa]">
                <span className="truncate">{user.email}</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-500">
                  <CheckCircle2 className="w-3 h-3" />
                  {user.googleSub ? 'Google Identity Linked' : `Auth: ${user.authProvider || 'local'}`}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden md:flex flex-wrap items-center gap-2">
            <Link
              to="/diagnostics"
              className="flex items-center gap-1.5 px-3.5 min-h-[38px] py-1.5 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Media Diagnostics</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                logout();
                openAuthModal();
              }}
              className="flex items-center gap-1.5 px-3.5 min-h-[38px] py-1.5 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Switch account</span>
            </button>
            <button
              type="button"
              onClick={logout}
              className="px-4 min-h-[38px] py-1.5 rounded-full text-xs font-medium text-red-500 bg-red-500/10 hover:bg-red-500/20"
            >
              Sign out
            </button>
          </div>
        </div>

        {/* Dual Action Pills matching Reference Screenshot 2 */}
        <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
          <button
            type="button"
            onClick={() => setActiveTab('youtube')}
            className="min-h-[40px] py-2 px-4 rounded-full bg-[#d3e3fd] text-[#0f0f0f] text-[13px] font-semibold hover:opacity-90 transition-opacity"
          >
            {ytConn ? 'YouTube connected' : 'Connect YouTube'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className="min-h-[40px] py-2 px-4 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-[13px] font-semibold hover:opacity-90 transition-opacity"
          >
            Edit profile
          </button>
        </div>
      </section>

      {/* History Horizontal Strip (matches Reference Screenshot 2) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link to="/history" className="inline-flex items-center gap-1 group">
            <h2 className="text-[19px] font-bold tracking-tight">History</h2>
            <ChevronRight className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] group-hover:translate-x-0.5 transition-transform" />
          </Link>
          <Link
            to="/history"
            className="px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            View all
          </Link>
        </div>

        <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
          {shortsHistory.length > 0 && (
            <Link
              to="/shorts"
              className="w-[152px] shrink-0 rounded-xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-2 hover:opacity-90 transition-opacity"
            >
              <div className="relative aspect-video rounded-lg overflow-hidden bg-[#272727] mb-2">
                {shortsHistory[0]?.thumbnailUrl && (
                  <img
                    src={resolveMediaUrl(shortsHistory[0].thumbnailUrl)}
                    alt="Shorts history"
                    className="w-full h-full object-cover opacity-85"
                  />
                )}
                <span className="absolute bottom-1.5 right-1.5 bg-black/85 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                  Shorts
                </span>
              </div>
              <div className="text-[13px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Shorts</div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                {shortsHistory.length} watched
              </div>
            </Link>
          )}

          {(videoHistory.length > 0 ? videoHistory : historyAll).slice(0, 8).map((v) => (
            <Link
              key={`you-hist-${v.id}`}
              to={`/watch/${encodeURIComponent(v.id)}`}
              className="w-[156px] shrink-0 group"
            >
              <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] mb-1.5">
                {v.thumbnailUrl && (
                  <img
                    src={resolveMediaUrl(v.thumbnailUrl)}
                    alt={v.title}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                )}
                {v.durationSeconds > 0 && (
                  <span className="absolute bottom-1.5 right-1.5 bg-black/80 text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                    {formatDuration(v.durationSeconds)}
                  </span>
                )}
              </div>
              <div className="text-[13px] font-medium line-clamp-2 leading-snug text-[#0f0f0f] dark:text-[#f1f1f1]">
                {v.title}
              </div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">
                {v.channelName}
              </div>
            </Link>
          ))}

          {historyAll.length === 0 && (
            <Link
              to="/"
              className="w-full rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-4 text-xs text-[#606060] dark:text-[#aaaaaa]"
            >
              Videos and Shorts you watch will appear here.
            </Link>
          )}
        </div>
      </section>

      {/* Library Section with Chips + 16:9 Thumbnail Rows (matches Reference Screenshot 2) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <Link to="/library" className="inline-flex items-center gap-1 group">
            <h2 className="text-[19px] font-bold tracking-tight">Library</h2>
            <ChevronRight className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa]" />
          </Link>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { id: 'recents', label: 'Recents' },
            { id: 'downloaded', label: 'Downloaded' },
            { id: 'playlists', label: 'Playlists' },
            { id: 'watch-later', label: 'Watch later' },
          ].map((chip) => {
            const active = libraryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setLibraryFilter(chip.id as typeof libraryFilter)}
                className={`px-3.5 min-h-[34px] py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="space-y-2.5">
          {(libraryFilter === 'recents' || libraryFilter === 'playlists') && (
            <Link
              to="/liked"
              className="flex items-center gap-3.5 p-1.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-[#272727] shrink-0 flex items-center justify-center">
                {likedItems[0]?.thumbnailUrl ? (
                  <img
                    src={resolveMediaUrl(likedItems[0].thumbnailUrl)}
                    alt="Liked videos"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ThumbsUp className="w-6 h-6 text-[#aaaaaa]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Liked videos</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Private • {likedItems.length} {likedItems.length === 1 ? 'video' : 'videos'}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'watch-later') && (
            <Link
              to="/watch-later"
              className="flex items-center gap-3.5 p-1.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-[#272727] shrink-0 flex items-center justify-center">
                {watchLaterItems[0]?.thumbnailUrl ? (
                  <img
                    src={resolveMediaUrl(watchLaterItems[0].thumbnailUrl)}
                    alt="Watch later"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Clock className="w-6 h-6 text-[#aaaaaa]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Watch later</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Private • {watchLaterItems.length} {watchLaterItems.length === 1 ? 'video' : 'videos'}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'downloaded') && (
            <Link
              to="/downloads"
              className="flex items-center gap-3.5 p-1.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-[#272727] shrink-0 flex items-center justify-center">
                {downloads[0]?.thumbnailUrl ? (
                  <img
                    src={resolveMediaUrl(downloads[0].thumbnailUrl)}
                    alt="Downloads"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Download className="w-6 h-6 text-[#aaaaaa]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Offline downloads</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Device storage • {downloads.length} saved
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'playlists') && (
            <Link
              to="/playlists"
              className="flex items-center gap-3.5 p-1.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-[#272727] shrink-0 flex items-center justify-center">
                <ListVideo className="w-6 h-6 text-[#aaaaaa]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Playlists</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  {playlistsList.length + (ytDetails?.playlists.length ?? 0)}{' '}
                  {playlistsList.length + (ytDetails?.playlists.length ?? 0) === 1 ? 'playlist' : 'playlists'}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}
        </div>
      </section>

      {/* Account Management Tabs (Profile & Security / Connected YouTube / Settings & Privacy) */}
      <div className="flex gap-4 overflow-x-auto no-scrollbar border-b border-[#e5e5e5] dark:border-[#303030] text-sm font-medium">
        {[
          { id: 'profile', label: 'Profile & Security', icon: UserIcon },
          { id: 'youtube', label: 'Connected YouTube Channel', icon: Youtube },
          { id: 'settings', label: 'Settings & Privacy', icon: Settings },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as 'profile' | 'youtube' | 'settings')}
            className={`pb-3 px-1 min-h-[44px] flex items-center gap-1.5 border-b-2 whitespace-nowrap transition-colors ${
              activeTab === t.id
                ? 'border-[#0f0f0f] dark:border-[#f1f1f1] text-[#0f0f0f] dark:text-[#f1f1f1]'
                : 'border-transparent text-[#606060] dark:text-[#aaaaaa]'
            }`}
          >
            <t.icon className="w-4 h-4 shrink-0" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: Profile Edit, Password & Delete Account */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-4">
            <h2 className="text-base font-bold">Edit Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">Display name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">Avatar URL</label>
                <input
                  type="url"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">Bio</label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => updateProfileMutation.mutate()}
              disabled={updateProfileMutation.isPending}
              className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
            >
              {updateProfileMutation.isPending ? 'Saving...' : 'Save Profile'}
            </button>
          </section>

          <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>Account Security & Password</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">
                  Current password {user.authProvider === 'google' ? '(leave blank if Google-only)' : ''}
                </label>
                <input
                  type="password"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#606060] dark:text-[#aaaaaa] mb-1">New password (min 6 chars)</label>
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent outline-none"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => changePasswordMutation.mutate()}
              disabled={newPw.length < 6 || changePasswordMutation.isPending}
              className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium disabled:opacity-50"
            >
              Update Password
            </button>
          </section>

          {/* Playlists & Watch History Overview */}
          <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h2 className="text-base font-bold flex items-center gap-2">
                <ListVideo className="w-4 h-4 text-[#ff0000]" />
                <span>Library, Playlists & History</span>
              </h2>
              <div className="flex items-center gap-3 text-xs font-medium">
                <Link to="/library" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                  Open Library
                </Link>
                <Link to="/downloads" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                  Saved Downloads
                </Link>
                <Link to="/settings" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                  App Settings
                </Link>
              </div>
            </div>
            {(playlistsSummaryQ.data?.items.length ?? 0) > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {playlistsSummaryQ.data!.items.slice(0, 3).map((pl) => (
                  <Link
                    key={pl.id}
                    to={`/playlists/${encodeURIComponent(pl.id)}`}
                    className="p-3 rounded-xl border border-[#e5e5e5] dark:border-[#303030] hover:bg-[#f9f9f9] dark:hover:bg-[#222222] text-xs"
                  >
                    <div className="font-semibold truncate">{pl.title}</div>
                    <div className="text-[#606060] dark:text-[#aaaaaa] mt-0.5">{pl.itemCount} videos</div>
                  </Link>
                ))}
              </div>
            )}
            {(historySummaryQ.data?.items.length ?? 0) > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
                  <span>Recently watched</span>
                  <Link to="/history" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
                    See all history
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {historySummaryQ.data!.items.slice(0, 4).map((v) => (
                    <VideoCard key={`prof-hist-${v.id}`} video={v} />
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                Videos and Shorts you watch will appear in your history and library.
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-red-500/30 bg-red-500/5 p-6">
            <h2 className="text-base font-bold text-red-500 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4" />
              <span>Danger Zone — Delete Account</span>
            </h2>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 mb-4">
              Permanently deletes your TubePlus profile, uploaded videos, playlists, history, and connected YouTube tokens.
            </p>
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-4 py-2 rounded-full bg-red-600 text-white text-xs font-medium"
              >
                Delete My Account
              </button>
            ) : (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => deleteAccountMutation.mutate()}
                  disabled={deleteAccountMutation.isPending}
                  className="px-4 py-2 rounded-full bg-red-600 text-white text-xs font-medium"
                >
                  Confirm Permanent Deletion
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs"
                >
                  Cancel
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Connected YouTube Channel */}
      {activeTab === 'youtube' && (
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <Youtube className="w-5 h-5 text-[#ff0000]" />
                <span>Connected YouTube Channel</span>
              </h2>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 max-w-xl">
                Connect your YouTube channel with read-only access to view your channel profile, uploads, and playlists.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {ytConn && (
                <>
                  <button
                    type="button"
                    onClick={() => refreshYTMutation.mutate()}
                    disabled={refreshYTMutation.isPending}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshYTMutation.isPending ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleConnectYouTube}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-blue-600/15 text-blue-500"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Reconnect</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => disconnectYTMutation.mutate()}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-red-500/10 text-red-500 hover:bg-red-500/20"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </button>
                </>
              )}
              {!ytConn && (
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
          </div>

          {ytDetails?.permissionNotes && ytDetails.permissionNotes.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-600 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <span>{ytDetails.permissionNotes.join(' ')}</span>
              {ytDetails.reconnectNeeded && (
                <button
                  type="button"
                  onClick={handleConnectYouTube}
                  className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold text-xs"
                >
                  Reconnect YouTube Account
                </button>
              )}
            </div>
          )}

          {ytConn && (
            <div className="pt-4 border-t border-[#e5e5e5] dark:border-[#2e2e2e] space-y-6">
              <div className="flex items-center gap-4">
                {ytConn.thumbnailUrl && (
                  <img src={ytConn.thumbnailUrl} alt={ytConn.channelTitle} className="w-16 h-16 rounded-full object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-lg">{ytConn.channelTitle}</div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa]">
                    {ytConn.channelHandle || ytConn.channelId} • {ytConn.channelId} •{' '}
                    {formatSubscribers(ytConn.subscriberCount, ytConn.hiddenSubscriberCount)} •{' '}
                    {ytConn.videoCount.toLocaleString()} videos
                    {ytConn.viewCount ? ` • ${formatViews(ytConn.viewCount)}` : ''}
                  </div>
                  {(ytConn.lastSyncedAt || ytConn.uploadsPlaylistId || ytConn.scope) && (
                    <div className="text-[11px] text-[#707070] dark:text-[#9e9e9e] mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                      {ytConn.lastSyncedAt && (
                        <span>Last synced: {new Date(ytConn.lastSyncedAt).toLocaleString()}</span>
                      )}
                      {ytConn.uploadsPlaylistId && <span>Uploads playlist: {ytConn.uploadsPlaylistId}</span>}
                      <span>Access: {ytConn.scope.includes('youtube.force-ssl') ? 'Read & Write' : 'Read-Only'}</span>
                    </div>
                  )}
                  {ytConn.availableChannels && ytConn.availableChannels.length > 1 && (
                    <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mt-1">
                      Google account channels detected ({ytConn.availableChannels.length}):{' '}
                      {ytConn.availableChannels.map((c) => c.channelTitle).join(', ')}. To switch channel, tap Reconnect
                      and choose the desired Brand Account in Google.
                    </div>
                  )}
                  {ytConn.description && (
                    <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 line-clamp-2">{ytConn.description}</p>
                  )}
                </div>
              </div>

              {ytDetails && ytDetails.videos.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-3">Your Connected YouTube Uploads (Read-Only)</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {ytDetails.videos.map((v) => (
                      <VideoCard key={`ytmine-${v.id}`} video={v} />
                    ))}
                  </div>
                </div>
              )}

              {ytDetails && ytDetails.playlists.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-3">Connected YouTube Playlists (Read-Only)</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {ytDetails.playlists.map((pl) => (
                      <div
                        key={pl.id}
                        className="p-3 rounded-xl border border-[#e5e5e5] dark:border-[#303030] hover:bg-[#f9f9f9] dark:hover:bg-[#222] text-sm flex items-center justify-between gap-2"
                      >
                        <Link
                          to={`/playlists/${encodeURIComponent(pl.id)}`}
                          className="min-w-0 flex-1"
                        >
                          <div className="font-medium truncate hover:underline">{pl.title}</div>
                          <div className="text-xs text-[#888]">{pl.itemCount} videos</div>
                        </Link>
                        <a
                          href={`https://www.youtube.com/playlist?list=${encodeURIComponent(pl.id.replace(/^ytpl_/, ''))}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${pl.title} on YouTube`}
                          className="p-2 rounded-full hover:bg-[#e5e5e5] dark:hover:bg-[#333] text-[#606060] dark:text-[#aaaaaa] shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Settings, Privacy & Notifications */}
      {activeTab === 'settings' && prefs && (
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-6">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Settings className="w-4 h-4" />
            <span>Playback, Privacy & Notification Settings</span>
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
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
              <span>AI personalized recommendations</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.privacyPublicPlaylists ?? true}
                onChange={(e) => setPrefs({ ...prefs, privacyPublicPlaylists: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Show public playlists on my TubePlus channel</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.privacyShowSubscriptions ?? true}
                onChange={(e) => setPrefs({ ...prefs, privacyShowSubscriptions: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Show my TubePlus subscriptions</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.notifyComments ?? true}
                onChange={(e) => setPrefs({ ...prefs, notifyComments: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Notify on comments & replies</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.notifySubscriptions ?? true}
                onChange={(e) => setPrefs({ ...prefs, notifySubscriptions: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Notify on new TubePlus subscribers</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.notifyUploads ?? true}
                onChange={(e) => setPrefs({ ...prefs, notifyUploads: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Notify when video uploads finish processing</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.dataSaverEnabled ?? false}
                onChange={(e) => setPrefs({ ...prefs, dataSaverEnabled: e.target.checked })}
                className="accent-[#ff0000]"
              />
              <span>Data-saving mode</span>
            </label>
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={toggleTheme}
                className="px-3 py-1 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium"
              >
                Theme: {theme === 'dark' ? 'Dark' : 'Light'}
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs">
                <span className="text-[#606060] dark:text-[#aaaaaa]">Language:</span>
                <select
                  value={prefs.language || 'en'}
                  onChange={(e) => setPrefs({ ...prefs, language: e.target.value })}
                  className="px-2.5 py-1 rounded-lg bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium outline-none"
                >
                  <option value="en">English</option>
                </select>
              </label>
            </div>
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

          <div className="pt-2 border-t border-[#e5e5e5] dark:border-[#2e2e2e] space-y-2">
            <div className="text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
              Hosted Backend Server URL (HTTPS, optional override)
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={backendUrlInput}
                onChange={(e) => setBackendUrlInput(e.target.value)}
                placeholder="https://your-tubeplus-backend.example.com"
                className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-xs outline-none"
              />
              <button
                type="button"
                onClick={handleSaveBackendUrl}
                className="px-4 min-h-[40px] py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium shrink-0"
              >
                Apply Server URL
              </button>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => savePrefsMutation.mutate({ ...prefs, theme })}
              disabled={savePrefsMutation.isPending}
              className="px-5 min-h-[44px] py-2 rounded-full bg-[#065fd4] hover:bg-[#0553ba] text-white text-sm font-medium disabled:opacity-60"
            >
              {savePrefsMutation.isPending ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
