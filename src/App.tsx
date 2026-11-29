import React, { useState, useEffect } from 'react';
import { Splash } from './components/Splash';
import { OnboardingModal } from './components/OnboardingModal';
import { Header } from './components/Header';
import { Tabs, TabType } from './components/Tabs';
import { ChatListTab } from './components/ChatListTab';
import { StatusTab } from './components/StatusTab';
import { CommunitiesTab } from './components/CommunitiesTab';
import { CallsTab } from './components/CallsTab';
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
  StatusStory,
  CallRecord,
  CommunityGroup
} from './types';
import { p2pManager } from './utils/p2pManager';
import { soundManager } from './utils/audio';
import { INITIAL_COMMUNITIES } from './utils/p2p';

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    const saved = localStorage.getItem('whatsappau_profile');
    return saved ? JSON.parse(saved) : null;
  });

  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>('chats');
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected');

  // Zero mock data by default (100% real P2P storage)
  const [contacts, setContacts] = useState<UserProfile[]>(() => {
    const saved = localStorage.getItem('whatsappau_contacts');
    return saved ? JSON.parse(saved) : [];
  });

  const [chats, setChats] = useState<Chat[]>(() => {
    const saved = localStorage.getItem('whatsappau_chats');
    return saved ? JSON.parse(saved) : [];
  });

  const [messagesMap, setMessagesMap] = useState<Record<string, Message[]>>(() => {
    const saved = localStorage.getItem('whatsappau_messages');
    return saved ? JSON.parse(saved) : {};
  });

  const [statuses, setStatuses] = useState<StatusStory[]>([]);
  const [communities] = useState<CommunityGroup[]>(INITIAL_COMMUNITIES);
  const [calls, setCalls] = useState<CallRecord[]>(() => {
    const saved = localStorage.getItem('whatsappau_calls');
    return saved ? JSON.parse(saved) : [];
  });

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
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
    callStatus: 'calling' | 'ringing' | 'connected';
    localStream: MediaStream | null;
    remoteStream: MediaStream | null;
  } | null>(null);

  // Persistence
  useEffect(() => {
    localStorage.setItem('whatsappau_contacts', JSON.stringify(contacts));
  }, [contacts]);

  useEffect(() => {
    localStorage.setItem('whatsappau_chats', JSON.stringify(chats));
  }, [chats]);

  useEffect(() => {
    localStorage.setItem('whatsappau_messages', JSON.stringify(messagesMap));
  }, [messagesMap]);

  useEffect(() => {
    localStorage.setItem('whatsappau_calls', JSON.stringify(calls));
  }, [calls]);

  // Initialize PeerJS when currentUser is present
  useEffect(() => {
    if (!currentUser) return;

    p2pManager.initialize(currentUser.id, currentUser, {
      onMessage: (peerNrp, message) => {
        setMessagesMap((prev) => ({
          ...prev,
          [peerNrp]: [...(prev[peerNrp] || []), message],
        }));

        setChats((prev) => {
          const exists = prev.find((c) => c.id === peerNrp);
          if (exists) {
            return prev.map((c) =>
              c.id === peerNrp
                ? {
                    ...c,
                    lastMessage: message.text,
                    lastMessageTime: message.timestamp,
                    unreadCount: activeChatId === peerNrp ? 0 : c.unreadCount + 1,
                  }
                : c
            );
          } else {
            const contact = contacts.find((ct) => ct.id === peerNrp) || {
              id: peerNrp,
              name: `Prajurit (${peerNrp})`,
              rank: 'Prajurit AU',
              unit: 'Satuan P2P',
              avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
            };
            const newChat: Chat = {
              id: peerNrp,
              isGroup: false,
              name: contact.name,
              rank: contact.rank,
              unit: contact.unit,
              avatar: contact.avatar,
              lastMessage: message.text,
              lastMessageTime: message.timestamp,
              unreadCount: activeChatId === peerNrp ? 0 : 1,
            };
            return [newChat, ...prev];
          }
        });
      },
      onContactDiscovered: (discoveredContact) => {
        setContacts((prev) => {
          if (prev.some((c) => c.id === discoveredContact.id)) return prev;
          return [...prev, discoveredContact];
        });
      },
      onConnectionStatus: (status) => {
        setConnectionStatus(status);
      },
      onIncomingCall: (incomingCallConn, callerNrp, isVideo) => {
        const contact = contacts.find((c) => c.id === callerNrp) || {
          id: callerNrp,
          name: `Prajurit (${callerNrp})`,
          rank: 'Prajurit AU',
          unit: 'Satuan P2P',
          avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
        };

        // 1. Immediately wake up Android lock screen & trigger full-screen native notification
        try {
          (window as any).AndroidBridge?.onIncomingCall?.(contact.name, callerNrp);
        } catch (err) {
          console.warn('AndroidBridge error:', err);
        }

        // 2. Request web screen wake lock if available
        if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
          try {
            (navigator as any).wakeLock.request('screen').catch(() => {});
          } catch (e) {}
        }

        // 3. Send RINGING signal back to caller so their screen shows "Berdering..."
        p2pManager.sendCallSignal(callerNrp, 'RINGING');

        // 4. Play Web Audio continuous incoming ringtone & vibrate
        soundManager.startIncomingRingtone();

        // 5. Show IncomingCallModal overlay
        setIncomingCall({
          callerNrp,
          callerName: contact.name,
          callerRank: contact.rank,
          callerAvatar: contact.avatar,
          isVideo,
        });
      },
      onCallSignal: (peerNrp, action) => {
        if (action === 'RINGING') {
          setActiveCall((prev) => {
            if (prev && prev.peerNrp === peerNrp && prev.callStatus === 'calling') {
              return { ...prev, callStatus: 'ringing' };
            }
            return prev;
          });
        } else if (action === 'ANSWERED') {
          soundManager.stopRingtone();
          setActiveCall((prev) => {
            if (prev && prev.peerNrp === peerNrp) {
              return { ...prev, callStatus: 'connected' };
            }
            return prev;
          });
        } else if (action === 'HANGUP') {
          soundManager.stopRingtone();
          p2pManager.cleanupCallTracks();

          setIncomingCall((prev) => (prev && prev.callerNrp === peerNrp ? null : prev));

          setActiveCall((prev) => {
            if (prev && prev.peerNrp === peerNrp) {
              const record: CallRecord = {
                id: 'call-' + Date.now(),
                peerId: prev.peerNrp,
                name: prev.peerName,
                rank: prev.rank,
                avatar: prev.avatar,
                type: prev.type,
                direction: prev.direction,
                timestamp: Date.now(),
              };
              setCalls((old) => [record, ...old]);
              return null;
            }
            return prev;
          });
        }
      },
      onRemoteStream: (remoteStream) => {
        soundManager.stopRingtone();
        setActiveCall((prev) => {
          if (prev) {
            return {
              ...prev,
              remoteStream,
              callStatus: 'connected',
            };
          }
          return prev;
        });
      },
    });

    return () => {
      soundManager.stopRingtone();
      p2pManager.disconnect();
    };
  }, [currentUser]);

  const handleCompleteOnboarding = (profile: UserProfile) => {
    setCurrentUser(profile);
    localStorage.setItem('whatsappau_profile', JSON.stringify(profile));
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

  const handleSendMessage = async (text: string, type: any = 'text', extra: any = {}) => {
    if (!activeChatId || !currentUser) return;

    try {
      const sentMsg = await p2pManager.sendMessage(activeChatId, text, type, extra, currentUser);
      setMessagesMap((prev) => ({
        ...prev,
        [activeChatId]: [...(prev[activeChatId] || []), sentMsg],
      }));

      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? { ...c, lastMessage: type === 'text' ? text : `[${type.toUpperCase()}]`, lastMessageTime: Date.now() }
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
      };
      setChats([newChat, ...chats]);
    }
    setActiveChatId(contact.id);
  };

  const handleCreateGroup = (groupName: string, selectedNrps: string[]) => {
    setShowNewChat(false);
    const groupId = 'group-' + Date.now();
    const groupChat: Chat = {
      id: groupId,
      isGroup: true,
      name: groupName,
      unit: `Grup Satuan (${selectedNrps.length} Anggota)`,
      avatar: 'https://images.unsplash.com/photo-1541185933-ef5d8ed016c2?w=150&auto=format&fit=crop&q=80',
      lastMessage: 'Grup taktis terenkripsi dibuat.',
      lastMessageTime: Date.now(),
      unreadCount: 0,
    };
    setChats([groupChat, ...chats]);
    setActiveChatId(groupId);
  };

  // Real Outgoing Call
  const handleStartCall = async (peerNrp: string, name: string, type: 'voice' | 'video') => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video',
      });

      const contact = contacts.find((c) => c.id === peerNrp);
      p2pManager.startCall(peerNrp, stream, type);
      soundManager.startOutgoingTone();

      setActiveCall({
        peerNrp,
        peerName: name,
        rank: contact?.rank || 'Prajurit AU',
        avatar: contact?.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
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
    soundManager.stopRingtone();
    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {}

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: incomingCall.isVideo,
      });

      p2pManager.answerIncomingCall(stream);
      p2pManager.sendCallSignal(incomingCall.callerNrp, 'ANSWERED');

      setActiveCall({
        peerNrp: incomingCall.callerNrp,
        peerName: incomingCall.callerName,
        rank: incomingCall.callerRank,
        avatar: incomingCall.callerAvatar,
        type: incomingCall.isVideo ? 'video' : 'voice',
        direction: 'incoming',
        callStatus: 'connected',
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
      soundManager.stopRingtone();
      try {
        (window as any).AndroidBridge?.stopRingtone?.();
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
        timestamp: Date.now(),
      };
      setCalls((prev) => [record, ...prev]);
      setIncomingCall(null);
    }
  };

  // Real End Active Call (Two-Way Hangup)
  const handleEndActiveCall = () => {
    if (!activeCall) return;
    soundManager.stopRingtone();
    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {}
    p2pManager.hangup(activeCall.peerNrp);

    const record: CallRecord = {
      id: 'call-' + Date.now(),
      peerId: activeCall.peerNrp,
      name: activeCall.peerName,
      rank: activeCall.rank,
      avatar: activeCall.avatar,
      type: activeCall.type,
      direction: activeCall.direction,
      timestamp: Date.now(),
    };
    setCalls((prev) => [record, ...prev]);
    setActiveCall(null);
  };

  if (!currentUser) {
    return <OnboardingModal onComplete={handleCompleteOnboarding} />;
  }

  if (showSplash) {
    return <Splash onFinish={() => setShowSplash(false)} />;
  }

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeMessages = activeChatId ? messagesMap[activeChatId] || [] : [];
  const unreadChatsCount = chats.reduce((acc, c) => acc + c.unreadCount, 0);

  return (
    <div className={`h-[100dvh] w-full flex flex-col overflow-hidden select-none font-sans ${darkMode ? 'dark bg-[#111B21]' : 'bg-[#FFFFFF]'}`}>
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
            darkMode={darkMode}
            onBack={() => setActiveChatId(null)}
            onSendMessage={handleSendMessage}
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
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: prev[activeChatId].filter((m) => m.id !== msgId),
              }));
            }}
            onAddReaction={(msgId, emoji) => {
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: prev[activeChatId].map((m) =>
                  m.id === msgId
                    ? {
                        ...m,
                        reactions: [...(m.reactions || []), { emoji, userId: currentUser.id, userName: currentUser.name }],
                      }
                    : m
                ),
              }));
            }}
          />
        ) : (
          <div className="flex-1 flex flex-col h-full overflow-hidden">
            <Header
              darkMode={darkMode}
              connectionStatus={connectionStatus}
              onResetConnection={() => p2pManager.resetConnection()}
              onOpenSearch={() => {}}
              onOpenNewGroup={() => setShowNewChat(true)}
              onOpenLinkedDevices={() => setShowLinkedDevices(true)}
              onOpenStarred={() => setShowStarred(true)}
              onOpenSettings={() => setShowSettings(true)}
              onOpenCamera={() => setActiveTab('updates')}
            />

            <div className="flex-1 overflow-hidden">
              {activeTab === 'chats' && (
                <ChatListTab
                  chats={chats}
                  contacts={contacts}
                  activeChatId={activeChatId}
                  onSelectChat={(id) => {
                    setActiveChatId(id);
                    setChats((prev) =>
                      prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c))
                    );
                  }}
                  onOpenNewChat={() => setShowNewChat(true)}
                  darkMode={darkMode}
                />
              )}
              {activeTab === 'updates' && (
                <StatusTab
                  statuses={statuses}
                  darkMode={darkMode}
                  onAddStatus={(st) => setStatuses([st, ...statuses])}
                />
              )}
              {activeTab === 'communities' && (
                <CommunitiesTab
                  communities={communities}
                  darkMode={darkMode}
                  onSelectGroup={(gName) => {
                    const groupChatId = 'group-' + gName;
                    const existing = chats.find((c) => c.id === groupChatId);
                    if (!existing) {
                      const newG: Chat = {
                        id: groupChatId,
                        isGroup: true,
                        name: gName,
                        unit: 'Komando Satuan TNI AU',
                        avatar: 'https://images.unsplash.com/photo-1541185933-ef5d8ed016c2?w=150&auto=format&fit=crop&q=80',
                        lastMessage: 'Grup taktis terenkripsi aktif.',
                        lastMessageTime: Date.now(),
                        unreadCount: 0,
                      };
                      setChats([newG, ...chats]);
                    }
                    setActiveChatId(groupChatId);
                  }}
                />
              )}
              {activeTab === 'calls' && (
                <CallsTab
                  calls={calls}
                  darkMode={darkMode}
                  onStartCall={handleStartCall}
                  onOpenNewCall={() => setShowNewChat(true)}
                />
              )}
            </div>

            <Tabs
              activeTab={activeTab}
              onChangeTab={setActiveTab}
              unreadChatsCount={unreadChatsCount}
              unreadUpdatesCount={statuses.filter((s) => !s.viewed).length}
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
          onClose={() => setShowSettings(false)}
        />
      )}

      {showNewChat && (
        <NewChatModal
          contacts={contacts}
          darkMode={darkMode}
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
