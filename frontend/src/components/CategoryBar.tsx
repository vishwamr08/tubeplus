import { memo } from 'react';
import { RefreshCw } from 'lucide-react';

export type HomeSortOption = 'popular' | 'recent' | 'recommended';

interface CategoryBarProps {
  categories: string[];
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  sortBy: HomeSortOption;
  onSelectSort: (sort: HomeSortOption) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

export const CategoryBar = memo(function CategoryBar({
  categories,
  selectedCategory,
  onSelectCategory,
  sortBy,
  onSelectSort,
  onRefresh,
  refreshing = false,
}: CategoryBarProps) {
  return (
    <div className="flex items-center justify-between gap-2 sticky top-14 z-20 bg-white/95 dark:bg-[#0f0f0f]/95 backdrop-blur py-2 -mx-3 px-3 sm:-mx-6 sm:px-6 border-b border-black/[0.06] dark:border-white/[0.08]">
      <div
        aria-label="Categories"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar flex-1"
      >
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            aria-pressed={selectedCategory === cat}
            onClick={() => onSelectCategory(cat)}
            className={`px-3 min-h-[32px] py-1 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors active:scale-95 ${
              selectedCategory === cat
                ? 'bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f]'
                : 'bg-[#f2f2f2] text-[#0f0f0f] dark:bg-[#272727] dark:text-[#f1f1f1] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="hidden sm:flex items-center gap-1.5 shrink-0">
        {sortBy !== 'popular' && (
          <button
            type="button"
            onClick={() => onSelectSort('popular')}
            className="px-2.5 min-h-[30px] rounded-lg text-xs font-medium bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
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
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>
    </div>
  );
});
