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

  // Zero mock data by default (empty lists)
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
  const [calls, setCalls] = useState<CallRecord[]>([]);

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [showStarred, setShowStarred] = useState(false);
  const [showLinkedDevices, setShowLinkedDevices] = useState(false);
  const [activeCall, setActiveCall] = useState<{
    peerId: string;
    name: string;
    rank: string;
    avatar: string;
    type: 'voice' | 'video';
    direction: 'incoming' | 'outgoing';
    mediaStream?: MediaStream;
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
            // Create chat if not exists
            const contact = contacts.find((ct) => ct.id === peerNrp) || {
              id: peerNrp,
              name: `Prajurit ${peerNrp}`,
              rank: 'Prajurit',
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
      onIncomingCall: (incomingCall, callerNrp) => {
        const contact = contacts.find((c) => c.id === callerNrp) || {
          id: callerNrp,
          name: `Prajurit ${callerNrp}`,
          rank: 'Prajurit',
          unit: 'Satuan P2P',
          avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
        };

        incomingCall.answer(); // Answer automatically or prompt user
        setActiveCall({
          peerId: callerNrp,
          name: contact.name,
          rank: contact.rank,
          avatar: contact.avatar,
          type: 'voice',
          direction: 'incoming',
        });
      },
    });

    return () => {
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

    // Try connecting to peer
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
      alert('Gagal mengirim pesan P2P. Pastikan rekan online.');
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

  const handleStartCall = async (peerId: string, name: string, type: 'voice' | 'video') => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video',
      });
      p2pManager.startCall(peerId, stream, type);

      const contact = contacts.find((c) => c.id === peerId);
      setActiveCall({
        peerId,
        name,
        rank: contact?.rank || 'Prajurit AU',
        avatar: contact?.avatar || currentUser?.avatar || '',
        type,
        direction: 'outgoing',
        mediaStream: stream,
      });
    } catch (e) {
      console.error('Failed to access media devices for call:', e);
      alert('Gagal mengakses mikrofon/kamera untuk panggilan.');
    }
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
    <div className={`w-screen h-[100dvh] flex flex-col overflow-hidden select-none font-sans ${darkMode ? 'dark bg-[#111B21]' : 'bg-gray-100'}`}>
      {/* Active Call Screen Overlay */}
      {activeCall && (
        <CallScreen
          peerName={activeCall.name}
          rank={activeCall.rank}
          avatar={activeCall.avatar}
          type={activeCall.type}
          direction={activeCall.direction}
          darkMode={darkMode}
          onEndCall={() => {
            if (activeCall.mediaStream) {
              activeCall.mediaStream.getTracks().forEach((t) => t.stop());
            }
            const newCall: CallRecord = {
              id: 'call-' + Date.now(),
              peerId: activeCall.peerId,
              name: activeCall.name,
              rank: activeCall.rank,
              avatar: activeCall.avatar,
              type: activeCall.type,
              direction: activeCall.direction,
              timestamp: Date.now(),
            };
            setCalls([newCall, ...calls]);
            setActiveCall(null);
          }}
        />
      )}

      {/* Main Container Layout */}
      <div className="flex-1 flex flex-col max-w-2xl w-full mx-auto shadow-2xl overflow-hidden relative border-x border-gray-300 dark:border-[#222D34]">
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
