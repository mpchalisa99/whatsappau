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
  Star,
  CornerUpLeft,
  Trash2,
  Download,
  ExternalLink,
  X,
  Users,
  Copy,
} from 'lucide-react';

interface ChatRoomProps {
  chat: Chat;
  messages: Message[];
  currentUser: UserProfile;
  isPeerOnline?: boolean;
  isPeerTyping?: boolean;
  darkMode: boolean;
  onBack: () => void;
  onSendMessage: (text: string, type?: any, extra?: any) => void;
  onTypingChange?: (isTyping: boolean) => void;
  onStartCall: (type: 'voice' | 'video') => void;
  onToggleStarMessage: (msgId: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onAddReaction: (msgId: string, emoji: string) => void;
  onClearChat: (chatId: string) => void;
  onDeleteContact: (contactId: string) => void;
}

export const ChatRoom: React.FC<ChatRoomProps> = ({
  chat,
  messages,
  currentUser,
  isPeerOnline = false,
  isPeerTyping = false,
  darkMode,
  onBack,
  onSendMessage,
  onTypingChange,
  onStartCall,
  onToggleStarMessage,
  onDeleteMessage,
  onAddReaction,
  onClearChat,
  onDeleteContact,
}) => {
  const [inputText, setInputText] = useState('');
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: string; senderName: string; text: string } | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const [showContactInfo, setShowContactInfo] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Hidden File Inputs
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const textInputRef = useRef<HTMLInputElement>(null);

