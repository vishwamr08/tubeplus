import { memo } from 'react';
import { Link } from 'react-router-dom';
import { ChannelAvatar } from './ChannelAvatar';

interface SubscriptionChannelProps {
  id: string;
  name: string;
  avatarUrl?: string;
  active?: boolean;
  onSelect: () => void;
}

export const SubscriptionChannel = memo(function SubscriptionChannel({
  id,
  name,
  avatarUrl,
  active = false,
  onSelect,
}: SubscriptionChannelProps) {
  return (
    <div className="flex flex-col items-center gap-1 w-[68px] shrink-0">
      <button
        type="button"
        onClick={onSelect}
        className={`flex flex-col items-center gap-1.5 w-full p-1 rounded-2xl transition-colors ${
          active
            ? 'bg-[#f2f2f2] dark:bg-[#272727] ring-1 ring-[#0f0f0f] dark:ring-[#f1f1f1]'
            : 'hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b]'
        }`}
      >
        <ChannelAvatar src={avatarUrl} name={name} size="lg" />
        <span className="text-[11px] font-medium text-center truncate w-full text-[#0f0f0f] dark:text-[#f1f1f1]">
          {name}
        </span>
      </button>
      <Link
        to={`/channel/${encodeURIComponent(id)}`}
        className="text-[10px] text-[#606060] dark:text-[#aaaaaa] hover:underline"
      >
        View
      </Link>
    </div>
  );
});
