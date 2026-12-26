import React, { useState } from 'react';
import { UserProfile } from '../types';
import { Shield, Lock, CheckCircle2 } from 'lucide-react';
import { TniAuLogo } from './TniAuLogo';

import { p2pManager } from '../utils/p2pManager';
import masterNrp from '../data/masterNrp.json';

const MASTER_NRP_MAP = masterNrp as Record<string, string>;

interface OnboardingModalProps {
  onComplete: (profile: UserProfile) => string | void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ onComplete }) => {
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [nrp, setNrp] = useState('');
  const [error, setError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [logoError, setLogoError] = useState(false);

  const handleNrpChange = (rawVal: string) => {
    const cleanNrp = rawVal.replace(/\D/g, '').slice(0, 6);
    setNrp(cleanNrp);
    setSubmitError('');

    if (cleanNrp.length === 6) {
      const matchedName = MASTER_NRP_MAP[cleanNrp];
      if (matchedName) {
        setName(matchedName);
        setError('');
      } else {
        setName('');
        setError('NRP tidak terdaftar dalam daftar personel');
      }
    } else {
      setName('');
      setError('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    const cleanNrp = nrp.trim();
    const cleanUnit = unit.trim();
    if (!cleanNrp || !cleanUnit) {
      setError('Semua kolom wajib diisi.');
      return;
    }
    if (!/^\d{6}$/.test(cleanNrp)) {
      setError('NRP harus tepat 6 digit angka (contoh: 524189).');
      return;
    }

    const matchedName = MASTER_NRP_MAP[cleanNrp];
    if (!matchedName) {
      setName('');
      setError('NRP tidak terdaftar dalam daftar personel');
      return;
    }

    setError('');

    try {
      p2pManager.unlockSilentAudioLoop();
    } catch (audioErr) {
      console.info('Audio unlock dilewati saat masuk:', audioErr);
    }

    const profile: UserProfile = {
      id: cleanNrp,
      name: matchedName,
      rank: matchedName.split(' ')[0] || 'Prajurit',
      unit: cleanUnit,
      avatar: '',
      statusText: 'Siaga Pertahanan Udara Nasional',
      isOnline: true,
    };

    try {
      const result = onComplete(profile);
      if (typeof result === 'string' && result.trim()) {
        setSubmitError(result.trim());
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? 'Gagal masuk terminal');
      setSubmitError(`Gagal registrasi: ${msg.slice(0, 80)}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#111B21] flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-md bg-[#222D34] rounded-3xl p-6 sm:p-8 shadow-2xl border border-[#374248] text-white max-h-[92dvh] overflow-y-auto">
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
            <label className="block text-xs font-semibold text-gray-300 mb-1">Nomor NRP (Wajib 6 Digit Angka)</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="cth: 524189"
              value={nrp}
              onChange={(e) => handleNrpChange(e.target.value)}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm font-mono tracking-widest text-white focus:outline-none focus:border-[#00A884]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Nama & Pangkat</label>
            <input
              type="text"
              readOnly
              aria-readonly="true"
              placeholder="Otomatis terisi sesuai data NRP"
              value={name}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm text-white focus:outline-none focus:border-[#00A884] cursor-not-allowed"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-300 mb-1">Satuan / Kesatuan</label>
            <input
              type="text"
              placeholder="cth: Diskomlekau / Skadron 11"
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
                if (submitError) setSubmitError('');
              }}
              className="w-full px-4 py-3 bg-[#111B21] border border-[#374248] rounded-xl text-sm text-white focus:outline-none focus:border-[#00A884]"
            />
          </div>

          <button
            type="submit"
            className="w-full py-3.5 bg-[#00A884] hover:bg-[#008f72] text-white font-bold rounded-xl shadow-lg transition-transform hover:scale-[1.02] mt-4 flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>Daftar & Masuk Terminal</span>
          </button>

          {(error || submitError) && (
            <p className="text-xs text-red-400 font-medium text-center pt-1">
              {submitError || error}
            </p>
          )}
        </form>

        <p className="text-[10px] text-center text-gray-400 mt-6 flex items-center justify-center gap-1">
          <Lock className="w-3 h-3 text-[#00A884]" /> Dilindungi enkripsi AES-256-GCM
        </p>
      </div>
    </div>
  );
};
