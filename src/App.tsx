import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Splash } from './components/Splash';
import { OnboardingModal } from './components/OnboardingModal';
import { Header } from './components/Header';
import { Tabs, TabType } from './components/Tabs';
import { ChatListTab } from './components/ChatListTab';
import { CallsTab } from './components/CallsTab';
import { ContactsTab } from './components/ContactsTab';
import { StatusTab } from './components/StatusTab';
import { ChatRoom } from './components/ChatRoom';
import { CallScreen } from './components/CallScreen';
import { IncomingCallModal } from './components/IncomingCallModal';
import { SettingsModal, PrivacySettings } from './components/SettingsModal';
import { NewChatModal } from './components/NewChatModal';
import { StarredMessagesModal } from './components/StarredMessagesModal';
import { LinkedDevicesModal } from './components/LinkedDevicesModal';
import { PermissionsSetupModal } from './components/PermissionsSetupModal';
import { StandbyOverlay } from './components/StandbyOverlay';
import { ProfilePreviewModal, ProfilePreviewTarget } from './components/ProfilePreviewModal';
import {
  UserProfile,
  Chat,
  Message,
  CallRecord,
  StatusStory,
  CallParticipant,
} from './types';
import { Lock, Download, X } from 'lucide-react';
import {
  p2pManager,
  normalizeNrp,
  savePendingCallToStorage,
  readPendingCallFromStorage,
  clearPendingCallFromStorage,
  buildDeterministicRoomName,
  buildGroupRoomName,
} from './utils/p2pManager';
import { supabaseSignaling, SupabaseContactRow, AppVersionInfo } from './utils/supabaseClient';
import { deriveGroupAesKey, encryptMessage } from './utils/crypto';
import { registerFcmToken } from './utils/fcmToken';
import { soundManager } from './utils/audio';
import { getCachedMasterNrpProfiles } from './utils/masterNrpCache';
import {
  saveFileToLocalDb,
  getFileObjectUrlFromLocalDb,
  getFileBlobFromLocalDb,
  blobToDataUrl,
} from './utils/fileStorage';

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

const DEFAULT_APP_VERSION = '1.0.0';

function getInstalledAppVersion(): string {
  try {
    const bridgeVer = (window as any).AndroidBridge?.getAppVersion?.();
    if (typeof bridgeVer === 'string' && bridgeVer.trim()) {
      return bridgeVer.trim();
    }
  } catch {}
  return DEFAULT_APP_VERSION;
}

