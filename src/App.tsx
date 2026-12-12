import React, { useState, useEffect, useRef } from 'react';
import { Splash } from './components/Splash';
import { OnboardingModal } from './components/OnboardingModal';
import { Header } from './components/Header';
import { Tabs, TabType } from './components/Tabs';
import { ChatListTab } from './components/ChatListTab';
import { CallsTab } from './components/CallsTab';
import { ContactsTab } from './components/ContactsTab';
import { ChatRoom } from './components/ChatRoom';
import { CallScreen } from './components/CallScreen';
import { IncomingCallModal } from './components/IncomingCallModal';
import { SettingsModal } from './components/SettingsModal';
import { NewChatModal } from './components/NewChatModal';
import { StarredMessagesModal } from './components/StarredMessagesModal';
import { LinkedDevicesModal } from './components/LinkedDevicesModal';
import {
  UserProfile,
  Chat,
  Message,
  CallRecord,
} from './types';
import { p2pManager, normalizeNrp } from './utils/p2pManager';
import { soundManager } from './utils/audio';

function loadStoredJson<T>(primaryKey: string, fallbackKey: string | null, defaultValue: T): T {
  try {
    const primary = localStorage.getItem(primaryKey);
    if (primary) return JSON.parse(primary);
    if (fallbackKey) {
      const fb = localStorage.getItem(fallbackKey);
      if (fb) return JSON.parse(fb);
    }
  } catch (e) {}
  return defaultValue;
}

