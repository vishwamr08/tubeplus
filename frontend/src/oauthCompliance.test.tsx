import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { HomePage } from './pages/HomePage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { TermsPage } from './pages/TermsPage';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { api } from './api/client';

function renderApp(ui: React.ReactElement, initialRoute = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('Google OAuth Verification Compliance', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('uses original TubePlus branding (no YouTube wordmark or Google LLC copyright) in Header and Sidebar', () => {
    vi.spyOn(api, 'getYouTubeSubscriptionsFeed').mockResolvedValue({
      connected: false,
      channels: [],
      items: [],
      page: 1,
      limit: 1,
      total: 0,
      totalChannels: 0,
      hasMore: false,
      source: 'youtube',
    });
    vi.spyOn(api, 'getSubscriptions').mockResolvedValue({ channels: [], videos: [] });

    renderApp(
      <>
        <Header onToggleSidebar={() => {}} onOpenUpload={() => {}} />
        <Sidebar collapsed={false} mobileOpen={false} onCloseMobile={() => {}} />
      </>,
      '/',
    );

    expect(screen.getByRole('link', { name: 'TubePlus Home' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'YouTube Home' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^© 2026 Google LLC$/i)).not.toBeInTheDocument();
    expect(screen.getByText(/© 2026 TubePlus • Independent app, not affiliated with Google LLC or YouTube\./i)).toBeInTheDocument();
  });

  it('keeps the restored YouTube-style HomePage uncluttered while legal links remain accessible via Sidebar', async () => {
    vi.spyOn(api, 'getCategories').mockResolvedValue({ items: [] });
    vi.spyOn(api, 'getHome').mockResolvedValue({
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      hasMore: false,
    });

    renderApp(
      <>
        <Sidebar collapsed={false} mobileOpen={false} onCloseMobile={() => {}} />
        <HomePage />
      </>,
      '/',
    );

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /^Privacy Policy$/i })).toHaveAttribute('href', '/privacy');
    });
    expect(screen.getByRole('link', { name: /^Terms$/i })).toHaveAttribute('href', '/terms');
    expect(screen.queryByRole('region', { name: /About TubePlus/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/TubePlus product overview and Google API disclosures/i)).not.toBeInTheDocument();
  });

  it('publishes accurate implementation-verified Privacy Policy disclosures (no false Supabase claim)', () => {
    renderApp(<PrivacyPolicyPage />, '/privacy');

    expect(screen.getByRole('heading', { name: 'TubePlus Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByText(/Google API Services User Data Policy/i)).toBeInTheDocument();
    expect(screen.getAllByText(/youtube\.readonly/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/stateless, database-free mode/i)).toBeInTheDocument();
    expect(screen.getByText(/AES-256-GCM/i)).toBeInTheDocument();
    expect(screen.getAllByText(/tubeplus_watch_history_v2/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/tubeplus_yt_conn/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/api\.groq\.com/i)).toBeInTheDocument();
    expect(screen.getAllByText(/non-consensual intimate imagery/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /Google Account Permissions/i })).toHaveAttribute(
      'href',
      'https://myaccount.google.com/permissions',
    );
    expect(screen.getByRole('link', { name: /vishwamr948@gmail\.com/i })).toHaveAttribute(
      'href',
      'mailto:vishwamr948@gmail.com',
    );
  });

  it('publishes comprehensive Terms of Service with independent disclaimer, third-party links, and contact email', () => {
    renderApp(<TermsPage />, '/terms');

    expect(screen.getByRole('heading', { name: 'TubePlus Terms and Conditions' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /YouTube Terms of Service/i })).toHaveAttribute(
      'href',
      'https://www.youtube.com/t/terms',
    );
    expect(screen.getByRole('link', { name: /Google Privacy Policy/i })).toHaveAttribute(
      'href',
      'https://policies.google.com/privacy',
    );
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && /not affiliated with, sponsored by, endorsed by/i.test(el.textContent || '')),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/non-consensual intimate imagery/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: /vishwamr948@gmail\.com/i })).toHaveAttribute(
      'href',
      'mailto:vishwamr948@gmail.com',
    );
  });
});
