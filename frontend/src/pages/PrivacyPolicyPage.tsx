import { Link } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Lock, Shield, Trash2 } from 'lucide-react';

export function PrivacyPolicyPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10 pb-24 md:pb-14 space-y-6 text-sm text-[#202020] dark:text-[#d4d4d4] leading-relaxed">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to TubePlus Home</span>
        </Link>
        <Link
          to="/terms"
          className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
        >
          Terms of Service
        </Link>
      </div>

      <header className="space-y-2 border-b border-[#e5e5e5] dark:border-[#2e2e2e] pb-5">
        <div className="inline-flex items-center gap-2 text-[#ff0000] font-semibold text-xs uppercase tracking-wider">
          <Shield className="w-4 h-4" />
          <span>Privacy Policy</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          TubePlus Privacy Policy
        </h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
          Effective date: December 9, 2026 • Application Homepage:{' '}
          <a
            href="https://tubeplus-frontend.onrender.com"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            https://tubeplus-frontend.onrender.com
          </a>
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">1. Overview</h2>
        <p>
          TubePlus provides video discovery, official YouTube IFrame playback, Watch Together rooms, and Creator Studio
          features. This Privacy Policy explains what information TubePlus accesses when you create an account, sign in
          with Google, or optionally connect your personal YouTube account, and how that information is stored, used,
          and protected.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          2. Google OAuth &amp; YouTube Data Accessed
        </h2>
        <p>
          TubePlus uses standard Google OAuth 2.0 with PKCE and OpenID Connect. You may browse public videos without
          signing in. If you choose to sign in or connect your YouTube account, TubePlus requests only the minimum
          necessary permissions:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Google Sign-In (<code>openid</code>, <code>email</code>, <code>profile</code>):</strong> Used to
            authenticate your TubePlus profile using your verified email address, display name, profile avatar, and
            Google account identifier (<code>sub</code>).
          </li>
          <li>
            <strong>
              YouTube Account Connection (<code>https://www.googleapis.com/auth/youtube.readonly</code>):
            </strong>{' '}
            Optional read-only permission used solely when you click <em>Connect YouTube Account</em> to display your
            own YouTube channel metadata, uploaded videos, playlists, liked videos, and subscribed channels inside
            TubePlus. TubePlus does not request write, delete, or upload permissions on your YouTube account.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          3. How Your Data Is Used (Google Limited Use Disclosure)
        </h2>
        <p>
          TubePlus uses your Google and YouTube data strictly to provide and personalize user-facing TubePlus features
          requested by you, including displaying your subscriptions feed, playlists, liked videos, and TubePlus watch
          history.
        </p>
        <p className="rounded-xl border border-[#e5e5e5] dark:border-[#303030] bg-[#f8f8f8] dark:bg-[#181818] p-3.5 text-xs">
          TubePlus&apos;s use and transfer to any other app of information received from Google APIs adheres to the{' '}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1"
          >
            Google API Services User Data Policy
            <ExternalLink className="w-3 h-3" />
          </a>
          , including the Limited Use requirements. TubePlus never sells your personal data, never uses Google user
          data for third-party advertising, and never shares your OAuth tokens or private YouTube data with third
          parties.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#065fd4] dark:text-[#3ea6ff]" />
          <span>4. Token Storage &amp; Security</span>
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Per-user isolation:</strong> Every user&apos;s YouTube OAuth access and refresh tokens are stored
            separately, keyed strictly to that authenticated user&apos;s unique TubePlus account ID, with database
            Row-Level Security policies enabled.
          </li>
          <li>
            <strong>Server-side only &amp; encrypted at rest:</strong> OAuth client secrets and YouTube access/refresh
            tokens are stored exclusively on the TubePlus backend server, encrypted at rest, and are never returned to
            any browser client or mobile app API response.
          </li>
          <li>
            <strong>HTTPS transport:</strong> All authentication callbacks and API requests in production operate over
            encrypted HTTPS connections.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2">
          <Trash2 className="w-4 h-4 text-red-500" />
          <span>5. Data Retention, Disconnection &amp; Deletion</span>
        </h2>
        <p>You remain in full control of your data at all times:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Disconnect YouTube:</strong> Go to{' '}
            <Link to="/profile?tab=youtube" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Profile → Connected YouTube Channel
            </Link>{' '}
            and click <em>Disconnect</em> to immediately delete your stored YouTube OAuth tokens and cached YouTube
            channel data from TubePlus.
          </li>
          <li>
            <strong>Revoke via Google:</strong> You can also revoke TubePlus access directly at any time from{' '}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1"
            >
              Google Account Permissions
              <ExternalLink className="w-3 h-3" />
            </a>
            .
          </li>
          <li>
            <strong>Delete TubePlus Account:</strong> From{' '}
            <Link to="/profile" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Profile &amp; Security
            </Link>
            , you can permanently delete your TubePlus account, which removes your profile, watch history, playlists,
            uploaded videos, and connected YouTube tokens.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">6. Third-Party Policies &amp; Contact</h2>
        <p>
          YouTube data displayed through TubePlus is also subject to the{' '}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            Google Privacy Policy
          </a>{' '}
          and the{' '}
          <a
            href="https://www.youtube.com/t/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            YouTube Terms of Service
          </a>
          .
        </p>
        <p>
          If you have privacy questions or data deletion requests, contact us at{' '}
          <a href="mailto:vishwamr948@gmail.com" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            vishwamr948@gmail.com
          </a>
          .
        </p>
      </section>
    </div>
  );
}