function isNewerVersion(remote: string, current: string): boolean {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('.')
      .map((n) => parseInt(n.replace(/\D/g, ''), 10) || 0);
  const r = parse(remote);
  const c = parse(current);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] || 0;
    const cv = c[i] || 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function formatDurationMMSS(sec: number): string {
  const m = Math.floor(sec / 60).toString().padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function buildPreviewLabel(msg: Pick<Message, 'type' | 'text' | 'fileName' | 'isDeleted'>): string {
  if (msg.isDeleted) return 'Pesan ini telah dihapus';
  if (msg.type === 'text') return msg.text;
  if (msg.type === 'image') return 'Foto';
  if (msg.type === 'voice') return 'Pesan suara';
  if (msg.type === 'document') return msg.fileName || 'Dokumen';
  if (msg.type === 'missed_call') return msg.text || 'Panggilan tak terjawab';
  return msg.text;
}

const STATUS_PRIORITY: Record<'failed' | 'sent' | 'delivered' | 'read', number> = {
  failed: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

export default function App() {
  const [showSplash, setShowSplash] = useState(() => {
    try {
      const pendingRaw = (window as any).AndroidBridge?.consumePendingCall?.();
      if (pendingRaw && typeof pendingRaw === 'string' && pendingRaw.length > 2) {
        return false;
      }
      if ((window as any).__WAAU_AUTO_ANSWER_PENDING__?.active) {
        return false;
      }
    } catch {}
    return true;
  });
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() =>
    loadStoredJson<UserProfile | null>('wau_user_profile', 'whatsappau_profile', null)
  );

  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>('chats');
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'connecting' | 'disconnected'>('disconnected');

  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>(() =>
    loadStoredJson<PrivacySettings>('wau_privacy_settings', null, {
      readReceipts: true,
      showOnline: true,
      soundEnabled: true,
      secureScreen: false,
      idleLockEnabled: false,
      idleLockPin: '',
      autoDimStandbyEnabled: true,
    })
  );
  const [isIdleLocked, setIsIdleLocked] = useState(false);
  const [idlePinInput, setIdlePinInput] = useState('');
  const [idlePinError, setIdlePinError] = useState('');
  const [isStandbyActive, setIsStandbyActive] = useState(false);
  const [supabaseErrorToast, setSupabaseErrorToast] = useState<string | null>(null);
  const lastUserInteractionRef = useRef<number>(Date.now());
  const isStandbyActiveRef = useRef(false);
  isStandbyActiveRef.current = isStandbyActive;

  const saveGroupsLocalCache = useCallback((groupChats: Chat[]) => {
    try {
      const onlyGroups = groupChats.filter((c) => c.isGroup);
      localStorage.setItem('waau_groups_cache', JSON.stringify(onlyGroups));
    } catch {}
  }, []);

  const syncGroupsFromSupabase = useCallback(async () => {
    const myNrp = normalizeNrp(currentUserRef.current?.id || '');
    if (!myNrp || !/^[0-9]{6}$/.test(myNrp)) return;
    const { map: masterMap } = getCachedMasterNrpProfiles();

    const resolveMemberProfile = (m: {
      nrp: string;
      name?: string;
      rank?: string;
      unit?: string;
    }): UserProfile => {
      const cleanNrp = normalizeNrp(m.nrp);
      if (cleanNrp === myNrp && currentUserRef.current) {
        return { ...currentUserRef.current, id: myNrp, nrp: myNrp };
      }
      const fromContacts = contactsRef.current.find((c) => normalizeNrp(c.id) === cleanNrp);
      const fromMaster = masterMap.get(cleanNrp);
      const hasExplicitName = Boolean(m.name && m.name !== `Prajurit (${cleanNrp})`);
      return {
        id: cleanNrp,
        nrp: cleanNrp,
        name:
          (hasExplicitName ? m.name : '') ||
          fromContacts?.name ||
          fromMaster?.name ||
          `Prajurit (${cleanNrp})`,
        rank: m.rank || fromContacts?.rank || fromMaster?.rank || 'Prajurit AU',
        unit: m.unit || fromContacts?.unit || fromMaster?.unit || 'Satuan TNI AU',
        avatar: fromContacts?.avatar || fromMaster?.avatar || '',
        statusText: fromContacts?.statusText || '',
        isOnline: Boolean(fromContacts?.isOnline),
      };
    };

    let cachedLocalGroups: Chat[] = [];
    try {
      const rawCache = localStorage.getItem('waau_groups_cache');
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (Array.isArray(parsed)) cachedLocalGroups = parsed;
      }
    } catch {}

    const remoteGroups = await supabaseSignaling.fetchUserGroups(myNrp);
    if ((!remoteGroups || remoteGroups.length === 0) && cachedLocalGroups.length === 0) return;

    setChats((prev) => {
      let changed = false;
      const byId = new Map<string, Chat>();
      for (const c of prev) byId.set(c.id, c);

      for (const cached of cachedLocalGroups) {
        if (cached && cached.id && !byId.has(cached.id)) {
          changed = true;
          byId.set(cached.id, { ...cached, isGroup: true });
        }
      }

      for (const g of remoteGroups || []) {
        const participants: UserProfile[] = g.members.map(resolveMemberProfile);
        const memberCount = participants.length;
        const unitLabel = memberCount > 0 ? `${memberCount} Anggota` : 'Grup Satuan';
        const existing = byId.get(g.id);

        if (existing) {
          const prevCount = existing.participants?.length || 0;
          if (
            existing.name !== g.name ||
            existing.unit !== unitLabel ||
            prevCount !== memberCount
          ) {
            changed = true;
            byId.set(g.id, {
              ...existing,
              isGroup: true,
              name: g.name || existing.name,
              unit: unitLabel,
              participants: memberCount > 0 ? participants : existing.participants,
            });
          }
        } else {
          changed = true;
          byId.set(g.id, {
            id: g.id,
            isGroup: true,
            name: g.name,
            unit: unitLabel,
            avatar: '',
            lastMessage: 'Grup taktis terenkripsi.',
            lastMessageTime: g.updatedAt || g.createdAt || Date.now(),
            unreadCount: 0,
            participants,
          });
        }
      }

      if (!changed) return prev;
      const next = Array.from(byId.values()).sort(
        (a, b) => (b.lastMessageTime || 0) - (a.lastMessageTime || 0)
      );
      saveGroupsLocalCache(next);
      return next;
    });
  }, [saveGroupsLocalCache]);
  const syncGroupsRef = useRef(syncGroupsFromSupabase);
  syncGroupsRef.current = syncGroupsFromSupabase;

  const exitStandby = useCallback(() => {
    lastUserInteractionRef.current = Date.now();
    if (isStandbyActiveRef.current) {
      setIsStandbyActive(false);
      void p2pManager.syncPendingMessages(true);
      void syncContactsRef.current(true);
      void syncGroupsRef.current();
    }
  }, []);
  const exitStandbyRef = useRef(exitStandby);
  exitStandbyRef.current = exitStandby;

  const handleToggleAutoDimStandby = useCallback(() => {
    setPrivacySettings((prev) => {
      const current = prev.autoDimStandbyEnabled ?? true;
      const next = !current;
      if (!next) {
        setIsStandbyActive(false);
      }
      return {
        ...prev,
        autoDimStandbyEnabled: next,
      };
    });
  }, []);

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const handleSupabaseError = (ev: Event) => {
      const detail = (ev as CustomEvent<{ op?: string; message?: string }>)?.detail;
      const msg = detail?.message?.trim();
      if (!msg) return;
      const prefix = detail?.op ? `Supabase ${detail.op}: ` : 'Supabase: ';
      setSupabaseErrorToast(`${prefix}${msg}`);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        setSupabaseErrorToast(null);
      }, 6500);
    };
    window.addEventListener('waau-supabase-error', handleSupabaseError);
    return () => {
      window.removeEventListener('waau-supabase-error', handleSupabaseError);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, []);

  const [showPermissionsSetup, setShowPermissionsSetup] = useState<boolean>(() => {
    try {
      return localStorage.getItem('permissions_setup_done') !== 'true';
    } catch {
      return false;
    }
  });

  // Real-time peer typing & presence maps
  const [typingPeers, setTypingPeers] = useState<Record<string, 'typing' | 'recording' | false>>({});
  const [onlinePeers, setOnlinePeers] = useState<Record<string, boolean>>({});
  const [presenceOnlinePeers, setPresenceOnlinePeers] = useState<Record<string, boolean>>({});
  const [registeredTokens, setRegisteredTokens] = useState<Record<string, number>>({});
  const [onlineToast, setOnlineToast] = useState<string | null>(null);
  const [profilePreviewTarget, setProfilePreviewTarget] = useState<ProfilePreviewTarget | null>(null);
  const [openChatInfoInitially, setOpenChatInfoInitially] = useState(false);
  const [showLogoutConfirmFromHeader, setShowLogoutConfirmFromHeader] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppVersionInfo | null>(null);
  const [activeGroupCalls, setActiveGroupCalls] = useState<
    Record<
      string,
      {
        groupId: string;
        groupName: string;
        callType: 'voice' | 'video';
        timestamp: number;
      }
    >
  >({});
  const prevPresenceRef = useRef<Record<string, boolean>>({});
  const hasInitialPresenceSyncRef = useRef(false);
  const activeTabRef = useRef<TabType>(activeTab);
  activeTabRef.current = activeTab;
  const typingExpireTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const effectiveOnlinePeers = useMemo(
    () => ({ ...onlinePeers, ...presenceOnlinePeers }),
    [onlinePeers, presenceOnlinePeers]
  );

  // Zero mock data by default (100% real P2P storage)
  const [contacts, setContacts] = useState<UserProfile[]>(() =>
    loadStoredJson<UserProfile[]>('whatsappau_contacts', null, [])
  );
  const [directoryPeers, setDirectoryPeers] = useState<UserProfile[]>([]);
  const [supabaseContacts, setSupabaseContacts] = useState<SupabaseContactRow[]>(() =>
    loadStoredJson<SupabaseContactRow[]>('waau_contacts_supabase_cache', null, [])
  );
  const isSyncingContactsRef = useRef(false);
  const lastContactsSyncAtRef = useRef(0);
  const supabaseContactsMapRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const map = new Map<string, string>();
    for (const row of supabaseContacts) {
      const cleanNrp = normalizeNrp(row.nrp || '').slice(0, 6);
      const cleanName = String(row.name || '').trim();
      if (cleanNrp.length === 6 && cleanName) {
        map.set(cleanNrp, cleanName);
      }
    }
    supabaseContactsMapRef.current = map;
  }, [supabaseContacts]);

  const applySupabaseContactLocally = useCallback((nrp: string, name: string, updatedAt?: number) => {
    const cleanNrp = normalizeNrp(nrp).slice(0, 6);
    const cleanName = String(name || '').trim();
    if (cleanNrp.length !== 6 || !cleanName) return;
    const ts = updatedAt || Date.now();
    setSupabaseContacts((prev) => {
      const idx = prev.findIndex((r) => normalizeNrp(r.nrp) === cleanNrp);
      const next =
        idx >= 0
          ? prev.map((r, i) => (i === idx ? { nrp: cleanNrp, name: cleanName, updated_at: ts } : r))
          : [...prev, { nrp: cleanNrp, name: cleanName, updated_at: ts }];
      try {
        localStorage.setItem('waau_contacts_supabase_cache', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const syncContactsFromSupabase = useCallback(async (force: boolean = false) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (isSyncingContactsRef.current) return;
    const now = Date.now();
    if (!force && now - lastContactsSyncAtRef.current < 4000) return;

    isSyncingContactsRef.current = true;
    lastContactsSyncAtRef.current = now;
    try {
      const res = await supabaseSignaling.fetchContacts();
      if (!res.ok) {
        if (res.error) {
          setSupabaseErrorToast(`Error sinkron kontak Supabase: ${res.error}`);
          setTimeout(() => setSupabaseErrorToast(null), 6000);
        }
        return;
      }

      const remoteRows = res.contacts;
      setSupabaseContacts(remoteRows);
      try {
        localStorage.setItem('waau_contacts_supabase_cache', JSON.stringify(remoteRows));
      } catch {}

      if (remoteRows.length === 0) return;

      const remoteMap = new Map<string, string>();
      for (const r of remoteRows) {
        remoteMap.set(r.nrp, r.name);
      }

      setChats((prev) => {
        let changed = false;
        const next = prev.map((c) => {
          if (c.isGroup) {
            if (!Array.isArray(c.participants) || c.participants.length === 0) return c;
            let pChanged = false;
            const nextParticipants = c.participants.map((p) => {
              const pNrp = normalizeNrp(p.id);
              const rName = remoteMap.get(pNrp);
              if (rName && rName !== p.name) {
                pChanged = true;
                return { ...p, name: rName };
              }
              return p;
            });
            if (!pChanged) return c;
            changed = true;
            return { ...c, participants: nextParticipants };
          }
          const rName = remoteMap.get(normalizeNrp(c.id));
          if (rName && rName !== c.name) {
            changed = true;
            return { ...c, name: rName };
          }
          return c;
        });
        return changed ? next : prev;
      });
    } finally {
      isSyncingContactsRef.current = false;
    }
  }, []);

  const syncContactsRef = useRef(syncContactsFromSupabase);
  syncContactsRef.current = syncContactsFromSupabase;

  const handleRefreshContacts = useCallback(() => {
    void syncContactsRef.current(true);
  }, []);

  const [chats, setChats] = useState<Chat[]>(() =>
    loadStoredJson<Chat[]>('wau_chat_threads', 'whatsappau_chats', [])
  );

  const [messagesMap, setMessagesMap] = useState<Record<string, Message[]>>(() =>
    loadStoredJson<Record<string, Message[]>>('whatsappau_messages', null, {})
  );

  const [calls, setCalls] = useState<CallRecord[]>(() =>
    loadStoredJson<CallRecord[]>('wau_call_logs', 'whatsappau_calls', [])
  );

  const [statuses, setStatuses] = useState<StatusStory[]>(() =>
    loadStoredJson<StatusStory[]>('wau_statuses', null, [])
  );

  // Modal states
  const [showSettings, setShowSettings] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatInitialMode, setNewChatInitialMode] = useState<'menu' | 'add' | 'scan' | 'group'>('menu');
  const [showStarred, setShowStarred] = useState(false);
  const [showLinkedDevices, setShowLinkedDevices] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);

  // Real Call states
  const [incomingCall, setIncomingCall] = useState<{
    callerNrp: string;
    callerName: string;
    callerRank: string;
    callerAvatar: string;
    isVideo: boolean;
    isSystemReady: boolean;
    callId?: string;
  } | null>(null);

  const [activeCall, setActiveCall] = useState<{
    peerNrp: string;
    peerName: string;
    rank: string;
    avatar: string;
    type: 'voice' | 'video';
    direction: 'incoming' | 'outgoing';
    callStatus: 'calling' | 'ringing' | 'connecting' | 'connected';
    callError?: string | null;
    callDiagLog?: string | null;
    isGroup?: boolean;
    groupId?: string;
    localStream: MediaStream | null;
    remoteStream: MediaStream | null;
  } | null>(null);
  const [callParticipants, setCallParticipants] = useState<CallParticipant[]>([]);
  const [remoteStreamsByNrp, setRemoteStreamsByNrp] = useState<Record<string, MediaStream>>({});

  const mergedContacts = useMemo(() => {
    const myCleanNrp = normalizeNrp(currentUser?.id || '').trim();
    const { list: masterList, map: masterMap } = getCachedMasterNrpProfiles();

    const hasOverrides =
      supabaseContacts.length > 0 ||
      directoryPeers.length > 0 ||
      contacts.length > 0 ||
      Object.keys(onlinePeers).length > 0;
    if (!hasOverrides) {
      if (!myCleanNrp) return masterList;
      return masterList.filter((p) => p.id !== myCleanNrp);
    }

    const map = new Map<string, UserProfile>(masterMap);
    if (myCleanNrp) {
      map.delete(myCleanNrp);
    }

    // 1. Overlay locally saved contacts (metadata cache)
    for (const localContact of contacts) {
      const cleanId = normalizeNrp(localContact.id).trim();
      if (!cleanId || cleanId === myCleanNrp) continue;
      const existing = map.get(cleanId);
      if (existing) {
        map.set(cleanId, {
          ...existing,
          id: cleanId,
          nrp: cleanId,
          name: localContact.name ? localContact.name.trim() : existing.name,
          rank: localContact.rank || existing.rank,
          unit: localContact.unit || existing.unit,
          avatar: localContact.avatar || existing.avatar || '',
          isOnline: onlinePeers[cleanId] ?? localContact.isOnline ?? existing.isOnline ?? false,
        });
      } else {
        map.set(cleanId, {
          ...localContact,
          id: cleanId,
          nrp: cleanId,
          name: (localContact.name && String(localContact.name).trim()) || `Prajurit (${cleanId})`,
          isOnline: onlinePeers[cleanId] ?? localContact.isOnline ?? false,
        });
      }
    }

    // 2. Overlay live directoryPeers from P2P presence
    for (const dirPeer of directoryPeers) {
      const cleanId = normalizeNrp(dirPeer.id).trim();
      if (!cleanId || cleanId === myCleanNrp) continue;
      const existing = map.get(cleanId);
      if (existing) {
        map.set(cleanId, {
          ...existing,
          ...dirPeer,
          id: cleanId,
          nrp: cleanId,
          name: dirPeer.name && !dirPeer.name.startsWith('Prajurit (') ? dirPeer.name.trim() : existing.name,
          rank: dirPeer.rank && dirPeer.rank !== 'Prajurit AU' ? dirPeer.rank : existing.rank,
          unit: dirPeer.unit && dirPeer.unit !== 'Satuan AU' && dirPeer.unit !== 'TNI AU' ? dirPeer.unit : existing.unit,
          avatar: dirPeer.avatar || existing.avatar || '',
          isOnline: onlinePeers[cleanId] ?? dirPeer.isOnline ?? existing.isOnline ?? false,
        });
      } else {
        map.set(cleanId, {
          ...dirPeer,
          id: cleanId,
          nrp: cleanId,
          name: (dirPeer.name && String(dirPeer.name).trim()) || `Prajurit (${cleanId})`,
          isOnline: onlinePeers[cleanId] ?? dirPeer.isOnline ?? false,
        });
      }
    }

    // 3. Authoritative overlay from Supabase `public.contacts` (primary source of truth for nrp & name)
    for (const sbRow of supabaseContacts) {
      const cleanId = normalizeNrp(sbRow.nrp).trim();
      const cleanName = String(sbRow.name || '').trim();
      if (!cleanId || !cleanName || cleanId === myCleanNrp) continue;
      const existing = map.get(cleanId);
      if (existing) {
        const nextRank = cleanName.split(' ')[0] || existing.rank;
        const nextUnit = existing.unit || 'TNI AU';
        map.set(cleanId, {
          ...existing,
          id: cleanId,
          nrp: cleanId,
          name: cleanName,
          rank: existing.rank || nextRank,
          searchKey: `${cleanName} ${cleanId} ${nextUnit} ${existing.rank || nextRank}`.toLowerCase(),
          isOnline: onlinePeers[cleanId] ?? existing.isOnline ?? false,
        });
      } else {
        const nextRank = cleanName.split(' ')[0] || 'Prajurit AU';
        map.set(cleanId, {
          id: cleanId,
          nrp: cleanId,
          name: cleanName,
          rank: nextRank,
          unit: 'TNI AU',
          avatar: '',
          statusText: 'Tersinkron dari Supabase',
          isOnline: onlinePeers[cleanId] ?? false,
          searchKey: `${cleanName} ${cleanId} TNI AU ${nextRank}`.toLowerCase(),
        });
      }
    }

    // 4. Apply live online presence
    for (const [peerId, isOnline] of Object.entries(onlinePeers)) {
      if (isOnline && peerId !== myCleanNrp) {
        const item = map.get(peerId);
        if (item && !item.isOnline) {
          map.set(peerId, { ...item, isOnline: true });
        }
      }
    }

    // If only online status changed and no names were modified, keep A-Z order
    if (supabaseContacts.length === 0 && directoryPeers.length === 0 && contacts.length === 0) {
      return Array.from(map.values());
    }

    // Sort strictly A-Z based on name (with fallback Prajurit (${nrp}) if name empty)
    return Array.from(map.values()).sort((a, b) => {
      const nameA = (a.name && String(a.name).trim()) || `Prajurit (${a.id})`;
      const nameB = (b.name && String(b.name).trim()) || `Prajurit (${b.id})`;
      return nameA.localeCompare(nameB, 'id', { sensitivity: 'base' });
    });
  }, [supabaseContacts, directoryPeers, contacts, onlinePeers, currentUser?.id]);

  // Refs to keep P2P callbacks fresh without re-initializing PeerJS
  const contactsRef = useRef(mergedContacts);
  const chatsRef = useRef(chats);
  const activeChatIdRef = useRef(activeChatId);
  const currentUserRef = useRef(currentUser);
  const incomingCallRef = useRef(incomingCall);
  const activeCallRef = useRef(activeCall);
  const messagesMapRef = useRef(messagesMap);
  const privacySettingsRef = useRef(privacySettings);
  const callConnectedAtRef = useRef<number | null>(null);
  const readyGateTokenRef = useRef<number>(0);
  const screenWakeLockRef = useRef<any>(null);
  const lastActivityWriteRef = useRef<number>(0);
  const nativeDecisionLockRef = useRef<{
    callerNrp: string;
    action: 'accept' | 'reject';
    callId?: string;
    expiresAt: number;
  } | null>(null);
  const acceptInFlightRef = useRef(false);

  useEffect(() => {
    contactsRef.current = mergedContacts;
  }, [mergedContacts]);

  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);

  const [remoteStreamVersion, setRemoteStreamVersion] = useState(0);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    if (!activeCall) return;
    const stream = activeCall.remoteStream || p2pManager.remoteStream;
    if (!stream) return;

    p2pManager.resumeRemoteAudioPlayback();
    const videoElements = document.querySelectorAll('video[data-waau-call-media="true"]');
    videoElements.forEach((el) => {
      const videoElement = el as HTMLVideoElement;
      if (videoElement.srcObject !== stream) {
        videoElement.srcObject = stream;
      }
      videoElement.muted = false;
      videoElement.volume = 1.0;
      videoElement.playsInline = true;
      videoElement.play().catch(console.error);
    });
  }, [activeCall?.peerNrp, activeCall?.type, activeCall?.remoteStream, activeCall?.callStatus, remoteStreamVersion]);

  useEffect(() => {
    messagesMapRef.current = messagesMap;
  }, [messagesMap]);

  useEffect(() => {
    privacySettingsRef.current = privacySettings;
    localStorage.setItem('wau_privacy_settings', JSON.stringify(privacySettings));
    p2pManager.setShowOnlinePresence(privacySettings.showOnline);
    try {
      (window as any).AndroidBridge?.setSecureScreen?.(Boolean(privacySettings.secureScreen));
    } catch (e) {}
  }, [privacySettings]);

  // Keep screen awake while a call is active or ringing, OR while in Mode Standby Layar Redup (Always-On).
  // Release WakeLock / FLAG_KEEP_SCREEN_ON when not in call and not in standby so Android can sleep normally.
  const isCallActiveOrRinging = Boolean(incomingCall || activeCall);
  const shouldKeepScreenAwake = isCallActiveOrRinging || isStandbyActive;

  useEffect(() => {
    let cancelled = false;

    const releaseScreenWakeLock = () => {
      try {
        (window as any).AndroidBridge?.setKeepScreenOn?.(false);
      } catch {}
      if (screenWakeLockRef.current) {
        try {
          void screenWakeLockRef.current.release?.();
        } catch {}
        screenWakeLockRef.current = null;
      }
    };

    const acquireScreenWakeLock = async () => {
      try {
        (window as any).AndroidBridge?.setKeepScreenOn?.(true);
      } catch {}
      if (
        cancelled ||
        typeof navigator === 'undefined' ||
        !('wakeLock' in navigator) ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      if (screenWakeLockRef.current && !screenWakeLockRef.current.released) return;
      try {
        const sentinel = await (navigator as any).wakeLock.request('screen');
        if (cancelled) {
          void sentinel?.release?.();
          return;
        }
        screenWakeLockRef.current = sentinel;
        sentinel?.addEventListener?.('release', () => {
          if (screenWakeLockRef.current === sentinel) {
            screenWakeLockRef.current = null;
          }
        });
      } catch {}
    };

    if (shouldKeepScreenAwake) {
      void acquireScreenWakeLock();
    } else {
      releaseScreenWakeLock();
    }

    const handleWakeVisibility = () => {
      if (document.visibilityState === 'visible' && shouldKeepScreenAwake) {
        void acquireScreenWakeLock();
      } else if (document.visibilityState !== 'visible' && !shouldKeepScreenAwake) {
        releaseScreenWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleWakeVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleWakeVisibility);
      if (!shouldKeepScreenAwake) {
        releaseScreenWakeLock();
      }
    };
  }, [shouldKeepScreenAwake]);

  // Track user activity and idle detection for:
  // 1) Mode Standby Layar Redup (Always-On Auto-Dim 2 Menit)
  // 2) Optional 5-Minute Idle Privacy Lock
  useEffect(() => {
    const IDLE_LOCK_MS = 5 * 60 * 1000; // 300,000 ms
    const STANDBY_TIMEOUT_MS = 2 * 60 * 1000; // 120,000 ms (2 menit)
    const LAST_ACTIVITY_KEY = 'wau_last_activity_time';

    const readLastActivity = () => {
      try {
        const raw = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || 0);
        return Number.isFinite(raw) && raw > 0 ? raw : 0;
      } catch {
        return 0;
      }
    };

    const touchActivity = (force = false) => {
      const now = Date.now();
      if (!force && now - lastActivityWriteRef.current < 5000) return;
      lastActivityWriteRef.current = now;
      try {
        localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      } catch {}
    };

    const checkIdleLockOnResume = () => {
      const last = readLastActivity();
      const now = Date.now();
      if (
        privacySettingsRef.current.idleLockEnabled &&
        last > 0 &&
        now - last > IDLE_LOCK_MS &&
        !incomingCallRef.current &&
        !activeCallRef.current
      ) {
        setIdlePinInput('');
        setIdlePinError('');
        setIsIdleLocked(true);
      } else {
        touchActivity(true);
      }
    };

    // Initial check on cold start (skip if opened from a pending native call)
    let openedFromCall = false;
    try {
      const pendingRaw = (window as any).AndroidBridge?.consumePendingCall?.();
      openedFromCall = Boolean(pendingRaw && typeof pendingRaw === 'string' && pendingRaw.length > 2);
    } catch {}
    if (!openedFromCall) {
      checkIdleLockOnResume();
    } else {
      touchActivity(true);
    }

    const onUserInteract = () => {
      lastUserInteractionRef.current = Date.now();
      if (isStandbyActiveRef.current) {
        setIsStandbyActive(false);
        void p2pManager.syncPendingMessages(true);
        if (activeChatIdRef.current && document.visibilityState === 'visible') {
          markChatAsRead(activeChatIdRef.current);
        }
      }
      if (!isIdleLocked) {
        touchActivity(false);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkIdleLockOnResume();
      } else {
        touchActivity(true);
      }
    };

    // Periodic check every 5 seconds for 5-minute Auto-Dim Standby
    const standbyCheckTimer = setInterval(() => {
      const isAutoDimEnabled = privacySettingsRef.current.autoDimStandbyEnabled ?? true;
      if (!isAutoDimEnabled || incomingCallRef.current || activeCallRef.current) {
        if (isStandbyActiveRef.current) {
          setIsStandbyActive(false);
        }
        return;
      }
      const elapsed = Date.now() - lastUserInteractionRef.current;
      if (elapsed >= STANDBY_TIMEOUT_MS && !isStandbyActiveRef.current) {
        setIsStandbyActive(true);
      }
    }, 5000);

    window.addEventListener('touchstart', onUserInteract, { passive: true });
    window.addEventListener('pointerdown', onUserInteract, { passive: true });
    window.addEventListener('keydown', onUserInteract, { passive: true });
    window.addEventListener('click', onUserInteract, { passive: true });
    window.addEventListener('scroll', onUserInteract, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(standbyCheckTimer);
      window.removeEventListener('touchstart', onUserInteract);
      window.removeEventListener('pointerdown', onUserInteract);
      window.removeEventListener('keydown', onUserInteract);
      window.removeEventListener('click', onUserInteract);
      window.removeEventListener('scroll', onUserInteract);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isIdleLocked]);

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
    try {
      const sanitized: Record<string, Message[]> = {};
      for (const [chatId, list] of Object.entries(messagesMap)) {
        sanitized[chatId] = list.map((m) => {
          const stripLargeMedia =
            Boolean(m.fileId) ||
            (typeof m.mediaUrl === 'string' &&
              (m.mediaUrl.startsWith('blob:') || m.mediaUrl.length > 220000));
          if (!stripLargeMedia && m.transferProgress === undefined && !m.transferMode) {
            return m;
          }
          return {
            ...m,
            mediaUrl: stripLargeMedia ? undefined : m.mediaUrl,
            transferProgress: undefined,
            transferMode: undefined,
          };
        });
      }
      localStorage.setItem('whatsappau_messages', JSON.stringify(sanitized));
    } catch (e) {
      console.warn('Failed saving messagesMap to localStorage:', e);
    }
  }, [messagesMap]);

  // Hydrate persisted fileId attachments from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    const hydrateStoredFiles = async () => {
      const currentMap = messagesMapRef.current;
      const pendingItems: Array<{ chatId: string; msg: Message }> = [];
      for (const [chatId, list] of Object.entries(currentMap)) {
        for (const msg of list) {
          if (msg.fileId && !msg.mediaUrl) {
            pendingItems.push({ chatId, msg });
          }
        }
      }
      if (pendingItems.length === 0) return;

      const resolvedUrls = new Map<string, string>();
      for (const item of pendingItems) {
        if (cancelled) return;
        const fId = item.msg.fileId!;
        const url = await getFileObjectUrlFromLocalDb(fId);
        if (url) {
          resolvedUrls.set(fId, url);
        } else if (
          item.msg.totalChunks &&
          item.msg.totalChunks > 0 &&
          item.msg.senderId !== 'ME' &&
          item.msg.chatId &&
          !item.msg.chatId.startsWith('group-')
        ) {
          void p2pManager.reassembleChunkedFileFromFirestore(
            item.msg.chatId,
            item.msg.id,
            fId,
            item.msg.totalChunks,
            item.msg.fileName || 'whatsappau_file',
            item.msg.mimeType || 'application/octet-stream'
          );
        }
      }

      if (cancelled || resolvedUrls.size === 0) return;
      setMessagesMap((prev) => {
        let changed = false;
        const next: Record<string, Message[]> = {};
        for (const [chatId, list] of Object.entries(prev)) {
          next[chatId] = list.map((m) => {
            if (m.fileId && !m.mediaUrl && resolvedUrls.has(m.fileId)) {
              changed = true;
              return { ...m, mediaUrl: resolvedUrls.get(m.fileId) };
            }
            return m;
          });
        }
        return changed ? next : prev;
      });
    };

    void hydrateStoredFiles();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('wau_call_logs', JSON.stringify(calls));
    localStorage.setItem('whatsappau_calls', JSON.stringify(calls));
  }, [calls]);

  useEffect(() => {
    localStorage.setItem('wau_statuses', JSON.stringify(statuses));
  }, [statuses]);

  // Auto-purge expired disappearing messages & >24h statuses
  useEffect(() => {
    const pruneExpired = () => {
      const now = Date.now();
      setMessagesMap((prev) => {
        let changed = false;
        const next: Record<string, Message[]> = {};
        for (const [chatId, list] of Object.entries(prev)) {
          const filtered = list.filter((m) => !m.expiresAt || m.expiresAt > now);
          if (filtered.length !== list.length) changed = true;
          next[chatId] = filtered;
        }
        return changed ? next : prev;
      });
      setStatuses((prev) => {
        const filtered = prev.filter((s) => now - s.timestamp < 24 * 60 * 60 * 1000);
        return filtered.length !== prev.length ? filtered : prev;
      });
    };

    pruneExpired();
    const timer = setInterval(pruneExpired, 30000);
    return () => clearInterval(timer);
  }, []);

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
      if (!chatId.startsWith('group-') && privacySettingsRef.current.readReceipts) {
        p2pManager.sendReadReceipt(chatId, unreadIncomingIds);
      } else if (chatId.startsWith('group-') && privacySettingsRef.current.readReceipts && userId) {
        const bySender = new Map<string, string[]>();
        for (const m of list) {
          if (!unreadIncomingIds.includes(m.id)) continue;
          const senderNrp = normalizeNrp(m.senderId);
          if (!senderNrp || senderNrp === normalizeNrp(userId)) continue;
          if (!bySender.has(senderNrp)) bySender.set(senderNrp, []);
          bySender.get(senderNrp)!.push(m.id);
        }
        bySender.forEach((msgIds, senderNrp) => {
          void supabaseSignaling.broadcast('chat_message', {
            packetType: 'WAU_GROUP_RECEIPT',
            groupId: chatId,
            msgIds,
            fromNrp: normalizeNrp(userId),
            toNrp: senderNrp,
            status: 'read',
            createdAt: Date.now(),
          });
        });
      }
    }
  };

  // Trigger read receipt when user returns to visible tab while viewing a chat
  useEffect(() => {
    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        !isStandbyActiveRef.current &&
        activeChatIdRef.current
      ) {
        markChatAsRead(activeChatIdRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Decouple incoming call UI & ringtone from WebRTC/ICE connection:
  // Show incoming call screen (Tolak/Terima) and ring immediately upon ringing/offer detection.
  const beginIncomingCallFlow = (
    callerNrp: string,
    callerName: string,
    callerRank: string,
    callerAvatar: string,
    isVideo: boolean,
    callId?: string
  ) => {
    const cleanCaller = normalizeNrp(callerNrp);
    if (p2pManager.isCallerRecentlyRejected(cleanCaller)) {
      return;
    }

    // Never re-show the React Accept/Reject modal if native already accepted/rejected
    // or if this call is already active/connecting.
    const lock = nativeDecisionLockRef.current;
    if (lock && Date.now() < lock.expiresAt) {
      if (!lock.callerNrp || !cleanCaller || lock.callerNrp === cleanCaller) {
        setShowSplash(false);
        return;
      }
    }
    const curActive = activeCallRef.current;
    if (curActive && (!cleanCaller || normalizeNrp(curActive.peerNrp) === cleanCaller)) {
      setShowSplash(false);
      return;
    }

    // Always wake screen, dismiss splash & standby, and save pending call immediately at t = 0
    setShowSplash(false);
    exitStandby();
    try {
      (window as any).AndroidBridge?.setKeepScreenOn?.(true);
    } catch {}

    const token = ++readyGateTokenRef.current;
    const storedPending = readPendingCallFromStorage();
    const resolvedCallId =
      callId ||
      p2pManager.getActiveCallId() ||
      (storedPending &&
      (!cleanCaller ||
        !storedPending.callerNrp ||
        normalizeNrp(storedPending.callerNrp) === cleanCaller)
        ? storedPending.roomName || storedPending.callId
        : '') ||
      undefined;

    savePendingCallToStorage({
      callId: resolvedCallId,
      roomName: resolvedCallId,
      callerNrp: cleanCaller || callerNrp,
      callerName,
      callType: isVideo ? 'video' : 'audio',
    });

    setIncomingCall((prev) => {
      if (prev && normalizeNrp(prev.callerNrp) === cleanCaller) {
        return {
          ...prev,
          callerName: callerName || prev.callerName,
          callerRank: callerRank || prev.callerRank,
          callerAvatar: callerAvatar || prev.callerAvatar,
          isVideo,
          isSystemReady: true,
          callId: resolvedCallId || prev.callId,
        };
      }
      return {
        callerNrp,
        callerName,
        callerRank,
        callerAvatar,
        isVideo,
        isSystemReady: true,
        callId: resolvedCallId,
      };
    });

    if (privacySettingsRef.current.soundEnabled) {
      soundManager.startIncomingRingtone();
    }

    try {
      const bridge = (window as any).AndroidBridge;
      if (resolvedCallId && bridge && typeof bridge.onCallSystemReadyWithId === 'function') {
        bridge.onCallSystemReadyWithId(
          callerName || 'Panggilan Masuk',
          callerNrp || '',
          isVideo ? 'video' : 'audio',
          resolvedCallId
        );
      } else if (bridge && typeof bridge.onCallSystemReady === 'function') {
        bridge.onCallSystemReady(
          callerName || 'Panggilan Masuk',
          callerNrp || '',
          isVideo ? 'video' : 'audio'
        );
      }
    } catch (e) {}

    // Warm up signaling silently in the background without blocking UI or ringtone
    void p2pManager
      .ensureCallReadyGate(0, 1200, {
        callerName,
        callerNrp,
        callType: isVideo ? 'video' : 'audio',
      })
      .then(() => {
        if (readyGateTokenRef.current !== token) return;
        const cur = incomingCallRef.current;
        if (!cur || normalizeNrp(cur.callerNrp) !== cleanCaller) return;
        if (p2pManager.isCallerRecentlyRejected(cleanCaller)) {
          soundManager.stopAllRingtones();
          setIncomingCall(null);
        }
      });
  };

  // Initialize PeerJS ONLY when currentUser.id changes
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (!currentUserId || !currentUserRef.current) return;

    try {
      (window as any).AndroidBridge?.saveUserNrp?.(currentUserId);
    } catch {}
    registerFcmToken(currentUserId);
    void syncContactsRef.current(true);
    void syncGroupsRef.current();

    const handleOnlineOrSync = () => {
      void syncContactsRef.current(true);
      void syncGroupsRef.current();
    };
    const handleVisibilitySync = () => {
      if (document.visibilityState === 'visible') {
        void syncContactsRef.current(false);
      }
    };
    window.addEventListener('online', handleOnlineOrSync);
    window.addEventListener('waau-sync-messages', handleOnlineOrSync);
    window.addEventListener('waau-group-sync', handleOnlineOrSync);
    document.addEventListener('visibilitychange', handleVisibilitySync);
    p2pManager.initialize(currentUserId, currentUserRef.current, {
      onMessage: (peerNrp, message) => {
        const alreadyStored = (messagesMapRef.current[peerNrp] || []).some(
          (m) => m.id === message.id
        );
        if (alreadyStored) {
          return;
        }

        const wasInStandby = isStandbyActiveRef.current;
        // Exit standby immediately on incoming chat message
        exitStandbyRef.current();

        const isViewing =
          !wasInStandby &&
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
          const nextList = [...existing, storedMessage].sort((a, b) => a.timestamp - b.timestamp);
          return {
            ...prev,
            [peerNrp]: nextList,
          };
        });

        if (isViewing && storedMessage.id && privacySettingsRef.current.readReceipts) {
          p2pManager.sendReadReceipt(peerNrp, [storedMessage.id]);
        }

        const previewText = buildPreviewLabel(message);

        setChats((prev) => {
          const exists = prev.find((c) => c.id === peerNrp);
          if (exists) {
            const isNewer = message.timestamp >= (exists.lastMessageTime || 0);
            return prev.map((c) =>
              c.id === peerNrp
                ? {
                    ...c,
                    lastMessage: isNewer ? previewText : c.lastMessage,
                    lastMessageTime: isNewer ? message.timestamp : c.lastMessageTime,
                    lastSenderId: isNewer ? peerNrp : c.lastSenderId,
                    lastMessageType: isNewer ? message.type : c.lastMessageType,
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
      onFileChunkUpdate: (peerNrp, msgId, fileId, progress, resolvedUrl) => {
        setMessagesMap((prev) => {
          const list = prev[peerNrp];
          if (!list) return prev;
          let changed = false;
          const nextList = list.map((m) => {
            if (m.id !== msgId && m.fileId !== fileId) return m;
            changed = true;
            if (progress < 0) {
              return {
                ...m,
                transferProgress: undefined,
                transferMode: undefined,
              };
            }
            return {
              ...m,
              mediaUrl: resolvedUrl || m.mediaUrl,
              transferProgress: progress >= 100 ? undefined : progress,
              transferMode: progress >= 100 ? undefined : ('download' as const),
            };
          });
          return changed ? { ...prev, [peerNrp]: nextList } : prev;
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
      onMessageEdited: (peerNrp, msgId, newText) => {
        setMessagesMap((prev) => {
          const list = prev[peerNrp];
          if (!list) return prev;
          const updatedList = list.map((m) =>
            m.id === msgId ? { ...m, text: newText, isEdited: true } : m
          );
          const last = updatedList[updatedList.length - 1];
          if (last && last.id === msgId) {
            setChats((prevChats) =>
              prevChats.map((c) => (c.id === peerNrp ? { ...c, lastMessage: newText } : c))
            );
          }
          return { ...prev, [peerNrp]: updatedList };
        });
      },
      onMessageDeleted: (peerNrp, msgId) => {
        setMessagesMap((prev) => {
          const list = prev[peerNrp];
          if (!list) return prev;
          const updatedList = list.map((m) =>
            m.id === msgId
              ? { ...m, isDeleted: true, text: 'Pesan ini telah dihapus', mediaUrl: undefined }
              : m
          );
          const last = updatedList[updatedList.length - 1];
          if (last && last.id === msgId) {
            setChats((prevChats) =>
              prevChats.map((c) =>
                c.id === peerNrp ? { ...c, lastMessage: 'Pesan ini telah dihapus' } : c
              )
            );
          }
          return { ...prev, [peerNrp]: updatedList };
        });
      },
      onMessageReaction: (peerNrp, msgId, emoji, userId, userName) => {
        setMessagesMap((prev) => {
          const list = prev[peerNrp];
          if (!list) return prev;
          return {
            ...prev,
            [peerNrp]: list.map((m) => {
              if (m.id !== msgId) return m;
              const existing = m.reactions || [];
              const alreadySame = existing.some((r) => r.userId === userId && r.emoji === emoji);
              const filtered = existing.filter((r) => r.userId !== userId);
              const nextReactions = alreadySame
                ? filtered
                : [...filtered, { emoji, userId, userName }];
              return { ...m, reactions: nextReactions };
            }),
          };
        });
      },
      onTypingStatus: (peerNrp, isTyping, mode = 'typing') => {
        if (typingExpireTimersRef.current[peerNrp]) {
          clearTimeout(typingExpireTimersRef.current[peerNrp]);
          delete typingExpireTimersRef.current[peerNrp];
        }
        setTypingPeers((prev) => ({ ...prev, [peerNrp]: isTyping ? mode : false }));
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
      onDisappearingChanged: (peerNrp, seconds) => {
        setChats((prev) =>
          prev.map((c) => (c.id === peerNrp ? { ...c, disappearingSeconds: seconds } : c))
        );
      },
      onStatusReceived: (incomingStatus) => {
        setStatuses((prev) => {
          if (prev.some((s) => s.id === incomingStatus.id)) return prev;
          return [incomingStatus, ...prev];
        });
      },
      onMissedCall: (peerNrp, record, missedMsg) => {
        exitStandbyRef.current();

        setCalls((prev) => {
          if (prev.some((c) => c.id === record.id)) return prev;
          return [record, ...prev].sort((a, b) => b.timestamp - a.timestamp);
        });

        setMessagesMap((prev) => {
          const existing = prev[peerNrp] || [];
          if (existing.some((m) => m.id === missedMsg.id)) {
            return prev;
          }
          const nextList = [...existing, missedMsg].sort((a, b) => a.timestamp - b.timestamp);
          return {
            ...prev,
            [peerNrp]: nextList,
          };
        });

        const isViewing =
          activeChatIdRef.current === peerNrp &&
          (typeof document === 'undefined' || document.visibilityState === 'visible');

        const previewText = buildPreviewLabel(missedMsg);
        setChats((prev) => {
          const exists = prev.find((c) => c.id === peerNrp);
          if (exists) {
            const isNewer = missedMsg.timestamp >= (exists.lastMessageTime || 0);
            return prev.map((c) =>
              c.id === peerNrp
                ? {
                    ...c,
                    name: record.name || c.name,
                    rank: record.rank || c.rank,
                    avatar: record.avatar || c.avatar,
                    lastMessage: isNewer ? previewText : c.lastMessage,
                    lastMessageTime: isNewer ? missedMsg.timestamp : c.lastMessageTime,
                    lastSenderId: isNewer ? peerNrp : c.lastSenderId,
                    lastMessageType: isNewer ? 'missed_call' : c.lastMessageType,
                    unreadCount: isViewing ? 0 : c.unreadCount + 1,
                  }
                : c
            );
          }
          const newChat: Chat = {
            id: peerNrp,
            isGroup: false,
            name: record.name || `Prajurit (${peerNrp})`,
            rank: record.rank || 'Prajurit AU',
            unit: 'Satuan AU',
            avatar: record.avatar || '',
            lastMessage: previewText,
            lastMessageTime: missedMsg.timestamp,
            lastSenderId: peerNrp,
            lastMessageType: 'missed_call',
            unreadCount: isViewing ? 0 : 1,
            isOnline: false,
          };
          return [newChat, ...prev];
        });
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
      onDirectoryUpdated: (peers) => {
        setDirectoryPeers(peers);
        setOnlinePeers((prev) => {
          const next = { ...prev };
          peers.forEach((p) => {
            next[p.id] = p.isOnline;
          });
          return next;
        });
        setChats((prev) =>
          prev.map((c) => {
            if (c.isGroup) return c;
            const match = peers.find((p) => p.id === c.id);
            if (!match) return c;
            const sbName = supabaseContactsMapRef.current.get(normalizeNrp(c.id));
            return {
              ...c,
              name: sbName || (c.name && !c.name.startsWith('Prajurit (') ? c.name : match.name),
              avatar: c.avatar || match.avatar,
              unit: c.unit && c.unit !== 'Satuan P2P' ? c.unit : match.unit,
              isOnline: match.isOnline,
            };
          })
        );
      },
      onConnectionStatus: (status) => {
        setConnectionStatus(status);
      },
      onIncomingCall: (_incomingCallConn, callerNrp, isVideo) => {
        exitStandbyRef.current();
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

        p2pManager.sendCallSignal(callerNrp, 'RINGING');
        beginIncomingCallFlow(callerNrp, contact.name, contact.rank, contact.avatar, isVideo);
      },
      onFcmIncomingWake: (callerNrp, callerName, isVideo) => {
        exitStandbyRef.current();
        const avatarCache = loadStoredJson<Record<string, string>>('wau_contacts_avatars', null, {});
        const contact = contactsRef.current.find((c) => c.id === callerNrp);
        const resolvedName = contact?.name || callerName || `Prajurit (${callerNrp})`;
        const resolvedRank = contact?.rank || 'Prajurit AU';
        const resolvedAvatar = contact?.avatar || avatarCache[callerNrp] || '';
        const stored = readPendingCallFromStorage();
        const existingCallId = stored?.roomName || stored?.callId || p2pManager.getActiveCallId() || undefined;

        savePendingCallToStorage({
          callId: existingCallId,
          roomName: existingCallId,
          callerNrp,
          callerName: resolvedName,
          callType: isVideo ? 'video' : 'audio',
        });

        try {
          const bridge = (window as any).AndroidBridge;
          if (existingCallId && typeof bridge?.onIncomingCallNativeWithId === 'function') {
            bridge.onIncomingCallNativeWithId(resolvedName, callerNrp, isVideo ? 'video' : 'audio', existingCallId);
          } else {
            bridge?.onIncomingCall?.(resolvedName, callerNrp);
          }
        } catch (err) {}

        beginIncomingCallFlow(callerNrp, resolvedName, resolvedRank, resolvedAvatar, isVideo, existingCallId);
      },
      onCallSignal: (peerNrp, action) => {
        exitStandbyRef.current();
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
          readyGateTokenRef.current++;
          soundManager.stopAllRingtones();
          clearPendingCallFromStorage();
          try {
            (window as any).AndroidBridge?.stopRingtone?.();
            (window as any).AndroidBridge?.dismissCallNotification?.();
            (window as any).AndroidBridge?.setCallState?.(false, false);
            (window as any).AndroidBridge?.setOutgoingTarget?.('');
          } catch (e) {}
          p2pManager.cleanupCallTracks();

          const curIncoming = incomingCallRef.current;
          if (curIncoming && (!cleanPeer || normalizeNrp(curIncoming.callerNrp) === cleanPeer)) {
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
            setCallParticipants([]);
            setRemoteStreamsByNrp({});
          }
        }
      },
      onRemoteStream: (remoteStream) => {
        setRemoteStreamVersion((v) => v + 1);
        const curPeerNrp = normalizeNrp(activeCallRef.current?.peerNrp || '');
        if (curPeerNrp && remoteStream) {
          setRemoteStreamsByNrp((prev) => ({
            ...prev,
            ...p2pManager.remoteStreamsByNrp,
            [curPeerNrp]: remoteStream,
          }));
        } else if (Object.keys(p2pManager.remoteStreamsByNrp).length > 0) {
          setRemoteStreamsByNrp((prev) => ({
            ...prev,
            ...p2pManager.remoteStreamsByNrp,
          }));
        }
        const hasLiveTrack = Boolean(
          remoteStream && remoteStream.getTracks().some((t) => t.readyState === 'live')
        );
        if (hasLiveTrack) {
          soundManager.stopAllRingtones();
          if (callConnectedAtRef.current === null) {
            callConnectedAtRef.current = Date.now();
          }
        }
        setActiveCall((prev) => {
          if (prev) {
            const nowConnected = prev.callStatus === 'connected' || hasLiveTrack;
            return {
              ...prev,
              remoteStream,
              callStatus: nowConnected ? 'connected' : 'connecting',
              callError: nowConnected ? null : prev.callError,
            };
          }
          return prev;
        });
      },
      onRemoteStreamsChanged: (streams) => {
        setRemoteStreamsByNrp({ ...streams });
        setRemoteStreamVersion((v) => v + 1);
      },
      onLocalStreamUpdated: (updatedLocalStream) => {
        setActiveCall((prev) =>
          prev ? { ...prev, localStream: updatedLocalStream } : prev
        );
      },
      onCallMediaConnected: (peerNrp) => {
        const cleanPeer = normalizeNrp(peerNrp);
        soundManager.stopAllRingtones();
        p2pManager.resumeRemoteAudioPlayback();
        setRemoteStreamVersion((v) => v + 1);
        if (!callConnectedAtRef.current) {
          callConnectedAtRef.current = Date.now();
        }
        setActiveCall((prev) => {
          if (
            prev &&
            (!cleanPeer ||
              !normalizeNrp(prev.peerNrp) ||
              normalizeNrp(prev.peerNrp) === cleanPeer ||
              p2pManager.getActiveCallParticipantNrps().includes(cleanPeer))
          ) {
            return {
              ...prev,
              remoteStream: prev.remoteStream || p2pManager.remoteStream,
              callStatus: 'connected',
              callError: null,
              callDiagLog: null,
            };
          }
          return prev;
        });
      },
      onCallError: (errorMessage) => {
        setActiveCall((prev) =>
          prev ? { ...prev, callError: errorMessage, callDiagLog: errorMessage } : prev
        );
      },
      onCallStatusLog: (diagMessage) => {
        setActiveCall((prev) =>
          prev ? { ...prev, callDiagLog: diagMessage } : prev
        );
      },
      onCallTypeChanged: (nextType) => {
        setRemoteStreamVersion((v) => v + 1);
        setActiveCall((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            type: nextType,
            localStream: p2pManager.localStream || prev.localStream,
            remoteStream: prev.remoteStream || p2pManager.remoteStream,
          };
        });
      },
      onCallPeersChanged: (peers) => {
        setRemoteStreamVersion((v) => v + 1);
        setCallParticipants(peers);
        setRemoteStreamsByNrp((prev) => {
          const next: Record<string, MediaStream> = {
            ...prev,
            ...p2pManager.remoteStreamsByNrp,
          };
          const firstPeerNrp = normalizeNrp(
            peers[0]?.peerNrp || activeCallRef.current?.peerNrp || ''
          );
          const firstFallbackStream =
            peers[0]?.remoteStream ||
            activeCallRef.current?.remoteStream ||
            p2pManager.remoteStream;
          if (firstPeerNrp && firstFallbackStream && !next[firstPeerNrp]) {
            next[firstPeerNrp] = firstFallbackStream;
          }
          peers.forEach((p) => {
            const cleanNrp = normalizeNrp(p.peerNrp);
            if (cleanNrp && p.remoteStream) {
              next[cleanNrp] = p.remoteStream;
            }
          });
          return next;
        });
        if (peers.length > 0) {
          const primary = peers[0];
          setActiveCall((prev) => {
            if (!prev) return prev;
            const anyConnected = peers.some((p) => p.status === 'connected');
            return {
              ...prev,
              peerNrp: primary.peerNrp,
              peerName: primary.peerName,
              rank: primary.rank,
              avatar: primary.avatar || prev.avatar,
              remoteStream: primary.remoteStream || prev.remoteStream,
              callStatus: anyConnected ? 'connected' : prev.callStatus,
            };
          });
        }
      },
    });

    return () => {
      window.removeEventListener('online', handleOnlineOrSync);
      window.removeEventListener('waau-sync-messages', handleOnlineOrSync);
      window.removeEventListener('waau-group-sync', handleOnlineOrSync);
      document.removeEventListener('visibilitychange', handleVisibilitySync);
      soundManager.stopAllRingtones();
      Object.values(typingExpireTimersRef.current).forEach((t) => clearTimeout(t));
      typingExpireTimersRef.current = {};
      p2pManager.disconnect();
    };
  }, [currentUserId]);

  // Fetch registered device tokens summary, join lightweight waau_presence channel,
  // check app_version silently, and listen for group receipts & active group call banners
  useEffect(() => {
    if (!currentUserId) {
      supabaseSignaling.leavePresence();
      setPresenceOnlinePeers({});
      hasInitialPresenceSyncRef.current = false;
      prevPresenceRef.current = {};
      return;
    }

    let cancelled = false;
    const loadDeviceTokens = async () => {
      const rows = await supabaseSignaling.fetchDeviceTokensSummary();
      if (cancelled || rows.length === 0) return;
      const map: Record<string, number> = {};
      for (const r of rows) {
        if (r.nrp) map[r.nrp] = r.updated_at || 0;
      }
      setRegisteredTokens(map);
    };
    void loadDeviceTokens();

    const checkAppVersion = async () => {
      const info = await supabaseSignaling.fetchLatestAppVersion();
      if (cancelled || !info) return;
      if (isNewerVersion(info.latest_version, getInstalledAppVersion())) {
        setAvailableUpdate(info);
      }
    };
    void checkAppVersion();

    supabaseSignaling.joinPresence(currentUserId, (onlineMap) => {
      if (cancelled) return;
      const prev = prevPresenceRef.current;
      if (hasInitialPresenceSyncRef.current && activeTabRef.current === 'contacts') {
        const newlyOnlineNrp = Object.keys(onlineMap).find(
          (nrp) => nrp !== currentUserId && onlineMap[nrp] && !prev[nrp]
        );
        if (newlyOnlineNrp) {
          const contact = contactsRef.current.find((c) => c.id === newlyOnlineNrp);
          const label = contact?.name || `NRP ${newlyOnlineNrp}`;
          setOnlineToast(`${label} baru saja online`);
          setTimeout(() => {
            setOnlineToast((cur) => (cur === `${label} baru saja online` ? null : cur));
          }, 3000);
        }
      } else if (!hasInitialPresenceSyncRef.current) {
        hasInitialPresenceSyncRef.current = true;
      }
      prevPresenceRef.current = onlineMap;
      setPresenceOnlinePeers(onlineMap);
    });

    const handleGroupReceipt = (ev: Event) => {
      const detail = (ev as CustomEvent<any>).detail;
      if (!detail || !detail.groupId || !detail.fromNrp || !Array.isArray(detail.msgIds)) return;
      const groupId = String(detail.groupId).trim();
      const fromNrp = normalizeNrp(detail.fromNrp);
      const status: 'delivered' | 'read' = detail.status === 'read' ? 'read' : 'delivered';
      const ids: string[] = detail.msgIds.map((x: any) => String(x || '')).filter(Boolean);
      if (!groupId || !fromNrp || ids.length === 0) return;

      setMessagesMap((prev) => {
        const list = prev[groupId];
        if (!list) return prev;
        let changed = false;
        const nextList = list.map((m) => {
          if (!ids.includes(m.id)) return m;
          const prevDelivered = Array.isArray(m.deliveredBy) ? m.deliveredBy : [];
          const prevRead = Array.isArray(m.readBy) ? m.readBy : [];
          const nextDelivered = prevDelivered.includes(fromNrp)
            ? prevDelivered
            : [...prevDelivered, fromNrp];
          const nextRead =
            status === 'read'
              ? prevRead.includes(fromNrp)
                ? prevRead
                : [...prevRead, fromNrp]
              : prevRead;
          const nextStatus =
            status === 'read'
              ? 'read'
              : STATUS_PRIORITY[m.status] >= STATUS_PRIORITY.delivered
                ? m.status
                : 'delivered';
          if (
            nextDelivered.length !== prevDelivered.length ||
            nextRead.length !== prevRead.length ||
            nextStatus !== m.status
          ) {
            changed = true;
            return { ...m, deliveredBy: nextDelivered, readBy: nextRead, status: nextStatus };
          }
          return m;
        });
        return changed ? { ...prev, [groupId]: nextList } : prev;
      });
    };

    const handleGroupCallActive = (ev: Event) => {
      const detail = (ev as CustomEvent<any>).detail;
      if (!detail || !detail.groupId) return;
      const gid = String(detail.groupId).trim();
      setActiveGroupCalls((prev) => ({
        ...prev,
        [gid]: {
          groupId: gid,
          groupName: String(detail.groupName || 'Panggilan Grup'),
          callType: detail.callType === 'video' ? 'video' : 'voice',
          timestamp: Number(detail.timestamp || Date.now()),
        },
      }));
    };

    window.addEventListener('waau-group-receipt', handleGroupReceipt);
    window.addEventListener('waau-group-call-active', handleGroupCallActive);

    const expireTimer = setInterval(() => {
      const now = Date.now();
      setActiveGroupCalls((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [gid, info] of Object.entries(prev)) {
          if (now - info.timestamp < 5 * 60 * 1000) {
            next[gid] = info;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 30000);

    return () => {
      cancelled = true;
      clearInterval(expireTimer);
      window.removeEventListener('waau-group-receipt', handleGroupReceipt);
      window.removeEventListener('waau-group-call-active', handleGroupCallActive);
      supabaseSignaling.leavePresence();
    };
  }, [currentUserId]);

  // Clean Back-button handling for modals, previews & chat room so pressing Back doesn't exit the app
  useEffect(() => {
    const hasOverlay = Boolean(
      profilePreviewTarget ||
        showSettings ||
        showNewChat ||
        showStarred ||
        showLinkedDevices ||
        showStatusModal ||
        showLogoutConfirmFromHeader ||
        activeChatId
    );
    if (!hasOverlay) return;
    try {
      window.history.pushState({ waauOverlay: true }, '');
    } catch {}
  }, [
    profilePreviewTarget,
    showSettings,
    showNewChat,
    showStarred,
    showLinkedDevices,
    showStatusModal,
    showLogoutConfirmFromHeader,
    activeChatId,
  ]);

  useEffect(() => {
    const onPopState = () => {
      if (profilePreviewTarget) {
        setProfilePreviewTarget(null);
      } else if (showLogoutConfirmFromHeader) {
        setShowLogoutConfirmFromHeader(false);
      } else if (showSettings) {
        setShowSettings(false);
      } else if (showNewChat) {
        setShowNewChat(false);
      } else if (showStarred) {
        setShowStarred(false);
      } else if (showLinkedDevices) {
        setShowLinkedDevices(false);
      } else if (showStatusModal) {
        setShowStatusModal(false);
      } else if (activeChatId) {
        setActiveChatId(null);
        setOpenChatInfoInitially(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [
    profilePreviewTarget,
    showLogoutConfirmFromHeader,
    showSettings,
    showNewChat,
    showStarred,
    showLinkedDevices,
    showStatusModal,
    activeChatId,
  ]);

  const handleLogout = useCallback(() => {
    try {
      localStorage.removeItem('wau_user_profile');
      localStorage.removeItem('whatsappau_profile');
      localStorage.removeItem('waau_pending_call');
    } catch {}
    try {
      soundManager.stopAllRingtones();
      supabaseSignaling.leavePresence();
      supabaseSignaling.disconnect();
      p2pManager.disconnect();
    } catch {}
    setProfilePreviewTarget(null);
    setShowSettings(false);
    setShowNewChat(false);
    setShowStarred(false);
    setShowLinkedDevices(false);
    setShowStatusModal(false);
    setShowLogoutConfirmFromHeader(false);
    setActiveChatId(null);
    setActiveCall(null);
    setIncomingCall(null);
    setPresenceOnlinePeers({});
    setCurrentUser(null);
  }, []);

  const handleCompleteOnboarding = (profile: UserProfile): string | void => {
    try {
      const serialized = JSON.stringify(profile);
      localStorage.setItem('wau_user_profile', serialized);
      localStorage.setItem('whatsappau_profile', serialized);
    } catch (storageErr) {
      const msg = storageErr instanceof Error ? storageErr.message : String(storageErr);
      return `Gagal menyimpan profil lokal: ${msg.slice(0, 60)}`;
    }

    // Enter main terminal immediately without waiting for background FCM sync
    setCurrentUser(profile);

    // Run Supabase contacts & FCM sync strictly in the background
    setTimeout(() => {
      void (async () => {
        try {
          const contactRes = await supabaseSignaling.upsertContact({
            nrp: profile.id,
            name: profile.name,
          });
          if (!contactRes.ok && contactRes.error) {
            setSupabaseErrorToast(`Error simpan profil ke contacts: ${contactRes.error}`);
            setTimeout(() => setSupabaseErrorToast(null), 6500);
          } else {
            applySupabaseContactLocally(profile.id, profile.name);
          }
          void syncContactsRef.current(true);
        } catch (err) {
          console.info('Sinkronisasi kontak saat login dilewati:', err);
        }

        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            p2pManager.registerFcmToken(undefined, profile.id),
            new Promise<never>((_, reject) => {
              timeoutId = setTimeout(() => reject(new Error('Timeout sinkronisasi token FCM (5 detik)')), 5000);
            }),
          ]);
        } catch (syncErr) {
          console.info('Sinkronisasi token FCM latar belakang dilewati:', syncErr);
        } finally {
          if (timeoutId) clearTimeout(timeoutId);
        }
      })();
    }, 0);
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    setCurrentUser(updated);
    localStorage.setItem('wau_user_profile', JSON.stringify(updated));
    localStorage.setItem('whatsappau_profile', JSON.stringify(updated));
    p2pManager.updateLocalProfile(updated);
    applySupabaseContactLocally(updated.id, updated.name);
    void supabaseSignaling
      .upsertContact({ nrp: updated.id, name: updated.name })
      .then((res) => {
        if (!res.ok && res.error) {
          setSupabaseErrorToast(`Error simpan profil ke Supabase: ${res.error}`);
          setTimeout(() => setSupabaseErrorToast(null), 6500);
        }
      });
  };

  const handleAddContact = async (contact: UserProfile) => {
    const cleanNrp = normalizeNrp(contact.id).slice(0, 6);
    const cleanName = String(contact.name || '').trim();
    const normalized: UserProfile = {
      ...contact,
      id: cleanNrp || contact.id,
      nrp: cleanNrp || contact.nrp || contact.id,
      name: cleanName || contact.name,
    };

    setContacts((prev) => {
      const idx = prev.findIndex((c) => normalizeNrp(c.id) === normalized.id);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, ...normalized } : c));
      }
      return [...prev, normalized];
    });
    setChats((prev) =>
      prev.map((c) =>
        !c.isGroup && normalizeNrp(c.id) === normalized.id
          ? { ...c, name: normalized.name, unit: normalized.unit || c.unit }
          : c
      )
    );
    applySupabaseContactLocally(normalized.id, normalized.name);

    const saveRes = await supabaseSignaling.upsertContact({
      nrp: normalized.id,
      name: normalized.name,
    });
    if (!saveRes.ok && saveRes.error) {
      setSupabaseErrorToast(`Error simpan kontak Supabase: ${saveRes.error}`);
      setTimeout(() => setSupabaseErrorToast(null), 6500);
    }

    if (currentUser) {
      await p2pManager.connectToPeer(normalized.id, currentUser);
    }
  };

  const handleEditContact = async (
    contactNrp: string,
    newName: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const cleanNrp = normalizeNrp(contactNrp).slice(0, 6);
    const cleanName = String(newName || '').trim();
    if (cleanNrp.length !== 6) {
      const msg = 'NRP kontak harus 6 digit angka.';
      setSupabaseErrorToast(msg);
      setTimeout(() => setSupabaseErrorToast(null), 6500);
      return { ok: false, error: msg };
    }
    if (!cleanName) {
      return { ok: false, error: 'Nama kontak tidak boleh kosong.' };
    }

    const res = await supabaseSignaling.upsertContact({ nrp: cleanNrp, name: cleanName });
    if (!res.ok) {
      const msg = res.error || 'Gagal menyimpan perubahan kontak ke Supabase.';
      setSupabaseErrorToast(`Error edit kontak Supabase: ${msg}`);
      setTimeout(() => setSupabaseErrorToast(null), 6500);
      return { ok: false, error: msg };
    }

    applySupabaseContactLocally(cleanNrp, cleanName);
    setContacts((prev) => {
      const idx = prev.findIndex((c) => normalizeNrp(c.id) === cleanNrp);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, name: cleanName } : c));
      }
      return [
        ...prev,
        {
          id: cleanNrp,
          nrp: cleanNrp,
          name: cleanName,
          rank: cleanName.split(' ')[0] || 'Prajurit AU',
          unit: 'TNI AU',
          avatar: '',
          statusText: 'Tersinkron dari Supabase',
          isOnline: Boolean(onlinePeers[cleanNrp]),
        },
      ];
    });
    setChats((prev) =>
      prev.map((c) => (!c.isGroup && normalizeNrp(c.id) === cleanNrp ? { ...c, name: cleanName } : c))
    );
    return { ok: true };
  };

  const handleOpenChat = (chatId: string, openInfo: boolean = false) => {
    setOpenChatInfoInitially(openInfo);
    setActiveChatId(chatId);
    markChatAsRead(chatId);
    if (!chatId.startsWith('group-') && currentUser) {
      const online = p2pManager.isPeerOnline(chatId);
      setOnlinePeers((prev) => ({ ...prev, [chatId]: online }));
      void p2pManager.probePeer(chatId).then((res) => {
        setOnlinePeers((prev) => ({ ...prev, [chatId]: res.online }));
      });
    }
  };

  const dispatchMessageToChat = async (
    targetChatId: string,
    text: string,
    type: any = 'text',
    extra: any = {}
  ) => {
    if (!currentUser) return;
    const targetChat = chatsRef.current.find((c) => c.id === targetChatId);
    const disappearingSec = targetChat?.disappearingSeconds || 0;
    const expiresAt = disappearingSec > 0 ? Date.now() + disappearingSec * 1000 : extra.expiresAt;
    const existingMsgId: string | undefined =
      typeof extra?.msgId === 'string' && extra.msgId ? extra.msgId : undefined;
    const fallbackTimestamp =
      typeof extra?.timestamp === 'number' && Number.isFinite(extra.timestamp)
        ? extra.timestamp
        : Date.now();
    const fallbackMsgId =
      existingMsgId || 'm-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);

    let sentMsg: Message;
    try {
      if (targetChatId.startsWith('group-')) {
        const myNrp = normalizeNrp(currentUser?.id || '');
        const groupParticipants = targetChat?.participants || [];
        let memberNrps = Array.from(
          new Set(
            groupParticipants
              .map((p) => normalizeNrp(p.id))
              .filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrp)
          )
        );

        if (memberNrps.length === 0) {
          const dbMembers = await supabaseSignaling.fetchGroupMembers(targetChatId);
          memberNrps = Array.from(
            new Set(
              dbMembers
                .map((m) => normalizeNrp(m.nrp))
                .filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrp)
            )
          );
        }

        const senderName = currentUser.name || `Prajurit (${myNrp})`;
        sentMsg = {
          id: fallbackMsgId,
          chatId: targetChatId,
          senderId: 'ME',
          senderName: 'Saya',
          text,
          timestamp: fallbackTimestamp,
          type,
          status: 'sent',
          ...extra,
          expiresAt,
        };

        let encrypted = { iv: '', ciphertext: '' };
        try {
          const groupAesKey = await deriveGroupAesKey(targetChatId);
          encrypted = await encryptMessage(groupAesKey, text);
        } catch (encErr) {
          console.error('Failed encrypting outgoing group message:', encErr);
        }

        const groupPayload: Record<string, any> = {
          docId: fallbackMsgId,
          msgId: fallbackMsgId,
          packetType: 'WAU_CHAT',
          groupId: targetChatId,
          group_id: targetChatId,
          groupName: targetChat?.name || 'Grup Taktis',
          fromNrp: myNrp,
          toNrp: targetChatId,
          senderName,
          rank: currentUser.rank || 'Prajurit AU',
          unit: currentUser.unit || 'Satuan TNI AU',
          avatar: currentUser.avatar || '',
          iv: encrypted.iv,
          data: encrypted.ciphertext,
          msgType: type,
          timestamp: fallbackTimestamp,
          createdAt: fallbackTimestamp,
          ...extra,
        };

        // 1. Simpan pesan ke tabel `messages` Supabase untuk setiap anggota (atau group_id)
        let lastInsertError: string | null = null;
        for (const memberNrp of memberNrps) {
          const res = await supabaseSignaling.insertPendingMessage({
            id: `${fallbackMsgId}_${memberNrp}`,
            msg_id: fallbackMsgId,
            packet_type: 'WAU_CHAT',
            from_nrp: myNrp,
            to_nrp: memberNrp,
            group_id: targetChatId,
            payload: { ...groupPayload, toNrp: memberNrp, group_id: targetChatId },
            created_at: fallbackTimestamp,
          });
          if (!res.ok && res.error) {
            lastInsertError = res.error;
          }
        }

        // Simpan juga baris dengan to_nrp = targetChatId untuk sinkronisasi umum
        const groupRowRes = await supabaseSignaling.insertPendingMessage({
          id: `${fallbackMsgId}_group`,
          msg_id: fallbackMsgId,
          packet_type: 'WAU_CHAT',
          from_nrp: myNrp,
          to_nrp: targetChatId,
          group_id: targetChatId,
          payload: { ...groupPayload, group_id: targetChatId },
          created_at: fallbackTimestamp,
        });
        if (!groupRowRes.ok && groupRowRes.error && !lastInsertError) {
          lastInsertError = groupRowRes.error;
        }

        if (lastInsertError) {
          setSupabaseErrorToast(`Error simpan pesan grup: ${lastInsertError}`);
          setTimeout(() => setSupabaseErrorToast(null), 6500);
        }

        // 2. Broadcast Realtime HTTP ke waau_signaling
        void supabaseSignaling.broadcast('chat_message', groupPayload, 8000);

        // 3. Kirim FCM push notification (type: "CHAT") ke setiap anggota grup
        for (const memberNrp of memberNrps) {
          void supabaseSignaling.invokeSendFcm({
            to_nrp: memberNrp,
            type: 'CHAT',
            title: `${targetChat?.name || 'Grup'} (${senderName})`,
            body: text.length > 80 ? text.substring(0, 80) + '...' : text,
            data: {
              type: 'CHAT',
              action: 'group_message',
              groupId: targetChatId,
              groupName: targetChat?.name || 'Grup',
              callerName: senderName,
              callerNrp: myNrp,
              senderNrp: myNrp,
              nrp: myNrp,
              msgId: fallbackMsgId,
              message: text.length > 80 ? text.substring(0, 80) + '...' : text,
            },
          });
        }
      } else {
        sentMsg = await p2pManager.sendMessage(
          targetChatId,
          text,
          type,
          { ...extra, msgId: fallbackMsgId, timestamp: fallbackTimestamp, expiresAt },
          currentUser
        );
      }
    } catch (sendErr) {
      const errMsg = sendErr instanceof Error ? sendErr.message : String(sendErr);
      console.error('Error dispatching chat message:', sendErr);
      sentMsg = {
        id: fallbackMsgId,
        chatId: targetChatId,
        senderId: 'ME',
        senderName: 'Saya',
        text,
        timestamp: fallbackTimestamp,
        type,
        status: 'failed',
        errorText: errMsg || 'Gagal mengirim pesan. Ketuk untuk mencoba lagi.',
        ...extra,
        expiresAt,
      };
      setSupabaseErrorToast(`Gagal mengirim pesan: ${errMsg}`);
      setTimeout(() => setSupabaseErrorToast(null), 6500);
    }

    setMessagesMap((prev) => {
      const existingList = prev[targetChatId] || [];
      if (existingMsgId && existingList.some((m) => m.id === existingMsgId)) {
        return {
          ...prev,
          [targetChatId]: existingList.map((m) => (m.id === existingMsgId ? sentMsg : m)),
        };
      }
      return {
        ...prev,
        [targetChatId]: [...existingList, sentMsg],
      };
    });

    const previewText = buildPreviewLabel(sentMsg);

    setChats((prev) =>
      prev.map((c) =>
        c.id === targetChatId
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
  };

  const handleRetryMessage = async (msg: Message) => {
    if (!msg || !msg.chatId || !currentUser) return;
    // Mark optimistically as sent while retrying so UI feels responsive
    setMessagesMap((prev) => ({
      ...prev,
      [msg.chatId]: (prev[msg.chatId] || []).map((m) =>
        m.id === msg.id ? { ...m, status: 'sent', errorText: undefined } : m
      ),
    }));
    try {
      await dispatchMessageToChat(msg.chatId, msg.text, msg.type, {
        msgId: msg.id,
        timestamp: msg.timestamp,
        replyTo: msg.replyTo,
        isForwarded: msg.isForwarded,
        expiresAt: msg.expiresAt,
        mediaUrl: msg.mediaUrl,
        fileName: msg.fileName,
        fileSize: msg.fileSize,
        mimeType: msg.mimeType,
        fileId: msg.fileId,
        totalChunks: msg.totalChunks,
        duration: msg.duration,
        location: msg.location,
        contact: msg.contact,
      });
    } catch (e) {
      console.error('Failed retrying chat message:', e);
    }
  };

  const handleSendMessage = async (text: string, type: any = 'text', extra: any = {}) => {
    if (!activeChatId) return;
    try {
      await dispatchMessageToChat(activeChatId, text, type, extra);
    } catch (e: any) {
      console.error('Failed to send real P2P message:', e);
    }
  };

  const handleSendAttachmentFile = async (
    file: File,
    caption?: string,
    replyTo?: { id: string; senderName: string; text: string }
  ) => {
    if (!activeChatId || !currentUser) return;
    const targetChatId = activeChatId;
    const targetChat = chatsRef.current.find((c) => c.id === targetChatId);
    const disappearingSec = targetChat?.disappearingSeconds || 0;
    const expiresAt = disappearingSec > 0 ? Date.now() + disappearingSec * 1000 : undefined;

    const fileSize =
      file.size >= 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(0.1, file.size / 1024).toFixed(1)} KB`;

    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const extMimeMap: Record<string, string> = {
      apk: 'application/vnd.android.package-archive',
      zip: 'application/zip',
      rar: 'application/vnd.rar',
      '7z': 'application/x-7z-compressed',
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ppt: 'application/vnd.ms-powerpoint',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      txt: 'text/plain',
      csv: 'text/csv',
      mp4: 'video/mp4',
      mkv: 'video/x-matroska',
      '3gp': 'video/3gpp',
      mov: 'video/quicktime',
      avi: 'video/x-msvideo',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      aac: 'audio/aac',
      m4a: 'audio/mp4',
      ogg: 'audio/ogg',
      webm: 'audio/webm',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
    };
    const mimeType =
      file.type && file.type !== 'application/octet-stream'
        ? file.type
        : extMimeMap[ext] || file.type || 'application/octet-stream';

    // Local group chat storage (save binary cleanly in IndexedDB)
    if (targetChatId.startsWith('group-')) {
      const fileId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const localUrl = await saveFileToLocalDb(fileId, file, file.name, mimeType);
      await dispatchMessageToChat(targetChatId, caption?.trim() || file.name, 'document', {
        fileName: file.name,
        fileSize,
        mimeType,
        fileId,
        mediaUrl: localUrl || undefined,
        replyTo,
        expiresAt,
      });
      return;
    }

    // Small file (< 400 KB): send directly as encrypted file message in waau_messages
    if (file.size < 400 * 1024) {
      const dataUrl = await blobToDataUrl(file);
      if (dataUrl.length <= 680000) {
        const fileId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await saveFileToLocalDb(fileId, file, file.name, mimeType);
        await dispatchMessageToChat(targetChatId, caption?.trim() || file.name, 'document', {
          fileName: file.name,
          fileSize,
          mediaUrl: dataUrl,
          mimeType,
          fileId,
          replyTo,
          expiresAt,
        });
        return;
      }
    }

    // Large file (>= 400 KB): split into 400 KB encrypted chunks -> waau_file_chunks with live progress
    const msgId = 'm-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    const totalChunks = Math.max(1, Math.ceil(file.size / (400 * 1024)));
    const optimisticMsg: Message = {
      id: msgId,
      chatId: targetChatId,
      senderId: 'ME',
      senderName: 'Saya',
      text: caption?.trim() || file.name,
      timestamp: Date.now(),
      type: 'document',
      status: 'sent',
      fileName: file.name,
      fileSize,
      mimeType,
      totalChunks,
      transferProgress: 0,
      transferMode: 'upload',
      replyTo,
      expiresAt,
    };

    setMessagesMap((prev) => ({
      ...prev,
      [targetChatId]: [...(prev[targetChatId] || []), optimisticMsg],
    }));

    setChats((prev) =>
      prev.map((c) =>
        c.id === targetChatId
          ? {
              ...c,
              lastMessage: file.name,
              lastMessageTime: optimisticMsg.timestamp,
              lastSenderId: 'ME',
              lastMessageStatus: 'sent',
              lastMessageType: 'document',
            }
          : c
      )
    );

    try {
      const sentMsg = await p2pManager.sendLargeFile(
        targetChatId,
        file,
        {
          msgId,
          caption,
          fileSize,
          mimeType,
          replyTo,
          expiresAt,
        },
        currentUser,
        (pct) => {
          setMessagesMap((prev) => ({
            ...prev,
            [targetChatId]: (prev[targetChatId] || []).map((m) =>
              m.id === msgId ? { ...m, transferProgress: pct, transferMode: 'upload' } : m
            ),
          }));
        }
      );

      setMessagesMap((prev) => ({
        ...prev,
        [targetChatId]: (prev[targetChatId] || []).map((m) =>
          m.id === msgId
            ? {
                ...sentMsg,
                transferProgress: undefined,
                transferMode: undefined,
              }
            : m
        ),
      }));
    } catch (err) {
      setMessagesMap((prev) => ({
        ...prev,
        [targetChatId]: (prev[targetChatId] || []).filter((m) => m.id !== msgId),
      }));
      throw err;
    }
  };

  const handleForwardMessage = async (msg: Message, targetChatId: string) => {
    try {
      const targetExists = chatsRef.current.some((c) => c.id === targetChatId);
      if (!targetExists) {
        const contact = contactsRef.current.find((c) => c.id === targetChatId);
        if (contact) {
          const newChat: Chat = {
            id: contact.id,
            isGroup: false,
            name: contact.name,
            rank: contact.rank,
            unit: contact.unit,
            avatar: contact.avatar,
            lastMessage: buildPreviewLabel(msg),
            lastMessageTime: Date.now(),
            lastSenderId: 'ME',
            lastMessageStatus: 'sent',
            lastMessageType: msg.type,
            unreadCount: 0,
            isOnline: contact.isOnline,
          };
          setChats((prev) => [newChat, ...prev]);
        }
      }

      if (msg.type === 'document' && msg.fileId && !targetChatId.startsWith('group-') && currentUser) {
        const storedBlob = await getFileBlobFromLocalDb(msg.fileId);
        if (storedBlob && storedBlob.size >= 400 * 1024) {
          const forwardFile = new File([storedBlob], msg.fileName || 'whatsappau_file', {
            type: msg.mimeType || storedBlob.type || 'application/octet-stream',
          });
          setActiveChatId(targetChatId);
          await p2pManager
            .sendLargeFile(
              targetChatId,
              forwardFile,
              {
                caption: msg.text,
                fileSize: msg.fileSize || `${(forwardFile.size / (1024 * 1024)).toFixed(2)} MB`,
                mimeType: forwardFile.type,
              },
              currentUser
            )
            .then((sentMsg) => {
              setMessagesMap((prev) => ({
                ...prev,
                [targetChatId]: [...(prev[targetChatId] || []), { ...sentMsg, isForwarded: true, transferProgress: undefined }],
              }));
            });
          return;
        }
      }

      await dispatchMessageToChat(targetChatId, msg.text, msg.type, {
        isForwarded: true,
        mediaUrl: msg.mediaUrl,
        fileName: msg.fileName,
        fileSize: msg.fileSize,
        mimeType: msg.mimeType,
        fileId: msg.fileId,
        duration: msg.duration,
        location: msg.location,
      });
      setActiveChatId(targetChatId);
    } catch (e) {
      console.error('Failed to forward message:', e);
    }
  };

  const handleStartChat = async (contact: UserProfile) => {
    setShowNewChat(false);
    const cleanNrp = normalizeNrp(contact.id).slice(0, 6);
    setContacts((prev) => {
      if (prev.some((c) => normalizeNrp(c.id) === cleanNrp)) return prev;
      return [...prev, contact];
    });
    if (currentUser) {
      void p2pManager.connectToPeer(contact.id, currentUser);
    }

    const existing = chats.find((c) => c.id === contact.id);
    if (!existing) {
      const sbName = supabaseContactsMapRef.current.get(cleanNrp);
      const newChat: Chat = {
        id: contact.id,
        isGroup: false,
        name: sbName || contact.name,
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
    const cleanGroupName = groupName.trim();
    const myNrp = normalizeNrp(currentUser?.id || '');
    const groupId = 'group-' + Date.now();

    const otherMemberNrps = Array.from(
      new Set(
        selectedNrps
          .map((n) => normalizeNrp(n))
          .filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrp)
      )
    );

    const allMembers: UserProfile[] = [];
    if (currentUser && myNrp) {
      allMembers.push({
        ...currentUser,
        id: myNrp,
        nrp: myNrp,
      });
    }
    for (const memberNrp of otherMemberNrps) {
      const found =
        contactsRef.current.find((c) => normalizeNrp(c.id) === memberNrp) || null;
      allMembers.push({
        id: memberNrp,
        nrp: memberNrp,
        name: found?.name || `Prajurit (${memberNrp})`,
        rank: found?.rank || 'Prajurit AU',
        unit: found?.unit || 'Satuan TNI AU',
        avatar: found?.avatar || '',
        statusText: found?.statusText || '',
        isOnline: Boolean(found?.isOnline),
      });
    }

    const groupChat: Chat = {
      id: groupId,
      isGroup: true,
      name: cleanGroupName,
      unit: `${allMembers.length} Anggota`,
      avatar: '',
      lastMessage: 'Grup taktis terenkripsi dibuat.',
      lastMessageTime: Date.now(),
      unreadCount: 0,
      participants: allMembers,
    };
    setChats((prev) => {
      const next = [groupChat, ...prev];
      saveGroupsLocalCache(next);
      return next;
    });
    handleOpenChat(groupId);

    // 1. Upsert grup & seluruh anggota ke tabel Supabase (groups + group_members) tanpa memblokir UI
    void (async () => {
      const saveRes = await supabaseSignaling.createGroupInSupabase({
        id: groupId,
        name: cleanGroupName,
        createdBy: myNrp,
        members: allMembers.map((m) => ({
          nrp: m.id,
          name: m.name,
          role: m.id === myNrp ? 'admin' : 'member',
          rank: m.rank,
          unit: m.unit,
        })),
      });

      if (!saveRes.ok && saveRes.error) {
        setSupabaseErrorToast(`Error simpan grup Supabase: ${saveRes.error}`);
        setTimeout(() => setSupabaseErrorToast(null), 6500);
      }

      // 2. Kirim FCM (type: "CHAT") & sinyal sinkronisasi ke setiap NRP anggota (kecuali pembuat grup)
      for (const memberNrp of otherMemberNrps) {
        void supabaseSignaling.invokeSendFcm({
          to_nrp: memberNrp,
          type: 'CHAT',
          title: cleanGroupName,
          body: `Anda telah ditambahkan ke grup ${cleanGroupName}`,
          data: {
            type: 'CHAT',
            action: 'group_created',
            groupId,
            groupName: cleanGroupName,
            callerName: cleanGroupName,
            callerNrp: myNrp,
            senderNrp: myNrp,
            nrp: myNrp,
            message: `Anda telah ditambahkan ke grup ${cleanGroupName}`,
          },
        });

        void supabaseSignaling.broadcast('chat_message', {
          packetType: 'WAU_GROUP_SYNC',
          groupId,
          groupName: cleanGroupName,
          fromNrp: myNrp,
          toNrp: memberNrp,
          createdAt: Date.now(),
        });
      }
    })();
  };

  const handleRenameGroup = async (
    groupId: string,
    newName: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const cleanName = newName.trim();
    if (!cleanName) return { ok: false, error: 'Nama grup tidak boleh kosong.' };
    const myNrp = normalizeNrp(currentUserRef.current?.id || '');

    // Simpan langsung secara lokal di state & localStorage agar UI responsif
    let memberNrps: string[] = [];
    setChats((prev) => {
      const next = prev.map((c) => {
        if (c.id !== groupId) return c;
        memberNrps = (c.participants || []).map((p) => normalizeNrp(p.id)).filter(Boolean);
        return { ...c, name: cleanName };
      });
      saveGroupsLocalCache(next);
      return next;
    });

    const res = await supabaseSignaling.updateGroupNameInSupabase(groupId, cleanName, myNrp);
    if (!res.ok && res.error) {
      setSupabaseErrorToast(`Error ubah nama grup Supabase: ${res.error}`);
      setTimeout(() => setSupabaseErrorToast(null), 6500);
      return { ok: false, error: res.error };
    }

    // Kabari anggota grup lain secara realtime agar nama grup ikut berubah
    for (const mNrp of memberNrps) {
      if (mNrp === myNrp) continue;
      void supabaseSignaling.broadcast('chat_message', {
        packetType: 'WAU_GROUP_SYNC',
        groupId,
        groupName: cleanName,
        fromNrp: myNrp,
        toNrp: mNrp,
        createdAt: Date.now(),
      });
    }
    return { ok: true };
  };

  // Real Outgoing Call (LiveKit Cloud media + Supabase waau_signaling + FCM wake-up)
  const handleStartCall = async (peerNrp: string, name: string, type: 'voice' | 'video') => {
    p2pManager.unlockAudioPlaybackNow();
    try {
      callConnectedAtRef.current = null;
      setCallParticipants([]);
      setRemoteStreamsByNrp({});

      const groupChat = chatsRef.current.find((c) => c.id === peerNrp && c.isGroup);
      if (groupChat || peerNrp.startsWith('group-')) {
        const groupId = groupChat?.id || peerNrp;
        const groupName = groupChat?.name || name || 'Panggilan Grup';
        const myNrp = normalizeNrp(currentUserRef.current?.id || '');

        let memberNrps = Array.from(
          new Set(
            (groupChat?.participants || [])
              .map((p) => normalizeNrp(p.id))
              .filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrp)
          )
        );

        // Ambil daftar terbaru dari Supabase group_members jika state lokal belum lengkap
        const dbMembers = await supabaseSignaling.fetchGroupMembers(groupId);
        if (dbMembers.length > 0) {
          memberNrps = Array.from(
            new Set(
              dbMembers
                .map((m) => normalizeNrp(m.nrp))
                .filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrp)
            )
          );
        }

        const roomName = buildGroupRoomName(groupId);
        if (roomName) {
          p2pManager.startGroupCall(groupId, groupName, memberNrps, type);
          setActiveCall({
            peerNrp: memberNrps[0] || groupId,
            peerName: groupName,
            rank: `Panggilan Grup (${memberNrps.length + 1} Anggota)`,
            avatar: groupChat?.avatar || '',
            type,
            direction: 'outgoing',
            callStatus: 'connecting',
            callError: null,
            callDiagLog: 'Menghubungkan ke room panggilan grup LiveKit...',
            isGroup: true,
            groupId,
            localStream: null,
            remoteStream: null,
          });
        }
        return;
      }

      const contact = contactsRef.current.find((c) => c.id === peerNrp);
      p2pManager.startCall(peerNrp, null, type);
      if (privacySettingsRef.current.soundEnabled) {
        soundManager.startOutgoingTone();
      }

      setActiveCall({
        peerNrp,
        peerName: name,
        rank: contact?.rank || 'Prajurit AU',
        avatar: contact?.avatar || '',
        type,
        direction: 'outgoing',
        callStatus: 'calling',
        callError: null,
        callDiagLog: null,
        localStream: null,
        remoteStream: null,
      });
    } catch (e: any) {
      console.error('Failed to start LiveKit call:', e);
    }
  };

  // Real Answer Incoming Call (works from IncomingCallModal Terima button, IncomingCallActivity, & notification)
  const handleAcceptIncomingCall = async (
    callerNrpOverride?: string,
    callerNameOverride?: string,
    callTypeOverride?: string,
    callIdOverride?: string
  ) => {
    const currentIncoming = incomingCallRef.current;
    const storedPending = readPendingCallFromStorage();
    const targetNrp = normalizeNrp(
      currentIncoming?.callerNrp || callerNrpOverride || storedPending?.callerNrp || ''
    );
    const myNrpForRoom = normalizeNrp(
      currentUserRef.current?.id ||
        (() => {
          try {
            const raw =
              localStorage.getItem('wau_user_profile') ||
              localStorage.getItem('whatsappau_profile');
            return raw ? JSON.parse(raw)?.id || '' : '';
          } catch {
            return '';
          }
        })()
    );
    // Prioritas MUTLAK untuk panggilan grup: jika ada groupId / isGroupCall / prefix waau-group-,
    // JANGAN PERNAH fallback ke rumus 1-on-1 waau-minNrp-maxNrp!
    const rawCandidateIds = [
      callIdOverride || '',
      currentIncoming?.callId || '',
      p2pManager.getActiveCallId() || '',
      storedPending?.roomName || '',
      storedPending?.callId || '',
    ].map((s) => s.trim());
    const groupRoomMatch = rawCandidateIds.find((s) => s.startsWith('waau-group-')) || '';
    const resolvedGroupId =
      (groupRoomMatch ? groupRoomMatch.replace(/^waau-group-/, '') : '') ||
      String(storedPending?.groupId || '').trim();
    const isGroupCallResolved = Boolean(
      groupRoomMatch || resolvedGroupId || storedPending?.isGroupCall
    );

    const resolvedCallId =
      (isGroupCallResolved && resolvedGroupId
        ? buildGroupRoomName(resolvedGroupId)
        : '') ||
      (
        rawCandidateIds.find(Boolean) ||
        (isGroupCallResolved ? '' : buildDeterministicRoomName(targetNrp, myNrpForRoom)) ||
        ''
      ).trim() ||
      undefined;

    if (acceptInFlightRef.current) return;
    acceptInFlightRef.current = true;
    p2pManager.unlockAudioPlaybackNow();

    const matchedGroupChat =
      isGroupCallResolved && resolvedGroupId
        ? chatsRef.current.find((c) => c.id === resolvedGroupId && c.isGroup)
        : undefined;
    const matchedContact = targetNrp
      ? contactsRef.current.find((c) => normalizeNrp(c.id) === targetNrp)
      : undefined;
    const resolvedName =
      matchedGroupChat?.name ||
      storedPending?.groupName ||
      currentIncoming?.callerName ||
      callerNameOverride ||
      storedPending?.callerName ||
      matchedContact?.name ||
      (targetNrp ? `Prajurit (${targetNrp})` : 'Panggilan Masuk');
    const resolvedRank = isGroupCallResolved
      ? `Panggilan Grup (${matchedGroupChat?.participants?.length || 2} Anggota)`
      : currentIncoming?.callerRank || matchedContact?.rank || 'Prajurit AU';
    const resolvedAvatar =
      matchedGroupChat?.avatar || currentIncoming?.callerAvatar || matchedContact?.avatar || '';
    const isVideoCall =
      currentIncoming !== null
        ? currentIncoming.isVideo
        : callTypeOverride
          ? callTypeOverride === 'video'
          : storedPending?.callType === 'video';

    savePendingCallToStorage({
      callId: resolvedCallId,
      roomName: resolvedCallId,
      callerNrp: targetNrp,
      callerName: resolvedName,
      callType: isVideoCall ? 'video' : 'audio',
      ...(isGroupCallResolved ? { isGroupCall: true } : {}),
      ...(resolvedGroupId ? { groupId: resolvedGroupId } : {}),
      ...(isGroupCallResolved ? { groupName: resolvedName } : {}),
    });

    // Lock out any duplicate IncomingCallModal from Firestore/FCM while connecting
    nativeDecisionLockRef.current = {
      callerNrp: targetNrp,
      action: 'accept',
      callId: resolvedCallId,
      expiresAt: Date.now() + 25000,
    };
    readyGateTokenRef.current++;
    soundManager.stopAllRingtones();
    setShowSplash(false);
    setIncomingCall(null);

    try {
      (window as any).AndroidBridge?.stopRingtone?.();
      (window as any).AndroidBridge?.dismissCallNotification?.();
    } catch (e) {}

    // Kumpulkan anggota grup agar UI Grid Panggilan Grup langsung tampil lengkap sejak detik ke-0
    const initialGroupParticipantNrps = isGroupCallResolved
      ? Array.from(
          new Set(
            [
              ...(matchedGroupChat?.participants || []).map((p) => normalizeNrp(p.id)),
              ...(targetNrp ? [targetNrp] : []),
            ].filter((n) => /^[0-9]{6}$/.test(n) && n !== myNrpForRoom)
          )
        )
      : [];

    callConnectedAtRef.current = null;
    setRemoteStreamsByNrp({});
    if (isGroupCallResolved && initialGroupParticipantNrps.length > 0) {
      setCallParticipants(
        initialGroupParticipantNrps.map((nrp) => {
          const found =
            matchedGroupChat?.participants?.find((p) => normalizeNrp(p.id) === nrp) ||
            contactsRef.current.find((c) => normalizeNrp(c.id) === nrp);
          return {
            peerNrp: nrp,
            peerName: found?.name || `Prajurit (${nrp})`,
            rank: found?.rank || 'Prajurit AU',
            avatar: found?.avatar || '',
            remoteStream: null,
            status: 'connecting',
          };
        })
      );
    } else {
      setCallParticipants([]);
    }

    const nextActiveCall = {
      peerNrp: targetNrp || resolvedGroupId,
      peerName: resolvedName,
      rank: resolvedRank,
      avatar: resolvedAvatar,
      type: (isVideoCall ? 'video' : 'voice') as 'voice' | 'video',
      direction: 'incoming' as const,
      callStatus: 'connecting' as const,
      callError: null,
      callDiagLog: isGroupCallResolved
        ? 'Menghubungkan ke Grid Panggilan Grup LiveKit...'
        : resolvedCallId
          ? 'Langkah 1/4: Meminta izin mic...'
          : 'Menyambung ulang ke saluran sinyal panggilan...',
      isGroup: isGroupCallResolved,
      groupId: resolvedGroupId || undefined,
      localStream: null,
      remoteStream: null,
    };
    activeCallRef.current = nextActiveCall;
    setActiveCall(nextActiveCall);

    try {
      p2pManager.answerIncomingCall(
        null,
        resolvedCallId,
        targetNrp,
        isVideoCall,
        isGroupCallResolved ? initialGroupParticipantNrps : undefined
      );
      p2pManager.unlockAudioPlaybackNow();
      if (targetNrp && !isGroupCallResolved) {
        void p2pManager.sendCallSignal(targetNrp, 'ANSWERED');
      }
      try {
        (window as any).AndroidBridge?.setCallState?.(true, isVideoCall);
        (window as any).AndroidBridge?.onCallConnectionReady?.(
          resolvedName,
          targetNrp,
          isVideoCall ? 'video' : 'audio'
        );
      } catch (e) {}
    } catch (err: any) {
      console.error('Failed to connect LiveKit for answering call:', err);
      setActiveCall(null);
      handleRejectIncomingCall(targetNrp);
    } finally {
      acceptInFlightRef.current = false;
    }
  };

  // Real Reject Incoming Call (marks caller rejected in both JS & Android native so retries never re-open UI)
  const handleRejectIncomingCall = (callerNrpOverride?: string) => {
    const currentIncoming = incomingCallRef.current;
    const storedPending = readPendingCallFromStorage();
    const targetNrp = normalizeNrp(
      currentIncoming?.callerNrp || callerNrpOverride || storedPending?.callerNrp || ''
    );
    clearPendingCallFromStorage();
    if (!currentIncoming && !targetNrp) return;

    const isGroupReject = Boolean(
      currentIncoming?.callId?.startsWith('waau-group-') ||
        storedPending?.roomName?.startsWith('waau-group-')
    );
    readyGateTokenRef.current++;
    if (targetNrp && !isGroupReject) {
      p2pManager.markCallerRejected(targetNrp);
    }
    soundManager.stopAllRingtones();
    try {
      if (targetNrp && !isGroupReject) {
        (window as any).AndroidBridge?.markCallRejected?.(targetNrp);
      }
      (window as any).AndroidBridge?.stopRingtone?.();
      (window as any).AndroidBridge?.dismissCallNotification?.();
      (window as any).AndroidBridge?.setCallState?.(false, false);
      (window as any).AndroidBridge?.setOutgoingTarget?.('');
    } catch (e) {}
    if (targetNrp && !isGroupReject) {
      void p2pManager.sendCallSignal(targetNrp, 'HANGUP');
    }
    p2pManager.cleanupCallTracks();
    setCallParticipants([]);
    setRemoteStreamsByNrp({});

    if (currentIncoming) {
      const record: CallRecord = {
        id: 'call-' + Date.now(),
        peerId: currentIncoming.callerNrp,
        name: currentIncoming.callerName,
        rank: currentIncoming.callerRank,
        avatar: currentIncoming.callerAvatar,
        type: currentIncoming.isVideo ? 'video' : 'voice',
        direction: 'missed',
        status: 'rejected',
        timestamp: Date.now(),
        durationSec: 0,
      };
      setCalls((prev) => [record, ...prev]);
    }
    setIncomingCall(null);
  };

  // Real End Active Call (Two-Way Hangup)
  const handleEndActiveCall = () => {
    const curActive = activeCallRef.current;
    clearPendingCallFromStorage();
    if (!curActive) return;
    soundManager.stopAllRingtones();
    try {
      (window as any).AndroidBridge?.dismissCallNotification?.();
      (window as any).AndroidBridge?.setCallState?.(false, false);
      (window as any).AndroidBridge?.setOutgoingTarget?.('');
    } catch (e) {}
    p2pManager.hangup(curActive.peerNrp);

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
    setCalls((prev) => [record, ...prev]);
    if (curActive.isGroup && curActive.groupId) {
      const gid = curActive.groupId;
      setActiveGroupCalls((prev) => ({
        ...prev,
        [gid]: {
          groupId: gid,
          groupName: curActive.peerName,
          callType: curActive.type,
          timestamp: Date.now(),
        },
      }));
    }
    setActiveCall(null);
    setCallParticipants([]);
    setRemoteStreamsByNrp({});
  };

  // Expose native Android WebView answer/reject bridge hooks
  const acceptRef = useRef(handleAcceptIncomingCall);
  const rejectRef = useRef(handleRejectIncomingCall);
  const endRef = useRef(handleEndActiveCall);
  const beginIncomingRef = useRef(beginIncomingCallFlow);
  acceptRef.current = handleAcceptIncomingCall;
  rejectRef.current = handleRejectIncomingCall;
  endRef.current = handleEndActiveCall;
  beginIncomingRef.current = beginIncomingCallFlow;

  useEffect(() => {
    const applyNativeDecision = (
      decision: 'accept' | 'reject',
      callerNrp?: string,
      callerName?: string,
      callType?: string,
      callId?: string
    ) => {
      const cleanCaller = normalizeNrp(callerNrp || '');
      setShowSplash(false);
      exitStandbyRef.current();
      setIncomingCall(null);
      nativeDecisionLockRef.current = {
        callerNrp: cleanCaller,
        action: decision,
        callId: callId || undefined,
        expiresAt: Date.now() + (decision === 'accept' ? 25000 : 15000),
      };
      if (decision === 'reject') {
        soundManager.stopAllRingtones();
        if (incomingCallRef.current || cleanCaller) {
          rejectRef.current(cleanCaller || undefined);
        } else if (activeCallRef.current) {
          endRef.current();
        }
      } else {
        void acceptRef.current(cleanCaller || undefined, callerName, callType, callId);
      }
    };

    (window as any).__WAAU_NATIVE_ANSWER__ = (
      callerNrp?: string,
      callerName?: string,
      callType?: string,
      callId?: string
    ) => {
      applyNativeDecision('accept', callerNrp, callerName, callType, callId);
    };
    (window as any).__WAAU_NATIVE_REJECT__ = (callerNrp?: string, callId?: string) => {
      applyNativeDecision('reject', callerNrp, undefined, undefined, callId);
    };

    const handleUnifiedDecisionEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail) return;
      const resolvedId = String(detail.callId || detail.roomName || detail.roomId || '').trim() || undefined;
      const rawAction = String(
        detail.callAction || detail.action || detail.decision || detail.autoAction || ''
      )
        .toLowerCase()
        .trim();
      if (rawAction === 'reject') {
        clearPendingCallFromStorage();
        applyNativeDecision('reject', detail.callerNrp, detail.callerName, detail.callType, resolvedId);
      } else if (rawAction === 'answer' || rawAction === 'accept') {
        savePendingCallToStorage({
          callId: resolvedId,
          roomName: resolvedId,
          callerNrp: detail.callerNrp,
          callerName: detail.callerName,
          callType: detail.callType,
        });
        applyNativeDecision('accept', detail.callerNrp, detail.callerName, detail.callType, resolvedId);
      }
    };

    const handleNativeIncomingSplashBypass = (ev: Event) => {
      setShowSplash(false);
      let detail = (ev as CustomEvent)?.detail;
      if (typeof detail === 'string') {
        try {
          detail = JSON.parse(detail);
        } catch {}
      }
      if (!detail) return;
      const incomingId = String(detail.callId || detail.roomName || detail.roomId || '').trim() || undefined;
      const rawAction = String(detail.callAction || detail.action || detail.autoAction || '')
        .toLowerCase()
        .trim();
      if (rawAction === 'reject') {
        clearPendingCallFromStorage();
        applyNativeDecision('reject', detail.callerNrp, detail.callerName, detail.callType, incomingId);
      } else if (rawAction === 'accept') {
        savePendingCallToStorage({
          callId: incomingId,
          roomName: incomingId,
          callerNrp: detail.callerNrp,
          callerName: detail.callerName,
          callType: detail.callType,
        });
        applyNativeDecision('accept', detail.callerNrp, detail.callerName, detail.callType, incomingId);
      } else if (detail.callerNrp || detail.callerName || incomingId) {
        const incomingNrp = String(detail.callerNrp || '').trim();
        const matched = incomingNrp
          ? contactsRef.current.find((c) => normalizeNrp(c.id) === normalizeNrp(incomingNrp))
          : undefined;
        const resolvedName =
          matched?.name || String(detail.callerName || '').trim() || `Prajurit (${incomingNrp || 'TNI AU'})`;
        savePendingCallToStorage({
          callId: incomingId,
          roomName: incomingId,
          callerNrp: incomingNrp,
          callerName: resolvedName,
          callType: String(detail.callType || '').toLowerCase() === 'video' ? 'video' : 'audio',
        });
        beginIncomingRef.current(
          incomingNrp,
          resolvedName,
          matched?.rank || 'Prajurit AU',
          matched?.avatar || '',
          String(detail.callType || '').toLowerCase() === 'video',
          incomingId
        );
      }
    };

    window.addEventListener('waau-native-call-decision', handleUnifiedDecisionEvent);
    window.addEventListener('native-incoming-call', handleNativeIncomingSplashBypass);
    window.addEventListener('native-fcm-incoming-call', handleNativeIncomingSplashBypass);

    // Check any pending call action left by Android MainActivity on cold start
    try {
      const bridge = (window as any).AndroidBridge;
      const rawPending = bridge?.consumePendingCall?.();
      if (rawPending && typeof rawPending === 'string' && rawPending.length > 2) {
        const pending = JSON.parse(rawPending);
        const pendingId = String(pending?.callId || pending?.roomName || pending?.roomId || '').trim() || undefined;
        const pendingAction = String(
          pending?.callAction || pending?.action || pending?.autoAction || ''
        )
          .toLowerCase()
          .trim();
        if (pendingAction === 'reject') {
          bridge?.clearPendingCall?.();
          clearPendingCallFromStorage();
          applyNativeDecision(
            'reject',
            pending.callerNrp,
            pending.callerName,
            pending.callType,
            pendingId
          );
        } else if (pendingAction === 'accept') {
          savePendingCallToStorage({
            callId: pendingId,
            roomName: pendingId,
            callerNrp: pending.callerNrp,
            callerName: pending.callerName,
            callType: pending.callType,
          });
          bridge?.clearPendingCall?.();
          applyNativeDecision(
            'accept',
            pending.callerNrp,
            pending.callerName,
            pending.callType,
            pendingId
          );
        } else if (pending?.callerNrp || pending?.callerName || pendingId) {
          setShowSplash(false);
          const pendingNrp = String(pending.callerNrp || '').trim();
          const matched = pendingNrp
            ? contactsRef.current.find((c) => normalizeNrp(c.id) === normalizeNrp(pendingNrp))
            : undefined;
          const resolvedName =
            matched?.name || String(pending.callerName || '').trim() || `Prajurit (${pendingNrp || 'TNI AU'})`;
          savePendingCallToStorage({
            callId: pendingId,
            roomName: pendingId,
            callerNrp: pendingNrp,
            callerName: resolvedName,
            callType: String(pending.callType || '').toLowerCase() === 'video' ? 'video' : 'audio',
          });
          beginIncomingRef.current(
            pendingNrp,
            resolvedName,
            matched?.rank || 'Prajurit AU',
            matched?.avatar || '',
            String(pending.callType || '').toLowerCase() === 'video',
            pendingId
          );
        }
      }
    } catch {}

    return () => {
      delete (window as any).__WAAU_NATIVE_ANSWER__;
      delete (window as any).__WAAU_NATIVE_REJECT__;
      window.removeEventListener('waau-native-call-decision', handleUnifiedDecisionEvent);
      window.removeEventListener('native-incoming-call', handleNativeIncomingSplashBypass);
      window.removeEventListener('native-fcm-incoming-call', handleNativeIncomingSplashBypass);
    };
  }, []);

  if (!currentUser) {
    return <OnboardingModal onComplete={handleCompleteOnboarding} />;
  }

  if (showSplash && !incomingCall && !activeCall) {
    return <Splash onFinish={() => setShowSplash(false)} />;
  }

  const activeChat = chats.find((c) => c.id === activeChatId);
  const activeMessages = activeChatId ? messagesMap[activeChatId] || [] : [];
  const unreadChatsCount = chats.reduce((acc, c) => acc + c.unreadCount, 0);
  const missedCallsCount = calls.filter(
    (c) => c.direction === 'missed' || c.status === 'missed' || c.status === 'rejected'
  ).length;
  const hasUnreadStatus = statuses.some(
    (s) => s.userId !== 'ME' && !s.viewed && Date.now() - s.timestamp < 24 * 60 * 60 * 1000
  );

  return (
    <div
      className={`fixed inset-0 flex flex-col w-full h-full overflow-hidden select-none font-sans ${
        darkMode ? 'dark bg-[#0B141A]' : 'bg-[#FFFFFF]'
      }`}
    >
      {/* Mode Standby Layar Redup (Always-On Auto-Dim 5 Menit) */}
      {isStandbyActive && !incomingCall && !activeCall && (
        <StandbyOverlay onWake={exitStandby} />
      )}

      {/* Optional 5-Minute Idle Privacy Lock Overlay (never blocks incoming/active calls) */}
      {isIdleLocked && !incomingCall && !activeCall && (
        <div className="fixed inset-0 z-[80] bg-[#0B141A] flex flex-col items-center justify-center px-6 text-white select-none">
          <div className="w-16 h-16 rounded-full bg-[#00A884]/15 border border-[#00A884]/40 flex items-center justify-center mb-5">
            <Lock className="w-8 h-8 text-[#00A884]" />
          </div>
          <h2 className="text-xl font-bold mb-1">WhatsappAU Terkunci</h2>
          <p className="text-xs text-gray-400 text-center max-w-xs mb-6">
            Aplikasi terkunci otomatis setelah tidak digunakan lebih dari 5 menit.
          </p>
          {privacySettings.idleLockPin ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (idlePinInput === privacySettings.idleLockPin) {
                  setIsIdleLocked(false);
                  setIdlePinInput('');
                  setIdlePinError('');
                  setActiveChatId(null);
                  setActiveTab('chats');
                  try {
                    localStorage.setItem('wau_last_activity_time', String(Date.now()));
                  } catch {}
                } else {
                  setIdlePinError('PIN salah. Silakan coba lagi.');
                  setIdlePinInput('');
                }
              }}
              className="w-full max-w-[240px] flex flex-col gap-3"
            >
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                value={idlePinInput}
                onChange={(e) => {
                  setIdlePinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setIdlePinError('');
                }}
                placeholder="Masukkan PIN"
                className="w-full text-center tracking-[0.4em] text-lg px-4 py-3 rounded-xl bg-[#111B21] border border-[#2A3942] text-white outline-none focus:border-[#00A884]"
              />
              {idlePinError && (
                <p className="text-xs text-red-400 text-center">{idlePinError}</p>
              )}
              <button
                type="submit"
                className="w-full py-3 rounded-full bg-[#00A884] hover:bg-[#00C49A] text-[#0B141A] font-bold text-sm transition-colors"
              >
                Buka Kunci
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setIsIdleLocked(false);
                setActiveChatId(null);
                setActiveTab('chats');
                try {
                  localStorage.setItem('wau_last_activity_time', String(Date.now()));
                } catch {}
              }}
              className="px-8 py-3 rounded-full bg-[#00A884] hover:bg-[#00C49A] text-[#0B141A] font-bold text-sm transition-colors"
            >
              Buka Kunci
            </button>
          )}
        </div>
      )}

      {/* Single Unified Incoming Call Screen Overlay: Swa Bhuana Paksa emas */}
      {incomingCall && (
        <IncomingCallModal
          callerNrp={incomingCall.callerNrp}
          callerName={incomingCall.callerName}
          callerRank={incomingCall.callerRank}
          callerAvatar={incomingCall.callerAvatar}
          isVideo={incomingCall.isVideo}
          isSystemReady={incomingCall.isSystemReady}
          onAccept={handleAcceptIncomingCall}
          onReject={handleRejectIncomingCall}
        />
      )}

      {/* First-Run Sequential Permissions Setup Dialog */}
      {showPermissionsSetup && !incomingCall && !activeCall && !isIdleLocked && (
        <PermissionsSetupModal onClose={() => setShowPermissionsSetup(false)} />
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
          callError={activeCall.callError}
          callDiagLog={activeCall.callDiagLog}
          localStream={activeCall.localStream}
          remoteStream={activeCall.remoteStream || p2pManager.remoteStream}
          remoteStreamsByNrp={remoteStreamsByNrp}
          remoteStreamVersion={remoteStreamVersion}
          participants={callParticipants}
          directoryPeers={mergedContacts}
          currentUserNrp={currentUser.id}
          isGroup={activeCall.isGroup}
          darkMode={darkMode}
          onSwitchCamera={async (facing) => {
            const updatedStream = await p2pManager.switchCamera(facing);
            if (updatedStream) {
              setActiveCall((prev) => (prev ? { ...prev, localStream: updatedStream } : prev));
            }
          }}
          onUpgradeToVideo={async () => {
            const upgradedStream = await p2pManager.upgradeCallToVideo();
            if (upgradedStream) {
              setActiveCall((prev) =>
                prev ? { ...prev, type: 'video', localStream: upgradedStream } : prev
              );
            }
          }}
          onAddParticipant={(targetNrp) => {
            p2pManager.unlockAudioPlaybackNow();
            return p2pManager.addParticipantToCall(targetNrp);
          }}
          onEndCall={handleEndActiveCall}
        />
      )}

      {/* Main Container Layout */}
      <div className="flex-1 min-h-0 flex flex-col w-full max-w-md md:max-w-2xl lg:max-w-3xl mx-auto shadow-2xl overflow-hidden relative border-x border-gray-200 dark:border-[#222D34] h-full">
        {activeChatId && activeChat ? (
          <ChatRoom
            chat={activeChat}
            messages={activeMessages}
            currentUser={currentUser}
            isPeerOnline={
              effectiveOnlinePeers[activeChat.id] ??
              mergedContacts.find((c) => c.id === activeChat.id)?.isOnline ??
              activeChat.isOnline ??
              false
            }
            isPeerTyping={typingPeers[activeChat.id] || false}
            darkMode={darkMode}
            openInfoInitially={openChatInfoInitially}
            activeGroupCall={activeChat.isGroup ? activeGroupCalls[activeChat.id] || null : null}
            onJoinGroupCall={(gid, gName, cType) => {
              void handleStartCall(gid, gName, cType);
            }}
            onDismissGroupCallBanner={() => {
              setActiveGroupCalls((prev) => {
                const copy = { ...prev };
                delete copy[activeChat.id];
                return copy;
              });
            }}
            forwardTargets={[
              ...chats.filter((c) => c.id !== activeChat.id),
              ...mergedContacts
                .filter((ct) => ct.id !== activeChat.id && !chats.some((c) => c.id === ct.id))
                .map((ct) => ({
                  id: ct.id,
                  isGroup: false,
                  name: ct.name,
                  rank: ct.rank,
                  unit: ct.unit,
                  avatar: ct.avatar,
                  lastMessage: '',
                  unreadCount: 0,
                  isOnline: ct.isOnline,
                })),
            ]}
            onBack={() => {
              setActiveChatId(null);
              setOpenChatInfoInitially(false);
            }}
            onSendMessage={handleSendMessage}
            onRetryMessage={handleRetryMessage}
            onSendFile={handleSendAttachmentFile}
            onTypingChange={(isTyping, mode = 'typing') => {
              if (!activeChat.isGroup) {
                p2pManager.sendTypingStatus(activeChat.id, isTyping, mode);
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
            onTogglePinMessage={(msgId) => {
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: (prev[activeChatId] || []).map((m) =>
                  m.id === msgId ? { ...m, isPinned: !m.isPinned } : m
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
                      lastMessage: buildPreviewLabel(latest),
                      lastMessageTime: latest.timestamp,
                      lastSenderId:
                        latest.senderId === 'ME' || latest.senderId === currentUser.id
                          ? 'ME'
                          : latest.senderId,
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
            onDeleteMessageForEveryone={(msgId) => {
              setMessagesMap((prev) => {
                const updatedList = (prev[activeChatId] || []).map((m) =>
                  m.id === msgId
                    ? { ...m, isDeleted: true, text: 'Pesan ini telah dihapus', mediaUrl: undefined }
                    : m
                );
                const latest = updatedList[updatedList.length - 1];
                if (latest && latest.id === msgId) {
                  setChats((prevChats) =>
                    prevChats.map((c) =>
                      c.id === activeChatId
                        ? { ...c, lastMessage: 'Pesan ini telah dihapus', lastMessageType: 'text' }
                        : c
                    )
                  );
                }
                return { ...prev, [activeChatId]: updatedList };
              });
              if (!activeChat.isGroup) {
                p2pManager.sendDeleteMessage(activeChatId, msgId);
              }
            }}
            onEditMessage={(msgId, newText) => {
              setMessagesMap((prev) => {
                const updatedList = (prev[activeChatId] || []).map((m) =>
                  m.id === msgId ? { ...m, text: newText, isEdited: true } : m
                );
                const latest = updatedList[updatedList.length - 1];
                if (latest && latest.id === msgId) {
                  setChats((prevChats) =>
                    prevChats.map((c) =>
                      c.id === activeChatId ? { ...c, lastMessage: newText } : c
                    )
                  );
                }
                return { ...prev, [activeChatId]: updatedList };
              });
              if (!activeChat.isGroup) {
                void p2pManager.sendEditMessage(activeChatId, msgId, newText);
              }
            }}
            onForwardMessage={handleForwardMessage}
            onSetDisappearing={(seconds) => {
              setChats((prev) =>
                prev.map((c) =>
                  c.id === activeChatId ? { ...c, disappearingSeconds: seconds } : c
                )
              );
              if (!activeChat.isGroup) {
                p2pManager.sendDisappearingSetting(activeChatId, seconds);
              }
            }}
            onAddReaction={(msgId, emoji) => {
              setMessagesMap((prev) => ({
                ...prev,
                [activeChatId]: (prev[activeChatId] || []).map((m) => {
                  if (m.id !== msgId) return m;
                  const existing = m.reactions || [];
                  const same = existing.some(
                    (r) => r.userId === currentUser.id && r.emoji === emoji
                  );
                  const filtered = existing.filter((r) => r.userId !== currentUser.id);
                  return {
                    ...m,
                    reactions: same
                      ? filtered
                      : [...filtered, { emoji, userId: currentUser.id, userName: currentUser.name }],
                  };
                }),
              }));
              if (!activeChat.isGroup) {
                p2pManager.sendReaction(activeChatId, msgId, emoji);
              }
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
            onRenameGroup={handleRenameGroup}
            onEditContact={handleEditContact}
          />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col h-full overflow-hidden">
            <Header
              darkMode={darkMode}
              connectionStatus={connectionStatus}
              autoDimStandbyEnabled={privacySettings.autoDimStandbyEnabled ?? true}
              onToggleAutoDimStandby={handleToggleAutoDimStandby}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onResetConnection={() => {
                void p2pManager.resetConnection();
                void p2pManager.syncPendingMessages(true);
                void syncContactsRef.current(true);
                void syncGroupsRef.current();
              }}
              onOpenNewGroup={() => {
                setNewChatInitialMode('group');
                setShowNewChat(true);
              }}
              onOpenLinkedDevices={() => setShowLinkedDevices(true)}
              onOpenStarred={() => setShowStarred(true)}
              onOpenSettings={() => setShowSettings(true)}
              onOpenStatus={() => setShowStatusModal(true)}
              onLogout={() => setShowLogoutConfirmFromHeader(true)}
              hasUnreadStatus={hasUnreadStatus}
            />

            <div className="flex-1 min-h-0 overflow-hidden">
              {activeTab === 'chats' && (
                <ChatListTab
                  chats={chats}
                  contacts={mergedContacts}
                  activeChatId={activeChatId}
                  externalSearchQuery={searchQuery}
                  typingPeers={typingPeers}
                  onlinePeers={effectiveOnlinePeers}
                  onSelectChat={(cid) => handleOpenChat(cid, false)}
                  onPreviewProfile={(target) => setProfilePreviewTarget(target)}
                  onOpenNewChat={() => {
                    setNewChatInitialMode('menu');
                    setShowNewChat(true);
                  }}
                  onPinChat={(chatId) =>
                    setChats((prev) =>
                      prev.map((c) => (c.id === chatId ? { ...c, isPinned: !c.isPinned } : c))
                    )
                  }
                  onArchiveChat={(chatId) =>
                    setChats((prev) =>
                      prev.map((c) => (c.id === chatId ? { ...c, isArchived: !c.isArchived } : c))
                    )
                  }
                  onMuteChat={(chatId) =>
                    setChats((prev) =>
                      prev.map((c) => (c.id === chatId ? { ...c, isMuted: !c.isMuted } : c))
                    )
                  }
                  onFavoriteChat={(chatId) =>
                    setChats((prev) =>
                      prev.map((c) => (c.id === chatId ? { ...c, isFavorite: !c.isFavorite } : c))
                    )
                  }
                  onMarkChatRead={markChatAsRead}
                  onDeleteChat={(chatId) => {
                    setChats((prev) => prev.filter((c) => c.id !== chatId));
                    setMessagesMap((prev) => {
                      const copy = { ...prev };
                      delete copy[chatId];
                      return copy;
                    });
                  }}
                  darkMode={darkMode}
                />
              )}

              {activeTab === 'calls' && (
                <CallsTab
                  calls={calls}
                  contacts={mergedContacts}
                  externalSearchQuery={searchQuery}
                  darkMode={darkMode}
                  onStartCall={handleStartCall}
                  onPreviewProfile={(target) => setProfilePreviewTarget(target)}
                  onOpenChat={(peerId, name) => {
                    const existingContact = mergedContacts.find((c) => c.id === peerId);
                    if (existingContact) {
                      handleStartChat(existingContact);
                    } else {
                      handleStartChat({
                        id: peerId,
                        nrp: peerId,
                        name: name || `Prajurit (${peerId})`,
                        rank: 'Prajurit AU',
                        unit: 'TNI AU',
                        avatar: '',
                        statusText: '',
                        isOnline: Boolean(effectiveOnlinePeers[peerId]),
                      });
                    }
                  }}
                  onOpenNewCall={() => {
                    setNewChatInitialMode('menu');
                    setShowNewChat(true);
                  }}
                  onClearCalls={() => setCalls([])}
                />
              )}

              {activeTab === 'contacts' && (
                <ContactsTab
                  contacts={mergedContacts}
                  chats={chats}
                  onlinePeers={effectiveOnlinePeers}
                  registeredTokens={registeredTokens}
                  externalSearchQuery={searchQuery}
                  darkMode={darkMode}
                  onSelectContactChat={handleStartChat}
                  onStartCall={handleStartCall}
                  onPreviewProfile={(target) => setProfilePreviewTarget(target)}
                  onOpenNewChatMode={(mode) => {
                    setNewChatInitialMode(mode);
                    setShowNewChat(true);
                  }}
                />
              )}
            </div>

            <Tabs
              activeTab={activeTab}
              onChangeTab={(tab) => {
                setActiveTab(tab);
                if (tab === 'contacts') {
                  void syncContactsRef.current(true);
                  void supabaseSignaling.fetchDeviceTokensSummary().then((rows) => {
                    if (rows.length === 0) return;
                    const map: Record<string, number> = {};
                    for (const r of rows) {
                      if (r.nrp) map[r.nrp] = r.updated_at || 0;
                    }
                    setRegisteredTokens(map);
                  });
                }
              }}
              unreadChatsCount={unreadChatsCount}
              missedCallsCount={missedCallsCount}
              contactsCount={mergedContacts.length}
              darkMode={darkMode}
            />
          </div>
        )}
      </div>

      {/* Status / Pembaruan Overlay Modal */}
      {showStatusModal && (
        <div className="fixed inset-0 z-50 flex justify-center bg-black/70">
          <div className="w-full max-w-md md:max-w-2xl lg:max-w-3xl h-full overflow-hidden shadow-2xl">
            <StatusTab
              statuses={statuses}
              currentUser={currentUser}
              darkMode={darkMode}
              onAddStatus={(st) => {
                setStatuses((prev) => [st, ...prev]);
                p2pManager.broadcastStatus(
                  st,
                  contactsRef.current.map((c) => c.id)
                );
              }}
              onMarkViewed={(id) =>
                setStatuses((prev) => prev.map((s) => (s.id === id ? { ...s, viewed: true } : s)))
              }
              onDeleteStatus={(id) => setStatuses((prev) => prev.filter((s) => s.id !== id))}
              onClose={() => setShowStatusModal(false)}
            />
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          currentUser={currentUser}
          darkMode={darkMode}
          privacySettings={privacySettings}
          onUpdatePrivacy={setPrivacySettings}
          onToggleDarkMode={() => setDarkMode(!darkMode)}
          onUpdateProfile={handleUpdateProfile}
          onLogout={handleLogout}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* WhatsApp-style Profile Preview Popup */}
      {profilePreviewTarget && (
        <ProfilePreviewModal
          target={profilePreviewTarget}
          darkMode={darkMode}
          onClose={() => setProfilePreviewTarget(null)}
          onOpenChat={(target) => {
            if (target.isGroup) {
              handleOpenChat(target.id, false);
            } else {
              const existing = mergedContacts.find((c) => c.id === target.id);
              if (existing) {
                handleStartChat(existing);
              } else {
                handleStartChat({
                  id: target.id,
                  nrp: target.nrp || target.id,
                  name: target.name,
                  rank: target.rank || 'Prajurit AU',
                  unit: target.unit || 'TNI AU',
                  avatar: target.avatar || '',
                  statusText: '',
                  isOnline: Boolean(target.isOnline),
                });
              }
            }
          }}
          onVoiceCall={(target) => {
            void handleStartCall(target.id, target.name, 'voice');
          }}
          onVideoCall={(target) => {
            void handleStartCall(target.id, target.name, 'video');
          }}
          onOpenInfo={(target) => {
            if (target.isGroup) {
              handleOpenChat(target.id, true);
            } else {
              const existingChat = chatsRef.current.find((c) => c.id === target.id);
              if (!existingChat) {
                setChats((prev) => [
                  {
                    id: target.id,
                    isGroup: false,
                    name: target.name,
                    rank: target.rank || 'Prajurit AU',
                    unit: target.unit || 'TNI AU',
                    avatar: target.avatar || '',
                    lastMessage: 'Obrolan P2P Terenkripsi',
                    lastMessageTime: Date.now(),
                    unreadCount: 0,
                    isOnline: Boolean(target.isOnline),
                  },
                  ...prev,
                ]);
              }
              handleOpenChat(target.id, true);
            }
          }}
        />
      )}

      {/* Logout Confirmation from Header 3-dots menu */}
      {showLogoutConfirmFromHeader && (
        <div
          onClick={() => setShowLogoutConfirmFromHeader(false)}
          className="fixed inset-0 z-[110] bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl border ${
              darkMode
                ? 'bg-[#202C33] border-[#374248] text-[#E9EDEF]'
                : 'bg-white border-gray-200 text-[#111B21]'
            }`}
          >
            <h3 className="text-base font-bold text-red-400 mb-2">Keluar dari akun NRP ini?</h3>
            <p className="text-xs text-gray-400 mb-5 leading-relaxed">
              Sesi aktif untuk NRP{' '}
              <span className="font-mono font-bold text-gray-200">{currentUser.id}</span> akan
              ditutup dan Anda akan kembali ke halaman login NRP.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowLogoutConfirmFromHeader(false)}
                className="flex-1 py-2.5 rounded-xl bg-gray-600 hover:bg-gray-500 text-white text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold cursor-pointer"
              >
                Ya, Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App APK Update Checker Modal */}
      {availableUpdate && (
        <div
          onClick={() => setAvailableUpdate(null)}
          className="fixed inset-0 z-[115] bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl border ${
              darkMode
                ? 'bg-[#202C33] border-[#374248] text-[#E9EDEF]'
                : 'bg-white border-gray-200 text-[#111B21]'
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-[#00A884]">Pembaruan Tersedia</h3>
              <button
                type="button"
                onClick={() => setAvailableUpdate(null)}
                className="p-1 rounded-full hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-gray-300 leading-relaxed mb-4">
              Versi terbaru WhatsappAU{' '}
              <span className="font-mono font-bold text-[#25D366]">
                v{availableUpdate.latest_version}
              </span>{' '}
              sudah tersedia untuk diunduh dan dipasang.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setAvailableUpdate(null)}
                className="flex-1 py-2.5 rounded-xl bg-gray-600 hover:bg-gray-500 text-white text-xs font-bold cursor-pointer"
              >
                Nanti
              </button>
              <a
                href={availableUpdate.download_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Pembaruan</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {showNewChat && (
        <NewChatModal
          contacts={mergedContacts}
          darkMode={darkMode}
          initialMode={newChatInitialMode}
          onStartChat={handleStartChat}
          onAddContact={handleAddContact}
          onCreateGroup={handleCreateGroup}
          onRefreshContacts={handleRefreshContacts}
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

      {onlineToast && (
        <div
          onClick={() => setOnlineToast(null)}
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[110] px-4 py-2 rounded-full bg-[#182229]/95 text-[#E9EDEF] text-xs font-medium shadow-xl border border-[#25D366]/40 flex items-center gap-2 cursor-pointer"
        >
          <span className="w-2 h-2 rounded-full bg-[#25D366]" />
          <span>{onlineToast}</span>
        </div>
      )}

      {supabaseErrorToast && (
        <div
          role="alert"
          onClick={() => setSupabaseErrorToast(null)}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[120] max-w-[92vw] px-4 py-2.5 rounded-xl bg-red-600/95 text-white text-xs font-medium shadow-2xl border border-red-400/50 cursor-pointer flex items-center gap-2"
        >
          <span className="break-words">{supabaseErrorToast}</span>
        </div>
      )}
    </div>
  );
}
