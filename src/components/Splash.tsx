import React, { useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { TniAuLogo } from './TniAuLogo';

interface SplashProps {
  onFinish: () => void;
}

export const Splash: React.FC<SplashProps> = ({ onFinish }) => {
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      onFinish();
    }, 2000);
    return () => clearTimeout(timer);
  }, [onFinish]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#111B21] text-white">
      <div className="flex flex-col items-center animate-pulse">
        <div className="w-24 h-24 rounded-full overflow-hidden border-2 border-[#EAB308]/70 shadow-2xl bg-black flex items-center justify-center mb-6">
          {!logoError ? (
            <img
              src="/swabhuwanapaksa.jpg"
              alt="WhatsappAU Logo"
              className="w-full h-full object-cover"
              onError={() => setLogoError(true)}
            />
          ) : (
            <TniAuLogo size={96} className="w-full h-full" />
          )}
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
