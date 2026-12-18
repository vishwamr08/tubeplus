import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Flame,
  Gamepad2,
  GraduationCap,
  Mic2,
  Music2,
  Newspaper,
  Plus,
  Radio,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { CategoryItem } from '../types';
import { BottomSheet } from './BottomSheet';

interface CategoryBarProps {
  categories: CategoryItem[];
  selected: string;
  onSelect: (slug: string) => void;
  onOpenExplore?: () => void;
}

const EXPLORE_TOPICS = [
  { label: 'Trending', slug: '', icon: Flame },
  { label: 'Music', slug: 'Music', icon: Music2 },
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

/* Matches YouTube Android horizontal filter chip bar (48px mobile / 56px desktop) */
export function CategoryBar({
  categories,
  selected,
  onSelect,
  onOpenExplore,
}: CategoryBarProps) {
  const navigate = useNavigate();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(true);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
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

  const chipList: CategoryItem[] =
    categories.length > 0
      ? categories.some((c) => c.slug === '' || c.name.toLowerCase() === 'all')
        ? categories
        : [{ id: 'all', name: 'All', slug: '' }, ...categories]
      : [
          { id: 'all', name: 'All', slug: '' },
          { id: 'subs', name: 'Subscriptions', slug: 'Subscriptions' },
          { id: 'music', name: 'Music', slug: 'Music' },
          { id: 'live', name: 'Live', slug: 'Live' },
          { id: 'podcasts', name: 'Podcasts', slug: 'Podcasts' },
          { id: 'gaming', name: 'Gaming', slug: 'Gaming' },
          { id: 'news', name: 'News', slug: 'News' },
          { id: 'sports', name: 'Sports', slug: 'Sports' },
          { id: 'education', name: 'Education', slug: 'Education' },
          { id: 'tech', name: 'Science & Tech', slug: 'Science & Technology' },
          { id: 'entertainment', name: 'Entertainment', slug: 'Entertainment' },
          { id: 'comedy', name: 'Comedy', slug: 'Comedy' },
        ];

  const handleOpenTopics = () => {
    setMoreSheetOpen(true);
  };

  const handleCustomSubmit = (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setMoreSheetOpen(false);
    setCustomTopic('');
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <div className="sticky top-12 md:top-14 z-30 yt-frosted-header">
      <div className="relative flex items-center h-12 md:h-14">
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

        <div
          ref={scrollerRef}
          onScroll={updateArrows}
          className="flex items-center gap-2 sm:gap-3 overflow-x-auto no-scrollbar px-3 md:px-6 w-full"
        >
          <button
            type="button"
            onClick={onOpenExplore ? handleOpenTopics : handleOpenTopics}
            className="md:hidden shrink-0 h-8 w-9 rounded-[8px] bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/20 text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-center transition-colors"
            aria-label="Explore topics"
            title="Custom feed & topics"
          >
            <Plus className="w-[18px] h-[18px]" />
          </button>

          {chipList.map((c) => {
            const active = selected === c.slug;
            return (
              <button
                key={c.id || c.name}
                type="button"
                data-selected={active ? 'true' : undefined}
                onClick={() => onSelect(c.slug)}
                className={`shrink-0 h-8 px-3 rounded-[8px] text-[14px] font-medium leading-5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-black/[0.05] text-[#0f0f0f] hover:bg-black/[0.1] dark:bg-white/[0.1] dark:text-[#f1f1f1] dark:hover:bg-white/[0.2]'
                }`}
              >
                {c.name}
              </button>
            );
          })}

          <button
            type="button"
            onClick={handleOpenTopics}
            className="md:hidden shrink-0 h-8 px-3 rounded-[8px] text-[14px] font-medium leading-5 whitespace-nowrap bg-black/[0.05] text-[#0f0f0f] dark:bg-white/[0.1] dark:text-[#f1f1f1] hover:bg-black/[0.1] dark:hover:bg-white/[0.2] transition-colors"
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

      {/* Explore & Custom Topic Feed Sheet (matches Reference 02:18 & 02:23) */}
      <BottomSheet
        open={moreSheetOpen}
        onClose={() => setMoreSheetOpen(false)}
        title="Explore & topics"
        desktopVariant="dialog"
      >
        <div className="p-4 space-y-5">
          {/* Custom topic / mood feed */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <Sparkles className="w-4 h-4 text-[#ff0033]" />
              <span>Add a custom feed for any topic or mood</span>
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

          {/* Categories & Explore destinations */}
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
                      setMoreSheetOpen(false);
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
        </div>
      </BottomSheet>
    </div>
  );
}