  // MediaRecorder for real voice notes
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Long press & typing timers
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingEmitRef = useRef<number>(0);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isPeerTyping]);

  // Clear typing signal when leaving chat room
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      onTypingChange?.(false);
    };
  }, [chat.id]);

  // Voice recording timer
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    if (isRecording) {
      timer = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } else {
      setRecordingSeconds(0);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isRecording]);

  const handleInputChange = (val: string) => {
    setInputText(val);

    if (!chat.isGroup && onTypingChange) {
      const now = Date.now();
      if (val.trim().length > 0) {
        if (now - lastTypingEmitRef.current > 1500) {
          onTypingChange(true);
          lastTypingEmitRef.current = now;
        }
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
          onTypingChange(false);
          lastTypingEmitRef.current = 0;
        }, 2400);
      } else {
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        onTypingChange(false);
        lastTypingEmitRef.current = 0;
      }
    }
  };

  const handleSendText = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!inputText.trim()) return;

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    onTypingChange?.(false);
    lastTypingEmitRef.current = 0;

    onSendMessage(inputText.trim(), 'text', { replyTo: replyingTo || undefined });
    setInputText('');
    setReplyingTo(null);
    setShowEmojiPicker(false);
  };

  const getReplyPreviewText = (msg: Message): string => {
    if (msg.type === 'image') return 'Foto';
    if (msg.type === 'voice') return `Pesan Suara (${msg.duration || 0}s)`;
    if (msg.type === 'document') return msg.fileName || 'Dokumen';
    if (msg.type === 'location') return 'Lokasi GPS';
    return msg.text;
  };

  const triggerReplyTo = (msg: Message) => {
    const isMe = msg.senderId === 'ME' || msg.senderId === currentUser.id;
    setReplyingTo({
      id: msg.id,
      senderName: isMe ? 'Anda' : msg.senderName || chat.name,
      text: getReplyPreviewText(msg),
    });
    setSelectedMessage(null);
    setTimeout(() => textInputRef.current?.focus(), 50);
  };

  // Long-press handlers for mobile & desktop
  const startLongPress = (msg: Message, clientX?: number, clientY?: number) => {
    longPressTriggeredRef.current = false;
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      touchStartPosRef.current = { x: clientX, y: clientY };
    }
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(25);
        } catch (e) {}
      }
      setSelectedMessage(msg);
    }, 420);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchMoveCheck = (clientX: number, clientY: number) => {
    if (!touchStartPosRef.current) return;
    const dx = Math.abs(clientX - touchStartPosRef.current.x);
    const dy = Math.abs(clientY - touchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      cancelLongPress();
    }
  };

  // Image compression via Canvas (max 1280px, quality 0.75)
  const compressImage = (file: File): Promise<{ dataUrl: string; sizeStr: string }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1280;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject('Canvas context null');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.75);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);
          const sizeStr = (approxBytes / 1024).toFixed(1) + ' KB';
          resolve({ dataUrl, sizeStr });
        };
        img.onerror = reject;
        img.src = e.target?.result as string;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowAttachMenu(false);
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const { dataUrl, sizeStr } = await compressImage(file);
      onSendMessage(file.name, 'image', {
        mediaUrl: dataUrl,
        fileName: file.name,
        fileSize: sizeStr,
        mimeType: 'image/jpeg',
        replyTo: replyingTo || undefined,
      });
      setReplyingTo(null);
    } catch (err) {
      console.error('Failed to compress image:', err);
      alert('Gagal memproses gambar.');
    }
    e.target.value = '';
  };

  const handleDocFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowAttachMenu(false);
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result as string;
      const sizeStr =
        file.size / (1024 * 1024) >= 1
          ? (file.size / (1024 * 1024)).toFixed(1) + ' MB'
          : (file.size / 1024).toFixed(1) + ' KB';

      onSendMessage(file.name, 'document', {
        fileName: file.name,
        fileSize: sizeStr,
        mediaUrl: base64,
        mimeType: file.type || 'application/octet-stream',
        replyTo: replyingTo || undefined,
      });
      setReplyingTo(null);
    };
    reader.onerror = () => {
      alert('Gagal membaca file dokumen.');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Real GPS location via Geolocation API
  const handleSendRealLocation = () => {
    setShowAttachMenu(false);
    if (!navigator.geolocation) {
      alert('Fitur Geolocation tidak didukung pada browser/perangkat ini.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy);
        const text = `Koordinat: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        onSendMessage(text, 'location', {
          location: {
            lat,
            lng,
            address: `Lat: ${lat.toFixed(6)}, Lng: ${lng.toFixed(6)} (Akurasi: ±${accuracy}m)`,
          },
          replyTo: replyingTo || undefined,
        });
        setReplyingTo(null);
      },
      (err) => {
        alert('Gagal mengambil lokasi GPS: ' + err.message);
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  // Real Voice Note Recording
  const handleStartVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch (err) {
      console.error('Failed to access microphone for recording:', err);
      alert('Gagal mengakses mikrofon untuk merekam suara.');
    }
  };

  const handleStopAndSendVoiceNote = () => {
    if (mediaRecorderRef.current) {
      const finalSecs = recordingSeconds;
      mediaRecorderRef.current.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const base64Audio = reader.result as string;
          onSendMessage(`Pesan Suara (${finalSecs} dtk)`, 'voice', {
            duration: finalSecs,
            mediaUrl: base64Audio,
            mimeType: 'audio/webm',
            replyTo: replyingTo || undefined,
          });
          setReplyingTo(null);
        };
        reader.readAsDataURL(blob);

        mediaRecorderRef.current?.stream.getTracks().forEach((track) => track.stop());
        setIsRecording(false);
      };
      mediaRecorderRef.current.stop();
    }
  };

  const handleCancelVoiceRecording = () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stream.getTracks().forEach((track) => track.stop());
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {}
    }
    setIsRecording(false);
  };

  // Enhanced Download / Save file helper for AndroidBridge.saveFile
  const handleDownloadFile = async (dataUrl?: string, fileName?: string, mimeType?: string) => {
    if (!dataUrl) return;
    const name = fileName || 'whatsappau_file';
    const type = mimeType || 'application/octet-stream';

    if ((window as any).AndroidBridge?.saveFile) {
      try {
        let base64Data = dataUrl;
        if (!base64Data.startsWith('data:')) {
          try {
            const resp = await fetch(dataUrl);
            const blob = await resp.blob();
            base64Data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
          } catch (e) {
            console.warn('Failed converting file URL to base64 for AndroidBridge:', e);
          }
        }
        (window as any).AndroidBridge.saveFile(base64Data, name, type);
        return;
      } catch (err) {
        console.warn('AndroidBridge saveFile invocation error:', err);
      }
    }

    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const emojis = ['👍', '❤️', '😂', '🫡', '🙏', '🔥', '✈️', '🎯', '✅', '🛡️', '💪', '👌'];
  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

  return (
    <div className={`flex flex-col h-full w-full relative overflow-hidden ${darkMode ? 'bg-[#0B141A]' : 'bg-[#EFEAE2]'}`}>
      {/* Hidden File Inputs */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleImageFileChange}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleImageFileChange}
      />
      <input
        ref={docInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
        className="hidden"
        onChange={handleDocFileChange}
      />

      {/* Chat Room Header (switches to Message Action Bar when a bubble is selected via long-press) */}
      {selectedMessage ? (
        <header
          style={{ paddingTop: 'max(env(safe-area-inset-top), 20px)' }}
          className={`flex items-center justify-between px-3 pb-2.5 shadow-sm z-30 flex-shrink-0 ${
            darkMode ? 'bg-[#1F2C34] text-white' : 'bg-[#008069] text-white'
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelectedMessage(null)}
              className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/10"
              title="Batal pilih"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold">1 pesan dipilih</span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => triggerReplyTo(selectedMessage)}
              className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/10"
              title="Balas Pesan"
            >
              <CornerUpLeft className="w-5 h-5" />
            </button>
            {selectedMessage.type === 'text' && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(selectedMessage.text).catch(() => {});
                  setSelectedMessage(null);
                }}
                className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/10"
                title="Salin Teks"
              >
                <Copy className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onToggleStarMessage(selectedMessage.id);
                setSelectedMessage(null);
              }}
              className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/10 ${
                selectedMessage.isStarred ? 'text-amber-400' : ''
              }`}
              title="Beri Bintang"
            >
              <Star className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteMessage(selectedMessage.id);
                setSelectedMessage(null);
              }}
              className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-red-500/20 text-red-400"
              title="Hapus Pesan"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          </div>
        </header>
      ) : (
        <header
          style={{ paddingTop: 'max(env(safe-area-inset-top), 20px)' }}
          className={`flex items-center justify-between px-2.5 pb-2.5 shadow-sm z-20 flex-shrink-0 ${
            darkMode ? 'bg-[#111B21] text-white border-b border-[#222D34]' : 'bg-[#FFFFFF] text-gray-900 border-b border-gray-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors flex-shrink-0"
              title="Kembali"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div
              onClick={() => setShowContactInfo(true)}
              className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
            >
              <div className="relative flex-shrink-0">
                {chat.avatar ? (
                  <img
                    src={chat.avatar}
                    alt={chat.name}
                    className="w-10 h-10 rounded-full object-cover border border-gray-200 dark:border-gray-700"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-base">
                    {getInitial(chat.name)}
                  </div>
                )}
                {!chat.isGroup && isPeerOnline && (
                  <span className="absolute bottom-0 right-0 w-3 h-3 bg-[#25D366] border-2 border-white dark:border-[#111B21] rounded-full" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-bold leading-tight truncate">
                  {chat.name}
                  {!chat.isGroup && (
                    <span className="text-[11px] font-mono font-normal text-gray-400 ml-1.5 tabular-nums">
                      ({chat.id})
                    </span>
                  )}
                </h3>
                <p className="text-[11px] font-medium truncate mt-0.5">
                  {chat.isGroup ? (
                    <span className="text-[#00A884]">{chat.unit || 'Grup Satuan Terenkripsi'}</span>
                  ) : isPeerTyping ? (
                    <span className="text-[#25D366] font-semibold">Sedang mengetik...</span>
                  ) : isPeerOnline ? (
                    <span className="text-[#25D366]">Online · Terenkripsi P2P</span>
                  ) : (
                    <span className="text-gray-400 tabular-nums">NRP: {chat.id} · Terenkripsi P2P</span>
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 relative flex-shrink-0">
            <button
              type="button"
              onClick={() => onStartCall('video')}
              className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884]"
              title="Video Call"
            >
              <Video className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => onStartCall('voice')}
              className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884]"
              title="Voice Call"
            >
              <Phone className="w-5 h-5" />
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowRoomMenu(!showRoomMenu)}
                className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-500 dark:text-gray-300"
                title="Opsi Chat"
              >
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                </svg>
              </button>

              {showRoomMenu && (
                <div
                  className={`absolute right-0 mt-2 w-52 rounded-xl shadow-2xl py-2 z-50 border ${
                    darkMode ? 'bg-[#233138] border-[#374248] text-gray-200' : 'bg-white border-gray-100 text-gray-800'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowRoomMenu(false);
                      setShowContactInfo(true);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5"
                  >
                    <Users className="w-4 h-4 text-[#00A884]" />
                    <span>Info Kontak</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowRoomMenu(false);
                      onClearChat(chat.id);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5 text-yellow-500"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Bersihkan Chat</span>
                  </button>
                  {!chat.isGroup && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowRoomMenu(false);
                        setShowDeleteConfirm(true);
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5 text-red-500 border-t border-gray-200 dark:border-gray-700 mt-1 pt-2.5"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Hapus Kontak</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Contact Info Modal */}
      {showContactInfo && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div
            className={`w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl ${
              darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
            }`}
          >
            {chat.avatar ? (
              <img
                src={chat.avatar}
                alt={chat.name}
                className="w-24 h-24 rounded-full object-cover mx-auto border-4 border-[#00A884] shadow-lg mb-4 bg-black"
              />
            ) : (
              <div className="w-24 h-24 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-3xl mx-auto mb-4">
                {getInitial(chat.name)}
              </div>
            )}
            <h3 className="text-lg font-bold">{chat.name}</h3>
            <p className="text-xs text-[#00A884] font-semibold mt-1 tabular-nums">NRP: {chat.id}</p>
            <p className="text-xs text-gray-400 mt-0.5">{chat.unit || 'Satuan TNI AU'}</p>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => setShowContactInfo(false)}
                className="flex-1 py-2.5 bg-gray-600 hover:bg-gray-500 text-white rounded-xl text-xs font-bold"
              >
                Tutup
              </button>
              {!chat.isGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfo(false);
                    setShowDeleteConfirm(true);
                  }}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl text-xs font-bold"
                >
                  Hapus Kontak
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Contact Confirmation Modal */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div
            className={`w-full max-w-sm rounded-2xl p-6 shadow-2xl ${
              darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
            }`}
          >
            <h3 className="text-base font-bold text-red-500 mb-2">Hapus Kontak &amp; Chat?</h3>
            <p className="text-xs text-gray-300 mb-6 leading-relaxed">
              Tindakan ini akan menghapus kontak <span className="font-bold">{chat.name}</span> (NRP {chat.id}) beserta seluruh riwayat obrolan dari perangkat ini.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="flex-1 py-2.5 bg-gray-600 hover:bg-gray-500 text-white rounded-xl text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDeleteConfirm(false);
                  onDeleteContact(chat.id);
                }}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl text-xs font-bold shadow"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Emoji Reaction Strip when a message is selected via long-press */}
      {selectedMessage && (
        <div className="flex items-center justify-center gap-2 py-2 px-4 bg-[#182229] border-b border-[#222D34] z-20 animate-fadeIn">
          {emojis.slice(0, 7).map((emo) => (
            <button
              key={emo}
              type="button"
              onClick={() => {
                onAddReaction(selectedMessage.id, emo);
                setSelectedMessage(null);
              }}
              className="text-xl w-9 h-9 rounded-full hover:bg-white/10 active:scale-125 transition-transform flex items-center justify-center"
            >
              {emo}
            </button>
          ))}
        </div>
      )}

      {/* Messages Scroll Area */}
      <div
        onClick={() => {
          if (selectedMessage && !longPressTriggeredRef.current) {
            setSelectedMessage(null);
          }
          if (showAttachMenu) setShowAttachMenu(false);
          if (showEmojiPicker) setShowEmojiPicker(false);
        }}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3.5 py-4 space-y-2.5 relative"
      >
        {/* Encryption Banner */}
        <div className="max-w-md mx-auto bg-[#FFF5C4] dark:bg-[#182229] text-[#333333] dark:text-[#FFD26D] text-[11px] px-4 py-2.5 rounded-xl shadow-xs text-center flex items-center justify-center gap-2 border border-[#FFE891] dark:border-[#2A3942]">
          <Lock className="w-4 h-4 flex-shrink-0 text-[#008069] dark:text-[#00A884]" />
          <span>
            Pesan dan panggilan terenkripsi end-to-end dengan AES-256-GCM. Tidak seorang pun di luar chat ini yang dapat membaca atau mendengarkannya.
          </span>
        </div>

        {messages.map((msg) => {
          const isMe = msg.senderId === 'ME' || msg.senderId === currentUser.id;
          const isSelected = selectedMessage?.id === msg.id;

          return (
            <div
              key={msg.id}
              onTouchStart={(e) => {
                const t = e.touches[0];
                startLongPress(msg, t?.clientX, t?.clientY);
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                if (t) handleTouchMoveCheck(t.clientX, t.clientY);
              }}
              onTouchEnd={cancelLongPress}
              onTouchCancel={cancelLongPress}
              onMouseDown={() => startLongPress(msg)}
              onMouseUp={cancelLongPress}
              onMouseLeave={cancelLongPress}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelectedMessage(msg);
              }}
              className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} relative group rounded-xl transition-colors ${
                isSelected ? 'bg-[#00A884]/15 py-1 px-1' : ''
              }`}
            >
              <div
                className={`max-w-[85%] sm:max-w-[72%] rounded-2xl px-3.5 py-2 shadow-xs relative text-sm break-words ${
                  isMe
                    ? darkMode
                      ? 'bg-[#005C4B] text-[#E9EDEF]'
                      : 'bg-[#D9FDD3] text-[#111B21]'
                    : darkMode
                    ? 'bg-[#202C33] text-[#E9EDEF]'
                    : 'bg-[#FFFFFF] text-[#111B21]'
                }`}
              >
                {/* Quoted Reply Block */}
                {msg.replyTo && (
                  <div
                    className={`p-2 rounded-lg mb-1.5 text-xs border border-[#00A884]/30 ${
                      darkMode ? 'bg-[#111B21]/70 text-gray-300' : 'bg-black/5 text-gray-700'
                    }`}
                  >
                    <span className="font-bold block text-[#00A884] truncate">{msg.replyTo.senderName}</span>
                    <p className="truncate opacity-90">{msg.replyTo.text}</p>
                  </div>
                )}

                {/* 1. Real Image Type */}
                {msg.type === 'image' && msg.mediaUrl ? (
                  <div className="space-y-1.5 my-1">
                    <div className="relative rounded-xl overflow-hidden max-h-72 border border-black/10">
                      <img
                        src={msg.mediaUrl}
                        alt="Foto"
                        className="w-full h-full object-cover rounded-xl cursor-pointer hover:opacity-95"
                        onClick={() => handleDownloadFile(msg.mediaUrl, msg.fileName, msg.mimeType)}
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-gray-400 font-mono">{msg.fileSize || ''}</span>
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(msg.mediaUrl, msg.fileName, msg.mimeType)}
                        className="flex items-center gap-1 text-[11px] text-[#00A884] hover:underline font-semibold"
                        title="Simpan / Unduh ke HP"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Simpan Foto</span>
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* 2. Real Document Type */}
                {msg.type === 'document' ? (
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-black/10 dark:bg-white/5 my-1 border border-black/5 dark:border-white/5">
                    <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center flex-shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0 pr-2">
                      <h4 className="font-bold text-xs truncate">{msg.fileName || msg.text}</h4>
                      <p className="text-[10px] text-gray-400 font-mono mt-0.5">{msg.fileSize || 'Dokumen'}</p>
                    </div>
                    {msg.mediaUrl && (
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(msg.mediaUrl, msg.fileName, msg.mimeType)}
                        className="p-2 rounded-full bg-[#00A884] text-white hover:bg-[#008f72] flex-shrink-0 shadow"
                        title="Unduh Dokumen ke HP"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ) : null}

                {/* 3. Real Location Type */}
                {msg.type === 'location' && msg.location ? (
                  <div className="space-y-2 my-1">
                    <div className="p-3 rounded-xl bg-black/10 dark:bg-white/5 border border-black/5 dark:border-white/5">
                      <div className="flex items-center gap-2 mb-1">
                        <MapPin className="w-4 h-4 text-[#00A884] flex-shrink-0" />
                        <span className="text-xs font-bold text-[#00A884]">Koordinat GPS Nyata</span>
                      </div>
                      <p className="text-xs font-mono font-medium">{msg.location.address}</p>
                    </div>
                    <a
                      href={`https://maps.google.com/?q=${msg.location.lat},${msg.location.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 w-full py-2 bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold rounded-xl shadow transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Buka di Google Maps</span>
                    </a>
                  </div>
                ) : null}

                {/* 4. Real Voice Note Type */}
                {msg.type === 'voice' && (
                  <div className="my-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-full bg-[#00A884] text-white flex items-center justify-center flex-shrink-0">
                        <Mic className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-bold text-[#00A884]">Pesan Suara ({msg.duration || 0}s)</span>
                    </div>
                    {msg.mediaUrl && (
                      <audio controls src={msg.mediaUrl} className="w-full max-w-[240px] h-9 mt-1" />
                    )}
                  </div>
                )}

                {/* 5. Plain Text Message */}
                {msg.type === 'text' && (
                  <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                )}

                {/* Timestamp, Starred & Status Checkmarks */}
                <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-gray-300/80 tabular-nums">
                  {msg.isStarred && <Star className="w-3 h-3 text-amber-400 fill-amber-400" />}
                  <span>
                    {new Date(msg.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                  {isMe && (
                    <span
                      title={
                        msg.status === 'read'
                          ? 'Dibaca'
                          : msg.status === 'delivered'
                          ? 'Diterima perangkat lawan'
                          : 'Terkirim'
                      }
                    >
                      {msg.status === 'sent' ? (
                        <Check className="w-3.5 h-3.5 text-gray-300/80" />
                      ) : (
                        <CheckCheck
                          className={`w-3.5 h-3.5 ${
                            msg.status === 'read' ? 'text-[#53BDEB]' : 'text-gray-300/80'
                          }`}
                        />
                      )}
                    </span>
                  )}
                </div>

                {/* Reactions badge */}
                {msg.reactions && msg.reactions.length > 0 && (
                  <div className="absolute -bottom-2.5 right-3 bg-white dark:bg-[#202C33] border border-gray-200 dark:border-gray-700 rounded-full px-2 py-0.5 text-xs shadow flex items-center gap-1">
                    {msg.reactions.map((r, i) => (
                      <span key={i}>{r.emoji}</span>
                    ))}
                  </div>
                )}
              </div>

              {/* Subtle Quick Actions (desktop hover / accessible tap icons for Reply & Delete) */}
              <div className="flex items-center gap-1 mt-0.5 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => triggerReplyTo(msg)}
                  className="p-1 text-gray-400 hover:text-[#00A884]"
                  title="Balas"
                >
                  <CornerUpLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteMessage(msg.id)}
                  className="p-1 text-gray-400 hover:text-red-500"
                  title="Hapus"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}

        {/* Live Typing Bubble Preview */}
        {isPeerTyping && (
          <div className="flex items-start">
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs font-medium flex items-center gap-1.5 ${
                darkMode ? 'bg-[#202C33] text-[#25D366]' : 'bg-white text-[#008069]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: '300ms' }} />
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Replying Banner */}
      {replyingTo && (
        <div
          className={`px-4 py-2.5 flex items-center justify-between text-xs border-t flex-shrink-0 ${
            darkMode ? 'bg-[#1F2C34] border-[#2A3942] text-gray-200' : 'bg-gray-200 border-gray-300 text-gray-800'
          }`}
        >
          <div className="min-w-0 flex-1 pr-3 bg-black/15 dark:bg-[#111B21]/60 rounded-lg px-3 py-1.5 border border-[#00A884]/30">
            <span className="font-bold text-[#00A884] block truncate">Membalas {replyingTo.senderName}</span>
            <p className="truncate text-gray-300">{replyingTo.text}</p>
          </div>
          <button
            type="button"
            onClick={() => setReplyingTo(null)}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-gray-400 hover:text-white"
            title="Batal Balas"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Compact Emoji Picker Popover */}
      {showEmojiPicker && !isRecording && (
        <div
          className={`px-3 py-2.5 border-t flex items-center gap-2 overflow-x-auto no-scrollbar flex-shrink-0 ${
            darkMode ? 'bg-[#182229] border-[#222D34]' : 'bg-white border-gray-200'
          }`}
        >
          {emojis.map((emo) => (
            <button
              key={emo}
              type="button"
              onClick={() => handleInputChange(inputText + emo)}
              className="text-xl w-9 h-9 rounded-lg hover:bg-white/10 flex-shrink-0 flex items-center justify-center"
            >
              {emo}
            </button>
          ))}
        </div>
      )}

      {/* Real Voice Recording Waveform Overlay */}
      {isRecording && (
        <div
          style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 14px)' }}
          className={`px-4 pt-3 flex items-center justify-between shadow-lg border-t flex-shrink-0 ${
            darkMode ? 'bg-[#111B21] border-[#222D34] text-white' : 'bg-white border-gray-200 text-gray-900'
          }`}
        >
          <div className="flex items-center gap-3">
            <span className="w-3.5 h-3.5 rounded-full bg-red-600 animate-ping" />
            <span className="text-sm font-semibold tracking-wide tabular-nums">
              Merekam Suara... {Math.floor(recordingSeconds / 60)}:{(recordingSeconds % 60).toString().padStart(2, '0')}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCancelVoiceRecording}
              className="text-red-500 text-xs font-semibold px-3 py-2 rounded-lg hover:bg-red-500/10"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleStopAndSendVoiceNote}
              className="px-4 py-2 bg-[#00A884] text-white rounded-full text-xs font-bold shadow hover:bg-[#008f72]"
            >
              Kirim Audio
            </button>
          </div>
        </div>
      )}

      {/* Bottom Input Bar */}
      {!isRecording && (
        <div
          style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 14px)' }}
          className={`px-3 pt-2 flex items-center gap-2 relative flex-shrink-0 ${
            darkMode ? 'bg-[#111B21]' : 'bg-[#F0F2F5]'
          }`}
        >
          {/* Real Attachment Menu Popup */}
          {showAttachMenu && (
            <div
              className={`absolute bottom-16 left-3 right-3 max-w-sm rounded-2xl shadow-2xl p-4 grid grid-cols-4 gap-2 z-50 border ${
                darkMode ? 'bg-[#233138] border-[#374248]' : 'bg-white border-gray-200'
              }`}
            >
              <button
                type="button"
                onClick={() => docInputRef.current?.click()}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              >
                <div className="w-11 h-11 rounded-full bg-purple-600 text-white flex items-center justify-center shadow">
                  <FileText className="w-5 h-5" />
                </div>
                <span className={`text-[11px] font-medium ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  Dokumen
                </span>
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              >
                <div className="w-11 h-11 rounded-full bg-pink-600 text-white flex items-center justify-center shadow">
                  <CameraIcon className="w-5 h-5" />
                </div>
                <span className={`text-[11px] font-medium ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  Kamera
                </span>
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              >
                <div className="w-11 h-11 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <span className={`text-[11px] font-medium ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  Galeri
                </span>
              </button>

              <button
                type="button"
                onClick={handleSendRealLocation}
                className="flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5"
              >
                <div className="w-11 h-11 rounded-full bg-green-600 text-white flex items-center justify-center shadow">
                  <MapPin className="w-5 h-5" />
                </div>
                <span className={`text-[11px] font-medium ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>
                  Lokasi GPS
                </span>
              </button>
            </div>
          )}

          <div
            className={`flex-1 min-w-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full border ${
              darkMode ? 'bg-[#2A3942] border-[#374248] text-white' : 'bg-white border-gray-200 text-gray-900'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowEmojiPicker(!showEmojiPicker)}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full ${
                showEmojiPicker ? 'text-[#00A884]' : 'text-gray-400 hover:text-gray-200'
              }`}
              title="Emoji"
            >
              <Smile className="w-5 h-5" />
            </button>

            <input
              ref={textInputRef}
              type="text"
              value={inputText}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendText()}
              placeholder="Ketik pesan..."
              className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none placeholder-gray-400 py-1.5"
            />

            <button
              type="button"
              onClick={() => setShowAttachMenu(!showAttachMenu)}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full transition-transform ${
                showAttachMenu ? 'rotate-45 text-[#00A884]' : 'text-gray-400 hover:text-gray-200'
              }`}
              title="Lampirkan File"
            >
              <Paperclip className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full text-gray-400 hover:text-gray-200"
              title="Kamera Foto Cepat"
            >
              <CameraIcon className="w-5 h-5" />
            </button>
          </div>

          <button
            type="button"
            onClick={inputText.trim() ? () => handleSendText() : handleStartVoiceRecording}
            className="w-12 h-12 bg-[#00A884] hover:bg-[#008f72] text-white rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95 flex-shrink-0"
            title={inputText.trim() ? 'Kirim Pesan' : 'Rekam Pesan Suara'}
          >
            {inputText.trim() ? <Send className="w-5 h-5 ml-0.5" /> : <Mic className="w-5 h-5" />}
          </button>
        </div>
      )}
    </div>
  );
};
