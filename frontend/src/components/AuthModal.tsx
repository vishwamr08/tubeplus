import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { TubePlusLogoMark } from './TubePlusBrand';

export function AuthModal() {
  const {
    authModalOpen,
    closeAuthModal,
    signInWithGoogle,
    signingInWithGoogle,
    googleAuthError,
  } = useAuth();

  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAuthModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen, closeAuthModal]);

  if (!authModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
      onClick={closeAuthModal}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tubeplus-signin-title"
    >
      <div
        className="w-full max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/15 shadow-2xl p-6 pb-safe relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={closeAuthModal}
          className="absolute right-3 top-3 w-10 h-10 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 mb-5">
          <TubePlusLogoMark className="w-[34px] h-[24px]" />
          <span
            className="text-[22px] font-bold tracking-[-0.04em] text-[#0f0f0f] dark:text-[#f1f1f1]"
            style={{ fontFamily: "'Roboto Condensed', 'Roboto', Arial, sans-serif" }}
          >
            TubePlus
          </span>
        </div>

        <h2
          id="tubeplus-signin-title"
          className="text-[20px] font-semibold text-[#0f0f0f] dark:text-[#f1f1f1] leading-7"
        >
          Sign in to TubePlus
        </h2>
        <p className="mt-1.5 text-[14px] leading-5 text-[#606060] dark:text-[#aaaaaa]">
          Continue with your Google account to like videos, subscribe to channels, comment, upload videos, and sync your YouTube library.
        </p>

        <div className="mt-5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/10 p-3.5 space-y-2 text-[13px] text-[#606060] dark:text-[#aaaaaa]">
          <div className="flex items-center gap-2 text-[#0f0f0f] dark:text-[#f1f1f1] font-medium">
            <ShieldCheck className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff] shrink-0" />
            <span>One unified Google Account</span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <span>Syncs subscriptions, playlists, liked videos, and your channel profile in one sign-in — no browser extension required.</span>
          </div>
        </div>

        {googleAuthError && (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-[13px] text-red-600 dark:text-red-400 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{googleAuthError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={signingInWithGoogle}
          onClick={() => void signInWithGoogle()}
          className="mt-5 w-full min-h-[44px] flex items-center justify-center gap-3 px-4 py-2.5 rounded-full bg-[#0f0f0f] text-white hover:bg-[#272727] dark:bg-[#f1f1f1] dark:text-[#0f0f0f] dark:hover:bg-[#d9d9d9] font-medium text-[14px] disabled:opacity-60 transition-colors"
        >
          {signingInWithGoogle ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          )}
          <span>{signingInWithGoogle ? 'Signing in with Google...' : 'Sign in with Google'}</span>
        </button>

        <p className="mt-4 text-center text-[12px] text-[#606060] dark:text-[#aaaaaa]">
          By signing in, you agree to TubePlus{' '}
          <Link to="/terms" onClick={closeAuthModal} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Terms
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
