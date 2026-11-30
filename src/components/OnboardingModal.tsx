import React, { useState } from 'react';
import { UserProfile } from '../types';
import { Shield, Lock, CheckCircle2 } from 'lucide-react';
import { TniAuLogo } from './TniAuLogo';

import { p2pManager } from '../utils/p2pManager';

interface OnboardingModalProps {
  onComplete: (profile: UserProfile) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ onComplete }) => {
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [nrp, setNrp] = useState('');
  const [error, setError] = useState('');
  const [logoError, setLogoError] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !unit.trim() || !nrp.trim()) {
      setError('Semua kolom wajib diisi.');
      return;
    }
    if (!/^\d{6}$/.test(nrp.trim())) {
      setError('NRP harus tepat 6 digit angka (contoh: 524189).');
      return;
    }

    p2pManager.unlockSilentAudioLoop();

    const profile: UserProfile = {
      id: nrp.trim(),
      name: name.trim(),
      rank: name.split(' ')[0] || 'Prajurit',
      unit: unit.trim(),
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
      statusText: 'Siaga Pertahanan Udara Nasional',
      isOnline: true,
    };

    onComplete(profile);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#111B21] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#222D34] rounded-3xl p-8 shadow-2xl border border-[#374248] text-white">
        <div className="flex flex-col items-center mb-6 text-center">
          <div className="w-22 h-22 rounded-full overflow-hidden border-2 border-[#EAB308]/70 shadow-lg bg-black mx-auto mb-3 flex items-center justify-center">
            {!logoError ? (
              <img
                src="/swabhuwanapaksa.jpg"
                alt="Lambang Swa Bhuwana Paksa TNI AU"
                className="w-full h-full object-cover"
                onError={() => setLogoError(true)}
              />
            ) : (
              <TniAuLogo size={88} className="w-full h-full" />
            )}
          </div>
          <h1 className="text-2xl font-bold text-[#00A884]">WhatsappAU</h1>
          <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
            <Shield className="w-3.5 h-3.5 text-[#00A884]" /> P2P E2EE Swa Bhuwana Paksa
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Nama & Pangkat</label>
            <input
              type="text"
              placeholder="cth: Kolonel Pnb Yudhi E.S."
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm text-white focus:outline-none focus:border-[#00A884]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Satuan / Kesatuan</label>
            <input
              type="text"
              placeholder="cth: Diskomlekau / Skadron 11"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm text-white focus:outline-none focus:border-[#00A884]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Nomor NRP (Wajib 6 Digit Angka)</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="cth: 524189"
              value={nrp}
              onChange={(e) => setNrp(e.target.value.replace(/\D/g, ''))}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm font-mono tracking-widest text-white focus:outline-none focus:border-[#00A884]"
            />
          </div>

          {error && <p className="text-xs text-red-400 font-medium">{error}</p>}

          <button
            type="submit"
            className="w-full py-3.5 bg-[#00A884] hover:bg-[#008f72] text-white font-bold rounded-xl shadow-lg transition-transform hover:scale-[1.02] mt-4 flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>Daftar & Masuk Terminal</span>
          </button>
        </form>

        <p className="text-[10px] text-center text-gray-400 mt-6 flex items-center justify-center gap-1">
          <Lock className="w-3 h-3 text-[#00A884]" /> Dilindungi enkripsi AES-256-GCM
        </p>
      </div>
    </div>
  );
};
