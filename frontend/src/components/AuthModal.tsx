import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { isNativeApp, openOAuthUrl } from '../native/capacitor';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

export function AuthModal() {
  const { authModalOpen, closeAuthModal, login, register } = useAuth();
  const { showToast } = useToast();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    const onBrowserClosed = () => setGoogleLoading(false);
    window.addEventListener('tubeplus-oauth-browser-closed', onBrowserClosed);
    return () => window.removeEventListener('tubeplus-oauth-browser-closed', onBrowserClosed);
  }, []);

  if (!authModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
        showToast('Signed in to TubePlus');
      } else if (mode === 'register') {
        await register(username.trim(), email.trim(), password, displayName.trim() || username.trim());
        showToast('Account created');
      } else if (mode === 'forgot') {
        const res = await api.forgotPassword(email.trim());
        setInfo(
          res.devResetToken
            ? `${res.message} Dev reset token: ${res.devResetToken}`
            : res.message
        );
        if (res.devResetToken) {
          setResetToken(res.devResetToken);
        }
        setMode('reset');
      } else if (mode === 'reset') {
        await api.resetPassword(resetToken.trim(), password);
        showToast('Password updated. Sign in with your new password.');
        setMode('login');
        setPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleLoading || submitting) return;
    setError('');
    setInfo('');
    setGoogleLoading(true);
    try {
      const curPath = window.location.pathname + window.location.search;
      const returnPath = curPath.startsWith('/watch/') ? curPath : '/';
      try {
        sessionStorage.setItem('tubeplus_oauth_return', returnPath);
      } catch {
        // ignore storage errors
      }
      const res = await api.getGoogleAuthUrl();
      if (!res.enabled || !res.authUrl) {
        setError(res.error || 'Google sign-in is temporarily unavailable.');
        setGoogleLoading(false);
        return;
      }
      await openOAuthUrl(res.authUrl);
      if (!isNativeApp()) {
        setGoogleLoading(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Sign-In');
      setGoogleLoading(false);
    }
  };

  const heading =
    mode === 'login'
      ? 'Sign in to TubePlus'
      : mode === 'register'
      ? 'Create TubePlus account'
      : mode === 'forgot'
      ? 'Recover password'
      : 'Reset password';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-5 sm:p-6 pb-safe relative max-h-[92dvh] overflow-y-auto">
        <button
          type="button"
          onClick={closeAuthModal}
          className="absolute right-3 top-3 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 mb-5">
          <div className="w-8 h-[22px] rounded-[6px] bg-[#ff0000] flex items-center justify-center">
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-white ml-0.5">
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
          <h2 className="text-xl font-bold">{heading}</h2>
        </div>

        {(mode === 'login' || mode === 'register') && (
          <>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={googleLoading || submitting}
              className="w-full mb-4 flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-full border border-[#ccc] dark:border-[#444] hover:bg-[#f5f5f5] dark:hover:bg-[#2c2c2c] text-sm font-medium transition-colors disabled:opacity-60"
            >
              {googleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.9-5.4 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.5 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z"
                  />
                </svg>
              )}
              <span>{googleLoading ? 'Signing in with Google...' : 'Sign in with Google'}</span>
            </button>
            <p className="text-[11px] text-center text-[#606060] dark:text-[#aaaaaa] -mt-2 mb-3">
              Signs you in to TubePlus and automatically syncs your channel subscriptions, playlists, and liked videos when authorized.
            </p>

            <div className="relative flex py-1.5 items-center mb-4">
              <div className="flex-grow border-t border-[#e5e5e5] dark:border-[#3f3f3f]" />
              <span className="flex-shrink mx-3 text-xs text-[#888]">or with email</span>
              <div className="flex-grow border-t border-[#e5e5e5] dark:border-[#3f3f3f]" />
            </div>
          </>
        )}

        {info && (
          <div className="mb-4 rounded-lg bg-blue-500/10 border border-blue-500/30 px-3 py-2 text-xs text-blue-600 dark:text-blue-300 break-all">
            {info}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-500">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Username</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="johndoe"
                  className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Display name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="John Doe"
                  className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
                />
              </div>
            </>
          )}

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
              />
            </div>
          )}

          {mode === 'reset' && (
            <div>
              <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Reset token</label>
              <input
                type="text"
                required
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Paste reset token"
                className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
              />
            </div>
          )}

          {mode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa]">
                  {mode === 'reset' ? 'New password' : 'Password'}
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError('');
                      setInfo('');
                    }}
                    className="text-xs text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full px-3.5 py-2 rounded-lg border border-[#ccc] dark:border-[#3f3f3f] bg-transparent text-sm outline-none focus:border-blue-500"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 w-full py-2.5 rounded-full bg-[#065fd4] hover:bg-[#0553ba] text-white font-medium text-sm disabled:opacity-60 transition-colors"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'login'
              ? 'Sign in'
              : mode === 'register'
              ? 'Create account'
              : mode === 'forgot'
              ? 'Request reset token'
              : 'Reset password'}
          </button>
        </form>

        <div className="mt-4 pt-4 border-t border-[#e5e5e5] dark:border-[#3f3f3f] text-center text-sm text-[#606060] dark:text-[#aaaaaa]">
          {mode === 'login' ? (
            <>
              New to TubePlus?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                  setInfo('');
                }}
                className="text-[#065fd4] dark:text-[#3ea6ff] font-medium hover:underline"
              >
                Create account
              </button>
            </>
          ) : (
            <>
              Back to{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setInfo('');
                }}
                className="text-[#065fd4] dark:text-[#3ea6ff] font-medium hover:underline"
              >
                Sign in
              </button>
            </>
          )}
        </div>

        <p className="mt-3 text-center text-[11px] text-[#606060] dark:text-[#aaaaaa]">
          By continuing, you agree to TubePlus&apos;s{' '}
          <Link to="/terms" onClick={closeAuthModal} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link to="/privacy" onClick={closeAuthModal} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