function formatDurationMMSS(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

const STATUS_PRIORITY: Record<'sent' | 'delivered' | 'read', number> = {
  sent: 1,
  delivered: 2,
  read: 3,
};

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() =>
    loadStoredJson<UserProfile | null>('wau_user_profile', 'whatsappau_profile', null)
  );

  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>('chats');
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected');

  // Real-time peer typing & presence maps
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [onlinePeers, setOnlinePeers] = useState<Record<string, boolean>>({});
  const typingExpireTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Zero mock data by default (100% real P2P storage)
  const [contacts, setContacts] = useState<UserProfile[]>(() =>
    loadStoredJson<UserProfile[]>('whatsappau_contacts', null, [])
  );

  const [chats, setChats] = useState<Chat[]>(() =>
    loadStoredJson<Chat[]>('wau_chat_threads', 'whatsappau_chats', [])
  );

  const [messagesMap, setMessagesMap] = useState<Record<string, Message[]>>(() =>
    loadStoredJson<Record<string, Message[]>>('whatsappau_messages', null, {})
  );

  const [calls, setCalls] = useState<CallRecord[]>(() =>
    loadStoredJson<CallRecord[]>('wau_call_logs', 'whatsappau_calls', [])
  );

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatInitialMode, setNewChatInitialMode] = useState<'menu' | 'add' | 'scan' | 'group'>('menu');
  const [showStarred, setShowStarred] = useState(false);
  const [showLinkedDevices, setShowLinkedDevices] = useState(false);

  // Real Call states
  const [incomingCall, setIncomingCall] = useState<{
    callerNrp: string;
    callerName: string;
    callerRank: string;
    callerAvatar: string;
    isVideo: boolean;
  } | null>(null);

  const [activeCall, setActiveCall] = useState<{
    peerNrp: string;
    peerName: string;
    rank: string;
    avatar: string;
    type: 'voice' | 'video';
    direction: 'incoming' | 'outgoing';
    callStatus: 'calling' | 'ringing' | 'connecting' | 'connected';
    localStream: MediaStream | null;
    remoteStream: MediaStream | null;
  } | null>(null);

  // Refs to keep P2P callbacks fresh without re-initializing PeerJS
  const contactsRef = useRef(contacts);
  const activeChatIdRef = useRef(activeChatId);
  const currentUserRef = useRef(currentUser);
  const incomingCallRef = useRef(incomingCall);
  const activeCallRef = useRef(activeCall);
  const messagesMapRef = useRef(messagesMap);
  const callConnectedAtRef = useRef<number | null>(null);

  useEffect(() => {
    contactsRef.current = contacts;
  }, [contacts]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    messagesMapRef.current = messagesMap;
  }, [messagesMap]);

  // Persistence
  useEffect(() => {
    localStorage.setItem('whatsappau_contacts', JSON.stringify(contacts));
    const avatarMap: Record<string, string> = {};
    contacts.forEach((c) => {
      if (c.avatar) avatarMap[c.id] = c.avatar;
    });
    localStorage.setItem('wau_contacts_avatars', JSON.stringify(avatarMap));
  }, [contacts]);

  useEffect(() => {
    localStorage.setItem('wau_chat_threads', JSON.stringify(chats));
    localStorage.setItem('whatsappau_chats', JSON.stringify(chats));
  }, [chats]);

  useEffect(() => {
    localStorage.setItem('whatsappau_messages', JSON.stringify(messagesMap));
  }, [messagesMap]);

  useEffect(() => {
    localStorage.setItem('wau_call_logs', JSON.stringify(calls));
    localStorage.setItem('whatsappau_calls', JSON.stringify(calls));
  }, [calls]);

  // Mark unread incoming messages as read & send WAU_READ receipt
  const markChatAsRead = (chatId: string) => {
    const userId = currentUserRef.current?.id;
    const list = messagesMapRef.current[chatId] || [];
    const unreadIncomingIds = list
      .filter((m) => m.senderId !== 'ME' && m.senderId !== userId && m.status !== 'read')
      .map((m) => m.id);

    setChats((prev) =>
      prev.map((c) => (c.id === chatId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );

    if (unreadIncomingIds.length > 0) {
      setMessagesMap((prev) => ({
        ...prev,
        [chatId]: (prev[chatId] || []).map((m) =>
          unreadIncomingIds.includes(m.id) ? { ...m, status: 'read' } : m
        ),
      }));
      if (!chatId.startsWith('group-')) {
        p2pManager.sendReadReceipt(chatId, unreadIncomingIds);
      }
    }
  };

  // Trigger read receipt when user returns to visible tab while viewing a chat
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && activeChatIdRef.current) {
        markChatAsRead(activeChatIdRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Initialize PeerJS ONLY when currentUser.id changes (prevents disconnect/unavailable-id on avatar/profile edits)
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (!currentUserId || !currentUserRef.current) return;

    p2pManager.initialize(currentUserId, currentUserRef.current, {
      onMessage: (peerNrp, message) => {
        const isViewing =
          activeChatIdRef.current === peerNrp &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');

        const storedMessage: Message = {
          ...message,
          status: isViewing ? 'read' : 'delivered',
        };

        setMessagesMap((prev) => {
          const existing = prev[peerNrp] || [];
          if (existing.some((m) => m.id === storedMessage.id)) {
            return prev;
          }
          return {
            ...prev,
            [peerNrp]: [...existing, storedMessage],
          };
        });

        if (isViewing && storedMessage.id) {
          p2pManager.sendReadReceipt(peerNrp, [storedMessage.id]);
        }

        const previewText =
          message.type === 'text'
            ? message.text
            : message.type === 'image'
            ? 'Foto'
            : message.type === 'voice'
            ? 'Pesan suara'
            : message.type === 'document'
            ? message.fileName || 'Dokumen'
            : message.text;

        setChats((prev) => {
          const exists = prev.find((c) => c.id === peerNrp);
          if (exists) {
            return prev.map((c) =>
              c.id === peerNrp
                ? {
                    ...c,
                    lastMessage: previewText,
                    lastMessageTime: message.timestamp,
                    lastSenderId: peerNrp,
                    lastMessageType: message.type,
                    unreadCount: isViewing ? 0 : c.unreadCount + 1,
                    isOnline: true,
                  }
                : c
            );
          } else {
            const avatarCache = loadStoredJson<Record<string, string>>('wau_contacts_avatars', null, {});
            const contact = contactsRef.current.find((ct) => ct.id === peerNrp) || {
              id: peerNrp,
              name: message.senderName || `Prajurit (${peerNrp})`,
              rank: 'Prajurit AU',
              unit: 'Satuan P2P',
              avatar: avatarCache[peerNrp] || '',
            };
            const newChat: Chat = {
              id: peerNrp,
              isGroup: false,
              name: contact.name,
              rank: contact.rank,
              unit: contact.unit,
              avatar: contact.avatar,
              lastMessage: previewText,
              lastMessageTime: message.timestamp,
              lastSenderId: peerNrp,
              lastMessageType: message.type,
              unreadCount: isViewing ? 0 : 1,
              isOnline: true,
            };
            return [newChat, ...prev];
          }
        });
      },
      onMessageStatus: (peerNrp, msgId, status) => {
        setMessagesMap((prev) => {
          const list = prev[peerNrp];
          if (!list) return prev;
          return {
            ...prev,
            [peerNrp]: list.map((m) => {
              if (m.id !== msgId) return m;
              if (STATUS_PRIORITY[m.status] >= STATUS_PRIORITY[status]) return m;
              return { ...m, status };
            }),
          };
        });
        setChats((prev) =>
          prev.map((c) => {
            if (c.id !== peerNrp || c.lastSenderId !== 'ME') return c;
            const curPriority = c.lastMessageStatus ? STATUS_PRIORITY[c.lastMessageStatus] : 0;
            if (curPriority >= STATUS_PRIORITY[status]) return c;
            return { ...c, lastMessageStatus: status };
          })
        );
      },
      onTypingStatus: (peerNrp, isTyping) => {
        if (typingExpireTimersRef.current[peerNrp]) {
          clearTimeout(typingExpireTimersRef.current[peerNrp]);
          delete typingExpireTimersRef.current[peerNrp];
        }
        setTypingPeers((prev) => ({ ...prev, [peerNrp]: isTyping }));
        if (isTyping) {
          typingExpireTimersRef.current[peerNrp] = setTimeout(() => {
            setTypingPeers((prev) => ({ ...prev, [peerNrp]: false }));
            delete typingExpireTimersRef.current[peerNrp];
          }, 5000);
        }
      },
      onPeerPresence: (peerNrp, isOnline) => {
        setOnlinePeers((prev) => ({ ...prev, [peerNrp]: isOnline }));
        setContacts((prev) =>
          prev.map((c) => (c.id === peerNrp ? { ...c, isOnline } : c))
        );
        setChats((prev) =>
          prev.map((c) => (c.id === peerNrp ? { ...c, isOnline } : c))
        );
      },
      onContactDiscovered: (discoveredContact) => {
        setOnlinePeers((prev) => ({ ...prev, [discoveredContact.id]: true }));
        setContacts((prev) => {
          const exists = prev.find((c) => c.id === discoveredContact.id);
          if (exists) {
            return prev.map((c) =>
              c.id === discoveredContact.id
                ? {
                    ...c,
                    name: discoveredContact.name || c.name,
                    rank: discoveredContact.rank || c.rank,
                    unit: discoveredContact.unit || c.unit,
                    avatar: discoveredContact.avatar || c.avatar,
                    isOnline: true,
                  }
                : c
            );
          }
          return [...prev, discoveredContact];
        });

        setChats((prev) =>
          prev.map((c) =>
            c.id === discoveredContact.id
              ? {
                  ...c,
                  name: discoveredContact.name || c.name,
                  avatar: discoveredContact.avatar || c.avatar,
                  unit: discoveredContact.unit || c.unit,
                  isOnline: true,
                }
              : c
          )
        );
      },
      onConnectionStatus: (status) => {
        setConnectionStatus(status);
      },
      onIncomingCall: (_incomingCallConn, callerNrp, isVideo) => {
        const avatarCache = loadStoredJson<Record<string, string>>('wau_contacts_avatars', null, {});
        const contact = contactsRef.current.find((c) => c.id === callerNrp) || {
          id: callerNrp,
          name: `Prajurit (${callerNrp})`,
          rank: 'Prajurit AU',
          unit: 'Satuan P2P',
          avatar: avatarCache[callerNrp] || '',
        };

        try {
          (window as any).AndroidBridge?.onIncomingCall?.(contact.name, callerNrp);
        } catch (err) {
          console.warn('AndroidBridge error:', err);
        }

        if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
          try {
            (navigator as any).wakeLock.request('screen').catch(() => {});
          } catch (e) {}
        }

        p2pManager.sendCallSignal(callerNrp, 'RINGING');
        soundManager.startIncomingRingtone();

        setIncomingCall({
          callerNrp,
          callerName: contact.name,
          callerRank: contact.rank,
          callerAvatar: contact.avatar,
          isVideo,
        });
      },
      onFcmIncomingWake: (callerNrp, callerName, isVideo) => {
        const avatarCache = loadStoredJson<Record<string, string>>('wau_contacts_avatars', null, {});
        const contact = contactsRef.current.find((c) => c.id === callerNrp);
        const resolvedName = contact?.name || callerName || `Prajurit (${callerNrp})`;
        const resolvedRank = contact?.rank || 'Prajurit AU';
        const resolvedAvatar = contact?.avatar || avatarCache[callerNrp] || '';

        try {
          (window as any).AndroidBridge?.onIncomingCall?.(resolvedName, callerNrp);
        } catch (err) {}

        soundManager.startIncomingRingtone();
        setIncomingCall((prev) =>
          prev || {
            callerNrp,
            callerName: resolvedName,
            callerRank: resolvedRank,
            callerAvatar: resolvedAvatar,
            isVideo,
          }
        );
      },
      onCallSignal: (peerNrp, action) => {
        const cleanPeer = normalizeNrp(peerNrp);
        if (action === 'RINGING') {
          setActiveCall((prev) => {
            if (prev && normalizeNrp(prev.peerNrp) === cleanPeer && prev.callStatus === 'calling') {
              return { ...prev, callStatus: 'ringing' };
            }
            return prev;
          });
        } else if (action === 'ANSWERED') {
          soundManager.stopAllRingtones();
          setActiveCall((prev) => {
            if (prev && normalizeNrp(prev.peerNrp) === cleanPeer && prev.callStatus !== 'connected') {
              return { ...prev, callStatus: 'connecting' };
            }
            return prev;
          });
        } else if (action === 'HANGUP') {
          soundManager.stopAllRingtones();
          try {
            (window as any).AndroidBridge?.dismissCallNotification?.();
          } catch (e) {}
          p2pManager.cleanupCallTracks();

          const curIncoming = incomingCallRef.current;
          if (curIncoming && normalizeNrp(curIncoming.callerNrp) === cleanPeer) {
            const missedRecord: CallRecord = {
              id: 'call-' + Date.now(),
              peerId: curIncoming.callerNrp,
              name: curIncoming.callerName,
              rank: curIncoming.callerRank,
              avatar: curIncoming.callerAvatar,
              type: curIncoming.isVideo ? 'video' : 'voice',
              direction: 'missed',
              status: 'missed',
              timestamp: Date.now(),
              durationSec: 0,
            };
            setCalls((old) => [missedRecord, ...old]);
            setIncomingCall(null);
          }

          const curActive = activeCallRef.current;
          if (curActive && normalizeNrp(curActive.peerNrp) === cleanPeer) {
            const durationSec = callConnectedAtRef.current
              ? Math.max(1, Math.floor((Date.now() - callConnectedAtRef.current) / 1000))
              : 0;
            callConnectedAtRef.current = null;
            const record: CallRecord = {
              id: 'call-' + Date.now(),
              peerId: curActive.peerNrp,
              name: curActive.peerName,
              rank: curActive.rank,
              avatar: curActive.avatar,
              type: curActive.type,
              direction: curActive.direction,
              status: durationSec > 0 ? 'answered' : curActive.direction === 'incoming' ? 'missed' : 'answered',
              timestamp: Date.now(),
              durationSec,
              duration: durationSec > 0 ? formatDurationMMSS(durationSec) : undefined,
            };
            setCalls((old) => [record, ...old]);
            setActiveCall(null);
          }
        }
      },
      onRemoteStream: (remoteStream) => {
        setActiveCall((prev) => {
          if (prev) {
            return {
              ...prev,
              remoteStream,
              callStatus: prev.callStatus === 'connected' ? 'connected' : 'connecting',
            };
          }
          return prev;
        });
      },
      onCallMediaConnected: (peerNrp) => {
        const cleanPeer = normalizeNrp(peerNrp);
        soundManager.stopAllRingtones();
        if (!callConnectedAtRef.current) {
          callConnectedAtRef.current = Date.now();
        }
        setActiveCall((prev) => {
          if (prev && normalizeNrp(prev.peerNrp) === cleanPeer) {
            return {
              ...prev,
              callStatus: 'connected',
            };
          }
          return prev;
        });
      },
    });

    return () => {
      soundManager.stopAllRingtones();
      Object.values(typingExpireTimersRef.current).forEach((t) => clearTimeout(t));
      typingExpireTimersRef.current = {};
      p2pManager.disconnect();
    };
  }, [currentUserId]);

  const handleCompleteOnboarding = (profile: UserProfile) => {
    setCurrentUser(profile);
    localStorage.setItem('wau_user_profile', JSON.stringify(profile));
    localStorage.setItem('whatsappau_profile', JSON.stringify(profile));
    void p2pManager.registerFcmToken(undefined, profile.id);
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    setCurrentUser(updated);
    localStorage.setItem('wau_user_profile', JSON.stringify(updated));
    localStorage.setItem('whatsappau_profile', JSON.stringify(updated));
    p2pManager.updateLocalProfile(updated);
  };

  const handleAddContact = async (contact: UserProfile) => {
    setContacts((prev) => {
      if (prev.some((c) => c.id === contact.id)) return prev;
      return [...prev, contact];
    });

    if (currentUser) {
      await p2pManager.connectToPeer(contact.id, currentUser);
    }
  };

  const handleOpenChat = (chatId: string) => {
    setActiveChatId(chatId);
    markChatAsRead(chatId);
    if (!chatId.startsWith('group-') && currentUser) {
      const online = p2pManager.isPeerOnline(chatId);
      setOnlinePeers((prev) => ({ ...prev, [chatId]: online }));
      if (!online) {
        void p2pManager.connectToPeer(chatId, currentUser);
      }
    }
  };

  const handleSendMessage = async (text: string, type: any = 'text', extra: any = {}) => {
    if (!activeChatId || !currentUser) return;

    try {
      const sentMsg = await p2pManager.sendMessage(activeChatId, text, type, extra, currentUser);
      setMessagesMap((prev) => ({
        ...prev,
        [activeChatId]: [...(prev[activeChatId] || []), sentMsg],
      }));

      const previewText =
        type === 'text'
          ? text
          : type === 'image'
          ? 'Foto'
          : type === 'voice'
          ? 'Pesan suara'
          : type === 'document'
          ? extra.fileName || 'Dokumen'
          : text;

      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? {
                ...c,
                lastMessage: previewText,
                lastMessageTime: sentMsg.timestamp,
                lastSenderId: 'ME',
                lastMessageStatus: sentMsg.status,
                lastMessageType: type,
              }
            : c
        )
      );
    } catch (e) {
      console.error('Failed to send real P2P message:', e);
      alert('Gagal mengirim pesan P2P. Pastikan rekan aktif di jaringan.');
    }
  };

  const handleStartChat = async (contact: UserProfile) => {
    setShowNewChat(false);
    handleAddContact(contact);

    const existing = chats.find((c) => c.id === contact.id);
    if (!existing) {
      const newChat: Chat = {
        id: contact.id,
        isGroup: false,
        name: contact.name,
        rank: contact.rank,
        unit: contact.unit,
        avatar: contact.avatar,
        lastMessage: 'Koneksi P2P AES-256-GCM siap.',
        lastMessageTime: Date.now(),
        unreadCount: 0,
        isOnline: contact.isOnline,
      };
      setChats((prev) => [newChat, ...prev]);
    }
    handleOpenChat(contact.id);
  };

  const handleCreateGroup = (groupName: string, selectedNrps: string[]) => {
    setShowNewChat(false);
    const groupId = 'group-' + Date.now();
    const groupChat: Chat = {
      id: groupId,
      isGroup: true,
      name: groupName,
      unit: `Grup Satuan (${selectedNrps.length} Anggota)`,
      avatar: '',
      lastMessage: 'Grup taktis terenkripsi dibuat.',
      lastMessageTime: Date.now(),
      unreadCount: 0,
    };
    setChats((prev) => [groupChat, ...prev]);
    handleOpenChat(groupId);
  };

  // Real Outgoing Call
  const handleStartCall = async (peerNrp: string, name: string, type: 'voice' | 'video') => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video',
      });

      callConnectedAtRef.current = null;
      const contact = contacts.find((c) => c.id === peerNrp);
      p2pManager.startCall(peerNrp, stream, type);
      soundManager.startOutgoingTone();

      setActiveCall({
        peerNrp,
        peerName: name,
        rank: contact?.rank || 'Prajurit AU',
        avatar: contact?.avatar || '',
        type,
        direction: 'outgoing',
        callStatus: 'calling',
        localStream: stream,
        remoteStream: null,
      });
    } catch (e) {
      console.error('Failed to access media devices for call:', e);
      alert('Gagal mengakses mikrofon/kamera untuk panggilan.');
    }
  };

  // Real Answer Incoming Call
  const handleAcceptIncomingCall = async () => {
    if (!incomingCall) return;
    soundManager.stopAllRingtones();
    try {
      (window as any).AndroidBridge?.stopRingtone?.();
      (window as any).AndroidBridge?.dismissCallNotification?.();
    } catch (e) {}

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: incomingCall.isVideo,
      });

      callConnectedAtRef.current = null;
      p2pManager.answerIncomingCall(stream);
      void p2pManager.sendCallSignal(incomingCall.callerNrp, 'ANSWERED');
      try {
        (window as any).AndroidBridge?.onCallConnectionReady?.(
          incomingCall.callerName,
          incomingCall.callerNrp,
          incomingCall.isVideo ? 'video' : 'audio'
        );
      } catch (e) {}

      setActiveCall({
        peerNrp: incomingCall.callerNrp,
        peerName: incomingCall.callerName,
        rank: incomingCall.callerRank,
        avatar: incomingCall.callerAvatar,
        type: incomingCall.isVideo ? 'video' : 'voice',
        direction: 'incoming',
        callStatus: 'connecting',
        localStream: stream,
        remoteStream: null,
      });

      setIncomingCall(null);
    } catch (err) {
      console.error('Failed to get media for answering call:', err);
      alert('Gagal mengakses mikrofon/kamera untuk menjawab panggilan.');
      handleRejectIncomingCall();
    }
  };

  // Real Reject Incoming Call
  const handleRejectIncomingCall = () => {
    if (incomingCall) {
      soundManager.stopAllRingtones();
      try {
        (window as any).AndroidBridge?.stopRingtone?.();
        (window as any).AndroidBridge?.dismissCallNotification?.();
      } catch (e) {}
      p2pManager.sendCallSignal(incomingCall.callerNrp, 'HANGUP');
      p2pManager.cleanupCallTracks();

      const record: CallRecord = {
        id: 'call-' + Date.now(),
        peerId: incomingCall.callerNrp,
        name: incomingCall.callerName,
        rank: incomingCall.callerRank,
        avatar: incomingCall.callerAvatar,
        type: incomingCall.isVideo ? 'video' : 'voice',
        direction: 'missed',
        status: 'missed',
        timestamp: Date.now(),
        durationSec: 0,
      };
      setCalls((prev) => [record, ...prev]);
      setIncomingCall(null);
    }
  };

  // Real End Active Call (Two-Way Hangup)
  const handleEndActiveCall = () => {
    if (!activeCall) return;
    soundManager.stopAllRingtones();
    try {
      (window as any).AndroidBridge?.dismissCallNotification?.();
    } catch (e) {}
    p2pManager.hangup(activeCall.peerNrp);

    const durationSec = callConnectedAtRef.current
      ? Math.max(1, Math.floor((Date.now() - callConnectedAtRef.current) / 1000))
      : 0;
    callConnectedAtRef.current = null;

    const record: CallRecord = {
      id: 'call-' + Date.now(),
      peerId: activeCall.peerNrp,
      name: activeCall.peerName,
      rank: activeCall.rank,
      avatar: activeCall.avatar,
      type: activeCall.type,
      direction: activeCall.direction,
      status: durationSec > 0 ? 'answered' : activeCall.direction === 'incoming' ? 'missed' : 'answered',
      timestamp: Date.now(),
      durationSec,
      duration: durationSec > 0 ? formatDurationMMSS(durationSec) : undefined,
    };
    setCalls((prev) => [record, ...prev]);
    setActiveCall(null);
  };

  // Expose native Android WebView answer/reject bridge hooks
  const acceptRef = useRef(handleAcceptIncomingCall);
  const rejectRef = useRef(handleRejectIncomingCall);
  const endRef = useRef(handleEndActiveCall);
  acceptRef.current = handleAcceptIncomingCall;
  rejectRef.current = handleRejectIncomingCall;
  endRef.current = handleEndActiveCall;

  useEffect(() => {
    (window as any).__WAAU_NATIVE_ANSWER__ = () => {
      void acceptRef.current();
    };
    (window as any).__WAAU_NATIVE_REJECT__ = () => {
      if (incomingCallRef.current) {
        rejectRef.current();
      } else if (activeCallRef.current) {
        endRef.current();
      }
    };
    return () => {
      delete (window as any).__WAAU_NATIVE_ANSWER__;
      delete (window as any).__WAAU_NATIVE_REJECT__;
    };
  }, []);

  if (!currentUser) {
    return <OnboardingModal onComplete={handleCompleteOnboarding} />;
  }

  if (showSplash) {
    return <Splash onFinish={() => setShowSplash(false)} />;
  }

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeMessages = activeChatId ? messagesMap[activeChatId] || [] : [];
  const unreadChatsCount = chats.reduce((acc, c) => acc + c.unreadCount, 0);
  const missedCallsCount = calls.filter(
    (c) => c.direction === 'missed' || c.status === 'missed' || c.status === 'rejected'
  ).length;

  return (
    <div
      className={`h-[100dvh] w-full flex flex-col overflow-hidden select-none font-sans ${
        darkMode ? 'dark bg-[#111B21]' : 'bg-[#FFFFFF]'
      }`}
    >
      {/* Real Incoming Call Screen Overlay */}
      {incomingCall && (
        <IncomingCallModal
          callerNrp={incomingCall.callerNrp}
          callerName={incomingCall.callerName}
          callerRank={incomingCall.callerRank}
          callerAvatar={incomingCall.callerAvatar}
          isVideo={incomingCall.isVideo}
          onAccept={handleAcceptIncomingCall}
          onReject={handleRejectIncomingCall}
        />
      )}

      {/* Real Active Call Screen Overlay */}
      {activeCall && (
        <CallScreen
          peerNrp={activeCall.peerNrp}
          peerName={activeCall.peerName}
          rank={activeCall.rank}
          avatar={activeCall.avatar}
          type={activeCall.type}
          direction={activeCall.direction}
          callStatus={activeCall.callStatus}
          localStream={activeCall.localStream}
          remoteStream={activeCall.remoteStream}
          darkMode={darkMode}
          onSwitchCamera={async (facing) => {
            const updatedStream = await p2pManager.switchCamera(facing);
            if (updatedStream) {
              setActiveCall((prev) => (prev ? { ...prev, localStream: updatedStream } : prev));
            }
          }}
          onEndCall={handleEndActiveCall}
        />
      )}

      {/* Main Container Layout */}
      <div className="flex-1 flex flex-col w-full max-w-md md:max-w-2xl lg:max-w-3xl mx-auto shadow-2xl overflow-hidden relative border-x border-gray-200 dark:border-[#222D34] h-full">
        {activeChatId && activeChat ? (
          <ChatRoom
            chat={activeChat}
            messages={activeMessages}
            currentUser={currentUser}
            isPeerOnline={
              onlinePeers[activeChat.id] ??
              contacts.find((c) => c.id === activeChat.id)?.isOnline ??
              activeChat.isOnline ??
              false
            }
            isPeerTyping={Boolean(typingPeers[activeChat.id])}
            darkMode={darkMode}
            onBack={() => setActiveChatId(null)}
            onSendMessage={handleSendMessage}
            onTypingChange={(isTyping) => {
              if (!activeChat.isGroup) {
                p2pManager.sendTypingStatus(activeChat.id, isTyping);
              }
            }}
            onStartCall={(type) => handleStartCall(activeChat.id, activeChat.name, type)}
            onToggleStarMessage={(msgId) => {
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: prev[activeChatId].map((m) =>
                  m.id === msgId ? { ...m, isStarred: !m.isStarred } : m
                ),
              }));
            }}
            onDeleteMessage={(msgId) => {
              setMessagesMap((prev) => {
                const updatedList = (prev[activeChatId] || []).filter((m) => m.id !== msgId);
                const latest = updatedList[updatedList.length - 1];
                setChats((prevChats) =>
                  prevChats.map((c) => {
                    if (c.id !== activeChatId) return c;
                    if (!latest) {
                      return {
                        ...c,
                        lastMessage: 'Belum ada pesan',
                        lastSenderId: undefined,
                        lastMessageStatus: undefined,
                        lastMessageType: undefined,
                      };
                    }
                    return {
                      ...c,
                      lastMessage:
                        latest.type === 'text'
                          ? latest.text
                          : latest.type === 'image'
                          ? 'Foto'
                          : latest.type === 'voice'
                          ? 'Pesan suara'
                          : latest.fileName || 'Dokumen',
                      lastMessageTime: latest.timestamp,
                      lastSenderId: latest.senderId === 'ME' || latest.senderId === currentUser.id ? 'ME' : latest.senderId,
                      lastMessageStatus: latest.status,
                      lastMessageType: latest.type,
                    };
                  })
                );
                return {
                  ...prev,
                  [activeChatId]: updatedList,
                };
              });
            }}
            onAddReaction={(msgId, emoji) => {
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: prev[activeChatId].map((m) =>
                  m.id === msgId
                    ? {
                        ...m,
                        reactions: [
                          ...(m.reactions || []),
                          { emoji, userId: currentUser.id, userName: currentUser.name },
                        ],
                      }
                    : m
                ),
              }));
            }}
            onClearChat={(chatId) => {
              setMessagesMap((prev) => ({ ...prev, [chatId]: [] }));
              setChats((prev) =>
                prev.map((c) =>
                  c.id === chatId ? { ...c, lastMessage: 'Chat dibersihkan', lastMessageTime: Date.now() } : c
                )
              );
            }}
            onDeleteContact={(contactId) => {
              setContacts((prev) => prev.filter((c) => c.id !== contactId));
              setChats((prev) => prev.filter((c) => c.id !== contactId));
              setMessagesMap((prev) => {
                const copy = { ...prev };
                delete copy[contactId];
                return copy;
              });
              setActiveChatId(null);
            }}
          />
        ) : (
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            <Header
              darkMode={darkMode}
              connectionStatus={connectionStatus}
              onResetConnection={() => p2pManager.resetConnection()}
              onOpenSearch={() => setActiveTab('contacts')}
              onOpenNewGroup={() => {
                setNewChatInitialMode('group');
                setShowNewChat(true);
              }}
              onOpenLinkedDevices={() => setShowLinkedDevices(true)}
              onOpenStarred={() => setShowStarred(true)}
              onOpenSettings={() => setShowSettings(true)}
              onOpenCamera={() => {
                setNewChatInitialMode('scan');
                setShowNewChat(true);
              }}
            />

            <div className="flex-1 overflow-hidden">
              {activeTab === 'chats' && (
                <ChatListTab
                  chats={chats}
                  contacts={contacts}
                  activeChatId={activeChatId}
                  typingPeers={typingPeers}
                  onlinePeers={onlinePeers}
                  onSelectChat={handleOpenChat}
                  onOpenNewChat={() => {
                    setNewChatInitialMode('menu');
                    setShowNewChat(true);
                  }}
                  darkMode={darkMode}
                />
              )}

              {activeTab === 'calls' && (
                <CallsTab
                  calls={calls}
                  contacts={contacts}
                  darkMode={darkMode}
                  onStartCall={handleStartCall}
                  onOpenNewCall={() => {
                    setNewChatInitialMode('menu');
                    setShowNewChat(true);
                  }}
                  onClearCalls={() => setCalls([])}
                />
              )}

              {activeTab === 'contacts' && (
                <ContactsTab
                  contacts={contacts}
                  onlinePeers={onlinePeers}
                  darkMode={darkMode}
                  onSelectContactChat={handleStartChat}
                  onStartCall={handleStartCall}
                  onOpenNewChatMode={(mode) => {
                    setNewChatInitialMode(mode);
                    setShowNewChat(true);
                  }}
                />
              )}
            </div>

            <Tabs
              activeTab={activeTab}
              onChangeTab={setActiveTab}
              unreadChatsCount={unreadChatsCount}
              missedCallsCount={missedCallsCount}
              contactsCount={contacts.length}
              darkMode={darkMode}
            />
          </div>
        )}
      </div>

      {/* Modals */}
      {showSettings && (
        <SettingsModal
          currentUser={currentUser}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode(!darkMode)}
          onUpdateProfile={handleUpdateProfile}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showNewChat && (
        <NewChatModal
          contacts={contacts}
          darkMode={darkMode}
          initialMode={newChatInitialMode}
          onStartChat={handleStartChat}
          onAddContact={handleAddContact}
          onCreateGroup={handleCreateGroup}
          onClose={() => setShowNewChat(false)}
        />
      )}

      {showStarred && (
        <StarredMessagesModal
          starredMessages={Object.values(messagesMap).flat().filter((m) => m.isStarred)}
          darkMode={darkMode}
          onClose={() => setShowStarred(false)}
        />
      )}

      {showLinkedDevices && (
        <LinkedDevicesModal
          userId={currentUser.id}
          darkMode={darkMode}
          onClose={() => setShowLinkedDevices(false)}
        />
      )}
    </div>
  );
}
