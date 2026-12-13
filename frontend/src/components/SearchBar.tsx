import React, { useEffect, useState } from 'react';
import { ArrowLeft, Clock, Mic, Search, Sparkles, X } from 'lucide-react';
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
  const [focused, setFocused] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);

  const visibleEntries =
    debouncedQ.length === 0
      ? recentItems.slice(0, 8).map((r) => ({ id: r.id, text: r.query, kind: 'history' as const }))
      : suggestionItems.slice(0, 10).map((s) => ({ id: s, text: s, kind: 'suggest' as const }));

  useEffect(() => {
    setHighlightIdx(-1);
  }, [debouncedQ, showDropdown]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || visibleEntries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((prev) => (prev + 1) % visibleEntries.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) => (prev <= 0 ? visibleEntries.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && highlightIdx >= 0 && visibleEntries[highlightIdx]) {
      e.preventDefault();
      onRunSearch(visibleEntries[highlightIdx].text);
    }
  };

  const dropdown = showDropdown && visibleEntries.length > 0 && (
    <div
      role="listbox"
      aria-label="Search suggestions"
      className="absolute left-0 right-0 md:right-[52px] top-12 md:top-[44px] rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 shadow-[0_4px_32px_rgba(0,0,0,0.22)] py-2 z-50"
    >
      {debouncedQ.length === 0 && (
        <div className="px-4 py-1 flex items-center justify-between text-xs text-[#606060] dark:text-[#aaaaaa]">
          <span>Recent searches</span>
          <button
            type="button"
            onClick={onClearHistory}
            className="text-[#065fd4] dark:text-[#3ea6ff] hover:underline font-medium"
          >
            Clear history
          </button>
        </div>
      )}
      {visibleEntries.map((entry, idx) => (
        <button
          key={entry.id}
          type="button"
          role="option"
          aria-selected={highlightIdx === idx}
          onClick={() => onRunSearch(entry.text)}
          className={`w-full px-4 py-1.5 min-h-[36px] flex items-center gap-3.5 text-[15px] text-left transition-colors ${
            highlightIdx === idx
              ? 'bg-[#f2f2f2] dark:bg-[#383838]'
              : 'hover:bg-[#f2f2f2] dark:hover:bg-[#383838]'
          }`}
        >
          {entry.kind === 'history' ? (
            <Clock className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
          )}
          <span className="truncate font-medium text-[#0f0f0f] dark:text-[#f1f1f1]">{entry.text}</span>
        </button>
      ))}
    </div>
  );

  if (mobile) {
    return (
      <form onSubmit={onSubmit} className="flex items-center w-full gap-1.5 py-1 relative">
        <button
          type="button"
          onClick={onCloseMobile}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
          aria-label="Close search"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="flex flex-1 min-w-0 items-center h-10 border border-[#cccccc] dark:border-[#303030] rounded-full overflow-hidden bg-white dark:bg-[#121212] focus-within:border-[#1c62b9]">
          <input
            type="text"
            value={query}
            onFocus={() => {
              setFocused(true);
              onFocus();
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={aiSearch ? 'Ask AI to find videos...' : 'Search'}
            className="w-full min-w-0 px-4 py-2 text-[15px] bg-transparent outline-none text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#888]"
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
            className="px-4 h-full flex items-center justify-center bg-[#f8f8f8] dark:bg-[#222222] border-l border-[#cccccc] dark:border-[#303030] shrink-0"
            aria-label="Search"
          >
            <Search className="w-5 h-5" />
          </button>
        </div>
        <button
          type="button"
          onClick={onVoiceSearch}
          className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full shrink-0 transition-colors ${
            listening
              ? 'bg-[#ff0000] text-white animate-pulse'
              : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
          }`}
          aria-label="Voice search"
        >
          <Mic className="w-5 h-5" />
        </button>
        {dropdown}
      </form>
    );
  }

  return (
    <div className="flex items-center w-full gap-3 relative">
      <form onSubmit={onSubmit} className="flex flex-1 min-w-0 items-center h-10">
        <div
          className={`flex flex-1 min-w-0 items-center h-full rounded-l-full border bg-white dark:bg-[#121212] transition-colors ${
            focused
              ? 'border-[#1c62b9] dark:border-[#1c62b9] pl-3.5'
              : 'border-[#cccccc] dark:border-[#303030] pl-4 shadow-[inset_0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-none'
          }`}
        >
          {focused && (
            <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] mr-2.5 shrink-0" aria-hidden="true" />
          )}
          <input
            type="text"
            value={query}
            onFocus={() => {
              setFocused(true);
              onFocus();
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={aiSearch ? 'Ask AI (e.g. "beginner Go tutorials")' : 'Search'}
            aria-label="Search"
            className="w-full min-w-0 text-[16px] leading-6 bg-transparent outline-none text-[#0f0f0f] dark:text-[#f1f1f1] placeholder:text-[#888888]"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="w-8 h-8 mr-0.5 flex items-center justify-center rounded-full hover:bg-[#f2f2f2] dark:hover:bg-[#272727] shrink-0"
              aria-label="Clear search"
            >
              <X className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa]" />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleAI}
            aria-pressed={aiSearch}
            title={aiSearch ? 'AI Query Enhancement enabled' : 'Enable AI Natural-Language Search'}
            aria-label="Toggle AI search mode"
            className={`w-8 h-8 mr-1 flex items-center justify-center rounded-full transition-colors shrink-0 ${
              aiSearch
                ? 'text-[#065fd4] dark:text-[#3ea6ff] bg-[#065fd4]/10 dark:bg-[#3ea6ff]/15'
                : 'text-[#606060] dark:text-[#aaaaaa] hover:bg-[#f2f2f2] dark:hover:bg-[#272727]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
          </button>
        </div>
        <button
          type="submit"
          className="w-16 h-full bg-[#f8f8f8] dark:bg-[#222222] hover:bg-[#f0f0f0] dark:hover:bg-[#303030] border border-l-0 border-[#cccccc] dark:border-[#303030] rounded-r-full flex items-center justify-center shrink-0 transition-colors"
          aria-label="Search"
          title="Search"
        >
          <Search className="w-5 h-5 text-[#0f0f0f] dark:text-[#f1f1f1] stroke-[1.75]" />
        </button>
      </form>

      {dropdown}

      <button
        type="button"
        onClick={onVoiceSearch}
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
          listening
            ? 'bg-[#ff0000] text-white animate-pulse'
            : 'bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f] text-[#0f0f0f] dark:text-[#f1f1f1]'
        }`}
        title="Search with your voice"
        aria-label="Voice search"
      >
        <Mic className="w-5 h-5 stroke-[1.8]" />
      </button>
    </div>
  );
}
