import { Link } from 'react-router-dom';
import { ArrowLeft, ExternalLink, FileText, Mail } from 'lucide-react';
import {
  APP_NAME,
  getPublicAppUrl,
  LEGAL_EFFECTIVE_DATE,
  SUPPORT_EMAIL,
} from '../config/site';
import { TubePlusWordmark } from '../components/TubePlusBrand';

export function TermsPage() {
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
            to="/privacy"
            className="font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            Privacy Policy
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
          <FileText className="w-4 h-4" />
          <span>Terms of Service</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          TubePlus Terms and Conditions
        </h1>
        <p className="text-xs text-[#606060] dark:text-[#aaaaaa]">
          Effective &amp; last updated: {LEGAL_EFFECTIVE_DATE} • Public Website:{' '}
          <a href={publicUrl} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            {publicUrl}
          </a>
        </p>
      </header>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">1. Acceptance of Terms</h2>
        <p>
          By accessing or using {APP_NAME} at{' '}
          <a href={publicUrl} className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            {publicUrl}
          </a>
          , or its mobile client, you agree to these Terms and Conditions and our{' '}
          <Link to="/privacy" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Privacy Policy
          </Link>
          . If you do not agree, do not use {APP_NAME}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          2. Independent Product &amp; Third-Party Services
        </h2>
        <p>
          {APP_NAME} is an independent software application and is <strong>not</strong> affiliated with, sponsored by, endorsed by, or an official product of Google LLC or YouTube. {APP_NAME} uses its own original branding and logo; all third-party names and trademarks belong to their respective owners.
        </p>
        <p>
          {APP_NAME} integrates with YouTube API Services (YouTube Data API v3 and the official YouTube IFrame Player API) to enable video discovery, embedded playback, and optional read-only YouTube account access. By using YouTube features within {APP_NAME}, you also agree to be bound by the{' '}
          <a
            href="https://www.youtube.com/t/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1"
          >
            YouTube Terms of Service
            <ExternalLink className="w-3 h-3" />
          </a>{' '}
          and acknowledge the{' '}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline inline-flex items-center gap-1"
          >
            Google Privacy Policy
            <ExternalLink className="w-3 h-3" />
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          3. Playback, Downloads &amp; Standalone History Rules
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Public YouTube videos are played exclusively through the official YouTube IFrame Player API and respect all creator embedding, geographic, and availability restrictions.
          </li>
          <li>
            Offline downloads in {APP_NAME} apply strictly to authorized {APP_NAME} Creator uploads and explicitly permitted media. {APP_NAME} does not download YouTube streams or bypass YouTube ads, DRM, or access controls.
          </li>
          <li>
            {APP_NAME} operates standalone without requiring browser extensions or manual uploads. It tracks videos watched inside {APP_NAME} locally in IndexedDB and accesses only authorized official Google APIs; it never accesses passwords, cookies, or restricted endpoints and cannot observe watches on <code>youtube.com</code> outside {APP_NAME}.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          4. User Responsibilities &amp; Acceptable Use
        </h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>You are responsible for maintaining the security of your {APP_NAME} session and device, and for any content you upload or comments you post in {APP_NAME}.</li>
          <li>You must not upload or share unlawful, copyright-infringing, abusive, deceptive, or sexually explicit non-consensual content. {APP_NAME} prohibits using its services or any integrated API to create or distribute non-consensual intimate imagery.</li>
          <li>You must not attempt to abuse API rate limits, bypass authentication, scrape private data belonging to other users, or disrupt {APP_NAME} infrastructure.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          5. Account Control, Revocation &amp; Termination
        </h2>
        <p>
          You may stop using {APP_NAME}, disconnect your YouTube account, revoke Google permissions at{' '}
          <a
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            myaccount.google.com/permissions
          </a>
          , or permanently delete your {APP_NAME} account at any time from{' '}
          <Link to="/profile" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Profile settings
          </Link>
          . We may suspend or terminate access if these Terms are violated.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          6. Third-Party Disclaimers, Warranty &amp; Contact
        </h2>
        <p>
          {APP_NAME} is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of uninterrupted service, accuracy, or fitness for a particular purpose. Availability of YouTube videos, channel feeds, playlists, and third-party APIs (such as Google YouTube Data API v3, Cloudflare R2, Groq, or hosting providers) is outside {APP_NAME}&apos;s control and may change or be limited by quotas or upstream policies.
        </p>
        <p>
          To the fullest extent permitted by applicable law, {APP_NAME} and its developer are not liable for indirect, incidental, or consequential damages arising from use of the service or loss of ephemeral/local data.
        </p>
        <p>
          We may update these Terms from time to time; continued use after updates take effect constitutes acceptance. For questions, support, or legal notices, contact{' '}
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
