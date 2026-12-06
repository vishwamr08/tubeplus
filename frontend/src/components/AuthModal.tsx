import React, { useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function AuthModal() {
  const { authModalOpen, closeAuthModal, login, register } = useAuth();
  const { showToast } = useToast();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!authModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
        showToast('Signed in to TubePlus');
      } else {
        await register(username.trim(), email.trim(), password, displayName.trim() || username.trim());
        showToast('Account created');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    try {
      const res = await api.getGoogleAuthUrl();
      if (!res.enabled || !res.authUrl) {
        setError(res.error || 'Google Sign-In is not configured on backend yet.');
        return;
      }
      window.location.href = res.authUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Google Sign-In');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl p-6 relative">
        <button
          type="button"
          onClick={closeAuthModal}
          className="absolute right-4 top-4 p-1.5 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#3f3f3f]"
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
          <h2 className="text-xl font-bold">{mode === 'login' ? 'Sign in to TubePlus' : 'Create TubePlus account'}</h2>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          className="w-full mb-4 flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-full border border-[#ccc] dark:border-[#444] hover:bg-[#f5f5f5] dark:hover:bg-[#2c2c2c] text-sm font-medium transition-colors"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.9-5.4 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.5 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z"
            />
          </svg>
          <span>Continue with Google</span>
        </button>

        <div className="relative flex py-1.5 items-center mb-4">
          <div className="flex-grow border-t border-[#e5e5e5] dark:border-[#3f3f3f]" />
          <span className="flex-shrink mx-3 text-xs text-[#888]">or with email</span>
          <div className="flex-grow border-t border-[#e5e5e5] dark:border-[#3f3f3f]" />
        </div>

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

          <div>
            <label className="block text-xs font-medium text-[#606060] dark:text-[#aaaaaa] mb-1">Password</label>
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

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 w-full py-2.5 rounded-full bg-[#065fd4] hover:bg-[#0553ba] text-white font-medium text-sm disabled:opacity-60 transition-colors"
          >
            {submitting ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}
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
                }}
                className="text-[#065fd4] dark:text-[#3ea6ff] font-medium hover:underline"
              >
                Create account
              </button>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className="text-[#065fd4] dark:text-[#3ea6ff] font-medium hover:underline"
              >
                Sign in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
