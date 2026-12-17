import { memo } from 'react';
import { ChannelAvatar } from './ChannelAvatar';

interface SubscriptionChannelProps {
  id: string;
  name: string;
  avatarUrl?: string;
  active?: boolean;
  onSelect: () => void;
}

export const SubscriptionChannel = memo(function SubscriptionChannel({
  name,
  avatarUrl,
  active = false,
  onSelect,
}: SubscriptionChannelProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex flex-col items-center gap-1.5 w-[68px] shrink-0 p-1 rounded-xl transition-colors ${
        active
          ? 'bg-[#f2f2f2] dark:bg-[#272727]'
          : 'hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b]'
      }`}
    >
      <ChannelAvatar src={avatarUrl} name={name} size="lg" />
      <span className="text-[11px] font-normal text-center truncate w-full text-[#0f0f0f] dark:text-[#f1f1f1]">
        {name}
      </span>
    </button>
  );
});
