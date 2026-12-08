import React from 'react';
import { Clock, Mic, Search, Sparkles, X } from 'lucide-react';
import type { SearchHistoryItem } from '../types';

interface SearchBarProps {
  query: string;
  debouncedQ: string;
  aiSearch: boolean;
  listening: boolean;
  showDropdown: boolean;
  recentItems: SearchHistoryItem[];
  suggestionItems: string[];
  onQueryChange: (next: string) => void;
  onFocus: () => void;
  onToggleAI: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onRunSearch: (term: string) => void;
  onClearHistory: () => void;
  onVoiceSearch: () => void;
  mobile?: boolean;
  onCloseMobile?: () => void;
}

export function SearchBar({
  query,
  debouncedQ,
  aiSearch,
  listening,
  showDropdown,
  recentItems,
  suggestionItems,
  onQueryChange,
  onFocus,
  onToggleAI,
  onSubmit,
  onRunSearch,
  onClearHistory,
  onVoiceSearch,
  mobile = false,
  onCloseMobile,
}: SearchBarProps) {
  const dropdown = showDropdown && (
    <div className="absolute left-0 right-0 md:right-12 top-12 md:top-11 rounded-2xl bg-white dark:bg-[#212121] border border-[#e5e5e5] dark:border-[#3f3f3f] shadow-2xl py-2 z-50">
      {debouncedQ.length === 0 ? (
        <>
          <div className="px-4 py-1 flex items-center justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
            <span>Recent searches</span>
            <button type="button" onClick={onClearHistory} className="text-[#ff0000] hover:underline">
              Clear history
            </button>
          </div>
          {recentItems.slice(0, 8).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onRunSearch(item.query)}
              className="w-full px-4 py-2 flex items-center gap-3 text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#303030]"
            >
              <Clock className="w-4 h-4 text-[#888] shrink-0" />
              <span className="truncate">{item.query}</span>
            </button>
          ))}
        </>
      ) : (
        suggestionItems.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onRunSearch(s)}
            className="w-full px-4 py-2 flex items-center gap-3 text-sm text-left hover:bg-[#f2f2f2] dark:hover:bg-[#303030]"
          >
            <Search className="w-4 h-4 text-[#888] shrink-0" />
            <span className="truncate">{s}</span>
          </button>
        ))
      )}
    </div>
  );

  if (mobile) {
    return (
      <form onSubmit={onSubmit} className="flex items-center w-full gap-1.5 py-1.5 relative">
        <button
          type="button"
          onClick={onCloseMobile}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
          aria-label="Close search"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="flex flex-1 min-w-0 items-center h-11 border border-[#ccc] dark:border-[#303030] rounded-full overflow-hidden bg-white dark:bg-[#121212]">
          <input
            type="text"
            value={query}
            onFocus={onFocus}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={aiSearch ? 'Ask AI to find videos...' : 'Search videos'}
            className="w-full min-w-0 px-3.5 py-2 text-sm bg-transparent outline-none"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
              aria-label="Clear search"
            >
              <X className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleAI}
            className={`px-2.5 h-full flex items-center gap-1 text-xs font-medium border-l border-[#e5e5e5] dark:border-[#303030] shrink-0 ${
              aiSearch ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400' : 'text-[#606060] dark:text-[#aaaaaa]'
            }`}
            aria-label="Toggle AI Search"
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            type="submit"
            className="px-3.5 h-full flex items-center justify-center bg-[#f8f8f8] dark:bg-[#222222] border-l border-[#ccc] dark:border-[#303030] shrink-0"
            aria-label="Search"
          >
            <Search className="w-5 h-5" />
          </button>
        </div>
        {dropdown}
      </form>
    );
  }

  return (
    <>
      <form
        onSubmit={onSubmit}
        className="flex flex-1 items-center h-10 rounded-full border border-[#ccc] dark:border-[#303030] bg-white dark:bg-[#121212] focus-within:border-[#1c62b9] overflow-hidden"
      >
        <input
          type="text"
          value={query}
          onFocus={onFocus}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={aiSearch ? 'Natural language AI search (e.g. "beginner C tutorials")' : 'Search'}
          className="w-full px-4 text-[15px] bg-transparent outline-none text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#888]"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            className="p-1.5 mr-1 rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727]"
            aria-label="Clear search"
          >
            <X className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleAI}
          title={aiSearch ? 'AI Query Enhancement enabled' : 'Enable AI Natural-Language Search'}
          className={`px-2.5 h-full flex items-center gap-1 text-xs font-medium transition-colors border-l border-[#e5e5e5] dark:border-[#303030] ${
            aiSearch
              ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
              : 'text-[#606060] dark:text-[#aaaaaa] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>AI</span>
        </button>
        <button
          type="submit"
          className="h-full px-5 bg-[#f8f8f8] dark:bg-[#222222] hover:bg-[#f0f0f0] dark:hover:bg-[#303030] border-l border-[#ccc] dark:border-[#303030] flex items-center justify-center"
          aria-label="Search"
        >
          <Search className="w-5 h-5" />
        </button>
      </form>
      {dropdown}
      <button
        type="button"
        onClick={onVoiceSearch}
        className={`p-2.5 rounded-full transition-colors ${
          listening ? 'bg-[#ff0000] text-white animate-pulse' : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
        }`}
        title="Search with your voice"
        aria-label="Voice search"
      >
        <Mic className="w-5 h-5" />
      </button>
    </>
  );
}
