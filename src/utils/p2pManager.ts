import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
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
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { UserProfile, Message, CallAction, StatusStory } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  normalizeNrp,
} from './crypto';
import { soundManager } from './audio';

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
  callerNrp: string;
  callerName: string;
  callerRank: string;
  callerAvatar: string;
  callType: 'voice' | 'video';
  offer: { type: RTCSdpType; sdp: string };
  callerIce?: Array<{ candidate: string; sdpMid: string | null; sdpMLineIndex: number | null }>;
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
  private firestoreAlertedScopes: Set<string> = new Set();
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
  private onCallMediaConnectedCallback?: (peerNrp: string) => void;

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
          this.startFirestoreListeners();
          void this.syncMyProfileToFirestore(true);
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
          this.startFirestoreListeners();
          void this.syncMyProfileToFirestore(true);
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

  private attachStreamToRemoteAudioElement(stream: MediaStream | null, _callType: 'voice' | 'video') {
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
        audioEl.muted = false;
        (audioEl as any).playsInline = true;
        audioEl.setAttribute('autoplay', '');
        audioEl.setAttribute('playsinline', '');
        audioEl.play().catch(console.error);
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
    const audioEl = document.getElementById(REMOTE_AUDIO_ELEMENT_ID) as HTMLAudioElement | null;
    if (audioEl && (audioEl.srcObject || this.remoteStream)) {
      if (!audioEl.srcObject && this.remoteStream) {
        audioEl.srcObject = this.remoteStream;
      }
      audioEl.volume = 1.0;
      audioEl.muted = false;
      (audioEl as any).playsInline = true;
      audioEl.play().catch(console.error);
    }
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
    const path = `waau_profiles/${this.myNrp}`;
    try {
      const payload: Record<string, any> = {
        nrp: this.myNrp,
        name: (this.myProfile.name || `Prajurit (${this.myNrp})`).slice(0, 100),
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
      const token = this.cachedFcmToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('wau_fcm_token') || '' : '');
      if (token && token.length <= 512) {
        payload.fcmToken = token;
      }
      await setDoc(doc(db, 'waau_profiles', this.myNrp), payload);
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
      onConnectionStatus: (status: 'connected' | 'connecting' | 'disconnected') => void;
      onIncomingCall: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
      onFcmIncomingWake?: (callerNrp: string, callerName: string, isVideo: boolean) => void;
      onCallSignal: (peerNrp: string, action: CallAction) => void;
      onRemoteStream: (remoteStream: MediaStream) => void;
      onCallMediaConnected?: (peerNrp: string) => void;
    }
  ) {
    this.myNrp = normalizeNrp(nrp);
    this.myProfile = profile;
    this.onMessageCallback = callbacks.onMessage;
    this.onMessageStatusCallback = callbacks.onMessageStatus;
    this.onMessageEditedCallback = callbacks.onMessageEdited;
    this.onMessageDeletedCallback = callbacks.onMessageDeleted;
    this.onMessageReactionCallback = callbacks.onMessageReaction;
    this.onTypingStatusCallback = callbacks.onTypingStatus;
    this.onPeerPresenceCallback = callbacks.onPeerPresence;
    this.onDisappearingChangedCallback = callbacks.onDisappearingChanged;
    this.onStatusReceivedCallback = callbacks.onStatusReceived;
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;
    this.onFcmIncomingWakeCallback = callbacks.onFcmIncomingWake;
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;
    this.onCallMediaConnectedCallback = callbacks.onCallMediaConnected;

    this.ensureRemoteAudioElement();
    this.startFirestoreListeners();
    void this.syncMyProfileToFirestore(true);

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

  private stopFirestoreListeners() {
    if (this.firestoreMessagesUnsub) {
      this.firestoreMessagesUnsub();
      this.firestoreMessagesUnsub = null;
    }
    if (this.firestoreIncomingCallsUnsub) {
      this.firestoreIncomingCallsUnsub();
      this.firestoreIncomingCallsUnsub = null;
    }
    this.isFirestoreSignalingActive = false;
  }

  private notifyUserAlertOnce(scope: string, message: string) {
    if (typeof window === 'undefined' || typeof window.alert !== 'function') return;
    if (this.firestoreAlertedScopes.has(scope)) return;
    this.firestoreAlertedScopes.add(scope);
    try {
      window.alert(message);
    } catch (e) {}
  }

  private startFirestoreListeners() {
    if (!this.myNrp || !/^[0-9]{6}$/.test(this.myNrp)) return;
    this.stopFirestoreListeners();

    this.isFirestoreSignalingActive = true;
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      this.onConnectionStatusCallback?.('connected');
    }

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
        const errMsg = error instanceof Error ? error.message : String(error);
        try {
          handleFirestoreError(error, OperationType.LIST, 'waau_messages');
        } catch (e) {
          console.error('Firestore waau_messages listener error:', e);
        }
        this.notifyUserAlertOnce(
          'listener_messages',
          `Gagal menerima pesan dari Firestore (waau_messages): ${errMsg}`
        );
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
            if (this.activeFirestoreCallId === callId && !this.isEndingCall) {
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
        const errMsg = error instanceof Error ? error.message : String(error);
        try {
          handleFirestoreError(error, OperationType.LIST, 'waau_calls');
        } catch (e) {
          console.error('Firestore waau_calls listener error:', e);
        }
        this.notifyUserAlertOnce(
          'listener_calls',
          `Gagal memantau panggilan masuk dari Firestore (waau_calls): ${errMsg}`
        );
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
      if (this.activeFirestoreCallId === callId || this.incomingFirestoreCall?.callId === callId) {
        this.handleRemoteCallTerminated(callerNrp);
      }
      void this.deleteFirestoreCall(callId);
      return;
    }

    if (this.isCallerRecentlyRejected(callerNrp)) {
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

    // Check if we already handle this exact callId
    if (
      this.activeFirestoreCallId === callId ||
      this.incomingFirestoreCall?.callId === callId
    ) {
      if (this.incomingFirestoreCall?.callId === callId && Array.isArray(data.callerIce)) {
        this.incomingFirestoreCall.callerIce = data.callerIce;
      }
      if (this.firestorePc && Array.isArray(data.callerIce)) {
        this.ingestRemoteIceArray(this.firestorePc, data.callerIce);
      }
      if (
        this.firestorePc &&
        offerObj.sdp !== this.lastAppliedRemoteSdp &&
        this.firestorePc.signalingState !== 'closed' &&
        !this.isSettingRemoteDesc
      ) {
        try {
          this.isSettingRemoteDesc = true;
          this.isRemoteDescReady = false;
          this.lastAppliedRemoteSdp = offerObj.sdp;
          await this.firestorePc.setRemoteDescription(new RTCSessionDescription(offerObj));
          this.isRemoteDescReady = true;
          await this.flushPendingRemoteIceCandidates(this.firestorePc);
          const answerDesc = await this.firestorePc.createAnswer();
          await this.firestorePc.setLocalDescription(answerDesc);
          await updateDoc(doc(db, 'waau_calls', callId), {
            answer: { type: answerDesc.type, sdp: answerDesc.sdp || '' },
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.error('Error handling ICE restart re-offer on callee:', err);
        } finally {
          this.isSettingRemoteDesc = false;
        }
      }
      return;
    }

    if (this.firestorePc && this.isMediaActuallyConnected) {
      return;
    }

    const isVideo = data.callType === 'video';
    const callerName = data.callerName || `Prajurit (${callerNrp})`;
    const callerRank = data.callerRank || 'Prajurit AU';
    const callerAvatar = data.callerAvatar || '';

    this.incomingFirestoreCall = {
      callId,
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
          if (this.activeFirestoreCallId === callId && !this.isEndingCall) {
            this.handleRemoteCallTerminated(peerNrp);
          }
          void this.deleteFirestoreCall(callId);
          return;
        }

        if (role === 'caller') {
          if (data.status === 'ringing') {
            this.hasPeerSignaledCall = true;
            this.clearCallRetryTimers();
            this.onCallSignalCallback?.(peerNrp, 'RINGING');
          }

          const pc = this.firestorePc;
          if (
            pc &&
            pc.signalingState !== 'closed' &&
            data.answer &&
            typeof data.answer.sdp === 'string' &&
            data.answer.sdp.length > 0 &&
            (!pc.currentRemoteDescription || data.answer.sdp !== this.lastAppliedRemoteSdp) &&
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
              if (!this.callAnsweredAt) {
                this.callAnsweredAt = Date.now();
              }
              this.clearCallRetryTimers();
              soundManager.stopAllRingtones();
              this.onCallSignalCallback?.(peerNrp, 'ANSWERED');
              this.startFirestoreConnectMonitor(pc, peerNrp);
              this.evaluateFirestorePcState(pc, peerNrp);
            } catch (err) {
              console.error('Error setting remote answer SDP:', err);
            } finally {
              this.isSettingRemoteDesc = false;
            }
          }

          if (pc && Array.isArray(data.calleeIce)) {
            this.ingestRemoteIceArray(pc, data.calleeIce);
          }
        } else if (role === 'callee') {
          if (
            data.offer &&
            typeof data.offer.sdp === 'string' &&
            data.offer.sdp !== this.lastAppliedRemoteSdp &&
            this.firestorePc &&
            this.firestorePc.signalingState !== 'closed' &&
            !this.isSettingRemoteDesc
          ) {
            try {
              this.isSettingRemoteDesc = true;
              this.isRemoteDescReady = false;
              const offerObj = {
                type: (data.offer.type || 'offer') as RTCSdpType,
                sdp: data.offer.sdp,
              };
              this.lastAppliedRemoteSdp = offerObj.sdp;
              await this.firestorePc.setRemoteDescription(new RTCSessionDescription(offerObj));
              this.isRemoteDescReady = true;
              await this.flushPendingRemoteIceCandidates(this.firestorePc);
              const answerDesc = await this.firestorePc.createAnswer();
              await this.firestorePc.setLocalDescription(answerDesc);
              await updateDoc(callDocRef, {
                answer: { type: answerDesc.type, sdp: answerDesc.sdp || '' },
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              console.error('Error applying re-offer SDP on callee:', err);
            } finally {
              this.isSettingRemoteDesc = false;
            }
          }

          if (this.incomingFirestoreCall?.callId === callId && Array.isArray(data.callerIce)) {
            this.incomingFirestoreCall.callerIce = data.callerIce;
          }
          if (this.firestorePc && Array.isArray(data.callerIce)) {
            this.ingestRemoteIceArray(this.firestorePc, data.callerIce);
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

    const pc = new RTCPeerConnection({
      iceServers: DEFAULT_ICE_SERVERS,
      iceTransportPolicy: 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 10,
    });

    this.firestorePc = pc;
    this.activeFirestoreCallType = callType;
    this.remoteStream = null;
    this.pendingRemoteIceCandidates = [];
    this.processedCandidateIds.clear();
    this.processedCandidateKeys.clear();
    this.lastAppliedRemoteSdp = '';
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

    // Ensure local audio/video tracks are added to RTCPeerConnection before createOffer/createAnswer
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });

    // Save event.streams[0] to global remoteStream, play audio via #waau-remote-audio (volume 1.0), and notify UI
    pc.ontrack = (event) => {
      if (this.firestorePc !== pc) return;
      const incomingStream = event.streams && event.streams[0] ? event.streams[0] : null;
      if (incomingStream) {
        this.remoteStream = incomingStream;
      } else {
        if (!this.remoteStream) {
          this.remoteStream = new MediaStream();
        }
        if (event.track && !this.remoteStream.getTracks().some((et) => et.id === event.track.id)) {
          this.remoteStream.addTrack(event.track);
        }
      }

      this.hasPeerSignaledCall = true;
      this.clearCallRetryTimers();

      this.remoteStream.getTracks().forEach((track) => {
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

      this.attachStreamToRemoteAudioElement(this.remoteStream, callType);
      this.onRemoteStreamCallback?.(this.remoteStream);
      this.evaluateFirestorePcState(pc, peerNrp);
    };

    pc.onicecandidate = (event) => {
      if (this.firestorePc !== pc || !event.candidate || !event.candidate.candidate) return;
      if (
        event.candidate.type === 'relay' ||
        event.candidate.candidate.includes(' typ relay ')
      ) {
        this.hasLocalRelayCandidate = true;
      }
      // Convert RTCIceCandidate to pure plain JSON object before Firestore write
      const plainCandidate = {
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid ?? null,
        sdpMLineIndex:
          typeof event.candidate.sdpMLineIndex === 'number'
            ? event.candidate.sdpMLineIndex
            : null,
      };
      this.localIceSentCount += 1;
      if (this.callDocCreated) {
        void this.writeFirestoreIceCandidate(callId, role, plainCandidate);
      } else {
        this.bufferedLocalIceCandidates.push(plainCandidate);
      }
    };

    pc.onicecandidateerror = (e: any) => {
      if (this.firestorePc !== pc) return;
      const errStr = `${e?.errorCode ?? ''} (${e?.url ?? ''}): ${e?.errorText ?? ''}`.trim();
      if (errStr) {
        this.lastIceError = errStr;
        console.warn('WebRTC ICE candidate error:', errStr);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.firestorePc !== pc) return;
      this.evaluateFirestorePcState(pc, peerNrp);
    };

    pc.onconnectionstatechange = () => {
      if (this.firestorePc !== pc) return;
      this.evaluateFirestorePcState(pc, peerNrp);
    };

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
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(diag);
      }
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
      if (this.firestoreCallRole === 'caller') {
        const offerDesc = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offerDesc);
        await updateDoc(doc(db, 'waau_calls', this.activeFirestoreCallId), {
          offer: { type: offerDesc.type, sdp: offerDesc.sdp || '' },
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

    let readyStream = stream;
    if (!readyStream || readyStream.getTracks().length === 0) {
      readyStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: incoming.callType === 'video',
      });
    }

    this.localStream = readyStream;
    this.callAnsweredAt = Date.now();
    this.callDocCreated = true;
    this.bufferedLocalIceCandidates = [];
    this.activeFirestoreCallId = callId;
    this.activeCallPeerNrp = incoming.callerNrp;
    this.firestoreCallRole = 'callee';

    // Attach pc (including onicecandidate) & Firestore listeners BEFORE setRemoteDescription / setLocalDescription
    const pc = this.createFirestorePeerConnection(
      callId,
      incoming.callerNrp,
      readyStream,
      incoming.callType,
      'callee'
    );

    this.subscribeToFirestoreCallDoc(callId, incoming.callerNrp, 'callee');
    this.subscribeToFirestoreCandidates(callId, 'callee');

    if (Array.isArray(incoming.callerIce)) {
      this.ingestRemoteIceArray(pc, incoming.callerIce);
    }

    try {
      this.isSettingRemoteDesc = true;
      this.isRemoteDescReady = false;
      this.lastAppliedRemoteSdp = incoming.offer.sdp;
      await pc.setRemoteDescription(new RTCSessionDescription(incoming.offer));
      this.isRemoteDescReady = true;
      await this.flushPendingRemoteIceCandidates(pc);

      const answerDesc = await pc.createAnswer();
      await pc.setLocalDescription(answerDesc);

      // Pure JSON plain object { type, sdp }
      const answer = {
        type: answerDesc.type,
        sdp: answerDesc.sdp || '',
      };

      const callDocRef = doc(db, 'waau_calls', callId);
      await updateDoc(callDocRef, {
        answer,
        status: 'answered',
        updatedAt: serverTimestamp(),
      });

      this.incomingFirestoreCall = null;
      this.startFirestoreConnectMonitor(pc, incoming.callerNrp);
      this.evaluateFirestorePcState(pc, incoming.callerNrp);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      try {
        handleFirestoreError(error, OperationType.UPDATE, `waau_calls/${callId}`);
      } catch (e) {
        console.error('Failed answering Firestore call:', e);
      }
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(`Gagal menyambungkan panggilan ke Firestore: ${errMsg}`);
      }
    } finally {
      this.isSettingRemoteDesc = false;
    }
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
        } else if (data.action === 'HANGUP') {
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

    // Sync Firestore call state if an active Firestore call matches this peer
    if (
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
    } else if (action === 'HANGUP' && this.myNrp) {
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
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(
          `Gagal mengirim pesan ke Firestore: ${firestoreResult.error || 'Koneksi/izin ditolak'}`
        );
      }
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
      duration: extra.duration,
      location: extra.location,
      contact: extra.contact,
    };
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
      const msg = 'NRP pemanggil atau tujuan tidak valid (harus 6 digit angka).';
      console.error(msg);
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(msg);
      }
      if (!this.isEndingCall) {
        this.handleRemoteCallTerminated(cleanNrp);
      }
      return;
    }

    let readyStream = stream;
    if (!readyStream || readyStream.getTracks().length === 0) {
      readyStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: type === 'video',
      });
      this.localStream = readyStream;
    }

    const callId = `call_${this.myNrp}_${cleanNrp}_${Date.now()}`.slice(0, 120);
    this.activeFirestoreCallId = callId;
    this.activeFirestoreCallType = type;
    this.firestoreCallRole = 'caller';
    this.callDocCreated = false;
    this.bufferedLocalIceCandidates = [];

    const pc = this.createFirestorePeerConnection(callId, cleanNrp, readyStream, type, 'caller');

    try {
      const offerDesc = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: type === 'video',
      });
      if (this.firestorePc !== pc || this.isEndingCall) return;

      // Pure JSON plain object { type, sdp }
      const offer = {
        type: offerDesc.type,
        sdp: offerDesc.sdp || '',
      };

      const callPayload: Record<string, any> = {
        callId,
        callerNrp: this.myNrp,
        calleeNrp: cleanNrp,
        callerName: (this.myProfile?.name || `Prajurit (${this.myNrp})`).slice(0, 100),
        callerRank: (this.myProfile?.rank || 'Prajurit AU').slice(0, 60),
        callType: type,
        status: 'ringing',
        offer,
        callerIce: [],
        calleeIce: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (this.myProfile?.avatar && this.myProfile.avatar.length <= 28000) {
        callPayload.callerAvatar = this.myProfile.avatar;
      }

      // Create waau_calls doc and attach listeners BEFORE setLocalDescription()
      await setDoc(doc(db, 'waau_calls', callId), callPayload);
      this.callDocCreated = true;

      this.subscribeToFirestoreCallDoc(callId, cleanNrp, 'caller');
      this.subscribeToFirestoreCandidates(callId, 'caller');

      if (this.firestorePc !== pc || this.isEndingCall) return;
      await pc.setLocalDescription(offerDesc);
      await this.flushBufferedLocalIceCandidates(callId, 'caller');
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      try {
        handleFirestoreError(error, OperationType.CREATE, `waau_calls/${callId}`);
      } catch (e) {
        console.error('Failed creating Firestore call offer:', e);
      }
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(`Gagal mengirim panggilan ke Firestore: ${errMsg}`);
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
    return combinedStream;
  }

  hangup(peerNrp: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    this.isEndingCall = true;
    void this.sendCallSignal(cleanNrp, 'HANGUP');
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
    this.attachStreamToRemoteAudioElement(null, 'voice');
  }

  cleanupCallTracks() {
    this.clearCallRetryTimers();
    this.clearCallMonitor();
    this.isCallConnected = false;
    this.isMediaActuallyConnected = false;
    this.hasPeerSignaledCall = false;
    this.callAnsweredAt = 0;
    this.iceRestartTried = false;
    this.pendingAnswerStream = null;
    this.remoteStream = null;

    const callIdToCleanup = this.activeFirestoreCallId;
    if (callIdToCleanup) {
      this.endedFirestoreCallIds.add(callIdToCleanup);
      setTimeout(() => void this.deleteFirestoreCall(callIdToCleanup), 1000);
    }
    this.cleanupFirestoreCallStateOnly();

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
