import { ListPlus, Tv, Upload, Video } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { BottomSheet } from './BottomSheet';

interface CreateSheetProps {
  open: boolean;
  onClose: () => void;
  onUploadVideo: () => void;
}

export function CreateSheet({ open, onClose, onUploadVideo }: CreateSheetProps) {
  const navigate = useNavigate();

  const rowCls =
    'w-full text-left flex items-center gap-4 px-4 py-3.5 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors';

  return (
    <BottomSheet open={open} onClose={onClose} title="Create" desktopVariant="dialog">
      <div className="py-1.5">
        <button
          type="button"
          onClick={() => {
            onClose();
            onUploadVideo();
          }}
          className={rowCls}
        >
          <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
            <Upload className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[15px] font-medium">Upload a video</div>
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
              Publish MP4, WebM, or MOV to TubePlus Creator Studio
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            navigate('/playlists');
          }}
          className={rowCls}
        >
          <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
            <ListPlus className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[15px] font-medium">Create a playlist</div>
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
              Organize your favorite videos into a playlist
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            navigate('/your-videos');
          }}
          className={rowCls}
        >
          <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
            <Video className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[15px] font-medium">Your videos</div>
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
              Manage, edit, and view stats for your uploads
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            navigate('/channel/me');
          }}
          className={rowCls}
        >
          <span className="w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center shrink-0">
            <Tv className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[15px] font-medium">View your channel</div>
            <div className="text-[12px] text-[#606060] dark:text-[#aaaaaa]">
              Open your public TubePlus channel page
            </div>
          </div>
        </button>
      </div>
    </BottomSheet>
  );
}
