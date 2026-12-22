import { Link } from 'react-router-dom';
import {
  Compass,
  ExternalLink,
  History,
  Library,
  Mail,
  PlaySquare,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { APP_NAME, SUPPORT_EMAIL } from '../config/site';
import { TubePlusWordmark } from './TubePlusBrand';

export function PublicAboutBanner({ onSignIn }: { onSignIn?: () => void }) {
  return (
    <section
      aria-label="About TubePlus"
      className="mx-3 sm:mx-6 mt-3 rounded-2xl border border-black/10 dark:border-white/10 bg-[#f8fafc] dark:bg-[#16181d] px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
    >
      <div className="space-y-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <TubePlusWordmark compact />
          <span className="text-[12px] font-medium text-[#0284c7] dark:text-[#38bdf8]">
            Independent video platform
          </span>
        </div>
        <p className="text-[12.5px] sm:text-[13px] leading-snug text-[#404040] dark:text-[#c8cdd6] max-w-3xl">
          Discover and play public videos via the official YouTube IFrame Player API, browse Shorts, manage subscriptions, and keep a personal library and local watch history. Public browsing requires no sign-in.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0 text-[12px]">
        <a
          href="#about-tubeplus"
          className="px-3 py-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/10 dark:hover:bg-white/15"
        >
          How Google data is used
        </a>
        <Link
          to="/privacy"
          className="px-3 py-1.5 rounded-full border border-black/15 dark:border-white/15 font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
        >
          Privacy Policy
        </Link>
        <Link
          to="/terms"
          className="px-3 py-1.5 rounded-full border border-black/15 dark:border-white/15 font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
        >
          Terms
        </Link>
        {onSignIn && (
          <button
            type="button"
            onClick={onSignIn}
            className="px-3.5 py-1.5 rounded-full bg-[#0284c7] text-white font-medium hover:bg-[#0369a1]"
          >
            Sign in with Google
          </button>
        )}
      </div>
    </section>
  );
}

export function PublicAboutFooter() {
  return (
    <footer
      id="about-tubeplus"
      aria-label="TubePlus product overview and Google API disclosures"
      className="mt-10 border-t border-black/10 dark:border-white/10 bg-[#f8fafc] dark:bg-[#121418] px-4 sm:px-6 lg:px-8 py-8 pb-28 md:pb-12 text-[13px] text-[#3f3f46] dark:text-[#c9cfd8]"
    >
      <div className="max-w-6xl mx-auto space-y-7">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <TubePlusWordmark />
            <p className="text-[13px] leading-relaxed">
              {APP_NAME} is an independent web and mobile video application for discovering and playing public videos, organizing personal playlists and watch later lists, following subscriptions, and keeping a searchable watch history on your device.
            </p>
            <p className="text-[12px] text-[#52525b] dark:text-[#9ca3af]">
              {APP_NAME} is an independent product and is not affiliated with, endorsed by, sponsored by, or an official product of Google LLC or YouTube.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-[12px] shrink-0">
            <Link
              to="/privacy"
              className="px-3.5 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] font-medium hover:opacity-90"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              className="px-3.5 py-2 rounded-full border border-black/15 dark:border-white/20 font-medium text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10"
            >
              Terms of Service
            </Link>
          </div>
        </div>

        {/* Core Product Features */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#191c22] p-3.5 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
              <Compass className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
              <span>Discovery &amp; Playback</span>
            </div>
            <p className="text-[12px] leading-relaxed text-[#52525b] dark:text-[#a1a7b3]">
              Browse categories, search public videos, and play content exclusively through the official YouTube IFrame Player API (plus HTML5/HLS for user-owned TubePlus uploads).
            </p>
          </div>
          <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#191c22] p-3.5 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
              <PlaySquare className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
              <span>Shorts</span>
            </div>
            <p className="text-[12px] leading-relaxed text-[#52525b] dark:text-[#a1a7b3]">
              Dedicated vertical short-form browsing kept separate from the main video feed, with creator attribution, quality, captions, and context controls.
            </p>
          </div>
          <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#191c22] p-3.5 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
              <Users className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
              <span>Subscriptions</span>
            </div>
            <p className="text-[12px] leading-relaxed text-[#52525b] dark:text-[#a1a7b3]">
              When you sign in with Google, view read-only updates from channels you subscribe to alongside channels you follow directly inside TubePlus.
            </p>
          </div>
          <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#191c22] p-3.5 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
              <Library className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
              <span>Library &amp; Watch History</span>
            </div>
            <p className="text-[12px] leading-relaxed text-[#52525b] dark:text-[#a1a7b3]">
              Save playlists, Watch Later items, liked videos, and a local-first watch history tracked automatically inside TubePlus (with no browser extension required and optional Takeout/backup fallback).
            </p>
          </div>
        </div>

        {/* Google Sign-In & YouTube API Data Transparency */}
        <div className="rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#191c22] p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-[14px] text-[#0f0f0f] dark:text-[#f1f1f1]">
            <ShieldCheck className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
            <span>Google Sign-In, YouTube API Integration &amp; Data Use</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px] leading-relaxed">
            <div className="space-y-1.5">
              <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                Google Sign-In (<code>openid</code>, <code>email</code>, <code>profile</code>)
              </div>
              <p className="text-[#52525b] dark:text-[#a1a7b3]">
                Signing in is optional; public video discovery and playback work without an account. If you choose to sign in with Google, TubePlus accesses your verified email address, display name, profile picture, and Google account ID (<code>sub</code>) solely to create and authenticate your TubePlus profile.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">
                YouTube Data API v3 (<code>youtube.readonly</code>)
              </div>
              <p className="text-[#52525b] dark:text-[#a1a7b3]">
                During sign-in, TubePlus requests read-only access to your YouTube channel metadata, uploaded videos playlist, liked videos playlist, playlists, and subscribed channels so you can view your library and subscriptions inside TubePlus. TubePlus does not modify, upload to, or delete content on your YouTube account.
              </p>
            </div>
          </div>
          <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-1.5 text-[12px] leading-relaxed text-[#52525b] dark:text-[#a1a7b3]">
            <p className="flex items-start gap-2">
              <History className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#0284c7] dark:text-[#38bdf8]" />
              <span>
                <strong>Limited Use &amp; Safety Disclosure:</strong> TubePlus&apos;s use and transfer of information received from Google APIs adheres to the{' '}
                <a
                  href="https://developers.google.com/terms/api-services-user-data-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline"
                >
                  Google API Services User Data Policy
                </a>
                , including Limited Use requirements. TubePlus does not sell Google user data or use it for advertising. <strong>Google APIs are not used to generate, process, or distribute AI-generated non-consensual intimate imagery</strong> (TubePlus provides no image-generation features).
              </span>
            </p>
          </div>
        </div>

        {/* Footer Links & Contact */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-black/10 dark:border-white/10 text-[12px] text-[#52525b] dark:text-[#9ca3af]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <Link to="/privacy" className="hover:underline text-[#0f0f0f] dark:text-[#e5e7eb] font-medium">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:underline text-[#0f0f0f] dark:text-[#e5e7eb] font-medium">
              Terms of Service
            </Link>
            <a
              href="https://policies.google.com/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline inline-flex items-center gap-1"
            >
              Google Privacy Policy
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://www.youtube.com/t/terms"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline inline-flex items-center gap-1"
            >
              YouTube Terms of Service
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline inline-flex items-center gap-1"
            >
              Manage Google Access
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="inline-flex items-center gap-1.5 text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{SUPPORT_EMAIL}</span>
            </a>
            <span>© 2026 {APP_NAME}</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
