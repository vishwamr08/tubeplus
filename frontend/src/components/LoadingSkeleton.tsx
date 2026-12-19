import { Loader2 } from 'lucide-react';
import { YouTubeShortsIcon } from './YouTubeIcons';

export function VideoCardSkeleton() {
  return (
    <div className="animate-pulse flex flex-col">
      <div className="w-full aspect-video rounded-none sm:rounded-xl bg-[#e3e3e3] dark:bg-[#292929]" />
      <div className="px-3 sm:px-0 mt-3 flex items-start gap-3">
        <div className="w-9 h-9 rounded-full bg-[#e3e3e3] dark:bg-[#292929] shrink-0" />
        <div className="flex-1 space-y-2 pt-0.5">
          <div className="h-4 bg-[#e3e3e3] dark:bg-[#292929] rounded-[2px] w-[90%]" />
          <div className="h-4 bg-[#e3e3e3] dark:bg-[#292929] rounded-[2px] w-[60%]" />
          <div className="h-3 bg-[#e3e3e3] dark:bg-[#292929] rounded-[2px] w-[45%]" />
        </div>
      </div>
    </div>
  );
}

export function VideoGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1440px]:grid-cols-4 gap-x-0 sm:gap-x-4 gap-y-6 sm:gap-y-8">
      {Array.from({ length: count }).map((_, i) => (
        <VideoCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function ShortsGridSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5 animate-pulse">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-2">
          <div className="aspect-[9/16] rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
          <div className="h-3.5 rounded bg-[#e5e5e5] dark:bg-[#272727] w-4/5" />
          <div className="h-3 rounded bg-[#e5e5e5] dark:bg-[#272727] w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function SearchListSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-4 mt-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col sm:flex-row gap-4 animate-pulse">
          <div className="w-full sm:w-[360px] md:w-[420px] aspect-video rounded-xl bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
          <div className="flex-1 space-y-2.5 py-1">
            <div className="h-5 bg-[#e5e5e5] dark:bg-[#272727] rounded w-3/4" />
            <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-1/3" />
            <div className="flex items-center gap-2 py-1">
              <div className="w-6 h-6 rounded-full bg-[#e5e5e5] dark:bg-[#272727]" />
              <div className="h-3 bg-[#e5e5e5] dark:bg-[#272727] rounded w-28" />
            </div>
            <div className="h-3.5 bg-[#e5e5e5] dark:bg-[#272727] rounded w-5/6" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function WatchPageSkeleton() {
  return (
    <div className="max-w-[1754px] mx-auto px-2.5 sm:px-6 py-0 sm:py-6 grid grid-cols-1 lg:grid-cols-[1fr_402px] gap-6 animate-pulse">
      <div className="space-y-4">
        <div className="-mx-2.5 sm:mx-0">
          <div className="w-full aspect-video sm:rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
        </div>
        <div className="h-6 bg-[#e5e5e5] dark:bg-[#272727] rounded w-3/4" />
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#e5e5e5] dark:bg-[#272727]" />
            <div className="space-y-1.5">
              <div className="h-4 w-40 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
              <div className="h-3 w-24 rounded bg-[#e5e5e5] dark:bg-[#272727]" />
            </div>
            <div className="h-9 w-24 rounded-full bg-[#e5e5e5] dark:bg-[#272727] ml-2" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-9 w-28 rounded-full bg-[#e5e5e5] dark:bg-[#272727]" />
            <div className="h-9 w-20 rounded-full bg-[#e5e5e5] dark:bg-[#272727]" />
            <div className="h-9 w-20 rounded-full bg-[#e5e5e5] dark:bg-[#272727]" />
          </div>
        </div>
        <div className="h-24 rounded-xl bg-[#e5e5e5] dark:bg-[#272727]" />
      </div>
      <div className="space-y-2.5">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex gap-2">
            <div className="w-[168px] h-[94px] rounded-lg bg-[#e5e5e5] dark:bg-[#272727] shrink-0" />
            <div className="flex-1 space-y-2 py-0.5">
              <div className="h-3.5 rounded bg-[#e5e5e5] dark:bg-[#272727] w-11/12" />
              <div className="h-3 rounded bg-[#e5e5e5] dark:bg-[#272727] w-2/3" />
              <div className="h-3 rounded bg-[#e5e5e5] dark:bg-[#272727] w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ShortsSkeleton() {
  return (
    <div className="min-h-[calc(100dvh-48px-env(safe-area-inset-bottom))] md:min-h-[calc(100dvh-3.5rem)] flex items-center justify-center px-0 md:px-4 py-0 md:py-6 bg-black md:bg-transparent">
      <div className="w-full h-[calc(100dvh-48px-env(safe-area-inset-bottom))] md:w-[405px] md:h-[min(860px,calc(100dvh-5.5rem))] md:aspect-[9/16] rounded-none md:rounded-xl bg-[#111111] md:bg-[#181818] animate-pulse flex flex-col items-center justify-center text-white/80 gap-2.5 md:border md:border-white/10">
        <div className="w-11 h-11 rounded-full bg-[#ff0033]/15 flex items-center justify-center">
          <YouTubeShortsIcon filled className="w-5 h-5 text-[#ff0033]" />
        </div>
        <Loader2 className="w-5 h-5 animate-spin text-white/70" />
        <span className="text-xs font-medium">Loading Shorts...</span>
      </div>
    </div>
  );
}
