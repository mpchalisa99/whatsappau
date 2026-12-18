import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  getDocs,
  getDocFromServer,
  query,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  Timestamp,
  Unsubscribe,
  DocumentReference,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import masterNrp from '../data/masterNrp.json';
import { UserProfile, Message, CallAction, StatusStory, CallParticipant } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  encryptBinaryChunk,
  decryptBinaryChunk,
  base64ToUint8,
  normalizeNrp,
} from './crypto';
import { saveFileToLocalDb, getFileObjectUrlFromLocalDb } from './fileStorage';
import { soundManager } from './audio';
import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import {
  LIVEKIT_URL,
  applyLiveKitSubscriptionQuality,
  createLiveKitGroupRoom,
  createLiveKitRoomToken,
  getGroupVideoCaptureOptions,
} from './livekitGroup';

const MASTER_NRP_MAP = masterNrp as Record<string, string>;

// Initialize Firebase App & Firestore using explicit firestoreDatabaseId
const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(firebaseApp);

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
let anonymousAuthPromise: Promise<boolean> | null = null;
async function ensureSilentAnonymousAuth(): Promise<boolean> {
  if (auth.currentUser) return true;
  if (!anonymousAuthPromise) {
    anonymousAuthPromise = signInAnonymously(auth)
      .then(() => true)
      .catch((error) => {
        console.warn('Silent anonymous auth warning:', error);
        return false;
      })
      .finally(() => {
        anonymousAuthPromise = null;
      });
  }
  return anonymousAuthPromise;
}
void ensureSilentAnonymousAuth();
void testConnection();

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:free.expressturn.com:3478' },
  {
    urls: 'turn:free.expressturn.com:3478',
    username: '000000002112639321',
    credential: 'jz4e3VoO6O/htql5ufg7yHTaU/g=',
  },
  {
    urls: 'turn:free.expressturn.com:3478?transport=tcp',
    username: '000000002112639321',
    credential: 'jz4e3VoO6O/htql5ufg7yHTaU/g=',
  },
  {
    urls: 'turn:relay1.expressturn.com:3478',
    username: '000000002112639321',
    credential: 'jz4e3VoO6O/htql5ufg7yHTaU/g=',
  },
  {
    urls: 'turn:relay1.expressturn.com:3478?transport=tcp',
    username: '000000002112639321',
    credential: 'jz4e3VoO6O/htql5ufg7yHTaU/g=',
  },
];

export const FCM_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwBHp8hj6wsMyY_g4Bk7WdT-py7RuygQRb165J6fODN3ORYhaiIsR4WO_-tGe8fVn_X/exec';

const RECONNECT_DELAY_MS = 1500;
const REMOTE_AUDIO_ELEMENT_ID = 'waau-remote-audio';

export { normalizeNrp };

export function formatPeerId(nrp: string): string {
  const clean = normalizeNrp(nrp);
  return `wau-nrp-${clean}`;
}

interface OutboxItem {
  peerNrp: string;
  packet: any;
  createdAt: number;
  attempts: number;
}

interface PendingAckItem {
  peerNrp: string;
  packet: any;
  sentAt: number;
  attempts: number;
}

interface IncomingFirestoreCallState {
  callId: string;
  roomId?: string;
  mode?: 'webrtc' | 'livekit';
  livekitRoomName?: string;
  participants?: string[];
  callerNrp: string;
  callerName: string;
  callerRank: string;
  callerAvatar: string;
  callType: 'voice' | 'video';
  offer: { type: RTCSdpType; sdp: string };
  callerIce?: Array<{ candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }>;
}

interface MeshPeerSession {
  peerNrp: string;
  peerName: string;
  rank: string;
  avatar: string;
  callId: string;
  roomId: string;
  pairId: string;
  docRef: DocumentReference;
  docPath: string;
  role: 'caller' | 'callee';
  pc: RTCPeerConnection;
  remoteStream: MediaStream | null;
  status: 'calling' | 'ringing' | 'connecting' | 'connected';
  callUnsub: Unsubscribe | null;
  candUnsub: Unsubscribe | null;
  statsInterval: any;
  iceRestartTimer: any;
  callDocCreated: boolean;
  isRemoteDescReady: boolean;
  isSettingRemoteDesc: boolean;
  hasRun5sIceRestart: boolean;
  lastAppliedRemoteSdp: string;
  lastSentLocalOfferSdp: string;
  lastSentLocalAnswerSdp: string;
  localIceArrayCount: number;
  bufferedLocalIceCandidates: Array<{
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
  }>;
  pendingRemoteIceCandidates: RTCIceCandidateInit[];
  processedCandidateIds: Set<string>;
  processedCandidateKeys: Set<string>;
}

export class P2PManager {
  private peerRef: { current: Peer | null } = { current: null };
  private isConnectingRef: { current: boolean } = { current: false };

  private myNrp: string = '';
  private myProfile: UserProfile | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private connCreatedAt: WeakMap<DataConnection, number> = new WeakMap();
  private processedMsgIds: Set<string> = new Set();
  private processedFirestoreDocIds: Set<string> = new Set();
  private outboxQueue: OutboxItem[] = [];
  private pendingAckMap: Map<string, PendingAckItem> = new Map();
  private outboxRetryInterval: any = null;

  public activeCall: MediaConnection | null = null;
  public localStream: MediaStream | null = null;
  public remoteStream: MediaStream | null = null;
  public remoteStreamsByNrp: Record<string, MediaStream> = {};
  private pendingAnswerStream: MediaStream | null = null;
  private cachedFcmToken: string = '';
  private isCallConnected: boolean = false;
  private isMediaActuallyConnected: boolean = false;
  private hasPeerSignaledCall: boolean = false;
  private isEndingCall: boolean = false;
  private activeCallPeerNrp: string = '';
  private callAnsweredAt: number = 0;
  private iceRestartTried: boolean = false;
  private callRetryTimers: any[] = [];
  private callMonitorInterval: any = null;
  private iceDisconnectedTimer: any = null;

  // Firestore Real-time WebRTC & Chat Signaling State
  private isFirestoreSignalingActive: boolean = false;
  private firestoreOnlinePeers: Map<string, boolean> = new Map();
  private firestoreMessagesUnsub: Unsubscribe | null = null;
  private firestoreIncomingCallsUnsub: Unsubscribe | null = null;
  private firestoreActiveCallUnsub: Unsubscribe | null = null;
  private firestoreCandidatesUnsub: Unsubscribe | null = null;
  private firestorePc: RTCPeerConnection | null = null;
  private activeFirestoreCallId: string = '';
  private activeFirestoreCallType: 'voice' | 'video' = 'voice';
  private firestoreCallRole: 'caller' | 'callee' | null = null;
  private incomingFirestoreCall: IncomingFirestoreCallState | null = null;
  private callDocCreated: boolean = false;
  private bufferedLocalIceCandidates: Array<{
    candidate: string;
    sdpMid: string | null;
    sdpMLineIndex: number | null;
  }> = [];
  private pendingRemoteIceCandidates: RTCIceCandidateInit[] = [];
  private processedCandidateIds: Set<string> = new Set();
  private processedCandidateKeys: Set<string> = new Set();
  private endedFirestoreCallIds: Set<string> = new Set();
  private lastAppliedRemoteSdp: string = '';
  private lastSentLocalOfferSdp: string = '';
  private lastSentLocalAnswerSdp: string = '';
  private isRemoteDescReady: boolean = false;
  private isSettingRemoteDesc: boolean = false;
  private firestoreConnectWatchdogTimer: any = null;
  private firestoreIceRestartTimer: any = null;
  private firestoreStatsMonitorInterval: any = null;
  private hasAlertedCallTimeout: boolean = false;
  private hasRun5sIceRestart: boolean = false;
  private localIceSentCount: number = 0;
  private localIceArrayCount: number = 0;
  private remoteIceReceivedCount: number = 0;
  private hasLocalRelayCandidate: boolean = false;
  private hasRemoteRelayCandidate: boolean = false;
  private lastIceError: string = '';

  // Automatic Registered NRP Directory (users + device_tokens + waau_profiles)
  private directoryUsersUnsub: Unsubscribe | null = null;
  private directoryTokensUnsub: Unsubscribe | null = null;
  private directoryProfilesUnsub: Unsubscribe | null = null;
  private rawUsersDocs: Map<string, any> = new Map();
  private rawTokensDocs: Map<string, any> = new Map();
  private rawProfilesDocs: Map<string, any> = new Map();
  private mergedDirectoryPeers: UserProfile[] = [];

  // Multi-Peer Mesh Group Call State (up to 8 total participants)
  private activeRoomId: string = '';
  private roomParticipants: string[] = [];
  private extraMeshPeers: Map<string, MeshPeerSession> = new Map();
  private pendingMeshPeerInits: Set<string> = new Set();
  private queuedMeshInvites: Map<string, { callId: string; data: any }> = new Map();
  private roomPeersUnsub: Unsubscribe | null = null;
  private listenedRoomPeersId: string = '';
  private primaryPeerCallStatus: 'calling' | 'ringing' | 'connecting' | 'connected' = 'calling';
  private hasAppliedGroupVideoConstraint: boolean = false;

  // LiveKit Cloud SFU Group Call State (3-8 participants)
  private livekitRoom: Room | null = null;
  private livekitRoomName: string = '';
  private isJoiningLiveKit: boolean = false;
  private livekitError: string = '';
  private livekitStage: string = '';
  private livekitHadRemoteParticipant: boolean = false;
  private livekitRemoteAudioEls: Map<string, HTMLMediaElement> = new Map();
  private livekitVideoTracksByNrp: Record<string, any> = {};
  private livekitLocalVideoTrack: any = null;
  private livekitInvitedCalls: Array<{ callId: string; targetNrp: string }> = [];
  private livekitDesiredMicEnabled: boolean = true;
  private livekitDesiredCamEnabled: boolean = false;
  private livekitFacingMode: 'user' | 'environment' = 'user';

  // Background KeepAlive (AudioContext micro-oscillator + Web Lock)
  private bgAudioCtx: AudioContext | null = null;
  private bgOscillator: OscillatorNode | null = null;
  private bgGainNode: GainNode | null = null;
  private bgLockActive: boolean = false;
  private bgLockRelease: (() => void) | null = null;

  private rejectedCallers: Map<string, number> = new Map();
  private showOnlinePresence: boolean = true;
  private pendingOpenTasks: Array<() => void> = [];
  private chatFallbackTimers: Map<string, any> = new Map();

  private onMessageCallback?: (nrp: string, message: Message) => void;
  private onFileChunkUpdateCallback?: (
    nrp: string,
    msgId: string,
    fileId: string,
    progress: number,
    resolvedUrl?: string
  ) => void;
  private inProgressChunkDownloads: Map<string, Promise<void>> = new Map();
  private onMessageStatusCallback?: (
    nrp: string,
    msgId: string,
    status: 'sent' | 'delivered' | 'read'
  ) => void;
  private onMessageEditedCallback?: (nrp: string, msgId: string, newText: string) => void;
  private onMessageDeletedCallback?: (nrp: string, msgId: string) => void;
  private onMessageReactionCallback?: (
    nrp: string,
    msgId: string,
    emoji: string,
    userId: string,
    userName: string
  ) => void;
  private onTypingStatusCallback?: (
    nrp: string,
    isTyping: boolean,
    mode?: 'typing' | 'recording'
  ) => void;
  private onPeerPresenceCallback?: (nrp: string, isOnline: boolean) => void;
  private onDisappearingChangedCallback?: (nrp: string, seconds: number) => void;
  private onStatusReceivedCallback?: (status: StatusStory) => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onDirectoryUpdatedCallback?: (peers: UserProfile[]) => void;
  private onConnectionStatusCallback?: (
    status: 'connected' | 'connecting' | 'disconnected'
  ) => void;
  private onIncomingCallCallback?: (
    call: MediaConnection,
    callerNrp: string,
    isVideo: boolean
  ) => void;
  private onFcmIncomingWakeCallback?: (
    callerNrp: string,
    callerName: string,
    isVideo: boolean
  ) => void;
  private onCallSignalCallback?: (peerNrp: string, action: CallAction) => void;
  private onRemoteStreamCallback?: (remoteStream: MediaStream) => void;
  private onRemoteStreamsChangedCallback?: (streams: Record<string, MediaStream>) => void;
  private onLocalStreamUpdatedCallback?: (localStream: MediaStream) => void;
  private onCallMediaConnectedCallback?: (peerNrp: string) => void;
  private onCallTypeChangedCallback?: (callType: 'voice' | 'video') => void;
  private onCallPeersChangedCallback?: (peers: CallParticipant[]) => void;
  private onLiveKitStatusChangedCallback?: (status: {
    active: boolean;
    connected: boolean;
    connecting: boolean;
    stage: string;
    error: string;
    participantCount: number;
    roomName: string;
  }) => void;

  private retryTimer: any = null;
  private connectGuardTimer: any = null;
  private heartbeatInterval: any = null;
  private peerReconnectAttempts: number = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      this.ensureRemoteAudioElement();

      const handleFirstGesture = () => {
        this.unlockSilentAudioLoop();
        this.resumeRemoteAudioPlayback();
      };
      window.addEventListener('touchstart', handleFirstGesture, { passive: true });
      window.addEventListener('click', handleFirstGesture, { passive: true });

      window.addEventListener('online', () => {
        console.log('Network online detected -> ensuring signaling & ICE recovery');
        if (!this.activeCall && !this.firestorePc) {
          this.destroyAndScheduleReconnect(400);
        } else {
          this.ensureConnected();
          this.restartActiveCallAndConnectionsIce();
        }
        if (this.myNrp) {
          void ensureSilentAnonymousAuth().then(() => {
            this.startFirestoreListeners();
            void this.syncMyProfileToFirestore(true);
          });
        }
      });

