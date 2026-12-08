import type { ReactNode } from 'react';
import { Film } from 'lucide-react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="py-14 px-4 text-center max-w-md mx-auto space-y-3">
      <div className="w-12 h-12 rounded-full bg-[#f2f2f2] dark:bg-[#272727] text-[#606060] dark:text-[#aaaaaa] flex items-center justify-center mx-auto">
        {icon || <Film className="w-6 h-6" />}
      </div>
      <h2 className="text-base font-semibold text-[#0f0f0f] dark:text-[#f1f1f1]">{title}</h2>
      {description && (
        <p className="text-sm text-[#606060] dark:text-[#aaaaaa] leading-relaxed">{description}</p>
      )}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
