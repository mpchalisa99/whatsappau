import React, { useState } from 'react';
import { Phone, PhoneOff, Video, Shield, Wifi } from 'lucide-react';
import { TniAuLogo } from './TniAuLogo';

interface IncomingCallModalProps {
  callerNrp: string;
  callerName: string;
  callerRank?: string;
  callerAvatar?: string;
  isVideo: boolean;
  isSystemReady: boolean;
  onAccept: () => void | Promise<void>;
  onReject: () => void;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({
  callerNrp,
  callerName,
  callerRank,
  isVideo,
  isSystemReady,
  onAccept,
  onReject,
}) => {
  const [submitting, setSubmitting] = useState<'accept' | 'reject' | null>(null);
  const [logoError, setLogoError] = useState(false);

  const handleAcceptClick = () => {
    if (submitting) return;
    setSubmitting('accept');
    void Promise.resolve(onAccept()).catch(() => {
      setSubmitting(null);
    });
  };

  const handleRejectClick = () => {
    if (submitting) return;
    setSubmitting('reject');
    onReject();
  };

  // Single unified Incoming Call screen (Swa Bhuana Paksa emas) at the topmost layer (z-[9999])
  // with immediately responsive TOLAK (red) and TERIMA (green) buttons.
  return (
    <div
      data-waau-incoming-call="true"
      data-waau-call-ready="true"
      className="fixed inset-0 h-[100dvh] w-full z-[9999] pointer-events-auto bg-[#0B141A] flex flex-col items-center justify-between text-white px-5 pt-[max(env(safe-area-inset-top),20px)] pb-[max(env(safe-area-inset-bottom),28px)] select-none animate-fadeIn overflow-hidden"
    >
      {/* Top tactical banner & caller identity */}
      <div className="flex flex-col items-center text-center pt-2 w-full max-w-md z-10">
        <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#EAB308] font-semibold bg-[#EAB308]/10 px-3.5 py-1 rounded-full border border-[#EAB308]/35">
          {isSystemReady ? (
            <Wifi className="w-3.5 h-3.5 shrink-0 text-[#25D366]" />
          ) : (
            <Shield className="w-3.5 h-3.5 shrink-0 text-[#EAB308]" />
          )}
          <span>{isVideo ? 'Panggilan Video Masuk' : 'Panggilan Suara Masuk'}</span>
        </div>

        <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight mt-4 px-2 break-words max-w-full">
          {callerName}
        </h2>

        <p className="text-xs sm:text-sm text-[#EAB308] font-semibold mt-1 tabular-nums">
          {callerRank ? `${callerRank} · ` : ''}
          {callerNrp ? `NRP: ${callerNrp}` : 'TNI AU'}
        </p>
      </div>

      {/* Center Gold Swa Bhuana Paksa Emblem with Ringing Halo */}
      <div className="flex-1 flex flex-col items-center justify-center relative my-3 min-h-0">
        <div className="relative flex items-center justify-center">
          <div className="absolute -inset-6 rounded-full bg-[#EAB308]/15 animate-ping" />
          <div className="absolute -inset-3 rounded-full border-2 border-[#EAB308]/45 animate-pulse" />
          <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-full overflow-hidden border-[3px] border-[#EAB308] shadow-2xl shadow-[#EAB308]/20 bg-black flex items-center justify-center relative z-10">
            {!logoError ? (
              <img
                src="/swabhuwanapaksa.jpg"
                alt="Swa Bhuana Paksa"
                className="w-full h-full object-cover"
                onError={() => setLogoError(true)}
              />
            ) : (
              <TniAuLogo size={144} className="w-full h-full" />
            )}
          </div>
        </div>

        <div className="mt-6 text-center">
          <h3 className="text-xl font-bold tracking-wider text-[#00A884]">WhatsappAU</h3>
          <p className="text-[11px] text-[#94A3B8] uppercase tracking-widest font-semibold flex items-center justify-center gap-1.5 mt-1">
            <Shield className="w-3 h-3 text-[#EAB308]" />
            <span>Swa Bhuwana Paksa • AES-256-GCM</span>
          </p>
        </div>
      </div>

      {/* Bottom Action Buttons: TOLAK & TERIMA */}
      <div className="w-full max-w-[290px] flex items-center justify-around gap-6 pb-2 z-10 shrink-0 pointer-events-auto">
        {/* Tombol TOLAK */}
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            data-waau-reject-call-btn="true"
            onClick={handleRejectClick}
            disabled={submitting !== null}
            aria-label="Tolak"
            title="Tolak Panggilan"
            className="w-[72px] h-[72px] rounded-full bg-red-600 hover:bg-red-500 active:scale-90 text-white flex items-center justify-center shadow-2xl shadow-red-600/35 transition-all cursor-pointer touch-manipulation disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          >
            <PhoneOff className="w-8 h-8" />
          </button>
          <span className="text-sm font-semibold text-red-400 tracking-wide">
            {submitting === 'reject' ? 'Menolak...' : 'Tolak'}
          </span>
        </div>

        {/* Tombol TERIMA */}
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            data-waau-accept-call-btn="true"
            onClick={handleAcceptClick}
            disabled={submitting !== null}
            aria-label="Terima"
            title="Terima Panggilan"
            className="w-[72px] h-[72px] rounded-full bg-[#16A34A] hover:bg-[#22C55E] active:scale-90 text-white flex items-center justify-center shadow-2xl shadow-emerald-500/35 transition-all cursor-pointer touch-manipulation animate-bounce focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-60"
          >
            {isVideo ? <Video className="w-8 h-8" /> : <Phone className="w-8 h-8" />}
          </button>
          <span className="text-sm font-semibold text-[#25D366] tracking-wide">
            {submitting === 'accept' ? 'Menyambung...' : 'Terima'}
          </span>
        </div>
      </div>
    </div>
  );
};
