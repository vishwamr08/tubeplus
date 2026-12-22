import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

function consumeReturnPath(): string {
  try {
    const saved = sessionStorage.getItem('tubeplus_oauth_return');
    sessionStorage.removeItem('tubeplus_oauth_return');
    if (saved && saved.startsWith('/') && !saved.startsWith('/auth/')) {
      return saved;
    }
  } catch {
    // ignore
  }
  return '/';
}

function friendlyOAuthError(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower === 'access_denied') {
    return 'Google sign-in was cancelled. You can continue browsing TubePlus or try again.';
  }
  if (lower.includes('redirect_uri_mismatch') || lower.includes('invalid_request')) {
    return 'Google sign-in could not be completed because the redirect configuration does not match. Please try again later.';
  }
  if (lower.includes('invalid or expired oauth state') || lower.includes('expired oauth state')) {
    return 'Your Google sign-in session expired. Please try signing in again.';
  }
  if (lower.includes('session exchange code')) {
    return 'Your sign-in confirmation expired or was already used. Please sign in again.';
  }
  if (lower.includes('unauthorized_client') || lower.includes('invalid_client')) {
    return 'Google sign-in is temporarily unavailable. Please try again later.';
  }
  if (lower.includes('token exchange failed')) {
    return 'We could not verify your Google sign-in. Please try again.';
  }
  return raw;
}

export function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setSession, closeAuthModal, setYouTubePermissionNote } = useAuth();
  const { showToast } = useToast();
  const initialErr = searchParams.get('error');
  const [error, setError] = useState(initialErr ? friendlyOAuthError(initialErr) : '');
  const handledCodeRef = useRef('');

  useEffect(() => {
    const errParam = searchParams.get('error');
    if (errParam) {
      if (errParam === 'access_denied') {
        closeAuthModal();
        showToast('Google sign-in cancelled');
        navigate(consumeReturnPath(), { replace: true });
        return;
      }
      setError(friendlyOAuthError(errParam));
      return;
    }
    const code = searchParams.get('code')?.trim() || '';
    if (!code) {
      setError('Missing OAuth authorization exchange code.');
      return;
    }
    if (handledCodeRef.current === code) {
      return;
    }
    handledCodeRef.current = code;

    let active = true;
    void api
      .exchangeOAuthCode(code)
      .then((res) => {
        if (!active) return;
        setSession(res.token, res.user, {
          youtubeConnected: res.youtubeConnected,
          youtubeHasReadScope: res.youtubeHasReadScope,
          grantedScopes: res.grantedScopes,
          youtubeChannel: res.youtubeChannel,
        });
        closeAuthModal();
        if (res.youtubePermissionNote) {
          setYouTubePermissionNote(res.youtubePermissionNote);
          showToast(res.youtubePermissionNote);
        } else {
          setYouTubePermissionNote(null);
          showToast(
            res.youtubeChannel?.channelTitle
              ? `Signed in as ${res.youtubeChannel.channelTitle}`
              : `Signed in as ${res.user.displayName || res.user.email}`
          );
        }
        navigate(consumeReturnPath(), { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        setError(friendlyOAuthError(err instanceof Error ? err.message : 'Google sign-in failed'));
      });
    return () => {
      active = false;
    };
  }, [searchParams]);

  return (
    <div className="max-w-md mx-auto py-20 px-4 text-center">
      {error ? (
        <div className="space-y-4">
          <h1 className="text-xl font-bold text-red-500">Google Sign-In Error</h1>
          <p className="text-sm text-[#606060] dark:text-[#aaaaaa]">{error}</p>
          <button
            type="button"
            onClick={() => navigate(consumeReturnPath(), { replace: true })}
            className="px-5 py-2 rounded-full bg-[#ff0000] hover:bg-[#cc0000] text-white text-sm font-medium"
          >
            Return to TubePlus
          </button>
        </div>
      ) : (
        <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">Completing Google sign-in...</div>
      )}
    </div>
  );
}
