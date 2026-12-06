import { Flame } from 'lucide-react';
import { Link } from 'react-router-dom';

/**
 * Shorts Architecture Placeholder (Section 10):
 * Vertical Shorts are marked NOT IMPLEMENTED until an authorised vertical-video feed is connected.
 * Normal landscape videos are intentionally never shown as fake Shorts.
 */
export function ShortsPage() {
  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full rounded-2xl border border-[#e5e5e5] dark:border-[#303030] bg-white dark:bg-[#181818] p-8 text-center shadow-sm">
        <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#f2f2f2] dark:bg-[#272727] flex items-center justify-center">
          <Flame className="w-7 h-7 text-[#606060] dark:text-[#aaaaaa]" />
        </div>
        <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide bg-amber-500/15 text-amber-600 dark:text-amber-400 mb-3">
          Not Implemented
        </span>
        <h1 className="text-xl font-bold mb-2">Shorts are not available yet.</h1>
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] leading-relaxed mb-6">
          TubePlus does not substitute normal landscape videos as Shorts. A dedicated vertical video feed, swipe
          player, and vertical creator upload pipeline will be enabled once an authorised vertical-video source is
          configured.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/"
            className="px-5 py-2 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-sm font-medium"
          >
            Back to Home
          </Link>
          <Link
            to="/your-videos"
            className="px-5 py-2 rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-sm font-medium"
          >
            Creator Studio
          </Link>
        </div>
      </div>
    </div>
  );
}
