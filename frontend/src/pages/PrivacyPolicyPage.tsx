import { Link } from 'react-router-dom';
import { ArrowLeft, Database, ExternalLink, Lock, Mail, Shield, Trash2 } from 'lucide-react';
import {
  APP_NAME,
  getPublicAppUrl,
  LEGAL_EFFECTIVE_DATE,
  SUPPORT_EMAIL,
} from '../config/site';
import { TubePlusWordmark } from '../components/TubePlusBrand';

export function PrivacyPolicyPage() {
  const publicUrl = getPublicAppUrl();

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-10 pb-24 md:pb-14 space-y-6 text-sm text-[#202020] dark:text-[#d4d4d4] leading-relaxed">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to {APP_NAME} Home</span>
        </Link>
        <div className="flex items-center gap-4 text-xs">
          <Link
            to="/terms"
            className="font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            Terms of Service
          </Link>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            Support
          </a>
        </div>
      </div>

      <header className="space-y-3 border-b border-[#e5e5e5] dark:border-[#2e2e2e] pb-5">
        <TubePlusWordmark compact />
        <div className="inline-flex items-center gap-2 text-[#0284c7] dark:text-[#38bdf8] font-semibold text-xs uppercase tracking-wider">
          <Shield className="w-4 h-4" />
          <span>Privacy Policy</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          TubePlus Privacy Policy
        </h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
          Effective &amp; last updated: {LEGAL_EFFECTIVE_DATE} • Public Website:{' '}
          <a href={publicUrl} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            {publicUrl}
          </a>
        </p>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
          {APP_NAME} is an independent product and is not affiliated with, endorsed by, or an official product of Google LLC or YouTube.
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">1. Overview</h2>
        <p>
          {APP_NAME} provides public video discovery, official YouTube IFrame playback, Shorts browsing, subscriptions, playlists, Watch Together rooms, personal watch history management, and optional Creator Studio uploads for user-owned media. This Privacy Policy describes what data {APP_NAME} actually accesses, stores, processes, and shares based on the application&apos;s current implementation.
        </p>
        <p>
          You can browse and play public videos without signing in or connecting a Google account.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          2. Google Account Data &amp; OAuth Scopes
        </h2>
        <p>
          If you choose to sign in with Google, {APP_NAME} uses Google OAuth 2.0 Authorization Code flow with PKCE (<code>S256</code>), cryptographic <code>state</code>, and OpenID Connect <code>nonce</code> validation to request only these permissions:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Basic Google Profile (<code>openid</code>, <code>email</code>, <code>profile</code>):</strong> Your verified email address, display name, profile avatar URL, and Google account identifier (<code>sub</code>). {APP_NAME} derives a deterministic account ID from your Google <code>sub</code> to authenticate your profile and link your account without duplicates.
          </li>
          <li>
            <strong>
              YouTube Read-Only Access (<code>https://www.googleapis.com/auth/youtube.readonly</code>):
            </strong>{' '}
            Read-only access used solely to read and display your own authorized YouTube data inside {APP_NAME}. {APP_NAME} never requests write, upload, comment-posting, playlist-editing, or deletion permissions on your YouTube account.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          3. YouTube Account, Subscriptions &amp; Video Information
        </h2>
        <p>
          When authorized, the {APP_NAME} backend calls read-only YouTube Data API v3 endpoints (<code>channels</code>, <code>subscriptions</code>, <code>playlists</code>, and <code>playlistItems</code>) to display:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Your YouTube channel ID, title, handle, description, avatar, subscriber/view/video counts (respecting hidden subscriber counts), and uploads/likes playlist IDs.</li>
          <li>Your subscribed channels and recent uploads from those channels for the Subscriptions feed.</li>
          <li>Your authorized playlists, uploaded videos, and liked videos playlist items.</li>
          <li>Public video metadata, channel info, thumbnails, durations, and comments (retrieved via the official YouTube Data API v3 with an API key, and optionally supplemented by a read-only public metadata fallback bridge when enabled).</li>
        </ul>
        <p>
          All YouTube API data is keyed strictly to your authenticated user ID inside {APP_NAME} and is cached temporarily in server memory (default TTL 5 minutes) to reduce redundant API calls and respect Google quota limits.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          4. Watch History Collection &amp; Processing
        </h2>
        <p>
          Google deprecated YouTube Data API v3&apos;s private <code>watchHistory</code> (<code>HL</code>) playlist in 2016 and does not expose private YouTube watch history through <code>youtube.readonly</code>. {APP_NAME} operates standalone with no required browser extension and handles watch history honestly through clearly separated sources:
        </p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Automatic standalone in-app playback tracking:</strong> When you watch videos or Shorts inside {APP_NAME}, playback start, progress, duration, completion, last-watched timestamp, and repeated viewing sessions are saved locally in IndexedDB (<code>tubeplus_watch_history_v2</code>) and synced to your account when signed in. {APP_NAME} cannot observe future watches made on <code>youtube.com</code> outside {APP_NAME}.
          </li>
          <li>
            <strong>Automatic recovery of authorized datasets &amp; legacy records:</strong> On sign-in, startup, account switch, or reconnect, {APP_NAME}&apos;s standalone recovery coordinator automatically migrates previously stored local records (including any prior local archives) and recovers authorized datasets saved to your {APP_NAME} account without requiring manual uploads or browser extensions.
          </li>
          <li>
            <strong>Optional Google Data Portability API (EEA, UK &amp; Switzerland only):</strong> When explicitly enabled on a deployment and separately authorized via Google&apos;s isolated Data Portability OAuth scope (<code>https://www.googleapis.com/auth/dataportability.myactivity.youtube</code>), eligible accounts may request official YouTube My Activity archives. This scope is never requested during standard Sign-In and requires Google approval.
          </li>
          <li>
            <strong>Optional Google Takeout fallback:</strong> You may optionally upload your own <code>watch-history.json</code>, <code>watch-history.html</code>, or Takeout <code>.zip</code> archive (up to 200 MB), or restore a local JSON backup. Exports are not required for normal standalone operation.
          </li>
        </ul>
        <p>
          Available watch history events (never fabricated timestamps or unverified entries) are used to display your chronological history inside {APP_NAME} and personalize recommendations strictly separating Shorts from normal videos.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          5. Google API Limited Use &amp; AI Safety Disclosure
        </h2>
        <p className="rounded-xl border border-[#0284c7]/30 bg-[#0284c7]/5 dark:bg-[#0284c7]/10 p-4 text-xs leading-relaxed">
          {APP_NAME}&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1 font-medium"
          >
            Google API Services User Data Policy
            <ExternalLink className="w-3 h-3" />
          </a>
          , including the Limited Use requirements. {APP_NAME} does not sell personal data, does not use Google user data for targeted or third-party advertising, does not use Google user data for creditworthiness/lending, and does not transfer Google user data to data brokers.
        </p>
        <p>
          <strong>No AI-generated non-consensual intimate imagery:</strong> {APP_NAME} has no image-generation or deepfake features. Google APIs and Google user data are <strong>not</strong> used to generate, edit, process, or distribute AI-generated non-consensual intimate imagery or any synthetic imagery.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
          <span>6. OAuth Authorization, Token Handling &amp; Security</span>
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Server-side client secret:</strong> <code>GOOGLE_CLIENT_SECRET</code> is stored strictly in backend environment variables and is never embedded in the web bundle or mobile APK.
          </li>
          <li>
            <strong>Google ID token verification:</strong> Incoming Google ID tokens are verified against Google&apos;s published RS256 JWKS keys (<code>oauth2/v3/certs</code>), checking issuer, audience, expiration, and <code>email_verified</code>.
          </li>
          <li>
            <strong>Encrypted stateless OAuth tokens:</strong> {APP_NAME} never exposes plaintext Google access tokens or refresh tokens in API JSON responses (<code>json:&quot;-&quot;</code>). To survive cold restarts in our database-free deployment, the backend encrypts your YouTube connection bundle (and optional separate Data Portability token, when enabled) using <strong>AES-256-GCM</strong> (<code>enc:v1:</code>) derived from <code>TOKEN_ENCRYPTION_KEY</code> (falling back to <code>JWT_SECRET</code>) and stores them in <code>HttpOnly</code> cookies (<code>tubeplus_yt_conn</code> and optional <code>tubeplus_dp_conn</code>; <code>Secure</code> and <code>SameSite=None</code> in production) and an encrypted sync header (<code>X-TubePlus-YT-Token</code>) cached by the web client in <code>localStorage</code> (<code>tubeplus_yt_sync_token</code>).
          </li>
          <li>
            <strong>Application session &amp; passwords:</strong> {APP_NAME} issues HS256-signed JWT session tokens (default 7-day expiration) stored in browser <code>localStorage</code> (<code>tubeplus_auth_token</code>). Optional local email/password accounts hash passwords using bcrypt.
          </li>
          <li>
            <strong>Transport &amp; API protection:</strong> Production endpoints require HTTPS, apply security headers (<code>X-Content-Type-Options: nosniff</code>), enforce CORS origin allowlists, rate-limit requests, and sign authorized Creator media download URLs with HMAC-SHA256.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2">
          <Database className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
          <span>7. Local IndexedDB, Backend Storage &amp; Database Status</span>
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Local browser storage (IndexedDB &amp; <code>localStorage</code>):</strong> Your device stores local watch history, playback sessions, video metadata caches, per-account recovery checkpoints (<code>account_checkpoints</code>), offline authorized media, Takeout archives, and UI preferences in browser IndexedDB databases (<code>tubeplus_watch_history_v2</code> schema v2, <code>tubeplus_local_first_v1</code>, <code>tubeplus_takeout_archive_v1</code>) and <code>localStorage</code> keys (<code>tubeplus.local.v1</code>, <code>tubeplus_settings_v1</code>, <code>tubeplus_standalone_recovery_status_v1</code>, <code>tubeplus_auth_token</code>, <code>tubeplus_yt_sync_token</code>).
          </li>
          <li>
            <strong>Backend runtime storage (no active Supabase/PostgreSQL database):</strong> Although legacy SQL migration files remain in the source repository, the running {APP_NAME} Go backend operates in <strong>stateless, database-free mode</strong> (<code>/api/health</code> reports <code>&quot;database&quot;:&quot;none&quot;</code>) and does <strong>not</strong> actively connect to Supabase or PostgreSQL. Active user profiles, preferences, playlists, likes, comments, subscriptions, imported history, and watch history are kept in server memory and periodically snapshotted to a local JSON file (<code>runtime_state.json</code>, mode <code>0600</code>). On free-tier Render hosting, local disk storage is ephemeral across redeploys unless object storage is configured.
          </li>
          <li>
            <strong>Optional Cloudflare R2 / S3-compatible object storage:</strong> When the deployment operator configures <code>R2_*</code> or <code>S3_*</code> environment variables, uploaded Creator videos/HLS segments and the backend state snapshot (<code>state/runtime_state.json</code>) are stored in that bucket.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">8. Third-Party Services</h2>
        <p>{APP_NAME} interacts with the following third-party services only where needed:</p>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Google OAuth 2.0 &amp; YouTube Data API v3:</strong> Authentication and read-only YouTube channel/subscription/playlist/metadata retrieval.
          </li>
          <li>
            <strong>YouTube IFrame Player API:</strong> Embedded playback of public YouTube videos subject to YouTube&apos;s Terms of Service and creator embedding rules.
          </li>
          <li>
            <strong>Hosting infrastructure (Render / optional Vercel):</strong> Hosts the static frontend and Go backend API over HTTPS.
          </li>
          <li>
            <strong>Optional Cloudflare R2 / S3-compatible storage:</strong> Used when configured for uploaded Creator media and runtime snapshot persistence.
          </li>
          <li>
            <strong>Optional Groq API (<code>api.groq.com</code>):</strong> Used only when <code>GROQ_API_KEY</code> is configured on the backend to convert search prompts into concise keywords, rank up to 20 candidate videos using up to 6 recent history titles/categories and 6 liked titles/categories, or summarize authorized user-owned media descriptions/transcripts. Your email address, Google profile, and OAuth tokens are never sent to Groq.
          </li>
          <li>
            <strong>Google Fonts:</strong> Browser loads Roboto web fonts from <code>fonts.googleapis.com</code> / <code>fonts.gstatic.com</code>.
          </li>
          <li>
            <strong>Optional public metadata bridge (<code>youtubei.js</code>):</strong> Read-only public search/discovery fallback when enabled on the backend; never receives your Google OAuth tokens.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center gap-2">
          <Trash2 className="w-4 h-4 text-red-500" />
          <span>9. Data Retention, Deletion &amp; Revocation</span>
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Retention:</strong> In-memory server caches expire after 5 minutes by default. {APP_NAME} JWT sessions expire after 7 days (<code>JWT_TTL_HOURS=168</code>). The encrypted <code>tubeplus_yt_conn</code> cookie has a 30-day maximum age. Account and library data remain until you delete them (or until an ephemeral server restarts without object storage configured). Local IndexedDB data stays on your device until you clear it.
          </li>
          <li>
            <strong>Disconnect YouTube &amp; remote revocation:</strong> Visit{' '}
            <Link to="/profile?tab=youtube" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Profile → Connected Account &amp; Sync
            </Link>{' '}
            and choose <em>Disconnect YouTube</em>. This attempts remote revocation of the stored OAuth token with Google (<code>oauth2.googleapis.com/revoke</code>), deletes the server-stored YouTube connection record, clears the <code>tubeplus_yt_conn</code> cookie and client sync token, and invalidates cached YouTube responses. If you connected optional Data Portability, disconnecting it calls Google&apos;s authorization reset endpoint and clears <code>tubeplus_dp_conn</code>.
          </li>
          <li>
            <strong>Revoke Google permissions directly:</strong> You can also verify or revoke access at any time at{' '}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1"
            >
              Google Account Permissions
              <ExternalLink className="w-3 h-3" />
            </a>{' '}
            to guarantee the OAuth grant is invalidated at Google.
          </li>
          <li>
            <strong>Delete your {APP_NAME} account:</strong> From{' '}
            <Link to="/profile" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Profile &amp; Security
            </Link>
            , you can permanently delete your {APP_NAME} account, which attempts remote OAuth token revocation and removes your profile, preferences, connected YouTube and Data Portability records, watch history, imported history, recovery reports, downloads metadata, recommendation feedback, playlists, likes, dislikes, subscriptions, notifications, search history, and user-uploaded videos from the backend store and clears your session.
          </li>
          <li>
            <strong>Delete local device data:</strong> Clear active-account or all IndexedDB history and checkpoints from <em>History → Fallback &amp; Backup</em>, and clear cached app data from{' '}
            <Link to="/settings" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
              Settings
            </Link>
            .
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          10. Your Rights, Third-Party Policies &amp; Contact
        </h2>
        <p>
          Depending on your jurisdiction, you may request access to, export of (via local JSON backup), correction of (via Profile editing), restriction of, or deletion of your personal data. You may also lodge a concern with your local data protection authority.
        </p>
        <p>
          Data accessed through YouTube API Services is also governed by the{' '}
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
          We may update this Privacy Policy as features evolve and will update the effective date at the top of this page. For privacy questions, support, or data deletion requests, contact{' '}
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="inline-flex items-center gap-1 text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>{SUPPORT_EMAIL}</span>
          </a>
          .
        </p>
      </section>
    </div>
  );
}
