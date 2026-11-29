import React, { useState } from 'react';
import { Chat, UserProfile } from '../types';
import { Search, Pin, CheckCheck, MessageSquarePlus, Lock } from 'lucide-react';

interface ChatListTabProps {
  chats: Chat[];
  contacts: UserProfile[];
  activeChatId: string | null;
  onSelectChat: (chatId: string) => void;
  onOpenNewChat: () => void;
  darkMode: boolean;
}

export const ChatListTab: React.FC<ChatListTabProps> = ({
  chats,
  activeChatId,
  onSelectChat,
  onOpenNewChat,
  darkMode,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'favorites' | 'groups'>('all');

  const filteredChats = chats.filter((chat) => {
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
    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
  };

  return (
    <div className="flex flex-col h-full relative">
      {/* Search Bar & Filter Chips */}
      <div className={`px-4 pt-2 pb-2 sticky top-0 z-20 ${darkMode ? 'bg-[#111B21]' : 'bg-white'}`}>
        <div className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors ${
          darkMode ? 'bg-[#202C33] border-[#222D34] text-gray-200' : 'bg-[#F0F2F5] border-gray-100 text-gray-800'
        }`}>
          <Search className="w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Cari nama, satuan, atau 6 digit NRP..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-transparent text-sm w-full focus:outline-none placeholder-gray-400"
          />
        </div>

        {/* Filter Chips */}
        <div className="flex items-center gap-2 mt-2.5 overflow-x-auto no-scrollbar pb-1">
          {[
            { id: 'all', label: 'Semua' },
            { id: 'unread', label: 'Belum dibaca' },
            { id: 'favorites', label: 'Favorit' },
            { id: 'groups', label: 'Grup' },
          ].map((chip) => (
            <button
              key={chip.id}
              onClick={() => setFilter(chip.id as any)}
              className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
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
      <div className="flex-1 overflow-y-auto divide-y divide-gray-100 dark:divide-[#222D34]">
        {filteredChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-gray-400 text-sm px-4 text-center">
            <p>Tidak ada percakapan ditemukan.</p>
            <p className="text-xs mt-1">Mulai chat baru dengan menekan tombol di bawah.</p>
          </div>
        ) : (
          filteredChats.map((chat) => (
            <div
              key={chat.id}
              onClick={() => onSelectChat(chat.id)}
              className={`flex items-center gap-3 px-4 py-3 cursor-pointer transition-colors ${
                activeChatId === chat.id
                  ? darkMode ? 'bg-[#2A3942]' : 'bg-[#F0F2F5]'
                  : darkMode ? 'hover:bg-[#202C33]/50' : 'hover:bg-[#F5F6F6]'
              }`}
            >
              <div className="relative flex-shrink-0">
                <img
                  src={chat.avatar}
                  alt={chat.name}
                  className="w-12 h-12 rounded-full object-cover border border-gray-200 dark:border-gray-700"
                />
                {!chat.isGroup && (
                  <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-green-500 border-2 border-white dark:border-[#111B21] rounded-full" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between mb-0.5">
                  <h3 className={`text-sm font-semibold truncate ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
                    {chat.name}
                  </h3>
                  <span className={`text-[11px] flex-shrink-0 ${
                    chat.unreadCount > 0 ? 'text-[#00A884] font-bold' : 'text-gray-400'
                  }`}>
                    {formatTime(chat.lastMessageTime)}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <p className={`text-xs truncate pr-2 ${darkMode ? 'text-gray-400' : 'text-gray-600'}`}>
                    {chat.lastMessage || 'Ketuk untuk mulai obrolan terenkripsi'}
                  </p>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    {chat.isPinned && <Pin className="w-3.5 h-3.5 text-gray-400 rotate-45" />}
                    {chat.unreadCount > 0 && (
                      <span className="bg-[#00A884] text-white text-[11px] font-bold px-1.5 py-0.2 rounded-full min-w-5 text-center">
                        {chat.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-[10px] text-[#008069] dark:text-[#00A884] font-medium mt-0.5 flex items-center gap-2">
                  <span>NRP: {chat.id}</span>
                  {chat.unit && <span>• {chat.unit}</span>}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Floating Action Button (New Chat) */}
      <button
        onClick={onOpenNewChat}
        className="absolute bottom-6 right-6 w-14 h-14 bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center transition-transform hover:scale-105 z-30"
        title="Mulai Chat Baru"
      >
        <MessageSquarePlus className="w-6 h-6" />
      </button>

      {/* Encryption security footer */}
      <div className={`py-2 px-4 text-center text-[11px] border-t flex items-center justify-center gap-1.5 ${
        darkMode ? 'bg-[#111B21] border-[#222D34] text-gray-500' : 'bg-gray-50 border-gray-200 text-gray-500'
      }`}>
        <Lock className="w-3 h-3 text-[#008069]" />
        <span>Pesan pribadi Anda terenkripsi end-to-end</span>
      </div>
    </div>
  );
};
