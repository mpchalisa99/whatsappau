import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  Search,
  MoreVertical,
  QrCode,
  Star,
  Settings as SettingsIcon,
  Users,
  RotateCw,
  CircleDot,
  ArrowLeft,
  X,
  Moon,
  LogOut,
} from 'lucide-react';
interface HeaderProps {
  darkMode: boolean;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  autoDimStandbyEnabled?: boolean;
  onToggleAutoDimStandby?: () => void;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  onResetConnection?: () => void;
  onOpenNewGroup: () => void;
  onOpenLinkedDevices: () => void;
  onOpenStarred: () => void;
  onOpenSettings: () => void;
  onOpenStatus: () => void;
  onLogout?: () => void;
  hasUnreadStatus?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  darkMode,
  connectionStatus,
  autoDimStandbyEnabled = true,
  onToggleAutoDimStandby,
  searchQuery = '',
  onSearchChange,
  onResetConnection,
  onOpenNewGroup,
  onOpenLinkedDevices,
  onOpenStarred,
  onOpenSettings,
  onOpenStatus,
  onLogout,
  hasUnreadStatus = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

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
    if (connectionStatus === 'connected') return 'bg-[#25D366]';
    if (connectionStatus === 'connecting') return 'bg-amber-400 animate-pulse';
    return 'bg-red-500';
  };

  const openSearch = () => {
    setSearchOpen(true);
    setTimeout(() => searchInputRef.current?.focus(), 40);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    onSearchChange?.('');
  };

  if (searchOpen) {
    return (
      <header
        className={`sticky top-0 z-30 flex items-center gap-2 px-3 pt-2.5 pb-2.5 shadow-md transition-colors shrink-0 ${
          darkMode ? 'bg-[#111B21] text-[#E9EDEF] border-b border-[#222D34]' : 'bg-[#FFFFFF] text-[#111B21] border-b border-gray-200'
        }`}
      >
        <button
          type="button"
          onClick={closeSearch}
          className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800"
          title="Tutup Pencarian"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange?.(e.target.value)}
          placeholder="Cari nama, NRP, pesan, atau kontak..."
          className="flex-1 bg-transparent text-sm py-2 focus:outline-none placeholder-gray-400"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange?.('')}
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-gray-400 hover:text-white"
            title="Bersihkan"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </header>
    );
  }

  return (
    <header
      className={`sticky top-0 z-30 flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-2.5 shadow-md transition-colors shrink-0 ${
        darkMode ? 'bg-[#111B21] text-[#E9EDEF]' : 'bg-[#FFFFFF] text-[#111B21]'
      }`}
    >
      <div className="flex items-center gap-2.5 shrink-0 select-none">
        <h1 className="text-xl font-bold tracking-tight text-[#00A884] whitespace-nowrap">
          WhatsappAU
        </h1>
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${getStatusColor()} shadow-sm`}
          title={
            connectionStatus === 'connected'
              ? 'Terhubung (Online)'
              : connectionStatus === 'connecting'
              ? 'Menyambungkan...'
              : 'Terputus'
          }
        />
      </div>

      <div className="flex items-center gap-0.5 relative shrink-0">
        <button
          type="button"
          onClick={onResetConnection}
          className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300 hover:text-[#00A884] shrink-0"
          title="Sinkronisasi / Perbarui Koneksi"
        >
          <RotateCw className={`w-5 h-5 ${connectionStatus === 'connecting' ? 'animate-spin text-amber-400' : ''}`} />
        </button>

        <button
          type="button"
          onClick={onOpenStatus}
          className="relative w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300 shrink-0"
          title="Status / Pembaruan"
        >
          <Camera className="w-5 h-5" />
          {hasUnreadStatus && (
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#25D366]" />
          )}
        </button>

        <button
          type="button"
          onClick={openSearch}
          className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300 shrink-0"
          title="Cari"
        >
          <Search className="w-5 h-5" />
        </button>

        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-600 dark:text-gray-300"
            title="Menu Lainnya"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {menuOpen && (
            <div
              className={`absolute right-0 mt-2 w-56 max-w-[calc(100vw-24px)] rounded-xl shadow-2xl py-1.5 z-50 border transition-all ${
                darkMode ? 'bg-[#233138] border-[#374248] text-gray-200' : 'bg-white border-gray-100 text-gray-800'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenStatus();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <CircleDot className="w-4 h-4 text-[#00A884]" />
                <span>Status &amp; Pembaruan</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenNewGroup();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <Users className="w-4 h-4 text-[#00A884]" />
                <span>Grup Baru (Satuan)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenLinkedDevices();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <QrCode className="w-4 h-4 text-[#00A884]" />
                <span>Perangkat Tertaut</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenStarred();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm"
              >
                <Star className="w-4 h-4 text-[#00A884]" />
                <span>Pesan Berbintang</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleAutoDimStandby?.();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center justify-between text-sm"
              >
                <div className="flex items-center gap-3">
                  <Moon className={`w-4 h-4 ${autoDimStandbyEnabled ? 'text-[#00A884]' : 'text-gray-400'}`} />
                  <span>Standby Always-On (2 mnt)</span>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    autoDimStandbyEnabled
                      ? 'bg-[#00A884]/20 text-[#00A884]'
                      : 'bg-gray-500/20 text-gray-400'
                  }`}
                >
                  {autoDimStandbyEnabled ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSettings();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm border-t border-gray-200 dark:border-gray-700 mt-1 pt-2.5"
              >
                <SettingsIcon className="w-4 h-4 text-[#00A884]" />
                <span>Setelan</span>
              </button>
              {onLogout && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-red-500/10 text-red-400 flex items-center gap-3 text-sm"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Keluar / Logout</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
