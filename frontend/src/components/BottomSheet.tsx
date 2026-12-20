import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  topOffsetClass?: string;
  maxHeightClass?: string;
  desktopVariant?: 'dialog' | 'sheet';
  zIndexClass?: string;
  showHandle?: boolean;
  showCloseButton?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * YouTube Android-style GPU-composited bottom sheet with drag-to-dismiss,
 * rounded upper corners, backdrop dimming, and keyboard-safe scrolling.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  topOffsetClass = '',
  maxHeightClass = 'max-h-[85dvh]',
  desktopVariant = 'dialog',
  zIndexClass = 'z-[75]',
  showHandle = true,
  showCloseButton = true,
  children,
  footer,
}: BottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const startTimeRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setKeyboardOffset(0);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const onViewportChange = () => {
      if (!vv) return;
      const diff = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardOffset(diff > 60 ? diff : 0);
    };
    vv?.addEventListener('resize', onViewportChange);
    vv?.addEventListener('scroll', onViewportChange);
    return () => {
      window.removeEventListener('keydown', onKey);
      vv?.removeEventListener('resize', onViewportChange);
      vv?.removeEventListener('scroll', onViewportChange);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent) => {
    startYRef.current = e.touches[0]?.clientY ?? 0;
    startTimeRef.current = Date.now();
    draggingRef.current = true;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!draggingRef.current) return;
    const curY = e.touches[0]?.clientY ?? startYRef.current;
    const dy = curY - startYRef.current;
    if (dy > 0) {
      setDragY(Math.min(360, dy));
    }
  };

  const handleTouchEnd = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const elapsed = Math.max(1, Date.now() - startTimeRef.current);
    const velocity = dragY / elapsed;
    if (dragY > 96 || (dragY > 36 && velocity > 0.45)) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const desktopAlign =
    desktopVariant === 'dialog'
      ? 'md:items-center md:justify-center md:p-4'
      : 'md:items-end md:justify-center';

  const sheetWidth =
    desktopVariant === 'dialog'
      ? 'w-full md:max-w-lg md:rounded-2xl md:border md:border-black/10 md:dark:border-white/15'
      : 'w-full md:max-w-xl md:rounded-t-2xl';

  const sheet = (
    <div
      style={keyboardOffset > 0 ? { paddingBottom: `${keyboardOffset}px` } : undefined}
      className={`fixed inset-x-0 bottom-0 ${topOffsetClass || 'top-0'} ${zIndexClass} flex items-end justify-center ${desktopAlign} bg-black/65 yt-backdrop-enter`}
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Sheet'}
      onClick={onClose}
    >
      <div
        style={{
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: dragY > 0 ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className={`${sheetWidth} ${
          topOffsetClass ? 'h-full md:h-auto' : maxHeightClass
        } rounded-t-[18px] bg-white dark:bg-[#1a1a1a] text-[#0f0f0f] dark:text-[#f1f1f1] border-t border-black/10 dark:border-white/[0.08] shadow-2xl flex flex-col overflow-hidden ${
          footer ? '' : 'pb-[max(env(safe-area-inset-bottom,0px),8px)]'
        } yt-sheet-enter`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle & Header */}
        <div
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          className="shrink-0 select-none touch-pan-y"
        >
          {showHandle && (
            <div className="pt-2.5 pb-1 flex justify-center">
              <div className="w-9 h-1 rounded-full bg-black/20 dark:bg-white/25" aria-hidden="true" />
            </div>
          )}
          {(title || headerRight || showCloseButton) && (
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-black/[0.08] dark:border-white/[0.08]">
              <div className="min-w-0 flex items-baseline gap-2">
                {title && <h2 className="text-[17px] sm:text-[18px] font-bold leading-6 line-clamp-2">{title}</h2>}
                {subtitle && (
                  <span className="text-[13px] text-[#606060] dark:text-[#aaaaaa] shrink-0">{subtitle}</span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {headerRight}
                {showCloseButton && (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <X className="w-5 h-5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>

        {/* Optional sticky footer (e.g. comment composer) */}
        {footer && (
          <div className="shrink-0 border-t border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#212121] pb-[max(env(safe-area-inset-bottom,0px),6px)]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
