import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass } from 'lucide-react';
import type { CategoryItem } from '../types';

interface CategoryBarProps {
  categories: CategoryItem[];
  selected: string;
  onSelect: (slug: string) => void;
  onOpenExplore?: () => void;
}

/* Matches ytm-feed-filter-chip-bar-renderer (mobile 48px) & ytd-feed-filter-chip-bar-renderer (desktop 56px) */
export function CategoryBar({
  categories,
  selected,
  onSelect,
  onOpenExplore,
}: CategoryBarProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(true);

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
          { id: 'music', name: 'Music', slug: 'Music' },
          { id: 'gaming', name: 'Gaming', slug: 'Gaming' },
          { id: 'live', name: 'Live', slug: 'Live' },
          { id: 'news', name: 'News', slug: 'News' },
          { id: 'sports', name: 'Sports', slug: 'Sports' },
          { id: 'podcasts', name: 'Podcasts', slug: 'Podcasts' },
          { id: 'education', name: 'Education', slug: 'Education' },
          { id: 'tech', name: 'Science & Tech', slug: 'Science & Technology' },
          { id: 'entertainment', name: 'Entertainment', slug: 'Entertainment' },
          { id: 'comedy', name: 'Comedy', slug: 'Comedy' },
        ];

  return (
    <div className="sticky top-12 md:top-14 z-30 yt-frosted-header border-b border-black/[0.06] dark:border-white/[0.08] md:border-b-0">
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
          className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 md:px-6 w-full"
        >
          {onOpenExplore && (
            <>
              <button
                type="button"
                onClick={onOpenExplore}
                className="md:hidden shrink-0 h-8 w-10 rounded-[8px] bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 text-[#0f0f0f] dark:text-[#f1f1f1] flex items-center justify-center"
                aria-label="Explore topics"
              >
                <Compass className="w-[18px] h-[18px]" />
              </button>
              <span className="md:hidden w-px h-5 bg-black/10 dark:bg-white/15 shrink-0 mx-0.5" aria-hidden="true" />
            </>
          )}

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
    </div>
  );
}
