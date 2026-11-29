import React, { useState } from 'react';
import { UserProfile } from '../types';
import { Shield, QrCode, Moon, Sun, Lock, Smartphone, X, Copy, Check, Share2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface SettingsModalProps {
  currentUser: UserProfile;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  currentUser,
  darkMode,
  onToggleDarkMode,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const qrData = JSON.stringify({
    app: 'WhatsappAU',
    nrp: currentUser.id,
    name: currentUser.name,
    unit: currentUser.unit,
  });

  const handleCopyNrp = () => {
    navigator.clipboard.writeText(currentUser.id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareCard = () => {
    if (navigator.share) {
      navigator.share({
        title: 'Kartu Identitas NRP WhatsappAU',
        text: `NRP: ${currentUser.id} | ${currentUser.name} | ${currentUser.unit}`,
      }).catch(() => {});
    } else {
      handleCopyNrp();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
        darkMode ? 'bg-[#111B21] text-white border border-[#222D34]' : 'bg-white text-gray-900'
      }`}>
        {/* Header */}
        <div className={`px-6 py-4 flex items-center justify-between border-b ${
          darkMode ? 'border-[#222D34] bg-[#202C33]' : 'border-gray-100 bg-gray-50'
        }`}>
          <h2 className="text-lg font-bold text-[#00A884]">Setelan Profil & NRP</h2>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Profile Card */}
          <div className={`flex flex-col items-center p-5 rounded-2xl border text-center ${
            darkMode ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F0F2F5] border-gray-200'
          }`}>
            <img src={currentUser.avatar} alt="" className="w-20 h-20 rounded-full object-cover border-4 border-[#00A884] mb-3 shadow-lg" />
            <h3 className="font-bold text-lg">{currentUser.name}</h3>
            <p className="text-xs text-[#00A884] font-semibold mt-0.5">{currentUser.unit}</p>

            <div className="mt-4 bg-white p-3 rounded-2xl shadow-md">
              <QRCodeSVG value={qrData} size={140} />
            </div>

            <div className="mt-4 flex items-center gap-2 bg-[#111B21] px-4 py-2 rounded-xl border border-[#374248]">
              <span className="text-xs text-gray-400">Nomor NRP:</span>
              <span className="font-mono font-bold text-[#00A884] text-base tracking-wider">{currentUser.id}</span>
            </div>

            <div className="flex items-center gap-3 mt-4 w-full">
              <button
                onClick={handleCopyNrp}
                className="flex-1 py-2.5 bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'NRP Disalin!' : 'Salin NRP'}</span>
              </button>
              <button
                onClick={handleShareCard}
                className="flex-1 py-2.5 bg-gray-700 hover:bg-gray-600 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                <Share2 className="w-4 h-4" />
                <span>Bagikan Kartu</span>
              </button>
            </div>
          </div>

          {/* Menu Options */}
          <div className="space-y-2">
            <div
              onClick={onToggleDarkMode}
              className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
              }`}
            >
              <div className="flex items-center gap-3.5">
                {darkMode ? <Moon className="w-5 h-5 text-[#00A884]" /> : <Sun className="w-5 h-5 text-[#008069]" />}
                <div>
                  <h4 className="text-sm font-semibold">Mode Gelap WhatsApp</h4>
                  <p className="text-xs text-gray-400">Tampilan malam hari (#111B21)</p>
                </div>
              </div>
              <span className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                darkMode ? 'bg-[#00A884] justify-end' : 'bg-gray-300 justify-start'
              }`}>
                <span className="w-4 h-4 rounded-full bg-white shadow-md" />
              </span>
            </div>

            <div className={`flex items-center gap-3.5 p-3.5 rounded-xl ${darkMode ? 'bg-[#202C33]' : 'bg-gray-50'}`}>
              <Lock className="w-5 h-5 text-[#00A884]" />
              <div>
                <h4 className="text-sm font-semibold">Enkripsi End-to-End AES-256-GCM</h4>
                <p className="text-xs text-gray-400">Kunci sesi diamankan menggunakan ECDH P-256</p>
              </div>
            </div>

            <div className={`flex items-center gap-3.5 p-3.5 rounded-xl ${darkMode ? 'bg-[#202C33]' : 'bg-gray-50'}`}>
              <Shield className="w-5 h-5 text-[#00A884]" />
              <div>
                <h4 className="text-sm font-semibold">Swa Bhuwana Paksa • TNI Angkatan Udara</h4>
                <p className="text-xs text-gray-400">Komando Pertahanan Udara Nasional</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