      window.addEventListener('offline', () => {
        console.log('Network offline detected');
        this.clearReconnectTimers();
        this.isConnectingRef.current = false;
        this.onConnectionStatusCallback?.('disconnected');
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.unlockSilentAudioLoop();
          this.sendActiveSocketHeartbeat();
        } else if (document.visibilityState === 'visible') {
          if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
            this.bgAudioCtx.resume().catch(() => {});
          }
          const peer = this.peerRef.current;
          if (peer && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch (e) {}
          }
          this.ensureConnected();
          this.restartActiveCallAndConnectionsIce();
          this.flushOutboxQueue();
          this.resumeRemoteAudioPlayback();
          if (this.myNrp) {
            void this.syncMyProfileToFirestore(true);
          }
        }
      });

      window.addEventListener('native-keepalive-pulse', () => {
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        } else if (!this.bgAudioCtx) {
          this.unlockSilentAudioLoop();
        }
        this.sendActiveSocketHeartbeat();
      });

      const handleWakeReconnect = () => {
        console.log('native wake reconnect received -> recovering Firestore, PeerJS & WebRTC ICE');
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        const peer = this.peerRef.current;
        if (peer && !peer.destroyed && peer.disconnected) {
          try {
            peer.reconnect();
          } catch (e) {}
        }
        this.ensureConnected();
        this.restartActiveCallAndConnectionsIce();
        this.flushOutboxQueue();
        this.resumeRemoteAudioPlayback();
        if (this.myNrp) {
          void ensureSilentAnonymousAuth().then(() => {
            this.startFirestoreListeners();
            void this.syncMyProfileToFirestore(true);
          });
        }
      };

      window.addEventListener('native-wake-reconnect', handleWakeReconnect);
      window.addEventListener('waau-silent-wakeup', handleWakeReconnect);

      window.addEventListener('native-fcm-token', (e: any) => {
        const rawToken = typeof e?.detail === 'string' ? e.detail : e?.detail?.token;
        if (rawToken && typeof rawToken === 'string' && rawToken.trim()) {
          const token = rawToken.trim();
          this.cachedFcmToken = token;
          try {
            localStorage.setItem('wau_fcm_token', token);
          } catch (err) {}
          if (this.myNrp) {
            void this.registerFcmToken(token);
          }
        }
      });

      const handleNativeIncomingCall = (e: any) => {
        let detail = e?.detail;
        if (typeof detail === 'string') {
          try {
            detail = JSON.parse(detail);
          } catch (err) {}
        }
        const callerNrp = normalizeNrp(detail?.callerNrp || detail?.fromNrp || '');
        const callerName =
          detail?.callerName ||
          detail?.name ||
          (callerNrp ? `Prajurit (${callerNrp})` : 'Panggilan Masuk');
        const isVideo = detail?.callType === 'video' || detail?.isVideo === true;
        const callType = isVideo ? 'video' : 'audio';
        const holdRing = detail?.holdRing === true;

        if (callerNrp && this.isCallerRecentlyRejected(callerNrp)) {
          return;
        }
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        this.ensureConnected();
        if (this.myNrp) {
          this.startFirestoreListeners();
        }

        if (callerNrp && !this.activeCall && !this.firestorePc && !this.pendingAnswerStream) {
          this.onFcmIncomingWakeCallback?.(callerNrp, callerName, isVideo);
        }

        this.waitForPeerOpenAndNotifyReady(callerName, callerNrp, callType, holdRing, () => {
          // Bridge onCallSystemReady notified once signaling is ready
        });
      };

      window.addEventListener('native-fcm-incoming-call', handleNativeIncomingCall);
      window.addEventListener('native-incoming-call', handleNativeIncomingCall);
    }
  }

  private ensureRemoteAudioElement(): HTMLAudioElement | null {
    if (typeof document === 'undefined' || !document.body) return null;
    let audioEl = document.getElementById(REMOTE_AUDIO_ELEMENT_ID) as HTMLAudioElement | null;
    if (!audioEl) {
      audioEl = document.createElement('audio');
      audioEl.id = REMOTE_AUDIO_ELEMENT_ID;
      audioEl.autoplay = true;
      audioEl.setAttribute('autoplay', '');
      audioEl.setAttribute('playsinline', '');
      (audioEl as any).playsInline = true;
      audioEl.volume = 1.0;
      audioEl.muted = false;
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
    }
    return audioEl;
  }

  private attachStreamToRemoteAudioElement(stream: MediaStream | null, callType: 'voice' | 'video') {
    const isGroupGridVideo =
      callType === 'video' && this.getActiveCallParticipantNrps().length > 2;
    const audioEl = this.ensureRemoteAudioElement();
    if (audioEl) {
      if (!stream) {
        try {
          audioEl.pause();
        } catch (e) {}
        audioEl.srcObject = null;
      } else {
        if (audioEl.srcObject !== stream) {
          audioEl.srcObject = stream;
        }
        audioEl.volume = 1.0;
        // Group video tiles play peer audio directly via PeerMediaTile <video> (muted=false)
        audioEl.muted = isGroupGridVideo;
        (audioEl as any).playsInline = true;
        audioEl.setAttribute('autoplay', '');
        audioEl.setAttribute('playsinline', '');
        if (!isGroupGridVideo) {
          audioEl.play().catch(console.error);
        }
      }
    }

    if (typeof document !== 'undefined') {
      const videoElements = document.querySelectorAll('video[data-waau-call-media="true"]');
      videoElements.forEach((el) => {
        const videoEl = el as HTMLVideoElement;
        if (!stream) {
          try {
            videoEl.pause();
          } catch (e) {}
          videoEl.srcObject = null;
          return;
        }
        if (videoEl.srcObject !== stream) {
          videoEl.srcObject = stream;
        }
        videoEl.poster =
          'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        videoEl.controls = false;
        videoEl.muted = false;
        videoEl.volume = 1.0;
        videoEl.playsInline = true;
        videoEl.play().catch(console.error);
      });
    }
  }

  public resumeRemoteAudioPlayback() {
    if (typeof document === 'undefined') return;
    const isGroupGridVideo =
      this.activeFirestoreCallType === 'video' && this.getActiveCallParticipantNrps().length > 2;
    const audioEl = document.getElementById(REMOTE_AUDIO_ELEMENT_ID) as HTMLAudioElement | null;
    if (audioEl && (audioEl.srcObject || this.remoteStream)) {
      if (!audioEl.srcObject && this.remoteStream) {
        audioEl.srcObject = this.remoteStream;
      }
      audioEl.volume = 1.0;
      audioEl.muted = isGroupGridVideo;
      (audioEl as any).playsInline = true;
      if (!isGroupGridVideo) {
        audioEl.play().catch(() => {});
      }
    }
    this.extraMeshPeers.forEach((sess, peerNrp) => {
      if (sess.remoteStream) {
        this.attachMeshPeerAudioElement(peerNrp, sess.remoteStream);
      }
    });
    this.livekitRemoteAudioEls.forEach((lkAudioEl) => {
      lkAudioEl.muted = false;
      lkAudioEl.volume = 1.0;
      (lkAudioEl as any).playsInline = true;
      lkAudioEl.play().catch(() => {});
    });
    const mediaEls = document.querySelectorAll(
      'video[data-waau-call-media="true"], video[data-peer-nrp]'
    );
    mediaEls.forEach((el) => {
      const videoEl = el as HTMLVideoElement;
      if (!videoEl.srcObject) return;
      videoEl.playsInline = true;
      videoEl.muted = false;
      videoEl.volume = 1.0;
      videoEl.play().catch(() => {});
    });
  }

  public markCallerRejected(callerNrp: string) {
    const clean = normalizeNrp(callerNrp);
    if (clean) {
      this.rejectedCallers.set(clean, Date.now());
    }
  }

  public isCallerRecentlyRejected(callerNrp: string): boolean {
    const clean = normalizeNrp(callerNrp);
    if (!clean) return false;
    const ts = this.rejectedCallers.get(clean);
    if (!ts) return false;
    if (Date.now() - ts > 25000) {
      this.rejectedCallers.delete(clean);
      return false;
    }
    return true;
  }

  public setShowOnlinePresence(showOnline: boolean) {
    this.showOnlinePresence = showOnline;
    if (this.myNrp && this.myProfile) {
      void this.syncMyProfileToFirestore(true);
    }
    if (!showOnline && this.myProfile) {
      this.connections.forEach((conn) => {
        if (this.isDataConnHealthy(conn)) {
          try {
            conn.send({
              type: 'WAU_PRESENCE_PRIVACY',
              fromNrp: this.myNrp,
              showOnline: false,
            });
          } catch (e) {}
        }
      });
    } else if (showOnline && this.myProfile) {
      this.updateLocalProfile(this.myProfile);
    }
  }

  public waitForPeerOpenAndNotifyReady(
    callerName: string,
    callerNrp: string,
    callType: string,
    holdRing: boolean,
    onReadyToRing: () => void
  ) {
    const peer = this.peerRef.current;
    const triggerReady = () => {
      try {
        const bridge = (window as any).AndroidBridge;
        if (bridge && typeof bridge.onCallSystemReady === 'function') {
          bridge.onCallSystemReady(callerName, callerNrp, callType);
        } else if (bridge && typeof bridge.onIncomingCallNative === 'function') {
          bridge.onIncomingCallNative(callerName, callerNrp, callType);
        } else if (bridge && typeof bridge.onIncomingCall === 'function') {
          bridge.onIncomingCall(callerName, callerNrp);
        }
      } catch (err) {}
      onReadyToRing();
    };

    const isFirestoreReady =
      this.isFirestoreSignalingActive &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);

    if (isFirestoreReady || (peer && peer.open && !peer.disconnected)) {
      triggerReady();
      return;
    }

    if (peer && peer.disconnected) {
      try {
        peer.reconnect();
      } catch (e) {}
    } else if (!peer) {
      this.ensureConnected();
    }

    const startTime = Date.now();
    const maxWait = holdRing ? 2000 : 1800;

    const checkInterval = setInterval(() => {
      const curPeer = this.peerRef.current;
      const curReady =
        (this.isFirestoreSignalingActive &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)) ||
        Boolean(curPeer && curPeer.open && !curPeer.disconnected);
      if (curReady || Date.now() - startTime >= maxWait) {
        clearInterval(checkInterval);
        triggerReady();
      }
    }, 100);
  }

  public ensureCallReadyGate(
    minDisplayMs: number = 750,
    maxWaitMs: number = 3200,
    callMeta?: { callerName?: string; callerNrp?: string; callType?: string }
  ): Promise<boolean> {
    const start = Date.now();
    const peer = this.peerRef.current;
    if (peer && peer.disconnected) {
      try {
        peer.reconnect();
      } catch (e) {}
    } else if (!peer || peer.destroyed) {
      this.ensureConnected();
    }

    return new Promise((resolve) => {
      const check = () => {
        const elapsed = Date.now() - start;
        const curPeer = this.peerRef.current;
        const isPeerOnline = Boolean(curPeer && curPeer.open && !curPeer.disconnected);
        const isSignalingOnline =
          isPeerOnline ||
          (this.isFirestoreSignalingActive &&
            (typeof navigator === 'undefined' || navigator.onLine !== false));
        if ((isSignalingOnline && elapsed >= minDisplayMs) || elapsed >= maxWaitMs) {
          if (callMeta) {
            try {
              const bridge = (window as any).AndroidBridge;
              if (bridge && typeof bridge.onCallSystemReady === 'function') {
                bridge.onCallSystemReady(
                  callMeta.callerName || 'Panggilan Masuk',
                  callMeta.callerNrp || '',
                  callMeta.callType || 'audio'
                );
              }
            } catch (e) {}
          }
          resolve(isSignalingOnline);
          return;
        }
        setTimeout(check, 100);
      };
      setTimeout(check, Math.min(120, minDisplayMs));
    });
  }

  public unlockSilentAudioLoop() {
    if (typeof window === 'undefined') return;
    this.ensureRemoteAudioElement();

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        if (!this.bgAudioCtx || this.bgAudioCtx.state === 'closed') {
          this.bgAudioCtx = new AudioCtx();
          this.bgOscillator = null;
          this.bgGainNode = null;
        }
        if (this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        if (!this.bgOscillator) {
          const osc = this.bgAudioCtx.createOscillator();
          const gain = this.bgAudioCtx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(30, this.bgAudioCtx.currentTime);
          gain.gain.setValueAtTime(0.0001, this.bgAudioCtx.currentTime);
          osc.connect(gain);
          gain.connect(this.bgAudioCtx.destination);
          osc.start();
          this.bgOscillator = osc;
          this.bgGainNode = gain;
        }
      }
    } catch (e) {
      console.warn('Silent AudioContext unlock error:', e);
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.locks && !this.bgLockActive) {
        this.bgLockActive = true;
        navigator.locks
          .request('whatsappau-bg-lock', { mode: 'exclusive' }, () => {
            return new Promise<void>((resolve) => {
              this.bgLockRelease = resolve;
            });
          })
          .catch(() => {
            this.bgLockActive = false;
            this.bgLockRelease = null;
          });
      }
    } catch (e) {
      this.bgLockActive = false;
    }
  }

  public unlockAudioPlaybackNow() {
    this.unlockSilentAudioLoop();
    soundManager.resumeAudioContext();
    this.resumeRemoteAudioPlayback();
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('waau-audio-unlocked'));
      } catch (e) {}
    }
  }

  public startBackgroundKeepAlive() {
    this.unlockSilentAudioLoop();
  }

  public stopBackgroundKeepAlive() {
    if (this.bgOscillator) {
      try {
        this.bgOscillator.stop();
        this.bgOscillator.disconnect();
      } catch (e) {}
      this.bgOscillator = null;
    }
    if (this.bgGainNode) {
      try {
        this.bgGainNode.disconnect();
      } catch (e) {}
      this.bgGainNode = null;
    }
    if (this.bgAudioCtx) {
      try {
        this.bgAudioCtx.close().catch(() => {});
      } catch (e) {}
      this.bgAudioCtx = null;
    }
    if (this.bgLockRelease) {
      try {
        this.bgLockRelease();
      } catch (e) {}
      this.bgLockRelease = null;
    }
    this.bgLockActive = false;
  }

  private clearCallRetryTimers() {
    this.callRetryTimers.forEach((t) => clearTimeout(t));
    this.callRetryTimers = [];
  }

  private clearCallMonitor() {
    if (this.callMonitorInterval) {
      clearInterval(this.callMonitorInterval);
      this.callMonitorInterval = null;
    }
    if (this.iceDisconnectedTimer) {
      clearTimeout(this.iceDisconnectedTimer);
      this.iceDisconnectedTimer = null;
    }
  }

  private clearReconnectTimers() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.connectGuardTimer) {
      clearTimeout(this.connectGuardTimer);
      this.connectGuardTimer = null;
    }
  }

  private clearAllDataConnections() {
    this.connections.forEach((conn) => {
      try {
        conn.removeAllListeners?.();
        conn.close();
      } catch (e) {}
    });
    this.connections.clear();
  }

  private isDataConnHealthy(conn?: DataConnection | null): conn is DataConnection {
    if (!conn || !conn.open) return false;
    const dc: RTCDataChannel | undefined = (conn as any).dataChannel;
    if (dc && dc.readyState !== 'open') return false;
    const pc: RTCPeerConnection | undefined = (conn as any).peerConnection;
    if (pc) {
      if (
        pc.connectionState === 'closed' ||
        pc.connectionState === 'failed' ||
        pc.iceConnectionState === 'closed' ||
        pc.iceConnectionState === 'failed'
      ) {
        return false;
      }
    }
    return true;
  }

  private isDataConnConnecting(conn?: DataConnection | null): boolean {
    if (!conn || conn.open) return false;
    const createdAt = this.connCreatedAt.get(conn) || 0;
    if (Date.now() - createdAt > 14000) return false;
    const pc: RTCPeerConnection | undefined = (conn as any).peerConnection;
    if (
      pc &&
      (pc.connectionState === 'closed' ||
        pc.connectionState === 'failed' ||
        pc.iceConnectionState === 'closed' ||
        pc.iceConnectionState === 'failed')
    ) {
      return false;
    }
    return true;
  }

  private evictDataConn(peerNrp: string, targetConn?: DataConnection) {
    const existing = this.connections.get(peerNrp);
    if (!existing) return;
    if (targetConn && existing !== targetConn) return;
    this.connections.delete(peerNrp);
    try {
      existing.removeAllListeners?.();
      existing.close();
    } catch (e) {}
  }

  private destroyAndScheduleReconnect(delayMs: number = RECONNECT_DELAY_MS) {
    if (!this.myNrp) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }

    this.clearAllDataConnections();

    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }

    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    this.isConnectingRef.current = false;
    this.onConnectionStatusCallback?.(this.isFirestoreSignalingActive ? 'connected' : 'connecting');

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connectPeer();
    }, delayMs);
  }

  public sendActiveSocketHeartbeat() {
    if (!this.myNrp) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }
    if (this.isConnectingRef.current || this.retryTimer) {
      return;
    }

    const peer = this.peerRef.current as any;
    const readyState = peer?.socket?._socket?.readyState;

    if (peer && !peer.destroyed && !peer.disconnected && readyState === 1) {
      try {
        peer.socket.send({ type: 'HEARTBEAT' });
      } catch (e) {
        try {
          peer.reconnect();
        } catch (err) {
          if (!this.activeCall && !this.firestorePc) {
            this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
          }
        }
      }
    } else if (peer && !peer.destroyed && this.peerReconnectAttempts < 3) {
      this.peerReconnectAttempts += 1;
      try {
        peer.reconnect();
      } catch (e) {
        if (!this.activeCall && !this.firestorePc) {
          this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
        }
      }
    } else if (!this.activeCall && !this.firestorePc) {
      this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
    }
  }

  public ensureConnected() {
    if (!this.myNrp) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }
    if (this.isConnectingRef.current || this.retryTimer) {
      return;
    }

    const peer = this.peerRef.current as any;
    const readyState = peer?.socket?._socket?.readyState;
    if (peer && !peer.destroyed && !peer.disconnected && peer.open && readyState === 1) {
      this.onConnectionStatusCallback?.('connected');
      return;
    }

    if (this.isFirestoreSignalingActive) {
      this.onConnectionStatusCallback?.('connected');
    }

    if (peer && !peer.destroyed && this.peerReconnectAttempts < 3) {
      this.peerReconnectAttempts += 1;
      try {
        peer.reconnect();
        return;
      } catch (e) {}
    }

    if (peer && !peer.destroyed && (this.activeCall || this.firestorePc)) {
      try {
        peer.reconnect();
      } catch (e) {}
      return;
    }

    this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
  }

  private async syncMyProfileToFirestore(online: boolean): Promise<void> {
    if (!this.myNrp || !this.myProfile) return;
    if (!/^[0-9]{6}$/.test(this.myNrp)) return;
    await ensureSilentAnonymousAuth();
    const path = `waau_profiles/${this.myNrp}`;
    try {
      const resolvedMasterName = MASTER_NRP_MAP[this.myNrp];
      const resolvedDisplayName = (
        resolvedMasterName ||
        this.myProfile.name ||
        `Prajurit (${this.myNrp})`
      ).slice(0, 100);

      const payload: Record<string, any> = {
        nrp: this.myNrp,
        name: resolvedDisplayName,
        rank: (this.myProfile.rank || 'Prajurit AU').slice(0, 60),
        unit: (this.myProfile.unit || 'Satuan AU').slice(0, 80),
        showOnline: Boolean(this.showOnlinePresence),
        online: Boolean(online),
        updatedAt: serverTimestamp(),
      };
      if (this.myProfile.avatar && this.myProfile.avatar.length <= 28000) {
        payload.avatar = this.myProfile.avatar;
      }
      if (this.myProfile.statusText) {
        payload.statusText = this.myProfile.statusText.slice(0, 200);
      }
      const rawToken =
        this.cachedFcmToken ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('wau_fcm_token') || '' : '');
      const cleanToken = rawToken && rawToken.length <= 512 ? rawToken : '';
      if (cleanToken) {
        payload.fcmToken = cleanToken;
      }

      await setDoc(doc(db, 'waau_profiles', this.myNrp), payload);

      // Sync profile to global users & device_tokens collections for automatic NRP directory
      const userDirPayload: Record<string, any> = {
        nrp: this.myNrp,
        userId: this.myNrp,
        displayName: resolvedDisplayName,
        name: resolvedDisplayName,
        rank: payload.rank,
        unit: payload.unit,
        fcmToken: cleanToken,
        showOnline: payload.showOnline,
        online: payload.online,
        isOnline: payload.online,
        updatedAt: serverTimestamp(),
      };
      if (payload.avatar) userDirPayload.avatar = payload.avatar;
      if (payload.statusText) userDirPayload.statusText = payload.statusText;
      try {
        await setDoc(doc(db, 'users', this.myNrp), userDirPayload);
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users/${this.myNrp}`);
        } catch (loggedErr) {
          console.warn('Firestore users sync error:', loggedErr);
        }
      }

      const tokenDirPayload: Record<string, any> = {
        nrp: this.myNrp,
        userId: this.myNrp,
        displayName: resolvedDisplayName,
        name: resolvedDisplayName,
        rank: payload.rank,
        unit: payload.unit,
        token: cleanToken,
        fcmToken: cleanToken,
        showOnline: payload.showOnline,
        online: payload.online,
        isOnline: payload.online,
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'device_tokens', this.myNrp), tokenDirPayload);
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `device_tokens/${this.myNrp}`);
        } catch (loggedErr) {
          console.warn('Firestore device_tokens sync error:', loggedErr);
        }
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, path);
      } catch (e) {
        console.warn('Firestore profile sync error:', e);
      }
    }
  }

  public async registerFcmToken(tokenOverride?: string, nrpOverride?: string): Promise<void> {
    const cleanNrp = normalizeNrp(nrpOverride || this.myNrp);
    if (!cleanNrp) return;

    let bridgeToken = '';
    try {
      bridgeToken = (window as any).AndroidBridge?.getFcmToken?.() || '';
    } catch (e) {}

    let storedToken = '';
    try {
      storedToken = localStorage.getItem('wau_fcm_token') || '';
    } catch (e) {}

    const token = (tokenOverride || bridgeToken || this.cachedFcmToken || storedToken || '').trim();
    if (token) {
      this.cachedFcmToken = token;
      try {
        localStorage.setItem('wau_fcm_token', token);
      } catch (e) {}
    }

    // Sync token & profile to Firestore waau_profiles collection
    if (this.myNrp === cleanNrp && this.myProfile) {
      void this.syncMyProfileToFirestore(true);
    }

    if (!token) return;

    try {
      await fetch(FCM_APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'register',
          nrp: cleanNrp,
          token,
        }),
      });
    } catch (err) {
      console.warn('Failed registering FCM token to Apps Script:', err);
    }
  }

  public async sendFcmRingSignal(targetNrp: string, callType: 'voice' | 'video'): Promise<void> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget || !this.myNrp) return;

    try {
      await fetch(FCM_APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'ring',
          targetNrp: cleanTarget,
          callerName: this.myProfile?.name || this.myNrp,
          callerNrp: this.myNrp,
          callType,
        }),
      });
    } catch (err) {
      console.warn('Failed sending FCM ring signal:', err);
    }
  }

  async initialize(
    nrp: string,
    profile: UserProfile,
    callbacks: {
      onMessage: (nrp: string, message: Message) => void;
      onMessageStatus?: (nrp: string, msgId: string, status: 'sent' | 'delivered' | 'read') => void;
      onMessageEdited?: (nrp: string, msgId: string, newText: string) => void;
      onMessageDeleted?: (nrp: string, msgId: string) => void;
      onMessageReaction?: (
        nrp: string,
        msgId: string,
        emoji: string,
        userId: string,
        userName: string
      ) => void;
      onTypingStatus?: (nrp: string, isTyping: boolean, mode?: 'typing' | 'recording') => void;
      onPeerPresence?: (nrp: string, isOnline: boolean) => void;
      onDisappearingChanged?: (nrp: string, seconds: number) => void;
      onStatusReceived?: (status: StatusStory) => void;
      onContactDiscovered: (profile: UserProfile) => void;
      onDirectoryUpdated?: (peers: UserProfile[]) => void;
      onFileChunkUpdate?: (
        nrp: string,
        msgId: string,
        fileId: string,
        progress: number,
        resolvedUrl?: string
      ) => void;
      onConnectionStatus: (status: 'connected' | 'connecting' | 'disconnected') => void;
      onIncomingCall: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
      onFcmIncomingWake?: (callerNrp: string, callerName: string, isVideo: boolean) => void;
      onCallSignal: (peerNrp: string, action: CallAction) => void;
      onRemoteStream: (remoteStream: MediaStream) => void;
      onRemoteStreamsChanged?: (streams: Record<string, MediaStream>) => void;
      onLocalStreamUpdated?: (localStream: MediaStream) => void;
      onCallMediaConnected?: (peerNrp: string) => void;
      onCallTypeChanged?: (callType: 'voice' | 'video') => void;
      onCallPeersChanged?: (peers: CallParticipant[]) => void;
      onLiveKitStatusChanged?: (status: {
        active: boolean;
        connected: boolean;
        participantCount: number;
        roomName: string;
      }) => void;
    }
  ) {
    this.myNrp = normalizeNrp(nrp);
    this.myProfile = profile;
    this.onMessageCallback = callbacks.onMessage;
    this.onFileChunkUpdateCallback = callbacks.onFileChunkUpdate;
    this.onMessageStatusCallback = callbacks.onMessageStatus;
    this.onMessageEditedCallback = callbacks.onMessageEdited;
    this.onMessageDeletedCallback = callbacks.onMessageDeleted;
    this.onMessageReactionCallback = callbacks.onMessageReaction;
    this.onTypingStatusCallback = callbacks.onTypingStatus;
    this.onPeerPresenceCallback = callbacks.onPeerPresence;
    this.onDisappearingChangedCallback = callbacks.onDisappearingChanged;
    this.onStatusReceivedCallback = callbacks.onStatusReceived;
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onDirectoryUpdatedCallback = callbacks.onDirectoryUpdated;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;
    this.onFcmIncomingWakeCallback = callbacks.onFcmIncomingWake;
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;
    this.onRemoteStreamsChangedCallback = callbacks.onRemoteStreamsChanged;
    this.onLocalStreamUpdatedCallback = callbacks.onLocalStreamUpdated;
    this.onCallMediaConnectedCallback = callbacks.onCallMediaConnected;
    this.onCallTypeChangedCallback = callbacks.onCallTypeChanged;
    this.onCallPeersChangedCallback = callbacks.onCallPeersChanged;
    this.onLiveKitStatusChangedCallback = callbacks.onLiveKitStatusChanged;

    this.ensureRemoteAudioElement();
    void ensureSilentAnonymousAuth().then(() => {
      if (!this.myNrp) return;
      this.startFirestoreListeners();
      void this.syncMyProfileToFirestore(true);
    });

    this.connectPeer();
    void this.registerFcmToken();
    setTimeout(() => void this.registerFcmToken(), 2500);

    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(() => {
      this.sendActiveSocketHeartbeat();
    }, 10000);
  }

  public getDirectoryPeers(): UserProfile[] {
    return this.mergedDirectoryPeers;
  }

  private rebuildMergedDirectory() {
    const byNrp = new Map<string, UserProfile>();

    const absorb = (docId: string, raw: any, sourcePriority: number) => {
      if (!raw || typeof raw !== 'object') return;
      const candidateNrp = normalizeNrp(
        String(raw.nrp || raw.userId || raw.id || docId || '')
      );
      if (!candidateNrp || !/^[0-9]{6}$/.test(candidateNrp) || candidateNrp === this.myNrp) {
        return;
      }

      const prev = byNrp.get(candidateNrp);
      const masterName = MASTER_NRP_MAP[candidateNrp] || '';
      const rawDisplayName =
        typeof raw.displayName === 'string' && raw.displayName.trim()
          ? raw.displayName.trim()
          : '';
      const rawName = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '';
      const bestDocName = rawDisplayName || rawName;
      const rawRank = typeof raw.rank === 'string' && raw.rank.trim() ? raw.rank.trim() : '';
      const rawUnit = typeof raw.unit === 'string' && raw.unit.trim() ? raw.unit.trim() : '';
      const rawAvatar = typeof raw.avatar === 'string' ? raw.avatar : '';
      const rawStatus = typeof raw.statusText === 'string' ? raw.statusText : '';
      const rawOnlineFlag =
        typeof raw.isOnline === 'boolean'
          ? raw.isOnline
          : typeof raw.online === 'boolean'
          ? raw.online
          : undefined;
      const explicitOnline =
        rawOnlineFlag !== undefined ? Boolean(rawOnlineFlag && raw.showOnline !== false) : undefined;

      const isDataHealthy = this.isDataConnHealthy(this.connections.get(candidateNrp));
      const mergedOnline =
        explicitOnline !== undefined
          ? explicitOnline || isDataHealthy
          : prev?.isOnline || isDataHealthy;

      this.firestoreOnlinePeers.set(candidateNrp, mergedOnline);

      const resolvedName =
        masterName ||
        (sourcePriority >= 2 && bestDocName
          ? bestDocName
          : prev?.name || bestDocName || `Prajurit (${candidateNrp})`);

      const next: UserProfile = {
        id: candidateNrp,
        name: resolvedName,
        rank:
          sourcePriority >= 2 && rawRank
            ? rawRank
            : prev?.rank || rawRank || 'Prajurit AU',
        unit:
          sourcePriority >= 2 && rawUnit
            ? rawUnit
            : prev?.unit || rawUnit || 'Satuan AU',
        avatar: rawAvatar || prev?.avatar || '',
        statusText: rawStatus || prev?.statusText || (mergedOnline ? 'Online' : 'Offline'),
        isOnline: mergedOnline,
      };
      byNrp.set(candidateNrp, next);
    };

    // Priority 1: device_tokens (provides registered NRPs & FCM presence)
    this.rawTokensDocs.forEach((data, docId) => absorb(docId, data, 1));
    // Priority 2: users collection
    this.rawUsersDocs.forEach((data, docId) => absorb(docId, data, 2));
    // Priority 3: waau_profiles collection
    this.rawProfilesDocs.forEach((data, docId) => absorb(docId, data, 3));

    const list = Array.from(byNrp.values()).sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    this.mergedDirectoryPeers = list;
    this.onDirectoryUpdatedCallback?.(list);
  }

  private stopDirectoryListeners() {
    if (this.directoryUsersUnsub) {
      this.directoryUsersUnsub();
      this.directoryUsersUnsub = null;
    }
    if (this.directoryTokensUnsub) {
      this.directoryTokensUnsub();
      this.directoryTokensUnsub = null;
    }
    if (this.directoryProfilesUnsub) {
      this.directoryProfilesUnsub();
      this.directoryProfilesUnsub = null;
    }
  }

  private startDirectoryListeners() {
    this.stopDirectoryListeners();

    this.directoryUsersUnsub = onSnapshot(
      query(collection(db, 'users'), limit(5000)),
      (snapshot) => {
        this.rawUsersDocs.clear();
        snapshot.forEach((d) => {
          this.rawUsersDocs.set(d.id, d.data());
        });
        this.rebuildMergedDirectory();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'users');
        } catch (loggedErr) {
          console.warn('Firestore users directory listener warning:', loggedErr);
        }
      }
    );

    this.directoryTokensUnsub = onSnapshot(
      query(collection(db, 'device_tokens'), limit(5000)),
      (snapshot) => {
        this.rawTokensDocs.clear();
        snapshot.forEach((d) => {
          this.rawTokensDocs.set(d.id, d.data());
        });
        this.rebuildMergedDirectory();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'device_tokens');
        } catch (loggedErr) {
          console.warn('Firestore device_tokens directory listener warning:', loggedErr);
        }
      }
    );

    this.directoryProfilesUnsub = onSnapshot(
      query(collection(db, 'waau_profiles'), limit(5000)),
      (snapshot) => {
        this.rawProfilesDocs.clear();
        snapshot.forEach((d) => {
          this.rawProfilesDocs.set(d.id, d.data());
        });
        this.rebuildMergedDirectory();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'waau_profiles');
        } catch (loggedErr) {
          console.warn('Firestore waau_profiles directory listener warning:', loggedErr);
        }
      }
    );
  }

  private stopFirestoreListeners() {
    if (this.firestoreMessagesUnsub) {
      this.firestoreMessagesUnsub();
      this.firestoreMessagesUnsub = null;
    }
    if (this.firestoreIncomingCallsUnsub) {
      this.firestoreIncomingCallsUnsub();
      this.firestoreIncomingCallsUnsub = null;
    }
    this.stopDirectoryListeners();
    this.isFirestoreSignalingActive = false;
  }

  private startFirestoreListeners() {
    if (!this.myNrp || !/^[0-9]{6}$/.test(this.myNrp)) return;
    this.stopFirestoreListeners();

    this.isFirestoreSignalingActive = true;
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      this.onConnectionStatusCallback?.('connected');
    }

    // 0. Real-time NRP Directory across users, device_tokens, and waau_profiles
    this.startDirectoryListeners();

    // 1. Real-time Firestore listener for encrypted chat & tactical signaling (waau_messages)
    const msgQuery = query(
      collection(db, 'waau_messages'),
      where('toNrp', '==', this.myNrp),
      limit(50)
    );
    this.firestoreMessagesUnsub = onSnapshot(
      msgQuery,
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const docId = change.doc.id;
            const data = change.doc.data();
            void this.processFirestoreMessageDoc(docId, data);
          }
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'waau_messages');
        } catch (e) {
          console.error('Firestore waau_messages listener error:', e);
        }
      }
    );

    // 2. Real-time Firestore listener for incoming WebRTC calls (waau_calls)
    const callQuery = query(
      collection(db, 'waau_calls'),
      where('calleeNrp', '==', this.myNrp),
      limit(10)
    );
    this.firestoreIncomingCallsUnsub = onSnapshot(
      callQuery,
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          const callId = change.doc.id;
          const data = change.doc.data();
          if (change.type === 'added' || change.type === 'modified') {
            void this.handleIncomingFirestoreCallSnapshot(callId, data);
          } else if (change.type === 'removed') {
            if (this.extraMeshPeers.has(normalizeNrp(data?.callerNrp || ''))) {
              const peerNrp = normalizeNrp(data?.callerNrp || '');
              this.endedFirestoreCallIds.add(callId);
              this.removeMeshPeer(peerNrp);
            } else if (this.activeFirestoreCallId === callId && !this.isEndingCall) {
              const callerNrp = normalizeNrp(data?.callerNrp || this.activeCallPeerNrp);
              this.endedFirestoreCallIds.add(callId);
              if (callerNrp) {
                this.handleRemoteCallTerminated(callerNrp);
              }
            }
          }
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'waau_calls');
        } catch (e) {
          console.error('Firestore waau_calls listener error:', e);
        }
      }
    );
  }

  private async deleteFirestoreMessageDoc(docId: string): Promise<void> {
    const path = `waau_messages/${docId}`;
    try {
      await deleteDoc(doc(db, 'waau_messages', docId));
    } catch (error: any) {
      if (error?.code === 'not-found') return;
      try {
        handleFirestoreError(error, OperationType.DELETE, path);
      } catch (e) {}
    }
  }

  private async processFirestoreMessageDoc(docId: string, data: any): Promise<void> {
    if (!data || this.processedFirestoreDocIds.has(docId)) return;
    this.processedFirestoreDocIds.add(docId);
    if (this.processedFirestoreDocIds.size > 500) {
      const first = this.processedFirestoreDocIds.values().next().value;
      if (first) this.processedFirestoreDocIds.delete(first);
    }

    // Automatically delete message document from Firestore once received
    void this.deleteFirestoreMessageDoc(docId);

    const peerNrp = normalizeNrp(data.fromNrp || '');
    if (!peerNrp) return;

    const packetType = data.packetType;

    if (packetType === 'WAU_CHAT') {
      if (!data.data || !data.iv) return;
      const aesKey = await derivePairAesKey(this.myNrp, peerNrp);
      let decryptedText = '';
      try {
        decryptedText = await decryptMessage(aesKey, data.data, data.iv);
      } catch (err) {
        console.error('Decryption failed for Firestore WAU_CHAT from NRP:', peerNrp, err);
        return;
      }

      this.onPeerPresenceCallback?.(peerNrp, true);
      this.onTypingStatusCallback?.(peerNrp, false, 'typing');

      // Send delivery ACK back to sender via PeerJS + Firestore
      this.sendChatAck(peerNrp, data.msgId);
      void this.writeFirestoreMessagePacket(peerNrp, {
        msgId: `ack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        packetType: 'WAU_ACK',
        replyMsgId: data.msgId,
      });

      if (this.processedMsgIds.has(data.msgId)) {
        return;
      }
      this.processedMsgIds.add(data.msgId);
      if (this.processedMsgIds.size > 500) {
        const first = this.processedMsgIds.values().next().value;
        if (first) this.processedMsgIds.delete(first);
      }

      const hasChunkedFile =
        Boolean(data.fileId) && typeof data.totalChunks === 'number' && data.totalChunks > 0;

      const msg: Message = {
        id: data.msgId || 'm-' + Date.now(),
        chatId: peerNrp,
        senderId: peerNrp,
        senderName: data.senderName || `Prajurit (${peerNrp})`,
        text: decryptedText,
        timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
        type: data.msgType || 'text',
        status: 'delivered',
        replyTo: data.replyTo,
        isForwarded: Boolean(data.isForwarded),
        expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : undefined,
        mediaUrl: data.mediaUrl,
        fileName: data.fileName,
        fileSize: data.fileSize,
        mimeType: data.mimeType,
        fileId: data.fileId,
        totalChunks: typeof data.totalChunks === 'number' ? data.totalChunks : undefined,
        transferProgress: hasChunkedFile ? 0 : undefined,
        transferMode: hasChunkedFile ? 'download' : undefined,
        duration: data.duration,
        location: data.location,
        contact: data.contact,
      };

      this.onContactDiscoveredCallback?.({
        id: peerNrp,
        name: data.senderName || `Prajurit (${peerNrp})`,
        rank: data.rank || 'Prajurit AU',
        unit: data.unit || 'Satuan AU',
        avatar: data.avatar || '',
        statusText: 'Terhubung Terenkripsi',
        isOnline: true,
      });

      this.onMessageCallback?.(peerNrp, msg);

      if (hasChunkedFile && data.fileId && data.totalChunks) {
        void this.reassembleChunkedFileFromFirestore(
          peerNrp,
          msg.id,
          String(data.fileId),
          Number(data.totalChunks),
          data.fileName || 'whatsappau_file',
          data.mimeType || 'application/octet-stream'
        );
      }

      try {
        let preview = decryptedText;
        if (msg.type === 'image') preview = 'Mengirim gambar';
        else if (msg.type === 'voice') preview = 'Mengirim pesan suara';
        else if (msg.type === 'document') preview = `Mengirim file: ${msg.fileName || 'Dokumen'}`;
        else if (msg.type === 'location') preview = 'Mengirim lokasi GPS';
        else if (preview.length > 80) preview = preview.substring(0, 80) + '...';
        (window as any).AndroidBridge?.onIncomingMessage?.(msg.senderName, peerNrp, preview);
      } catch (err) {}
      return;
    }

    if (packetType === 'WAU_ACK') {
      const targetMsgId = data.fileName || data.msgId; // fileName carries original msgId cleanly if packed
      const ackId = targetMsgId;
      if (ackId) {
        const timer = this.chatFallbackTimers.get(ackId);
        if (timer) {
          clearTimeout(timer);
          this.chatFallbackTimers.delete(ackId);
        }
        this.pendingAckMap.delete(ackId);
        this.outboxQueue = this.outboxQueue.filter((it) => it.packet?.msgId !== ackId);
        this.onMessageStatusCallback?.(peerNrp, ackId, 'delivered');
      }
      return;
    }

    if (packetType === 'WAU_READ') {
      const msgIds: string[] = Array.isArray(data.msgIds) ? data.msgIds : [];
      msgIds.forEach((msgId) => {
        if (!msgId) return;
        const timer = this.chatFallbackTimers.get(msgId);
        if (timer) {
          clearTimeout(timer);
          this.chatFallbackTimers.delete(msgId);
        }
        this.pendingAckMap.delete(msgId);
        this.outboxQueue = this.outboxQueue.filter((it) => it.packet?.msgId !== msgId);
        this.onMessageStatusCallback?.(peerNrp, msgId, 'read');
      });
      return;
    }

    if (packetType === 'WAU_EDIT' && data.msgId && data.data && data.iv) {
      try {
        const aesKey = await derivePairAesKey(this.myNrp, peerNrp);
        const newText = await decryptMessage(aesKey, data.data, data.iv);
        this.onMessageEditedCallback?.(peerNrp, data.msgId, newText);
      } catch (err) {
        console.warn('Failed decrypting Firestore WAU_EDIT:', err);
      }
      return;
    }

    if (packetType === 'WAU_DELETE' && data.msgId) {
      this.onMessageDeletedCallback?.(peerNrp, data.msgId);
      return;
    }

    if (packetType === 'WAU_REACTION' && data.msgId && data.emoji) {
      this.onMessageReactionCallback?.(
        peerNrp,
        data.msgId,
        data.emoji,
        peerNrp,
        data.userName || `Prajurit (${peerNrp})`
      );
      return;
    }

    if (packetType === 'WAU_DISAPPEARING' && typeof data.seconds === 'number') {
      this.onDisappearingChangedCallback?.(peerNrp, data.seconds);
      return;
    }

    if (packetType === 'WAU_STATUS' && data.statusPayload && this.onStatusReceivedCallback) {
      const st = data.statusPayload;
      this.onStatusReceivedCallback({
        id: st.id || `st-${peerNrp}-${Date.now()}`,
        userId: peerNrp,
        userName: st.userName || `Prajurit (${peerNrp})`,
        rank: st.rank || 'Prajurit AU',
        avatar: st.avatar || '',
        timestamp: typeof st.timestamp === 'number' ? st.timestamp : Date.now(),
        caption: st.caption || '',
        mediaUrl: st.mediaUrl,
        type: st.type === 'image' ? 'image' : 'text',
        bgColor: st.bgColor || '#005C4B',
        viewed: false,
      });
    }
  }

  private async writeFirestoreMessagePacket(
    targetNrp: string,
    opts: {
      msgId: string;
      packetType:
        | 'WAU_CHAT'
        | 'WAU_EDIT'
        | 'WAU_DELETE'
        | 'WAU_REACTION'
        | 'WAU_READ'
        | 'WAU_ACK'
        | 'WAU_DISAPPEARING'
        | 'WAU_STATUS';
      iv?: string;
      data?: string;
      msgType?: string;
      timestamp?: number;
      senderName?: string;
      rank?: string;
      unit?: string;
      avatar?: string;
      replyTo?: { id: string; senderName: string; text: string };
      isForwarded?: boolean;
      expiresAt?: number;
      mediaUrl?: string;
      fileName?: string;
      fileSize?: string;
      mimeType?: string;
      fileId?: string;
      totalChunks?: number;
      duration?: number;
      location?: { lat: number; lng: number; address: string };
      contact?: { name: string; phone: string; unit: string };
      msgIds?: string[];
      emoji?: string;
      userName?: string;
      seconds?: number;
      statusPayload?: StatusStory;
      replyMsgId?: string;
    }
  ): Promise<{ ok: boolean; error?: string }> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!this.myNrp || !/^[0-9]{6}$/.test(this.myNrp)) {
      return { ok: false, error: 'NRP pengirim belum terdaftar (harus 6 digit angka).' };
    }
    if (!/^[0-9]{6}$/.test(cleanTarget)) {
      return { ok: false, error: `NRP tujuan tidak valid (${targetNrp}).` };
    }
    if (cleanTarget === this.myNrp) {
      return { ok: false, error: 'Tidak dapat mengirim pesan ke NRP sendiri.' };
    }

    const safeId = `${opts.packetType.toLowerCase()}_${opts.msgId.replace(/[^a-zA-Z0-9_-]/g, '')}_${Math.random().toString(36).slice(2, 6)}`.slice(0, 120);
    const path = `waau_messages/${safeId}`;

    const docData: Record<string, any> = {
      msgId: (opts.packetType === 'WAU_ACK' && opts.replyMsgId ? opts.replyMsgId : opts.msgId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120),
      packetType: opts.packetType,
      fromNrp: this.myNrp,
      toNrp: cleanTarget,
      timestamp: typeof opts.timestamp === 'number' && Number.isFinite(opts.timestamp) ? opts.timestamp : Date.now(),
      createdAt: serverTimestamp(),
    };

    if (opts.packetType === 'WAU_ACK' && opts.replyMsgId) {
      docData.fileName = opts.replyMsgId.slice(0, 120);
    }

    if (opts.senderName) docData.senderName = opts.senderName.slice(0, 100);
    if (opts.rank) docData.rank = opts.rank.slice(0, 60);
    if (opts.unit) docData.unit = opts.unit.slice(0, 80);
    if (opts.avatar && opts.avatar.length <= 28000) docData.avatar = opts.avatar;
    if (opts.iv) docData.iv = opts.iv.slice(0, 256);
    if (opts.data && opts.data.length <= 195000) docData.data = opts.data;
    if (opts.msgType) docData.msgType = String(opts.msgType).slice(0, 32);

    if (opts.replyTo && opts.replyTo.id) {
      docData.replyTo = {
        id: String(opts.replyTo.id).slice(0, 128),
        senderName: String(opts.replyTo.senderName || '').slice(0, 100),
        text: String(opts.replyTo.text || '').slice(0, 1000),
      };
    }
    if (typeof opts.isForwarded === 'boolean') docData.isForwarded = opts.isForwarded;
    if (typeof opts.expiresAt === 'number' && Number.isFinite(opts.expiresAt)) {
      docData.expiresAt = opts.expiresAt;
    }
    if (opts.mediaUrl && typeof opts.mediaUrl === 'string' && opts.mediaUrl.length <= 680000) {
      docData.mediaUrl = opts.mediaUrl;
    }
    if (opts.fileName) docData.fileName = String(opts.fileName).slice(0, 200);
    if (opts.fileSize) docData.fileSize = String(opts.fileSize).slice(0, 40);
    if (opts.mimeType) docData.mimeType = String(opts.mimeType).slice(0, 120);
    if (opts.fileId) docData.fileId = String(opts.fileId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
    if (typeof opts.totalChunks === 'number' && Number.isInteger(opts.totalChunks) && opts.totalChunks >= 1) {
      docData.totalChunks = opts.totalChunks;
    }
    if (typeof opts.duration === 'number' && Number.isFinite(opts.duration)) {
      docData.duration = opts.duration;
    }
    if (
      opts.location &&
      typeof opts.location.lat === 'number' &&
      typeof opts.location.lng === 'number' &&
      Number.isFinite(opts.location.lat) &&
      Number.isFinite(opts.location.lng)
    ) {
      docData.location = {
        lat: opts.location.lat,
        lng: opts.location.lng,
        address: String(opts.location.address || '').slice(0, 300),
      };
    }
    if (opts.contact && opts.contact.name) {
      docData.contact = {
        name: String(opts.contact.name).slice(0, 100),
        phone: String(opts.contact.phone || '').slice(0, 40),
        unit: String(opts.contact.unit || '').slice(0, 80),
      };
    }
    if (Array.isArray(opts.msgIds) && opts.msgIds.length > 0) {
      docData.msgIds = opts.msgIds.filter(Boolean).slice(0, 100);
    }
    if (opts.emoji) docData.emoji = String(opts.emoji).slice(0, 32);
    if (opts.userName) docData.userName = String(opts.userName).slice(0, 100);
    if (typeof opts.seconds === 'number' && Number.isFinite(opts.seconds)) {
      docData.seconds = opts.seconds;
    }
    if (opts.statusPayload) {
      const st = opts.statusPayload;
      const sanitizedStatus: Record<string, any> = {
        id: String(st.id || `st-${Date.now()}`).slice(0, 128),
        userId: String(st.userId || this.myNrp).slice(0, 32),
        userName: String(st.userName || this.myProfile?.name || this.myNrp).slice(0, 100),
        rank: String(st.rank || this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
        timestamp: typeof st.timestamp === 'number' ? st.timestamp : Date.now(),
        type: st.type === 'image' ? 'image' : 'text',
      };
      if (st.avatar && st.avatar.length <= 28000) sanitizedStatus.avatar = st.avatar;
      if (st.mediaUrl && st.mediaUrl.length <= 680000) sanitizedStatus.mediaUrl = st.mediaUrl;
      if (st.caption) sanitizedStatus.caption = st.caption.slice(0, 500);
      if (st.bgColor) sanitizedStatus.bgColor = st.bgColor.slice(0, 32);
      if (typeof st.viewed === 'boolean') sanitizedStatus.viewed = st.viewed;
      docData.statusPayload = sanitizedStatus;
    }

    try {
      await setDoc(doc(db, 'waau_messages', safeId), docData);
      return { ok: true };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch (e) {
        console.warn('Firestore write waau_messages failed:', e);
      }
      return { ok: false, error: errMsg };
    }
  }

  private async handleIncomingFirestoreCallSnapshot(callId: string, data: any): Promise<void> {
    if (!data || this.endedFirestoreCallIds.has(callId)) return;

    const callerNrp = normalizeNrp(data.callerNrp || '');
    const calleeNrp = normalizeNrp(data.calleeNrp || '');
    if (!callerNrp || calleeNrp !== this.myNrp) return;

    // Ignore very stale calls (> 5 minutes old) still sitting in ringing
    if (data.createdAt instanceof Timestamp) {
      const ageMs = Date.now() - data.createdAt.toMillis();
      if (ageMs > 300000 && data.status !== 'answered') {
        this.endedFirestoreCallIds.add(callId);
        void this.deleteFirestoreCall(callId);
        return;
      }
    }

    if (data.status === 'hangup') {
      this.endedFirestoreCallIds.add(callId);
      this.queuedMeshInvites.delete(callId);
      if (this.isMultiPeerGroupActive && this.incomingFirestoreCall?.callId !== callId) {
        // Group call (3-4 peers) runs in LiveKit SFU; ignore individual hangup docs once joined
        void this.deleteFirestoreCall(callId);
        return;
      }
      if (this.extraMeshPeers.has(callerNrp)) {
        this.removeMeshPeer(callerNrp);
      } else if (this.activeFirestoreCallId === callId || this.incomingFirestoreCall?.callId === callId) {
        this.handleRemoteCallTerminated(callerNrp);
      }
      void this.deleteFirestoreCall(callId);
      return;
    }

    const incomingRoomId = typeof data.roomId === 'string' ? data.roomId : '';
    const incomingMode = data.mode === 'livekit' ? 'livekit' : undefined;
    const incomingLiveKitRoom =
      typeof data.livekitRoomName === 'string' && data.livekitRoomName
        ? data.livekitRoomName
        : incomingMode === 'livekit'
        ? incomingRoomId
        : '';
    const incomingParticipants: string[] = Array.isArray(data.participants)
      ? Array.from(
          new Set(
            data.participants
              .map((n: any) => normalizeNrp(String(n || '')))
              .filter((n: string) => /^[0-9]{6}$/.test(n))
          )
        )
      : [];

    const isSameGroupContext = Boolean(
      (incomingRoomId && this.activeRoomId && incomingRoomId === this.activeRoomId) ||
        (incomingLiveKitRoom && this.livekitRoomName && incomingLiveKitRoom === this.livekitRoomName) ||
        (this.activeRoomId && this.roomParticipants.includes(callerNrp)) ||
        (this.activeCallPeerNrp &&
          incomingParticipants.includes(this.myNrp) &&
          incomingParticipants.includes(normalizeNrp(this.activeCallPeerNrp)) &&
          incomingParticipants.includes(callerNrp))
    );

    if (this.isCallerRecentlyRejected(callerNrp) && !this.activeRoomId && !isSameGroupContext) {
      this.endedFirestoreCallIds.add(callId);
      try {
        await updateDoc(doc(db, 'waau_calls', callId), {
          status: 'hangup',
          updatedAt: serverTimestamp(),
        });
      } catch (e) {}
      void this.deleteFirestoreCall(callId);
      return;
    }

    const offerObj =
      data.offer && typeof data.offer.sdp === 'string'
        ? { type: (data.offer.type || 'offer') as RTCSdpType, sdp: data.offer.sdp }
        : null;
    if (!offerObj || !offerObj.sdp) return;

    // If this caller is already handled as an extra mesh peer, its per-peer snapshot handles updates
    if (this.extraMeshPeers.has(callerNrp)) {
      if (incomingMode === 'livekit' || incomingLiveKitRoom || incomingParticipants.length > 2) {
        const targetLkRoom =
          incomingLiveKitRoom || incomingRoomId || this.livekitRoomName || this.activeRoomId || `waau-group-${Date.now()}`;
        void this.joinLiveKitRoom(
          targetLkRoom,
          data.callType === 'video' ? 'video' : this.activeFirestoreCallType,
          incomingParticipants.length > 0 ? incomingParticipants : this.roomParticipants
        );
        return;
      }
      if (incomingRoomId && incomingParticipants.length > 0) {
        this.syncMeshParticipantsFromRemote(this.activeRoomId || incomingRoomId, incomingParticipants);
      }
      return;
    }

    // Check if we already handle this exact callId as the primary peer
    if (
      this.activeFirestoreCallId === callId ||
      this.incomingFirestoreCall?.callId === callId
    ) {
      if (data.callType === 'video' && this.activeFirestoreCallType !== 'video') {
        this.handleRemoteUpgradedToVideo();
      }
      if (incomingMode === 'livekit' || incomingLiveKitRoom || incomingParticipants.length > 2) {
        const targetLkRoom =
          incomingLiveKitRoom || incomingRoomId || this.livekitRoomName || this.activeRoomId || `waau-group-${Date.now()}`;
        if (this.incomingFirestoreCall?.callId === callId) {
          this.incomingFirestoreCall.mode = 'livekit';
          this.incomingFirestoreCall.livekitRoomName = targetLkRoom;
          this.incomingFirestoreCall.roomId = targetLkRoom;
          if (incomingParticipants.length > 0) {
            this.incomingFirestoreCall.participants = incomingParticipants;
            this.roomParticipants = incomingParticipants;
          }
        }
        if (this.activeFirestoreCallId === callId && !this.incomingFirestoreCall) {
          void this.joinLiveKitRoom(
            targetLkRoom,
            data.callType === 'video' ? 'video' : this.activeFirestoreCallType,
            incomingParticipants.length > 0 ? incomingParticipants : this.roomParticipants
          );
          return;
        }
      }
      if (incomingRoomId && incomingParticipants.length > 0) {
        this.syncMeshParticipantsFromRemote(incomingLiveKitRoom || incomingRoomId || this.activeRoomId, incomingParticipants);
      }
      if (this.incomingFirestoreCall?.callId === callId && Array.isArray(data.callerIce)) {
        this.incomingFirestoreCall.callerIce = data.callerIce;
      }
      if (this.firestorePc && Array.isArray(data.callerIce)) {
        this.ingestRemoteIceArray(this.firestorePc, data.callerIce);
      }
      if (
        this.firestorePc &&
        offerObj.sdp !== this.lastAppliedRemoteSdp &&
        offerObj.sdp !== this.lastSentLocalOfferSdp &&
        this.firestorePc.signalingState !== 'closed' &&
        !this.isSettingRemoteDesc
      ) {
        try {
          this.isSettingRemoteDesc = true;
          this.isRemoteDescReady = false;
          if (this.firestorePc.signalingState !== 'stable') {
            await this.firestorePc.setLocalDescription({ type: 'rollback' });
          }
          this.lastAppliedRemoteSdp = offerObj.sdp;
          await this.firestorePc.setRemoteDescription(new RTCSessionDescription(offerObj));
          this.isRemoteDescReady = true;
          await this.flushPendingRemoteIceCandidates(this.firestorePc);
          const reOfferIsVideo = data.callType === 'video' || this.activeFirestoreCallType === 'video';
          const readyStream = await this.ensureLocalStream(
            reOfferIsVideo,
            this.roomParticipants.length > 2
          );
          this.ensureVideoTransceiversSendRecv(this.firestorePc, readyStream, reOfferIsVideo);
          const answerDesc = await this.firestorePc.createAnswer();
          this.lastSentLocalAnswerSdp = answerDesc.sdp || '';
          await this.firestorePc.setLocalDescription(answerDesc);
          if (this.roomParticipants.length > 2 && reOfferIsVideo) {
            await this.applyGroupVideoResolutionLimit();
          }
          await updateDoc(doc(db, 'waau_calls', callId), {
            answer: { type: answerDesc.type, sdp: answerDesc.sdp || '' },
            renegotiateBy: this.myNrp,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.error('Error handling re-offer on callee:', err);
        } finally {
          this.isSettingRemoteDesc = false;
        }
      }
      return;
    }

    // Group call auto-accept: if already in an active LiveKit room or upgrading into one, join/sync without ringing
    const isInActiveCallSession = Boolean(
      this.isLiveKitGroupActive || this.localStream || this.firestorePc || this.activeCallPeerNrp || this.callAnsweredAt > 0
    );
    if (!this.isEndingCall && isInActiveCallSession && isSameGroupContext) {
      if (
        incomingMode === 'livekit' ||
        Boolean(incomingLiveKitRoom) ||
        incomingParticipants.length > 2 ||
        offerObj.sdp === 'livekit-group-invite'
      ) {
        const targetRoomName =
          incomingLiveKitRoom ||
          incomingRoomId ||
          this.livekitRoomName ||
          this.activeRoomId ||
          `waau-group-${Date.now()}`;
        void updateDoc(doc(db, 'waau_calls', callId), {
          status: 'answered',
          answer: { type: 'answer', sdp: 'livekit-group-joined' },
          calleeIce: [],
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        setTimeout(() => void this.deleteFirestoreCall(callId), 2000);
        void this.joinLiveKitRoom(
          targetRoomName,
          data.callType === 'video' ? 'video' : this.activeFirestoreCallType,
          incomingParticipants.length > 0 ? incomingParticipants : this.roomParticipants
        );
        return;
      }
      if (!this.activeRoomId && incomingRoomId) {
        this.activeRoomId = incomingRoomId;
        this.startRoomPeersListener(incomingRoomId);
      }
      if (incomingParticipants.length > 0) {
        this.syncMeshParticipantsFromRemote(this.activeRoomId || incomingRoomId, incomingParticipants);
      }
      if (!this.hasCallPeer(callerNrp) && !this.pendingMeshPeerInits.has(callerNrp)) {
        void this.answerExtraMeshCall(callId, data);
      }
      return;
    }

    // If we are still ringing (not yet answered) or holding a pending answer stream, queue matching room invites silently
    if (this.firestorePc || this.incomingFirestoreCall || this.pendingAnswerStream) {
      if (incomingRoomId || incomingParticipants.includes(this.myNrp)) {
        this.queuedMeshInvites.set(callId, { callId, data });
        if (this.localStream && !this.incomingFirestoreCall && !this.isEndingCall) {
          this.drainQueuedMeshInvites();
        }
      }
      return;
    }

    const isVideo = data.callType === 'video';
    const callerName = data.callerName || `Prajurit (${callerNrp})`;
    const callerRank = data.callerRank || 'Prajurit AU';
    const callerAvatar = data.callerAvatar || '';

    this.incomingFirestoreCall = {
      callId,
      roomId: incomingLiveKitRoom || incomingRoomId || undefined,
      mode: incomingMode,
      livekitRoomName: incomingLiveKitRoom || undefined,
      participants: incomingParticipants.length > 0 ? incomingParticipants : undefined,
      callerNrp,
      callerName,
      callerRank,
      callerAvatar,
      callType: isVideo ? 'video' : 'voice',
      offer: offerObj,
      callerIce: Array.isArray(data.callerIce) ? data.callerIce : undefined,
    };
    this.activeFirestoreCallId = callId;
    this.activeFirestoreCallType = isVideo ? 'video' : 'voice';
    this.firestoreCallRole = 'callee';
    this.activeCallPeerNrp = callerNrp;
    this.primaryPeerCallStatus = 'ringing';
    if (incomingLiveKitRoom || incomingRoomId) {
      this.activeRoomId = incomingLiveKitRoom || incomingRoomId;
      if (incomingMode !== 'livekit' && !incomingLiveKitRoom && incomingParticipants.length <= 2) {
        this.startRoomPeersListener(this.activeRoomId);
      }
    }
    if (incomingParticipants.length > 0) {
      this.roomParticipants = incomingParticipants;
    }
    this.isEndingCall = false;
    this.isCallConnected = false;
    this.isMediaActuallyConnected = false;
    this.hasPeerSignaledCall = true;
    this.iceRestartTried = false;
    this.clearPendingHangupSignals(callerNrp);

    this.onContactDiscoveredCallback?.({
      id: callerNrp,
      name: callerName,
      rank: callerRank,
      unit: 'Satuan AU',
      avatar: callerAvatar,
      statusText: 'Terhubung P2P',
      isOnline: true,
    });

    this.subscribeToFirestoreCallDoc(callId, callerNrp, 'callee');

    if (this.pendingAnswerStream) {
      const queued = this.pendingAnswerStream;
      this.pendingAnswerStream = null;
      void this.answerFirestoreCall(callId, queued);
      return;
    }

    if (this.onIncomingCallCallback) {
      this.onIncomingCallCallback(null as any, callerNrp, isVideo);
    }

    this.waitForPeerOpenAndNotifyReady(
      callerName,
      callerNrp,
      isVideo ? 'video' : 'audio',
      false,
      () => {}
    );
  }

  private handleRemoteUpgradedToVideo() {
    if (this.activeFirestoreCallType === 'video') return;
    this.activeFirestoreCallType = 'video';
    try {
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(true);
      (window as any).AndroidBridge?.prepareHardwareCallSession?.(true);
    } catch (e) {}
    this.onCallTypeChangedCallback?.('video');
    if (this.remoteStream) {
      this.attachStreamToRemoteAudioElement(this.remoteStream, 'video');
      this.onRemoteStreamCallback?.(this.remoteStream);
    }
    this.extraMeshPeers.forEach((sess, peerNrp) => {
      if (sess.remoteStream) {
        this.attachMeshPeerAudioElement(peerNrp, sess.remoteStream);
      }
    });
    this.emitRemoteStreamsByNrp();
  }

  private subscribeToFirestoreCallDoc(
    callId: string,
    peerNrp: string,
    role: 'caller' | 'callee'
  ) {
    if (this.firestoreActiveCallUnsub) {
      this.firestoreActiveCallUnsub();
      this.firestoreActiveCallUnsub = null;
    }

    const callDocRef = doc(db, 'waau_calls', callId);
    this.firestoreActiveCallUnsub = onSnapshot(
      callDocRef,
      async (snap) => {
        if (!snap.exists()) {
          if (this.isMultiPeerGroupActive) {
            if (this.activeFirestoreCallId === callId) {
              this.activeFirestoreCallId = '';
            }
            return;
          }
          if (this.activeFirestoreCallId === callId && !this.isEndingCall) {
            this.endedFirestoreCallIds.add(callId);
            this.handleRemoteCallTerminated(peerNrp);
          }
          return;
        }

        const data = snap.data();
        if (!data) return;

        if (data.status === 'hangup') {
          this.endedFirestoreCallIds.add(callId);
          if (this.isMultiPeerGroupActive) {
            // Once upgraded to LiveKit group room (3-4 peers), other participants leave via LiveKit ParticipantDisconnected
            void this.deleteFirestoreCall(callId);
            return;
          }
          if (this.activeFirestoreCallId === callId && !this.isEndingCall) {
            this.handleRemoteCallTerminated(peerNrp);
          }
          void this.deleteFirestoreCall(callId);
          return;
        }

        // Notify caller UI immediately when callee answers the LiveKit call
        if (data.status === 'answered' && !this.callAnsweredAt) {
          this.hasPeerSignaledCall = true;
          this.callAnsweredAt = Date.now();
          if (this.primaryPeerCallStatus !== 'connected') {
            this.primaryPeerCallStatus = 'connecting';
          }
          this.clearCallRetryTimers();
          soundManager.stopAllRingtones();
          this.onCallSignalCallback?.(peerNrp, 'ANSWERED');
          this.emitAllCallPeers();
        }

        // Handle mid-call voice -> video upgrade notification from peer
        if (data.callType === 'video' && this.activeFirestoreCallType !== 'video') {
          this.handleRemoteUpgradedToVideo();
        }

        // Handle LiveKit room join or participant expansion (2-4 participants)
        if (
          data.mode === 'livekit' ||
          data.livekitRoomName ||
          (data.roomId && Array.isArray(data.participants) && data.participants.length > 2)
        ) {
          const targetLkRoom = String(
            data.livekitRoomName || data.roomId || this.livekitRoomName || this.activeRoomId || `waau-${Date.now()}`
          );
          const participantsList: string[] = Array.isArray(data.participants)
            ? data.participants
            : this.roomParticipants;
          const hasNewParticipants = participantsList.some((p) => {
            const cleanP = normalizeNrp(String(p || ''));
            return /^[0-9]{6}$/.test(cleanP) && !this.roomParticipants.includes(cleanP);
          });
          const needsVideoUpgrade =
            data.callType === 'video' && this.activeFirestoreCallType !== 'video';
          if (
            targetLkRoom !== this.livekitRoomName ||
            hasNewParticipants ||
            needsVideoUpgrade
          ) {
            void this.joinLiveKitRoom(
              targetLkRoom,
              data.callType === 'video' ? 'video' : this.activeFirestoreCallType,
              participantsList
            );
          }
          return;
        }
        if (data.roomId && Array.isArray(data.participants)) {
          this.syncMeshParticipantsFromRemote(data.roomId, data.participants);
        }

        const pc = this.firestorePc;

        if (role === 'caller' && data.status === 'ringing') {
          this.hasPeerSignaledCall = true;
          this.primaryPeerCallStatus = 'ringing';
          this.clearCallRetryTimers();
          this.onCallSignalCallback?.(peerNrp, 'RINGING');
          this.emitAllCallPeers();
        }

        // Handle incoming remote ANSWER (initial or renegotiated)
        if (
          pc &&
          pc.signalingState !== 'closed' &&
          data.answer &&
          typeof data.answer.sdp === 'string' &&
          data.answer.sdp.length > 0 &&
          data.answer.sdp !== this.lastAppliedRemoteSdp &&
          data.answer.sdp !== this.lastSentLocalAnswerSdp &&
          (!pc.currentRemoteDescription || pc.signalingState === 'have-local-offer') &&
          !this.isSettingRemoteDesc
        ) {
          try {
            this.isSettingRemoteDesc = true;
            this.isRemoteDescReady = false;
            const answerObj = {
              type: (data.answer.type || 'answer') as RTCSdpType,
              sdp: data.answer.sdp,
            };
            this.lastAppliedRemoteSdp = answerObj.sdp;
            await pc.setRemoteDescription(new RTCSessionDescription(answerObj));
            this.isRemoteDescReady = true;
            await this.flushPendingRemoteIceCandidates(pc);

            this.hasPeerSignaledCall = true;
            if (this.primaryPeerCallStatus !== 'connected') {
              this.primaryPeerCallStatus = 'connecting';
            }
            if (!this.callAnsweredAt) {
              this.callAnsweredAt = Date.now();
            }
            this.clearCallRetryTimers();
            soundManager.stopAllRingtones();
            this.onCallSignalCallback?.(peerNrp, 'ANSWERED');
            this.startFirestoreConnectMonitor(pc, peerNrp);
            this.evaluateFirestorePcState(pc, peerNrp);
            this.emitAllCallPeers();
            if (this.activeRoomId && this.roomParticipants.length > 2) {
              this.syncMeshParticipantsFromRemote(this.activeRoomId, this.roomParticipants);
            }
            this.drainQueuedMeshInvites();
          } catch (err) {
            console.error('Error setting remote answer SDP:', err);
          } finally {
            this.isSettingRemoteDesc = false;
          }
        }

        // Handle incoming remote OFFER (re-offer from either side: ICE restart or voice->video upgrade)
        if (
          pc &&
          pc.signalingState !== 'closed' &&
          data.offer &&
          typeof data.offer.sdp === 'string' &&
          data.offer.sdp.length > 0 &&
          data.offer.sdp !== this.lastAppliedRemoteSdp &&
          data.offer.sdp !== this.lastSentLocalOfferSdp &&
          !this.isSettingRemoteDesc
        ) {
          try {
            this.isSettingRemoteDesc = true;
            this.isRemoteDescReady = false;
            if (pc.signalingState !== 'stable') {
              await pc.setLocalDescription({ type: 'rollback' });
            }
            const offerObj = {
              type: (data.offer.type || 'offer') as RTCSdpType,
              sdp: data.offer.sdp,
            };
            this.lastAppliedRemoteSdp = offerObj.sdp;
            await pc.setRemoteDescription(new RTCSessionDescription(offerObj));
            this.isRemoteDescReady = true;
            await this.flushPendingRemoteIceCandidates(pc);
            const reOfferIsVideo =
              data.callType === 'video' || this.activeFirestoreCallType === 'video';
            const readyStream = await this.ensureLocalStream(
              reOfferIsVideo,
              this.roomParticipants.length > 2
            );
            this.ensureVideoTransceiversSendRecv(pc, readyStream, reOfferIsVideo);
            const answerDesc = await pc.createAnswer();
            this.lastSentLocalAnswerSdp = answerDesc.sdp || '';
            await pc.setLocalDescription(answerDesc);
            if (this.roomParticipants.length > 2 && reOfferIsVideo) {
              await this.applyGroupVideoResolutionLimit();
            }
            await updateDoc(callDocRef, {
              answer: { type: answerDesc.type, sdp: answerDesc.sdp || '' },
              renegotiateBy: this.myNrp,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            console.error('Error applying re-offer SDP:', err);
          } finally {
            this.isSettingRemoteDesc = false;
          }
        }

        if (role === 'caller') {
          if (pc && Array.isArray(data.calleeIce)) {
            this.ingestRemoteIceArray(pc, data.calleeIce);
          }
        } else if (role === 'callee') {
          if (this.incomingFirestoreCall?.callId === callId && Array.isArray(data.callerIce)) {
            this.incomingFirestoreCall.callerIce = data.callerIce;
          }
          if (pc && Array.isArray(data.callerIce)) {
            this.ingestRemoteIceArray(pc, data.callerIce);
          }
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, `waau_calls/${callId}`);
        } catch (e) {
          console.error('Firestore call doc listener error:', e);
        }
      }
    );
  }

  private ingestRemoteIceArray(pc: RTCPeerConnection | null, list: any[]) {
    for (const rawCand of list) {
      this.processRemoteIceCandidate(pc, rawCand);
    }
  }

  private processRemoteIceCandidate(
    pc: RTCPeerConnection | null,
    rawCand: any,
    docId?: string
  ) {
    if (!rawCand || typeof rawCand.candidate !== 'string' || !rawCand.candidate) return;
    if (docId) {
      if (this.processedCandidateIds.has(docId)) return;
      this.processedCandidateIds.add(docId);
    }

    const sdpMid = rawCand.sdpMid ?? null;
    const sdpMLineIndex =
      typeof rawCand.sdpMLineIndex === 'number' ? rawCand.sdpMLineIndex : null;
    const contentKey = `${rawCand.candidate}|${sdpMid ?? ''}|${sdpMLineIndex ?? ''}`;
    if (this.processedCandidateKeys.has(contentKey)) return;
    this.processedCandidateKeys.add(contentKey);

    this.remoteIceReceivedCount += 1;
    if (rawCand.candidate.includes(' typ relay ')) {
      this.hasRemoteRelayCandidate = true;
    }
    const candidateInit: RTCIceCandidateInit = {
      candidate: rawCand.candidate,
      sdpMid,
      sdpMLineIndex,
    };

    if (
      pc &&
      this.isRemoteDescReady &&
      (pc.currentRemoteDescription || pc.remoteDescription) &&
      pc.signalingState !== 'closed'
    ) {
      pc.addIceCandidate(new RTCIceCandidate(candidateInit)).catch((err) => {
        console.error('addIceCandidate error:', err);
      });
    } else {
      this.pendingRemoteIceCandidates.push(candidateInit);
    }
  }

  private subscribeToFirestoreCandidates(callId: string, role: 'caller' | 'callee') {
    if (this.firestoreCandidatesUnsub) {
      this.firestoreCandidatesUnsub();
      this.firestoreCandidatesUnsub = null;
    }

    // Caller listens to calleeCandidates; Callee listens to callerCandidates
    const remoteSubcollection = role === 'caller' ? 'calleeCandidates' : 'callerCandidates';
    const q = query(
      collection(db, 'waau_calls', callId, remoteSubcollection),
      limit(100)
    );

    this.firestoreCandidatesUnsub = onSnapshot(
      q,
      (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          this.processRemoteIceCandidate(this.firestorePc, change.doc.data(), change.doc.id);
        });
      },
      (error) => {
        try {
          handleFirestoreError(
            error,
            OperationType.LIST,
            `waau_calls/${callId}/${remoteSubcollection}`
          );
        } catch (e) {
          console.error('Firestore ICE candidates listener error:', e);
        }
      }
    );
  }

  private async flushPendingRemoteIceCandidates(pc: RTCPeerConnection) {
    if ((!pc.currentRemoteDescription && !pc.remoteDescription) || pc.signalingState === 'closed') {
      return;
    }
    const queued = [...this.pendingRemoteIceCandidates];
    this.pendingRemoteIceCandidates = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (err) {
        console.error('Queued addIceCandidate error:', err);
      }
    }
  }

  private async writeFirestoreIceCandidate(
    callId: string,
    role: 'caller' | 'callee',
    candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }
  ) {
    if (!candidate.candidate || this.endedFirestoreCallIds.has(callId)) return;
    const localSubcollection = role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
    const arrayField = role === 'caller' ? 'callerIce' : 'calleeIce';

    const plainForArray = {
      candidate: String(candidate.candidate).slice(0, 4096),
      sdpMid: candidate.sdpMid ? String(candidate.sdpMid).slice(0, 64) : null,
      sdpMLineIndex:
        typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : null,
    };

    const plainForSubcol = {
      ...plainForArray,
      createdAt: serverTimestamp(),
    };

    const tasks: Promise<any>[] = [
      addDoc(collection(db, 'waau_calls', callId, localSubcollection), plainForSubcol).catch(
        (error) => {
          if (!this.isEndingCall) {
            console.error(`Failed writing ICE candidate to ${localSubcollection}:`, error);
          }
        }
      ),
    ];

    if (this.localIceArrayCount < 55) {
      this.localIceArrayCount += 1;
      tasks.push(
        updateDoc(doc(db, 'waau_calls', callId), {
          [arrayField]: arrayUnion(plainForArray),
          updatedAt: serverTimestamp(),
        }).catch((error) => {
          if (!this.isEndingCall) {
            console.warn(`Failed appending ICE candidate to ${arrayField}:`, error);
          }
        })
      );
    }

    await Promise.all(tasks);
  }

  private async flushBufferedLocalIceCandidates(
    callId: string,
    role: 'caller' | 'callee'
  ) {
    const list = [...this.bufferedLocalIceCandidates];
    this.bufferedLocalIceCandidates = [];
    for (const cand of list) {
      await this.writeFirestoreIceCandidate(callId, role, {
        candidate: cand.candidate || '',
        sdpMid: cand.sdpMid ?? null,
        sdpMLineIndex: typeof cand.sdpMLineIndex === 'number' ? cand.sdpMLineIndex : null,
      });
    }
  }

  public isIncomingGroupCall(): boolean {
    return Boolean(
      this.incomingFirestoreCall?.mode === 'livekit' ||
        this.incomingFirestoreCall?.livekitRoomName ||
        (this.incomingFirestoreCall?.participants?.length || 0) > 2 ||
        this.incomingFirestoreCall?.offer?.sdp === 'livekit-group-invite' ||
        this.roomParticipants.length > 2
    );
  }

  public async ensureLocalStream(
    isVideo: boolean,
    forceGroupLimit: boolean = false
  ): Promise<MediaStream> {
    const isGroup =
      forceGroupLimit ||
      this.roomParticipants.length > 2 ||
      this.getActiveCallParticipantNrps().length > 2 ||
      this.extraMeshPeers.size > 0;

    const existing = this.localStream;
    const liveAudioTracks = existing
      ? existing.getAudioTracks().filter((t) => t.readyState === 'live')
      : [];
    const liveVideoTracks = existing
      ? existing.getVideoTracks().filter((t) => t.readyState === 'live')
      : [];

    if (liveAudioTracks.length > 0 && (!isVideo || liveVideoTracks.length > 0)) {
      if (isVideo && isGroup) {
        await this.applyGroupVideoResolutionLimit();
      }
      return existing!;
    }

    const groupVideoConstraint: MediaTrackConstraints = {
      facingMode: 'user',
      width: { ideal: 480, max: 480 },
      height: { ideal: 360, max: 360 },
      frameRate: { ideal: 15, max: 15 },
    };
    const needAudio = liveAudioTracks.length === 0;
    const needVideo = isVideo && liveVideoTracks.length === 0;

    let acquiredStream: MediaStream | null = null;
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({
        audio: needAudio,
        video: needVideo ? (isGroup ? groupVideoConstraint : { facingMode: 'user' }) : false,
      });
    } catch {
      if (needVideo) {
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            audio: needAudio,
            video: isGroup
              ? { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 15 } }
              : true,
          });
        } catch {
          try {
            acquiredStream = await navigator.mediaDevices.getUserMedia({
              audio: needAudio,
              video: true,
            });
          } catch {
            if (needAudio) {
              acquiredStream = await navigator.mediaDevices.getUserMedia({
                audio: true,
                video: false,
              });
            }
          }
        }
      }
    }

    const mergedTracks: MediaStreamTrack[] = [
      ...liveAudioTracks,
      ...liveVideoTracks,
      ...(acquiredStream
        ? acquiredStream.getTracks().filter((t) => t.readyState === 'live')
        : []),
    ];

    const merged = new MediaStream(mergedTracks);
    this.localStream = merged;
    if (isVideo && isGroup) {
      await this.applyGroupVideoResolutionLimit();
    }
    this.onLocalStreamUpdatedCallback?.(merged);
    return merged;
  }

  private ensureVideoTransceiversSendRecv(
    pc: RTCPeerConnection,
    localStream: MediaStream,
    isVideo: boolean
  ) {
    if (!pc || pc.signalingState === 'closed') return;

    const liveAudio = localStream.getAudioTracks().find((t) => t.readyState === 'live');
    const liveVideo = isVideo
      ? localStream.getVideoTracks().find((t) => t.readyState === 'live')
      : undefined;

    const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
    const hasAudioSender = senders.some((s) => s.track?.kind === 'audio');
    const hasVideoSender = senders.some((s) => s.track?.kind === 'video');

    if (liveAudio && !hasAudioSender) {
      const emptyAudioSender = senders.find((s) => !s.track);
      if (emptyAudioSender && typeof emptyAudioSender.replaceTrack === 'function') {
        void emptyAudioSender.replaceTrack(liveAudio).catch(() => {});
      } else {
        try {
          pc.addTrack(liveAudio, localStream);
        } catch (e) {}
      }
    }

    if (isVideo && liveVideo) {
      const transceivers = typeof pc.getTransceivers === 'function' ? pc.getTransceivers() : [];
      let matchedVideoTransceiver = false;
      for (const tr of transceivers) {
        const kind = tr.sender?.track?.kind || tr.receiver?.track?.kind || '';
        if (kind === 'video') {
          matchedVideoTransceiver = true;
          if (tr.direction === 'recvonly' || tr.direction === 'inactive') {
            try {
              tr.direction = 'sendrecv';
            } catch (e) {}
          }
          if (
            (!tr.sender.track || tr.sender.track.readyState !== 'live') &&
            typeof tr.sender.replaceTrack === 'function'
          ) {
            void tr.sender.replaceTrack(liveVideo).catch(() => {});
          }
        }
      }
      if (!matchedVideoTransceiver && !hasVideoSender) {
        try {
          pc.addTrack(liveVideo, localStream);
        } catch (e) {}
      }
    }
  }

  private refreshPeerVideoElement(targetNrp: string, stream: MediaStream) {
    if (typeof document === 'undefined') return;
    const cleanTarget = normalizeNrp(targetNrp);
    const matchedEls = Array.from(
      document.querySelectorAll(`video[data-peer-nrp="${cleanTarget}"]`)
    ) as HTMLVideoElement[];

    if (matchedEls.length === 0 && cleanTarget === normalizeNrp(this.activeCallPeerNrp)) {
      const primaryEls = Array.from(
        document.querySelectorAll('video[data-waau-call-media="true"]')
      ) as HTMLVideoElement[];
      matchedEls.push(...primaryEls);
    }

    matchedEls.forEach((videoEl) => {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      } else if (videoEl.videoWidth === 0 || videoEl.readyState < 2) {
        videoEl.srcObject = null;
        videoEl.srcObject = stream;
      }
      videoEl.poster =
        'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      videoEl.controls = false;
      videoEl.playsInline = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('autoplay', '');
      videoEl.muted = false;
      videoEl.volume = 1.0;
      videoEl.play().catch(() => {
        videoEl.muted = true;
        videoEl.play().catch(() => {});
      });
    });
  }

  private createPeerConnectionForTarget(
    targetNrp: string,
    localStream: MediaStream,
    isVideo: boolean,
    handlers: {
      isCurrent: () => boolean;
      getRemoteStream: () => MediaStream | null;
      setRemoteStream: (stream: MediaStream) => void;
      onTrackReady: (stream: MediaStream, event: RTCTrackEvent) => void;
      onTrackUnmute: (stream: MediaStream, track: MediaStreamTrack) => void;
      onIceCandidate: (
        plain: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null },
        isRelay: boolean
      ) => void;
      onIceCandidateError?: (errStr: string) => void;
      onStateChange: () => void;
    }
  ): RTCPeerConnection {
    const cleanTarget = normalizeNrp(targetNrp);
    const pc = new RTCPeerConnection({
      iceServers: DEFAULT_ICE_SERVERS,
      iceTransportPolicy: 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 10,
    });

    // Attach all local audio & video tracks BEFORE creating Offer/Answer
    localStream.getTracks().forEach((track) => {
      if (track.readyState !== 'ended') {
        pc.addTrack(track, localStream);
      }
    });
    this.ensureVideoTransceiversSendRecv(pc, localStream, isVideo);

    pc.ontrack = (event) => {
      if (!handlers.isCurrent()) return;
      const incomingStream = event.streams && event.streams[0] ? event.streams[0] : null;
      let targetStream = handlers.getRemoteStream();
      if (!targetStream) {
        targetStream = incomingStream || new MediaStream();
        handlers.setRemoteStream(targetStream);
      } else if (incomingStream && incomingStream !== targetStream) {
        incomingStream.getTracks().forEach((t) => {
          if (!targetStream!.getTracks().some((et) => et.id === t.id)) {
            targetStream!.addTrack(t);
          }
        });
      }
      if (event.track && !targetStream.getTracks().some((et) => et.id === event.track.id)) {
        targetStream.addTrack(event.track);
      }

      if (cleanTarget) {
        this.remoteStreamsByNrp[cleanTarget] = targetStream;
      }

      if (event.track && !(event.track as any).__waauUnmuteBound) {
        (event.track as any).__waauUnmuteBound = true;
        const handleUnmute = () => {
          if (!handlers.isCurrent()) return;
          const activeStream = handlers.getRemoteStream() || targetStream!;
          if (cleanTarget) {
            this.remoteStreamsByNrp[cleanTarget] = activeStream;
            this.refreshPeerVideoElement(cleanTarget, activeStream);
          }
          handlers.onTrackUnmute(activeStream, event.track);
        };
        event.track.onunmute = handleUnmute;
        event.track.addEventListener('unmute', handleUnmute);
      }

      handlers.onTrackReady(targetStream, event);
    };

    pc.onicecandidate = (event) => {
      if (!handlers.isCurrent() || !event.candidate || !event.candidate.candidate) return;
      const isRelay =
        event.candidate.type === 'relay' ||
        event.candidate.candidate.includes(' typ relay ');
      const plain = {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid ?? null,
        sdpMLineIndex:
          typeof event.candidate.sdpMLineIndex === 'number'
            ? event.candidate.sdpMLineIndex
            : null,
      };
      handlers.onIceCandidate(plain, isRelay);
    };

    pc.onicecandidateerror = (e: any) => {
      if (!handlers.isCurrent()) return;
      const errStr = `${e?.errorCode ?? ''} (${e?.url ?? ''}): ${e?.errorText ?? ''}`.trim();
      if (errStr) {
        handlers.onIceCandidateError?.(errStr);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (handlers.isCurrent()) handlers.onStateChange();
    };
    pc.onconnectionstatechange = () => {
      if (handlers.isCurrent()) handlers.onStateChange();
    };

    return pc;
  }

  private createFirestorePeerConnection(
    callId: string,
    peerNrp: string,
    localStream: MediaStream,
    callType: 'voice' | 'video',
    role: 'caller' | 'callee'
  ): RTCPeerConnection {
    if (this.firestorePc) {
      try {
        this.firestorePc.close();
      } catch (e) {}
      this.firestorePc = null;
    }

    const cleanPeer = normalizeNrp(peerNrp);
    this.activeFirestoreCallType = callType;
    this.remoteStream = null;
    this.pendingRemoteIceCandidates = [];
    this.processedCandidateIds.clear();
    this.processedCandidateKeys.clear();
    this.lastAppliedRemoteSdp = '';
    this.lastSentLocalOfferSdp = '';
    this.lastSentLocalAnswerSdp = '';
    this.isRemoteDescReady = false;
    this.isSettingRemoteDesc = false;
    this.hasAlertedCallTimeout = false;
    this.hasRun5sIceRestart = false;
    this.localIceSentCount = 0;
    this.localIceArrayCount = 0;
    this.remoteIceReceivedCount = 0;
    this.hasLocalRelayCandidate = false;
    this.hasRemoteRelayCandidate = false;
    this.lastIceError = '';

    const pc = this.createPeerConnectionForTarget(cleanPeer, localStream, callType === 'video', {
      isCurrent: () => this.firestorePc === pc,
      getRemoteStream: () => this.remoteStream,
      setRemoteStream: (stream) => {
        this.remoteStream = stream;
      },
      onTrackReady: (stream, event) => {
        this.hasPeerSignaledCall = true;
        this.clearCallRetryTimers();

        if (event.track?.kind === 'video' && this.activeFirestoreCallType !== 'video') {
          this.handleRemoteUpgradedToVideo();
        }

        stream.getTracks().forEach((track) => {
          if (!(track as any).__waauEndedBound) {
            (track as any).__waauEndedBound = true;
            track.addEventListener('ended', () => {
              if (this.firestorePc !== pc) return;
              const allEnded = this.remoteStream?.getTracks().every((t) => t.readyState === 'ended');
              if (allEnded && this.isMediaActuallyConnected) {
                setTimeout(() => {
                  if (this.firestorePc === pc && !this.isEndingCall) {
                    this.handleRemoteCallTerminated(peerNrp);
                  }
                }, 600);
              }
            });
          }
        });

        this.attachStreamToRemoteAudioElement(stream, this.activeFirestoreCallType);
        this.refreshPeerVideoElement(cleanPeer, stream);
        this.emitRemoteStreamsByNrp();
        this.onRemoteStreamCallback?.(stream);
        this.emitAllCallPeers();
        this.evaluateFirestorePcState(pc, peerNrp);
      },
      onTrackUnmute: (stream) => {
        this.attachStreamToRemoteAudioElement(stream, this.activeFirestoreCallType);
        this.emitRemoteStreamsByNrp();
        this.onRemoteStreamCallback?.(stream);
        this.emitAllCallPeers();
      },
      onIceCandidate: (plainCandidate, isRelay) => {
        if (isRelay) {
          this.hasLocalRelayCandidate = true;
        }
        this.localIceSentCount += 1;
        if (this.callDocCreated) {
          void this.writeFirestoreIceCandidate(callId, role, plainCandidate);
        } else {
          this.bufferedLocalIceCandidates.push(plainCandidate);
        }
      },
      onIceCandidateError: (errStr) => {
        this.lastIceError = errStr;
        console.warn('WebRTC ICE candidate error:', errStr);
      },
      onStateChange: () => {
        this.evaluateFirestorePcState(pc, peerNrp);
      },
    });

    this.firestorePc = pc;
    return pc;
  }

  private clearFirestoreConnectMonitors() {
    if (this.firestoreConnectWatchdogTimer) {
      clearTimeout(this.firestoreConnectWatchdogTimer);
      this.firestoreConnectWatchdogTimer = null;
    }
    if (this.firestoreIceRestartTimer) {
      clearTimeout(this.firestoreIceRestartTimer);
      this.firestoreIceRestartTimer = null;
    }
    if (this.firestoreStatsMonitorInterval) {
      clearInterval(this.firestoreStatsMonitorInterval);
      this.firestoreStatsMonitorInterval = null;
    }
  }

  private markFirestoreMediaConnected(pc: RTCPeerConnection, peerNrp: string) {
    if (this.firestorePc !== pc || this.isEndingCall) return;
    this.hasPeerSignaledCall = true;
    this.primaryPeerCallStatus = 'connected';
    this.clearFirestoreConnectMonitors();
    if (this.iceDisconnectedTimer) {
      clearTimeout(this.iceDisconnectedTimer);
      this.iceDisconnectedTimer = null;
    }
    if (!this.isMediaActuallyConnected) {
      this.isCallConnected = true;
      this.isMediaActuallyConnected = true;
      this.clearCallRetryTimers();
      soundManager.stopAllRingtones();
      if (this.remoteStream) {
        this.attachStreamToRemoteAudioElement(this.remoteStream, this.activeFirestoreCallType);
        this.onRemoteStreamCallback?.(this.remoteStream);
      }
      console.log('Firestore WebRTC ICE connected/completed for NRP:', peerNrp, {
        ice: pc.iceConnectionState,
        conn: pc.connectionState,
      });
      this.onCallMediaConnectedCallback?.(peerNrp);
    }
    this.emitAllCallPeers();
  }

  private startFirestoreConnectMonitor(pc: RTCPeerConnection, peerNrp: string) {
    this.clearFirestoreConnectMonitors();

    this.firestoreStatsMonitorInterval = setInterval(async () => {
      if (this.firestorePc !== pc || this.isEndingCall || this.isMediaActuallyConnected) {
        if (this.firestoreStatsMonitorInterval) {
          clearInterval(this.firestoreStatsMonitorInterval);
          this.firestoreStatsMonitorInterval = null;
        }
        return;
      }

      const ice = pc.iceConnectionState;
      const conn = pc.connectionState;
      if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
        this.markFirestoreMediaConnected(pc, peerNrp);
        return;
      }

      if (typeof pc.getStats === 'function') {
        try {
          const stats = await pc.getStats();
          let activePairSucceeded = false;
          stats.forEach((report: any) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              activePairSucceeded = true;
            }
            if (
              report.type === 'inbound-rtp' &&
              (report.kind === 'audio' || report.kind === 'video') &&
              report.bytesReceived > 0
            ) {
              activePairSucceeded = true;
            }
          });
          if (activePairSucceeded && this.firestorePc === pc && !this.isEndingCall) {
            this.markFirestoreMediaConnected(pc, peerNrp);
          }
        } catch (e) {}
      }
    }, 500);

    // 5-second automatic restartIce() if still stuck in 'checking'
    this.firestoreIceRestartTimer = setTimeout(() => {
      this.firestoreIceRestartTimer = null;
      if (
        this.firestorePc !== pc ||
        this.isEndingCall ||
        this.isMediaActuallyConnected ||
        this.hasRun5sIceRestart
      ) {
        return;
      }
      if (pc.iceConnectionState === 'checking' || pc.iceConnectionState === 'new') {
        this.hasRun5sIceRestart = true;
        console.warn('WebRTC stuck at checking at 5s -> calling pc.restartIce()');
        try {
          if (typeof (pc as any).restartIce === 'function') {
            (pc as any).restartIce();
          }
        } catch (e) {}
        if (this.firestoreCallRole === 'caller' && pc.signalingState === 'stable') {
          void this.triggerFirestoreIceRestart(pc);
        }
      }
    }, 5000);

    // 15-second diagnostic alert if still stuck connecting after answering
    this.firestoreConnectWatchdogTimer = setTimeout(async () => {
      this.firestoreConnectWatchdogTimer = null;
      if (
        this.firestorePc !== pc ||
        this.isEndingCall ||
        this.isMediaActuallyConnected ||
        this.hasAlertedCallTimeout
      ) {
        return;
      }
      this.hasAlertedCallTimeout = true;
      let statsHasRelay = false;
      if (typeof pc.getStats === 'function') {
        try {
          const stats = await pc.getStats();
          stats.forEach((report: any) => {
            if (
              (report.type === 'local-candidate' || report.type === 'remote-candidate') &&
              report.candidateType === 'relay'
            ) {
              statsHasRelay = true;
            }
          });
        } catch (e) {}
      }
      const relayActive =
        this.hasLocalRelayCandidate || this.hasRemoteRelayCandidate || statsHasRelay;
      const hasRemoteDesc = Boolean(pc.currentRemoteDescription || pc.remoteDescription);
      const diag = [
        `Koneksi media WebRTC tertahan > 15 detik.`,
        `Relay aktif: ${relayActive ? 'Ya' : 'Tidak'}`,
        `Kandidat Terkirim: ${this.localIceSentCount} | Diterima: ${this.remoteIceReceivedCount}`,
        `lastIceError: ${this.lastIceError || 'Tidak ada'}`,
        `Peran: ${this.firestoreCallRole === 'caller' ? 'Penelepon' : 'Penerima'}`,
        `iceConnectionState: ${pc.iceConnectionState}`,
        `connectionState: ${pc.connectionState}`,
        `signalingState: ${pc.signalingState}`,
        `remoteDescription: ${hasRemoteDesc ? 'Sudah terisi' : 'BELUM terisi'}`,
        `Antrean ICE pending: ${this.pendingRemoteIceCandidates.length}`,
      ].join('\n');
      console.error('WebRTC 15s watchdog diagnostic:\n' + diag);
    }, 15000);
  }

  private evaluateFirestorePcState(pc: RTCPeerConnection, peerNrp: string) {
    if (this.firestorePc !== pc || this.isEndingCall) return;
    const ice = pc.iceConnectionState;
    const conn = pc.connectionState;

    if (ice === 'checking') {
      this.hasPeerSignaledCall = true;
    }

    if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
      this.markFirestoreMediaConnected(pc, peerNrp);
      return;
    }

    if (ice === 'closed' || conn === 'closed') {
      this.handleRemoteCallTerminated(peerNrp);
      return;
    }

    if (ice === 'failed' || conn === 'failed') {
      try {
        if (typeof (pc as any).restartIce === 'function') {
          (pc as any).restartIce();
        }
      } catch (e) {}
      if (!this.iceRestartTried) {
        this.iceRestartTried = true;
        void this.triggerFirestoreIceRestart(pc);
      }
    } else if (ice === 'disconnected' || conn === 'disconnected') {
      if (!this.iceRestartTried) {
        this.iceRestartTried = true;
        void this.triggerFirestoreIceRestart(pc);
      }
    }

    if (ice === 'disconnected' || ice === 'failed' || conn === 'disconnected' || conn === 'failed') {
      if (!this.iceDisconnectedTimer && (this.isMediaActuallyConnected || this.hasPeerSignaledCall)) {
        this.iceDisconnectedTimer = setTimeout(() => {
          this.iceDisconnectedTimer = null;
          if (this.firestorePc !== pc || this.isEndingCall) return;
          const curIce = pc.iceConnectionState;
          const curConn = pc.connectionState;
          if (
            curIce === 'disconnected' ||
            curIce === 'failed' ||
            curIce === 'closed' ||
            curConn === 'disconnected' ||
            curConn === 'failed' ||
            curConn === 'closed'
          ) {
            this.handleRemoteCallTerminated(peerNrp);
          }
        }, 8000);
      }
    }
  }

  private async triggerFirestoreIceRestart(pc: RTCPeerConnection) {
    if (pc.signalingState === 'closed' || !this.activeFirestoreCallId) return;
    try {
      if (typeof (pc as any).restartIce === 'function') {
        (pc as any).restartIce();
      }
      const offerDesc = await pc.createOffer({ iceRestart: true });
      if (this.firestoreCallRole === 'caller') {
        this.lastSentLocalOfferSdp = offerDesc.sdp || '';
        await pc.setLocalDescription(offerDesc);
        await updateDoc(doc(db, 'waau_calls', this.activeFirestoreCallId), {
          offer: { type: offerDesc.type, sdp: offerDesc.sdp || '' },
          renegotiateBy: this.myNrp,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.error('Firestore WebRTC ICE restart error:', err);
    }
  }

  private async answerFirestoreCall(callId: string, stream: MediaStream) {
    let incoming = this.incomingFirestoreCall;
    if (!incoming || incoming.callId !== callId) {
      // Fallback: fetch latest call document from Firestore if needed
      try {
        const snap = await getDoc(doc(db, 'waau_calls', callId));
        if (snap.exists()) {
          const d = snap.data();
          if (d?.offer?.sdp) {
            incoming = {
              callId,
              roomId: typeof d.roomId === 'string' ? d.roomId : undefined,
              mode: d.mode === 'livekit' ? 'livekit' : undefined,
              livekitRoomName: typeof d.livekitRoomName === 'string' ? d.livekitRoomName : undefined,
              participants: Array.isArray(d.participants) ? d.participants : undefined,
              callerNrp: normalizeNrp(d.callerNrp || ''),
              callerName: d.callerName || 'Prajurit',
              callerRank: d.callerRank || 'Prajurit AU',
              callerAvatar: d.callerAvatar || '',
              callType: d.callType === 'video' ? 'video' : 'voice',
              offer: { type: (d.offer.type || 'offer') as RTCSdpType, sdp: d.offer.sdp },
              callerIce: Array.isArray(d.callerIce) ? d.callerIce : undefined,
            };
          }
        }
      } catch (err) {
        console.error('Failed reading call offer from Firestore:', err);
      }
    }
    if (!incoming || incoming.callId !== callId) return;
    if (this.isEndingCall) return;

    if (stream) {
      this.localStream = stream;
    }
    this.callAnsweredAt = Date.now();
    this.callDocCreated = true;
    this.bufferedLocalIceCandidates = [];
    this.activeFirestoreCallId = callId;
    this.activeFirestoreCallType = incoming.callType;
    this.activeCallPeerNrp = incoming.callerNrp;
    this.firestoreCallRole = 'callee';
    this.primaryPeerCallStatus = 'connecting';
    const resolvedLkRoom = incoming.livekitRoomName || incoming.roomId || '';
    if (resolvedLkRoom) {
      this.activeRoomId = resolvedLkRoom;
    } else if (!this.activeRoomId) {
      this.activeRoomId = `room_${Date.now()}_${incoming.callerNrp}`;
    }
    if (Array.isArray(incoming.participants) && incoming.participants.length >= 2) {
      this.roomParticipants = incoming.participants;
    } else {
      this.roomParticipants = [incoming.callerNrp, this.myNrp];
    }

    const isDedicatedGroupInvite =
      incoming.offer?.sdp === 'livekit-group-invite' || callId.startsWith('lk_');

    // ALL calls (both 1-on-1 [2 participants] and Group [3-4 participants]) run 100% on LiveKit Cloud
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
    }
    this.localStream = null;
    this.incomingFirestoreCall = null;

    void updateDoc(doc(db, 'waau_calls', callId), {
      status: 'answered',
      answer: { type: 'answer', sdp: 'livekit-joined' },
      calleeIce: [],
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    if (isDedicatedGroupInvite) {
      // Dedicated group invite doc for 3rd/4th peer can be cleaned up shortly after answering
      this.endedFirestoreCallIds.add(callId);
      setTimeout(() => void this.deleteFirestoreCall(callId), 2000);
    } else {
      // Keep primary 1-on-1 waau_calls doc alive so either peer can hang up or invite + Peserta cleanly
      this.subscribeToFirestoreCallDoc(callId, incoming.callerNrp, 'callee');
    }

    await this.joinLiveKitRoom(
      resolvedLkRoom || `waau-${Date.now()}`,
      incoming.callType,
      this.roomParticipants
    );
  }

  private async deleteFirestoreCall(callId: string): Promise<void> {
    if (!callId) return;
    for (const subcol of ['callerCandidates', 'calleeCandidates']) {
      try {
        const candSnap = await getDocs(
          query(collection(db, 'waau_calls', callId, subcol), limit(100))
        );
        await Promise.all(
          candSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {}))
        );
      } catch (e) {}
    }

    try {
      await deleteDoc(doc(db, 'waau_calls', callId));
    } catch (e) {}
  }

  public updateLocalProfile(profile: UserProfile) {
    this.myProfile = profile;
    void this.syncMyProfileToFirestore(true);
    this.connections.forEach((conn) => {
      if (this.isDataConnHealthy(conn)) {
        try {
          conn.send({
            type: 'WAU_PROFILE_SYNC',
            nrp: this.myNrp,
            name: profile.name,
            rank: profile.rank,
            unit: profile.unit,
            avatar: profile.avatar,
            statusText: profile.statusText || '',
            showOnline: this.showOnlinePresence,
          });
        } catch (e) {}
      }
    });
  }

  private ensureOutboxRetryLoop() {
    if (this.outboxRetryInterval) return;
    if (this.outboxQueue.length === 0 && this.pendingAckMap.size === 0) return;

    this.outboxRetryInterval = setInterval(() => {
      const now = Date.now();

      this.outboxQueue = this.outboxQueue.filter((item) => {
        if (item.packet?.type === 'CALL_SIGNAL') {
          return now - item.createdAt < 10000;
        }
        return item.attempts < 25;
      });

      this.pendingAckMap.forEach((pending, msgId) => {
        if (now - pending.sentAt >= 4000) {
          this.pendingAckMap.delete(msgId);
          if (pending.attempts < 15) {
            this.evictDataConn(pending.peerNrp);
            this.outboxQueue.push({
              peerNrp: pending.peerNrp,
              packet: pending.packet,
              createdAt: now,
              attempts: pending.attempts,
            });
          }
        }
      });

      if (!this.peerRef.current || !this.peerRef.current.open || this.peerRef.current.disconnected) {
        this.ensureConnected();
      }

      if (this.outboxQueue.length === 0 && this.pendingAckMap.size === 0) {
        clearInterval(this.outboxRetryInterval);
        this.outboxRetryInterval = null;
        return;
      }

      this.flushOutboxQueue();
    }, 3000);
  }

  private connectPeer() {
    if (!this.myNrp) return;
    if (this.isConnectingRef.current) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }

    this.clearReconnectTimers();
    this.clearAllDataConnections();

    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }

    this.isConnectingRef.current = true;
    const peerId = formatPeerId(this.myNrp);
    this.onConnectionStatusCallback?.(this.isFirestoreSignalingActive ? 'connected' : 'connecting');

    this.connectGuardTimer = setTimeout(() => {
      this.connectGuardTimer = null;
      if (this.isConnectingRef.current && (!this.peerRef.current || !this.peerRef.current.open)) {
        this.isConnectingRef.current = false;
      }
    }, 12000);

    const peer = new Peer(peerId, {
      pingInterval: 5000,
      config: {
        iceServers: DEFAULT_ICE_SERVERS,
        iceTransportPolicy: 'all',
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
        iceCandidatePoolSize: 10,
      },
    });
    this.peerRef.current = peer;

    peer.on('open', (id) => {
      if (this.peerRef.current !== peer) return;
      console.log('Peer connected to PeerJS with ID:', id);
      if (this.connectGuardTimer) {
        clearTimeout(this.connectGuardTimer);
        this.connectGuardTimer = null;
      }
      this.isConnectingRef.current = false;
      this.peerReconnectAttempts = 0;
      this.onConnectionStatusCallback?.('connected');

      try {
        (window as any).AndroidBridge?.registerPeerId?.(id);
      } catch (err) {
        console.warn('AndroidBridge registerPeerId error:', err);
      }

      if (this.pendingAnswerStream && this.activeCall && !this.firestorePc && !this.isMediaActuallyConnected) {
        const queuedStream = this.pendingAnswerStream;
        this.pendingAnswerStream = null;
        try {
          this.activeCall.answer(queuedStream);
          this.attachMediaConnectionMonitor(this.activeCall, normalizeNrp(this.activeCall.peer));
          void this.sendCallSignal(normalizeNrp(this.activeCall.peer), 'ANSWERED');
        } catch (e) {}
      }

      this.flushPendingOpenTasks();
      this.flushOutboxQueue();
    });

    peer.on('connection', (conn) => {
      if (this.peerRef.current !== peer) return;
      if (this.myProfile) {
        this.setupConnectionHandlers(conn, this.myProfile);
      }
    });

    peer.on('call', (incomingCall) => {
      const callerPeerId = incomingCall.peer;
      const callerNrp = normalizeNrp(callerPeerId);
      const isVideo = incomingCall.metadata?.type === 'video';
      const callerName = incomingCall.metadata?.callerName || `Prajurit (${callerNrp})`;
      const callType = isVideo ? 'video' : 'audio';

      if (this.isCallerRecentlyRejected(callerNrp)) {
        try {
          incomingCall.close();
        } catch (e) {}
        void this.sendCallSignal(callerNrp, 'HANGUP');
        return;
      }

      // If Firestore WebRTC already owns a call with this caller, do not duplicate
      if (this.firestorePc || this.incomingFirestoreCall?.callerNrp === callerNrp) {
        try {
          incomingCall.close();
        } catch (e) {}
        return;
      }

      const alreadyAnsweredThisCaller =
        this.callAnsweredAt > 0 &&
        this.localStream &&
        !this.isEndingCall &&
        this.activeCallPeerNrp === callerNrp;

      if (this.activeCall && this.activeCall !== incomingCall) {
        const prev = this.activeCall;
        this.activeCall = null;
        try {
          prev.removeAllListeners?.();
          prev.close();
        } catch (e) {}
      }

      this.activeCall = incomingCall;
      this.activeCallPeerNrp = callerNrp;
      this.remoteStream = null;
      this.isCallConnected = false;
      this.isMediaActuallyConnected = false;
      this.hasPeerSignaledCall = true;
      this.isEndingCall = false;
      this.iceRestartTried = false;
      this.clearPendingHangupSignals(callerNrp);

      this.bindMediaCallEvents(incomingCall, callerNrp);

      if (this.pendingAnswerStream || alreadyAnsweredThisCaller) {
        const streamToAnswer = this.pendingAnswerStream || this.localStream!;
        this.pendingAnswerStream = null;
        if (!this.callAnsweredAt) {
          this.callAnsweredAt = Date.now();
        }
        soundManager.stopAllRingtones();
        try {
          (window as any).AndroidBridge?.stopRingtone?.();
        } catch (e) {}
        incomingCall.answer(streamToAnswer);
        this.attachMediaConnectionMonitor(incomingCall, callerNrp);
        void this.sendCallSignal(callerNrp, 'ANSWERED');
        return;
      }

      if (this.onIncomingCallCallback) {
        this.onIncomingCallCallback(incomingCall, callerNrp, isVideo);
      }

      this.waitForPeerOpenAndNotifyReady(callerName, callerNrp, callType, false, () => {});
    });

    peer.on('disconnected', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
      if (!peer.destroyed && this.peerReconnectAttempts < 3) {
        this.peerReconnectAttempts += 1;
        if (!this.isFirestoreSignalingActive) {
          this.onConnectionStatusCallback?.('connecting');
        }
        setTimeout(() => {
          if (this.peerRef.current === peer && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch (e) {
              this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
            }
          }
        }, 600);
        return;
      }
      this.peerReconnectAttempts = 0;
      this.destroyAndScheduleReconnect(2500);
    });

    peer.on('close', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
    });

    peer.on('error', (err: any) => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;

      if (err.type === 'peer-unavailable') {
        return;
      }

      if (err.type === 'unavailable-id') {
        this.destroyAndScheduleReconnect(3500);
        return;
      }

      if (
        err.type === 'network' ||
        err.type === 'server-error' ||
        err.type === 'socket-error' ||
        err.type === 'socket-closed'
      ) {
        this.destroyAndScheduleReconnect(2000);
      }
    });
  }

  private enqueuePendingOpenTask(task: () => void) {
    const peer = this.peerRef.current;
    if (peer && !peer.destroyed && !peer.disconnected && peer.open) {
      task();
      return;
    }
    this.pendingOpenTasks.push(task);
    this.ensureConnected();
  }

  private flushPendingOpenTasks() {
    if (this.pendingOpenTasks.length === 0) return;
    const tasks = [...this.pendingOpenTasks];
    this.pendingOpenTasks = [];
    for (const task of tasks) {
      try {
        task();
      } catch (e) {
        console.warn('Pending open task error:', e);
      }
    }
  }

  private restartActiveCallAndConnectionsIce() {
    if (this.firestorePc && this.firestorePc.signalingState !== 'closed') {
      const ice = this.firestorePc.iceConnectionState;
      const conn = this.firestorePc.connectionState;
      if (ice === 'disconnected' || ice === 'failed' || conn === 'disconnected' || conn === 'failed') {
        void this.triggerFirestoreIceRestart(this.firestorePc);
      }
    }

    try {
      const callPc: RTCPeerConnection | undefined = (this.activeCall as any)?.peerConnection;
      if (
        callPc &&
        callPc.signalingState !== 'closed' &&
        (callPc.iceConnectionState === 'disconnected' ||
          callPc.iceConnectionState === 'failed' ||
          callPc.connectionState === 'disconnected' ||
          callPc.connectionState === 'failed')
      ) {
        if (typeof (callPc as any).restartIce === 'function') {
          (callPc as any).restartIce();
        }
      }
    } catch (e) {}

    this.connections.forEach((conn) => {
      try {
        const dcPc: RTCPeerConnection | undefined = (conn as any)?.peerConnection;
        if (
          dcPc &&
          dcPc.signalingState !== 'closed' &&
          (dcPc.iceConnectionState === 'disconnected' ||
            dcPc.iceConnectionState === 'failed' ||
            dcPc.connectionState === 'disconnected' ||
            dcPc.connectionState === 'failed')
        ) {
          if (typeof (dcPc as any).restartIce === 'function') {
            (dcPc as any).restartIce();
          }
        }
      } catch (e) {}
    });
  }

  private clearPendingHangupSignals(peerNrp: string) {
    this.outboxQueue = this.outboxQueue.filter(
      (item) =>
        !(
          item.peerNrp === peerNrp &&
          item.packet?.type === 'CALL_SIGNAL' &&
          item.packet?.action === 'HANGUP'
        )
    );
  }

  private handleRemoteCallTerminated(peerNrp: string) {
    const cleanPeer = normalizeNrp(peerNrp);
    if (this.isMultiPeerGroupActive) {
      return;
    }
    // In a multi-peer mesh call (>1 remote peer), only remove the leaving peer and keep the rest alive
    if (this.extraMeshPeers.has(cleanPeer)) {
      this.removeMeshPeer(cleanPeer);
      return;
    }
    if (this.activeCallPeerNrp === cleanPeer && this.extraMeshPeers.size > 0 && !this.isEndingCall) {
      delete this.remoteStreamsByNrp[cleanPeer];
      const nextEntry = this.extraMeshPeers.entries().next().value as [string, MeshPeerSession] | undefined;
      if (nextEntry) {
        const [nextNrp, nextSess] = nextEntry;
        const oldCallId = this.activeFirestoreCallId;
        if (oldCallId) {
          this.endedFirestoreCallIds.add(oldCallId);
          setTimeout(() => void this.deleteFirestoreCall(oldCallId), 800);
        }
        this.cleanupFirestoreCallStateOnly();
        if (nextSess.pairId) {
          // Keep subcollection peer session intact in extraMeshPeers so its waau_calls/{roomId}/peers/{pairId} listeners stay alive
          this.activeCallPeerNrp = '';
          this.remoteStream = nextSess.remoteStream;
          this.isMediaActuallyConnected = nextSess.status === 'connected';
          this.emitRemoteStreamsByNrp();
          this.emitAllCallPeers();
          return;
        }
        this.extraMeshPeers.delete(nextNrp);
        this.activeFirestoreCallId = nextSess.callId;
        this.activeCallPeerNrp = nextSess.peerNrp;
        this.firestoreCallRole = nextSess.role;
        this.firestorePc = nextSess.pc;
        this.remoteStream = nextSess.remoteStream;
        this.callDocCreated = nextSess.callDocCreated;
        this.isRemoteDescReady = nextSess.isRemoteDescReady;
        this.lastAppliedRemoteSdp = nextSess.lastAppliedRemoteSdp;
        this.lastSentLocalOfferSdp = nextSess.lastSentLocalOfferSdp;
        this.lastSentLocalAnswerSdp = nextSess.lastSentLocalAnswerSdp;
        this.primaryPeerCallStatus = nextSess.status;
        if (nextSess.callUnsub) nextSess.callUnsub();
        if (nextSess.candUnsub) nextSess.candUnsub();
        if (nextSess.statsInterval) clearInterval(nextSess.statsInterval);
        if (nextSess.iceRestartTimer) clearTimeout(nextSess.iceRestartTimer);
        this.removeMeshPeerAudioElement(nextNrp);
        this.subscribeToFirestoreCallDoc(nextSess.callId, nextSess.peerNrp, nextSess.role);
        this.subscribeToFirestoreCandidates(nextSess.callId, nextSess.role);
        if (this.remoteStream) {
          this.remoteStreamsByNrp[normalizeNrp(nextSess.peerNrp)] = this.remoteStream;
          this.attachStreamToRemoteAudioElement(this.remoteStream, this.activeFirestoreCallType);
          this.onRemoteStreamCallback?.(this.remoteStream);
        }
        this.emitRemoteStreamsByNrp();
        this.emitAllCallPeers();
        return;
      }
    }

    if (this.isEndingCall) return;
    this.isEndingCall = true;
    console.log('Call terminated by remote / WebRTC disconnect for NRP:', peerNrp);
    soundManager.stopAllRingtones();
    this.cleanupCallTracks();
    this.onCallSignalCallback?.(peerNrp, 'HANGUP');
  }

  private async checkMediaConnected(call: MediaConnection, peerNrp: string) {
    if (this.activeCall !== call || this.isMediaActuallyConnected || !this.remoteStream) {
      return;
    }

    const pc: RTCPeerConnection | undefined = (call as any).peerConnection;
    if (!pc) {
      this.isCallConnected = true;
      this.isMediaActuallyConnected = true;
      this.clearCallRetryTimers();
      soundManager.stopAllRingtones();
      this.onCallMediaConnectedCallback?.(peerNrp);
      return;
    }

    const iceOk =
      pc.iceConnectionState === 'connected' ||
      pc.iceConnectionState === 'completed' ||
      pc.connectionState === 'connected';

    let hasInboundBytes = false;
    if (!iceOk && typeof pc.getStats === 'function') {
      try {
        const stats = await pc.getStats();
        stats.forEach((report: any) => {
          if (
            report.type === 'inbound-rtp' &&
            (report.kind === 'audio' || report.kind === 'video') &&
            report.bytesReceived > 0
          ) {
            hasInboundBytes = true;
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            hasInboundBytes = true;
          }
        });
      } catch (e) {}
    }

    if (this.activeCall !== call || this.isMediaActuallyConnected || !this.remoteStream) {
      return;
    }

    if (iceOk || hasInboundBytes) {
      this.isCallConnected = true;
      this.isMediaActuallyConnected = true;
      this.clearCallRetryTimers();
      soundManager.stopAllRingtones();
      this.onCallMediaConnectedCallback?.(peerNrp);
    }
  }

  private attachMediaConnectionMonitor(call: MediaConnection, peerNrp: string) {
    const bindPcListeners = () => {
      const pc: RTCPeerConnection | undefined = (call as any).peerConnection;
      if (!pc || (pc as any).__waauPcBound) return pc;
      (pc as any).__waauPcBound = true;

      const evaluatePcState = () => {
        if (this.activeCall !== call) return;
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;
        const sig = pc.signalingState;

        if (ice === 'checking') {
          this.hasPeerSignaledCall = true;
        }

        if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
          this.hasPeerSignaledCall = true;
          if (this.iceDisconnectedTimer) {
            clearTimeout(this.iceDisconnectedTimer);
            this.iceDisconnectedTimer = null;
          }
          void this.checkMediaConnected(call, peerNrp);
          return;
        }

        if (sig === 'closed' || ice === 'closed' || conn === 'closed') {
          if (!this.isMediaActuallyConnected && this.callRetryTimers.length > 0 && !this.hasPeerSignaledCall) {
            return;
          }
          this.handleRemoteCallTerminated(peerNrp);
          return;
        }

        if (ice === 'disconnected' || ice === 'failed' || conn === 'disconnected' || conn === 'failed') {
          const curPeer = this.peerRef.current;
          if (curPeer && !curPeer.destroyed && curPeer.disconnected) {
            try {
              curPeer.reconnect();
            } catch (e) {}
          }
          if (!this.iceRestartTried && typeof (pc as any).restartIce === 'function') {
            this.iceRestartTried = true;
            try {
              (pc as any).restartIce();
            } catch (e) {}
          }
          if (!this.isMediaActuallyConnected && this.callRetryTimers.length > 0 && !this.hasPeerSignaledCall) {
            return;
          }
          if (this.isMediaActuallyConnected || this.hasPeerSignaledCall) {
            if (!this.iceDisconnectedTimer) {
              this.iceDisconnectedTimer = setTimeout(() => {
                this.iceDisconnectedTimer = null;
                if (this.activeCall !== call) return;
                const curIce = pc.iceConnectionState;
                const curConn = pc.connectionState;
                if (
                  curIce === 'disconnected' ||
                  curIce === 'failed' ||
                  curIce === 'closed' ||
                  curConn === 'disconnected' ||
                  curConn === 'failed' ||
                  curConn === 'closed'
                ) {
                  this.handleRemoteCallTerminated(peerNrp);
                }
              }, 7000);
            }
          }
        }
      };

      pc.addEventListener('iceconnectionstatechange', evaluatePcState);
      pc.addEventListener('connectionstatechange', evaluatePcState);
      pc.addEventListener('signalingstatechange', evaluatePcState);
      evaluatePcState();
      return pc;
    };

    bindPcListeners();

    if (this.callMonitorInterval) {
      clearInterval(this.callMonitorInterval);
    }
    this.callMonitorInterval = setInterval(() => {
      if (this.activeCall !== call) {
        this.clearCallMonitor();
        return;
      }
      const pc = bindPcListeners();
      if (!pc) return;

      if (
        pc.signalingState === 'closed' ||
        pc.iceConnectionState === 'closed' ||
        pc.connectionState === 'closed'
      ) {
        this.handleRemoteCallTerminated(peerNrp);
        return;
      }

      if (this.remoteStream && !this.isMediaActuallyConnected) {
        void this.checkMediaConnected(call, peerNrp);
      }

      if (
        !this.isMediaActuallyConnected &&
        this.callAnsweredAt > 0 &&
        !this.iceRestartTried &&
        Date.now() - this.callAnsweredAt > 10000
      ) {
        this.iceRestartTried = true;
        try {
          if (typeof (pc as any).restartIce === 'function') {
            (pc as any).restartIce();
          }
        } catch (e) {}
      }
    }, 450);
  }

  private bindMediaCallEvents(call: MediaConnection, peerNrp: string) {
    this.attachMediaConnectionMonitor(call, peerNrp);

    call.on('stream', (remoteStream) => {
      if (this.activeCall !== call) return;
      this.remoteStream = remoteStream;
      this.hasPeerSignaledCall = true;
      this.clearCallRetryTimers();

      remoteStream.getTracks().forEach((track) => {
        track.addEventListener('ended', () => {
          if (this.activeCall !== call) return;
          const allEnded = remoteStream.getTracks().every((t) => t.readyState === 'ended');
          if (allEnded && this.isMediaActuallyConnected) {
            setTimeout(() => {
              if (this.activeCall === call) {
                this.handleRemoteCallTerminated(peerNrp);
              }
            }, 600);
          }
        });
      });

      this.attachStreamToRemoteAudioElement(
        remoteStream,
        call.metadata?.type === 'video' ? 'video' : 'voice'
      );
      this.onRemoteStreamCallback?.(remoteStream);
      void this.checkMediaConnected(call, peerNrp);
    });

    call.on('close', () => {
      if (this.activeCall !== call) return;
      if (!this.isMediaActuallyConnected && !this.hasPeerSignaledCall && this.callRetryTimers.length > 0) {
        this.activeCall = null;
        return;
      }
      if (!this.isMediaActuallyConnected && !this.callAnsweredAt && this.callRetryTimers.length === 0) {
        this.activeCall = null;
        return;
      }
      this.handleRemoteCallTerminated(peerNrp);
    });

    call.on('error', (err) => {
      console.warn('MediaConnection error:', err);
      if (this.activeCall !== call) return;
      if (!this.isMediaActuallyConnected && this.callRetryTimers.length > 0) {
        return;
      }
      this.handleRemoteCallTerminated(peerNrp);
    });
  }

  public flushOutboxQueue() {
    if (!this.peerRef.current || !this.peerRef.current.open || this.outboxQueue.length === 0) {
      return;
    }

    const pending = [...this.outboxQueue];
    this.outboxQueue = [];
    const connectAttemptedForPeer = new Set<string>();

    for (const item of pending) {
      try {
        let conn = this.connections.get(item.peerNrp);
        if (this.isDataConnHealthy(conn)) {
          conn.send(item.packet);
          if (item.packet?.type === 'WAU_CHAT') {
            this.pendingAckMap.set(item.packet.msgId, {
              peerNrp: item.peerNrp,
              packet: item.packet,
              sentAt: Date.now(),
              attempts: item.attempts + 1,
            });
          }
          continue;
        }

        if (conn && !this.isDataConnConnecting(conn)) {
          this.evictDataConn(item.peerNrp, conn);
          conn = undefined;
        }

        this.outboxQueue.push({ ...item, attempts: item.attempts + 1 });

        if (!conn && this.myProfile && !connectAttemptedForPeer.has(item.peerNrp)) {
          connectAttemptedForPeer.add(item.peerNrp);
          void this.connectToPeer(item.peerNrp, this.myProfile);
        }
      } catch (e) {
        this.evictDataConn(item.peerNrp);
        this.outboxQueue.push({ ...item, attempts: item.attempts + 1 });
      }
    }

    if (this.outboxQueue.length > 0 || this.pendingAckMap.size > 0) {
      this.ensureOutboxRetryLoop();
    }
  }

  private flushOutboxForPeer(peerNrp: string, conn: DataConnection) {
    if (!this.isDataConnHealthy(conn)) return;

    if (this.outboxQueue.length > 0) {
      const remaining: OutboxItem[] = [];
      for (const item of this.outboxQueue) {
        if (item.peerNrp === peerNrp) {
          try {
            conn.send(item.packet);
            if (item.packet?.type === 'WAU_CHAT') {
              const timer = this.chatFallbackTimers.get(item.packet.msgId);
              if (timer) {
                clearTimeout(timer);
                this.chatFallbackTimers.delete(item.packet.msgId);
              }
              this.pendingAckMap.set(item.packet.msgId, {
                peerNrp,
                packet: item.packet,
                sentAt: Date.now(),
                attempts: item.attempts + 1,
              });
            }
          } catch (e) {
            remaining.push(item);
          }
        } else {
          remaining.push(item);
        }
      }
      this.outboxQueue = remaining;
    }

    const now = Date.now();
    this.pendingAckMap.forEach((pending) => {
      if (pending.peerNrp === peerNrp && now - pending.sentAt >= 2000 && pending.attempts < 15) {
        try {
          conn.send(pending.packet);
          pending.sentAt = now;
          pending.attempts += 1;
        } catch (e) {}
      }
    });

    if (this.outboxQueue.length > 0 || this.pendingAckMap.size > 0) {
      this.ensureOutboxRetryLoop();
    }
  }

  private sendChatAck(peerNrp: string, msgId: string, conn?: DataConnection) {
    if (!msgId) return;
    const ackPacket = {
      type: 'WAU_ACK',
      msgId,
      fromNrp: this.myNrp,
    };
    try {
      if (this.isDataConnHealthy(conn)) {
        conn.send(ackPacket);
        return;
      }
      const mapped = this.connections.get(peerNrp);
      if (this.isDataConnHealthy(mapped)) {
        mapped.send(ackPacket);
      }
    } catch (e) {}
  }

  private handleIncomingPacket = async (conn: DataConnection, data: any) => {
    try {
      const peerPeerId = conn.peer;
      const peerNrp = normalizeNrp(data?.fromNrp || data?.nrp || peerPeerId);

      if (
        peerNrp &&
        !this.isDataConnHealthy(this.connections.get(peerNrp)) &&
        this.isDataConnHealthy(conn)
      ) {
        this.connections.set(peerNrp, conn);
      }

      if (data && data.type === 'WAU_PROFILE_SYNC') {
        const peerVisible = data.showOnline !== false;
        if (peerNrp) {
          this.onPeerPresenceCallback?.(peerNrp, peerVisible);
        }
        if (this.onContactDiscoveredCallback && peerNrp) {
          this.onContactDiscoveredCallback({
            id: peerNrp,
            name: data.name || `Prajurit (${peerNrp})`,
            rank: data.rank || 'Prajurit AU',
            unit: data.unit || 'Satuan P2P',
            avatar: data.avatar || '',
            statusText: data.statusText || 'Terhubung P2P',
            isOnline: peerVisible,
          });
        }
        return;
      }

      if (data && data.type === 'WAU_PRESENCE_PRIVACY') {
        if (peerNrp) {
          this.onPeerPresenceCallback?.(peerNrp, Boolean(data.showOnline));
        }
        return;
      }

      if (data && data.type === 'WAU_DISAPPEARING') {
        if (peerNrp && typeof data.seconds === 'number') {
          this.onDisappearingChangedCallback?.(peerNrp, data.seconds);
        }
        return;
      }

      if (data && data.type === 'WAU_STATUS') {
        if (peerNrp && data.status && this.onStatusReceivedCallback) {
          const st: StatusStory = {
            id: data.status.id || `st-${peerNrp}-${Date.now()}`,
            userId: peerNrp,
            userName: data.status.userName || `Prajurit (${peerNrp})`,
            rank: data.status.rank || 'Prajurit AU',
            avatar: data.status.avatar || '',
            timestamp: typeof data.status.timestamp === 'number' ? data.status.timestamp : Date.now(),
            caption: data.status.caption || '',
            mediaUrl: data.status.mediaUrl,
            type: data.status.type === 'image' ? 'image' : 'text',
            bgColor: data.status.bgColor || '#005C4B',
            viewed: false,
          };
          this.onStatusReceivedCallback(st);
        }
        return;
      }

      if (data && data.type === 'WAU_TYPING') {
        if (peerNrp) {
          this.onPeerPresenceCallback?.(peerNrp, true);
          this.onTypingStatusCallback?.(
            peerNrp,
            Boolean(data.isTyping),
            data.mode === 'recording' ? 'recording' : 'typing'
          );
        }
        return;
      }

      if (data && data.type === 'WAU_EDIT') {
        if (peerNrp && data.msgId && data.data && data.iv) {
          try {
            const aesKey = await derivePairAesKey(this.myNrp, peerNrp);
            const newText = await decryptMessage(aesKey, data.data, data.iv);
            this.onMessageEditedCallback?.(peerNrp, data.msgId, newText);
          } catch (err) {
            console.warn('Failed decrypting WAU_EDIT:', err);
          }
        }
        return;
      }

      if (data && data.type === 'WAU_DELETE') {
        if (peerNrp && data.msgId) {
          this.onMessageDeletedCallback?.(peerNrp, data.msgId);
        }
        return;
      }

      if (data && data.type === 'WAU_REACTION') {
        if (peerNrp && data.msgId && data.emoji) {
          this.onMessageReactionCallback?.(
            peerNrp,
            data.msgId,
            data.emoji,
            peerNrp,
            data.userName || `Prajurit (${peerNrp})`
          );
        }
        return;
      }

      if (data && data.type === 'WAU_READ') {
        const msgIds: string[] = Array.isArray(data.msgIds)
          ? data.msgIds
          : data.msgId
            ? [data.msgId]
            : [];
        msgIds.forEach((msgId) => {
          if (!msgId) return;
          const timer = this.chatFallbackTimers.get(msgId);
          if (timer) {
            clearTimeout(timer);
            this.chatFallbackTimers.delete(msgId);
          }
          this.pendingAckMap.delete(msgId);
          this.outboxQueue = this.outboxQueue.filter((it) => it.packet?.msgId !== msgId);
          this.onMessageStatusCallback?.(peerNrp, msgId, 'read');
        });
        return;
      }

      if (data && data.type === 'WAU_ACK') {
        const msgId = data.msgId;
        if (msgId) {
          const timer = this.chatFallbackTimers.get(msgId);
          if (timer) {
            clearTimeout(timer);
            this.chatFallbackTimers.delete(msgId);
          }
          this.pendingAckMap.delete(msgId);
          this.outboxQueue = this.outboxQueue.filter((it) => it.packet?.msgId !== msgId);
          this.onMessageStatusCallback?.(peerNrp, msgId, 'delivered');
        }
        return;
      }

      if (data && data.type === 'WAU_CHAT') {
        const aesKey = await derivePairAesKey(this.myNrp, peerNrp);
        let decryptedText = '';
        let success = false;

        try {
          decryptedText = await decryptMessage(aesKey, data.data, data.iv);
          success = true;
        } catch (err) {
          console.error('Decryption failed for WAU_CHAT packet from NRP:', peerNrp, err);
        }

        if (!success) {
          return;
        }

        if (peerNrp) {
          this.onPeerPresenceCallback?.(peerNrp, true);
          this.onTypingStatusCallback?.(peerNrp, false, 'typing');
        }

        this.sendChatAck(peerNrp, data.msgId, conn);

        if (this.processedMsgIds.has(data.msgId)) {
          return;
        }
        this.processedMsgIds.add(data.msgId);
        if (this.processedMsgIds.size > 500) {
          const first = this.processedMsgIds.values().next().value;
          if (first) this.processedMsgIds.delete(first);
        }

        const hasChunkedFile =
          Boolean(data.fileId) && typeof data.totalChunks === 'number' && data.totalChunks > 0;

        const msg: Message = {
          id: data.msgId || 'm-' + Date.now(),
          chatId: peerNrp,
          senderId: peerNrp,
          senderName: data.senderName || `Prajurit (${peerNrp})`,
          text: decryptedText,
          timestamp: data.timestamp || Date.now(),
          type: data.msgType || 'text',
          status: 'delivered',
          replyTo: data.replyTo,
          isForwarded: Boolean(data.isForwarded),
          expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : undefined,
          mediaUrl: data.mediaUrl,
          fileName: data.fileName,
          fileSize: data.fileSize,
          mimeType: data.mimeType,
          fileId: data.fileId,
          totalChunks: typeof data.totalChunks === 'number' ? data.totalChunks : undefined,
          transferProgress: hasChunkedFile ? 0 : undefined,
          transferMode: hasChunkedFile ? 'download' : undefined,
          duration: data.duration,
          location: data.location,
          contact: data.contact,
        };

        if (this.onContactDiscoveredCallback) {
          this.onContactDiscoveredCallback({
            id: peerNrp,
            name: data.senderName || `Prajurit (${peerNrp})`,
            rank: data.rank || 'Prajurit',
            unit: data.unit || 'Satuan P2P',
            avatar: data.avatar || '',
            statusText: 'Terhubung P2P',
            isOnline: true,
          });
        }

        if (this.onMessageCallback) {
          this.onMessageCallback(peerNrp, msg);
        }

        if (hasChunkedFile && data.fileId && data.totalChunks) {
          void this.reassembleChunkedFileFromFirestore(
            peerNrp,
            msg.id,
            String(data.fileId),
            Number(data.totalChunks),
            data.fileName || 'whatsappau_file',
            data.mimeType || 'application/octet-stream'
          );
        }

        try {
          let preview = decryptedText;
          if (msg.type === 'image') preview = 'Mengirim gambar';
          else if (msg.type === 'voice') preview = 'Mengirim pesan suara';
          else if (msg.type === 'document') preview = `Mengirim file: ${msg.fileName || 'Dokumen'}`;
          else if (msg.type === 'location') preview = 'Mengirim lokasi GPS';
          else if (preview.length > 80) preview = preview.substring(0, 80) + '...';

          (window as any).AndroidBridge?.onIncomingMessage?.(msg.senderName, peerNrp, preview);
        } catch (err) {}
      } else if (data && data.type === 'CALL_SIGNAL') {
        if (data.action === 'RINGING') {
          this.hasPeerSignaledCall = true;
          this.clearCallRetryTimers();
          this.onCallSignalCallback?.(peerNrp, 'RINGING');
        } else if (data.action === 'ANSWERED') {
          this.hasPeerSignaledCall = true;
          this.callAnsweredAt = Date.now();
          this.clearCallRetryTimers();
          soundManager.stopAllRingtones();
          this.onCallSignalCallback?.(peerNrp, 'ANSWERED');
          if (this.activeCall && this.remoteStream) {
            void this.checkMediaConnected(this.activeCall, peerNrp);
          }
        } else if (data.action === 'UPGRADE_TO_LIVEKIT' && data.livekitRoomName) {
          if (!this.isEndingCall) {
            const targetLkRoom = String(data.livekitRoomName);
            const targetType =
              data.callType === 'video' ? 'video' : this.activeFirestoreCallType;
            const list = Array.isArray(data.participants)
              ? data.participants
              : this.roomParticipants;
            void this.joinLiveKitRoom(targetLkRoom, targetType, list);
          }
        } else if (data.action === 'HANGUP') {
          if (this.isMultiPeerGroupActive) {
            return;
          }
          if (typeof data.sentAt === 'number' && Date.now() - data.sentAt > 10000) {
            return;
          }
          if (this.isEndingCall && !this.activeCall && !this.firestorePc && this.activeCallPeerNrp === peerNrp) {
            return;
          }
          this.isEndingCall = true;
          this.isCallConnected = false;
          this.isMediaActuallyConnected = false;
          this.clearCallRetryTimers();
          soundManager.stopAllRingtones();
          this.cleanupCallTracks();
          this.onCallSignalCallback?.(peerNrp, 'HANGUP');
        }
      }
    } catch (e) {
      console.error('Failed to handle incoming packet:', e);
    }
  };

  private setupConnectionHandlers(conn: DataConnection, myProfile: UserProfile) {
    const peerPeerId = conn.peer;
    const peerNrp = normalizeNrp(peerPeerId);
    this.connCreatedAt.set(conn, Date.now());

    const existing = this.connections.get(peerNrp);
    if (!existing || !this.isDataConnHealthy(existing) || conn.open) {
      this.connections.set(peerNrp, conn);
    }

    conn.on('open', async () => {
      this.connections.set(peerNrp, conn);
      this.onPeerPresenceCallback?.(peerNrp, true);
      const activeProfile = this.myProfile || myProfile;
      try {
        conn.send({
          type: 'WAU_PROFILE_SYNC',
          nrp: this.myNrp,
          name: activeProfile.name,
          rank: activeProfile.rank,
          unit: activeProfile.unit,
          avatar: activeProfile.avatar,
          statusText: activeProfile.statusText || '',
          showOnline: this.showOnlinePresence,
        });
      } catch (e) {}

      this.flushOutboxForPeer(peerNrp, conn);
    });

    conn.on('data', (data: any) => {
      this.handleIncomingPacket(conn, data);
    });

    const handleConnDrop = () => {
      if (this.connections.get(peerNrp) === conn) {
        this.connections.delete(peerNrp);
        this.onTypingStatusCallback?.(peerNrp, false);
        this.onPeerPresenceCallback?.(peerNrp, false);
      }
    };

    conn.on('close', handleConnDrop);
    conn.on('error', handleConnDrop);
  }

  async resetConnection() {
    console.log('Manual reset connection requested');
    this.clearReconnectTimers();
    this.clearAllDataConnections();
    this.isConnectingRef.current = false;
    this.onConnectionStatusCallback?.('connecting');

    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }

    this.startFirestoreListeners();
    void this.syncMyProfileToFirestore(true);

    await new Promise((r) => setTimeout(r, 500));
    this.connectPeer();
  }

  async probePeer(targetNrp: string): Promise<{ online: boolean }> {
    const cleanNrp = normalizeNrp(targetNrp);
    if (cleanNrp.length !== 6) {
      return { online: false };
    }

    if (cleanNrp === this.myNrp) {
      return { online: true };
    }

    // 1. Check Firestore profile/presence directory first (fast & works across cellular CGNAT)
    let firestoreOnline = false;
    try {
      const snap = await getDoc(doc(db, 'waau_profiles', cleanNrp));
      if (snap.exists()) {
        const p = snap.data();
        const visibleOnline = Boolean(p.online && p.showOnline !== false);
        firestoreOnline = visibleOnline;
        this.firestoreOnlinePeers.set(cleanNrp, visibleOnline);
        this.onContactDiscoveredCallback?.({
          id: cleanNrp,
          name: p.name || `Prajurit (${cleanNrp})`,
          rank: p.rank || 'Prajurit AU',
          unit: p.unit || 'Satuan AU',
          avatar: p.avatar || '',
          statusText: p.statusText || 'Siap Terhubung',
          isOnline: visibleOnline,
        });
        this.onPeerPresenceCallback?.(cleanNrp, visibleOnline);
        if (visibleOnline) {
          return { online: true };
        }
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.GET, `waau_profiles/${cleanNrp}`);
      } catch (e) {}
    }

    if (this.isDataConnHealthy(this.connections.get(cleanNrp))) {
      return { online: true };
    }

    // 2. Fallback live PeerJS probe
    this.ensureConnected();
    const waitStart = Date.now();
    while (
      (!this.peerRef.current || !this.peerRef.current.open || this.peerRef.current.disconnected) &&
      Date.now() - waitStart < 3500
    ) {
      await new Promise((r) => setTimeout(r, 150));
    }

    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected || !peer.open) {
      return { online: firestoreOnline };
    }

    return new Promise((resolve) => {
      const targetPeerId = formatPeerId(cleanNrp);
      let resolved = false;

      const conn = peer.connect(targetPeerId, { reliable: true });
      if (this.myProfile) {
        this.setupConnectionHandlers(conn, this.myProfile);
      }

      const finish = (online: boolean) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);
        peer.off('error', handlePeerError);
        if (!online && !this.isDataConnHealthy(conn)) {
          this.evictDataConn(cleanNrp, conn);
        }
        resolve({ online });
      };

      const handlePeerError = (err: any) => {
        if (err?.type === 'peer-unavailable' && String(err?.message || '').includes(targetPeerId)) {
          finish(false);
        }
      };

      peer.on('error', handlePeerError);

      const timer = setTimeout(() => {
        finish(this.isDataConnHealthy(conn));
      }, 6500);

      conn.on('open', () => {
        finish(true);
      });

      conn.on('error', () => {
        finish(false);
      });
    });
  }

  async connectToPeer(
    peerNrp: string,
    myProfile: UserProfile
  ): Promise<DataConnection | undefined> {
    const cleanNrp = normalizeNrp(peerNrp);
    if (cleanNrp.length === 6) {
      getDoc(doc(db, 'waau_profiles', cleanNrp))
        .then((snap) => {
          if (snap.exists()) {
            const p = snap.data();
            const isOnline = Boolean(p.online && p.showOnline !== false);
            this.firestoreOnlinePeers.set(cleanNrp, isOnline);
            this.onContactDiscoveredCallback?.({
              id: cleanNrp,
              name: p.name || `Prajurit (${cleanNrp})`,
              rank: p.rank || 'Prajurit AU',
              unit: p.unit || 'Satuan AU',
              avatar: p.avatar || '',
              statusText: p.statusText || 'Siap Terhubung',
              isOnline,
            });
            this.onPeerPresenceCallback?.(cleanNrp, isOnline);
          }
        })
        .catch(() => {});
    }

    this.ensureConnected();
    const existing = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(existing) || this.isDataConnConnecting(existing)) {
      return existing;
    }
    if (existing) {
      this.evictDataConn(cleanNrp, existing);
    }

    let peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected || !peer.open) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 6000);
        this.enqueuePendingOpenTask(finish);
      });
      peer = this.peerRef.current;
    }

    if (!peer || peer.destroyed || peer.disconnected || !peer.open) return undefined;

    const latestExisting = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(latestExisting) || this.isDataConnConnecting(latestExisting)) {
      return latestExisting;
    }

    const peerId = formatPeerId(cleanNrp);
    const conn = peer.connect(peerId, { reliable: true });
    this.setupConnectionHandlers(conn, myProfile);
    return conn;
  }

  async sendCallSignal(peerNrp: string, action: CallAction) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp) return;

    // Sync Firestore call state if an active Firestore call matches this peer (skip during 3-4 peer LiveKit group mode)
    if (
      !this.isMultiPeerGroupActive &&
      this.activeFirestoreCallId &&
      (!this.activeCallPeerNrp || this.activeCallPeerNrp === cleanNrp)
    ) {
      const callId = this.activeFirestoreCallId;
      if (action === 'HANGUP') {
        this.endedFirestoreCallIds.add(callId);
        updateDoc(doc(db, 'waau_calls', callId), {
          status: 'hangup',
          updatedAt: serverTimestamp(),
        })
          .catch(() => {})
          .finally(() => {
            setTimeout(() => void this.deleteFirestoreCall(callId), 800);
          });
      }
    } else if (action === 'HANGUP' && !this.isMultiPeerGroupActive && this.myNrp) {
      // Also clean up any pending ringing call doc from this caller
      try {
        const q = query(
          collection(db, 'waau_calls'),
          where('calleeNrp', '==', this.myNrp),
          limit(10)
        );
        const snap = await getDocs(q);
        for (const d of snap.docs) {
          const data = d.data();
          if (normalizeNrp(data?.callerNrp || '') === cleanNrp) {
            this.endedFirestoreCallIds.add(d.id);
            await updateDoc(d.ref, { status: 'hangup', updatedAt: serverTimestamp() }).catch(
              () => {}
            );
            setTimeout(() => void this.deleteFirestoreCall(d.id), 800);
          }
        }
      } catch (e) {}
    }

    const signalPacket = {
      type: 'CALL_SIGNAL',
      action,
      fromNrp: this.myNrp,
      sentAt: Date.now(),
    };

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(signalPacket);
        return;
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
      }
    }
  }

  public isPeerOnline(peerNrp: string): boolean {
    const cleanNrp = normalizeNrp(peerNrp);
    return Boolean(
      this.firestoreOnlinePeers.get(cleanNrp) ||
        this.isDataConnHealthy(this.connections.get(cleanNrp))
    );
  }

  public sendTypingStatus(
    peerNrp: string,
    isTyping: boolean,
    mode: 'typing' | 'recording' = 'typing'
  ) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp || !this.myNrp) return;
    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send({
          type: 'WAU_TYPING',
          fromNrp: this.myNrp,
          isTyping,
          mode,
          timestamp: Date.now(),
        });
      } catch (e) {}
    }
  }

  public async sendEditMessage(peerNrp: string, msgId: string, newText: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp || !this.myNrp || !msgId) return;
    const aesKey = await derivePairAesKey(this.myNrp, cleanNrp);
    const encrypted = await encryptMessage(aesKey, newText);
    const packet = {
      type: 'WAU_EDIT',
      fromNrp: this.myNrp,
      msgId,
      iv: encrypted.iv,
      data: encrypted.ciphertext,
      timestamp: Date.now(),
    };

    void this.writeFirestoreMessagePacket(cleanNrp, {
      msgId,
      packetType: 'WAU_EDIT',
      iv: encrypted.iv,
      data: encrypted.ciphertext,
      timestamp: packet.timestamp,
    });

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
      } catch (e) {}
    }
  }

  public sendDeleteMessage(peerNrp: string, msgId: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp || !this.myNrp || !msgId) return;
    const packet = {
      type: 'WAU_DELETE',
      fromNrp: this.myNrp,
      msgId,
      timestamp: Date.now(),
    };

    void this.writeFirestoreMessagePacket(cleanNrp, {
      msgId,
      packetType: 'WAU_DELETE',
      timestamp: packet.timestamp,
    });

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
      } catch (e) {}
    }
  }

  public sendReaction(peerNrp: string, msgId: string, emoji: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp || !this.myNrp || !msgId) return;
    const packet = {
      type: 'WAU_REACTION',
      fromNrp: this.myNrp,
      userName: this.myProfile?.name || this.myNrp,
      msgId,
      emoji,
      timestamp: Date.now(),
    };

    void this.writeFirestoreMessagePacket(cleanNrp, {
      msgId,
      packetType: 'WAU_REACTION',
      emoji,
      userName: packet.userName,
      timestamp: packet.timestamp,
    });

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
      } catch (e) {}
    }
  }

  public sendDisappearingSetting(peerNrp: string, seconds: number) {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!cleanNrp || !this.myNrp) return;
    const packet = {
      type: 'WAU_DISAPPEARING',
      fromNrp: this.myNrp,
      seconds,
      timestamp: Date.now(),
    };

    void this.writeFirestoreMessagePacket(cleanNrp, {
      msgId: `dis_${Date.now()}`,
      packetType: 'WAU_DISAPPEARING',
      seconds,
      timestamp: packet.timestamp,
    });

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
      } catch (e) {}
    }
  }

  public broadcastStatus(status: StatusStory, targetNrps: string[] = []) {
    if (!this.myNrp) return;
    const packet = {
      type: 'WAU_STATUS',
      fromNrp: this.myNrp,
      status,
      timestamp: Date.now(),
    };

    const delivered = new Set<string>();
    this.connections.forEach((conn, peerNrp) => {
      if (this.isDataConnHealthy(conn)) {
        try {
          conn.send(packet);
          delivered.add(peerNrp);
        } catch (e) {}
      }
    });

    targetNrps.forEach((nrp) => {
      const clean = normalizeNrp(nrp);
      if (!clean || clean === this.myNrp) return;
      void this.writeFirestoreMessagePacket(clean, {
        msgId: status.id || `st_${Date.now()}`,
        packetType: 'WAU_STATUS',
        statusPayload: status,
        timestamp: packet.timestamp,
      });
    });
  }

  public sendReadReceipt(peerNrp: string, msgIds: string[]) {
    const cleanNrp = normalizeNrp(peerNrp);
    const validIds = msgIds.filter(Boolean);
    if (!cleanNrp || !this.myNrp || validIds.length === 0) return;

    const packet = {
      type: 'WAU_READ',
      fromNrp: this.myNrp,
      msgIds: validIds,
      timestamp: Date.now(),
    };

    void this.writeFirestoreMessagePacket(cleanNrp, {
      msgId: `read_${Date.now()}`,
      packetType: 'WAU_READ',
      msgIds: validIds,
      timestamp: packet.timestamp,
    });

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
      }
    }
  }

  private async sendFcmChatFallback(
    targetNrp: string,
    msgId: string,
    previewText: string,
    packet: any,
    myProfile: UserProfile
  ): Promise<void> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget || !this.myNrp) return;
    try {
      const compactPacket =
        packet && JSON.stringify(packet).length < 3200
          ? packet
          : {
              type: packet?.type,
              msgId,
              fromNrp: this.myNrp,
              toNrp: cleanTarget,
              senderName: myProfile.name,
              msgType: packet?.msgType || 'text',
              timestamp: packet?.timestamp || Date.now(),
            };
      await fetch(FCM_APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'message',
          targetNrp: cleanTarget,
          senderName: myProfile.name || this.myNrp,
          senderNrp: this.myNrp,
          msgId,
          preview: previewText.slice(0, 120),
          packet: compactPacket,
        }),
      });
    } catch (err) {
      console.warn('FCM chat backup signaling failed:', err);
    }
  }

  async sendMessage(
    peerNrp: string,
    text: string,
    msgType: string = 'text',
    extra: any = {},
    myProfile: UserProfile
  ): Promise<Message> {
    const cleanNrp = normalizeNrp(peerNrp);
    const aesKey = await derivePairAesKey(this.myNrp, cleanNrp);
    const encrypted = await encryptMessage(aesKey, text);

    const msgId = 'm-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    const timestamp = Date.now();

    const compactAvatar =
      myProfile.avatar && myProfile.avatar.length < 16000 ? myProfile.avatar : undefined;

    const packet = {
      type: 'WAU_CHAT',
      msgId,
      fromNrp: this.myNrp,
      toNrp: cleanNrp,
      senderName: myProfile.name,
      rank: myProfile.rank,
      unit: myProfile.unit,
      avatar: compactAvatar,
      iv: encrypted.iv,
      data: encrypted.ciphertext,
      msgType,
      timestamp,
      replyTo: extra.replyTo || undefined,
      isForwarded: Boolean(extra.isForwarded),
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      mediaUrl: extra.mediaUrl,
      fileName: extra.fileName,
      fileSize: extra.fileSize,
      mimeType: extra.mimeType,
      duration: extra.duration,
      location: extra.location,
      contact: extra.contact,
    };

    // 1. Primary cross-network encrypted signaling via Firestore (waau_messages)
    // Wait directly for Firestore write without blocking on PeerJS DataConnection
    const firestoreResult = await this.writeFirestoreMessagePacket(cleanNrp, {
      msgId,
      packetType: 'WAU_CHAT',
      iv: encrypted.iv,
      data: encrypted.ciphertext,
      msgType,
      timestamp,
      senderName: myProfile.name,
      rank: myProfile.rank,
      unit: myProfile.unit,
      avatar: compactAvatar,
      replyTo: extra.replyTo,
      isForwarded: Boolean(extra.isForwarded),
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      mediaUrl: extra.mediaUrl,
      fileName: extra.fileName,
      fileSize: extra.fileSize,
      mimeType: extra.mimeType,
      duration: extra.duration,
      location: extra.location,
      contact: extra.contact,
    });

    // 2. Also send immediately via PeerJS DataConnection if healthy
    let conn = this.connections.get(cleanNrp);
    let sentOverOpenConn = false;

    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        sentOverOpenConn = true;
        this.pendingAckMap.set(msgId, {
          peerNrp: cleanNrp,
          packet,
          sentAt: Date.now(),
          attempts: 1,
        });
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
        conn = undefined;
      }
    }

    if (!firestoreResult.ok) {
      console.warn('Firestore send failed, falling back to PeerJS outbox:', firestoreResult.error);
    }

    if (!sentOverOpenConn) {
      // Trigger FCM push notification backup after 3s if receiver hasn't ACKed yet
      const fallbackTimer = setTimeout(() => {
        this.chatFallbackTimers.delete(msgId);
        void this.sendFcmChatFallback(cleanNrp, msgId, text, packet, myProfile);
      }, 3000);
      this.chatFallbackTimers.set(msgId, fallbackTimer);

      // Only fall back to PeerJS outbox queue if Firestore write failed
      if (!firestoreResult.ok) {
        this.outboxQueue.push({
          peerNrp: cleanNrp,
          packet,
          createdAt: Date.now(),
          attempts: 0,
        });
        this.enqueuePendingOpenTask(() => {
          const curConn = this.connections.get(cleanNrp);
          if (this.isDataConnHealthy(curConn)) {
            this.flushOutboxForPeer(cleanNrp, curConn);
          } else if (!this.isDataConnConnecting(curConn)) {
            this.evictDataConn(cleanNrp, curConn);
            void this.connectToPeer(cleanNrp, myProfile);
          }
        });
        this.ensureOutboxRetryLoop();
      }
    }

    return {
      id: msgId,
      chatId: cleanNrp,
      senderId: 'ME',
      senderName: 'Saya',
      text,
      timestamp,
      type: msgType as any,
      status: 'sent',
      replyTo: extra.replyTo || undefined,
      isForwarded: Boolean(extra.isForwarded),
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      mediaUrl: extra.mediaUrl,
      fileName: extra.fileName,
      fileSize: extra.fileSize,
      mimeType: extra.mimeType,
      fileId: extra.fileId,
      totalChunks: extra.totalChunks,
      duration: extra.duration,
      location: extra.location,
      contact: extra.contact,
    };
  }

  public async sendLargeFile(
    peerNrp: string,
    file: File,
    extra: {
      msgId?: string;
      caption?: string;
      fileSize: string;
      mimeType: string;
      replyTo?: { id: string; senderName: string; text: string };
      expiresAt?: number;
    },
    myProfile: UserProfile,
    onProgress?: (percent: number) => void
  ): Promise<Message> {
    const cleanNrp = normalizeNrp(peerNrp);
    if (!this.myNrp || !/^[0-9]{6}$/.test(this.myNrp)) {
      throw new Error('NRP pengirim belum terdaftar (harus 6 digit angka).');
    }
    if (!/^[0-9]{6}$/.test(cleanNrp)) {
      throw new Error(`NRP tujuan tidak valid (${peerNrp}).`);
    }

    await ensureSilentAnonymousAuth();

    const CHUNK_SIZE = 400 * 1024; // 400 KB raw binary per chunk -> ~546 KB encrypted base64 (< 1 MiB Firestore limit)
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    if (totalChunks > 250) {
      throw new Error('Ukuran file melebihi batas maksimal 100 MB.');
    }

    const msgId =
      extra.msgId || 'm-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    const fileId = 'file_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const timestamp = Date.now();
    const resolvedMime = extra.mimeType || file.type || 'application/octet-stream';

    // Persist locally in IndexedDB so sender history & reopening always works offline
    const localBlobUrl = await saveFileToLocalDb(fileId, file, file.name, resolvedMime);

    const aesKey = await derivePairAesKey(this.myNrp, cleanNrp);
    const uploadedChunkIds: string[] = [];

    try {
      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * CHUNK_SIZE;
        const end = Math.min(file.size, start + CHUNK_SIZE);
        const sliceBuffer = await file.slice(start, end).arrayBuffer();
        const encryptedChunk = await encryptBinaryChunk(aesKey, new Uint8Array(sliceBuffer));

        const chunkDocId = `${fileId}_c_${chunkIndex}`.slice(0, 120);
        await setDoc(doc(db, 'waau_file_chunks', chunkDocId), {
          fileId,
          chunkIndex,
          totalChunks,
          fromNrp: this.myNrp,
          toNrp: cleanNrp,
          iv: encryptedChunk.iv,
          data: encryptedChunk.ciphertext,
          createdAt: serverTimestamp(),
        });
        uploadedChunkIds.push(chunkDocId);

        const pct = Math.round(((chunkIndex + 1) / totalChunks) * 100);
        onProgress?.(pct);
      }
    } catch (err) {
      // Clean up any partial uploaded chunks on failure
      await Promise.allSettled(
        uploadedChunkIds.map((cId) => deleteDoc(doc(db, 'waau_file_chunks', cId)))
      );
      throw err;
    }

    const messageText = (extra.caption || '').trim() || file.name;
    const encryptedText = await encryptMessage(aesKey, messageText);
    const compactAvatar =
      myProfile.avatar && myProfile.avatar.length < 16000 ? myProfile.avatar : undefined;

    const packet = {
      type: 'WAU_CHAT',
      msgId,
      fromNrp: this.myNrp,
      toNrp: cleanNrp,
      senderName: myProfile.name,
      rank: myProfile.rank,
      unit: myProfile.unit,
      avatar: compactAvatar,
      iv: encryptedText.iv,
      data: encryptedText.ciphertext,
      msgType: 'document',
      timestamp,
      replyTo: extra.replyTo || undefined,
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      fileName: file.name,
      fileSize: extra.fileSize,
      mimeType: resolvedMime,
      fileId,
      totalChunks,
    };

    // Send notification message AFTER all chunks finished uploading
    const firestoreResult = await this.writeFirestoreMessagePacket(cleanNrp, {
      msgId,
      packetType: 'WAU_CHAT',
      iv: encryptedText.iv,
      data: encryptedText.ciphertext,
      msgType: 'document',
      timestamp,
      senderName: myProfile.name,
      rank: myProfile.rank,
      unit: myProfile.unit,
      avatar: compactAvatar,
      replyTo: extra.replyTo,
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      fileName: file.name,
      fileSize: extra.fileSize,
      mimeType: resolvedMime,
      fileId,
      totalChunks,
    });

    let conn = this.connections.get(cleanNrp);
    let sentOverOpenConn = false;
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        sentOverOpenConn = true;
        this.pendingAckMap.set(msgId, {
          peerNrp: cleanNrp,
          packet,
          sentAt: Date.now(),
          attempts: 1,
        });
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
      }
    }

    if (!sentOverOpenConn) {
      const fallbackTimer = setTimeout(() => {
        this.chatFallbackTimers.delete(msgId);
        void this.sendFcmChatFallback(cleanNrp, msgId, `Mengirim file: ${file.name}`, packet, myProfile);
      }, 3000);
      this.chatFallbackTimers.set(msgId, fallbackTimer);
      if (!firestoreResult.ok) {
        this.outboxQueue.push({
          peerNrp: cleanNrp,
          packet,
          createdAt: Date.now(),
          attempts: 0,
        });
      }
    }

    return {
      id: msgId,
      chatId: cleanNrp,
      senderId: 'ME',
      senderName: 'Saya',
      text: messageText,
      timestamp,
      type: 'document',
      status: 'sent',
      replyTo: extra.replyTo || undefined,
      expiresAt: typeof extra.expiresAt === 'number' ? extra.expiresAt : undefined,
      mediaUrl: localBlobUrl || undefined,
      fileName: file.name,
      fileSize: extra.fileSize,
      mimeType: resolvedMime,
      fileId,
      totalChunks,
      transferProgress: 100,
    };
  }

  public async reassembleChunkedFileFromFirestore(
    peerNrp: string,
    msgId: string,
    fileId: string,
    totalChunks: number,
    fileName: string,
    mimeType: string
  ): Promise<void> {
    if (!fileId || totalChunks <= 0) return;
    const existingTask = this.inProgressChunkDownloads.get(fileId);
    if (existingTask) return existingTask;

    const task = (async () => {
      try {
        const cachedUrl = await getFileObjectUrlFromLocalDb(fileId);
        if (cachedUrl) {
          this.onFileChunkUpdateCallback?.(peerNrp, msgId, fileId, 100, cachedUrl);
          return;
        }

        await ensureSilentAnonymousAuth();
        const aesKey = await derivePairAesKey(this.myNrp, peerNrp);
        const decryptedParts: Uint8Array[] = [];
        const chunkDocIdsToDelete: string[] = [];

        let fallbackByIndex: Map<number, { id: string; data: any }> | null = null;

        for (let i = 0; i < totalChunks; i++) {
          const deterministicId = `${fileId}_c_${i}`.slice(0, 120);
          let chunkDocId = deterministicId;
          let chunkData: any = null;

          const snap = await getDoc(doc(db, 'waau_file_chunks', deterministicId));
          if (snap.exists()) {
            chunkData = snap.data();
          } else {
            if (!fallbackByIndex) {
              fallbackByIndex = new Map();
              const qSnap = await getDocs(
                query(collection(db, 'waau_file_chunks'), where('fileId', '==', fileId))
              );
              qSnap.forEach((d) => {
                const dData = d.data();
                if (typeof dData?.chunkIndex === 'number') {
                  fallbackByIndex!.set(dData.chunkIndex, { id: d.id, data: dData });
                }
              });
            }
            const found = fallbackByIndex.get(i);
            if (found) {
              chunkDocId = found.id;
              chunkData = found.data;
            }
          }

          if (!chunkData || !chunkData.data) {
            throw new Error(`Potongan file #${i + 1}/${totalChunks} tidak ditemukan di server.`);
          }

          chunkDocIdsToDelete.push(chunkDocId);
          const partBytes = chunkData.iv
            ? await decryptBinaryChunk(aesKey, chunkData.data, chunkData.iv)
            : base64ToUint8(chunkData.data);
          decryptedParts.push(partBytes);

          const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 100));
          this.onFileChunkUpdateCallback?.(peerNrp, msgId, fileId, pct);
        }

        const fullBlob = new Blob(decryptedParts as unknown as BlobPart[], {
          type: mimeType || 'application/octet-stream',
        });
        const localUrl = await saveFileToLocalDb(fileId, fullBlob, fileName, mimeType);
        this.onFileChunkUpdateCallback?.(peerNrp, msgId, fileId, 100, localUrl || undefined);

        // Delete temporary chunk documents after successful local persistence
        await Promise.allSettled(
          chunkDocIdsToDelete.map((cId) => deleteDoc(doc(db, 'waau_file_chunks', cId)))
        );
      } catch (err) {
        console.error('Failed to reassemble chunked file from Firestore:', err);
        this.onFileChunkUpdateCallback?.(peerNrp, msgId, fileId, -1);
      } finally {
        this.inProgressChunkDownloads.delete(fileId);
      }
    })();

    this.inProgressChunkDownloads.set(fileId, task);
    return task;
  }

  startCall(peerNrp: string, stream: MediaStream, type: 'voice' | 'video'): MediaConnection | null {
    const cleanNrp = normalizeNrp(peerNrp);
    this.cleanupFirestoreCallStateOnly();

    this.localStream = stream;
    this.remoteStream = null;
    this.activeCallPeerNrp = cleanNrp;
    this.isCallConnected = false;
    this.isMediaActuallyConnected = false;
    this.hasPeerSignaledCall = false;
    this.isEndingCall = false;
    this.callAnsweredAt = 0;
    this.iceRestartTried = false;
    this.clearCallRetryTimers();
    this.clearPendingHangupSignals(cleanNrp);

    try {
      (window as any).AndroidBridge?.setOutgoingTarget?.(cleanNrp);
      (window as any).AndroidBridge?.setCallState?.(true, type === 'video');
    } catch (e) {}

    // Send FCM Push-to-Wake ring signal so locked/backgrounded Android wakes immediately
    void this.sendFcmRingSignal(cleanNrp, type);

    // Start real-time WebRTC signaling via Cloud Firestore (waau_calls)
    void this.initiateFirestoreCall(cleanNrp, stream, type);

    return null;
  }

  private async initiateFirestoreCall(
    cleanNrp: string,
    stream: MediaStream,
    type: 'voice' | 'video'
  ) {
    if (!this.myNrp || !/^[0-9]{6}$/.test(this.myNrp) || !/^[0-9]{6}$/.test(cleanNrp)) {
      console.error('NRP pemanggil atau tujuan tidak valid (harus 6 digit angka).');
      if (!this.isEndingCall) {
        this.handleRemoteCallTerminated(cleanNrp);
      }
      return;
    }

    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
    }
    this.localStream = null;

    const callId = `call_${this.myNrp}_${cleanNrp}_${Date.now()}`.slice(0, 120);
    const livekitRoomName = `waau-${Date.now()}`;
    this.activeRoomId = livekitRoomName;
    this.roomParticipants = [this.myNrp, cleanNrp];
    this.activeFirestoreCallId = callId;
    this.activeFirestoreCallType = type;
    this.firestoreCallRole = 'caller';
    this.primaryPeerCallStatus = 'calling';
    this.callDocCreated = false;
    this.bufferedLocalIceCandidates = [];
    this.emitAllCallPeers();

    try {
      const callPayload: Record<string, any> = {
        callId,
        roomId: livekitRoomName,
        mode: 'livekit',
        livekitRoomName,
        participants: this.roomParticipants,
        callerNrp: this.myNrp,
        calleeNrp: cleanNrp,
        callerName: (this.myProfile?.name || `Prajurit (${this.myNrp})`).slice(0, 100),
        callerRank: (this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
        callType: type,
        status: 'ringing',
        offer: { type: 'offer', sdp: 'livekit-call' },
        callerIce: [],
        calleeIce: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (this.myProfile?.avatar && this.myProfile.avatar.length <= 28000) {
        callPayload.callerAvatar = this.myProfile.avatar;
      }

      await setDoc(doc(db, 'waau_calls', callId), callPayload);
      this.callDocCreated = true;

      this.subscribeToFirestoreCallDoc(callId, cleanNrp, 'caller');
      if (this.isEndingCall) return;

      await this.joinLiveKitRoom(livekitRoomName, type, this.roomParticipants);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, `waau_calls/${callId}`);
      } catch (e) {
        console.error('Failed creating Firestore LiveKit call:', e);
      }
      if (!this.isEndingCall) {
        this.handleRemoteCallTerminated(cleanNrp);
      }
    }
  }

  answerIncomingCall(stream: MediaStream) {
    this.localStream = stream;
    this.callAnsweredAt = Date.now();
    this.isCallConnected = false;
    this.isMediaActuallyConnected = false;
    this.hasPeerSignaledCall = true;
    this.isEndingCall = false;
    this.iceRestartTried = false;
    this.clearCallRetryTimers();
    soundManager.stopAllRingtones();
    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {}

    // 1. Primary Firestore WebRTC answer
    if (this.incomingFirestoreCall) {
      this.pendingAnswerStream = null;
      void this.answerFirestoreCall(this.incomingFirestoreCall.callId, stream);
      return;
    }

    // 2. Fallback if PeerJS MediaConnection is present
    if (this.activeCall) {
      this.pendingAnswerStream = null;
      try {
        this.activeCall.answer(stream);
        this.attachMediaConnectionMonitor(this.activeCall, normalizeNrp(this.activeCall.peer));
        void this.sendCallSignal(normalizeNrp(this.activeCall.peer), 'ANSWERED');
      } catch (e) {
        console.warn('Error answering activeCall:', e);
      }
      return;
    }

    // 3. Queue answer stream & actively query waau_calls if ringing doc hasn't hit onSnapshot yet
    this.pendingAnswerStream = stream;
    this.startFirestoreListeners();
    this.ensureConnected();
    if (this.myNrp && /^[0-9]{6}$/.test(this.myNrp)) {
      void getDocs(
        query(collection(db, 'waau_calls'), where('calleeNrp', '==', this.myNrp), limit(10))
      )
        .then((snap) => {
          if (!this.pendingAnswerStream || this.incomingFirestoreCall || this.firestorePc) return;
          const ringingDoc = snap.docs.find((d) => d.data()?.status === 'ringing' && d.data()?.offer?.sdp);
          if (ringingDoc) {
            const queued = this.pendingAnswerStream;
            this.pendingAnswerStream = null;
            void this.answerFirestoreCall(ringingDoc.id, queued);
          }
        })
        .catch(() => {});
    }
  }

  async switchCamera(targetFacingMode: 'user' | 'environment'): Promise<MediaStream | null> {
    this.livekitFacingMode = targetFacingMode;
    if (this.livekitRoom) {
      try {
        const camPub = this.livekitRoom.localParticipant.getTrackPublication(Track.Source.Camera);
        const camTrack = camPub?.track as any;
        if (camTrack && typeof camTrack.restartTrack === 'function') {
          await camTrack.restartTrack(getGroupVideoCaptureOptions(targetFacingMode));
        } else if (this.livekitDesiredCamEnabled) {
          await this.livekitRoom.localParticipant.setCameraEnabled(false);
          await this.livekitRoom.localParticipant.setCameraEnabled(
            true,
            getGroupVideoCaptureOptions(targetFacingMode)
          );
        }
        this.syncAllLiveKitParticipants();
        return this.localStream;
      } catch (err) {
        console.warn('LiveKit switchCamera fallback:', err);
        try {
          await this.livekitRoom.localParticipant.setCameraEnabled(false);
          await this.livekitRoom.localParticipant.setCameraEnabled(
            true,
            getGroupVideoCaptureOptions(targetFacingMode)
          );
          this.syncAllLiveKitParticipants();
          return this.localStream;
        } catch {}
      }
    }

    if (!this.localStream) return null;

    const prevVideoTracks = this.localStream.getVideoTracks();
    const wasVideoEnabled = prevVideoTracks.length > 0 ? prevVideoTracks[0].enabled : true;

    let newVideoStream: MediaStream | null = null;
    try {
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: targetFacingMode } },
        audio: false,
      });
    } catch {
      try {
        newVideoStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: targetFacingMode },
          audio: false,
        });
      } catch {
        return null;
      }
    }

    const newVideoTrack = newVideoStream.getVideoTracks()[0];
    if (!newVideoTrack) return null;
    newVideoTrack.enabled = wasVideoEnabled;

    const pcs: RTCPeerConnection[] = [];
    if (this.firestorePc) pcs.push(this.firestorePc);
    if ((this.activeCall as any)?.peerConnection) {
      pcs.push((this.activeCall as any).peerConnection);
    }

    for (const pc of pcs) {
      if (typeof pc.getSenders === 'function') {
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender && typeof videoSender.replaceTrack === 'function') {
          try {
            await videoSender.replaceTrack(newVideoTrack);
          } catch (err) {
            console.warn('replaceTrack error during switchCamera:', err);
          }
        }
      }
    }

    for (const sess of this.extraMeshPeers.values()) {
      if (typeof sess.pc.getSenders === 'function') {
        const videoSender = sess.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender && typeof videoSender.replaceTrack === 'function') {
          try {
            await videoSender.replaceTrack(newVideoTrack);
          } catch (err) {}
        }
      }
    }

    prevVideoTracks.forEach((t) => {
      try {
        t.stop();
      } catch (e) {}
    });

    const combinedStream = new MediaStream([
      ...this.localStream.getAudioTracks(),
      newVideoTrack,
    ]);
    this.localStream = combinedStream;
    if (this.getActiveCallParticipantNrps().length > 2) {
      this.hasAppliedGroupVideoConstraint = false;
      await this.applyGroupVideoResolutionLimit();
    }
    return combinedStream;
  }

  public async upgradeCallToVideo(): Promise<MediaStream | null> {
    if (this.livekitRoom) {
      this.activeFirestoreCallType = 'video';
      this.livekitDesiredCamEnabled = true;
      if (this.activeFirestoreCallId && !this.endedFirestoreCallIds.has(this.activeFirestoreCallId)) {
        void updateDoc(doc(db, 'waau_calls', this.activeFirestoreCallId), {
          callType: 'video',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      try {
        (window as any).AndroidBridge?.setCallState?.(true, true);
        (window as any).AndroidBridge?.prepareHardwareCallSession?.(true);
        (window as any).AndroidBridge?.setSpeakerphoneOn?.(true);
      } catch (e) {}
      try {
        await this.livekitRoom.localParticipant.setCameraEnabled(
          true,
          getGroupVideoCaptureOptions(this.livekitFacingMode)
        );
      } catch {
        await this.livekitRoom.localParticipant.setCameraEnabled(true).catch(() => {});
      }
      this.syncAllLiveKitParticipants();
      this.onCallTypeChangedCallback?.('video');
      return this.localStream;
    }

    if (!this.localStream) return null;

    const isGroupCall = this.getActiveCallParticipantNrps().length > 2;
    const videoConstraints: MediaTrackConstraints = isGroupCall
      ? {
          facingMode: 'user',
          width: { ideal: 480, max: 480 },
          height: { ideal: 360, max: 360 },
          frameRate: { ideal: 15, max: 15 },
        }
      : { facingMode: 'user' };

    let videoStream: MediaStream | null = null;
    try {
      videoStream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
    } catch {
      try {
        videoStream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      } catch (err) {
        console.error('Failed acquiring camera for video upgrade:', err);
        return null;
      }
    }

    const newVideoTrack = videoStream.getVideoTracks()[0];
    if (!newVideoTrack) return null;

    this.localStream.getVideoTracks().forEach((old) => {
      try {
        old.stop();
      } catch (e) {}
    });

    const combinedStream = new MediaStream([
      ...this.localStream.getAudioTracks(),
      newVideoTrack,
    ]);
    this.localStream = combinedStream;
    this.activeFirestoreCallType = 'video';

    try {
      (window as any).AndroidBridge?.setCallState?.(true, true);
      (window as any).AndroidBridge?.prepareHardwareCallSession?.(true);
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(true);
    } catch (e) {}

    const renegotiatePc = async (
      pc: RTCPeerConnection,
      targetDocRef: DocumentReference | null,
      onOfferSent: (sdp: string) => void
    ) => {
      if (!pc || pc.signalingState === 'closed' || !targetDocRef) return;
      try {
        const existingSender = pc
          .getSenders()
          .find((s) => s.track?.kind === 'video');
        if (existingSender && typeof existingSender.replaceTrack === 'function') {
          await existingSender.replaceTrack(newVideoTrack);
        } else {
          const videoTransceiver = pc
            .getTransceivers?.()
            .find(
              (tr) =>
                tr.receiver?.track?.kind === 'video' || tr.sender?.track?.kind === 'video'
            );
          if (videoTransceiver && typeof videoTransceiver.sender?.replaceTrack === 'function') {
            if (videoTransceiver.direction === 'recvonly' || videoTransceiver.direction === 'inactive') {
              videoTransceiver.direction = 'sendrecv';
            }
            await videoTransceiver.sender.replaceTrack(newVideoTrack);
          } else {
            pc.addTrack(newVideoTrack, combinedStream);
          }
        }
        this.ensureVideoTransceiversSendRecv(pc, combinedStream, true);

        const offerDesc = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        const sdp = offerDesc.sdp || '';
        onOfferSent(sdp);
        await pc.setLocalDescription(offerDesc);
        await updateDoc(targetDocRef, {
          callType: 'video',
          offer: { type: offerDesc.type, sdp },
          renegotiateBy: this.myNrp,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Failed renegotiating video upgrade on PC:', err);
      }
    };

    if (this.firestorePc && this.activeFirestoreCallId) {
      await renegotiatePc(this.firestorePc, doc(db, 'waau_calls', this.activeFirestoreCallId), (sdp) => {
        this.lastSentLocalOfferSdp = sdp;
      });
    }

    for (const sess of this.extraMeshPeers.values()) {
      await renegotiatePc(sess.pc, sess.docRef, (sdp) => {
        sess.lastSentLocalOfferSdp = sdp;
      });
    }

    if (isGroupCall) {
      this.hasAppliedGroupVideoConstraint = false;
      await this.applyGroupVideoResolutionLimit();
    }

    this.extraMeshPeers.forEach((sess, pNrp) => {
      if (sess.remoteStream) {
        this.attachMeshPeerAudioElement(pNrp, sess.remoteStream);
      }
    });
    this.emitRemoteStreamsByNrp();
    this.onCallTypeChangedCallback?.('video');
    return combinedStream;
  }

  private lookupPeerMeta(nrp: string): { peerName: string; rank: string; avatar: string } {
    const found = this.mergedDirectoryPeers.find((p) => normalizeNrp(p.id) === nrp);
    return {
      peerName: found?.name || `Prajurit (${nrp})`,
      rank: found?.rank || 'Prajurit AU',
      avatar: found?.avatar || '',
    };
  }

  public getActiveCallParticipantNrps(): string[] {
    const set = new Set<string>();
    if (this.myNrp) set.add(this.myNrp);
    if (this.activeCallPeerNrp) set.add(normalizeNrp(this.activeCallPeerNrp));
    this.roomParticipants.forEach((n) => set.add(normalizeNrp(n)));
    this.extraMeshPeers.forEach((_v, k) => set.add(normalizeNrp(k)));
    if (this.livekitRoom) {
      this.livekitRoom.remoteParticipants.forEach((p) => {
        const clean = normalizeNrp(p.identity);
        if (clean) set.add(clean);
      });
    }
    return Array.from(set).filter((n) => /^[0-9]{6}$/.test(n));
  }

  private hasCallPeer(nrp: string): boolean {
    const clean = normalizeNrp(nrp);
    if (this.livekitRoom) {
      let found = false;
      this.livekitRoom.remoteParticipants.forEach((p) => {
        if (normalizeNrp(p.identity) === clean) found = true;
      });
      if (found) return true;
    }
    return (
      normalizeNrp(this.activeCallPeerNrp) === clean ||
      this.extraMeshPeers.has(clean)
    );
  }

  public get isLiveKitGroupActive(): boolean {
    return Boolean(this.livekitRoom || this.livekitRoomName || this.isJoiningLiveKit);
  }

  public get isMultiPeerGroupActive(): boolean {
    return this.isLiveKitGroupActive && this.roomParticipants.length > 2;
  }

  public getLiveKitStatus(): {
    active: boolean;
    connected: boolean;
    connecting: boolean;
    stage: string;
    error: string;
    participantCount: number;
    roomName: string;
  } {
    const active = this.isLiveKitGroupActive;
    const connected = this.livekitRoom?.state === ConnectionState.Connected;
    const connecting = active && !connected && !this.livekitError;
    const participantCount = this.livekitRoom
      ? this.livekitRoom.remoteParticipants.size + 1
      : Math.max(1, this.roomParticipants.length);
    return {
      active,
      connected,
      connecting,
      stage: this.livekitStage,
      error: this.livekitError,
      participantCount,
      roomName: this.livekitRoomName || this.activeRoomId,
    };
  }

  public getLiveKitLocalVideoTrack(): any {
    return this.livekitLocalVideoTrack;
  }

  public getLiveKitVideoTracksByNrp(): Record<string, any> {
    return { ...this.livekitVideoTracksByNrp };
  }

  private emitLiveKitStatus() {
    const status = this.getLiveKitStatus();
    this.onLiveKitStatusChangedCallback?.(status);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('waau-livekit-state', { detail: status }));
    }
  }

  public async setLiveKitMicrophoneEnabled(enabled: boolean): Promise<boolean> {
    this.livekitDesiredMicEnabled = enabled;
    if (!this.livekitRoom) return false;
    try {
      await this.livekitRoom.localParticipant.setMicrophoneEnabled(enabled);
      this.syncAllLiveKitParticipants();
      return true;
    } catch (err) {
      console.warn('LiveKit setMicrophoneEnabled error:', err);
      return false;
    }
  }

  public async setLiveKitCameraEnabled(enabled: boolean): Promise<boolean> {
    this.livekitDesiredCamEnabled = enabled;
    if (!this.livekitRoom) return false;
    try {
      if (enabled) {
        await this.livekitRoom.localParticipant
          .setCameraEnabled(true, getGroupVideoCaptureOptions(this.livekitFacingMode))
          .catch(async () => {
            await this.livekitRoom?.localParticipant.setCameraEnabled(true);
          });
      } else {
        await this.livekitRoom.localParticipant.setCameraEnabled(false);
      }
      this.syncAllLiveKitParticipants();
      return true;
    } catch (err) {
      console.warn('LiveKit setCameraEnabled error:', err);
      return false;
    }
  }

  private closeLegacyWebRtcForLiveKit() {
    this.clearCallRetryTimers();
    this.clearCallMonitor();
    this.clearFirestoreConnectMonitors();
    this.stopRoomPeersListener();
    this.pendingMeshPeerInits.clear();
    this.queuedMeshInvites.clear();

    if (this.firestorePc) {
      try {
        this.firestorePc.getSenders().forEach((sender) => {
          try {
            sender.track?.stop();
          } catch {}
        });
      } catch {}
      try {
        this.firestorePc.close();
      } catch {}
      this.firestorePc = null;
    }

    for (const [pNrp, sess] of Array.from(this.extraMeshPeers.entries())) {
      this.extraMeshPeers.delete(pNrp);
      if (sess.callUnsub) sess.callUnsub();
      if (sess.candUnsub) sess.candUnsub();
      if (sess.statsInterval) clearInterval(sess.statsInterval);
      if (sess.iceRestartTimer) clearTimeout(sess.iceRestartTimer);
      try {
        sess.pc.getSenders().forEach((s) => {
          try {
            s.track?.stop();
          } catch {}
        });
      } catch {}
      try {
        sess.pc.close();
      } catch {}
      this.removeMeshPeerAudioElement(pNrp);
    }

    if (this.activeCall) {
      const callToClose = this.activeCall;
      this.activeCall = null;
      try {
        const pc: RTCPeerConnection | undefined = (callToClose as any).peerConnection;
        if (pc && typeof pc.getSenders === 'function') {
          pc.getSenders().forEach((s) => {
            try {
              s.track?.stop();
            } catch {}
          });
        }
      } catch {}
      try {
        callToClose.removeAllListeners?.();
        callToClose.close();
      } catch {}
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      this.localStream = null;
    }

    this.attachStreamToRemoteAudioElement(null, 'voice');
  }

  private ensureLiveKitRemoteAudioAttached(peerNrp: string, track: RemoteTrack) {
    if (typeof document === 'undefined' || !track || track.kind !== Track.Kind.Audio) return;
    const key = `${peerNrp}_${track.sid || track.mediaStreamTrack?.id || 'audio'}`;
    const existingEl = this.livekitRemoteAudioEls.get(key);
    if (existingEl && document.body.contains(existingEl)) {
      existingEl.muted = false;
      existingEl.volume = 1.0;
      (existingEl as any).playsInline = true;
      existingEl.play().catch(() => {});
      return;
    }
    try {
      const audioEl = track.attach() as HTMLAudioElement;
      audioEl.autoplay = true;
      (audioEl as any).playsInline = true;
      audioEl.setAttribute('playsinline', '');
      audioEl.setAttribute('autoplay', '');
      audioEl.setAttribute('data-waau-call-media', 'true');
      audioEl.setAttribute('data-livekit-peer-nrp', peerNrp);
      audioEl.muted = false;
      audioEl.volume = 1.0;
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
      audioEl.play().catch(() => {});
      this.livekitRemoteAudioEls.set(key, audioEl);
    } catch (err) {
      console.warn('LiveKit remote audio attach error:', err);
    }
  }

  private cleanupRemoteAudioForTrack(peerNrp: string, track: RemoteTrack) {
    const key = `${peerNrp}_${track.sid || track.mediaStreamTrack?.id || 'audio'}`;
    const el = this.livekitRemoteAudioEls.get(key);
    if (el) {
      try {
        track.detach(el);
      } catch {}
      el.remove();
      this.livekitRemoteAudioEls.delete(key);
    }
  }

  private cleanupRemoteAudioForPeer(peerNrp: string) {
    const prefix = `${peerNrp}_`;
    for (const [key, el] of Array.from(this.livekitRemoteAudioEls.entries())) {
      if (key.startsWith(prefix)) {
        try {
          el.srcObject = null;
          el.remove();
        } catch {}
        this.livekitRemoteAudioEls.delete(key);
      }
    }
  }

  private syncAllLiveKitParticipants() {
    const room = this.livekitRoom;
    if (!room || this.isEndingCall) return;

    applyLiveKitSubscriptionQuality(room);

    // Sync local participant tracks
    let localVideo: any = null;
    const localMediaTracks: MediaStreamTrack[] = [];
    room.localParticipant.trackPublications.forEach((pub) => {
      if (pub.kind === Track.Kind.Video && pub.track && !pub.isMuted) {
        localVideo = pub.track;
      }
      if (pub.track?.mediaStreamTrack && pub.track.mediaStreamTrack.readyState === 'live') {
        localMediaTracks.push(pub.track.mediaStreamTrack);
      }
    });
    this.livekitLocalVideoTrack = localVideo;
    this.localStream = localMediaTracks.length > 0 ? new MediaStream(localMediaTracks) : null;
    this.onLocalStreamUpdatedCallback?.(this.localStream || new MediaStream());

    // Sync ALL remote participants currently in the room (not just TrackSubscribed!)
    const nextRemoteStreams: Record<string, MediaStream> = {};
    const nextVideoTracks: Record<string, any> = {};
    const remoteList: CallParticipant[] = [];
    const seenNrps = new Set<string>();

    room.remoteParticipants.forEach((participant: RemoteParticipant) => {
      const peerNrp = normalizeNrp(participant.identity);
      if (!peerNrp || peerNrp === this.myNrp) return;
      seenNrps.add(peerNrp);

      const mediaTracks: MediaStreamTrack[] = [];
      let videoTrack: any = null;
      let audioTrack: any = null;
      let isVideoMuted = true;
      let isAudioMuted = true;

      participant.trackPublications.forEach((pub) => {
        if (pub.kind === Track.Kind.Video) {
          if (pub.track) {
            videoTrack = pub.track;
            isVideoMuted = pub.isMuted;
            if (pub.track.mediaStreamTrack) {
              mediaTracks.push(pub.track.mediaStreamTrack);
            }
          }
        } else if (pub.kind === Track.Kind.Audio) {
          if (pub.track) {
            audioTrack = pub.track;
            isAudioMuted = pub.isMuted;
            this.ensureLiveKitRemoteAudioAttached(peerNrp, pub.track as RemoteTrack);
            if (pub.track.mediaStreamTrack) {
              mediaTracks.push(pub.track.mediaStreamTrack);
            }
          }
        }
      });

      const stream = mediaTracks.length > 0 ? new MediaStream(mediaTracks) : null;
      if (stream) {
        nextRemoteStreams[peerNrp] = stream;
      }
      if (videoTrack) {
        nextVideoTracks[peerNrp] = videoTrack;
      }

      const meta = this.lookupPeerMeta(peerNrp);
      remoteList.push({
        peerNrp,
        peerName: participant.name || meta.peerName,
        rank: meta.rank,
        avatar: meta.avatar,
        remoteStream: stream,
        videoTrack,
        audioTrack,
        isVideoMuted,
        isAudioMuted,
        status: 'connected',
      });
    });

    // Include invited NRPs not yet joined in room as ringing/connecting tiles (up to 3 remote)
    for (const rawNrp of this.roomParticipants) {
      if (remoteList.length >= 3) break;
      const clean = normalizeNrp(rawNrp);
      if (!clean || clean === this.myNrp || seenNrps.has(clean)) continue;
      seenNrps.add(clean);
      const meta = this.lookupPeerMeta(clean);
      remoteList.push({
        peerNrp: clean,
        peerName: meta.peerName,
        rank: meta.rank,
        avatar: meta.avatar,
        remoteStream: null,
        videoTrack: null,
        audioTrack: null,
        status: 'ringing',
      });
    }

    this.remoteStreamsByNrp = nextRemoteStreams;
    this.livekitVideoTracksByNrp = nextVideoTracks;

    const remoteHasUnmutedVideo = remoteList.some(
      (p) => Boolean(p.videoTrack) && !p.isVideoMuted
    );
    if (remoteHasUnmutedVideo && this.activeFirestoreCallType !== 'video') {
      this.activeFirestoreCallType = 'video';
      this.onCallTypeChangedCallback?.('video');
    }

    if (room.remoteParticipants.size > 0) {
      this.livekitHadRemoteParticipant = true;
      soundManager.stopAllRingtones();
      this.isCallConnected = true;
      this.isMediaActuallyConnected = true;
      this.primaryPeerCallStatus = 'connected';
      const firstConnected = remoteList.find((p) => p.status === 'connected');
      if (firstConnected) {
        this.activeCallPeerNrp = firstConnected.peerNrp;
        this.remoteStream = firstConnected.remoteStream || null;
        this.onCallMediaConnectedCallback?.(firstConnected.peerNrp);
      }
    } else if (remoteList[0]) {
      this.activeCallPeerNrp = remoteList[0].peerNrp;
    }

    this.onRemoteStreamsChangedCallback?.({ ...this.remoteStreamsByNrp });
    this.onCallPeersChangedCallback?.(remoteList);
    this.emitLiveKitStatus();
  }

  private handleLiveKitEmptyAfterPeersLeft() {
    if (this.isEndingCall) return;
    const lastPeer = this.activeCallPeerNrp || 'group';
    this.isEndingCall = true;
    soundManager.stopAllRingtones();
    this.cleanupCallTracks();
    this.onCallSignalCallback?.(lastPeer, 'HANGUP');
  }

  private handleLiveKitRoomDisconnected() {
    if (this.isEndingCall) return;
    const lastPeer = this.activeCallPeerNrp || 'group';
    this.isEndingCall = true;
    soundManager.stopAllRingtones();
    this.cleanupCallTracks();
    this.onCallSignalCallback?.(lastPeer, 'HANGUP');
  }

  public async joinLiveKitRoom(
    roomName: string,
    callType: 'voice' | 'video' = this.activeFirestoreCallType,
    participantsList: string[] = this.roomParticipants
  ): Promise<void> {
    return this.connectToLiveKitRoom(roomName, callType, participantsList);
  }

  private async connectToLiveKitRoom(
    roomName: string,
    callType: 'voice' | 'video',
    participantsList: string[]
  ): Promise<void> {
    if (!roomName || !this.myNrp || this.isEndingCall) return;

    const normalizedList = Array.from(
      new Set(
        participantsList
          .map((n) => normalizeNrp(String(n || '')))
          .filter((n) => /^[0-9]{6}$/.test(n))
      )
    ).slice(0, 4);
    if (!normalizedList.includes(this.myNrp) && normalizedList.length < 4) {
      normalizedList.unshift(this.myNrp);
    }
    this.roomParticipants = normalizedList;
    this.activeRoomId = roomName;
    this.activeFirestoreCallType = callType;

    // If already connected or connecting to this same LiveKit room, just sync participants & upgrade video if needed
    if (this.livekitRoom && this.livekitRoomName === roomName) {
      if (callType === 'video' && !this.livekitDesiredCamEnabled) {
        await this.setLiveKitCameraEnabled(true);
      }
      this.syncAllLiveKitParticipants();
      return;
    }

    if (this.isJoiningLiveKit && this.livekitRoomName === roomName) {
      this.emitLiveKitStatus();
      return;
    }

    // Disconnect any previous LiveKit room if roomName changed
    if (this.livekitRoom) {
      try {
        this.livekitRoom.removeAllListeners();
        await this.livekitRoom.disconnect();
      } catch {}
      this.livekitRoom = null;
    }

    this.isJoiningLiveKit = true;
    this.livekitError = '';
    this.livekitStage = 'LK: Buat Token...';
    this.livekitHadRemoteParticipant = false;
    this.livekitRoomName = roomName;
    this.livekitDesiredMicEnabled = true;
    this.livekitDesiredCamEnabled = callType === 'video';

    // CRITICAL: Tear down 1-on-1 WebRTC PeerConnection & free Android hardware camera BEFORE LiveKit connects
    this.closeLegacyWebRtcForLiveKit();

    const room = createLiveKitGroupRoom();
    this.livekitRoom = room;
    let hasEverConnected = false;
    this.emitLiveKitStatus();
    this.syncAllLiveKitParticipants();

    room.on(RoomEvent.ConnectionStateChanged, () => {
      if (this.livekitRoom !== room) return;
      if (room.state === ConnectionState.Connected) {
        hasEverConnected = true;
        this.livekitError = '';
        this.livekitStage = '';
      }
      this.emitLiveKitStatus();
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.Connected, () => {
      if (this.livekitRoom !== room) return;
      hasEverConnected = true;
      this.livekitError = '';
      this.livekitStage = '';
      this.emitLiveKitStatus();
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.ParticipantConnected, (participant) => {
      if (this.livekitRoom !== room) return;
      const n = normalizeNrp(participant.identity);
      if (n && !this.roomParticipants.includes(n) && this.roomParticipants.length < 4) {
        this.roomParticipants = [...this.roomParticipants, n];
      }
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.ParticipantDisconnected, (participant) => {
      if (this.livekitRoom !== room) return;
      const n = normalizeNrp(participant.identity);
      if (n) {
        this.cleanupRemoteAudioForPeer(n);
        delete this.remoteStreamsByNrp[n];
        delete this.livekitVideoTracksByNrp[n];
        this.roomParticipants = this.roomParticipants.filter((id) => id !== n);
      }
      this.syncAllLiveKitParticipants();
      if (this.livekitHadRemoteParticipant && room.remoteParticipants.size === 0 && !this.isEndingCall) {
        this.handleLiveKitEmptyAfterPeersLeft();
      }
    });
    room.on(RoomEvent.TrackPublished, (pub) => {
      if (this.livekitRoom !== room) return;
      if (pub.kind === Track.Kind.Video && !pub.isSubscribed) {
        try {
          (pub as RemoteTrackPublication).setSubscribed(true);
        } catch {}
      }
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
      if (this.livekitRoom !== room) return;
      if (track.kind === Track.Kind.Audio) {
        this.ensureLiveKitRemoteAudioAttached(
          normalizeNrp(participant.identity),
          track as RemoteTrack
        );
      }
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
      if (this.livekitRoom !== room) return;
      if (track.kind === Track.Kind.Audio) {
        try {
          track.detach().forEach((el) => el.remove());
        } catch {}
        this.cleanupRemoteAudioForTrack(
          normalizeNrp(participant.identity),
          track as RemoteTrack
        );
      }
      this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.TrackMuted, () => {
      if (this.livekitRoom === room) this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.TrackUnmuted, () => {
      if (this.livekitRoom === room) this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.LocalTrackPublished, () => {
      if (this.livekitRoom === room) this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.LocalTrackUnpublished, () => {
      if (this.livekitRoom === room) this.syncAllLiveKitParticipants();
    });
    room.on(RoomEvent.Disconnected, (reason) => {
      if (this.livekitRoom !== room) return;
      if (!hasEverConnected) {
        if (!this.livekitError && reason !== undefined) {
          this.livekitError = `Koneksi LiveKit terputus (reason: ${String(reason)})`;
        }
        this.livekitStage = '';
        this.emitLiveKitStatus();
        return;
      }
      this.emitLiveKitStatus();
      if (!this.isEndingCall) {
        this.handleLiveKitRoomDisconnected();
      }
    });

    try {
      // Tahap 1: Buat Token JWT
      this.livekitStage = 'LK: Buat Token...';
      this.emitLiveKitStatus();
      const displayName = this.myProfile?.name || `Prajurit (${this.myNrp})`;
      const token = await createLiveKitRoomToken(roomName, this.myNrp, displayName);
      if (this.isEndingCall || this.livekitRoom !== room) {
        this.isJoiningLiveKit = false;
        return;
      }

      // Tahap 2: Sambungkan ke Server LiveKit terlebih dahulu (timeout 10 detik)
      this.livekitStage = 'LK: Sambung Server...';
      this.emitLiveKitStatus();
      let connectTimeoutId: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          room.connect(LIVEKIT_URL, token, { autoSubscribe: true }),
          new Promise<never>((_resolve, reject) => {
            connectTimeoutId = setTimeout(() => {
              reject(new Error(`Timeout 10s menyambung server LiveKit (${LIVEKIT_URL})`));
            }, 10000);
          }),
        ]);
      } finally {
        if (connectTimeoutId) {
          clearTimeout(connectTimeoutId);
          connectTimeoutId = null;
        }
      }

      if (this.isEndingCall || this.livekitRoom !== room) {
        await room.disconnect().catch(() => {});
        this.isJoiningLiveKit = false;
        return;
      }

      // Tahap 3: Terhubung! Langsung tampilkan hijau LK OK dan pasang semua track remote yang sudah ada
      hasEverConnected = true;
      this.livekitError = '';
      this.livekitStage = '';
      this.emitLiveKitStatus();
      this.syncAllLiveKitParticipants();

      // Nyalakan mikrofon dan kamera di try/catch terpisah agar tidak menghambat status LK OK
      try {
        await room.localParticipant.setMicrophoneEnabled(this.livekitDesiredMicEnabled);
      } catch (micErr) {
        console.warn('LiveKit enable mic warning:', micErr);
      }

      if (this.livekitDesiredCamEnabled) {
        try {
          await room.localParticipant.setCameraEnabled(
            true,
            getGroupVideoCaptureOptions(this.livekitFacingMode)
          );
        } catch (camErr) {
          console.warn('LiveKit enable cam warning:', camErr);
          try {
            await room.localParticipant.setCameraEnabled(true);
          } catch (camFallbackErr) {
            console.warn('LiveKit enable cam fallback warning:', camFallbackErr);
          }
        }
      }

      this.syncAllLiveKitParticipants();
      this.emitLiveKitStatus();
    } catch (err: any) {
      console.error('Failed connecting to LiveKit room:', err);
      const rawMsg =
        err instanceof Error && err.message
          ? err.message
          : typeof err === 'string'
          ? err
          : 'Gagal menyambung ke server LiveKit';
      this.livekitStage = '';
      this.livekitError = rawMsg;
      if (this.livekitRoom === room) {
        try {
          room.removeAllListeners();
          void room.disconnect();
        } catch {}
        this.livekitRoom = null;
      }
      this.emitLiveKitStatus();
    } finally {
      this.isJoiningLiveKit = false;
    }
  }

  private sendUpgradeToLiveKitSignal(
    targetNrp: string,
    livekitRoomName: string,
    participants: string[],
    callType: 'voice' | 'video'
  ) {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget || cleanTarget === this.myNrp) return;
    const conn = this.connections.get(cleanTarget);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send({
          type: 'CALL_SIGNAL',
          action: 'UPGRADE_TO_LIVEKIT',
          mode: 'livekit',
          livekitRoomName,
          participants: participants.slice(0, 4),
          callType,
          fromNrp: this.myNrp,
          sentAt: Date.now(),
        });
      } catch {}
    }
  }

  private async sendLiveKitGroupInvite(
    targetNrp: string,
    roomName: string,
    participants: string[]
  ): Promise<void> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget || !roomName || !this.myNrp) return;
    const callId = `lk_${roomName}_${cleanTarget}_${Date.now()}`.slice(0, 120);
    this.livekitInvitedCalls.push({ callId, targetNrp: cleanTarget });
    void this.sendFcmRingSignal(cleanTarget, this.activeFirestoreCallType);

    const payload: Record<string, any> = {
      callId,
      roomId: roomName,
      mode: 'livekit',
      livekitRoomName: roomName,
      participants: participants.slice(0, 4),
      callerNrp: this.myNrp,
      calleeNrp: cleanTarget,
      callerName: (this.myProfile?.name || `Prajurit (${this.myNrp})`).slice(0, 100),
      callerRank: (this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
      callType: this.activeFirestoreCallType,
      status: 'ringing',
      offer: { type: 'offer', sdp: 'livekit-group-invite' },
      callerIce: [],
      calleeIce: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (this.myProfile?.avatar && this.myProfile.avatar.length <= 28000) {
      payload.callerAvatar = this.myProfile.avatar;
    }
    try {
      await setDoc(doc(db, 'waau_calls', callId), payload);
    } catch (err) {
      console.error('Failed sending LiveKit group invite:', err);
    }
  }

  private emitRemoteStreamsByNrp() {
    if (this.activeCallPeerNrp && this.remoteStream) {
      const cleanPrimary = normalizeNrp(this.activeCallPeerNrp);
      if (cleanPrimary) {
        this.remoteStreamsByNrp[cleanPrimary] = this.remoteStream;
      }
    }
    this.extraMeshPeers.forEach((sess, pNrp) => {
      if (sess.remoteStream) {
        this.remoteStreamsByNrp[normalizeNrp(pNrp)] = sess.remoteStream;
      }
    });
    this.onRemoteStreamsChangedCallback?.({ ...this.remoteStreamsByNrp });
  }

  private async applyGroupVideoResolutionLimit(): Promise<void> {
    if (this.activeFirestoreCallType !== 'video' || !this.localStream) return;
    const participantCount = Math.max(
      this.roomParticipants.length,
      this.getActiveCallParticipantNrps().length
    );
    if (participantCount <= 2) return;

    this.hasAppliedGroupVideoConstraint = true;
    const isLargeGroup = participantCount >= 5;
    const targetTier = isLargeGroup ? 2 : 1;
    const targetWidth = isLargeGroup ? 320 : 480;
    const targetHeight = isLargeGroup ? 240 : 360;
    const targetFps = isLargeGroup ? 12 : 15;
    const targetBitrate = isLargeGroup ? 140000 : 250000;

    for (const track of this.localStream.getVideoTracks()) {
      if (
        track.readyState !== 'live' ||
        typeof track.applyConstraints !== 'function' ||
        (track as any).__waauGroupTier >= targetTier
      ) {
        continue;
      }
      (track as any).__waauGroupTier = targetTier;
      try {
        await track.applyConstraints({
          width: { ideal: targetWidth, max: targetWidth },
          height: { ideal: targetHeight, max: targetHeight },
          frameRate: { ideal: targetFps, max: targetFps },
        });
      } catch {
        try {
          await track.applyConstraints({
            width: { ideal: targetWidth },
            height: { ideal: targetHeight },
            frameRate: { ideal: targetFps },
          });
        } catch {}
      }
    }

    const capPeerSenders = async (pc: RTCPeerConnection | null) => {
      if (!pc || pc.signalingState === 'closed' || typeof pc.getSenders !== 'function') return;
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== 'video' || typeof sender.getParameters !== 'function') continue;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings = params.encodings.map((enc) => ({
            ...enc,
            maxBitrate: targetBitrate,
            maxFramerate: targetFps,
          }));
          await sender.setParameters(params).catch(() => {});
        } catch {}
      }
    };

    await capPeerSenders(this.firestorePc);
    for (const sess of this.extraMeshPeers.values()) {
      await capPeerSenders(sess.pc);
    }
  }

  private emitAllCallPeers() {
    const list: CallParticipant[] = [];
    if (this.activeCallPeerNrp) {
      const cleanPrimary = normalizeNrp(this.activeCallPeerNrp);
      const meta = this.lookupPeerMeta(cleanPrimary);
      const primaryStream = this.remoteStreamsByNrp[cleanPrimary] || this.remoteStream;
      if (cleanPrimary && primaryStream) {
        this.remoteStreamsByNrp[cleanPrimary] = primaryStream;
      }
      list.push({
        peerNrp: cleanPrimary,
        peerName: meta.peerName,
        rank: meta.rank,
        avatar: meta.avatar,
        remoteStream: primaryStream,
        status: this.isMediaActuallyConnected ? 'connected' : this.primaryPeerCallStatus,
      });
    }
    this.extraMeshPeers.forEach((sess) => {
      const meshStream = sess.remoteStream || this.remoteStreamsByNrp[sess.peerNrp] || null;
      if (meshStream) {
        this.remoteStreamsByNrp[sess.peerNrp] = meshStream;
      }
      list.push({
        peerNrp: sess.peerNrp,
        peerName: sess.peerName,
        rank: sess.rank,
        avatar: sess.avatar,
        remoteStream: meshStream,
        status: sess.status,
      });
    });
    this.onCallPeersChangedCallback?.(list);
  }

  private attachMeshPeerAudioElement(peerNrp: string, stream: MediaStream | null) {
    if (typeof document === 'undefined' || !document.body) return;
    const elId = `waau-remote-audio-${peerNrp}`;
    let audioEl = document.getElementById(elId) as HTMLAudioElement | null;
    if (!stream) {
      if (audioEl) {
        try {
          audioEl.pause();
        } catch (e) {}
        audioEl.srcObject = null;
        audioEl.remove();
      }
      return;
    }
    if (!audioEl) {
      audioEl = document.createElement('audio');
      audioEl.id = elId;
      audioEl.autoplay = true;
      audioEl.setAttribute('autoplay', '');
      audioEl.setAttribute('playsinline', '');
      (audioEl as any).playsInline = true;
      audioEl.volume = 1.0;
      audioEl.muted = this.activeFirestoreCallType === 'video';
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
    }
    if (audioEl.srcObject !== stream) {
      audioEl.srcObject = stream;
    }
    audioEl.volume = 1.0;
    const isGroupVideo = this.activeFirestoreCallType === 'video';
    audioEl.muted = isGroupVideo;
    if (!isGroupVideo) {
      audioEl.play().catch(() => {});
    }
  }

  private removeMeshPeerAudioElement(peerNrp: string) {
    this.attachMeshPeerAudioElement(peerNrp, null);
  }

  private async deleteMeshSessionDoc(sess: MeshPeerSession): Promise<void> {
    for (const subcol of ['callerCandidates', 'calleeCandidates']) {
      try {
        const candSnap = await getDocs(query(collection(sess.docRef, subcol), limit(100)));
        await Promise.all(candSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
      } catch (e) {}
    }
    try {
      await deleteDoc(sess.docRef);
    } catch (e) {}
  }

  private removeMeshPeer(peerNrp: string) {
    const clean = normalizeNrp(peerNrp);
    const sess = this.extraMeshPeers.get(clean);
    if (!sess) return;
    this.extraMeshPeers.delete(clean);
    delete this.remoteStreamsByNrp[clean];
    this.endedFirestoreCallIds.add(sess.callId);
    if (sess.callUnsub) sess.callUnsub();
    if (sess.candUnsub) sess.candUnsub();
    if (sess.statsInterval) clearInterval(sess.statsInterval);
    if (sess.iceRestartTimer) clearTimeout(sess.iceRestartTimer);
    try {
      sess.pc.close();
    } catch (e) {}
    this.removeMeshPeerAudioElement(clean);
    setTimeout(() => void this.deleteMeshSessionDoc(sess), 800);
    this.emitRemoteStreamsByNrp();
    this.emitAllCallPeers();
  }

  private stopRoomPeersListener() {
    if (this.roomPeersUnsub) {
      this.roomPeersUnsub();
      this.roomPeersUnsub = null;
    }
    this.listenedRoomPeersId = '';
  }

  private startRoomPeersListener(roomId: string) {
    if (!roomId || !this.myNrp || this.isEndingCall) return;
    if (this.listenedRoomPeersId === roomId && this.roomPeersUnsub) return;

    this.stopRoomPeersListener();
    this.listenedRoomPeersId = roomId;

    this.roomPeersUnsub = onSnapshot(
      query(
        collection(db, 'waau_calls', roomId, 'peers'),
        where('roomId', '==', roomId),
        limit(50)
      ),
      (snapshot) => {
        if (this.isEndingCall || this.activeRoomId !== roomId) return;
        snapshot.docChanges().forEach((ch) => {
          const d = ch.doc.data();
          if (!d) return;
          const callerNrp = normalizeNrp(d.callerNrp || '');
          const calleeNrp = normalizeNrp(d.calleeNrp || '');
          const fromNrp = normalizeNrp(d.fromNrp || '');
          const toNrp = normalizeNrp(d.toNrp || '');
          const peerNrp =
            callerNrp === this.myNrp
              ? calleeNrp || (fromNrp === this.myNrp ? toNrp : fromNrp)
              : callerNrp;

          if (ch.type === 'removed') {
            if (peerNrp && this.extraMeshPeers.has(peerNrp)) {
              this.removeMeshPeer(peerNrp);
            }
            return;
          }

          if (d.status === 'hangup') {
            if (peerNrp && this.extraMeshPeers.has(peerNrp)) {
              this.removeMeshPeer(peerNrp);
            }
            return;
          }

          if (Array.isArray(d.participants)) {
            this.syncMeshParticipantsFromRemote(roomId, d.participants);
          }

          // Auto-accept incoming Offer directed to me in waau_calls/{roomId}/peers/{pairId}
          if (
            (calleeNrp === this.myNrp || toNrp === this.myNrp) &&
            callerNrp &&
            callerNrp !== this.myNrp &&
            d.offer?.sdp &&
            !this.hasCallPeer(callerNrp) &&
            !this.pendingMeshPeerInits.has(callerNrp)
          ) {
            const pairId =
              typeof d.pairId === 'string' && d.pairId
                ? d.pairId
                : ch.doc.id;
            void this.listenForMeshPeerOffer(callerNrp, roomId, pairId);
          }
        });
      },
      () => {}
    );
  }

  private syncMeshParticipantsFromRemote(roomId: string, participants: string[]) {
    if (!roomId || !Array.isArray(participants)) return;

    const cleanList = Array.from(
      new Set(
        participants
          .map((n) => normalizeNrp(String(n || '')))
          .filter((n) => /^[0-9]{6}$/.test(n))
      )
    ).slice(0, 4);

    if (cleanList.length > 2) {
      this.activeRoomId = roomId;
      this.roomParticipants = cleanList;
      void this.joinLiveKitRoom(roomId, this.activeFirestoreCallType, cleanList);
      return;
    }

    if (!this.activeRoomId) this.activeRoomId = roomId;
    if (this.activeRoomId !== roomId) return;

    this.startRoomPeersListener(roomId);
    this.roomParticipants = cleanList;

    // Preserve first peer's remoteStream into remoteStreamsByNrp when upgrading 1-on-1 -> group
    if (this.activeCallPeerNrp && this.remoteStream) {
      const cleanPrimary = normalizeNrp(this.activeCallPeerNrp);
      if (cleanPrimary && !this.remoteStreamsByNrp[cleanPrimary]) {
        this.remoteStreamsByNrp[cleanPrimary] = this.remoteStream;
      }
    }

    if (this.isEndingCall || (!this.localStream && !this.firestorePc && !this.activeCallPeerNrp)) return;

    for (const otherNrp of cleanList) {
      if (
        otherNrp === this.myNrp ||
        this.hasCallPeer(otherNrp) ||
        this.pendingMeshPeerInits.has(otherNrp)
      ) {
        continue;
      }
      // Strict anti-glare rule on waau_calls/{roomId}/peers/{fromNrp}_to_{toNrp}:
      // Smaller NRP ALWAYS creates Offer; larger NRP ALWAYS waits for Offer and sends Answer automatically.
      if (this.myNrp < otherNrp) {
        void this.initiateMeshPeerCall(otherNrp, roomId, cleanList, false);
      } else {
        const pairId = `${otherNrp}_to_${this.myNrp}`;
        void this.listenForMeshPeerOffer(otherNrp, roomId, pairId);
      }
    }
  }

  private drainQueuedMeshInvites() {
    if (!this.activeRoomId) return;
    const entries = Array.from(this.queuedMeshInvites.entries());
    for (const [callId, entry] of entries) {
      const entryParticipants: string[] = Array.isArray(entry.data?.participants)
        ? entry.data.participants.map((n: any) => normalizeNrp(String(n || '')))
        : [];
      if (
        entry.data?.roomId === this.activeRoomId ||
        entryParticipants.includes(this.myNrp)
      ) {
        this.queuedMeshInvites.delete(callId);
        void this.answerExtraMeshCall(callId, entry.data);
      }
    }
  }

  private attachMeshDocListeners(sess: MeshPeerSession) {
    const peerNrp = sess.peerNrp;
    const pc = sess.pc;
    const role = sess.role;
    const remoteSub = role === 'caller' ? 'calleeCandidates' : 'callerCandidates';

    if (sess.candUnsub) {
      sess.candUnsub();
      sess.candUnsub = null;
    }
    if (sess.callUnsub) {
      sess.callUnsub();
      sess.callUnsub = null;
    }

    sess.candUnsub = onSnapshot(
      query(collection(sess.docRef, remoteSub), limit(100)),
      (snap) => {
        snap.docChanges().forEach((ch) => {
          if (ch.type === 'added') {
            this.processMeshIceCandidate(sess, ch.doc.data(), ch.doc.id);
          }
        });
      },
      () => {}
    );

    sess.callUnsub = onSnapshot(
      sess.docRef,
      async (snap) => {
        if (this.extraMeshPeers.get(peerNrp) !== sess) return;
        if (!snap.exists()) {
          // Only tear down if the signaling doc existed before; if callee is waiting on peer doc creation, keep listening
          if (sess.callDocCreated) {
            this.removeMeshPeer(peerNrp);
          }
          return;
        }
        sess.callDocCreated = true;
        const d = snap.data();
        if (!d) return;
        if (d.status === 'hangup') {
          this.removeMeshPeer(peerNrp);
          return;
        }
        if (d.callType === 'video' && this.activeFirestoreCallType !== 'video') {
          this.handleRemoteUpgradedToVideo();
        }
        if (d.roomId && Array.isArray(d.participants)) {
          this.syncMeshParticipantsFromRemote(d.roomId, d.participants);
        }
        if (role === 'caller' && d.status === 'ringing' && sess.status === 'calling') {
          // Internal room mesh pairs (pairId set) auto-connect silently without ringing UI
          sess.status = sess.pairId ? 'connecting' : 'ringing';
          this.emitAllCallPeers();
        }

        const iceArr = role === 'caller' ? d.calleeIce : d.callerIce;
        if (Array.isArray(iceArr)) {
          iceArr.forEach((raw) => this.processMeshIceCandidate(sess, raw));
        }

        if (
          d.answer?.sdp &&
          d.answer.sdp !== sess.lastAppliedRemoteSdp &&
          d.answer.sdp !== sess.lastSentLocalAnswerSdp &&
          (!pc.currentRemoteDescription || pc.signalingState === 'have-local-offer') &&
          !sess.isSettingRemoteDesc
        ) {
          try {
            sess.isSettingRemoteDesc = true;
            sess.isRemoteDescReady = false;
            sess.lastAppliedRemoteSdp = d.answer.sdp;
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: (d.answer.type || 'answer') as RTCSdpType,
                sdp: d.answer.sdp,
              })
            );
            sess.isRemoteDescReady = true;
            for (const c of sess.pendingRemoteIceCandidates.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            }
            if (sess.status !== 'connected') {
              sess.status = 'connecting';
              this.emitAllCallPeers();
            }
            this.startMeshSessionMonitor(sess);
          } catch (err) {
            console.warn('Mesh setRemoteDescription answer err:', err);
          } finally {
            sess.isSettingRemoteDesc = false;
          }
        }

        if (
          d.offer?.sdp &&
          d.offer.sdp !== sess.lastAppliedRemoteSdp &&
          d.offer.sdp !== sess.lastSentLocalOfferSdp &&
          !sess.isSettingRemoteDesc
        ) {
          try {
            sess.isSettingRemoteDesc = true;
            sess.isRemoteDescReady = false;
            const callIsVideo =
              d.callType === 'video' || this.activeFirestoreCallType === 'video';
            const readyStream = await this.ensureLocalStream(callIsVideo, true);
            if (this.extraMeshPeers.get(peerNrp) !== sess || this.isEndingCall) return;

            if (pc.signalingState !== 'stable') {
              await pc.setLocalDescription({ type: 'rollback' });
            }
            sess.lastAppliedRemoteSdp = d.offer.sdp;
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: (d.offer.type || 'offer') as RTCSdpType,
                sdp: d.offer.sdp,
              })
            );
            sess.isRemoteDescReady = true;
            for (const c of sess.pendingRemoteIceCandidates.splice(0)) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            }
            this.ensureVideoTransceiversSendRecv(pc, readyStream, callIsVideo);

            const ans = await pc.createAnswer();
            sess.lastSentLocalAnswerSdp = ans.sdp || '';
            await pc.setLocalDescription(ans);
            if (callIsVideo) {
              await this.applyGroupVideoResolutionLimit();
            }
            const updatePayload: Record<string, any> = {
              answer: { type: ans.type, sdp: ans.sdp || '' },
              updatedAt: serverTimestamp(),
            };
            if (d.status === 'ringing' && role === 'callee') {
              updatePayload.status = 'answered';
            } else {
              updatePayload.renegotiateBy = this.myNrp;
            }
            await updateDoc(sess.docRef, updatePayload);
            for (const c of sess.bufferedLocalIceCandidates.splice(0)) {
              await this.writeMeshIceCandidate(sess, c);
            }
            this.startMeshSessionMonitor(sess);
          } catch (err) {
            console.warn('Mesh offer/re-offer error:', err);
          } finally {
            sess.isSettingRemoteDesc = false;
          }
        }
      },
      () => {}
    );
  }

  private startMeshSessionMonitor(sess: MeshPeerSession) {
    if (sess.statsInterval) {
      clearInterval(sess.statsInterval);
      sess.statsInterval = null;
    }
    if (sess.iceRestartTimer) {
      clearTimeout(sess.iceRestartTimer);
      sess.iceRestartTimer = null;
    }

    sess.statsInterval = setInterval(async () => {
      if (
        this.extraMeshPeers.get(sess.peerNrp) !== sess ||
        this.isEndingCall ||
        sess.pc.signalingState === 'closed' ||
        sess.status === 'connected'
      ) {
        if (sess.statsInterval) {
          clearInterval(sess.statsInterval);
          sess.statsInterval = null;
        }
        return;
      }

      const ice = sess.pc.iceConnectionState;
      const conn = sess.pc.connectionState;
      if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
        sess.status = 'connected';
        if (sess.iceRestartTimer) {
          clearTimeout(sess.iceRestartTimer);
          sess.iceRestartTimer = null;
        }
        this.emitAllCallPeers();
        return;
      }

      if (typeof sess.pc.getStats === 'function') {
        try {
          const stats = await sess.pc.getStats();
          let succeeded = false;
          stats.forEach((report: any) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              succeeded = true;
            }
            if (
              report.type === 'inbound-rtp' &&
              (report.kind === 'audio' || report.kind === 'video') &&
              report.bytesReceived > 0
            ) {
              succeeded = true;
            }
          });
          if (succeeded && this.extraMeshPeers.get(sess.peerNrp) === sess && !this.isEndingCall) {
            sess.status = 'connected';
            if (sess.iceRestartTimer) {
              clearTimeout(sess.iceRestartTimer);
              sess.iceRestartTimer = null;
            }
            this.emitAllCallPeers();
          }
        } catch {}
      }
    }, 500);

    sess.iceRestartTimer = setTimeout(async () => {
      sess.iceRestartTimer = null;
      if (
        this.extraMeshPeers.get(sess.peerNrp) !== sess ||
        this.isEndingCall ||
        sess.status === 'connected' ||
        sess.hasRun5sIceRestart
      ) {
        return;
      }
      const ice = sess.pc.iceConnectionState;
      if (ice === 'checking' || ice === 'new' || ice === 'disconnected' || ice === 'failed') {
        sess.hasRun5sIceRestart = true;
        try {
          if (typeof (sess.pc as any).restartIce === 'function') {
            (sess.pc as any).restartIce();
          }
        } catch {}
        if (
          sess.role === 'caller' &&
          sess.pc.signalingState === 'stable' &&
          sess.callDocCreated
        ) {
          try {
            const restartOffer = await sess.pc.createOffer({ iceRestart: true });
            sess.lastSentLocalOfferSdp = restartOffer.sdp || '';
            await sess.pc.setLocalDescription(restartOffer);
            await updateDoc(sess.docRef, {
              offer: { type: restartOffer.type, sdp: restartOffer.sdp || '' },
              renegotiateBy: this.myNrp,
              updatedAt: serverTimestamp(),
            });
          } catch {}
        }
      }
    }, 5000);
  }

  private createMeshSessionPeerConnection(
    peerNrp: string,
    callId: string,
    roomId: string,
    pairId: string,
    docRef: DocumentReference,
    docPath: string,
    role: 'caller' | 'callee',
    meta: { peerName: string; rank: string; avatar: string },
    readyStream: MediaStream,
    isVideo: boolean
  ): MeshPeerSession {
    let sess!: MeshPeerSession;

    const evalState = () => {
      if (!sess || this.extraMeshPeers.get(peerNrp) !== sess || this.isEndingCall) return;
      const ice = sess.pc.iceConnectionState;
      const conn = sess.pc.connectionState;
      if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
        if (sess.status !== 'connected') {
          sess.status = 'connected';
          if (sess.iceRestartTimer) {
            clearTimeout(sess.iceRestartTimer);
            sess.iceRestartTimer = null;
          }
          if (sess.remoteStream) {
            this.refreshPeerVideoElement(peerNrp, sess.remoteStream);
          }
          this.emitAllCallPeers();
        }
      } else if (ice === 'failed' || conn === 'failed') {
        try {
          if (typeof (sess.pc as any).restartIce === 'function') {
            (sess.pc as any).restartIce();
          }
        } catch {}
      } else if (ice === 'closed' || conn === 'closed') {
        this.removeMeshPeer(peerNrp);
      }
    };

    const pc = this.createPeerConnectionForTarget(peerNrp, readyStream, isVideo, {
      isCurrent: () => Boolean(sess && this.extraMeshPeers.get(peerNrp) === sess),
      getRemoteStream: () => sess?.remoteStream || null,
      setRemoteStream: (stream) => {
        if (sess) sess.remoteStream = stream;
      },
      onTrackReady: (stream, event) => {
        if (event.track?.kind === 'video' && this.activeFirestoreCallType !== 'video') {
          this.handleRemoteUpgradedToVideo();
        }
        this.attachMeshPeerAudioElement(peerNrp, stream);
        this.refreshPeerVideoElement(peerNrp, stream);
        this.emitRemoteStreamsByNrp();
        this.emitAllCallPeers();
        evalState();
      },
      onTrackUnmute: (stream) => {
        this.attachMeshPeerAudioElement(peerNrp, stream);
        this.emitRemoteStreamsByNrp();
        this.emitAllCallPeers();
      },
      onIceCandidate: (plain) => {
        if (!sess) return;
        if (sess.callDocCreated) {
          void this.writeMeshIceCandidate(sess, plain);
        } else {
          sess.bufferedLocalIceCandidates.push(plain);
        }
      },
      onIceCandidateError: (errStr) => {
        console.warn(`Mesh ICE error (${peerNrp}):`, errStr);
      },
      onStateChange: evalState,
    });

    sess = {
      peerNrp,
      peerName: meta.peerName,
      rank: meta.rank,
      avatar: meta.avatar,
      callId,
      roomId,
      pairId,
      docRef,
      docPath,
      role,
      pc,
      remoteStream: null,
      status: role === 'caller' ? (pairId ? 'connecting' : 'calling') : 'connecting',
      callUnsub: null,
      candUnsub: null,
      statsInterval: null,
      iceRestartTimer: null,
      callDocCreated: false,
      isRemoteDescReady: false,
      isSettingRemoteDesc: false,
      hasRun5sIceRestart: false,
      lastAppliedRemoteSdp: '',
      lastSentLocalOfferSdp: '',
      lastSentLocalAnswerSdp: '',
      localIceArrayCount: 0,
      bufferedLocalIceCandidates: [],
      pendingRemoteIceCandidates: [],
      processedCandidateIds: new Set(),
      processedCandidateKeys: new Set(),
    };

    const existing = this.extraMeshPeers.get(peerNrp);
    if (existing && existing !== sess) {
      if (existing.callUnsub) existing.callUnsub();
      if (existing.candUnsub) existing.candUnsub();
      if (existing.statsInterval) clearInterval(existing.statsInterval);
      if (existing.iceRestartTimer) clearTimeout(existing.iceRestartTimer);
      try {
        existing.pc.close();
      } catch {}
    }

    this.extraMeshPeers.set(peerNrp, sess);
    this.emitAllCallPeers();
    return sess;
  }

  private async writeMeshIceCandidate(
    sess: MeshPeerSession,
    candidate: { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }
  ) {
    if (!candidate.candidate || this.endedFirestoreCallIds.has(sess.callId)) return;
    const localSub = sess.role === 'caller' ? 'callerCandidates' : 'calleeCandidates';
    const arrayField = sess.role === 'caller' ? 'callerIce' : 'calleeIce';
    const plain = {
      candidate: String(candidate.candidate).slice(0, 4096),
      sdpMid: candidate.sdpMid ? String(candidate.sdpMid).slice(0, 64) : null,
      sdpMLineIndex: typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : null,
    };
    await addDoc(collection(sess.docRef, localSub), {
      ...plain,
      createdAt: serverTimestamp(),
    }).catch(() => {});
    if (sess.localIceArrayCount < 55) {
      sess.localIceArrayCount += 1;
      await updateDoc(sess.docRef, {
        [arrayField]: arrayUnion(plain),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  private processMeshIceCandidate(sess: MeshPeerSession, rawCand: any, docId?: string) {
    if (!rawCand || typeof rawCand.candidate !== 'string' || !rawCand.candidate) return;
    if (docId) {
      if (sess.processedCandidateIds.has(docId)) return;
      sess.processedCandidateIds.add(docId);
    }
    const sdpMid = rawCand.sdpMid ?? null;
    const sdpMLineIndex = typeof rawCand.sdpMLineIndex === 'number' ? rawCand.sdpMLineIndex : null;
    const key = `${rawCand.candidate}|${sdpMid ?? ''}|${sdpMLineIndex ?? ''}`;
    if (sess.processedCandidateKeys.has(key)) return;
    sess.processedCandidateKeys.add(key);

    const init: RTCIceCandidateInit = { candidate: rawCand.candidate, sdpMid, sdpMLineIndex };
    if (sess.isRemoteDescReady && sess.pc.currentRemoteDescription && sess.pc.signalingState !== 'closed') {
      sess.pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => {});
    } else {
      sess.pendingRemoteIceCandidates.push(init);
    }
  }

  private async listenForMeshPeerOffer(
    peerNrp: string,
    roomId: string,
    pairId: string
  ) {
    const cleanPeer = normalizeNrp(peerNrp);
    if (
      !cleanPeer ||
      cleanPeer === this.myNrp ||
      this.hasCallPeer(cleanPeer) ||
      this.pendingMeshPeerInits.has(cleanPeer) ||
      this.isEndingCall
    ) {
      return;
    }

    this.pendingMeshPeerInits.add(cleanPeer);
    try {
      const callIsVideo = this.activeFirestoreCallType === 'video';
      const readyStream = await this.ensureLocalStream(callIsVideo, true);
      if (this.hasCallPeer(cleanPeer) || this.isEndingCall) return;

      const docRef = doc(db, 'waau_calls', roomId, 'peers', pairId);
      const docPath = `waau_calls/${roomId}/peers/${pairId}`;
      const callId = `${roomId}_${pairId}`.slice(0, 120);
      const meta = this.lookupPeerMeta(cleanPeer);

      const sess = this.createMeshSessionPeerConnection(
        cleanPeer,
        callId,
        roomId,
        pairId,
        docRef,
        docPath,
        'callee',
        meta,
        readyStream,
        callIsVideo
      );
      this.attachMeshDocListeners(sess);
      if (callIsVideo) {
        await this.applyGroupVideoResolutionLimit();
      }
    } finally {
      this.pendingMeshPeerInits.delete(cleanPeer);
    }
  }

  private async initiateMeshPeerCall(
    targetNrp: string,
    roomId: string,
    participants: string[],
    ringTarget: boolean = false
  ) {
    const cleanTarget = normalizeNrp(targetNrp);
    if (
      !cleanTarget ||
      cleanTarget === this.myNrp ||
      this.hasCallPeer(cleanTarget) ||
      this.pendingMeshPeerInits.has(cleanTarget) ||
      this.isEndingCall
    ) {
      return;
    }

    this.pendingMeshPeerInits.add(cleanTarget);
    try {
      const callIsVideo = this.activeFirestoreCallType === 'video';
      const isGroup = participants.length > 2 || this.roomParticipants.length > 2;
      const readyStream = await this.ensureLocalStream(callIsVideo, isGroup);
      if (this.hasCallPeer(cleanTarget) || this.isEndingCall) return;

      const meta = this.lookupPeerMeta(cleanTarget);

      // When ringing an idle new participant (ringTarget=true), create a top-level waau_calls invite
      // so their calleeNrp listener + FCM push wakes them up immediately.
      // For peer-to-peer mesh links between room members (ringTarget=false), isolate signaling in
      // waau_calls/{roomId}/peers/{fromNrp}_to_{toNrp}.
      const usePairSubcollection = !ringTarget;
      const fromNrp = this.myNrp < cleanTarget ? this.myNrp : cleanTarget;
      const toNrp = this.myNrp < cleanTarget ? cleanTarget : this.myNrp;
      const pairId = `${fromNrp}_to_${toNrp}`;
      const callId = usePairSubcollection
        ? `${roomId}_${pairId}`.slice(0, 120)
        : `call_${this.myNrp}_${cleanTarget}_${Date.now()}`.slice(0, 120);
      const docRef = usePairSubcollection
        ? doc(db, 'waau_calls', roomId, 'peers', pairId)
        : doc(db, 'waau_calls', callId);
      const docPath = usePairSubcollection
        ? `waau_calls/${roomId}/peers/${pairId}`
        : `waau_calls/${callId}`;

      const sess = this.createMeshSessionPeerConnection(
        cleanTarget,
        callId,
        usePairSubcollection ? roomId : '',
        usePairSubcollection ? pairId : '',
        docRef,
        docPath,
        'caller',
        meta,
        readyStream,
        callIsVideo
      );

      if (ringTarget) {
        void this.sendFcmRingSignal(cleanTarget, this.activeFirestoreCallType);
      }

      try {
        this.ensureVideoTransceiversSendRecv(sess.pc, readyStream, callIsVideo);

        const offerDesc = await sess.pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: callIsVideo,
        });
        const offer = { type: offerDesc.type, sdp: offerDesc.sdp || '' };
        sess.lastSentLocalOfferSdp = offer.sdp;

        const payload: Record<string, any> = usePairSubcollection
          ? {
              pairId,
              roomId,
              fromNrp,
              toNrp,
              participants: participants.slice(0, 8),
              callerNrp: this.myNrp,
              calleeNrp: cleanTarget,
              callerName: (this.myProfile?.name || `Prajurit (${this.myNrp})`).slice(0, 100),
              callerRank: (this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
              callType: this.activeFirestoreCallType,
              status: 'ringing',
              offer,
              callerIce: [],
              calleeIce: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }
          : {
              callId,
              roomId,
              participants: participants.slice(0, 8),
              callerNrp: this.myNrp,
              calleeNrp: cleanTarget,
              callerName: (this.myProfile?.name || `Prajurit (${this.myNrp})`).slice(0, 100),
              callerRank: (this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
              callType: this.activeFirestoreCallType,
              status: 'ringing',
              offer,
              callerIce: [],
              calleeIce: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
        if (this.myProfile?.avatar && this.myProfile.avatar.length <= 28000) {
          payload.callerAvatar = this.myProfile.avatar;
        }

        // Write doc BEFORE attaching onSnapshot listeners to avoid premature !snap.exists() tear-down
        await setDoc(docRef, payload);
        sess.callDocCreated = true;
        this.attachMeshDocListeners(sess);

        await sess.pc.setLocalDescription(offerDesc);
        if (callIsVideo && isGroup) {
          await this.applyGroupVideoResolutionLimit();
        }
        for (const c of sess.bufferedLocalIceCandidates.splice(0)) {
          await this.writeMeshIceCandidate(sess, c);
        }
        this.startMeshSessionMonitor(sess);
      } catch (err) {
        console.error('Failed initiating mesh peer call:', err);
        this.removeMeshPeer(cleanTarget);
      }
    } finally {
      this.pendingMeshPeerInits.delete(cleanTarget);
    }
  }

  private async answerExtraMeshCall(callId: string, data: any) {
    const callerNrp = normalizeNrp(data.callerNrp || '');
    if (
      !callerNrp ||
      callerNrp === this.myNrp ||
      this.hasCallPeer(callerNrp) ||
      this.pendingMeshPeerInits.has(callerNrp) ||
      this.isEndingCall
    ) {
      return;
    }

    this.pendingMeshPeerInits.add(callerNrp);
    try {
      const callIsVideo = data.callType === 'video' || this.activeFirestoreCallType === 'video';
      const readyStream = await this.ensureLocalStream(callIsVideo, true);
      if (this.hasCallPeer(callerNrp) || this.isEndingCall) return;

      const meta = {
        peerName: data.callerName || this.lookupPeerMeta(callerNrp).peerName,
        rank: data.callerRank || this.lookupPeerMeta(callerNrp).rank,
        avatar: data.callerAvatar || this.lookupPeerMeta(callerNrp).avatar,
      };
      const docRef = doc(db, 'waau_calls', callId);
      const sess = this.createMeshSessionPeerConnection(
        callerNrp,
        callId,
        '',
        '',
        docRef,
        `waau_calls/${callId}`,
        'callee',
        meta,
        readyStream,
        callIsVideo
      );
      sess.callDocCreated = true;
      this.attachMeshDocListeners(sess);

      if (Array.isArray(data.callerIce)) {
        data.callerIce.forEach((raw: any) => this.processMeshIceCandidate(sess, raw));
      }

      try {
        sess.isSettingRemoteDesc = true;
        sess.isRemoteDescReady = false;
        sess.lastAppliedRemoteSdp = data.offer.sdp;
        await sess.pc.setRemoteDescription(
          new RTCSessionDescription({ type: (data.offer.type || 'offer') as RTCSdpType, sdp: data.offer.sdp })
        );
        sess.isRemoteDescReady = true;
        for (const c of sess.pendingRemoteIceCandidates.splice(0)) {
          await sess.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        this.ensureVideoTransceiversSendRecv(sess.pc, readyStream, callIsVideo);

        const ans = await sess.pc.createAnswer();
        sess.lastSentLocalAnswerSdp = ans.sdp || '';
        await sess.pc.setLocalDescription(ans);
        if (callIsVideo) {
          await this.applyGroupVideoResolutionLimit();
        }
        await updateDoc(docRef, {
          answer: { type: ans.type, sdp: ans.sdp || '' },
          status: 'answered',
          updatedAt: serverTimestamp(),
        });
        for (const c of sess.bufferedLocalIceCandidates.splice(0)) {
          await this.writeMeshIceCandidate(sess, c);
        }
        this.startMeshSessionMonitor(sess);
      } catch (err) {
        console.error('Failed answering extra mesh call:', err);
        this.removeMeshPeer(callerNrp);
      } finally {
        sess.isSettingRemoteDesc = false;
      }
    } finally {
      this.pendingMeshPeerInits.delete(callerNrp);
    }
  }

  public async addParticipantToCall(targetNrp: string): Promise<{ ok: boolean; error?: string }> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget || !/^[0-9]{6}$/.test(cleanTarget) || cleanTarget === this.myNrp) {
      return { ok: false, error: 'NRP peserta tidak valid.' };
    }
    if (this.hasCallPeer(cleanTarget) || this.roomParticipants.includes(cleanTarget)) {
      return { ok: false, error: 'Peserta sudah ada dalam panggilan ini.' };
    }
    const currentNrps = this.getActiveCallParticipantNrps();
    if (currentNrps.length >= 4) {
      return { ok: false, error: 'Maksimal 4 peserta dalam satu ruang panggilan.' };
    }
    if (!this.localStream && !this.livekitRoom && !this.firestorePc && !this.activeCallPeerNrp) {
      return { ok: false, error: 'Panggilan belum aktif.' };
    }

    const livekitRoomName =
      this.livekitRoomName || `waau-group-${Date.now()}`;
    this.activeRoomId = livekitRoomName;
    const updatedParticipants = Array.from(new Set([...currentNrps, cleanTarget])).slice(0, 4);
    this.roomParticipants = updatedParticipants;

    // Tell existing 1-on-1 peer (HP2) via Firestore waau_calls AND DataChannel to switch to LiveKit immediately
    if (this.activeFirestoreCallId && !this.endedFirestoreCallIds.has(this.activeFirestoreCallId)) {
      void updateDoc(doc(db, 'waau_calls', this.activeFirestoreCallId), {
        mode: 'livekit',
        livekitRoomName,
        roomId: livekitRoomName,
        participants: updatedParticipants,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('waau_calls LiveKit upgrade update warning:', err);
      });
    }
    for (const existingNrp of currentNrps) {
      if (existingNrp && existingNrp !== this.myNrp && existingNrp !== cleanTarget) {
        this.sendUpgradeToLiveKitSignal(
          existingNrp,
          livekitRoomName,
          updatedParticipants,
          this.activeFirestoreCallType
        );
      }
    }

    // Switch caller cleanly to LiveKit (closes 1-on-1 WebRTC PeerConnection & skips P2P Mesh)
    await this.joinLiveKitRoom(
      livekitRoomName,
      this.activeFirestoreCallType,
      updatedParticipants
    );

    // Ring the invited participant (HP3..HP8) with Firestore invite pointing to livekitRoomName
    await this.sendLiveKitGroupInvite(cleanTarget, livekitRoomName, updatedParticipants);
    return { ok: true };
  }

  hangup(peerNrp: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    this.isEndingCall = true;
    if (!this.isMultiPeerGroupActive) {
      void this.sendCallSignal(cleanNrp, 'HANGUP');
    }
    // Cancel any unanswered group invites we sent without killing the LiveKit room for others
    for (const inv of this.livekitInvitedCalls) {
      if (!this.endedFirestoreCallIds.has(inv.callId)) {
        this.endedFirestoreCallIds.add(inv.callId);
        void updateDoc(doc(db, 'waau_calls', inv.callId), {
          status: 'hangup',
          updatedAt: serverTimestamp(),
        })
          .catch(() => {})
          .finally(() => {
            setTimeout(() => void this.deleteFirestoreCall(inv.callId), 800);
          });
      }
    }

    // Hang up & delete any extra mesh call docs too
    for (const sess of this.extraMeshPeers.values()) {
      const cid = sess.callId;
      this.endedFirestoreCallIds.add(cid);
      updateDoc(sess.docRef, {
        status: 'hangup',
        updatedAt: serverTimestamp(),
      })
        .catch(() => {})
        .finally(() => {
          setTimeout(() => void this.deleteMeshSessionDoc(sess), 800);
        });
    }

    this.cleanupCallTracks();
  }

  private cleanupFirestoreCallStateOnly() {
    this.clearFirestoreConnectMonitors();
    if (this.firestoreActiveCallUnsub) {
      this.firestoreActiveCallUnsub();
      this.firestoreActiveCallUnsub = null;
    }
    if (this.firestoreCandidatesUnsub) {
      this.firestoreCandidatesUnsub();
      this.firestoreCandidatesUnsub = null;
    }
    if (this.firestorePc) {
      try {
        this.firestorePc.getSenders().forEach((sender) => {
          try {
            sender.track?.stop();
          } catch (e) {}
        });
      } catch (e) {}
      try {
        this.firestorePc.close();
      } catch (e) {}
      this.firestorePc = null;
    }
    this.incomingFirestoreCall = null;
    this.activeFirestoreCallId = '';
    this.firestoreCallRole = null;
    this.callDocCreated = false;
    this.isRemoteDescReady = false;
    this.isSettingRemoteDesc = false;
    this.hasAlertedCallTimeout = false;
    this.hasRun5sIceRestart = false;
    this.localIceSentCount = 0;
    this.localIceArrayCount = 0;
    this.remoteIceReceivedCount = 0;
    this.hasLocalRelayCandidate = false;
    this.hasRemoteRelayCandidate = false;
    this.lastIceError = '';
    this.bufferedLocalIceCandidates = [];
    this.pendingRemoteIceCandidates = [];
    this.processedCandidateIds.clear();
    this.processedCandidateKeys.clear();
    this.lastAppliedRemoteSdp = '';
    this.lastSentLocalOfferSdp = '';
    this.lastSentLocalAnswerSdp = '';
    this.attachStreamToRemoteAudioElement(null, 'voice');
  }

  cleanupCallTracks() {
    this.clearCallRetryTimers();
    this.clearCallMonitor();
    this.stopRoomPeersListener();
    this.pendingMeshPeerInits.clear();
    this.isCallConnected = false;
    this.isMediaActuallyConnected = false;
    this.hasPeerSignaledCall = false;
    this.callAnsweredAt = 0;
    this.iceRestartTried = false;
    this.pendingAnswerStream = null;
    this.remoteStream = null;
    this.remoteStreamsByNrp = {};
    this.activeCallPeerNrp = '';
    this.activeRoomId = '';
    this.roomParticipants = [];
    this.queuedMeshInvites.clear();
    this.primaryPeerCallStatus = 'calling';
    this.hasAppliedGroupVideoConstraint = false;

    // Disconnect & clean up LiveKit Cloud room if active
    const wasMultiPeerLiveKit = Boolean(
      (this.livekitRoom || this.livekitRoomName) && this.roomParticipants.length > 2
    );
    this.isJoiningLiveKit = false;
    this.livekitError = '';
    this.livekitStage = '';
    this.livekitHadRemoteParticipant = false;
    this.livekitRoomName = '';
    this.livekitVideoTracksByNrp = {};
    this.livekitLocalVideoTrack = null;
    this.livekitInvitedCalls = [];
    this.livekitDesiredMicEnabled = true;
    this.livekitDesiredCamEnabled = false;
    this.livekitFacingMode = 'user';
    for (const el of this.livekitRemoteAudioEls.values()) {
      try {
        el.srcObject = null;
        el.remove();
      } catch {}
    }
    this.livekitRemoteAudioEls.clear();
    if (this.livekitRoom) {
      const roomToClose = this.livekitRoom;
      this.livekitRoom = null;
      try {
        roomToClose.removeAllListeners();
        void roomToClose.disconnect();
      } catch {}
    }
    this.emitLiveKitStatus();

    for (const [pNrp, sess] of Array.from(this.extraMeshPeers.entries())) {
      this.extraMeshPeers.delete(pNrp);
      this.endedFirestoreCallIds.add(sess.callId);
      if (sess.callUnsub) sess.callUnsub();
      if (sess.candUnsub) sess.candUnsub();
      if (sess.statsInterval) clearInterval(sess.statsInterval);
      if (sess.iceRestartTimer) clearTimeout(sess.iceRestartTimer);
      try {
        sess.pc.close();
      } catch (e) {}
      this.removeMeshPeerAudioElement(pNrp);
      setTimeout(() => void this.deleteMeshSessionDoc(sess), 1000);
    }

    const callIdToCleanup = this.activeFirestoreCallId;
    if (callIdToCleanup && !wasMultiPeerLiveKit) {
      this.endedFirestoreCallIds.add(callIdToCleanup);
      void updateDoc(doc(db, 'waau_calls', callIdToCleanup), {
        status: 'hangup',
        updatedAt: serverTimestamp(),
      })
        .catch(() => {})
        .finally(() => {
          setTimeout(() => void this.deleteFirestoreCall(callIdToCleanup), 1000);
        });
    }
    this.cleanupFirestoreCallStateOnly();
    this.emitRemoteStreamsByNrp();
    this.onCallPeersChangedCallback?.([]);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }

    const callToClose = this.activeCall;
    this.activeCall = null;
    if (callToClose) {
      try {
        const pc: RTCPeerConnection | undefined = (callToClose as any).peerConnection;
        if (pc && typeof pc.getSenders === 'function') {
          pc.getSenders().forEach((sender) => {
            try {
              sender.track?.stop();
            } catch (e) {}
          });
        }
      } catch (e) {}
      try {
        callToClose.removeAllListeners?.();
        callToClose.close();
      } catch (e) {}
    }
  }

  disconnect() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    if (this.outboxRetryInterval) {
      clearInterval(this.outboxRetryInterval);
      this.outboxRetryInterval = null;
    }
    this.chatFallbackTimers.forEach((t) => clearTimeout(t));
    this.chatFallbackTimers.clear();
    this.pendingOpenTasks = [];
    this.clearReconnectTimers();
    this.stopBackgroundKeepAlive();
    this.isConnectingRef.current = false;
    this.cleanupCallTracks();
    this.stopFirestoreListeners();
    if (this.myNrp && this.myProfile) {
      void this.syncMyProfileToFirestore(false);
    }
    this.clearAllDataConnections();
    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }
  }
}

export const p2pManager = new P2PManager();
