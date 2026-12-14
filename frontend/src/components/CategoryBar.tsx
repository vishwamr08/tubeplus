import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, RefreshCw } from 'lucide-react';

export type HomeSortOption = 'popular' | 'recent' | 'recommended';

interface CategoryBarProps {
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  sortBy: HomeSortOption;
  onSelectSort: (sort: HomeSortOption) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onOpenExplore?: () => void;
}

export const CategoryBar = memo(function CategoryBar({
  categories,
  selectedCategory,
  onSelectCategory,
  sortBy,
  onSelectSort,
  onRefresh,
  refreshing = false,
  onOpenExplore,
}: CategoryBarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollButtons = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollButtons();
    window.addEventListener('resize', updateScrollButtons);
    return () => window.removeEventListener('resize', updateScrollButtons);
  }, [categories, updateScrollButtons]);

  const scrollByAmount = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="sticky top-14 z-20 h-12 sm:h-14 flex items-center justify-between gap-2 yt-frosted-header px-3 sm:px-0">
      <div className="relative flex-1 min-w-0 flex items-center">
        {canScrollLeft && (
          <div className="hidden sm:flex items-center absolute left-0 inset-y-0 z-10 pr-6 bg-gradient-to-r from-white via-white/95 to-transparent dark:from-[#0f0f0f] dark:via-[#0f0f0f]/95">
            <button
              type="button"
              onClick={() => scrollByAmount(-240)}
              aria-label="Scroll categories left"
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={updateScrollButtons}
          aria-label="Categories"
          className="flex items-center gap-2 sm:gap-3 overflow-x-auto no-scrollbar flex-1 py-1"
        >
          {onOpenExplore && (
            <button
              type="button"
              onClick={onOpenExplore}
              aria-label="Explore"
              className="md:hidden w-9 h-8 rounded-[8px] bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] flex items-center justify-center shrink-0"
            >
              <Compass className="w-4 h-4" />
            </button>
          )}
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectCategory(cat)}
                className={`px-3 h-8 rounded-[8px] text-[14px] leading-[20px] font-medium whitespace-nowrap transition-colors shrink-0 ${
                  active
                    ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                    : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <div className="hidden sm:flex items-center absolute right-0 inset-y-0 z-10 pl-6 bg-gradient-to-l from-white via-white/95 to-transparent dark:from-[#0f0f0f] dark:via-[#0f0f0f]/95">
            <button
              type="button"
              onClick={() => scrollByAmount(240)}
              aria-label="Scroll categories right"
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>

      <div className="hidden sm:flex items-center gap-1.5 shrink-0 pl-1">
        {sortBy !== 'popular' && (
          <button
            type="button"
            onClick={() => onSelectSort('popular')}
            className="px-3 h-8 rounded-lg text-[13px] font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
          >
            All sort
          </button>
        )}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            title="Refresh feed"
            aria-label="Refresh feed"
            className="w-8 h-8 flex items-center justify-center rounded-full bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>
    </div>
  );
});
