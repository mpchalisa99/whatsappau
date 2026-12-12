import React, { useState } from 'react';
import { Chat, UserProfile } from '../types';
import {
  Search,
  Pin,
  Check,
  CheckCheck,
  MessageSquarePlus,
  Lock,
  Image as ImageIcon,
  Mic,
  Paperclip,
  MapPin,
} from 'lucide-react';

interface ChatListTabProps {
  chats: Chat[];
  contacts: UserProfile[];
  activeChatId: string | null;
  typingPeers?: Record<string, boolean>;
  onlinePeers?: Record<string, boolean>;
  onSelectChat: (chatId: string) => void;
  onOpenNewChat: () => void;
  darkMode: boolean;
}

export const ChatListTab: React.FC<ChatListTabProps> = ({
  chats,
  contacts,
  activeChatId,
  typingPeers = {},
  onlinePeers = {},
  onSelectChat,
  onOpenNewChat,
  darkMode,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'favorites' | 'groups'>('all');

  const sortedAndFilteredChats = [...chats]
    .sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return (b.lastMessageTime || 0) - (a.lastMessageTime || 0);
    })
    .filter((chat) => {
      const matchesSearch =
        chat.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (chat.unit && chat.unit.toLowerCase().includes(searchQuery.toLowerCase())) ||
        chat.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (chat.lastMessage && chat.lastMessage.toLowerCase().includes(searchQuery.toLowerCase()));

      if (!matchesSearch) return false;

      if (filter === 'unread') return chat.unreadCount > 0;
      if (filter === 'favorites') return chat.isFavorite;
      if (filter === 'groups') return chat.isGroup;
      return true;
    });

  const formatTime = (timestamp?: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const now = new Date();

    const todayStr = now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    if (date.toDateString() === todayStr) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '.');
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Kemarin';
    }
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yy = String(date.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  };

  const getInitial = (name: string) => {
    return (name || 'P').trim().charAt(0).toUpperCase();
  };

  const renderAttachmentIcon = (type?: string) => {
    if (type === 'image') return <ImageIcon className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />;
    if (type === 'voice') return <Mic className="w-3.5 h-3.5 text-[#00A884] flex-shrink-0" />;
    if (type === 'document') return <Paperclip className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />;
    if (type === 'location') return <MapPin className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />;
    return null;
  };

  return (
    <div className="flex flex-col h-full relative overflow-hidden">
      {/* Search Bar & Filter Chips */}
      <div className={`px-4 pt-2 pb-2 sticky top-0 z-20 ${darkMode ? 'bg-[#111B21]' : 'bg-white'}`}>
        <div
          className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors ${
            darkMode ? 'bg-[#202C33] border-[#222D34] text-gray-200' : 'bg-[#F0F2F5] border-gray-100 text-gray-800'
          }`}
        >
          <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <input
            type="text"
            placeholder="Cari nama, satuan, atau 6 digit NRP..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-transparent text-sm w-full focus:outline-none placeholder-gray-400"
          />
        </div>

        {/* Filter Controls */}
        <div className="flex items-center gap-2 mt-2.5 overflow-x-auto no-scrollbar pb-1">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'unread', label: 'Belum dibaca' },
            { id: 'favorites', label: 'Favorit' },
            { id: 'groups', label: 'Grup' },
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id as 'all' | 'unread' | 'favorites' | 'groups')}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filter === chip.id
                  ? 'bg-[#005C4B] text-white dark:bg-[#00A884]'
                  : darkMode
                  ? 'bg-[#202C33] text-gray-300 hover:bg-[#2A3942]'
                  : 'bg-[#F0F2F5] text-gray-700 hover:bg-gray-200'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {/* Chat List Items */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden divide-y divide-gray-100 dark:divide-[#222D34] pb-20">
        {sortedAndFilteredChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-gray-400 text-sm px-4 text-center">
            <p>Tidak ada percakapan ditemukan.</p>
            <p className="text-xs mt-1">Mulai chat baru dengan menekan tombol di bawah.</p>
          </div>
        ) : (
          sortedAndFilteredChats.map((chat) => {
            const contactMatch = contacts.find((c) => c.id === chat.id);
            const avatarSrc = contactMatch?.avatar || chat.avatar;
            const displayName = contactMatch?.name || chat.name;
            const isOnline = onlinePeers[chat.id] ?? contactMatch?.isOnline ?? chat.isOnline ?? false;
            const isTyping = Boolean(typingPeers[chat.id]);

            return (
              <div
                key={chat.id}
                onClick={() => onSelectChat(chat.id)}
                className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors min-h-[72px] ${
                  activeChatId === chat.id
                    ? darkMode
                      ? 'bg-[#2A3942]'
                      : 'bg-[#F0F2F5]'
                    : darkMode
                    ? 'hover:bg-[#202C33]/50 active:bg-[#202C33]'
                    : 'hover:bg-[#F5F6F6]'
                }`}
              >
                <div className="relative flex-shrink-0">
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt={displayName}
                      className="w-12 h-12 rounded-full object-cover border border-gray-200 dark:border-gray-700"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-lg">
                      {getInitial(displayName)}
                    </div>
                  )}
                  {!chat.isGroup && isOnline && (
                    <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-[#25D366] border-2 border-white dark:border-[#111B21] rounded-full" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-0.5 gap-2">
                    <h3 className={`text-[15px] font-semibold truncate ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                      {displayName}
                      {!chat.isGroup && (
                        <span className="text-[11px] font-mono font-normal text-gray-400 ml-1.5 tabular-nums">
                          ({chat.id})
                        </span>
                      )}
                    </h3>
                    <span
                      className={`text-[11px] flex-shrink-0 tabular-nums ${
                        chat.unreadCount > 0 ? 'text-[#25D366] font-bold' : 'text-gray-400'
                      }`}
                    >
                      {formatTime(chat.lastMessageTime)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 min-w-0 flex-1">
                      {isTyping ? (
                        <p className="text-[13px] font-medium text-[#25D366] truncate">
                          Sedang mengetik...
                        </p>
                      ) : (
                        <>
                          {chat.lastSenderId === 'ME' &&
                            (chat.lastMessageStatus === 'sent' ? (
                              <Check className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                            ) : (
                              <CheckCheck
                                className={`w-3.5 h-3.5 flex-shrink-0 ${
                                  chat.lastMessageStatus === 'read' ? 'text-[#53BDEB]' : 'text-gray-400'
                                }`}
                              />
                            ))}
                          {renderAttachmentIcon(chat.lastMessageType)}
                          <p
                            className={`text-[13px] truncate ${
                              chat.unreadCount > 0
                                ? darkMode
                                  ? 'text-gray-200 font-medium'
                                  : 'text-gray-800 font-medium'
                                : darkMode
                                ? 'text-gray-400'
                                : 'text-gray-600'
                            }`}
                          >
                            {chat.lastMessage || 'Ketuk untuk mulai obrolan terenkripsi'}
                          </p>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {chat.isPinned && <Pin className="w-3.5 h-3.5 text-gray-400 rotate-45" />}
                      {chat.unreadCount > 0 && (
                        <span className="bg-[#25D366] text-[#111B21] text-[11px] font-bold px-1.5 rounded-full min-w-[20px] h-5 flex items-center justify-center tabular-nums">
                          {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Floating Action Button (New Chat) */}
      <button
        type="button"
        onClick={onOpenNewChat}
        className="absolute bottom-12 right-5 w-14 h-14 bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center transition-transform active:scale-95 z-30"
        title="Mulai Chat Baru"
      >
        <MessageSquarePlus className="w-6 h-6" />
      </button>

      {/* Encryption security footer */}
      <div
        className={`py-2 px-4 text-center text-[11px] border-t flex items-center justify-center gap-1.5 ${
          darkMode ? 'bg-[#111B21] border-[#222D34] text-gray-500' : 'bg-gray-50 border-gray-200 text-gray-500'
        }`}
      >
        <Lock className="w-3 h-3 text-[#008069]" />
        <span>Pesan pribadi Anda terenkripsi end-to-end</span>
      </div>
    </div>
  );
};
