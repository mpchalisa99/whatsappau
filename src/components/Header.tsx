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
} from 'lucide-react';
import { supabaseSignaling } from '../utils/supabaseClient';

interface HeaderProps {
  darkMode: boolean;
  connectionStatus: 'connected' | 'connecting' | 'disconnected';
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  onResetConnection?: () => void;
  onOpenNewGroup: () => void;
  onOpenLinkedDevices: () => void;
  onOpenStarred: () => void;
  onOpenSettings: () => void;
  onOpenStatus: () => void;
  hasUnreadStatus?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  darkMode,
  connectionStatus,
  searchQuery = '',
  onSearchChange,
  onResetConnection,
  onOpenNewGroup,
  onOpenLinkedDevices,
  onOpenStarred,
  onOpenSettings,
  onOpenStatus,
  hasUnreadStatus = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [sbOk, setSbOk] = useState(() => supabaseSignaling.getIsSubscribed());
  const [sbDetail, setSbDetail] = useState(() => supabaseSignaling.getLastChannelState());
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsub = supabaseSignaling.subscribeStatus((isOk, rawStatus) => {
      setSbOk(isOk);
      setSbDetail(rawStatus);
    });
    return () => {
      unsub();
    };
  }, []);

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
      <div className="flex items-center gap-2 min-w-0">
        <h1 className="text-xl font-bold tracking-tight text-[#00A884] truncate">
          WhatsappAU
        </h1>
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${getStatusColor()} shadow`}
          title={`Status P2P: ${connectionStatus}`}
        />
        <span
          className={`text-[10px] font-mono font-bold tracking-tight shrink-0 px-1.5 py-0.5 rounded border ${
            sbOk
              ? darkMode
                ? 'text-[#25D366] bg-[#00A884]/15 border-[#00A884]/35'
                : 'text-emerald-700 bg-emerald-50 border-emerald-300'
              : darkMode
              ? 'text-red-400 bg-red-500/15 border-red-400/35'
              : 'text-red-600 bg-red-50 border-red-300'
          }`}
          title={`Supabase channel waau_signaling: ${sbDetail}`}
        >
          {sbOk ? 'SB: OK' : 'SB: ERR'}
        </span>
        <button
          type="button"
          onClick={onResetConnection}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-400 hover:text-[#00A884] shrink-0"
          title="Sinkronisasi / Reset Koneksi P2P"
        >
          <RotateCw className={`w-4 h-4 ${connectionStatus === 'connecting' ? 'animate-spin text-amber-400' : ''}`} />
        </button>
      </div>

      <div className="flex items-center gap-0.5 relative shrink-0">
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
                  setMenuOpen(false);
                  onOpenSettings();
                }}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-100 dark:hover:bg-[#182229] flex items-center gap-3 text-sm border-t border-gray-200 dark:border-gray-700 mt-1 pt-2.5"
              >
                <SettingsIcon className="w-4 h-4 text-[#00A884]" />
                <span>Setelan</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
