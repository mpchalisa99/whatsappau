import React, { useState, useEffect } from 'react';
import { Shield, Moon } from 'lucide-react';

interface StandbyOverlayProps {
  onWake: () => void;
}

export const StandbyOverlay: React.FC<StandbyOverlayProps> = ({ onWake }) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  const dateOptions: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  };
  const dateFormatted = now.toLocaleDateString('id-ID', dateOptions);

  return (
    <div
      onClick={onWake}
      onTouchStart={onWake}
      className="fixed inset-0 z-[78] bg-black text-white flex flex-col items-center justify-between py-10 px-6 select-none cursor-pointer transition-opacity duration-500 animate-fadeIn"
      style={{ backgroundColor: '#000000' }}
      title="Ketuk layar untuk kembali ke aplikasi"
    >
      {/* Top Header - Dim and subtle */}
      <div className="flex items-center gap-2 text-zinc-600 text-xs font-mono tracking-widest uppercase">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600/70 animate-pulse" />
        <Shield className="w-3.5 h-3.5 text-zinc-600" />
        <span>TNI AU • Siaga Always-On</span>
      </div>

      {/* Center - Dim Digital Clock (OLED friendly) */}
      <div className="flex flex-col items-center justify-center my-auto">
        <div className="flex items-baseline font-mono text-zinc-500 tracking-wider">
          <span className="text-5xl sm:text-6xl font-light text-zinc-500">{hours}</span>
          <span className="text-4xl sm:text-5xl font-light text-zinc-600 mx-1 animate-pulse">:</span>
          <span className="text-5xl sm:text-6xl font-light text-zinc-500">{minutes}</span>
          <span className="text-xs text-zinc-700 ml-2 font-mono">{seconds}</span>
        </div>
        <p className="text-xs text-zinc-600 mt-2 font-sans tracking-wide capitalize">
          {dateFormatted}
        </p>
      </div>

      {/* Bottom Hint */}
      <div className="flex flex-col items-center gap-1.5 text-center">
        <div className="flex items-center gap-1.5 text-zinc-500 text-xs tracking-wide">
          <Moon className="w-3.5 h-3.5 text-zinc-600" />
          <span className="animate-pulse">Standby • Ketuk untuk aktif</span>
        </div>
        <p className="text-[10px] text-zinc-700 tracking-wider">
          Layar redup hemat daya · Panggilan &amp; chat tetap masuk langsung
        </p>
      </div>
    </div>
  );
};
