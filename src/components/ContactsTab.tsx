import React, { useState, useEffect, useMemo, useDeferredValue, useCallback } from 'react';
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

const PAGE_SIZE = 30;

interface ContactRowProps {
  contact: UserProfile;
  displayName: string;
  nrp: string;
  isOnline: boolean;
  darkMode: boolean;
  onSelectChat: (contact: UserProfile) => void;
  onStartCall: (peerId: string, name: string, type: 'voice' | 'video') => void;
  getInitial: (name: string) => string;
}

// Lightweight contact row wrapped with React.memo, no heavy animations or backdrop-blur
const ContactRow = React.memo<ContactRowProps>(({
  contact,
  displayName,
  nrp,
  isOnline,
  darkMode,
  onSelectChat,
  onStartCall,
  getInitial,
}) => {
  return (
    <div
      onClick={() => onSelectChat(contact)}
      className={`flex items-center justify-between gap-2 px-4 py-3 cursor-pointer ${
        darkMode ? 'hover:bg-[#202C33]/60 active:bg-[#202C33]' : 'hover:bg-gray-50'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div className="relative flex-shrink-0">
          {contact.avatar ? (
            <img
              src={contact.avatar}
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
            <span className="font-mono tabular-nums text-[#00A884]">NRP {nrp}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{contact.unit || contact.rank || 'TNI AU'}</span>
          </div>
        </div>
      </div>

      {/* Action buttons without transition-all or backdrop-blur */}
      <div className="flex items-center gap-0.5 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => onSelectChat(contact)}
          className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] ${
            darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
          }`}
          title="Kirim Pesan"
        >
          <MessageSquare className="w-[17px] h-[17px]" />
        </button>
        <button
          type="button"
          onClick={() => onStartCall(contact.id, displayName, 'voice')}
          className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] ${
            darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
          }`}
          title="Panggilan Suara"
        >
          <Phone className="w-[17px] h-[17px]" />
        </button>
        <button
          type="button"
          onClick={() => onStartCall(contact.id, displayName, 'video')}
          className={`w-9 h-9 rounded-full flex items-center justify-center text-[#00A884] ${
            darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
          }`}
          title="Panggilan Video"
        >
          <Video className="w-[17px] h-[17px]" />
        </button>
      </div>
    </div>
  );
});
ContactRow.displayName = 'ContactRow';

export const ContactsTab: React.FC<ContactsTabProps> = ({
  contacts,
  onlinePeers = {},
  externalSearchQuery = '',
  darkMode,
  onSelectContactChat,
  onStartCall,
  onOpenNewChatMode,
}) => {
  // 1. Separate search input state (instant 60fps typing)
  const [searchInput, setSearchInput] = useState('');
  // Deferred search value using React 19 useDeferredValue
  const deferredSearch = useDeferredValue(searchInput);

  // 2. Pre-index searchKey once per contacts array change
  const indexedContacts = useMemo(() => {
    return contacts.map((c) => {
      const nrp = (c.nrp || c.id || '').trim();
      const name = (c.name && c.name.trim()) || `Prajurit (${nrp})`;
      const unit = (c.unit || 'TNI AU').trim();
      const rank = (c.rank || '').trim();
      const searchKey = c.searchKey || `${name} ${nrp} ${unit} ${rank}`.toLowerCase();
      return {
        contact: c,
        searchKey,
        displayName: name,
        nrp,
      };
    });
  }, [contacts]);

  // Combined effective query
  const effectiveQuery = useMemo(() => {
    const raw = externalSearchQuery || deferredSearch;
    return raw.toLowerCase().trim();
  }, [externalSearchQuery, deferredSearch]);

  // 3. Paginated slice limit: starts at exactly 30 contacts
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Reset limit to 30 whenever search query changes
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [effectiveQuery]);

  // Filter against pre-indexed searchKey
  const filteredItems = useMemo(() => {
    const q = effectiveQuery;
    if (!q) {
      return indexedContacts;
    }
    return indexedContacts.filter((item) => item.searchKey.includes(q));
  }, [indexedContacts, effectiveQuery]);

  // CRITICAL: Always slice to visibleLimit (max 30 initially) both when searching and when empty!
  const visibleItems = useMemo(() => {
    return filteredItems.slice(0, visibleLimit);
  }, [filteredItems, visibleLimit]);

  const hasMore = visibleLimit < filteredItems.length;

  const handleLoadMore = useCallback(() => {
    setVisibleLimit((prev) => Math.min(prev + PAGE_SIZE, filteredItems.length));
  }, [filteredItems.length]);

  const getInitial = useCallback((name: string) => {
    const clean = (name || 'P').trim();
    return (clean.charAt(0) || 'P').toUpperCase();
  }, []);

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* Search Bar */}
      <div className={`px-4 pt-2 pb-2.5 sticky top-0 z-20 ${darkMode ? 'bg-[#111B21]' : 'bg-white'}`}>
        <div
          className={`flex items-center gap-2 px-3 py-2 rounded-xl border ${
            darkMode
              ? 'bg-[#202C33] border-[#222D34] text-gray-200'
              : 'bg-[#F0F2F5] border-gray-100 text-gray-800'
          }`}
        >
          <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <input
            type="text"
            placeholder="Cari nama, satuan, atau NRP kontak..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="bg-transparent text-sm w-full focus:outline-none placeholder-gray-400"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              className="text-gray-400 hover:text-gray-200 text-xs px-1 cursor-pointer"
              title="Hapus pencarian"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden pb-28">
        {/* Quick Contact Actions */}
        <div className="px-3 pb-3 space-y-1">
          <button
            type="button"
            onClick={() => onOpenNewChatMode('add')}
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl text-left min-h-[56px] cursor-pointer ${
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
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl text-left min-h-[56px] cursor-pointer ${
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
            className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl text-left min-h-[56px] cursor-pointer ${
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
          <span>Direktori &amp; Kontak WhatsappAU ({filteredItems.length})</span>
          {hasMore && (
            <span className="text-[11px] font-normal text-gray-400 tabular-nums">
              Menampilkan {visibleItems.length} dari {filteredItems.length}
            </span>
          )}
        </div>

        {/* Contacts List */}
        {filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-6 text-center text-gray-400">
            <Users className="w-11 h-11 text-gray-600 mb-3" />
            <p className="text-sm font-medium text-gray-300">
              {searchInput
                ? 'NRP, nama, atau satuan tidak ditemukan'
                : 'Memuat direktori NRP terdaftar...'}
            </p>
            <p className="text-xs mt-1 text-gray-500">
              Semua pengguna NRP terdaftar muncul otomatis atau tambahkan rekan via NRP / QR Code.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-[#222D34]">
            {visibleItems.map((item) => {
              const contactNrp = item.contact.nrp || item.contact.id || item.nrp;
              const isOnline = onlinePeers[contactNrp] ?? item.contact.isOnline ?? false;
              return (
                <ContactRow
                  key={contactNrp}
                  contact={item.contact}
                  displayName={item.displayName}
                  nrp={item.nrp}
                  isOnline={isOnline}
                  darkMode={darkMode}
                  onSelectChat={onSelectContactChat}
                  onStartCall={onStartCall}
                  getInitial={getInitial}
                />
              );
            })}

            {/* Load More Button (+30) */}
            {hasMore && (
              <div className="p-4 flex flex-col items-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border cursor-pointer ${
                    darkMode
                      ? 'bg-[#202C33] hover:bg-[#2A3942] text-[#00A884] border-[#374248]'
                      : 'bg-gray-50 hover:bg-gray-100 text-[#008069] border-gray-200'
                  }`}
                >
                  <ChevronDown className="w-4 h-4" />
                  <span>Tampilkan lebih banyak (+30)</span>
                  <span className="text-[10px] text-gray-400 tabular-nums">
                    ({visibleItems.length} dari {filteredItems.length})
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
        className="absolute bottom-20 right-4 w-[52px] h-[52px] bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center cursor-pointer z-30"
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
