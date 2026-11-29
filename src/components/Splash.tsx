import React, { useEffect } from 'react';
import { Shield } from 'lucide-react';

interface SplashProps {
  onFinish: () => void;
}

export const Splash: React.FC<SplashProps> = ({ onFinish }) => {
  useEffect(() => {
    const timer = setTimeout(() => {
      onFinish();
    }, 2000);
    return () => clearTimeout(timer);
  }, [onFinish]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#111B21] text-white">
      <div className="flex flex-col items-center animate-pulse">
        <div className="relative w-28 h-28 rounded-3xl bg-[#00A884] flex items-center justify-center shadow-2xl mb-6">
          <img
            src="/public/assets/aistudio/logo_613399d1.png"
            alt="WhatsappAU Logo"
            className="w-24 h-24 rounded-2xl object-cover"
          />
        </div>
        <h1 className="text-2xl font-bold tracking-wider text-[#00A884] mb-1">WhatsappAU</h1>
        <p className="text-xs text-gray-400 uppercase tracking-widest font-semibold flex items-center gap-1.5 mt-1">
          <Shield className="w-3.5 h-3.5 text-[#00A884]" /> Swa Bhuwana Paksa • AES-256-GCM
        </p>
      </div>

      <div className="absolute bottom-12 flex flex-col items-center text-gray-500 text-xs">
        <span>TNI ANGKATAN UDARA</span>
        <span className="text-[10px] mt-0.5 opacity-70">Secure Peer-to-Peer Communication</span>
      </div>
    </div>
  );
};
