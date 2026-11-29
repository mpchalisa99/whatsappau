import React from 'react';
import { Message } from '../types';
import { Star, X } from 'lucide-react';

interface StarredMessagesModalProps {
  starredMessages: Message[];
  darkMode: boolean;
  onClose: () => void;
}

export const StarredMessagesModal: React.FC<StarredMessagesModalProps> = ({
  starredMessages,
  darkMode,
  onClose,
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] ${
        darkMode ? 'bg-[#111B21] text-white border border-[#222D34]' : 'bg-white text-gray-900'
      }`}>
        <div className={`px-5 py-4 flex items-center justify-between border-b ${
          darkMode ? 'border-[#222D34] bg-[#202C33]' : 'border-gray-100 bg-gray-50'
        }`}>
          <div className="flex items-center gap-2">
            <Star className="w-5 h-5 text-yellow-500 fill-yellow-500" />
            <h2 className="text-base font-bold">Pesan Berbintang</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {starredMessages.length === 0 ? (
            <div className="text-center py-12 text-gray-400 text-sm">
              <Star className="w-10 h-10 mx-auto text-gray-300 dark:text-gray-700 mb-2" />
              <p>Belum ada pesan berbintang.</p>
              <p className="text-xs mt-1">Ketuk ikon bintang pada pesan penting untuk menyimpannya di sini.</p>
            </div>
          ) : (
            starredMessages.map((msg) => (
              <div
                key={msg.id}
                className={`p-3.5 rounded-xl border ${
                  darkMode ? 'bg-[#202C33] border-[#2A3942]' : 'bg-gray-50 border-gray-200'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-[#00A884]">{msg.senderName}</span>
                  <span className="text-[10px] text-gray-400">{new Date(msg.timestamp).toLocaleDateString()}</span>
                </div>
                <p className="text-sm">{msg.text}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
