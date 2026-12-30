import React, { useState, useEffect } from 'react';
import { MessageSquare, Phone, Video, Info, X } from 'lucide-react';

export interface ProfilePreviewTarget {
  id: string;
  name: string;
  nrp?: string;
  avatar?: string;
  unit?: string;
  rank?: string;
  isGroup?: boolean;
  isOnline?: boolean;
  lastActiveLabel?: string;
}

interface ProfilePreviewModalProps {
  target: ProfilePreviewTarget;
  darkMode: boolean;
  onClose: () => void;
  onOpenChat: (target: ProfilePreviewTarget) => void;
  onVoiceCall: (target: ProfilePreviewTarget) => void;
  onVideoCall: (target: ProfilePreviewTarget) => void;
  onOpenInfo: (target: ProfilePreviewTarget) => void;
}

export const ProfilePreviewModal: React.FC<ProfilePreviewModalProps> = ({
  target,
  darkMode,
  onClose,
  onOpenChat,
  onVoiceCall,
  onVideoCall,
  onOpenInfo,
}) => {
  const [showLightbox, setShowLightbox] = useState(false);
  const initial = (target.name || 'P').trim().charAt(0).toUpperCase();

  useEffect(() => {
    if (!showLightbox) return;
    try {
      window.history.pushState({ waauLightbox: true }, '');
    } catch {}
    const onPopState = (e: PopStateEvent) => {
      e.stopImmediatePropagation();
      setShowLightbox(false);
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [showLightbox]);

  if (showLightbox) {
    return (
      <div
        onClick={() => setShowLightbox(false)}
        className="fixed inset-0 z-[100] bg-black/95 flex flex-col justify-between p-4 text-white"
      >
        <div className="flex items-center justify-between pt-2">
          <div className="min-w-0">
            <p className="text-base font-bold truncate">{target.name}</p>
            {!target.isGroup && (
              <p className="text-xs text-gray-400 font-mono tabular-nums">
                NRP {target.nrp || target.id}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowLightbox(false);
            }}
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
            title="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          className="flex-1 flex items-center justify-center my-4 overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {target.avatar ? (
            <img
              src={target.avatar}
              alt={target.name}
              className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
            />
          ) : (
            <div className="w-56 h-56 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-7xl shadow-2xl">
              {initial}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[80] bg-black/65 flex items-center justify-center p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-[280px] sm:w-[300px] rounded-2xl overflow-hidden shadow-2xl border ${
          darkMode
            ? 'bg-[#202C33] border-[#374248] text-[#E9EDEF]'
            : 'bg-white border-gray-200 text-[#111B21]'
        }`}
      >
        {/* Top photo area with overlay name & NRP */}
        <div
          onClick={() => setShowLightbox(true)}
          className="relative w-full aspect-square bg-[#111B21] flex items-center justify-center cursor-pointer group overflow-hidden"
        >
          {target.avatar ? (
            <img
              src={target.avatar}
              alt={target.name}
              className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#00A884] to-[#005C4B] flex items-center justify-center text-white font-bold text-7xl select-none">
              {initial}
            </div>
          )}

          {/* Top name bar */}
          <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-white text-[15px] font-semibold truncate drop-shadow">
                {target.name}
              </p>
              <p className="text-[11px] text-gray-200/90 font-mono truncate tabular-nums">
                {target.isGroup
                  ? target.unit || 'Grup Satuan'
                  : `NRP ${target.nrp || target.id}`}
              </p>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/60 text-white flex items-center justify-center shrink-0"
              title="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!target.isGroup && (target.isOnline || target.lastActiveLabel) && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3.5 py-2 flex items-center gap-1.5">
              {target.isOnline ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#25D366]" />
                  <span className="text-[11px] font-medium text-[#25D366]">Online</span>
                </>
              ) : (
                <span className="text-[11px] text-gray-200/90 truncate">
                  {target.lastActiveLabel}
                </span>
              )}
            </div>
          )}
        </div>

        {/* WhatsApp-style action bar */}
        <div
          className={`grid grid-cols-4 border-t ${
            darkMode ? 'bg-[#1F2C34] border-[#2A3942]' : 'bg-gray-50 border-gray-200'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenChat(target);
            }}
            className={`py-3 flex flex-col items-center justify-center gap-1 text-[#00A884] cursor-pointer ${
              darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
            }`}
            title="Chat"
          >
            <MessageSquare className="w-5 h-5" />
            <span className="text-[10px] font-medium">Chat</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onVoiceCall(target);
            }}
            className={`py-3 flex flex-col items-center justify-center gap-1 text-[#00A884] cursor-pointer ${
              darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
            }`}
            title="Panggilan Suara"
          >
            <Phone className="w-5 h-5" />
            <span className="text-[10px] font-medium">Telepon</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onVideoCall(target);
            }}
            className={`py-3 flex flex-col items-center justify-center gap-1 text-[#00A884] cursor-pointer ${
              darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
            }`}
            title="Panggilan Video"
          >
            <Video className="w-5 h-5" />
            <span className="text-[10px] font-medium">Video</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenInfo(target);
            }}
            className={`py-3 flex flex-col items-center justify-center gap-1 text-[#00A884] cursor-pointer ${
              darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
            }`}
            title={target.isGroup ? 'Info Grup' : 'Info Kontak'}
          >
            <Info className="w-5 h-5" />
            <span className="text-[10px] font-medium">Info</span>
          </button>
        </div>
      </div>
    </div>
  );
};
