import React, { useState, useRef, useEffect } from 'react';
import { Chat, Message, UserProfile } from '../types';
import {
  ArrowLeft,
  Video,
  Phone,
  Paperclip,
  Smile,
  Mic,
  Send,
  Lock,
  Check,
  CheckCheck,
  FileText,
  Camera as CameraIcon,
  Image as ImageIcon,
  MapPin,
  User as UserIcon,
  Star,
  CornerUpLeft,
  Trash2,
  Share2
} from 'lucide-react';

interface ChatRoomProps {
  chat: Chat;
  messages: Message[];
  currentUser: UserProfile;
  darkMode: boolean;
  onBack: () => void;
  onSendMessage: (text: string, type?: any, extra?: any) => void;
  onStartCall: (type: 'voice' | 'video') => void;
  onToggleStarMessage: (msgId: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onAddReaction: (msgId: string, emoji: string) => void;
}

export const ChatRoom: React.FC<ChatRoomProps> = ({
  chat,
  messages,
  currentUser,
  darkMode,
  onBack,
  onSendMessage,
  onStartCall,
  onToggleStarMessage,
  onDeleteMessage,
  onAddReaction,
}) => {
  const [inputText, setInputText] = useState('');
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: string; senderName: string; text: string } | null>(null);
  const [activeMessageMenu, setActiveMessageMenu] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    let timer: any;
    if (isRecording) {
      timer = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } else {
      setRecordingSeconds(0);
    }
    return () => clearInterval(timer);
  }, [isRecording]);

  const handleSend = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim()) return;

    onSendMessage(inputText, 'text', { replyTo: replyingTo });
    setInputText('');
    setReplyingTo(null);
  };

  const handleSendVoiceNote = () => {
    setIsRecording(false);
    onSendMessage(`Pesan Suara (${recordingSeconds} detik)`, 'voice', { duration: recordingSeconds });
  };

  const handleSendLocation = () => {
    setShowAttachMenu(false);
    onSendMessage('Berbagi Lokasi Taktis: -6.2088, 106.8456 (Markas Besar TNI AU)', 'location', {
      location: { lat: -6.2088, lng: 106.8456, address: 'Markas Besar TNI AU, Cilangkap, Jakarta Timur' }
    });
  };

  const handleSendContact = () => {
    setShowAttachMenu(false);
    onSendMessage('Kontak Personel: Kolonel Pnb Budi', 'contact', {
      contact: { name: 'Kolonel Pnb Budi Santoso', phone: '+62 811-9922-1100', unit: 'Skadron Udara 11' }
    });
  };

  const emojis = ['👍', '❤️', '😂', '🫡', '🙏', '🔥', '✈️'];

  return (
    <div className={`flex flex-col h-full relative ${
      darkMode ? 'bg-[#0B141A]' : 'bg-[#EFEAE2]'
    }`}>
      {/* Chat Room Header */}
      <header className={`flex items-center justify-between px-3 py-2.5 shadow-sm z-20 ${
        darkMode ? 'bg-[#111B21] text-white' : 'bg-[#FFFFFF] text-gray-900'
      }`}>
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-1 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="relative">
            <img src={chat.avatar} alt={chat.name} className="w-10 h-10 rounded-full object-cover border border-gray-200 dark:border-gray-700" />
            <span className="absolute bottom-0 right-0 w-3 h-3 bg-green-500 border-2 border-white dark:border-[#111B21] rounded-full" />
          </div>
          <div>
            <h3 className="text-sm font-bold leading-tight">{chat.name}</h3>
            <p className="text-[11px] text-[#00A884] font-medium">online • {chat.rank || 'Prajurit AU'}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onStartCall('video')}
            className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884]"
            title="Video Call"
          >
            <Video className="w-5 h-5" />
          </button>
          <button
            onClick={() => onStartCall('voice')}
            className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884]"
            title="Voice Call"
          >
            <Phone className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 relative">
        {/* Encryption Banner */}
        <div className="max-w-md mx-auto bg-[#FFF5C4] dark:bg-[#182229] text-[#333333] dark:text-[#FFD26D] text-[11px] px-4 py-2.5 rounded-xl shadow-xs text-center flex items-center justify-center gap-2 border border-[#FFE891] dark:border-[#2A3942]">
          <Lock className="w-4 h-4 flex-shrink-0 text-[#008069] dark:text-[#00A884]" />
          <span>Pesan dan panggilan terenkripsi end-to-end dengan AES-256-GCM. Tidak seorang pun di luar chat ini yang dapat membaca atau mendengarkannya.</span>
        </div>

        {messages.map((msg) => {
          const isMe = msg.senderId === 'ME';
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} relative group`}
            >
              <div
                className={`max-w-[80%] sm:max-w-[65%] rounded-2xl px-3.5 py-2 shadow-xs relative text-sm ${
                  isMe
                    ? darkMode ? 'bg-[#005C4B] text-[#E9EDEF]' : 'bg-[#D9FDD3] text-[#111B21]'
                    : darkMode ? 'bg-[#202C33] text-[#E9EDEF]' : 'bg-[#FFFFFF] text-[#111B21]'
                }`}
              >
                {/* Reply quote if exists */}
                {msg.replyTo && (
                  <div className={`p-2 rounded-lg mb-1.5 border-l-4 border-[#00A884] text-xs ${
                    darkMode ? 'bg-[#111B21]/60 text-gray-300' : 'bg-gray-100 text-gray-700'
                  }`}>
                    <span className="font-bold block text-[#00A884]">{msg.replyTo.senderName}</span>
                    <p className="truncate">{msg.replyTo.text}</p>
                  </div>
                )}

                {/* Message Content Type */}
                {msg.type === 'location' ? (
                  <div className="space-y-2">
                    <div className="w-full h-32 bg-gray-300 dark:bg-gray-800 rounded-lg flex items-center justify-center relative overflow-hidden border border-gray-400">
                      <MapPin className="w-8 h-8 text-[#00A884] animate-bounce" />
                      <span className="absolute bottom-2 bg-black/60 text-white text-[10px] px-2 py-0.5 rounded">GPS Taktis TNI AU</span>
                    </div>
                    <p>{msg.text}</p>
                  </div>
                ) : msg.type === 'voice' ? (
                  <div className="flex items-center gap-3 py-1">
                    <div className="w-9 h-9 rounded-full bg-[#00A884] text-white flex items-center justify-center">
                      <Mic className="w-4 h-4" />
                    </div>
                    <div className="flex-1">
                      <div className="w-36 h-2 bg-gray-300 dark:bg-gray-700 rounded-full overflow-hidden">
                        <div className="w-3/4 h-full bg-[#00A884]" />
                      </div>
                      <span className="text-[10px] text-gray-400 mt-1 block">0:{msg.duration || 12}</span>
                    </div>
                  </div>
                ) : msg.type === 'contact' ? (
                  <div className="flex items-center gap-3 p-2 rounded-lg border border-gray-200 dark:border-gray-700">
                    <UserIcon className="w-8 h-8 text-[#00A884]" />
                    <div>
                      <h4 className="font-bold text-xs">{msg.contact?.name}</h4>
                      <p className="text-[11px] text-gray-400">{msg.contact?.unit}</p>
                    </div>
                  </div>
                ) : (
                  <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                )}

                {/* Timestamp & Ticks */}
                <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-gray-400">
                  <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  {isMe && (
                    <span>
                      {msg.status === 'read' ? (
                        <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB]" />
                      ) : (
                        <CheckCheck className="w-3.5 h-3.5 text-gray-400" />
                      )}
                    </span>
                  )}
                </div>

                {/* Reactions badge */}
                {msg.reactions && msg.reactions.length > 0 && (
                  <div className="absolute -bottom-2 right-3 bg-white dark:bg-[#202C33] border border-gray-200 dark:border-gray-700 rounded-full px-2 py-0.5 text-xs shadow flex items-center gap-1">
                    {msg.reactions.map((r, i) => (
                      <span key={i}>{r.emoji}</span>
                    ))}
                  </div>
                )}
              </div>

              {/* Message Quick Actions Hover / Click Menu */}
              <div className="flex items-center gap-1 mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                {emojis.slice(0, 3).map((emo) => (
                  <button
                    key={emo}
                    onClick={() => onAddReaction(msg.id, emo)}
                    className="text-xs p-1 bg-white dark:bg-[#202C33] rounded-full shadow hover:scale-125 transition-transform"
                  >
                    {emo}
                  </button>
                ))}
                <button
                  onClick={() => setReplyingTo({ id: msg.id, senderName: msg.senderName, text: msg.text })}
                  className="p-1 text-gray-500 hover:text-[#00A884]"
                  title="Balas"
                >
                  <CornerUpLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onToggleStarMessage(msg.id)}
                  className={`p-1 ${msg.isStarred ? 'text-yellow-500' : 'text-gray-500 hover:text-yellow-500'}`}
                  title="Beri Bintang"
                >
                  <Star className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onDeleteMessage(msg.id)}
                  className="p-1 text-gray-500 hover:text-red-500"
                  title="Hapus"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Replying Banner */}
      {replyingTo && (
        <div className={`px-4 py-2 border-l-4 border-[#00A884] flex items-center justify-between text-xs ${
          darkMode ? 'bg-[#1F2C34] text-gray-200' : 'bg-gray-200 text-gray-800'
        }`}>
          <div>
            <span className="font-bold text-[#00A884]">Membalas {replyingTo.senderName}</span>
            <p className="truncate max-w-xs">{replyingTo.text}</p>
          </div>
          <button onClick={() => setReplyingTo(null)} className="font-bold text-gray-400 hover:text-white">✕</button>
        </div>
      )}

      {/* Voice Recording Overlay / Waveform */}
      {isRecording && (
        <div className={`px-4 py-3 flex items-center justify-between ${
          darkMode ? 'bg-[#111B21] text-white' : 'bg-white text-gray-900'
        }`}>
          <div className="flex items-center gap-3">
            <span className="w-3 h-3 rounded-full bg-red-600 animate-pulse" />
            <span className="text-sm font-semibold">Merekam Pesan Suara... 0:{recordingSeconds.toString().padStart(2, '0')}</span>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={() => setIsRecording(false)} className="text-red-500 text-xs font-semibold">Batal</button>
            <button onClick={handleSendVoiceNote} className="px-4 py-1.5 bg-[#00A884] text-white rounded-full text-xs font-bold">Kirim</button>
          </div>
        </div>
      )}

      {/* Bottom Input Bar */}
      {!isRecording && (
        <div className={`px-3 py-2 flex items-center gap-2 relative ${
          darkMode ? 'bg-[#111B21]' : 'bg-[#F0F2F5]'
        }`}>
          {/* Attachment Menu Popup */}
          {showAttachMenu && (
            <div className={`absolute bottom-16 left-4 rounded-2xl shadow-2xl p-3 grid grid-cols-3 gap-4 z-50 border ${
              darkMode ? 'bg-[#233138] border-[#374248]' : 'bg-white border-gray-200'
            }`}>
              <button
                onClick={() => { setShowAttachMenu(false); onSendMessage('Mengirim Dokumen Laporan Operasi.pdf', 'document'); }}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#182229]"
              >
                <div className="w-12 h-12 rounded-full bg-purple-600 text-white flex items-center justify-center">
                  <FileText className="w-6 h-6" />
                </div>
                <span className={`text-[11px] ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>Dokumen</span>
              </button>
              <button
                onClick={() => { setShowAttachMenu(false); onSendMessage('Mengirim Foto Lapangan', 'image', { mediaUrl: 'https://images.unsplash.com/photo-1541185933-ef5d8ed016c2?w=800&auto=format&fit=crop&q=80' }); }}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#182229]"
              >
                <div className="w-12 h-12 rounded-full bg-pink-600 text-white flex items-center justify-center">
                  <ImageIcon className="w-6 h-6" />
                </div>
                <span className={`text-[11px] ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>Galeri</span>
              </button>
              <button
                onClick={handleSendLocation}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#182229]"
              >
                <div className="w-12 h-12 rounded-full bg-green-600 text-white flex items-center justify-center">
                  <MapPin className="w-6 h-6" />
                </div>
                <span className={`text-[11px] ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>Lokasi</span>
              </button>
              <button
                onClick={handleSendContact}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#182229]"
              >
                <div className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center">
                  <UserIcon className="w-6 h-6" />
                </div>
                <span className={`text-[11px] ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>Kontak</span>
              </button>
            </div>
          )}

          <div className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-full border ${
            darkMode ? 'bg-[#2A3942] border-[#374248] text-white' : 'bg-white border-gray-200 text-gray-900'
          }`}>
            <button
              onClick={() => setShowEmojiPicker(!showEmojiPicker)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              <Smile className="w-5 h-5" />
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              placeholder="Ketik pesan..."
              className="flex-1 bg-transparent text-sm focus:outline-none placeholder-gray-400"
            />

            <button
              onClick={() => setShowAttachMenu(!showAttachMenu)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              title="Lampirkan"
            >
              <Paperclip className="w-5 h-5 rotate-45" />
            </button>

            <button
              onClick={() => onSendMessage('Mengirim Foto Kamera Cepat', 'image', { mediaUrl: 'https://images.unsplash.com/photo-1517976487541-764426548c3b?w=800&auto=format&fit=crop&q=80' })}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hidden sm:block"
              title="Kamera"
            >
              <CameraIcon className="w-5 h-5" />
            </button>
          </div>

          <button
            onClick={inputText.trim() ? handleSend : () => setIsRecording(true)}
            className="w-11 h-11 bg-[#00A884] hover:bg-[#008f72] text-white rounded-full flex items-center justify-center shadow transition-transform hover:scale-105 flex-shrink-0"
            title={inputText.trim() ? 'Kirim' : 'Rekam Pesan Suara'}
          >
            {inputText.trim() ? <Send className="w-5 h-5 ml-0.5" /> : <Mic className="w-5 h-5" />}
          </button>
        </div>
      )}
    </div>
  );
};
