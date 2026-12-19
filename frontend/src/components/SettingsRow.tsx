import React, { memo } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

interface BaseRowProps {
  icon: React.ReactNode;
  label: string;
  subtitle?: string;
  labelClassName?: string;
}

export const SettingsNavRow = memo(function SettingsNavRow({
  icon,
  label,
  subtitle,
  to,
  onClick,
  trailing,
  showChevron = true,
  labelClassName = 'text-[#0f0f0f] dark:text-[#f1f1f1]',
}: BaseRowProps & {
  to?: string;
  onClick?: () => void;
  trailing?: React.ReactNode;
  showChevron?: boolean;
}) {
  const inner = (
    <>
      <div className="flex items-center gap-5 min-w-0 flex-1">
        <span className="shrink-0 text-[#0f0f0f] dark:text-[#f1f1f1]">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className={`text-[15px] font-normal leading-snug ${labelClassName}`}>{label}</div>
          {subtitle && (
            <div className="hidden md:block text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 leading-snug">{subtitle}</div>
          )}
        </div>
      </div>
      {trailing}
      {!trailing && showChevron && <ChevronRight className="hidden md:block w-4 h-4 text-[#606060] dark:text-[#aaaaaa] shrink-0" />}
    </>
  );

  const cls =
    'w-full min-h-[48px] md:min-h-[52px] px-1.5 py-2 md:py-2.5 flex items-center justify-between gap-3 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] text-left transition-colors';

  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  }

  return (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
});

export const SettingsToggleRow = memo(function SettingsToggleRow({
  icon,
  label,
  subtitle,
  checked,
  onChange,
  ariaLabel,
}: BaseRowProps & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <label className="w-full min-h-[48px] md:min-h-[54px] px-1.5 py-2 md:py-2.5 flex items-center justify-between gap-4 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] cursor-pointer transition-colors">
      <div className="flex items-center gap-5 min-w-0 flex-1">
        <span className="shrink-0 text-[#0f0f0f] dark:text-[#f1f1f1]">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-normal leading-snug text-[#0f0f0f] dark:text-[#f1f1f1]">{label}</div>
          {subtitle && (
            <div className="hidden md:block text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 leading-snug">{subtitle}</div>
          )}
        </div>
      </div>
      <span className="relative inline-flex items-center shrink-0">
        <input
          type="checkbox"
          aria-label={ariaLabel || label}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span className="w-10 h-6 rounded-full bg-[#ccc] dark:bg-[#3f3f3f] peer-checked:bg-[#3ea6ff] transition-colors flex items-center px-0.5">
          <span
            className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
              checked ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </span>
      </span>
    </label>
  );
});

export const SettingsSelectRow = memo(function SettingsSelectRow({
  icon,
  label,
  subtitle,
  value,
  options,
  onChange,
  ariaLabel,
}: BaseRowProps & {
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  return (
    <div className="w-full min-h-[48px] md:min-h-[54px] px-1.5 py-2 md:py-2.5 flex items-center justify-between gap-3 rounded-xl hover:bg-[#f5f5f5] dark:hover:bg-[#1b1b1b] transition-colors">
      <div className="flex items-center gap-5 min-w-0 flex-1">
        <span className="shrink-0 text-[#0f0f0f] dark:text-[#f1f1f1]">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-normal leading-snug text-[#0f0f0f] dark:text-[#f1f1f1]">{label}</div>
          {subtitle && (
            <div className="hidden md:block text-xs text-[#606060] dark:text-[#aaaaaa] mt-0.5 leading-snug">{subtitle}</div>
          )}
        </div>
      </div>
      <div className="relative flex items-center shrink-0">
        <select
          aria-label={ariaLabel}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="appearance-none bg-transparent pr-1 md:pr-5 py-1 text-[13px] font-medium text-[#606060] dark:text-[#aaaaaa] text-right outline-none cursor-pointer"
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#212121] text-[#0f0f0f] dark:text-[#f1f1f1]">
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronRight className="hidden md:block w-4 h-4 text-[#606060] dark:text-[#aaaaaa] pointer-events-none absolute right-0" />
      </div>
    </div>
  );
});
