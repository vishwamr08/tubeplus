import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Film,
  Flame,
  Gamepad2,
  GraduationCap,
  Image as ImageIcon,
  Mic2,
  Music2,
  Newspaper,
  Plus,
  Radio,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import type { CategoryItem } from '../types';
import { BottomSheet } from './BottomSheet';
import { YouTubeLogoMark } from './YouTubeIcons';

interface CategoryBarProps {
  categories: CategoryItem[];
  selected: string;
  onSelect: (slug: string) => void;
  onOpenExplore?: () => void;
}

const EXPLORE_TOPICS = [
  { label: 'Posts', slug: 'Entertainment', icon: ImageIcon },
  { label: 'Playables', slug: 'Gaming', icon: Gamepad2 },
  { label: 'Movies & TV', slug: 'Film & Animation', icon: Film },
  { label: 'Charts', slug: '', icon: TrendingUp },
  { label: 'Gaming', slug: 'Gaming', icon: Gamepad2 },
  { label: 'Live', slug: 'Live', icon: Radio },
  { label: 'Podcasts', slug: 'Podcasts', icon: Mic2 },
  { label: 'News', slug: 'News', icon: Newspaper },
  { label: 'Sports', slug: 'Sports', icon: Trophy },
  { label: 'Education', slug: 'Education', icon: GraduationCap },
];

const CUSTOM_MOOD_PROMPTS = [
  'Coding tutorials and system design under 20 minutes',
  'Live tech keynotes, developer talks, and AI demos',
  'Lo-fi instrumental focus music and study beats',
];

const MOBILE_PRIMARY_CHIPS: CategoryItem[] = [
  { id: 'all', name: 'Home', slug: '' },
  { id: 'subs', name: 'Subs', slug: 'Subscriptions' },
  { id: 'music', name: 'Music', slug: 'Music' },
  { id: 'live', name: 'Live', slug: 'Live' },
  { id: 'podcasts', name: 'Podcasts', slug: 'Podcasts' },
  { id: 'gaming', name: 'Gaming', slug: 'Gaming' },
  { id: 'news', name: 'News', slug: 'News' },
  { id: 'sports', name: 'Sports', slug: 'Sports' },
  { id: 'entertainment', name: 'Entertainment', slug: 'Entertainment' },
];

