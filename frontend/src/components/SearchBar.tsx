import React, { useRef } from 'react';
import { ArrowLeft, ArrowUpLeft, History, Mic, Search, Trash2, X } from 'lucide-react';
import type { SearchHistoryItem } from '../types';

interface SearchBarProps {
  query: string;
  debouncedQ: string;
  listening: boolean;
  showDropdown: boolean;
  recentItems: SearchHistoryItem[];
  suggestionItems: string[];
  onQueryChange: (next: string) => void;
  onFocus: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onRunSearch: (term: string) => void;
  onClearHistory: () => void;
  onDeleteHistoryItem?: (idOrQuery: string) => void;
  onVoiceSearch: () => void;
  mobile?: boolean;
  onCloseMobile?: () => void;
}

export function SearchBar({
  query,
  debouncedQ,
  listening,
  showDropdown,
  recentItems,
  suggestionItems,
  onQueryChange,
  onFocus,
  onSubmit,
  onRunSearch,
  onClearHistory,
  onDeleteHistoryItem,
  onVoiceSearch,
  mobile = false,
  onCloseMobile,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div
      className={
        mobile
          ? 'relative flex items-center gap-1.5 w-full h-12 px-1 bg-white dark:bg-[#0f0f0f]'
          : 'relative flex items-center flex-1 max-w-[640px] mx-4'
      }
    >
      {mobile && (
        <button
          type="button"
          onClick={onCloseMobile}
          className="w-10 h-10 flex items-center justify-center rounded-full text-[#0f0f0f] dark:text-[#f1f1f1] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          aria-label="Close search"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
      )}

      <form onSubmit={onSubmit} className="flex flex-1 items-center min-w-0">
        {mobile ? (
          <div className="flex flex-1 items-center h-8 rounded-full bg-[#f2f2f2] dark:bg-[#272727] px-3 min-w-0">
            <input
              ref={inputRef}
              type="text"
              autoFocus
              value={query}
              onFocus={onFocus}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search"
              aria-label="Search TubePlus"
              className="w-full bg-transparent text-[15px] leading-5 text-[#0f0f0f] dark:text-[#f1f1f1] placeholder-[#606060] dark:placeholder-[#aaaaaa] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  onQueryChange('');
                  inputRef.current?.focus();
                }}
                className="w-7 h-7 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] shrink-0"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="submit"
              className="w-7 h-7 flex items-center justify-center text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
              aria-label="Search"
            >
              <Search className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex flex-1 items-center h-10 group/search">
            <div className="flex flex-1 items-center h-full rounded-l-full border border-[#cccccc] dark:border-[#303030] bg-white dark:bg-[#121212] pl-4 pr-1 focus-within:border-[#1c62b9] dark:focus-within:border-[#1c62b9] focus-within:shadow-[inset_0_1px_2px_rgba(0,0,0,0.3)]">
              <Search className="hidden group-focus-within/search:block w-4 h-4 text-[#0f0f0f] dark:text-[#f1f1f1] mr-3 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onFocus={onFocus}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder="Search"
                aria-label="Search"
                className="w-full bg-transparent text-[16px] leading-6 text-[#0f0f0f] dark:text-[#f1f1f1] placeholder-[#888888] outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange('');
                    inputRef.current?.focus();
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#606060] dark:text-[#aaaaaa] shrink-0"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="h-10 w-16 flex items-center justify-center rounded-r-full border border-l-0 border-[#cccccc] dark:border-[#303030] bg-[#f8f8f8] dark:bg-[#222222] hover:bg-[#f0f0f0] dark:hover:bg-[#303030] text-[#0f0f0f] dark:text-[#f1f1f1] shrink-0"
              aria-label="Search"
              title="Search"
            >
              <Search className="w-5 h-5" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </form>

      <button
        type="button"
        onClick={onVoiceSearch}
        className={`${
          mobile ? 'w-9 h-9 bg-transparent' : 'w-10 h-10 ml-3 bg-[#f2f2f2] dark:bg-[#272727] hover:bg-[#e5e5e5] dark:hover:bg-[#3f3f3f]'
        } flex items-center justify-center rounded-full shrink-0 ${
          listening ? 'bg-[#ff0033] text-white' : 'text-[#0f0f0f] dark:text-[#f1f1f1]'
        }`}
        aria-label="Voice search"
        title="Search with your voice"
      >
        <Mic className="w-5 h-5" />
      </button>

      {showDropdown && (
        <div
          className={
            mobile
              ? 'fixed inset-x-0 top-12 h-[calc(100dvh-48px)] z-50 bg-white dark:bg-[#0f0f0f] border-t border-black/10 dark:border-white/10 overflow-y-auto'
              : 'absolute left-0 right-12 top-11 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 shadow-[0_4px_32px_rgba(0,0,0,0.12)] dark:shadow-[0_4px_32px_rgba(0,0,0,0.5)] py-3 z-50 max-h-96 overflow-y-auto'
          }
        >
          {debouncedQ.length === 0 ? (
            <>
              <div className="flex items-center justify-between px-4 py-2 text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                <span>Recent searches</span>
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="inline-flex items-center gap-1 hover:text-[#0f0f0f] dark:hover:text-white"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
              {recentItems.map((h) => (
                <div
                  key={h.id}
                  className="w-full min-h-[44px] px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onRunSearch(h.query)}
                    className="flex-1 flex items-center gap-3 text-left text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1] min-w-0"
                  >
                    <History className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                    <span className="truncate font-medium">{h.query}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onQueryChange(h.query);
                      inputRef.current?.focus();
                    }}
                    className="w-8 h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                    aria-label={`Fill search ${h.query}`}
                  >
                    <ArrowUpLeft className="w-4 h-4" />
                  </button>
                  {onDeleteHistoryItem && (
                    <button
                      type="button"
                      onClick={() => onDeleteHistoryItem(h.id || h.query)}
                      className="w-8 h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                      aria-label={`Remove search ${h.query}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </>
          ) : (
            suggestionItems.map((s) => (
              <div
                key={s}
                className="w-full min-h-[44px] px-4 py-2 hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-3"
              >
                <button
                  type="button"
                  onClick={() => onRunSearch(s)}
                  className="flex-1 flex items-center gap-3 text-left text-[15px] text-[#0f0f0f] dark:text-[#f1f1f1] min-w-0"
                >
                  <Search className="w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />
                  <span className="truncate font-medium">{s}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange(s);
                    inputRef.current?.focus();
                  }}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[#606060] dark:text-[#aaaaaa] hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                  aria-label={`Fill search ${s}`}
                >
                  <ArrowUpLeft className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
