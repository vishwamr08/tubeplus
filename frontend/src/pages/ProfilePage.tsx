import { useEffect, useRef, useState } from 'react';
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
  GraduationCap,
  KeyRound,
  ListVideo,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api, getApiBaseUrl, setCustomBackendUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { formatSubscribers, formatViews, resolveMediaUrl } from '../utils/format';
import { isNativeApp, openOAuthUrl } from '../native/capacitor';
import { ChannelAvatar } from '../components/ChannelAvatar';
import { DownloadModal } from '../components/DownloadModal';
import { VideoCard } from '../components/VideoCard';
import { VideoThumbnail } from '../components/VideoThumbnail';
import { YouTubeShortsIcon } from '../components/YouTubeIcons';
import { useDownloads } from '../utils/downloads';
import { saveDeviceSettings } from '../utils/settings';
import type { UserPreferences, VideoItem } from '../types';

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
  const [libraryFilter, setLibraryFilter] = useState<'recents' | 'downloaded' | 'playlists' | 'courses' | 'watch-later'>('recents');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [premiumModalOpen, setPremiumModalOpen] = useState(false);
  const [mobileManageOpen, setMobileManageOpen] = useState(() => Boolean(searchParams.get('tab')));
  const [recapDismissed, setRecapDismissed] = useState(() => {
    try {
      return localStorage.getItem('tubeplus:recap-dismissed:2026') === '1';
    } catch {
      return false;
    }
  });
  const manageSectionRef = useRef<HTMLDivElement>(null);
  const downloads = useDownloads(user?.id);
  const [downloadVideo, setDownloadVideo] = useState<VideoItem | null>(null);

  const [prefs, setPrefs] = useState<UserPreferences | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'youtube' || tabParam === 'settings' || tabParam === 'profile') {
      setActiveTab(tabParam);
      setMobileManageOpen(true);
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
        'youtube-account',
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
    queryFn: () => api.getYouTubeAccountDetails(),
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

  const ytLikedSummaryQ = useQuery({
    queryKey: ['youtube-liked-preview', user?.id],
    queryFn: () => api.getYouTubeLikedVideos({ limit: 1 }),
    enabled: Boolean(user),
    retry: false,
  });

  const notifSummaryQ = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: api.getNotifications,
    enabled: Boolean(user),
  });

  const selectChannelMutation = useMutation({
    mutationFn: (channelId: string) => api.selectYouTubeChannel(channelId),
    onSuccess: async () => {
      for (const k of [
        'youtube-account',
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'youtube-liked-preview',
        'home',
        'home-shorts-shelf',
        'shorts-feed',
      ]) {
        qc.removeQueries({ queryKey: [k] });
      }
      await qc.invalidateQueries({ queryKey: ['youtube-account-details'] });
      showToast('Switched active channel');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Unable to switch channel'),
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
        'youtube-account',
        'youtube-account-status',
        'youtube-account-details',
        'youtube-subscriptions-feed',
        'youtube-liked',
        'youtube-liked-preview',
        'history',
        'watch-later',
        'liked',
        'user-playlists',
        'subscriptions',
        'home',
        'home-shorts-shelf',
        'shorts-feed',
      ]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
      showToast('Account data synced');
    },
    onError: (err) => showToast(err instanceof Error ? err.message : 'Sync failed'),
  });

  const handleGoogleSignInForYouTube = async () => {
    try {
      sessionStorage.setItem('tubeplus_oauth_return', '/profile');
      const res = await api.getGoogleAuthUrl();
      if (res.enabled && res.authUrl) {
        await openOAuthUrl(res.authUrl);
        return;
      }
      openAuthModal();
    } catch {
      openAuthModal();
    }
  };

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-3.5 sm:px-4 pt-2 pb-24 md:pb-12">
        <div className="md:hidden flex items-center justify-end gap-0.5 pb-6">
          <Link
            to="/search"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-[21px] h-[21px]" strokeWidth={1.9} />
          </Link>
          <Link
            to="/settings"
            aria-label="Settings"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Settings className="w-[21px] h-[21px]" strokeWidth={1.9} />
          </Link>
        </div>

        <div className="py-12 sm:py-20 text-center">
          <h1 className="text-xl font-bold mb-2">Your TubePlus Profile &amp; Library</h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa] mb-5">
            Sign in with Google or your TubePlus account to access your history, playlists, liked videos, and channel.
          </p>
          <button
            type="button"
            onClick={openAuthModal}
            className="px-6 min-h-[44px] py-2.5 rounded-full bg-[#065fd4] text-white text-sm font-medium"
          >
            Sign in
          </button>
        </div>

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
  const likedItems = (ytLikedSummaryQ.data?.items?.length ? ytLikedSummaryQ.data.items : likedSummaryQ.data?.items) ?? [];
  const likedTotalCount = ytLikedSummaryQ.data?.connected
    ? Math.max(ytLikedSummaryQ.data.total || 0, likedItems.length)
    : likedSummaryQ.data?.items?.length ?? 0;
  const watchLaterItems = watchLaterSummaryQ.data?.items ?? [];
  const playlistsList = playlistsSummaryQ.data?.items ?? [];
  const ytPlaylistsList = ytDetails?.playlists ?? [];
  const mergedPlaylists = [...playlistsList, ...ytPlaylistsList.filter((yp) => !playlistsList.some((p) => p.id === yp.id))];
  const coursePlaylists = mergedPlaylists.filter((p) =>
    /course|tutorial|bootcamp|lecture|learn|lesson/i.test(p.title),
  );
  const unreadNotifications = notifSummaryQ.data?.unreadCount ?? 0;
  const notificationItems = notifSummaryQ.data?.items ?? [];
  const profileHandle = ytConn?.channelHandle || `@${user.username}`;
  const profileName = ytConn?.channelTitle || user.displayName || user.username;
  const profileAvatar = ytConn?.thumbnailUrl || user.avatarUrl;

  return (
    <div className="max-w-5xl mx-auto px-3.5 sm:px-6 pt-2 sm:py-6 pb-24 md:pb-12 space-y-5">
      {/* Mobile YouTube "You" Top App Bar (matches Reference Screenshot 1) */}
      <div className="md:hidden flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => {
            setNotifOpen(false);
            setAccountMenuOpen((o) => !o);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 min-h-[36px] py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#222a35] text-[13px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]"
        >
          <span>Accounts</span>
          <ChevronDown className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setAccountMenuOpen(false);
              setNotifOpen((o) => !o);
            }}
            aria-label="Notifications"
            className="relative w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Bell className="w-[21px] h-[21px]" strokeWidth={1.9} />
            {unreadNotifications > 0 && (
              <span className="absolute top-1.5 right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#ff0000] text-white text-[10px] font-bold flex items-center justify-center leading-none">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </button>
          <Link
            to="/search"
            aria-label="Search"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-[21px] h-[21px]" strokeWidth={1.9} />
          </Link>
          <Link
            to="/settings"
            aria-label="Settings"
            className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Settings className="w-[21px] h-[21px]" strokeWidth={1.9} />
          </Link>
        </div>
      </div>

      {notifOpen && (
        <div className="md:hidden rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] border border-[#e5e5e5] dark:border-[#2c2c2c] p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm">Notifications</span>
            <div className="flex items-center gap-2">
              {unreadNotifications > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.markAllNotificationsRead();
                    void notifSummaryQ.refetch();
                  }}
                  className="text-[#065fd4] dark:text-[#3ea6ff] font-medium"
                >
                  Mark all read
                </button>
              )}
              <button
                type="button"
                aria-label="Close notifications"
                onClick={() => setNotifOpen(false)}
                className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {notificationItems.length === 0 ? (
            <div className="text-[#606060] dark:text-[#aaaaaa] py-2">No notifications yet.</div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {notificationItems.slice(0, 6).map((n) => (
                <Link
                  key={n.id}
                  to={n.link || '/'}
                  onClick={() => setNotifOpen(false)}
                  className="block rounded-xl p-2 bg-white dark:bg-[#242424] hover:opacity-90"
                >
                  <div className="font-medium text-[#0f0f0f] dark:text-[#f1f1f1] line-clamp-2">{n.title}</div>
                  {n.message && (
                    <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mt-0.5 line-clamp-1">
                      {n.message}
                    </div>
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {accountMenuOpen && (
        <div className="md:hidden rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] border border-[#e5e5e5] dark:border-[#2c2c2c] p-3.5 space-y-3 text-xs">
          {ytConn?.availableChannels && ytConn.availableChannels.length > 1 && (
            <div className="space-y-1.5">
              <div className="font-semibold text-[11px] uppercase tracking-wide text-[#606060] dark:text-[#aaaaaa]">
                YouTube Channels
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ytConn.availableChannels.map((ch) => {
                  const selected = ch.id === ytConn.channelId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      disabled={selectChannelMutation.isPending}
                      onClick={() => {
                        if (!selected) selectChannelMutation.mutate(ch.id);
                        setAccountMenuOpen(false);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium ${
                        selected
                          ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                          : 'bg-white dark:bg-[#272727]'
                      }`}
                    >
                      <span>{ch.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAccountMenuOpen(false);
                setActiveTab('profile');
                setMobileManageOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-[#272727] font-medium"
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>Edit profile</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAccountMenuOpen(false);
                setActiveTab('youtube');
                setMobileManageOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white dark:bg-[#272727] font-medium"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Connected Account</span>
            </button>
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
        </div>
      )}

      {/* YouTube "You" Profile Identity Header + Dual Pills (Screenshot 1) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            <ChannelAvatar src={profileAvatar} name={profileName} size="xl" />
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] sm:text-2xl font-bold truncate leading-tight">
                {profileName}
              </h1>
              <div className="mt-0.5 text-[13px] text-[#606060] dark:text-[#aaaaaa] truncate">
                {profileHandle}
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

        {/* Dual Action Pills matching Reference Screenshot 1 */}
        <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
          <button
            type="button"
            onClick={() => {
              if (ytConn?.channelId) {
                navigate(`/channel/yt_${encodeURIComponent(ytConn.channelId)}`);
              } else {
                setActiveTab('youtube');
                setMobileManageOpen(true);
                manageSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            }}
            className="min-h-[40px] py-2 px-4 rounded-full bg-[#d3e3fd] text-[#0f0f0f] text-[13px] font-semibold hover:opacity-90 transition-opacity"
          >
            View channel
          </button>
          <button
            type="button"
            onClick={() => setPremiumModalOpen(true)}
            className="min-h-[40px] py-2 px-4 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#0f0f0f] dark:text-[#f1f1f1] text-[13px] font-semibold hover:opacity-90 transition-opacity"
          >
            Get Premium
          </button>
        </div>

        {/* Yearly Recap Banner (dismissible, matching Reference Screenshot 1) */}
        {!recapDismissed && (
          <div className="rounded-xl bg-[#f2f2f2] dark:bg-[#212121] px-3.5 py-3 flex items-center gap-3 sm:max-w-md">
            <Link
              to="/history"
              className="w-11 h-11 rounded-lg bg-gradient-to-br from-[#ff0033] via-[#ff3366] to-[#3ea6ff] text-white flex items-center justify-center shrink-0 font-bold text-xs shadow-sm"
            >
              <Sparkles className="w-5 h-5" />
            </Link>
            <Link to="/history" className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] leading-snug">
                Your 2026 Recap is here!
              </div>
              <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa] leading-snug mt-0.5">
                Celebrate your year on TubePlus. Get yours now.
              </div>
            </Link>
            <button
              type="button"
              aria-label="Dismiss 2026 Recap"
              onClick={() => {
                setRecapDismissed(true);
                try {
                  localStorage.setItem('tubeplus:recap-dismissed:2026', '1');
                } catch {
                  // Ignore storage errors
                }
              }}
              className="p-1.5 rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* History Horizontal Strip (matches Reference Screenshot 1) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link to="/history" className="inline-flex items-center gap-1 group">
            <h2 className="text-[19px] font-bold tracking-tight">History</h2>
            <ChevronRight className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] group-hover:translate-x-0.5 transition-transform" />
          </Link>
          <Link
            to="/history"
            className="hidden sm:inline-flex px-3.5 py-1.5 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-xs font-medium hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            View all
          </Link>
        </div>

        <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar items-start">
          {videoHistory.slice(0, 8).map((v) => (
            <Link
              key={`you-hist-${v.id}`}
              to={`/watch/${encodeURIComponent(v.id)}`}
              className="w-[152px] shrink-0 group"
            >
              <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] mb-1.5">
                <VideoThumbnail
                  src={v.thumbnailUrl}
                  alt={v.title}
                  durationSeconds={v.durationSeconds}
                  showDuration={false}
                />
                {v.isShort && (
                  <span className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 flex items-center justify-center">
                    <YouTubeShortsIcon className="w-3.5 h-3.5 text-white" filled />
                  </span>
                )}
                <div className="absolute bottom-0 inset-x-0 h-[3px] bg-white/30">
                  <div className="h-full w-2/3 yt-progress-gradient" />
                </div>
              </div>
              <div className="flex items-start justify-between gap-1">
                <div className="text-[13px] font-medium line-clamp-2 leading-snug text-[#0f0f0f] dark:text-[#f1f1f1] flex-1">
                  {v.title}
                </div>
                <button
                  type="button"
                  aria-label="Remove from history"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void api.deleteHistoryItem(v.id).then(() => {
                      void qc.invalidateQueries({ queryKey: ['history'] });
                      showToast('Removed from watch history');
                    });
                  }}
                  className="p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[#606060] dark:text-[#aaaaaa] shrink-0"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">
                {v.channelName}
              </div>
            </Link>
          ))}

          {shortsHistory.length > 0 && (
            <Link to="/shorts" className="w-[152px] shrink-0 group">
              <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] mb-1.5">
                <VideoThumbnail
                  src={shortsHistory[0]?.thumbnailUrl}
                  alt="Shorts history"
                  showDuration={false}
                />
                <span className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-black/75 flex items-center justify-center">
                  <YouTubeShortsIcon className="w-3.5 h-3.5 text-white" filled />
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <div className="text-[13px] font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">Shorts</div>
                <MoreHorizontal className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
              </div>
              <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa]">
                {shortsHistory.length} watched
              </div>
            </Link>
          )}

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

      {/* Library Section with Chips + Stacked-Lip Thumbnail Cards (matches Reference Screenshot 1) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <Link to="/library" className="inline-flex items-center gap-1 group">
            <h2 className="text-[19px] font-bold tracking-tight">Library</h2>
          </Link>
        </div>

        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { id: 'recents', label: 'Recents', chevron: true },
            { id: 'downloaded', label: 'Downloaded' },
            { id: 'playlists', label: 'Playlists' },
            { id: 'courses', label: 'Courses' },
            { id: 'watch-later', label: 'Watch later' },
          ].map((chip) => {
            const active = libraryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setLibraryFilter(chip.id as typeof libraryFilter)}
                className={`inline-flex items-center gap-1 px-3.5 min-h-[34px] py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1]'
                }`}
              >
                <span>{chip.label}</span>
                {chip.chevron && <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            );
          })}
        </div>

        <div className="space-y-3">
          {(libraryFilter === 'recents' || libraryFilter === 'playlists') && (
            <Link
              to="/liked"
              className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="w-[152px] shrink-0">
                <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                  {likedItems[0]?.thumbnailUrl ? (
                    <VideoThumbnail src={likedItems[0].thumbnailUrl} alt="Liked videos" showDuration={false} />
                  ) : null}
                  <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center">
                    <ThumbsUp className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Liked videos</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Private{likedTotalCount > 0 ? ` • ${likedTotalCount.toLocaleString()}` : ''}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'downloaded') && (
            <Link
              to="/downloads"
              className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="w-[152px] shrink-0">
                <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                  {downloads[0]?.thumbnailUrl ? (
                    <img
                      src={resolveMediaUrl(downloads[0].thumbnailUrl)}
                      alt="Downloads"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Download className="w-6 h-6 text-[#aaaaaa]" />
                  )}
                  <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center">
                    <Download className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Downloads</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  {downloads.length > 0 ? `${downloads.length} saved` : 'On this device'}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'watch-later') && (
            <Link
              to="/watch-later"
              className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
            >
              <div className="w-[152px] shrink-0">
                <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                  {watchLaterItems[0]?.thumbnailUrl ? (
                    <VideoThumbnail src={watchLaterItems[0].thumbnailUrl} alt="Watch later" showDuration={false} />
                  ) : null}
                  <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center">
                    <Clock className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Watch later</div>
                <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                  Private • {watchLaterItems.length} {watchLaterItems.length === 1 ? 'video' : 'videos'}
                </div>
              </div>
              <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
            </Link>
          )}

          {(libraryFilter === 'recents' || libraryFilter === 'playlists') && (
            <>
              <Link
                to="/playlists"
                className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
              >
                <div className="w-[152px] shrink-0">
                  <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                  <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                    {mergedPlaylists[0]?.thumbnailUrl ? (
                      <VideoThumbnail src={mergedPlaylists[0].thumbnailUrl} alt="Playlists" showDuration={false} />
                    ) : (
                      <ListVideo className="w-6 h-6 text-[#aaaaaa]" />
                    )}
                    <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center">
                      <ListVideo className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">Playlists</div>
                  <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                    {mergedPlaylists.length} {mergedPlaylists.length === 1 ? 'playlist' : 'playlists'} • View all
                  </div>
                </div>
                <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
              </Link>

              {(libraryFilter === 'playlists' ? mergedPlaylists : mergedPlaylists.slice(0, 3)).map((pl) => (
                <Link
                  key={`you-pl-${pl.id}`}
                  to={`/playlists/${encodeURIComponent(pl.id)}`}
                  className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
                >
                  <div className="w-[152px] shrink-0">
                    <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                    <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                      {pl.thumbnailUrl ? (
                        <VideoThumbnail src={pl.thumbnailUrl} alt={pl.title} showDuration={false} />
                      ) : (
                        <ListVideo className="w-6 h-6 text-[#aaaaaa]" />
                      )}
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-medium">
                        {pl.itemCount || pl.items?.length || 0}
                      </span>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] truncate">
                      {pl.title}
                    </div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                      {pl.isPublic ? 'Public' : 'Private'} • {pl.itemCount || pl.items?.length || 0} videos
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                </Link>
              ))}
            </>
          )}

          {libraryFilter === 'watch-later' && watchLaterItems.length > 0 && (
            <div className="pt-2 space-y-2">
              {watchLaterItems.slice(0, 6).map((v) => (
                <Link
                  key={`you-wl-item-${v.id}`}
                  to={`/watch/${encodeURIComponent(v.id)}`}
                  className="flex items-center gap-3 py-1 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
                >
                  <div className="w-[120px] aspect-video rounded-lg overflow-hidden bg-[#272727] shrink-0">
                    <VideoThumbnail src={v.thumbnailUrl} alt={v.title} durationSeconds={v.durationSeconds} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium line-clamp-2">{v.title}</div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">{v.channelName}</div>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {libraryFilter === 'downloaded' && downloads.length > 0 && (
            <div className="pt-2 space-y-2">
              {downloads.slice(0, 6).map((d) => (
                <Link
                  key={`you-dl-item-${d.videoId}`}
                  to={`/watch/${encodeURIComponent(d.videoId)}?offline=1`}
                  className="flex items-center gap-3 py-1 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
                >
                  <div className="w-[120px] aspect-video rounded-lg overflow-hidden bg-[#272727] shrink-0">
                    <VideoThumbnail src={d.thumbnailUrl} alt={d.title} durationSeconds={d.durationSeconds} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium line-clamp-2">{d.title}</div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] truncate mt-0.5">
                      {d.status === 'completed' ? `Offline ready • ${d.quality}` : `${d.status} • ${d.progress}%`}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {libraryFilter === 'courses' && (
            coursePlaylists.length === 0 ? (
              <div className="rounded-2xl bg-[#f5f5f5] dark:bg-[#1b1b1b] p-4 text-xs text-[#606060] dark:text-[#aaaaaa]">
                No course playlists found yet. Playlists from educational channels you save appear here.
              </div>
            ) : (
              coursePlaylists.map((pl) => (
                <Link
                  key={pl.id}
                  to={`/playlists/${encodeURIComponent(pl.id)}`}
                  className="flex items-center gap-3.5 py-0.5 rounded-2xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors"
                >
                  <div className="w-[152px] shrink-0">
                    <div className="mx-3 h-1 rounded-t-md bg-[#c5c5c5] dark:bg-[#525252]" />
                    <div className="relative aspect-video rounded-xl overflow-hidden bg-[#272727] flex items-center justify-center">
                      {pl.thumbnailUrl ? (
                        <VideoThumbnail src={pl.thumbnailUrl} alt={pl.title} showDuration={false} />
                      ) : (
                        <GraduationCap className="w-6 h-6 text-[#aaaaaa]" />
                      )}
                      <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center">
                        <GraduationCap className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] truncate">{pl.title}</div>
                    <div className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                      Course • {pl.itemCount} videos
                    </div>
                  </div>
                  <MoreHorizontal className="w-5 h-5 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                </Link>
              ))
            )
          )}
        </div>
      </section>

      {premiumModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setPremiumModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#212121] rounded-2xl max-w-sm w-full p-5 space-y-3 border border-[#e5e5e5] dark:border-[#303030]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">TubePlus Membership</h3>
              <button
                type="button"
                aria-label="Close Premium modal"
                onClick={() => setPremiumModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#606060] dark:text-[#aaaaaa] leading-relaxed">
              Manage your TubePlus membership perks, offline media storage for authorized uploads, and personalization controls right inside Settings.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPremiumModalOpen(false)}
                className="px-4 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#303030] text-xs font-medium"
              >
                Close
              </button>
              <Link
                to="/settings"
                onClick={() => setPremiumModalOpen(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#065fd4] text-white text-xs font-semibold"
              >
                <span>Open Settings</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Account Management Tabs (desktop always visible; mobile only when explicitly opened) */}
      <div className={mobileManageOpen ? 'space-y-4' : 'hidden md:block space-y-4'}>
      <div ref={manageSectionRef} className="flex gap-4 overflow-x-auto no-scrollbar border-b border-[#e5e5e5] dark:border-[#303030] text-sm font-medium pt-2">
        {[
          { id: 'profile', label: 'Profile & Security', icon: UserIcon },
          { id: 'youtube', label: 'Connected Account & Sync', icon: CheckCircle2 },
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
                    <VideoCard key={`prof-hist-${v.id}`} video={v} onDownload={setDownloadVideo} />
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
              Permanently deletes your TubePlus profile, uploaded videos, playlists, history, and connected Google OAuth tokens.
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

      {/* TAB 2: Connected Google & Channel Account Sync */}
      {activeTab === 'youtube' && (
        <section className="rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-6 space-y-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <CheckCircle2 className={`w-5 h-5 ${ytConn ? 'text-emerald-500' : 'text-[#888]'}`} />
                <span>Account Authentication &amp; Library Sync</span>
              </h2>
              <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 max-w-xl">
                {user.googleSub
                  ? ytConn && !ytDetails?.missingScope
                    ? 'Google authentication and read-only channel access are already connected and synchronized automatically.'
                    : ytDetails?.missingScope
                    ? 'Google identity is signed in, but read-only channel permissions are required to sync subscriptions, playlists, and liked videos.'
                    : 'Google identity is signed in. Sync or grant read permissions below if channel data is unavailable.'
                  : 'Signed in with TubePlus email/password. Sign in with Google if you want to sync subscriptions, playlists, and liked videos.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {ytConn && (
                <button
                  type="button"
                  onClick={() => refreshYTMutation.mutate()}
                  disabled={refreshYTMutation.isPending}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshYTMutation.isPending ? 'animate-spin' : ''}`} />
                  <span>{refreshYTMutation.isPending ? 'Syncing...' : 'Sync Account Data'}</span>
                </button>
              )}
              {(!ytConn || ytDetails?.missingScope || ytDetails?.reconnectNeeded) && (
                <button
                  type="button"
                  onClick={handleGoogleSignInForYouTube}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] hover:opacity-90"
                >
                  <span>
                    {user.googleSub && ytDetails?.missingScope
                      ? 'Grant Read Permission via Google'
                      : 'Sign in with Google'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-xl border border-[#e5e5e5] dark:border-[#2e2e2e] p-3">
              <div className="font-semibold">Google Sign-In</div>
              <div className="text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                {user.googleSub ? 'Authenticated' : 'Email / password account'}
              </div>
            </div>
            <div className="rounded-xl border border-[#e5e5e5] dark:border-[#2e2e2e] p-3">
              <div className="font-semibold">Channel Authorization</div>
              <div className="text-[#606060] dark:text-[#aaaaaa] mt-0.5">
                {ytConn
                  ? ytDetails?.missingScope
                    ? 'Connected (read scope missing)'
                    : 'Granted (already connected)'
                  : 'Disconnected'}
              </div>
            </div>
            {ytDetails?.syncStatus && (
              <>
                {([
                  ['Playlists', ytDetails.syncStatus.playlists],
                  ['Subscriptions', ytDetails.syncStatus.subscriptions],
                  ['Liked videos', ytDetails.syncStatus.likedVideos],
                  ['Watch history', ytDetails.syncStatus.watchHistory],
                  ['Saved videos', ytDetails.syncStatus.savedVideos],
                ] as const).map(([label, st]) =>
                  st ? (
                    <div key={label} className="rounded-xl border border-[#e5e5e5] dark:border-[#2e2e2e] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{label}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            st.status === 'synced'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : st.status === 'missing_scope' || st.status === 'error'
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'bg-[#f2f2f2] dark:bg-[#272727] text-[#606060] dark:text-[#aaaaaa]'
                          }`}
                        >
                          {st.status}
                        </span>
                      </div>
                      {st.message && (
                        <div className="text-[11px] text-[#606060] dark:text-[#aaaaaa] mt-1 line-clamp-2">
                          {st.message}
                        </div>
                      )}
                    </div>
                  ) : null
                )}
              </>
            )}
          </div>

          {ytDetails?.permissionNotes && ytDetails.permissionNotes.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-600 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <span>{ytDetails.permissionNotes.join(' ')}</span>
              {ytDetails.reconnectNeeded && (
                <button
                  type="button"
                  onClick={handleGoogleSignInForYouTube}
                  className="px-3 py-1 rounded-full bg-amber-500 text-black font-semibold text-xs"
                >
                  Sign in with Google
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
                    <div className="mt-2 space-y-1.5">
                      <div className="text-[11px] font-medium text-[#606060] dark:text-[#aaaaaa]">
                        Switch Brand Account / Channel ({ytConn.availableChannels.length}):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ytConn.availableChannels.map((c) => {
                          const isCurrent = c.id === ytConn.channelId;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              disabled={isCurrent || selectChannelMutation.isPending}
                              onClick={() => selectChannelMutation.mutate(c.id)}
                              className={`px-3 py-1 rounded-full text-xs font-medium ${
                                isCurrent
                                  ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                                  : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                              }`}
                            >
                              {c.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {ytConn.description && (
                    <p className="text-xs text-[#606060] dark:text-[#aaaaaa] mt-1 line-clamp-2">{ytConn.description}</p>
                  )}
                </div>
              </div>

              {ytDetails && ytDetails.videos.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-3">Your Synced Channel Uploads</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {ytDetails.videos.map((v) => (
                      <VideoCard key={`ytmine-${v.id}`} video={v} onDownload={setDownloadVideo} />
                    ))}
                  </div>
                </div>
              )}

              {ytDetails && ytDetails.playlists.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold mb-3">Synced Channel Playlists</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {ytDetails.playlists.map((pl) => (
                      <Link
                        key={pl.id}
                        to={`/playlists/${encodeURIComponent(pl.id)}`}
                        className="p-3 rounded-xl border border-[#e5e5e5] dark:border-[#303030] hover:bg-[#f9f9f9] dark:hover:bg-[#222] text-sm flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium truncate">{pl.title}</div>
                          <div className="text-xs text-[#888]">{pl.itemCount} videos</div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                      </Link>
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
      <DownloadModal video={downloadVideo} onClose={() => setDownloadVideo(null)} />
    </div>
  );
}
