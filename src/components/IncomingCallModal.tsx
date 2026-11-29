import React from 'react';
import { Phone, PhoneOff, Video, Shield } from 'lucide-react';

interface IncomingCallModalProps {
  callerNrp: string;
  callerName: string;
  callerRank: string;
  callerAvatar: string;
  isVideo: boolean;
  onAccept: () => void;
  onReject: () => void;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({
  callerNrp,
  callerName,
  callerRank,
  callerAvatar,
  isVideo,
  onAccept,
  onReject,
}) => {
  return (
    <div
      style={{
        paddingTop: 'max(env(safe-area-inset-top), 28px)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 24px)',
      }}
      className="fixed inset-0 z-[100] bg-[#0B141A] flex flex-col justify-between text-white px-6 select-none animate-fadeIn"
    >
      {/* Top Header info */}
      <div className="flex flex-col items-center pt-4">
        <div className="flex items-center gap-1.5 text-xs text-[#00A884] font-semibold bg-[#00A884]/10 px-3.5 py-1.5 rounded-full mb-4 border border-[#00A884]/20">
          <Shield className="w-3.5 h-3.5" />
          <span>Panggilan Masuk Terenkripsi P2P (TNI AU)</span>
        </div>

        <h2 className="text-2xl font-bold text-center mt-2">{callerName}</h2>
        <p className="text-sm text-[#00A884] font-medium mt-1">{callerRank}</p>
        <p className="text-xs text-gray-400 font-mono mt-1">NRP: {callerNrp}</p>

        <div className="flex items-center gap-2 mt-4 text-xs font-semibold text-gray-300 bg-white/5 px-3 py-1 rounded-full">
          {isVideo ? <Video className="w-4 h-4 text-[#00A884]" /> : <Phone className="w-4 h-4 text-[#00A884]" />}
          <span>{isVideo ? 'Panggilan Video Masuk...' : 'Panggilan Suara Masuk...'}</span>
        </div>
      </div>

      {/* Center avatar with pulsing ring */}
      <div className="flex-1 flex items-center justify-center relative my-6">
        <div className="relative">
          <div className="absolute inset-0 -m-4 bg-[#00A884]/20 rounded-full animate-ping" />
          <div className="absolute inset-0 -m-8 bg-[#00A884]/10 rounded-full animate-pulse" />
          <img
            src={callerAvatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'}
            alt=""
            className="w-40 h-40 rounded-full object-cover border-4 border-[#00A884] relative z-10 shadow-2xl"
          />
        </div>
      </div>

      {/* Bottom controls: Decline & Accept */}
      <div className="flex flex-col items-center pb-12 gap-8">
        <div className="flex items-center justify-around w-full max-w-xs">
          {/* Reject button */}
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onReject}
              className="w-16 h-16 bg-red-600 hover:bg-red-700 text-white rounded-full flex items-center justify-center shadow-2xl transition-transform active:scale-95"
              title="Tolak Panggilan"
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <span className="text-xs text-gray-400 font-medium">Tolak</span>
          </div>

          {/* Accept button */}
          <div className="flex flex-col items-center gap-2">
            <button
              onClick={onAccept}
              className="w-16 h-16 bg-[#00A884] hover:bg-[#008f72] text-white rounded-full flex items-center justify-center shadow-2xl transition-transform active:scale-95 animate-bounce"
              title="Terima Panggilan"
            >
              {isVideo ? <Video className="w-7 h-7" /> : <Phone className="w-7 h-7" />}
            </button>
            <span className="text-xs text-[#00A884] font-bold">Terima</span>
          </div>
        </div>

        <p className="text-[11px] text-gray-500">Prajurit Swa Bhuwana Paksa • Koneksi Langsung</p>
      </div>
    </div>
  );
};
