import React, { useState, useRef, useEffect } from 'react';
import { Camera, Search, MoreVertical, QrCode, Star, Settings as SettingsIcon, Users, Shield, RotateCw } from 'lucide-react';

interface HeaderProps {
  darkMode: boolean;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  onResetConnection?: () => void;
  onOpenSearch: () => void;
  onOpenNewGroup: () => void;
  onOpenLinkedDevices: () => void;
  onOpenStarred: () => void;
  onOpenSettings: () => void;
  onOpenCamera: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  darkMode,
  connectionStatus,
  onResetConnection,
  onOpenSearch,
  onOpenNewGroup,
  onOpenLinkedDevices,
  onOpenStarred,
  onOpenSettings,
  onOpenCamera,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getStatusColor = () => {
    if (connectionStatus === 'connected') return 'bg-green-500';
    if (connectionStatus === 'connecting') return 'bg-yellow-500 animate-pulse';
    return 'bg-red-500';
  };

  return (
    <header
      style={{ paddingTop: 'max(env(safe-area-inset-top), 24px)' }}
      className={`sticky top-0 z-30 flex items-center justify-between px-4 pb-3 shadow-md transition-colors ${
        darkMode ? 'bg-[#111B21] text-[#E9EDEF]' : 'bg-[#FFFFFF] text-[#111B21]'
      }`}
    >
      <div className="flex items-center gap-2">
        <div className="relative flex items-center">
          <h1 className="text-xl font-bold tracking-tight text-[#008069] flex items-center">
            WhatsappAU
          </h1>
          <span
            className={`w-2.5 h-2.5 rounded-full ${getStatusColor()} absolute -top-1 -right-2.5 shadow`}
            title={`Status P2P: ${connectionStatus}`}
          />
        </div>

        <button
          onClick={onResetConnection}
          className="p-1 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-400 hover:text-[#008069] ml-1"
          title="Sinkronisasi / Reset Koneksi P2P"
        >
          <RotateCw className={`w-3.5 h-3.5 ${connectionStatus === 'connecting' ? 'animate-spin text-yellow-500' : ''}`} />
        </button>

        <span className="text-[10px] bg-[#008069]/10 text-[#008069] font-semibold px-1.5 py-0.5 rounded border border-[#008069]/20 hidden sm:inline-block ml-1">
          TNI AU E2EE
        </span>
      </div>

      <div className="flex items-center gap-4 relative">
        <button
          onClick={onOpenCamera}
          className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300"
          title="Kamera Cepat"
        >
          <Camera className="w-5 h-5" />
        </button>
        <button
          onClick={onOpenSearch}
          className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300"
          title="Cari"
        >
          <Search className="w-5 h-5" />
        </button>
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300"
            title="Menu Lainnya"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {menuOpen && (
            <div className={`absolute right-0 mt-2 w-56 rounded-lg shadow-xl py-2 z-50 border transition-all ${
              darkMode ? 'bg-[#233138] border-[#374248] text-gray-200' : 'bg-white border-gray-100 text-gray-800'
            }`}>
              <button
                onClick={() => { setMenuOpen(false); onOpenNewGroup(); }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <Users className="w-4 h-4 text-[#008069]" />
                <span>Grup Baru (Satuan)</span>
              </button>
              <button
                onClick={() => { setMenuOpen(false); onOpenLinkedDevices(); }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <QrCode className="w-4 h-4 text-[#008069]" />
                <span>Perangkat Tertaut (QR)</span>
              </button>
              <button
                onClick={() => { setMenuOpen(false); onOpenStarred(); }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <Star className="w-4 h-4 text-[#008069]" />
                <span>Pesan Berbintang</span>
              </button>
              <button
                onClick={() => { setMenuOpen(false); onOpenSettings(); }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm border-t border-gray-200 dark:border-gray-700 mt-1 pt-2"
              >
                <SettingsIcon className="w-4 h-4 text-[#008069]" />
                <span>Setelan Militer</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
