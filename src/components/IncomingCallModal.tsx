import React, { useState } from 'react';
import { Phone, PhoneOff, Video, Shield, Wifi } from 'lucide-react';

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
  callerAvatar,
  isVideo,
  isSystemReady,
  onAccept,
  onReject,
}) => {
  const [submitting, setSubmitting] = useState<'accept' | 'reject' | null>(null);

  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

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

  // STAGE 1: Halaman Logo Swa Bhuwana Paksa di paling depan saat panggilan masuk
  // hingga sistem siap / online untuk menerima telepon.
  if (!isSystemReady) {
    return (
      <div
        data-waau-incoming-call="true"
        data-waau-swabhuwana-splash="true"
        className="fixed inset-0 h-[100dvh] w-full z-[120] bg-[#060B0E] flex flex-col items-center justify-between text-white px-5 pt-[max(env(safe-area-inset-top),20px)] pb-[max(env(safe-area-inset-bottom),24px)] select-none animate-fadeIn overflow-hidden"
      >
        {/* Top identity */}
        <div className="flex flex-col items-center text-center pt-2 w-full max-w-md z-10">
          <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold tracking-[0.08em] uppercase text-[#5EEAD4]">
            <Shield className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
            <span>WHATSAPPAU · SWA BHUWANA PAKSA</span>
          </div>

          <p className="text-sm sm:text-lg text-slate-300 mt-4">
            {isVideo ? 'Panggilan Video Masuk...' : 'Panggilan Suara Masuk...'}
          </p>

          <h2 className="text-2xl sm:text-4xl font-bold text-white tracking-tight leading-tight mt-1.5 px-2 break-words max-w-full">
            {callerName}
          </h2>

          {callerNrp && (
            <p className="text-sm sm:text-base font-mono text-slate-300 tracking-wide mt-1 tabular-nums">
              NRP: {callerNrp}
            </p>
          )}
        </div>

        {/* Center Swa Bhuwana Paksa Emblem */}
        <div className="flex-1 w-full flex flex-col items-center justify-center relative my-2 z-10 min-h-0">
          <div className="relative flex items-center justify-center w-[min(68vw,270px)] max-h-[36dvh] aspect-square">
            <div className="absolute inset-2 rounded-full border border-amber-400/25 animate-ping" />
            <div className="absolute inset-6 rounded-full bg-amber-400/15 blur-2xl animate-pulse pointer-events-none" />
            <img
              src="/logo-tniau.png"
              alt="Lambang Swa Bhuwana Paksa TNI AU"
              draggable={false}
              className="w-full h-full object-contain rounded-full mix-blend-lighten relative z-10 animate-wau-emblem"
            />
          </div>
        </div>

        {/* Bottom Readiness Indicator */}
        <div className="flex flex-col items-center gap-2 pb-4 z-10 text-center">
          <div className="flex items-center gap-2 px-4 py-2 rounded-full bg-[#111B21] border border-amber-400/30 text-amber-300 text-xs font-semibold">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
            <span>Menyiapkan jalur P2P online...</span>
          </div>
          <p className="text-[11px] text-slate-400">
            Tombol Tolak &amp; Terima muncul otomatis saat sistem siap
          </p>
        </div>
      </div>
    );
  }

  // STAGE 2: Sistem sudah siap / online -> Logo Swa Bhuwana menghilang,
  // tampilkan layar panggilan masuk dengan tombol TOLAK dan TERIMA yang aktif penuh.
  return (
    <div
      data-waau-incoming-call="true"
      data-waau-call-ready="true"
      className="fixed inset-0 h-[100dvh] w-full z-[110] bg-[#0B141A] flex flex-col items-center justify-between text-white px-5 pt-[max(env(safe-area-inset-top),20px)] pb-[max(env(safe-area-inset-bottom),28px)] select-none animate-fadeIn overflow-hidden"
    >
      {/* Top tactical banner & caller identity */}
      <div className="flex flex-col items-center text-center pt-2 w-full max-w-md z-10">
        <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#25D366] font-semibold bg-[#00A884]/15 px-3.5 py-1 rounded-full border border-[#00A884]/30">
          <Wifi className="w-3.5 h-3.5 shrink-0" />
          <span>Jalur P2P Online · Terenkripsi AES-256-GCM</span>
        </div>

        <p className="text-sm font-medium text-[#94A3B8] mt-4">
          {isVideo ? 'Panggilan Video Masuk' : 'Panggilan Suara Masuk'}
        </p>

        <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight mt-1 px-2 break-words max-w-full">
          {callerName}
        </h2>

        <p className="text-xs sm:text-sm text-[#CBD5E1] mt-1 tabular-nums">
          {callerRank ? `${callerRank} · ` : ''}
          {callerNrp ? `NRP: ${callerNrp}` : 'TNI AU'}
        </p>
      </div>

      {/* Center Caller Avatar with Ringing Halo */}
      <div className="flex-1 flex items-center justify-center relative my-3 min-h-0">
        <div className="relative flex items-center justify-center">
          <div className="absolute -inset-6 rounded-full bg-[#00A884]/20 animate-ping" />
          <div className="absolute -inset-3 rounded-full border-2 border-[#00A884]/40 animate-pulse" />
          {callerAvatar ? (
            <img
              src={callerAvatar}
              alt={callerName}
              className="w-32 h-32 sm:w-40 sm:h-40 rounded-full object-cover border-4 border-[#00A884] shadow-2xl relative z-10 bg-[#111B21]"
            />
          ) : (
            <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-4xl sm:text-5xl border-4 border-[#25D366]/50 shadow-2xl relative z-10">
              {getInitial(callerName)}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Action Buttons: TOLAK & TERIMA */}
      <div className="w-full max-w-[290px] flex items-center justify-around gap-6 pb-2 z-10 shrink-0">
        {/* Tombol TOLAK */}
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            data-waau-reject-call-btn="true"
            onClick={handleRejectClick}
            disabled={submitting !== null}
            aria-label="Tolak"
            title="Tolak Panggilan"
            className="w-[72px] h-[72px] rounded-full bg-red-600 hover:bg-red-500 active:scale-90 text-white flex items-center justify-center shadow-2xl shadow-red-600/35 transition-all cursor-pointer disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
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
            className="w-[72px] h-[72px] rounded-full bg-[#16A34A] hover:bg-[#22C55E] active:scale-90 text-white flex items-center justify-center shadow-2xl shadow-emerald-500/35 transition-all cursor-pointer animate-bounce focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-60"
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
