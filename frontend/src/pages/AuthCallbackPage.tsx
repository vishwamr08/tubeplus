import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();
  const { showToast } = useToast();
  const [error, setError] = useState(searchParams.get('error') || '');

  useEffect(() => {
    const errParam = searchParams.get('error');
    if (errParam) {
      setError(errParam);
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
        navigate('/profile', { replace: true });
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
            onClick={() => navigate('/', { replace: true })}
            className="px-5 py-2 rounded-full bg-[#065fd4] text-white text-sm font-medium"
          >
            Return Home
          </button>
        </div>
      ) : (
        <div className="text-sm text-[#606060] dark:text-[#aaaaaa]">Completing Google sign-in...</div>
      )}
    </div>
  );
}