/* Matches YouTube Mobile Recording (00:00, 02:08-02:23) + Desktop Polymer chipbar */
export function CategoryBar({
  categories,
  selected,
  onSelect,
}: CategoryBarProps) {
  const navigate = useNavigate();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(true);
  const [customSheetOpen, setCustomSheetOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [customTopic, setCustomTopic] = useState('');

  const updateArrows = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  const scrollBy = (dx: number) => {
    scrollerRef.current?.scrollBy({ left: dx, behavior: 'smooth' });
  };

  useEffect(() => {
    const activeEl = scrollerRef.current?.querySelector<HTMLButtonElement>('[data-selected="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [selected]);

  const mobileChipList: CategoryItem[] = (() => {
    const base = [...MOBILE_PRIMARY_CHIPS];
    for (const c of categories) {
      if (!c.slug || c.name.toLowerCase() === 'all') continue;
      if (!base.some((m) => m.slug.toLowerCase() === c.slug.toLowerCase())) {
        base.push(c);
      }
    }
    return base;
  })();

  const handleCustomSubmit = (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setCustomSheetOpen(false);
    setCustomTopic('');
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <div className="sticky top-12 md:top-14 z-30 yt-frosted-header">
      <div className="relative flex items-center h-11 md:h-14">
        {canLeft && (
          <div className="hidden md:flex absolute left-0 top-0 bottom-0 items-center bg-gradient-to-r from-white via-white dark:from-[#0f0f0f] dark:via-[#0f0f0f] to-transparent pr-6 pl-2 z-10">
            <button
              type="button"
              onClick={() => scrollBy(-260)}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
              aria-label="Scroll categories left"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Unified Responsive Chipbar (Mobile Recording: [+] Home Subs Music Live Podcasts More; Desktop: All + categories) */}
        <div
          ref={scrollerRef}
          onScroll={updateArrows}
          className="flex items-center gap-1 md:gap-3 overflow-x-auto no-scrollbar px-2 md:px-6 w-full"
        >
          <button
            type="button"
            onClick={() => setCustomSheetOpen(true)}
            className="md:hidden shrink-0 h-8 w-8 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-center transition-colors"
            aria-label="Add custom feed"
            title="Custom feed & topics"
          >
            <Plus className="w-5 h-5" strokeWidth={1.8} />
          </button>

          {mobileChipList.map((c) => {
            const active = selected === c.slug && !moreMenuOpen;
            return (
              <button
                key={`chip-${c.id || c.name}`}
                type="button"
                data-selected={active ? 'true' : undefined}
                onClick={() => {
                  setMoreMenuOpen(false);
                  onSelect(c.slug);
                }}
                className={`shrink-0 h-8 px-3 rounded-full md:rounded-[8px] text-[14px] font-medium leading-5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-black/[0.09] text-[#0f0f0f] dark:bg-white/[0.15] dark:text-white md:bg-[#0f0f0f] md:text-white md:dark:bg-[#f1f1f1] md:dark:text-[#0f0f0f]'
                    : 'bg-transparent md:bg-black/[0.05] text-[#0f0f0f]/85 md:text-[#0f0f0f] dark:text-[#f1f1f1]/90 md:dark:bg-white/[0.1] md:dark:text-[#f1f1f1] hover:bg-black/[0.05] md:hover:bg-black/[0.1] dark:hover:bg-white/[0.08] md:dark:hover:bg-white/[0.2]'
                }`}
              >
                {c.name}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreMenuOpen((p) => !p)}
            className={`md:hidden shrink-0 h-8 px-3 rounded-full text-[14px] font-medium leading-5 whitespace-nowrap transition-colors ${
              moreMenuOpen
                ? 'bg-black/[0.09] text-[#0f0f0f] dark:bg-white/[0.15] dark:text-white'
                : 'bg-transparent text-[#0f0f0f]/85 dark:text-[#f1f1f1]/90 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            }`}
          >
            More
          </button>
        </div>

        {canRight && (
          <div className="hidden md:flex absolute right-0 top-0 bottom-0 items-center bg-gradient-to-l from-white via-white dark:from-[#0f0f0f] dark:via-[#0f0f0f] to-transparent pl-6 pr-2 z-10">
            <button
              type="button"
              onClick={() => scrollBy(260)}
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
              aria-label="Scroll categories right"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>

      {/* Full-Height Mobile "More" Explore Drawer portaled out of backdrop-filter containing block (matches Recording 02:18) */}
      {moreMenuOpen && (() => {
        const drawer = (
          <div
            className="md:hidden fixed inset-x-0 top-[calc(92px+env(safe-area-inset-top))] bottom-[calc(48px+env(safe-area-inset-bottom))] z-[65] bg-white dark:bg-[#0f0f0f] overflow-y-auto yt-route-enter border-t border-black/[0.06] dark:border-white/[0.08]"
            role="dialog"
            aria-label="More categories and services"
          >
            <div className="py-2">
              {EXPLORE_TOPICS.slice(0, 6).map(({ label, slug, icon: Icon }) => (
                <button
                  key={`more-${label}`}
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onSelect(slug);
                  }}
                  className="w-full flex items-center gap-5 px-5 py-3 text-[15px] font-normal text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}

              <div className="my-2 border-t border-black/[0.08] dark:border-white/[0.08]" />

              {[
                { label: 'Trending', slug: '', icon: Flame },
                { label: 'Music', slug: 'Music', icon: Music2 },
                { label: 'News', slug: 'News', icon: Newspaper },
                { label: 'Sports', slug: 'Sports', icon: Trophy },
                { label: 'Education', slug: 'Education', icon: GraduationCap },
              ].map(({ label, slug, icon: Icon }) => (
                <button
                  key={`more-ext-${label}`}
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onSelect(slug);
                  }}
                  className="w-full flex items-center gap-5 px-5 py-3 text-[15px] font-normal text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-left"
                >
                  <span className="w-6 h-6 rounded-full bg-[#ff0033] text-white flex items-center justify-center shrink-0">
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span>{label}</span>
                </button>
              ))}

              <div className="px-5 py-3">
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen(false)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-xs font-medium"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </button>
              </div>
            </div>
          </div>
        );
        return typeof document !== 'undefined' && document.body ? createPortal(drawer, document.body) : drawer;
      })()}

      {/* Custom Topic / Mood Feed Sheet (matches Recording 02:21-02:23) */}
      <BottomSheet
        open={customSheetOpen}
        onClose={() => setCustomSheetOpen(false)}
        title="Add a custom feed for any topic or mood"
        desktopVariant="dialog"
      >
        <div className="p-4 space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <Sparkles className="w-4 h-4 text-[#ff0033]" />
              <span>Describe what you want to see</span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCustomSubmit(customTopic);
              }}
              className="flex items-center gap-2 h-11 px-3.5 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.1]"
            >
              <input
                type="text"
                value={customTopic}
                onChange={(e) => setCustomTopic(e.target.value)}
                placeholder="Describe what you want to see..."
                className="flex-1 min-w-0 bg-transparent text-[14px] outline-none"
              />
              <button
                type="submit"
                aria-label="Open custom topic"
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
            <div className="space-y-1">
              {CUSTOM_MOOD_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleCustomSubmit(prompt)}
                  className="w-full text-left flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] text-[13px] text-[#606060] dark:text-[#cccccc]"
                >
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="line-clamp-1">{prompt}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-black/[0.08] dark:border-white/[0.08] pt-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#606060] dark:text-[#aaaaaa]">
              <Compass className="w-4 h-4" />
              <span>Browse categories</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {EXPLORE_TOPICS.map(({ label, slug, icon: Icon }) => {
                const active = selected === slug;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      onSelect(slug);
                      setCustomSheetOpen(false);
                    }}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[14px] font-medium transition-colors ${
                      active
                        ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                        : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#0f0f0f] dark:text-[#f1f1f1]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="hidden">
            <YouTubeLogoMark />
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
