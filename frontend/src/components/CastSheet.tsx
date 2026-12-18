import { Monitor, Smartphone, Tv } from 'lucide-react';
import { useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { useToast } from '../context/ToastContext';

interface CastSheetProps {
  open: boolean;
  onClose: () => void;
}

export function CastSheet({ open, onClose }: CastSheetProps) {
  const { showToast } = useToast();
  const [tvCode, setTvCode] = useState('');

  return (
    <BottomSheet open={open} onClose={onClose} title="Connect to a device" desktopVariant="dialog">
      <div className="p-4 space-y-4">
        <div className="rounded-xl bg-black/[0.04] dark:bg-white/[0.06] p-3.5 flex items-center gap-3">
          <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium">This device</div>
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
              Active playback output • Ready
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[13px] font-medium text-[#606060] dark:text-[#aaaaaa]">
            Available devices
          </div>
          <button
            type="button"
            onClick={() => {
              showToast('Searching local network for Cast devices...');
              onClose();
            }}
            className="w-full text-left flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
          >
            <Tv className="w-5 h-5 shrink-0 text-[#606060] dark:text-[#aaaaaa]" />
            <div className="min-w-0">
              <div className="text-[14px] font-medium">Cast / Wireless Display</div>
              <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
                Use your browser or Android system Cast menu on the same Wi-Fi network
              </div>
            </div>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (tvCode.trim().length < 4) {
              showToast('Enter a valid TV link code');
              return;
            }
            showToast('Link with TV code is not paired with an active TV session');
            setTvCode('');
            onClose();
          }}
          className="pt-2 border-t border-black/[0.08] dark:border-white/[0.08] space-y-2"
        >
          <div className="flex items-center gap-2 text-[14px] font-medium">
            <Monitor className="w-4 h-4" />
            <span>Link with TV code</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={tvCode}
              onChange={(e) => setTvCode(e.target.value)}
              placeholder="Enter 12-digit TV code"
              className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] text-[14px] outline-none"
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-full bg-[#0f0f0f] text-white dark:bg-[#f1f1f1] dark:text-[#0f0f0f] text-[13px] font-medium shrink-0"
            >
              Link
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
}
