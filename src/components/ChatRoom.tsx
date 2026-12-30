import React, { useState, useRef, useEffect } from 'react';
import { Chat, Message, UserProfile } from '../types';
import {
  ArrowLeft,
  Video,
  Phone,
  PhoneMissed,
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
  Pencil,
  Forward,
  Search,
  Clock,
  Info,
  Play,
  Pause,
  Ban,
  ChevronUp,
  ChevronDown,
  Share2,
  Package,
  FileArchive,
  Film,
  Music,
  FileSpreadsheet,
  File as FileGenericIcon,
  AlertCircle,
  RotateCcw,
  Pin,
} from 'lucide-react';
import { getFileBlobFromLocalDb, getFileDataUrlFromLocalDb, blobToDataUrl } from '../utils/fileStorage';
import { supabaseSignaling, GroupMemberRow } from '../utils/supabaseClient';

interface ChatRoomProps {
  chat: Chat;
  messages: Message[];
  currentUser: UserProfile;
  isPeerOnline?: boolean;
  isPeerTyping?: 'typing' | 'recording' | false;
  darkMode: boolean;
  forwardTargets?: Chat[];
  onBack: () => void;
  onSendMessage: (text: string, type?: any, extra?: any) => void;
  onRetryMessage?: (msg: Message) => void;
  onSendFile?: (
    file: File,
    caption?: string,
    replyTo?: { id: string; senderName: string; text: string }
  ) => Promise<void>;
  onTypingChange?: (isTyping: boolean, mode?: 'typing' | 'recording') => void;
  onStartCall: (type: 'voice' | 'video') => void;
  onToggleStarMessage: (msgId: string) => void;
  onTogglePinMessage?: (msgId: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onDeleteMessageForEveryone?: (msgId: string) => void;
  onEditMessage?: (msgId: string, newText: string) => void;
  onForwardMessage?: (msg: Message, targetChatId: string) => void;
  onSetDisappearing?: (seconds: number) => void;
  onAddReaction: (msgId: string, emoji: string) => void;
  onClearChat: (chatId: string) => void;
  onDeleteContact: (contactId: string) => void;
  onRenameGroup?: (groupId: string, newName: string) => Promise<{ ok: boolean; error?: string }>;
  onEditContact?: (nrp: string, newName: string) => Promise<{ ok: boolean; error?: string }>;
  activeGroupCall?: {
    groupId: string;
    groupName: string;
    callType: 'voice' | 'video';
    timestamp: number;
  } | null;
  onJoinGroupCall?: (groupId: string, groupName: string, callType: 'voice' | 'video') => void;
  onDismissGroupCallBanner?: () => void;
  openInfoInitially?: boolean;
}

const VoiceNotePlayer: React.FC<{
  mediaUrl?: string;
  duration?: number;
  isMe: boolean;
  darkMode: boolean;
}> = ({ mediaUrl, duration = 0, isMe, darkMode }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(duration);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      audio.play().catch(() => {});
    }
  };

  const fmt = (sec: number) => {
    const safe = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(safe / 60);
    const s = (safe % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const progressPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <div className="my-1 min-w-[210px] sm:min-w-[240px]">
      {mediaUrl && (
        <audio
          ref={audioRef}
          src={mediaUrl}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
          }}
          onLoadedMetadata={() => {
            const d = audioRef.current?.duration;
            if (d && Number.isFinite(d) && d > 0) {
              setTotalDuration(Math.round(d));
            }
          }}
          onTimeUpdate={() => {
            if (audioRef.current) {
              setCurrentTime(audioRef.current.currentTime);
            }
          }}
          className="hidden"
        />
      )}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!mediaUrl}
          className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-transform active:scale-95 ${
            isMe
              ? 'bg-[#00A884] text-white'
              : 'bg-[#00A884] text-white'
          }`}
          title={isPlaying ? 'Jeda' : 'Putar'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div
            onClick={(e) => {
              const audio = audioRef.current;
              if (!audio || !totalDuration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              audio.currentTime = ratio * totalDuration;
              setCurrentTime(audio.currentTime);
            }}
            className="h-5 flex items-center gap-[3px] cursor-pointer relative"
          >
            {[38, 65, 92, 52, 78, 44, 88, 60, 72, 48, 95, 58, 82, 42, 70, 50, 84, 62].map((h, idx, arr) => {
              const barPct = ((idx + 1) / arr.length) * 100;
              const active = barPct <= progressPct;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.round((h / 100) * 18)}px` }}
                  className={`flex-1 rounded-full transition-colors ${
                    active
                      ? 'bg-[#00A884]'
                      : darkMode
                      ? 'bg-white/25'
                      : 'bg-black/20'
                  }`}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] opacity-75 tabular-nums mt-0.5">
            <span>{isPlaying ? fmt(currentTime) : fmt(totalDuration)}</span>
            <span>Pesan Suara</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ChatRoom: React.FC<ChatRoomProps> = ({
  chat,
  messages,
  currentUser,
  isPeerOnline = false,
  isPeerTyping = false,
  darkMode,
  forwardTargets = [],
  onBack,
  onSendMessage,
  onRetryMessage,
  onSendFile,
  onTypingChange,
  onStartCall,
  onToggleStarMessage,
  onTogglePinMessage,
  onDeleteMessage,
  onDeleteMessageForEveryone,
  onEditMessage,
  onForwardMessage,
  onSetDisappearing,
  onAddReaction,
  onClearChat,
  onDeleteContact,
  onRenameGroup,
  onEditContact,
  activeGroupCall = null,
  onJoinGroupCall,
  onDismissGroupCallBanner,
  openInfoInitially = false,
}) => {
  const [inputText, setInputText] = useState('');
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: string; senderName: string; text: string } | null>(null);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const [showContactInfo, setShowContactInfo] = useState(openInfoInitially);
  const [showAvatarLightbox, setShowAvatarLightbox] = useState(false);
  const [activePinnedIndex, setActivePinnedIndex] = useState(0);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [groupMembers, setGroupMembers] = useState<GroupMemberRow[]>([]);
  const [loadingGroupMembers, setLoadingGroupMembers] = useState(false);
  const [isEditingGroupName, setIsEditingGroupName] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState(chat.name);
  const [savingGroupName, setSavingGroupName] = useState(false);
  const [groupNameError, setGroupNameError] = useState<string | null>(null);
  const [shareToast, setShareToast] = useState<string | null>(null);
  const [backupPhone, setBackupPhone] = useState<string>('');
  const [isEditingBackupPhone, setIsEditingBackupPhone] = useState(false);
  const [backupPhoneDraft, setBackupPhoneDraft] = useState('');

  const showTempShareToast = (msg: string) => {
    setShareToast(msg);
    setTimeout(() => {
      setShareToast((cur) => (cur === msg ? null : cur));
    }, 3000);
  };

  useEffect(() => {
    if (chat.isGroup) {
      setBackupPhone('');
      setBackupPhoneDraft('');
      setIsEditingBackupPhone(false);
      return;
    }
    try {
      const raw = localStorage.getItem('waau_contact_phones');
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      const stored = String(map[chat.id] || chat.phone || '').trim();
      setBackupPhone(stored);
      setBackupPhoneDraft(stored);
    } catch {
      const fallback = String(chat.phone || '').trim();
      setBackupPhone(fallback);
      setBackupPhoneDraft(fallback);
    }
    setIsEditingBackupPhone(false);
  }, [chat.id, chat.isGroup, chat.phone, showContactInfo]);

  const handleSaveBackupPhone = () => {
    const cleaned = backupPhoneDraft.replace(/[^\d+]/g, '').slice(0, 20);
    setBackupPhone(cleaned);
    setBackupPhoneDraft(cleaned);
    setIsEditingBackupPhone(false);
    try {
      const raw = localStorage.getItem('waau_contact_phones');
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      if (cleaned) {
        map[chat.id] = cleaned;
      } else {
        delete map[chat.id];
      }
      localStorage.setItem('waau_contact_phones', JSON.stringify(map));
    } catch {}
    showTempShareToast(cleaned ? 'Nomor telepon cadangan disimpan' : 'Nomor telepon cadangan dihapus');
  };

  const normalizeWaDigits = (raw: string): string => {
    let digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) {
      digits = '62' + digits.slice(1);
    } else if (digits.startsWith('8')) {
      digits = '62' + digits;
    }
    return digits.length >= 8 ? digits : '';
  };

  const normalizeTelHref = (raw: string): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const hasPlus = trimmed.startsWith('+');
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 6) return '';
    return hasPlus ? `+${digits}` : digits;
  };

  useEffect(() => {
    if (openInfoInitially) {
      setShowContactInfo(true);
    }
  }, [openInfoInitially, chat.id]);

  useEffect(() => {
    setGroupNameDraft(chat.name);
    setGroupNameError(null);
    setIsEditingGroupName(false);
  }, [chat.id, chat.name, showContactInfo]);

  const handleSaveGroupName = async () => {
    const trimmed = groupNameDraft.trim();
    if (!trimmed) {
      setGroupNameError(chat.isGroup ? 'Nama grup tidak boleh kosong.' : 'Nama kontak tidak boleh kosong.');
      return;
    }
    if (chat.isGroup) {
      if (!onRenameGroup) {
        setIsEditingGroupName(false);
        return;
      }
      setSavingGroupName(true);
      setGroupNameError(null);
      const res = await onRenameGroup(chat.id, trimmed);
      setSavingGroupName(false);
      if (!res.ok && res.error) {
        setGroupNameError(res.error);
        return;
      }
      setIsEditingGroupName(false);
      return;
    }
    if (!onEditContact) {
      setIsEditingGroupName(false);
      return;
    }
    setSavingGroupName(true);
    setGroupNameError(null);
    const res = await onEditContact(chat.id, trimmed);
    setSavingGroupName(false);
    if (!res.ok && res.error) {
      setGroupNameError(res.error);
      return;
    }
    setIsEditingGroupName(false);
  };

  // Resolve nama anggota dari profil sendiri, peserta lokal, maupun daftar kontak jika group_members hanya menyimpan NRP
  const enrichMemberName = (m: GroupMemberRow): GroupMemberRow => {
    const looksGeneric = !m.name || m.name === `Prajurit (${m.nrp})`;
    if (!looksGeneric) return m;
    if (m.nrp === currentUser.id) {
      return { ...m, name: currentUser.name, rank: currentUser.rank, unit: currentUser.unit };
    }
    const fromParticipant = chat.participants?.find((p) => p.id === m.nrp);
    if (fromParticipant && fromParticipant.name && fromParticipant.name !== `Prajurit (${m.nrp})`) {
      return { ...m, name: fromParticipant.name, rank: m.rank || fromParticipant.rank, unit: m.unit || fromParticipant.unit };
    }
    const fromDirectory = forwardTargets.find((t) => !t.isGroup && t.id === m.nrp);
    if (fromDirectory && fromDirectory.name) {
      return { ...m, name: fromDirectory.name, rank: m.rank || fromDirectory.rank, unit: m.unit || fromDirectory.unit };
    }
    return m;
  };

  // Ambil daftar anggota grup langsung dari Supabase group_members
  useEffect(() => {
    if (!chat.isGroup) {
      setGroupMembers([]);
      return;
    }
    let cancelled = false;
    const loadMembers = async () => {
      setLoadingGroupMembers(true);
      const rows = await supabaseSignaling.fetchGroupMembers(chat.id);
      if (cancelled) return;
      if (rows.length > 0) {
        setGroupMembers(rows);
      } else if (Array.isArray(chat.participants) && chat.participants.length > 0) {
        setGroupMembers(
          chat.participants.map((p) => ({
            groupId: chat.id,
            nrp: p.id,
            name: p.name,
            rank: p.rank,
            unit: p.unit,
          }))
        );
      } else {
        setGroupMembers([]);
      }
      setLoadingGroupMembers(false);
    };
    void loadMembers();
    return () => {
      cancelled = true;
    };
  }, [chat.id, chat.isGroup, showContactInfo, chat.participants]);

  const resolvedGroupMembers: GroupMemberRow[] = (
    groupMembers.length > 0
      ? groupMembers
      : Array.isArray(chat.participants)
        ? chat.participants.map((p) => ({
            groupId: chat.id,
            nrp: p.id,
            name: p.name,
            rank: p.rank,
            unit: p.unit,
          }))
        : []
  ).map(enrichMemberName);
  const groupMemberCount = resolvedGroupMembers.length;

  // Pre-send universal file preview state
  const [pendingFile, setPendingFile] = useState<{
    file: File;
    name: string;
    sizeStr: string;
    mimeType: string;
    ext: string;
    isChunked: boolean;
  } | null>(null);
  const [isSendingFile, setIsSendingFile] = useState(false);
  const [fileSendError, setFileSendError] = useState<string | null>(null);

  // Modern WA modals inside ChatRoom
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [previewImageMsg, setPreviewImageMsg] = useState<Message | null>(null);
  const [deleteDialogMsg, setDeleteDialogMsg] = useState<Message | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [infoMsg, setInfoMsg] = useState<Message | null>(null);
  const [showDisappearingModal, setShowDisappearingModal] = useState(false);

  // Clean Back-button handling for inner modals/lightboxes inside ChatRoom
  const hasInnerOverlay = Boolean(
    showAvatarLightbox ||
      previewImageMsg ||
      deleteDialogMsg ||
      infoMsg ||
      forwardMsg ||
      showDisappearingModal ||
      showContactInfo ||
      selectedMessage
  );

  useEffect(() => {
    if (!hasInnerOverlay) return;
    try {
      window.history.pushState({ waauChatInnerOverlay: true }, '');
    } catch {}
  }, [
    showAvatarLightbox,
    previewImageMsg,
    deleteDialogMsg,
    infoMsg,
    forwardMsg,
    showDisappearingModal,
    showContactInfo,
    selectedMessage,
    hasInnerOverlay,
  ]);

  useEffect(() => {
    if (!hasInnerOverlay) return;
    const onPopState = (e: PopStateEvent) => {
      if (showAvatarLightbox) {
        e.stopImmediatePropagation();
        setShowAvatarLightbox(false);
      } else if (previewImageMsg) {
        e.stopImmediatePropagation();
        setPreviewImageMsg(null);
      } else if (deleteDialogMsg) {
        e.stopImmediatePropagation();
        setDeleteDialogMsg(null);
      } else if (infoMsg) {
        e.stopImmediatePropagation();
        setInfoMsg(null);
      } else if (forwardMsg) {
        e.stopImmediatePropagation();
        setForwardMsg(null);
      } else if (showDisappearingModal) {
        e.stopImmediatePropagation();
        setShowDisappearingModal(false);
      } else if (showContactInfo) {
        e.stopImmediatePropagation();
        setShowContactInfo(false);
      } else if (selectedMessage) {
        e.stopImmediatePropagation();
        setSelectedMessage(null);
      }
    };
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, [
    hasInnerOverlay,
    showAvatarLightbox,
    previewImageMsg,
    deleteDialogMsg,
    infoMsg,
    forwardMsg,
    showDisappearingModal,
    showContactInfo,
    selectedMessage,
  ]);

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
    if (!showInChatSearch) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isPeerTyping, showInChatSearch]);

  // Clear typing signal when leaving chat room
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      onTypingChange?.(false, 'typing');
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

  const scrollToMessageById = (msgId: string) => {
    const el = document.getElementById(`msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(msgId);
      setTimeout(() => setHighlightedMsgId((cur) => (cur === msgId ? null : cur)), 1500);
    }
  };

  const searchMatches = inChatQuery.trim()
    ? messages.filter(
        (m) =>
          !m.isDeleted &&
          (m.text.toLowerCase().includes(inChatQuery.trim().toLowerCase()) ||
            (m.fileName && m.fileName.toLowerCase().includes(inChatQuery.trim().toLowerCase())))
      )
    : [];

  useEffect(() => {
    if (searchMatches.length > 0) {
      const idx = Math.min(activeSearchIndex, searchMatches.length - 1);
      scrollToMessageById(searchMatches[idx].id);
    }
  }, [inChatQuery, activeSearchIndex]);

  const handleInputChange = (val: string) => {
    setInputText(val);

    if (!chat.isGroup && onTypingChange && !editingMessage) {
      const now = Date.now();
      if (val.trim().length > 0) {
        if (now - lastTypingEmitRef.current > 1500) {
          onTypingChange(true, 'typing');
          lastTypingEmitRef.current = now;
        }
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
          onTypingChange(false, 'typing');
          lastTypingEmitRef.current = 0;
        }, 2400);
      } else {
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        onTypingChange(false, 'typing');
        lastTypingEmitRef.current = 0;
      }
    }
  };

  const handleSendText = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (pendingFile && !editingMessage) {
      void handleConfirmSendPendingFile();
      return;
    }
    const trimmed = inputText.trim();
    if (!trimmed) return;

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    onTypingChange?.(false, 'typing');
    lastTypingEmitRef.current = 0;

    if (editingMessage) {
      onEditMessage?.(editingMessage.id, trimmed);
      setEditingMessage(null);
      setInputText('');
      setShowEmojiPicker(false);
      return;
    }

    onSendMessage(trimmed, 'text', { replyTo: replyingTo || undefined });
    setInputText('');
    setReplyingTo(null);
    setShowEmojiPicker(false);
  };

  const getReplyPreviewText = (msg: Message): string => {
    if (msg.isDeleted) return 'Pesan ini telah dihapus';
    if (msg.type === 'image') return 'Foto';
    if (msg.type === 'voice') return `Pesan Suara (${msg.duration || 0}s)`;
    if (msg.type === 'document') return msg.fileName || 'Dokumen';
    if (msg.type === 'location') return 'Lokasi GPS';
    if (msg.type === 'missed_call') return msg.text || 'Panggilan tak terjawab';
    return msg.text;
  };

  const triggerReplyTo = (msg: Message) => {
    const isMe = msg.senderId === 'ME' || msg.senderId === currentUser.id;
    setEditingMessage(null);
    setReplyingTo({
      id: msg.id,
      senderName: isMe ? 'Anda' : msg.senderName || chat.name,
      text: getReplyPreviewText(msg),
    });
    setSelectedMessage(null);
    setTimeout(() => textInputRef.current?.focus(), 50);
  };

  const triggerEditMessage = (msg: Message) => {
    setReplyingTo(null);
    setEditingMessage(msg);
    setInputText(msg.text);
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
    }
    e.target.value = '';
  };

  const formatFileSizeLabel = (bytes: number): string => {
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    return `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`;
  };

  const handleDocFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowAttachMenu(false);
    setFileSendError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = (file.name.split('.').pop() || '').toUpperCase();
    const mimeType = inferMimeType(file.name, file.type);
    const sizeStr = formatFileSizeLabel(file.size);

    setPendingFile({
      file,
      name: file.name,
      sizeStr,
      mimeType,
      ext: ext || 'FILE',
      isChunked: file.size >= 400 * 1024,
    });
    e.target.value = '';
  };

  const handleConfirmSendPendingFile = async () => {
    if (!pendingFile || isSendingFile) return;
    const target = pendingFile;
    const caption = inputText.trim();
    const currentReply = replyingTo || undefined;

    setFileSendError(null);
    setIsSendingFile(true);
    setPendingFile(null);
    setInputText('');
    setReplyingTo(null);
    setShowEmojiPicker(false);

    try {
      if (onSendFile) {
        await onSendFile(target.file, caption || undefined, currentReply);
      } else {
        const reader = new FileReader();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = reject;
          reader.readAsDataURL(target.file);
        });
        onSendMessage(caption || target.name, 'document', {
          fileName: target.name,
          fileSize: target.sizeStr,
          mediaUrl: dataUrl,
          mimeType: target.mimeType,
          replyTo: currentReply,
        });
      }
    } catch (err: any) {
      console.error('Failed to send file:', err);
      setFileSendError(
        err?.message || `Gagal mengirim ${target.name}. Pastikan koneksi internet stabil.`
      );
    } finally {
      setIsSendingFile(false);
    }
  };

  // Real GPS location via Geolocation API
  const handleSendRealLocation = () => {
    setShowAttachMenu(false);
    if (!navigator.geolocation) return;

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
      () => {},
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
      if (!chat.isGroup) {
        onTypingChange?.(true, 'recording');
      }
    } catch (err) {
      console.error('Failed to access microphone for recording:', err);
    }
  };

  const handleStopAndSendVoiceNote = () => {
    if (!chat.isGroup) {
      onTypingChange?.(false, 'typing');
    }
    if (mediaRecorderRef.current) {
      const finalSecs = Math.max(1, recordingSeconds);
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
    if (!chat.isGroup) {
      onTypingChange?.(false, 'typing');
    }
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stream.getTracks().forEach((track) => track.stop());
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {}
    }
    setIsRecording(false);
  };

  const inferMimeType = (fileName: string, mimeType?: string): string => {
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const map: Record<string, string> = {
      apk: 'application/vnd.android.package-archive',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain',
      csv: 'text/csv',
      zip: 'application/zip',
      rar: 'application/vnd.rar',
      '7z': 'application/x-7z-compressed',
      mp4: 'video/mp4',
      mkv: 'video/x-matroska',
      '3gp': 'video/3gpp',
      mov: 'video/quicktime',
      avi: 'video/x-msvideo',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      aac: 'audio/aac',
      m4a: 'audio/mp4',
      ogg: 'audio/ogg',
      webm: 'audio/webm',
    };
    if (ext === 'apk') return 'application/vnd.android.package-archive';
    if (mimeType && mimeType.trim() && mimeType !== 'application/octet-stream') {
      return mimeType.trim();
    }
    return map[ext] || mimeType || 'application/octet-stream';
  };

  const getFileVisualMeta = (fileName?: string, mimeType?: string) => {
    const name = fileName || '';
    const ext = (name.split('.').pop() || '').toLowerCase();
    const resolvedMime = inferMimeType(name, mimeType).toLowerCase();

    if (ext === 'apk' || resolvedMime === 'application/vnd.android.package-archive') {
      return {
        label: 'APK',
        isApk: true,
        bgClass: 'bg-emerald-600 text-white',
        Icon: Package,
      };
    }
    if (ext === 'zip' || ext === 'rar' || ext === '7z' || resolvedMime.includes('zip') || resolvedMime.includes('compressed')) {
      return {
        label: ext ? ext.toUpperCase() : 'ZIP',
        isApk: false,
        bgClass: 'bg-amber-600 text-white',
        Icon: FileArchive,
      };
    }
    if (ext === 'pdf' || resolvedMime === 'application/pdf') {
      return {
        label: 'PDF',
        isApk: false,
        bgClass: 'bg-red-600 text-white',
        Icon: FileText,
      };
    }
    if (ext === 'xls' || ext === 'xlsx' || ext === 'csv' || resolvedMime.includes('spreadsheet') || resolvedMime.includes('excel')) {
      return {
        label: ext ? ext.toUpperCase() : 'XLS',
        isApk: false,
        bgClass: 'bg-green-700 text-white',
        Icon: FileSpreadsheet,
      };
    }
    if (ext === 'doc' || ext === 'docx' || ext === 'ppt' || ext === 'pptx' || ext === 'txt') {
      return {
        label: ext.toUpperCase(),
        isApk: false,
        bgClass: 'bg-blue-600 text-white',
        Icon: FileText,
      };
    }
    if (resolvedMime.startsWith('video/') || ['mp4', 'mkv', '3gp', 'mov', 'avi'].includes(ext)) {
      return {
        label: ext ? ext.toUpperCase() : 'VIDEO',
        isApk: false,
        bgClass: 'bg-purple-600 text-white',
        Icon: Film,
      };
    }
    if (resolvedMime.startsWith('audio/') || ['mp3', 'wav', 'aac', 'm4a', 'ogg'].includes(ext)) {
      return {
        label: ext ? ext.toUpperCase() : 'AUDIO',
        isApk: false,
        bgClass: 'bg-pink-600 text-white',
        Icon: Music,
      };
    }
    if (resolvedMime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
      return {
        label: ext ? ext.toUpperCase() : 'FOTO',
        isApk: false,
        bgClass: 'bg-indigo-600 text-white',
        Icon: ImageIcon,
      };
    }
    return {
      label: ext ? ext.toUpperCase().slice(0, 5) : 'FILE',
      isApk: false,
      bgClass: 'bg-slate-600 text-white',
      Icon: FileGenericIcon,
    };
  };

  const resolveBase64Payload = async (dataUrl?: string, fileId?: string): Promise<string> => {
    if (dataUrl && dataUrl.startsWith('data:')) return dataUrl;
    if (fileId) {
      const dbDataUrl = await getFileDataUrlFromLocalDb(fileId);
      if (dbDataUrl) return dbDataUrl;
    }
    if (dataUrl) {
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      return await blobToDataUrl(blob);
    }
    throw new Error('Data file lokal tidak tersedia');
  };

  const resolvePlayableOrDownloadUrl = async (dataUrl?: string, fileId?: string): Promise<string | null> => {
    if (fileId) {
      const blob = await getFileBlobFromLocalDb(fileId);
      if (blob) {
        return URL.createObjectURL(blob);
      }
    }
    return dataUrl || null;
  };

  const sendLargePayloadToBridge = (
    bridge: any,
    action: 'open' | 'share' | 'save',
    base64DataUrl: string,
    name: string,
    mimeType: string
  ): boolean => {
    const canChunkedBridge =
      typeof bridge.beginBridgeFile === 'function' &&
      typeof bridge.appendBridgeFileChunk === 'function' &&
      ((action === 'open' && typeof bridge.finishOpenBridgeFile === 'function') ||
        (action === 'share' && typeof bridge.finishShareBridgeFile === 'function') ||
        (action === 'save' && typeof bridge.finishSaveBridgeFile === 'function'));

    if (!canChunkedBridge) return false;

    const cleanBase64 = base64DataUrl.includes(',') ? base64DataUrl.split(',', 2)[1] : base64DataUrl;
    const token = bridge.beginBridgeFile(name, mimeType);
    if (!token || String(token).startsWith('ERROR:')) return false;

    const BRIDGE_CHUNK_CHARS = 512 * 1024;
    for (let offset = 0; offset < cleanBase64.length; offset += BRIDGE_CHUNK_CHARS) {
      const slice = cleanBase64.slice(offset, offset + BRIDGE_CHUNK_CHARS);
      const res = bridge.appendBridgeFileChunk(token, slice);
      if (res && String(res).startsWith('ERROR:')) {
        return false;
      }
    }

    if (action === 'open') {
      bridge.finishOpenBridgeFile(token, name, mimeType);
    } else if (action === 'share') {
      bridge.finishShareBridgeFile(token, name, mimeType);
    } else {
      bridge.finishSaveBridgeFile(token, name, mimeType);
    }
    return true;
  };

  // Enhanced Download / Save file helper for AndroidBridge.saveFile / saveBase64File
  const handleDownloadFile = async (
    dataUrl?: string,
    fileName?: string,
    mimeType?: string,
    fileId?: string
  ) => {
    if (!dataUrl && !fileId) return;
    const name = fileName || 'whatsappau_file';
    const type = inferMimeType(name, mimeType);
    const bridge = (window as any).AndroidBridge;

    if (bridge && (typeof bridge.saveFile === 'function' || typeof bridge.saveBase64File === 'function')) {
      try {
        const base64Data = await resolveBase64Payload(dataUrl, fileId);
        if (base64Data.length > 1500000 && sendLargePayloadToBridge(bridge, 'save', base64Data, name, type)) {
          return;
        }
        if (typeof bridge.saveFile === 'function') {
          bridge.saveFile(base64Data, name, type);
        } else {
          bridge.saveBase64File(base64Data, name, type);
        }
        return;
      } catch (err) {
        console.warn('AndroidBridge saveFile invocation error:', err);
      }
    }

    const resolvedUrl = await resolvePlayableOrDownloadUrl(dataUrl, fileId);
    if (!resolvedUrl) return;
    const link = document.createElement('a');
    link.href = resolvedUrl;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (resolvedUrl !== dataUrl && resolvedUrl.startsWith('blob:')) {
      setTimeout(() => URL.revokeObjectURL(resolvedUrl), 30000);
    }
  };

  // Native Android Open / Install File via FileProvider + Intent.ACTION_VIEW
  const handleOpenFile = async (
    dataUrl?: string,
    fileName?: string,
    mimeType?: string,
    fileId?: string
  ) => {
    if (!dataUrl && !fileId) return;
    const name = fileName || 'whatsappau_dokumen';
    const type = inferMimeType(name, mimeType);
    const bridge = (window as any).AndroidBridge;

    if (bridge && typeof bridge.openFileFromBase64 === 'function') {
      try {
        const base64Data = await resolveBase64Payload(dataUrl, fileId);
        if (base64Data.length > 1500000 && sendLargePayloadToBridge(bridge, 'open', base64Data, name, type)) {
          return;
        }
        bridge.openFileFromBase64(base64Data, name, type);
        return;
      } catch (err) {
        console.warn('AndroidBridge openFileFromBase64 error:', err);
      }
    }

    try {
      const resolvedUrl = await resolvePlayableOrDownloadUrl(dataUrl, fileId);
      if (!resolvedUrl) return;
      const resp = await fetch(resolvedUrl);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        await handleDownloadFile(resolvedUrl, name, type, fileId);
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch {
      await handleDownloadFile(dataUrl, name, type, fileId);
    }
  };

  // Native Android Share File via FileProvider + Intent.ACTION_SEND
  const handleShareFile = async (
    dataUrl?: string,
    fileName?: string,
    mimeType?: string,
    fileId?: string
  ) => {
    if (!dataUrl && !fileId) return;
    const name = fileName || 'whatsappau_file';
    const type = inferMimeType(name, mimeType);
    const bridge = (window as any).AndroidBridge;

    if (bridge && typeof bridge.shareFileFromBase64 === 'function') {
      try {
        const base64Data = await resolveBase64Payload(dataUrl, fileId);
        if (base64Data.length > 1500000 && sendLargePayloadToBridge(bridge, 'share', base64Data, name, type)) {
          return;
        }
        bridge.shareFileFromBase64(base64Data, name, type);
        return;
      } catch (err) {
        console.warn('AndroidBridge shareFileFromBase64 error:', err);
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const resolvedUrl = await resolvePlayableOrDownloadUrl(dataUrl, fileId);
        if (resolvedUrl) {
          const resp = await fetch(resolvedUrl);
          const blob = await resp.blob();
          const file = new File([blob], name, { type });
          if (!navigator.canShare || navigator.canShare({ files: [file] })) {
            await navigator.share({ title: name, files: [file] });
            return;
          }
        }
      } catch (err) {
        console.warn('Web Share API error:', err);
      }
    }

    await handleDownloadFile(dataUrl, name, type, fileId);
  };

  // Share any decrypted message (text, image, document, voice, location, contact) to WA, Telegram, Email, SMS
  const handleShareMessage = async (msg: Message) => {
    if (msg.isDeleted) return;

    const buildShareText = (): string => {
      if (msg.type === 'location' && msg.location) {
        return `${msg.location.address || 'Lokasi'}\nhttps://maps.google.com/?q=${msg.location.lat},${msg.location.lng}`;
      }
      if (msg.type === 'contact' && msg.contact) {
        return `${msg.contact.name}${msg.contact.unit ? ` (${msg.contact.unit})` : ''}\nTelp: ${msg.contact.phone}`;
      }
      if (msg.type === 'document') {
        const fname = msg.fileName || 'Dokumen';
        return msg.text && msg.text.trim() !== fname.trim() ? `${fname}\n${msg.text}` : fname;
      }
      return msg.text || '';
    };

    const shareText = buildShareText();
    const hasFile =
      (msg.type === 'image' || msg.type === 'document' || msg.type === 'voice') &&
      Boolean(msg.mediaUrl || msg.fileId);

    const capShare = (window as any).Capacitor?.Plugins?.Share;

    // 1. File messages: try native AndroidBridge or Web Share API with files
    if (hasFile) {
      const name =
        msg.fileName ||
        (msg.type === 'image'
          ? `foto_${msg.id}.jpg`
          : msg.type === 'voice'
          ? `suara_${msg.id}.ogg`
          : `file_${msg.id}`);
      const type = inferMimeType(
        name,
        msg.mimeType || (msg.type === 'image' ? 'image/jpeg' : msg.type === 'voice' ? 'audio/ogg' : undefined)
      );
      const bridge = (window as any).AndroidBridge;

      if (bridge && typeof bridge.shareFileFromBase64 === 'function') {
        try {
          const base64Data = await resolveBase64Payload(msg.mediaUrl, msg.fileId);
          if (base64Data.length > 1500000 && sendLargePayloadToBridge(bridge, 'share', base64Data, name, type)) {
            return;
          }
          bridge.shareFileFromBase64(base64Data, name, type);
          return;
        } catch (err) {
          console.warn('AndroidBridge shareFileFromBase64 fallback:', err);
        }
      }

      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          const resolvedUrl = await resolvePlayableOrDownloadUrl(msg.mediaUrl, msg.fileId);
          if (resolvedUrl) {
            const resp = await fetch(resolvedUrl);
            const blob = await resp.blob();
            const file = new File([blob], name, { type });
            if (!navigator.canShare || navigator.canShare({ files: [file] })) {
              const payload: ShareData = { title: name, files: [file] };
              if (shareText && msg.type !== 'document' && shareText !== name) {
                payload.text = shareText;
              }
              await navigator.share(payload);
              return;
            }
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
          console.warn('Web Share API file share fallback:', err);
        }
      }
    }

    // 2. Text / fallback via Capacitor Share plugin (if running in Capacitor APK)
    if (shareText && capShare && typeof capShare.share === 'function') {
      try {
        await capShare.share({
          title: 'WhatsappAU',
          text: shareText,
          dialogTitle: 'Bagikan ke Aplikasi Lain',
        });
        return;
      } catch (err: any) {
        if (err?.message && /cancel/i.test(String(err.message))) return;
      }
    }

    // 3. Text / fallback via Web Share API
    if (shareText && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'WhatsappAU', text: shareText });
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    // 4. Safe fallback: copy text to clipboard (or download file if only file exists)
    if (shareText && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareText);
        showTempShareToast('Teks disalin — siap ditempel di WA / Telegram');
        return;
      } catch {}
    }

    if (hasFile) {
      await handleDownloadFile(msg.mediaUrl, msg.fileName, msg.mimeType, msg.fileId);
      showTempShareToast('File diunduh — siap dibagikan');
      return;
    }

    showTempShareToast('Perangkat tidak mendukung fitur berbagi langsung');
  };

  const reactionEmojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🫡'];
  const pickerEmojis = ['👍', '❤️', '😂', '🫡', '🙏', '🔥', '✈️', '🎯', '✅', '🛡️', '💪', '👌'];
  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

  const isSelectedMe = selectedMessage
    ? selectedMessage.senderId === 'ME' || selectedMessage.senderId === currentUser.id
    : false;

  const canEditSelected =
    Boolean(selectedMessage) &&
    isSelectedMe &&
    selectedMessage?.type === 'text' &&
    !selectedMessage?.isDeleted &&
    Boolean(onEditMessage);

  const disappearingLabel =
    chat.disappearingSeconds === 86400
      ? '24j'
      : chat.disappearingSeconds === 604800
      ? '7h'
      : null;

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
        accept="*/*"
        className="hidden"
        onChange={handleDocFileChange}
      />

      {/* Chat Room Header */}
      {selectedMessage ? (
        <header
          className={`flex items-center justify-between gap-1 px-2 pt-2.5 pb-2 shadow-sm z-30 flex-shrink-0 ${
            darkMode ? 'bg-[#1F2C34] text-white' : 'bg-[#008069] text-white'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedMessage(null)}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
              title="Batal pilih"
            >
              <X className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold tabular-nums whitespace-nowrap">
              1<span className="hidden sm:inline"> dipilih</span>
            </span>
          </div>

          <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0 justify-end">
            {!selectedMessage.isDeleted && (
              <button
                type="button"
                onClick={() => triggerReplyTo(selectedMessage)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
                title="Balas Pesan"
              >
                <CornerUpLeft className="w-[18px] h-[18px]" />
              </button>
            )}
            {canEditSelected && (
              <button
                type="button"
                onClick={() => triggerEditMessage(selectedMessage)}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
                title="Edit Pesan"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            {!selectedMessage.isDeleted && (
              <button
                type="button"
                onClick={() => {
                  setForwardMsg(selectedMessage);
                  setSelectedMessage(null);
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
                title="Teruskan"
              >
                <Forward className="w-[18px] h-[18px]" />
              </button>
            )}
            {!selectedMessage.isDeleted && (
              <button
                type="button"
                onClick={() => {
                  const target = selectedMessage;
                  setSelectedMessage(null);
                  void handleShareMessage(target);
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 text-[#25D366] shrink-0"
                title="Bagikan ke Aplikasi Lain"
              >
                <Share2 className="w-[17px] h-[17px]" />
              </button>
            )}
            {selectedMessage.type === 'text' && !selectedMessage.isDeleted && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(selectedMessage.text).catch(() => {});
                  setSelectedMessage(null);
                }}
                className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
                title="Salin Teks"
              >
                <Copy className="w-4 h-4" />
              </button>
            )}
            {!selectedMessage.isDeleted && (
              <button
                type="button"
                onClick={() => {
                  onToggleStarMessage(selectedMessage.id);
                  setSelectedMessage(null);
                }}
                className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0 ${
                  selectedMessage.isStarred ? 'text-amber-400' : ''
                }`}
                title="Beri Bintang"
              >
                <Star className="w-[18px] h-[18px]" />
              </button>
            )}
            {!selectedMessage.isDeleted && onTogglePinMessage && (
              <button
                type="button"
                onClick={() => {
                  onTogglePinMessage(selectedMessage.id);
                  setSelectedMessage(null);
                }}
                className={`w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0 ${
                  selectedMessage.isPinned ? 'text-[#25D366]' : ''
                }`}
                title={selectedMessage.isPinned ? 'Lepas Sematan' : 'Sematkan Pesan'}
              >
                <Pin className="w-[18px] h-[18px] rotate-45" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setInfoMsg(selectedMessage);
                setSelectedMessage(null);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
              title="Info Pesan"
            >
              <Info className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setDeleteDialogMsg(selectedMessage);
                setSelectedMessage(null);
              }}
              className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-red-500/20 text-red-400 shrink-0"
              title="Hapus Pesan"
            >
              <Trash2 className="w-[18px] h-[18px]" />
            </button>
          </div>
        </header>
      ) : showInChatSearch ? (
        <header
          className={`flex items-center gap-2 px-3 pt-2.5 pb-2 shadow-sm z-20 flex-shrink-0 ${
            darkMode ? 'bg-[#111B21] text-white border-b border-[#222D34]' : 'bg-white text-gray-900 border-b border-gray-200'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setShowInChatSearch(false);
              setInChatQuery('');
              setActiveSearchIndex(0);
            }}
            className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <input
            type="text"
            autoFocus
            value={inChatQuery}
            onChange={(e) => {
              setInChatQuery(e.target.value);
              setActiveSearchIndex(0);
            }}
            placeholder="Cari di dalam percakapan..."
            className="flex-1 bg-transparent text-sm py-2 focus:outline-none placeholder-gray-400"
          />
          {inChatQuery && (
            <div className="flex items-center gap-1 text-xs text-gray-400 tabular-nums">
              <span>
                {searchMatches.length > 0 ? `${activeSearchIndex + 1}/${searchMatches.length}` : '0'}
              </span>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() =>
                  setActiveSearchIndex((i) => (i - 1 + searchMatches.length) % Math.max(1, searchMatches.length))
                }
                className="p-1.5 rounded-full hover:bg-white/10 disabled:opacity-40"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => setActiveSearchIndex((i) => (i + 1) % Math.max(1, searchMatches.length))}
                className="p-1.5 rounded-full hover:bg-white/10 disabled:opacity-40"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}
        </header>
      ) : (
        <header
          className={`flex items-center justify-between gap-1 px-2 pt-2.5 pb-2 shadow-sm z-20 flex-shrink-0 ${
            darkMode ? 'bg-[#111B21] text-white border-b border-[#222D34]' : 'bg-[#FFFFFF] text-gray-900 border-b border-gray-200'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBack}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors flex-shrink-0"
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
                {disappearingLabel && (
                  <span
                    className="absolute -bottom-0.5 -left-0.5 w-4 h-4 rounded-full bg-[#111B21] border border-[#00A884] flex items-center justify-center"
                    title="Pesan Sementara Aktif"
                  >
                    <Clock className="w-2.5 h-2.5 text-[#00A884]" />
                  </span>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-bold leading-tight truncate">
                  {chat.name}
                  {!chat.isGroup && (
                    <span className="text-[11px] font-mono font-normal text-gray-400 ml-1 tabular-nums">
                      ({chat.id})
                    </span>
                  )}
                </h3>
                <p className="text-[11px] font-medium truncate mt-0.5">
                  {chat.isGroup ? (
                    <span className="text-[#00A884]">
                      {groupMemberCount > 0
                        ? `${groupMemberCount} Anggota`
                        : chat.unit || 'Grup Satuan Terenkripsi'}
                    </span>
                  ) : isPeerTyping === 'recording' ? (
                    <span className="text-[#25D366] font-semibold">Merekam audio...</span>
                  ) : isPeerTyping === 'typing' ? (
                    <span className="text-[#25D366] font-semibold">Sedang mengetik...</span>
                  ) : isPeerOnline ? (
                    <span className="text-[#25D366]">
                      Online · Terenkripsi P2P{disappearingLabel ? ` · ${disappearingLabel}` : ''}
                    </span>
                  ) : (
                    <span className="text-gray-400 tabular-nums">
                      NRP: {chat.id} · Terenkripsi P2P{disappearingLabel ? ` · ${disappearingLabel}` : ''}
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-0.5 relative flex-shrink-0">
            <button
              type="button"
              onClick={() => onStartCall('video')}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884] shrink-0"
              title="Video Call"
            >
              <Video className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => onStartCall('voice')}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-[#008069] dark:text-[#00A884] shrink-0"
              title="Voice Call"
            >
              <Phone className="w-5 h-5" />
            </button>
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setShowRoomMenu(!showRoomMenu)}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors text-gray-500 dark:text-gray-300"
                title="Opsi Chat"
              >
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z" />
                </svg>
              </button>

              {showRoomMenu && (
                <div
                  className={`absolute right-0 mt-2 w-56 max-w-[calc(100vw-24px)] rounded-xl shadow-2xl py-2 z-50 border ${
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
                    <span>{chat.isGroup ? 'Info Grup' : 'Info Kontak'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowRoomMenu(false);
                      setShowInChatSearch(true);
                    }}
                    className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5"
                  >
                    <Search className="w-4 h-4 text-[#00A884]" />
                    <span>Cari di Chat</span>
                  </button>
                  {onSetDisappearing && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowRoomMenu(false);
                        setShowDisappearingModal(true);
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-black/5 dark:hover:bg-white/5 text-xs font-semibold flex items-center gap-2.5"
                    >
                      <Clock className="w-4 h-4 text-[#00A884]" />
                      <span>Pesan Sementara</span>
                    </button>
                  )}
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

      {/* Contact / Group Info Modal */}
      {showContactInfo && (
        <div
          onClick={() => setShowContactInfo(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl max-h-[85dvh] overflow-y-auto flex flex-col ${
              darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowAvatarLightbox(true)}
              className="mx-auto mb-3 rounded-full focus:outline-none cursor-pointer group flex-shrink-0"
              title="Lihat foto layar penuh"
            >
              {chat.avatar ? (
                <img
                  src={chat.avatar}
                  alt={chat.name}
                  className="w-20 h-20 rounded-full object-cover border-4 border-[#00A884] shadow-lg bg-black group-hover:opacity-90 transition-opacity"
                />
              ) : (
                <div className="w-20 h-20 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-3xl group-hover:opacity-90 transition-opacity">
                  {getInitial(chat.name)}
                </div>
              )}
            </button>
            {((chat.isGroup && onRenameGroup) || (!chat.isGroup && onEditContact)) && isEditingGroupName ? (
              <div className="w-full space-y-2 flex-shrink-0">
                <input
                  type="text"
                  value={groupNameDraft}
                  onChange={(e) => setGroupNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveGroupName();
                  }}
                  placeholder={chat.isGroup ? 'Nama grup...' : 'Nama kontak...'}
                  maxLength={60}
                  autoFocus
                  className={`w-full px-3 py-2 rounded-xl border text-sm font-semibold text-center focus:outline-none focus:ring-2 focus:ring-[#00A884] ${
                    darkMode
                      ? 'bg-[#111B21] border-[#374248] text-white'
                      : 'bg-gray-50 border-gray-300 text-gray-900'
                  }`}
                />
                {groupNameError && (
                  <p className="text-[11px] text-red-400 break-words">{groupNameError}</p>
                )}
                <div className="flex gap-2 justify-center">
                  <button
                    type="button"
                    disabled={savingGroupName}
                    onClick={() => {
                      setIsEditingGroupName(false);
                      setGroupNameDraft(chat.name);
                      setGroupNameError(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-gray-600 text-white text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={savingGroupName}
                    onClick={() => void handleSaveGroupName()}
                    className="px-3.5 py-1.5 rounded-lg bg-[#00A884] text-white text-xs font-bold disabled:opacity-60"
                  >
                    {savingGroupName ? 'Menyimpan...' : 'Simpan Nama'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 flex-shrink-0">
                <h3 className="text-lg font-bold">{chat.name}</h3>
                {((chat.isGroup && onRenameGroup) || (!chat.isGroup && onEditContact)) && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupNameDraft(chat.name);
                      setGroupNameError(null);
                      setIsEditingGroupName(true);
                    }}
                    className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[#00A884]"
                    title={chat.isGroup ? 'Ubah Nama Grup' : 'Ubah Nama Kontak'}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            {chat.isGroup ? (
              <>
                <p className="text-xs text-[#00A884] font-semibold mt-1">
                  Info Grup · {groupMemberCount} Anggota
                </p>
                <p className="text-[11px] text-gray-400 mt-0.5 font-mono truncate">{chat.id}</p>

                <div className="mt-4 text-left flex-1 min-h-0 flex flex-col">
                  <div className="flex items-center justify-between mb-2 px-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                      Daftar Anggota ({groupMemberCount})
                    </span>
                    {loadingGroupMembers && (
                      <span className="text-[10px] text-[#00A884]">Memuat...</span>
                    )}
                  </div>
                  <div
                    className={`rounded-xl border divide-y overflow-y-auto max-h-56 ${
                      darkMode
                        ? 'bg-[#111B21]/70 border-[#374248] divide-[#2A3942]'
                        : 'bg-gray-50 border-gray-200 divide-gray-200'
                    }`}
                  >
                    {resolvedGroupMembers.length === 0 ? (
                      <p className="px-3 py-4 text-center text-xs text-gray-400">
                        {loadingGroupMembers
                          ? 'Mengambil daftar anggota dari server...'
                          : 'Belum ada data anggota grup.'}
                      </p>
                    ) : (
                      resolvedGroupMembers.map((member) => {
                        const isSelf = member.nrp === currentUser.id;
                        return (
                          <div
                            key={member.nrp}
                            className="flex items-center gap-3 px-3 py-2.5"
                          >
                            <div className="w-8 h-8 rounded-full bg-[#00A884]/20 text-[#00A884] font-bold flex items-center justify-center text-xs flex-shrink-0">
                              {getInitial(member.name)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold truncate">
                                  {member.name}
                                </span>
                                {isSelf && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#00A884]/20 text-[#00A884] flex-shrink-0">
                                    Anda
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-mono text-gray-400 tabular-nums truncate">
                                NRP: {member.nrp}
                                {member.rank ? ` · ${member.rank}` : ''}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </>
            ) : (() => {
              const waDigits = normalizeWaDigits(backupPhone);
              const telHref = normalizeTelHref(backupPhone);
              const hasValidWa = Boolean(waDigits);
              const hasValidTel = Boolean(telHref);
              return (
                <>
                  <p className="text-xs text-[#00A884] font-semibold mt-1 tabular-nums">NRP: {chat.id}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{chat.unit || 'Satuan TNI AU'}</p>

                  {/* Backup Deep-Link Shortcuts (WA & Cellular Phone) */}
                  <div
                    className={`mt-4 p-3 rounded-xl border text-left space-y-2.5 flex-shrink-0 ${
                      darkMode ? 'bg-[#111B21]/70 border-[#374248]' : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                        Kontak Cadangan
                      </span>
                      {!isEditingBackupPhone && (
                        <button
                          type="button"
                          onClick={() => {
                            setBackupPhoneDraft(backupPhone);
                            setIsEditingBackupPhone(true);
                          }}
                          className="text-[11px] font-semibold text-[#00A884] hover:underline cursor-pointer"
                        >
                          {backupPhone ? 'Ubah Nomor' : '+ Tambah Nomor'}
                        </button>
                      )}
                    </div>

                    {isEditingBackupPhone ? (
                      <div className="space-y-2">
                        <input
                          type="tel"
                          inputMode="tel"
                          value={backupPhoneDraft}
                          onChange={(e) => setBackupPhoneDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveBackupPhone();
                          }}
                          placeholder="Contoh: 081234567890"
                          className={`w-full px-3 py-2 rounded-lg border text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#00A884] ${
                            darkMode
                              ? 'bg-[#202C33] border-[#374248] text-white placeholder-gray-500'
                              : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
                          }`}
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setIsEditingBackupPhone(false)}
                            className="flex-1 py-1.5 rounded-lg bg-gray-600 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveBackupPhone}
                            className="flex-1 py-1.5 rounded-lg bg-[#00A884] text-white text-[11px] font-bold cursor-pointer"
                          >
                            Simpan
                          </button>
                        </div>
                      </div>
                    ) : backupPhone ? (
                      <p className="text-xs font-mono text-gray-300 tabular-nums">{backupPhone}</p>
                    ) : (
                      <p className="text-[11px] text-gray-400">
                        Nomor telepon belum tersedia. Simpan nomor lokal untuk mengaktifkan pintasan WA &amp; telepon seluler.
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      {hasValidWa ? (
                        <a
                          href={`https://wa.me/${waDigits}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2 px-2.5 rounded-xl bg-[#25D366]/15 hover:bg-[#25D366]/25 border border-[#25D366]/35 text-[#25D366] text-[11px] font-semibold flex items-center justify-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Kirim via WA</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="py-2 px-2.5 rounded-xl bg-gray-500/10 border border-gray-500/20 text-gray-500 text-[11px] font-semibold flex items-center justify-center gap-1.5 opacity-60 cursor-not-allowed"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Kirim via WA</span>
                        </button>
                      )}

                      {hasValidTel ? (
                        <a
                          href={`tel:${telHref}`}
                          className="py-2 px-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-400 text-[11px] font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Telepon Seluler</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="py-2 px-2.5 rounded-xl bg-gray-500/10 border border-gray-500/20 text-gray-500 text-[11px] font-semibold flex items-center justify-center gap-1.5 opacity-60 cursor-not-allowed"
                        >
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Telepon Seluler</span>
                        </button>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}

            {onSetDisappearing && (
              <button
                type="button"
                onClick={() => {
                  setShowContactInfo(false);
                  setShowDisappearingModal(true);
                }}
                className="mt-4 w-full py-2.5 px-3 rounded-xl bg-black/20 border border-[#374248] flex items-center justify-between text-xs flex-shrink-0"
              >
                <span className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#00A884]" />
                  <span>Pesan Sementara</span>
                </span>
                <span className="text-[#00A884] font-semibold">
                  {chat.disappearingSeconds === 86400
                    ? '24 Jam'
                    : chat.disappearingSeconds === 604800
                    ? '7 Hari'
                    : 'Mati'}
                </span>
              </button>
            )}

            <div className="mt-4 flex gap-3 flex-shrink-0">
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

      {/* Fullscreen Avatar Lightbox (from Info Kontak / Info Grup) */}
      {showAvatarLightbox && (
        <div
          onClick={() => setShowAvatarLightbox(false)}
          className="fixed inset-0 z-[100] bg-black/95 flex flex-col justify-between p-4 text-white"
        >
          <div className="flex items-center justify-between pt-2">
            <div className="min-w-0">
              <p className="text-base font-bold truncate">{chat.name}</p>
              <p className="text-xs text-gray-400 font-mono tabular-nums">
                {chat.isGroup ? `${groupMemberCount} Anggota` : `NRP ${chat.id}`}
              </p>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowAvatarLightbox(false);
              }}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
              title="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div
            className="flex-1 flex items-center justify-center my-4 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {chat.avatar ? (
              <img
                src={chat.avatar}
                alt={chat.name}
                className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
              />
            ) : (
              <div className="w-56 h-56 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-7xl shadow-2xl">
                {getInitial(chat.name)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Disappearing Messages Modal */}
      {showDisappearingModal && onSetDisappearing && (
        <div
          onClick={() => setShowDisappearingModal(false)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-sm rounded-2xl p-5 shadow-2xl ${
              darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
            }`}
          >
            <div className="flex items-center gap-2.5 mb-2">
              <Clock className="w-5 h-5 text-[#00A884]" />
              <h3 className="text-base font-bold">Pesan Sementara</h3>
            </div>
            <p className="text-xs text-gray-400 mb-4 leading-relaxed">
              Pesan baru di obrolan ini akan otomatis menghilang setelah jangka waktu yang dipilih.
            </p>
            <div className="space-y-2">
              {[
                { label: 'Nonaktif', sec: 0 },
                { label: '24 Jam', sec: 86400 },
                { label: '7 Hari', sec: 604800 },
              ].map((opt) => {
                const active = (chat.disappearingSeconds || 0) === opt.sec;
                return (
                  <button
                    key={opt.sec}
                    type="button"
                    onClick={() => {
                      onSetDisappearing(opt.sec);
                      setShowDisappearingModal(false);
                    }}
                    className={`w-full px-4 py-3 rounded-xl text-left text-sm font-semibold flex items-center justify-between border ${
                      active
                        ? 'border-[#00A884] bg-[#00A884]/15 text-[#00A884]'
                        : 'border-[#374248] hover:bg-white/5'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-4 h-4" />}
                  </button>
                );
              })}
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

      {/* Delete Message Options Modal (Delete for Me vs Delete for Everyone) */}
      {deleteDialogMsg && (
        <div
          onClick={() => setDeleteDialogMsg(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl ${
              darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
            }`}
          >
            <h3 className="text-sm font-bold mb-4">Hapus pesan?</h3>
            <div className="flex flex-col gap-2">
              {(deleteDialogMsg.senderId === 'ME' || deleteDialogMsg.senderId === currentUser.id) &&
                !deleteDialogMsg.isDeleted &&
                onDeleteMessageForEveryone && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteMessageForEveryone(deleteDialogMsg.id);
                      setDeleteDialogMsg(null);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl text-right text-sm font-semibold text-red-400 hover:bg-red-500/10"
                  >
                    Hapus untuk semua orang
                  </button>
                )}
              <button
                type="button"
                onClick={() => {
                  onDeleteMessage(deleteDialogMsg.id);
                  setDeleteDialogMsg(null);
                }}
                className="w-full py-2.5 px-4 rounded-xl text-right text-sm font-semibold text-[#00A884] hover:bg-white/5"
              >
                Hapus untuk saya
              </button>
              <button
                type="button"
                onClick={() => setDeleteDialogMsg(null)}
                className="w-full py-2.5 px-4 rounded-xl text-right text-sm font-medium text-gray-400 hover:bg-white/5"
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Message Info Modal */}
      {infoMsg && (() => {
        const readNrps = Array.from(new Set(infoMsg.readBy || []));
        const deliveredNrps = Array.from(
          new Set((infoMsg.deliveredBy || []).filter((n) => !readNrps.includes(n)))
        );
        const otherMembers = resolvedGroupMembers.filter((m) => m.nrp !== currentUser.id);
        const lookupName = (nrp: string) => {
          const found = resolvedGroupMembers.find((m) => m.nrp === nrp);
          return found ? `${found.name} (${nrp})` : `NRP ${nrp}`;
        };
        const isGroupInfo = chat.isGroup && (infoMsg.senderId === 'ME' || infoMsg.senderId === currentUser.id);

        return (
          <div
            onClick={() => setInfoMsg(null)}
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl max-h-[80vh] flex flex-col ${
                darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
              }`}
            >
              <div className="flex items-center justify-between mb-3 flex-shrink-0">
                <h3 className="text-sm font-bold text-[#00A884]">Info Pesan</h3>
                <button type="button" onClick={() => setInfoMsg(null)} className="p-1 rounded-full hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-3 text-xs overflow-y-auto">
                {isGroupInfo ? (
                  <>
                    <div className="space-y-1.5 border-b border-gray-700/40 pb-2.5">
                      <div className="flex items-center gap-2 font-semibold text-[#53BDEB]">
                        <CheckCheck className="w-4 h-4" />
                        <span>Membaca ({readNrps.length})</span>
                      </div>
                      {readNrps.length === 0 ? (
                        <p className="text-[11px] text-gray-400 pl-6">Belum ada anggota yang membaca</p>
                      ) : (
                        <div className="pl-6 space-y-1">
                          {readNrps.map((nrp) => (
                            <p key={nrp} className="text-[11px] truncate">{lookupName(nrp)}</p>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 border-b border-gray-700/40 pb-2.5">
                      <div className="flex items-center gap-2 font-semibold text-gray-300">
                        <CheckCheck className="w-4 h-4 text-gray-400" />
                        <span>Menerima ({deliveredNrps.length})</span>
                      </div>
                      {deliveredNrps.length === 0 ? (
                        <p className="text-[11px] text-gray-400 pl-6">
                          {readNrps.length >= otherMembers.length && otherMembers.length > 0
                            ? 'Semua anggota sudah membaca'
                            : 'Menunggu konfirmasi perangkat'}
                        </p>
                      ) : (
                        <div className="pl-6 space-y-1">
                          {deliveredNrps.map((nrp) => (
                            <p key={nrp} className="text-[11px] truncate">{lookupName(nrp)}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between py-2 border-b border-gray-700/40">
                      <span className="flex items-center gap-2 text-gray-300">
                        <CheckCheck className="w-4 h-4 text-[#53BDEB]" />
                        <span>Dibaca</span>
                      </span>
                      <span className="tabular-nums text-gray-400">
                        {infoMsg.status === 'read' ? 'Sudah dibaca' : 'Belum'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-2 border-b border-gray-700/40">
                      <span className="flex items-center gap-2 text-gray-300">
                        <CheckCheck className="w-4 h-4 text-gray-400" />
                        <span>Tersampaikan</span>
                      </span>
                      <span className="tabular-nums text-gray-400">
                        {infoMsg.status === 'delivered' || infoMsg.status === 'read' ? 'Sudah masuk perangkat' : 'Menunggu'}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex items-center justify-between py-1">
                  <span className="text-gray-400">Waktu Kirim</span>
                  <span className="tabular-nums text-gray-300">
                    {new Date(infoMsg.timestamp).toLocaleString([], {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Forward Message Modal */}
      {forwardMsg && onForwardMessage && (
        <div
          onClick={() => setForwardMsg(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl overflow-hidden shadow-2xl border max-h-[75vh] flex flex-col ${
              darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-white border-gray-200 text-gray-900'
            }`}
          >
            <div className="px-4 py-3 border-b border-gray-700/40 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#00A884]">Teruskan Pesan ke...</h3>
              <button type="button" onClick={() => setForwardMsg(null)} className="p-1 rounded-full hover:bg-white/10">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-gray-700/30 p-2">
              {forwardTargets.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-8">Belum ada percakapan tujuan lain.</p>
              ) : (
                forwardTargets.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    onClick={() => {
                      onForwardMessage(forwardMsg, target.id);
                      setForwardMsg(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-white/5 text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {target.avatar ? (
                        <img src={target.avatar} alt={target.name} className="w-10 h-10 rounded-full object-cover" />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center">
                          {getInitial(target.name)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{target.name}</p>
                        <p className="text-[11px] text-gray-400 tabular-nums">NRP {target.id}</p>
                      </div>
                    </div>
                    <Forward className="w-4 h-4 text-[#00A884] flex-shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Image Lightbox */}
      {previewImageMsg && previewImageMsg.mediaUrl && (
        <div
          onClick={() => setPreviewImageMsg(null)}
          className="fixed inset-0 z-[90] bg-black/95 flex flex-col justify-between p-4 text-white"
        >
          <div className="flex items-center justify-between pt-2">
            <div>
              <p className="text-sm font-bold">{previewImageMsg.senderName || chat.name}</p>
              <p className="text-xs text-gray-400 tabular-nums">
                {new Date(previewImageMsg.timestamp).toLocaleString([], {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })}
              </p>
            </div>
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              {onForwardMessage && (
                <button
                  type="button"
                  onClick={() => {
                    const msg = previewImageMsg;
                    setPreviewImageMsg(null);
                    setForwardMsg(msg);
                  }}
                  className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  title="Teruskan"
                >
                  <Forward className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                data-waau-file-action="share"
                onClick={() =>
                  handleShareFile(
                    previewImageMsg.mediaUrl,
                    previewImageMsg.fileName || `foto_${previewImageMsg.id}.jpg`,
                    previewImageMsg.mimeType || 'image/jpeg'
                  )
                }
                className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                title="Bagikan ke Aplikasi Lain"
              >
                <Share2 className="w-5 h-5" />
              </button>
              <button
                type="button"
                data-waau-file-action="save"
                onClick={() =>
                  handleDownloadFile(previewImageMsg.mediaUrl, previewImageMsg.fileName, previewImageMsg.mimeType)
                }
                className="min-w-[44px] min-h-[44px] rounded-full bg-[#00A884] hover:bg-[#008f72] flex items-center justify-center"
                title="Simpan ke Perangkat"
              >
                <Download className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewImageMsg(null)}
                className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
                title="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center my-3 overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <img
              src={previewImageMsg.mediaUrl}
              alt="Foto penuh"
              className="max-h-full max-w-full object-contain rounded-lg"
            />
          </div>
        </div>
      )}

      {/* Quick Emoji Reaction & Native Share Strip when a message is selected via long-press */}
      {selectedMessage && !selectedMessage.isDeleted && (
        <div className="flex flex-col bg-[#182229] border-b border-[#222D34] z-20 flex-shrink-0">
          <div className="flex items-center justify-center gap-2 py-2 px-4">
            {reactionEmojis.map((emo) => (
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
          <div className="px-4 pb-2 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                const target = selectedMessage;
                setSelectedMessage(null);
                void handleShareMessage(target);
              }}
              className="px-3 py-1 rounded-full bg-[#00A884]/20 hover:bg-[#00A884]/30 border border-[#00A884]/40 text-[#25D366] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Bagikan ke Aplikasi Lain (WA / Telegram)</span>
            </button>
          </div>
        </div>
      )}

      {/* Share / Backup Phone Toast */}
      {shareToast && (
        <div
          onClick={() => setShareToast(null)}
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[120] max-w-[90vw] px-4 py-2 rounded-full bg-[#182229]/95 text-[#E9EDEF] text-xs font-medium shadow-xl border border-[#00A884]/50 text-center cursor-pointer"
        >
          {shareToast}
        </div>
      )}

      {/* Active Group Call Rejoin Banner */}
      {chat.isGroup && activeGroupCall && onJoinGroupCall && (
        <div className="px-3.5 py-2 bg-[#005C4B] border-b border-[#00A884]/40 text-white flex items-center justify-between gap-2 z-20 flex-shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-[#25D366] animate-pulse flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">
                Panggilan grup {activeGroupCall.callType === 'video' ? 'video' : 'suara'} sedang berlangsung
              </p>
              <p className="text-[10px] text-emerald-100/80 truncate">{chat.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={() =>
                onJoinGroupCall(activeGroupCall.groupId, activeGroupCall.groupName, activeGroupCall.callType)
              }
              className="px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1ebe5a] text-[#111B21] text-xs font-bold cursor-pointer"
            >
              Gabung
            </button>
            {onDismissGroupCallBanner && (
              <button
                type="button"
                onClick={onDismissGroupCallBanner}
                className="p-1 rounded-full hover:bg-white/15 text-emerald-100"
                title="Tutup"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pinned Messages Banner */}
      {(() => {
        const pinnedMessages = messages.filter((m) => m.isPinned && !m.isDeleted);
        if (pinnedMessages.length === 0) return null;
        const safeIdx = activePinnedIndex % pinnedMessages.length;
        const currentPinned = pinnedMessages[safeIdx];
        return (
          <div
            onClick={() => {
              scrollToMessageById(currentPinned.id);
              if (pinnedMessages.length > 1) {
                setActivePinnedIndex((i) => (i + 1) % pinnedMessages.length);
              }
            }}
            className={`px-3.5 py-2 border-b flex items-center justify-between gap-2 z-20 flex-shrink-0 cursor-pointer ${
              darkMode
                ? 'bg-[#182229] border-[#2A3942] text-gray-200 hover:bg-[#202C33]'
                : 'bg-white border-gray-200 text-gray-800 hover:bg-gray-50'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Pin className="w-3.5 h-3.5 text-[#00A884] rotate-45 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold text-[#00A884] block">
                  Pesan Disematkan{pinnedMessages.length > 1 ? ` (${safeIdx + 1}/${pinnedMessages.length})` : ''}
                </span>
                <p className="text-xs truncate opacity-90">
                  {currentPinned.type === 'image'
                    ? 'Foto'
                    : currentPinned.type === 'document'
                    ? currentPinned.fileName || 'Dokumen'
                    : currentPinned.type === 'voice'
                    ? 'Pesan suara'
                    : currentPinned.text}
                </p>
              </div>
            </div>
            {onTogglePinMessage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinMessage(currentPinned.id);
                }}
                className="p-1.5 rounded-full hover:bg-white/10 text-gray-400 hover:text-white flex-shrink-0"
                title="Lepas sematan"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      })()}

      {/* Messages Wrapper with Fixed -30deg Anti-Leak Watermark */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Watermark Anti-Bocor Layer (-30 deg, opacity 0.07, non-interactive) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0 flex flex-col justify-between"
        >
          <div className="absolute -inset-32 -rotate-[30deg] flex flex-col justify-around gap-10 opacity-[0.07] pointer-events-none select-none">
            {Array.from({ length: 14 }).map((_, rowIdx) => (
              <div
                key={rowIdx}
                className={`flex items-center justify-around gap-10 whitespace-nowrap font-mono text-[11px] font-bold tracking-widest ${
                  darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'
                }`}
              >
                {Array.from({ length: 4 }).map((__, colIdx) => (
                  <span key={colIdx}>DISKOMLEKAU • {currentUser.id}</span>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* Messages Scroll Area */}
        <div
          onClick={() => {
            if (selectedMessage && !longPressTriggeredRef.current) {
              setSelectedMessage(null);
            }
            if (showAttachMenu) setShowAttachMenu(false);
            if (showEmojiPicker) setShowEmojiPicker(false);
          }}
          className="flex-1 overflow-y-auto overflow-x-hidden px-3.5 py-4 space-y-2.5 relative z-10"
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
          const isHighlighted = highlightedMsgId === msg.id;

          if (msg.type === 'missed_call') {
            const isVideoMissed = msg.callType === 'video' || msg.text.toLowerCase().includes('video');
            const timeStr = new Date(
              typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp)
                ? msg.timestamp
                : Date.now()
            ).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            });
            return (
              <div
                key={msg.id}
                id={`msg-${msg.id}`}
                className="flex justify-center my-1.5"
              >
                <div
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs shadow-xs border ${
                    darkMode
                      ? 'bg-[#182229] border-[#2A3942] text-gray-200'
                      : 'bg-white border-gray-200 text-gray-700'
                  }`}
                >
                  <PhoneMissed className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
                  <span className="font-medium">
                    {msg.text || (isVideoMissed ? 'Panggilan video tak terjawab' : 'Panggilan suara tak terjawab')}
                  </span>
                  <span className="text-[10px] text-gray-400 tabular-nums">{timeStr}</span>
                </div>
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              id={`msg-${msg.id}`}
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
                isSelected || isHighlighted ? 'bg-[#00A884]/20 py-1 px-1' : ''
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
                {chat.isGroup && !isMe && msg.senderName && (
                  <span className="text-[11px] font-bold text-[#00A884] dark:text-[#00A884] block mb-1">
                    {msg.senderName}
                  </span>
                )}

                {/* Forwarded Tag */}
                {msg.isForwarded && !msg.isDeleted && (
                  <div className="flex items-center gap-1 text-[11px] italic opacity-75 mb-1">
                    <Forward className="w-3 h-3" />
                    <span>Diteruskan</span>
                  </div>
                )}

                {/* Quoted Reply Block (Tap to jump to original message) */}
                {msg.replyTo && !msg.isDeleted && (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      scrollToMessageById(msg.replyTo!.id);
                    }}
                    className={`p-2 rounded-lg mb-1.5 text-xs border-l-4 border-[#00A884] cursor-pointer ${
                      darkMode ? 'bg-[#111B21]/70 text-gray-300' : 'bg-black/5 text-gray-700'
                    }`}
                  >
                    <span className="font-bold block text-[#00A884] truncate">{msg.replyTo.senderName}</span>
                    <p className="truncate opacity-90">{msg.replyTo.text}</p>
                  </div>
                )}

                {msg.isDeleted ? (
                  <div className="flex items-center gap-1.5 italic text-xs opacity-75 py-0.5">
                    <Ban className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>Pesan ini telah dihapus</span>
                  </div>
                ) : (
                  <>
                    {/* 1. Real Image Type */}
                    {msg.type === 'image' && msg.mediaUrl ? (
                      <div className="space-y-1.5 my-1">
                        <div className="relative rounded-xl overflow-hidden max-h-72 border border-black/10">
                          <img
                            src={msg.mediaUrl}
                            alt="Foto"
                            className="w-full h-full object-cover rounded-xl cursor-pointer hover:opacity-95"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewImageMsg(msg);
                            }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-gray-400 font-mono">{msg.fileSize || ''}</span>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              data-waau-file-action="open"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleOpenFile(
                                  msg.mediaUrl,
                                  msg.fileName || `foto_${msg.id}.jpg`,
                                  msg.mimeType || 'image/jpeg'
                                );
                              }}
                              className="flex items-center gap-1 text-[11px] text-[#00A884] hover:underline font-semibold"
                              title="Buka di Aplikasi Lain"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Buka</span>
                            </button>
                            <button
                              type="button"
                              data-waau-file-action="share"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleShareFile(
                                  msg.mediaUrl,
                                  msg.fileName || `foto_${msg.id}.jpg`,
                                  msg.mimeType || 'image/jpeg'
                                );
                              }}
                              className="flex items-center gap-1 text-[11px] text-[#00A884] hover:underline font-semibold"
                              title="Bagikan Foto"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Bagikan</span>
                            </button>
                            <button
                              type="button"
                              data-waau-file-action="save"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDownloadFile(msg.mediaUrl, msg.fileName, msg.mimeType);
                              }}
                              className="flex items-center gap-1 text-[11px] text-[#00A884] hover:underline font-semibold"
                              title="Simpan / Unduh ke HP"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Simpan</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {/* 2. Universal File Card (APK, ZIP, PDF, DOC, XLS, Video, Audio, dll. + Chunk Progress + Buka/Instal & Bagikan) */}
                    {msg.type === 'document' ? (() => {
                      const fileMeta = getFileVisualMeta(msg.fileName || msg.text, msg.mimeType);
                      const FileCategoryIcon = fileMeta.Icon;
                      const isTransferring =
                        typeof msg.transferProgress === 'number' && msg.transferProgress < 100;
                      const isReady = Boolean(msg.mediaUrl || msg.fileId) && !isTransferring;
                      const displayFileName = msg.fileName || msg.text;
                      const hasExtraCaption =
                        Boolean(msg.fileName) &&
                        Boolean(msg.text) &&
                        msg.text.trim() !== msg.fileName?.trim();

                      return (
                        <div className="my-1 space-y-2 min-w-[225px] max-w-[300px]">
                          <div className="p-2.5 rounded-xl bg-black/15 dark:bg-white/5 border border-black/10 dark:border-white/10 space-y-2.5">
                            <div
                              role="button"
                              tabIndex={0}
                              data-waau-file-action="open"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isReady) {
                                  void handleOpenFile(
                                    msg.mediaUrl,
                                    displayFileName,
                                    msg.mimeType,
                                    msg.fileId
                                  );
                                }
                              }}
                              className={`flex items-center gap-3 ${isReady ? 'cursor-pointer active:opacity-80' : ''}`}
                              title={fileMeta.isApk ? 'Ketuk untuk instal APK' : 'Ketuk untuk membuka file'}
                            >
                              <div className={`w-11 h-11 rounded-xl ${fileMeta.bgClass} flex flex-col items-center justify-center flex-shrink-0 shadow-sm`}>
                                <FileCategoryIcon className="w-5 h-5" />
                                <span className="text-[8px] font-extrabold leading-none mt-0.5 tracking-wider">
                                  {fileMeta.label}
                                </span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <h4 className="font-bold text-xs leading-snug break-all line-clamp-2">
                                  {displayFileName}
                                </h4>
                                <p className="text-[11px] text-gray-300/80 font-mono mt-0.5 truncate">
                                  {msg.fileSize || 'File'} · {fileMeta.label}
                                </p>
                              </div>
                            </div>

                            {isTransferring && (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10px] font-semibold text-[#25D366] tabular-nums">
                                  <span>
                                    {msg.transferMode === 'upload'
                                      ? 'Mengunggah potongan file...'
                                      : 'Menyusun file...'}
                                  </span>
                                  <span>{msg.transferProgress}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-black/25 dark:bg-white/10 overflow-hidden">
                                  <div
                                    className="h-full bg-[#00A884] rounded-full transition-all duration-200"
                                    style={{ width: `${Math.max(4, msg.transferProgress || 0)}%` }}
                                  />
                                </div>
                              </div>
                            )}

                            {isReady && (
                              <div className="flex items-center gap-1.5 pt-0.5">
                                <button
                                  type="button"
                                  data-waau-file-action="open"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleOpenFile(
                                      msg.mediaUrl,
                                      displayFileName,
                                      msg.mimeType,
                                      msg.fileId
                                    );
                                  }}
                                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#00A884] hover:bg-[#008f72] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                                  title={fileMeta.isApk ? 'Instal Aplikasi Android (.apk)' : 'Buka File'}
                                >
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                  <span>{fileMeta.isApk ? 'Buka / Instal' : 'Buka / Instal'}</span>
                                </button>
                                <button
                                  type="button"
                                  data-waau-file-action="share"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleShareFile(
                                      msg.mediaUrl,
                                      displayFileName,
                                      msg.mimeType,
                                      msg.fileId
                                    );
                                  }}
                                  className="py-1.5 px-2.5 rounded-lg bg-[#202C33] hover:bg-[#2A3942] text-[#25D366] border border-[#00A884]/30 text-[11px] font-bold flex items-center justify-center gap-1 shadow-sm transition-colors"
                                  title="Bagikan File ke Aplikasi Lain"
                                >
                                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>Bagikan</span>
                                </button>
                                <button
                                  type="button"
                                  data-waau-file-action="save"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDownloadFile(
                                      msg.mediaUrl,
                                      displayFileName,
                                      msg.mimeType,
                                      msg.fileId
                                    );
                                  }}
                                  className="p-1.5 rounded-lg bg-black/20 hover:bg-black/30 text-gray-200 flex-shrink-0"
                                  title="Simpan ke Download HP"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {hasExtraCaption && (
                            <p className="leading-relaxed whitespace-pre-wrap text-sm">{msg.text}</p>
                          )}
                        </div>
                      );
                    })() : null}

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

                    {/* 4. Real Voice Note Type (Custom WhatsApp Player + Share) */}
                    {msg.type === 'voice' && (
                      <div className="flex items-center gap-2">
                        <VoiceNotePlayer
                          mediaUrl={msg.mediaUrl}
                          duration={msg.duration}
                          isMe={isMe}
                          darkMode={darkMode}
                        />
                        {msg.mediaUrl && (
                          <button
                            type="button"
                            data-waau-file-action="share"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleShareFile(
                                msg.mediaUrl,
                                msg.fileName || `pesan_suara_${msg.id}.webm`,
                                msg.mimeType || 'audio/webm'
                              );
                            }}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-[#00A884] hover:bg-black/10 dark:hover:bg-white/10 flex-shrink-0"
                            title="Bagikan Audio"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {/* 5. Plain Text Message */}
                    {msg.type === 'text' && (
                      <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                    )}
                  </>
                )}

                {/* Timestamp, Edited, Starred & Status Checkmarks */}
                <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-gray-300/80 tabular-nums">
                  {msg.isEdited && !msg.isDeleted && <span className="italic mr-0.5">Diedit</span>}
                  {msg.isPinned && !msg.isDeleted && <Pin className="w-3 h-3 text-[#00A884] rotate-45" />}
                  {msg.isStarred && <Star className="w-3 h-3 text-amber-400 fill-amber-400" />}
                  <span>
                    {new Date(
                      typeof msg.timestamp === 'number' && Number.isFinite(msg.timestamp)
                        ? msg.timestamp
                        : Date.now()
                    ).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                  {isMe && !msg.isDeleted && (
                    msg.status === 'failed' ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRetryMessage?.(msg);
                        }}
                        title={msg.errorText || 'Gagal mengirim. Ketuk untuk mencoba lagi.'}
                        className="inline-flex items-center gap-1 ml-1 px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 hover:bg-red-500/30 transition-colors cursor-pointer"
                      >
                        <AlertCircle className="w-3 h-3" />
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>Coba lagi</span>
                      </button>
                    ) : (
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
                    )
                  )}
                </div>

                {/* Reactions badge */}
                {msg.reactions && msg.reactions.length > 0 && !msg.isDeleted && (
                  <div className="flex items-center gap-1 mt-1 flex-wrap justify-end">
                    {Array.from(new Set(msg.reactions.map((r) => r.emoji))).map((emoji) => {
                      const count = msg.reactions!.filter((r) => r.emoji === emoji).length;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddReaction(msg.id, emoji);
                          }}
                          className="bg-white dark:bg-[#202C33] border border-gray-200 dark:border-gray-700 rounded-full px-1.5 py-0.5 text-[11px] shadow flex items-center gap-0.5"
                        >
                          <span>{emoji}</span>
                          {count > 1 && <span className="text-[10px] tabular-nums">{count}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Quick Actions (desktop hover only; mobile uses long-press bar) */}
              {!msg.isDeleted && (
                <div className="hidden sm:flex items-center gap-1 mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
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
                    onClick={() => setDeleteDialogMsg(msg)}
                    className="p-1 text-gray-400 hover:text-red-500"
                    title="Hapus"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {/* Live Typing / Recording Preview */}
        {isPeerTyping && (
          <div className="flex items-start">
            <div
              className={`rounded-2xl px-4 py-2.5 text-xs font-medium flex items-center gap-2 ${
                darkMode ? 'bg-[#202C33] text-[#25D366]' : 'bg-white text-[#008069]'
              }`}
            >
              {isPeerTyping === 'recording' ? (
                <>
                  <Mic className="w-3.5 h-3.5 animate-pulse" />
                  <span>Merekam audio...</span>
                </>
              ) : (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" style={{ animationDelay: '300ms' }} />
                </>
              )}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Editing Banner */}
      {editingMessage && (
        <div
          className={`px-4 py-2.5 flex items-center justify-between text-xs border-t flex-shrink-0 ${
            darkMode ? 'bg-[#1F2C34] border-[#2A3942] text-gray-200' : 'bg-gray-200 border-gray-300 text-gray-800'
          }`}
        >
          <div className="min-w-0 flex-1 pr-3 bg-black/15 dark:bg-[#111B21]/60 rounded-lg px-3 py-1.5 border border-[#00A884]/40">
            <span className="font-bold text-[#00A884] flex items-center gap-1.5">
              <Pencil className="w-3 h-3" />
              <span>Edit pesan</span>
            </span>
            <p className="truncate text-gray-300 mt-0.5">{editingMessage.text}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingMessage(null);
              setInputText('');
            }}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-full text-gray-400 hover:text-white"
            title="Batal Edit"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Replying Banner */}
      {replyingTo && !editingMessage && (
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

      {/* File Send Error Banner */}
      {fileSendError && (
        <div
          className={`px-4 py-2 flex items-center justify-between text-xs border-t flex-shrink-0 ${
            darkMode ? 'bg-red-950/60 border-red-800/60 text-red-200' : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="truncate pr-2">{fileSendError}</span>
          <button
            type="button"
            onClick={() => setFileSendError(null)}
            className="p-1 rounded-full hover:bg-black/10 shrink-0"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pre-Send Universal File Preview Banner */}
      {pendingFile && !isRecording && !editingMessage && (() => {
        const previewMeta = getFileVisualMeta(pendingFile.name, pendingFile.mimeType);
        const PreviewIcon = previewMeta.Icon;
        return (
          <div
            className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 border-t flex-shrink-0 ${
              darkMode ? 'bg-[#1F2C34] border-[#2A3942] text-white' : 'bg-gray-100 border-gray-300 text-gray-900'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className={`w-10 h-10 rounded-xl ${previewMeta.bgClass} flex flex-col items-center justify-center shrink-0 shadow`}>
                <PreviewIcon className="w-4 h-4" />
                <span className="text-[8px] font-extrabold leading-none mt-0.5">{previewMeta.label}</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold truncate">{pendingFile.name}</p>
                <p className="text-[11px] text-gray-400 font-mono truncate">
                  {pendingFile.sizeStr}
                  {pendingFile.isChunked ? ' · Pengiriman bertahap 400 KB' : ' · Kirim langsung'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleConfirmSendPendingFile()}
                disabled={isSendingFile}
                className="px-3 py-1.5 bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold rounded-lg shadow flex items-center gap-1 disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Kirim</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingFile(null)}
                className="w-8 h-8 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-black/15"
                title="Batal Lampiran"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Compact Emoji Picker Popover */}
      {showEmojiPicker && !isRecording && (
        <div
          className={`px-3 py-2.5 border-t flex items-center gap-2 overflow-x-auto no-scrollbar flex-shrink-0 ${
            darkMode ? 'bg-[#182229] border-[#222D34]' : 'bg-white border-gray-200'
          }`}
        >
          {pickerEmojis.map((emo) => (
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
          className={`px-3.5 pt-2.5 pb-2.5 flex items-center justify-between gap-2 shadow-lg border-t flex-shrink-0 ${
            darkMode ? 'bg-[#111B21] border-[#222D34] text-white' : 'bg-white border-gray-200 text-gray-900'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-3 h-3 rounded-full bg-red-600 animate-ping shrink-0" />
            <span className="text-sm font-semibold tracking-wide tabular-nums truncate">
              Merekam... {Math.floor(recordingSeconds / 60)}:{(recordingSeconds % 60).toString().padStart(2, '0')}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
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
          className={`px-2.5 pt-2 pb-2.5 flex items-center gap-2 relative flex-shrink-0 ${
            darkMode ? 'bg-[#111B21]' : 'bg-[#F0F2F5]'
          }`}
        >
          {/* Real Attachment Menu Popup */}
          {showAttachMenu && (
            <div
              className={`absolute bottom-16 left-2.5 right-2.5 max-w-sm rounded-2xl shadow-2xl p-3.5 grid grid-cols-4 gap-2 z-50 border ${
                darkMode ? 'bg-[#233138] border-[#374248]' : 'bg-white border-gray-200'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  docInputRef.current?.click();
                }}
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
            className={`flex-1 min-w-0 flex items-center gap-1 px-2.5 py-1 rounded-full border ${
              darkMode ? 'bg-[#2A3942] border-[#374248] text-white' : 'bg-white border-gray-200 text-gray-900'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowEmojiPicker(!showEmojiPicker)}
              className={`w-8 h-9 flex items-center justify-center rounded-full shrink-0 ${
                showEmojiPicker ? 'text-[#00A884]' : 'text-gray-400 hover:text-gray-200'
              }`}
              title="Emoji"
            >
              <Smile className="w-5 h-5" />
            </button>

            {!editingMessage && (
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  docInputRef.current?.click();
                }}
                className={`w-8 h-9 flex items-center justify-center rounded-full shrink-0 ${
                  pendingFile ? 'text-[#00A884]' : 'text-gray-400 hover:text-gray-200'
                }`}
                title="Lampirkan Semua Jenis File"
              >
                <Paperclip className="w-5 h-5" />
              </button>
            )}

            <input
              ref={textInputRef}
              type="text"
              value={inputText}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendText()}
              placeholder={
                editingMessage
                  ? 'Ubah pesan...'
                  : pendingFile
                  ? 'Tambah keterangan file (opsional)...'
                  : 'Ketik pesan...'
              }
              className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none placeholder-gray-400 py-1.5"
            />

            {!editingMessage && (
              <>
                <button
                  type="button"
                  onClick={handleSendRealLocation}
                  className="w-8 h-9 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-200 shrink-0"
                  title="Kirim Lokasi GPS"
                >
                  <MapPin className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="w-8 h-9 flex items-center justify-center rounded-full text-gray-400 hover:text-gray-200 shrink-0"
                  title="Kamera Foto Cepat"
                >
                  <CameraIcon className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={
              inputText.trim() || editingMessage || pendingFile
                ? () => handleSendText()
                : handleStartVoiceRecording
            }
            className="w-11 h-11 bg-[#00A884] hover:bg-[#008f72] text-white rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95 flex-shrink-0"
            title={
              editingMessage
                ? 'Simpan Perubahan'
                : pendingFile
                ? 'Kirim File'
                : inputText.trim()
                ? 'Kirim Pesan'
                : 'Rekam Pesan Suara'
            }
          >
            {editingMessage ? (
              <Check className="w-5 h-5" />
            ) : inputText.trim() || pendingFile ? (
              <Send className="w-5 h-5 ml-0.5" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>
        </div>
      )}
    </div>
  );
};
