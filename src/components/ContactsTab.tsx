import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { UserProfile, Chat } from '../types';
import {
  Search,
  UserPlus,
  QrCode,
  Users,
  Phone,
  Video,
  MessageSquare,
  Lock,
  ChevronDown,
} from 'lucide-react';

interface ContactsTabProps {
  contacts: UserProfile[];
  onlinePeers?: Record<string, boolean>;
  externalSearchQuery?: string;
  darkMode: boolean;
  onSelectContactChat: (contact: UserProfile) => void;
  onStartCall: (peerId: string, name: string, type: 'voice' | 'video') => void;
  onOpenNewChatMode: (mode: 'add' | 'scan' | 'group') => void;
  chats?: Chat[];
}

const PAGE_SIZE = 50;

export const ContactsTab: React.FC<ContactsTabProps> = ({
  contacts,
  onlinePeers = {},
  externalSearchQuery = '',
  darkMode,
  onSelectContactChat,
  onStartCall,
  onOpenNewChatMode,
}) => {
  // Real-time input query for instant UI typing
  const [searchQuery, setSearchQuery] = useState('');
  // 200ms debounced query for heavy filtering across ~4,200 prajurit
  const [debouncedQuery, setDebouncedQuery] = useState('');
  // Pagination limit: initially 50 contacts
  const [displayLimit, setDisplayLimit] = useState(PAGE_SIZE);

  // Debounce search input by 200ms
  useEffect(() => {
    if (!searchQuery) {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const effectiveQuery = (externalSearchQuery || debouncedQuery).toLowerCase().trim();

  // Reset pagination limit to 50 whenever search query changes
  useEffect(() => {
    setDisplayLimit(PAGE_SIZE);
  }, [effectiveQuery]);

  // Full-dataset search across all ~4,200 contacts with useMemo
  const filteredContacts = useMemo(() => {
    const q = effectiveQuery;
    if (!q) {
      return contacts;
    }

    return contacts.filter((c) => {
      const name = ((c.name && String(c.name).trim()) || `Prajurit (${c.id})`).toLowerCase();
      const id = String(c.id || '').trim().toLowerCase();
      const unit = String(c.unit || '').trim().toLowerCase();
      const rank = String(c.rank || '').trim().toLowerCase();
      return (
        name.includes(q) ||
        id.includes(q) ||
        unit.includes(q) ||
        rank.includes(q)
      );
    });
  }, [contacts, effectiveQuery]);

  // Render only up to displayLimit to keep DOM lightweight & fast
  const visibleContacts = useMemo(() => {
    return filteredContacts.slice(0, displayLimit);
  }, [filteredContacts, displayLimit]);

  const hasMore = displayLimit < filteredContacts.length;

  const handleLoadMore = useCallback(() => {
    setDisplayLimit((prev) => Math.min(prev + PAGE_SIZE, filteredContacts.length));
  }, [filteredContacts.length]);

  // Auto-load next 50 contacts when scrolling near the bottom (<250px)
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (!hasMore) return;
    const target = e.currentTarget;
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    if (distanceToBottom < 250) {
      handleLoadMore();
    }
  };

  const getInitial = (name?: string) => {
    const clean = (name || 'P').trim();
    return (clean.charAt(0) || 'P').toUpperCase();
  };

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* Search Bar */}
      <div className={`px-4 pt-2 pb-2.5 sticky top-0 z-20 ${darkMode ? 'bg-[#111B21]' : 'bg-white'}`}>
        <div
          className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors ${
            darkMode
              ? 'bg-[#202C33] border-[#222D34] text-gray-200'
              : 'bg-[#F0F2F5] border-gray-100 text-gray-800'
          }`}
        >
          <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <input
            type="text"
            placeholder="Cari nama, satuan, atau NRP kontak..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-transparent text-sm w-full focus:outline-none placeholder-gray-400"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setDebouncedQuery('');
              }}
              className="text-gray-400 hover:text-gray-200 text-xs px-1"
              title="Hapus pencarian"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Content with auto-load on scroll */}
      <div
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden pb-28"
      >
        {/* Quick Contact Actions */}
        <div className="px-3 pb-3 space-y-1">
          <button
            type="button"
            onClick={() => onOpenNewChatMode('add')}
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl transition-colors text-left min-h-[56px] ${
              darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
            }`}
          >
            <div className="w-11 h-11 rounded-full bg-[#00A884] text-white flex items-center justify-center shadow-sm flex-shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className={`text-[15px] font-semibold ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                Tambah Kontak NRP Baru
              </h3>
              <p className="text-xs text-gray-400 truncate">Masukkan 6 digit NRP rekan prajurit</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenNewChatMode('scan')}
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl transition-colors text-left min-h-[56px] ${
              darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
            }`}
          >
            <div className="w-11 h-11 rounded-full bg-[#005C4B] text-[#25D366] border border-[#00A884]/30 flex items-center justify-center flex-shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className={`text-[15px] font-semibold ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                Scan QR NRP Prajurit
              </h3>
              <p className="text-xs text-gray-400 truncate">Pindai kartu identitas QR rekan secara instan</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenNewChatMode('group')}
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl transition-colors text-left min-h-[56px] ${
              darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
            }`}
          >
            <div className="w-11 h-11 rounded-full bg-[#202C33] text-[#00A884] border border-[#374248] flex items-center justify-center flex-shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className={`text-[15px] font-semibold ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                Grup Satuan Baru
              </h3>
              <p className="text-xs text-gray-400 truncate">Buat ruang komunikasi taktis multi-NRP</p>
            </div>
          </button>
        </div>

        {/* Section Header */}
        <div
          className={`px-4 py-2 border-y text-xs font-semibold tracking-wide flex items-center justify-between ${
            darkMode
              ? 'bg-[#0B141A]/60 border-[#222D34] text-gray-400'
              : 'bg-gray-50 border-gray-100 text-gray-500'
          }`}
        >
          <span>Direktori &amp; Kontak WhatsappAU ({filteredContacts.length})</span>
          {hasMore && (
            <span className="text-[11px] font-normal text-gray-400 tabular-nums">
              Menampilkan {visibleContacts.length} dari {filteredContacts.length}
            </span>
          )}
        </div>

        {/* Contacts List */}
        {filteredContacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-6 text-center text-gray-400">
            <Users className="w-11 h-11 text-gray-600 mb-3" />
            <p className="text-sm font-medium text-gray-300">
              {searchQuery || debouncedQuery
                ? 'NRP, nama, atau satuan tidak ditemukan'
                : 'Memuat direktori NRP terdaftar...'}
            </p>
            <p className="text-xs mt-1 text-gray-500">
              Semua pengguna NRP terdaftar muncul otomatis atau tambahkan rekan via NRP / QR Code.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-[#222D34]">
            {visibleContacts.map((c) => {
              const isOnline = onlinePeers[c.id] ?? c.isOnline ?? false;
              const displayName = (c.name && c.name.trim()) || `Prajurit (${c.id})`;
              return (
                <div
                  key={c.id}
                  style={{ contentVisibility: 'auto', containIntrinsicSize: '0 72px' }}
                  onClick={() => onSelectContactChat(c)}
                  className={`flex items-center justify-between gap-2 px-4 py-3 cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]/60 active:bg-[#202C33]' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="relative flex-shrink-0">
                      {c.avatar ? (
                        <img
                          src={c.avatar}
                          alt={displayName}
                          loading="lazy"
                          className="w-12 h-12 rounded-full object-cover border border-gray-700"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-lg">
                          {getInitial(displayName)}
                        </div>
                      )}
                      <span
                        className={`absolute bottom-0 right-0 w-3.5 h-3.5 border-2 border-white dark:border-[#111B21] rounded-full ${
                          isOnline ? 'bg-[#25D366]' : 'bg-gray-500'
                        }`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <h4
                          className={`text-[15px] font-semibold truncate ${
                            darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'
                          }`}
                        >
                          {displayName}
                        </h4>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold flex-shrink-0 ${
                            isOnline ? 'text-[#25D366]' : 'text-gray-400'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isOnline ? 'bg-[#25D366]' : 'bg-gray-500'
                            }`}
                          />
                          {isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-0.5 truncate">
                        <span className="font-mono tabular-nums text-[#00A884]">NRP {c.id}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{c.unit || c.rank || 'TNI AU'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Quick Call & Chat Actions */}
                  <div className="flex items-center gap-0.5 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => onSelectContactChat(c)}
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] transition-colors ${
                        darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
                      }`}
                      title="Kirim Pesan"
                    >
                      <MessageSquare className="w-[17px] h-[17px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(c.id, displayName, 'voice')}
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] transition-colors ${
                        darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
                      }`}
                      title="Panggilan Suara"
                    >
                      <Phone className="w-[17px] h-[17px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(c.id, displayName, 'video')}
                      className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] transition-colors ${
                        darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
                      }`}
                      title="Panggilan Video"
                    >
                      <Video className="w-[17px] h-[17px]" />
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Load More Button (+50) */}
            {hasMore && (
              <div className="p-4 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 border shadow-xs active:scale-[0.99] ${
                    darkMode
                      ? 'bg-[#202C33] hover:bg-[#2A3942] text-[#00A884] border-[#374248]'
                      : 'bg-gray-50 hover:bg-gray-100 text-[#008069] border-gray-200'
                  }`}
                >
                  <ChevronDown className="w-4 h-4" />
                  <span>Tampilkan lebih banyak (+50)</span>
                  <span className="text-[10px] text-gray-400 tabular-nums">
                    ({visibleContacts.length} dari {filteredContacts.length})
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating Add Contact Button */}
      <button
        type="button"
        onClick={() => onOpenNewChatMode('add')}
        className="absolute bottom-20 right-4 w-[52px] h-[52px] bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center transition-transform active:scale-95 z-30"
        title="Tambah Kontak NRP"
      >
        <UserPlus className="w-6 h-6" />
      </button>

      {/* Footer note */}
      <div
        className={`py-2 px-4 text-center text-[11px] border-t flex items-center justify-center gap-1.5 ${
          darkMode ? 'bg-[#111B21] border-[#222D34] text-gray-500' : 'bg-gray-50 border-gray-200 text-gray-500'
        }`}
      >
        <Lock className="w-3 h-3 text-[#008069]" />
        <span>Direktori P2P tersimpan lokal &amp; terenkripsi</span>
      </div>
    </div>
  );
};
