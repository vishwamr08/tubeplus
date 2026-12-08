import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorState({
  title = "Couldn't load videos",
  message = "Couldn't load videos. Tap to retry.",
  onRetry,
  retrying = false,
}: ErrorStateProps) {
  return (
    <div className="py-16 px-4 text-center max-w-md mx-auto space-y-3">
      <div className="w-12 h-12 rounded-full bg-red-500/10 text-red-500 flex items-center justify-center mx-auto">
        <AlertCircle className="w-6 h-6" />
      </div>
      <h2 className="text-base font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">{title}</h2>
      <p className="text-sm text-[#606060] dark:text-[#aaaaaa] break-words">{message}</p>
      {onRetry && (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#065fd4] hover:bg-[#0556bf] disabled:opacity-60 text-white text-sm font-medium transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'Retrying...' : 'Retry'}</span>
        </button>
      )}
    </div>
  );
}
