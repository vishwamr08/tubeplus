import { Link } from 'react-router-dom';
import { ArrowLeft, ExternalLink, FileText } from 'lucide-react';

export function TermsPage() {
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
          to="/privacy"
          className="text-xs font-medium text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
        >
          Privacy Policy
        </Link>
      </div>

      <header className="space-y-2 border-b border-[#e5e5e5] dark:border-[#2e2e2e] pb-5">
        <div className="inline-flex items-center gap-2 text-[#ff0000] font-semibold text-xs uppercase tracking-wider">
          <FileText className="w-4 h-4" />
          <span>Terms of Service</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          TubePlus Terms and Conditions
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
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">1. Acceptance of Terms</h2>
        <p>
          By accessing or using TubePlus at{' '}
          <a
            href="https://tubeplus-frontend.onrender.com"
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
          >
            https://tubeplus-frontend.onrender.com
          </a>{' '}
          or its mobile client, you agree to these Terms and Conditions and our{' '}
          <Link to="/privacy" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">
          2. YouTube API Services &amp; Third-Party Terms
        </h2>
        <p>
          TubePlus integrates with YouTube API Services (including the official YouTube Data API v3 and official YouTube
          IFrame Player API) to enable video discovery, playback, and optional read-only YouTube account connection.
        </p>
        <p>
          By using YouTube features within TubePlus, you also agree to be bound by the{' '}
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
          . TubePlus is an independent application and is not affiliated with, sponsored by, or an official product of
          Google LLC or YouTube.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">3. Playback &amp; Download Rules</h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Public YouTube videos are played exclusively through the official YouTube IFrame Player API and respect all
            creator embedding and availability restrictions.
          </li>
          <li>
            Offline downloads in TubePlus apply strictly to authorized TubePlus Creator uploads and explicitly permitted
            media. TubePlus does not bypass YouTube ads, DRM, or stream protections.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">4. User Accounts &amp; Content</h2>
        <p>
          You are responsible for maintaining the security of your account and for any content you upload or post
          through TubePlus Creator Studio or comments. Do not upload unlawful, infringing, or abusive material.
        </p>
        <p>
          You may disconnect your Google/YouTube integration or permanently delete your TubePlus account at any time
          from your{' '}
          <Link to="/profile" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            Profile settings
          </Link>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-[#0f0f0f] dark:text-[#f1f1f1]">5. Disclaimer &amp; Contact</h2>
        <p>
          TubePlus is provided &ldquo;as is&rdquo; without warranties of uninterrupted availability. Third-party API
          quotas or video availability may limit access to certain videos or channel feeds.
        </p>
        <p>
          For support or questions regarding these Terms, contact{' '}
          <a href="mailto:vishwamr948@gmail.com" className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline">
            vishwamr948@gmail.com
          </a>
          .
        </p>
      </section>
    </div>
  );
}
