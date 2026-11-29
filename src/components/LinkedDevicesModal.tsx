import React from 'react';
import { X, QrCode, Laptop, Shield, Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface LinkedDevicesModalProps {
  userId: string;
  darkMode: boolean;
  onClose: () => void;
}

export const LinkedDevicesModal: React.FC<LinkedDevicesModalProps> = ({
  userId,
  darkMode,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col ${
        darkMode ? 'bg-[#111B21] text-white border border-[#222D34]' : 'bg-white text-gray-900'
      }`}>
        <div className={`px-5 py-4 flex items-center justify-between border-b ${
          darkMode ? 'border-[#222D34] bg-[#202C33]' : 'border-gray-100 bg-gray-50'
        }`}>
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#00A884]" />
            <h2 className="text-base font-bold">Perangkat Tertaut (TNI AU)</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 flex flex-col items-center text-center space-y-4">
          <p className="text-xs text-gray-400">
            Gunakan perangkat komando utama untuk memindai QR Code di bawah guna menghubungkan sesi terminal atau tablet lapangan.
          </p>

          <div className="bg-white p-4 rounded-2xl shadow-xl border border-gray-200">
            <QRCodeSVG value={`whatsappau-device-link-${userId}`} size={180} />
          </div>

          <div className="w-full text-left space-y-2 border-t pt-4 border-gray-200 dark:border-[#222D34]">
            <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-[#202C33]">
              <Laptop className="w-5 h-5 text-[#00A884]" />
              <div className="flex-1 min-w-0">
                <h4 className="text-sm font-semibold">Terminal Markas Komando</h4>
                <p className="text-xs text-gray-400">Terakhir aktif: Hari ini pukul 08:30</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
