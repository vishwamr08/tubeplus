import { useEffect, useState } from 'react';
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
  if (raw === 'access_denied') {
    return 'Google sign-in was cancelled. You can continue browsing TubePlus or try again.';
  }
  return raw;
}

export function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();
  const { showToast } = useToast();
  const initialErr = searchParams.get('error');
  const [error, setError] = useState(initialErr ? friendlyOAuthError(initialErr) : '');

  useEffect(() => {
    const errParam = searchParams.get('error');
    if (errParam) {
      if (errParam === 'access_denied') {
        showToast('Google sign-in cancelled');
        navigate(consumeReturnPath(), { replace: true });
        return;
      }
      setError(friendlyOAuthError(errParam));
      return;
    }
    const code = searchParams.get('code');
    if (!code) {
      setError('Missing OAuth authorization exchange code.');
      return;
    }
    void api
      .exchangeOAuthCode(code)
      .then((res) => {
        setSession(res.token, res.user);
        showToast(`Signed in as ${res.user.displayName || res.user.email}`);
        navigate(consumeReturnPath(), { replace: true });
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Google sign-in failed');
      });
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
