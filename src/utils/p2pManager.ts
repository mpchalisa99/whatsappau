import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallAction, StatusStory } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  normalizeNrp
} from './crypto';
import { soundManager } from './audio';

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:80?transport=tcp',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
      'turns:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: [
      'turn:a.relay.metered.ca:80',
      'turn:a.relay.metered.ca:80?transport=tcp',
      'turn:a.relay.metered.ca:443',
      'turn:a.relay.metered.ca:443?transport=tcp',
      'turns:a.relay.metered.ca:443?transport=tcp',
    ],
    username: 'e8dd65b92f62d3e36cae2b9c',
    credential: '2873542841625444',
  },
  {
    urls: [
      'turn:eu-0.turn.peerjs.com:3478',
      'turn:us-0.turn.peerjs.com:3478',
    ],
    username: 'peerjs',
    credential: 'peerjsp',
  },
];

export const FCM_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwBHp8hj6wsMyY_g4Bk7WdT-py7RuygQRb165J6fODN3ORYhaiIsR4WO_-tGe8fVn_X/exec';

const RECONNECT_DELAY_MS = 1500;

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

export class P2PManager {
  private peerRef: { current: Peer | null } = { current: null };
  private isConnectingRef: { current: boolean } = { current: false };

  private myNrp: string = '';
  private myProfile: UserProfile | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private connCreatedAt: WeakMap<DataConnection, number> = new WeakMap();
  private processedMsgIds: Set<string> = new Set();
  private outboxQueue: OutboxItem[] = [];
  private pendingAckMap: Map<string, PendingAckItem> = new Map();
  private outboxRetryInterval: any = null;

  public activeCall: MediaConnection | null = null;
  public localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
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
  private onMessageStatusCallback?: (nrp: string, msgId: string, status: 'sent' | 'delivered' | 'read') => void;
  private onMessageEditedCallback?: (nrp: string, msgId: string, newText: string) => void;
  private onMessageDeletedCallback?: (nrp: string, msgId: string) => void;
  private onMessageReactionCallback?: (nrp: string, msgId: string, emoji: string, userId: string, userName: string) => void;
  private onTypingStatusCallback?: (nrp: string, isTyping: boolean, mode?: 'typing' | 'recording') => void;
  private onPeerPresenceCallback?: (nrp: string, isOnline: boolean) => void;
  private onDisappearingChangedCallback?: (nrp: string, seconds: number) => void;
  private onStatusReceivedCallback?: (status: StatusStory) => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onConnectionStatusCallback?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  private onIncomingCallCallback?: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
  private onFcmIncomingWakeCallback?: (callerNrp: string, callerName: string, isVideo: boolean) => void;
  private onCallSignalCallback?: (peerNrp: string, action: CallAction) => void;
  private onRemoteStreamCallback?: (remoteStream: MediaStream) => void;
  private onCallMediaConnectedCallback?: (peerNrp: string) => void;

  private retryTimer: any = null;
  private connectGuardTimer: any = null;
  private heartbeatInterval: any = null;
  private peerReconnectAttempts: number = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      const handleFirstGesture = () => {
        this.unlockSilentAudioLoop();
      };
      window.addEventListener('touchstart', handleFirstGesture, { passive: true });
      window.addEventListener('click', handleFirstGesture, { passive: true });

      window.addEventListener('online', () => {
        console.log('Network online detected -> ensuring PeerJS connection & ICE recovery');
        if (!this.activeCall) {
          this.destroyAndScheduleReconnect(400);
        } else {
          this.ensureConnected();
          this.restartActiveCallAndConnectionsIce();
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
          console.log('App hidden -> keeping WebView AudioContext + WebLock active');
          this.unlockSilentAudioLoop();
          this.sendActiveSocketHeartbeat();
        } else if (document.visibilityState === 'visible') {
          console.log('App visible -> recovering PeerJS & WebRTC ICE');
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
        console.log('native wake reconnect received -> recovering PeerJS & WebRTC ICE');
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
        const callerName = detail?.callerName || detail?.name || (callerNrp ? `Prajurit (${callerNrp})` : 'Panggilan Masuk');
        const isVideo = detail?.callType === 'video' || detail?.isVideo === true;
        const callType = isVideo ? 'video' : 'audio';
        const holdRing = detail?.holdRing === true;

        console.log('native incoming call wake received:', { callerNrp, callerName, isVideo, holdRing });
        if (callerNrp && this.isCallerRecentlyRejected(callerNrp)) {
          console.log('Ignoring FCM wake from recently rejected caller:', callerNrp);
          return;
        }
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        this.ensureConnected();

        if (callerNrp && !this.activeCall && !this.pendingAnswerStream) {
          this.onFcmIncomingWakeCallback?.(callerNrp, callerName, isVideo);
        }

        this.waitForPeerOpenAndNotifyReady(callerName, callerNrp, callType, holdRing, () => {
          // Bridge onCallSystemReady notified once PeerJS is open
        });
      };

      window.addEventListener('native-fcm-incoming-call', handleNativeIncomingCall);
      window.addEventListener('native-incoming-call', handleNativeIncomingCall);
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

    if (peer && peer.open && !peer.disconnected) {
      triggerReady();
      return;
    }

    if (peer) {
      if (peer.disconnected) {
        try {
          peer.reconnect();
        } catch (e) {}
      }
    } else {
      this.ensureConnected();
    }

    const startTime = Date.now();
    const maxWait = holdRing ? 3000 : 2500;

    const checkInterval = setInterval(() => {
      const curPeer = this.peerRef.current;
      if ((curPeer && curPeer.open && !curPeer.disconnected) || Date.now() - startTime >= maxWait) {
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
        if ((isPeerOnline && elapsed >= minDisplayMs) || elapsed >= maxWaitMs) {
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
          resolve(isPeerOnline);
          return;
        }
        setTimeout(check, 100);
      };
      setTimeout(check, Math.min(120, minDisplayMs));
    });
  }

  /**
   * Unlocks a continuous ultra-quiet Web Audio oscillator (gain = 0.0001) and Web Lock
   * on first user gesture or login so Android OS keeps WebView JS & WebSocket alive in background.
   */
  public unlockSilentAudioLoop() {
    if (typeof window === 'undefined') return;

    // 1. Silent continuous AudioContext oscillator (gain = 0.0001)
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

    // 2. Exclusive Web Lock to prevent Chromium WebView background throttling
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
    this.onConnectionStatusCallback?.('connecting');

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
        console.warn('Active socket HEARTBEAT failed -> trying soft reconnect()', e);
        try {
          peer.reconnect();
        } catch (err) {
          if (!this.activeCall) {
            this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
          }
        }
      }
    } else if (peer && !peer.destroyed && this.peerReconnectAttempts < 3) {
      this.peerReconnectAttempts += 1;
      try {
        peer.reconnect();
      } catch (e) {
        if (!this.activeCall) {
          this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
        }
      }
    } else if (!this.activeCall) {
      console.warn(
        `PeerJS socket inactive (readyState=${readyState}, disconnected=${peer?.disconnected}) -> recreating Peer`
      );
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

    if (peer && !peer.destroyed && this.peerReconnectAttempts < 3) {
      this.peerReconnectAttempts += 1;
      try {
        peer.reconnect();
        return;
      } catch (e) {}
    }

    if (peer && !peer.destroyed && this.activeCall) {
      try {
        peer.reconnect();
      } catch (e) {}
      return;
    }

    this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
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
    if (!token) return;

    this.cachedFcmToken = token;
    try {
      localStorage.setItem('wau_fcm_token', token);
    } catch (e) {}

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
      console.log('FCM token registered to Apps Script for NRP:', cleanNrp);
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
      console.log('FCM ring signal dispatched via Apps Script to NRP:', cleanTarget);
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
      onMessageReaction?: (nrp: string, msgId: string, emoji: string, userId: string, userName: string) => void;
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

    this.connectPeer();
    void this.registerFcmToken();
    setTimeout(() => void this.registerFcmToken(), 2500);

    // Send lightweight HEARTBEAT every 10s to defeat 30s cellular/WiFi NAT timeout
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(() => {
      this.sendActiveSocketHeartbeat();
    }, 10000);
  }

  public updateLocalProfile(profile: UserProfile) {
    this.myProfile = profile;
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

      // Drop expired CALL_SIGNALs (> 10s) so stale call signals never leak into future calls
      this.outboxQueue = this.outboxQueue.filter((item) => {
        if (item.packet?.type === 'CALL_SIGNAL') {
          return now - item.createdAt < 10000;
        }
        return item.attempts < 25;
      });

      // Re-queue sent chat messages whose WAU_ACK hasn't arrived within 4s
      this.pendingAckMap.forEach((pending, msgId) => {
        if (now - pending.sentAt >= 4000) {
          this.pendingAckMap.delete(msgId);
          if (pending.attempts < 15) {
            console.warn(`No WAU_ACK for ${msgId} after 4s (attempt ${pending.attempts}) -> resetting DataConn & retrying`);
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

    // Always destroy old Peer instance cleanly before creating a new one
    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }

    this.isConnectingRef.current = true;
    const peerId = formatPeerId(this.myNrp);
    this.onConnectionStatusCallback?.('connecting');

    // Safety release lock if PeerJS stalls without open/error
    this.connectGuardTimer = setTimeout(() => {
      this.connectGuardTimer = null;
      if (this.isConnectingRef.current && (!this.peerRef.current || !this.peerRef.current.open)) {
        this.isConnectingRef.current = false;
      }
    }, 12000);

    const peer = new Peer(peerId, {
      pingInterval: 5000,
      config: {
        iceCandidatePoolSize: 10,
        iceTransportPolicy: 'all',
        iceServers: DEFAULT_ICE_SERVERS,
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

      if (this.pendingAnswerStream && this.activeCall && !this.isMediaActuallyConnected) {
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

      const alreadyAnsweredThisCaller =
        this.callAnsweredAt > 0 &&
        this.localStream &&
        !this.isEndingCall &&
        this.activeCallPeerNrp === callerNrp;

      // Replace any previous stale unanswered call cleanly without triggering HANGUP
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

      this.waitForPeerOpenAndNotifyReady(callerName, callerNrp, callType, false, () => {
        // AndroidBridge.onCallSystemReady triggered when PeerJS socket is open
      });
    });

    peer.on('disconnected', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
      if (!peer.destroyed && this.peerReconnectAttempts < 3) {
        this.peerReconnectAttempts += 1;
        this.onConnectionStatusCallback?.('connecting');
        console.warn(`PeerJS disconnected -> soft peer.reconnect() attempt ${this.peerReconnectAttempts}`);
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
      console.warn('PeerJS disconnected persistently -> recreating instance');
      this.peerReconnectAttempts = 0;
      this.destroyAndScheduleReconnect(2500);
    });

    peer.on('close', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
    });

    peer.on('error', (err: any) => {
      if (this.peerRef.current !== peer) return;
      console.error('PeerJS error:', err.type, err);
      this.isConnectingRef.current = false;

      if (err.type === 'peer-unavailable') {
        return;
      }

      if (err.type === 'unavailable-id') {
        console.warn('PeerJS unavailable-id -> waiting 3.5s for server session cleanup before reconnecting');
        this.destroyAndScheduleReconnect(3500);
        return;
      }

      if (
        err.type === 'network' ||
        err.type === 'server-error' ||
        err.type === 'socket-error' ||
        err.type === 'socket-closed'
      ) {
        console.warn(`PeerJS ${err.type} -> scheduling clean reconnect`);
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
          console.log('Restarting ICE on active call PeerConnection...');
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
      console.log('WebRTC call media genuinely connected for NRP:', peerNrp, {
        ice: pc.iceConnectionState,
        conn: pc.connectionState,
        hasInboundBytes,
      });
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
              console.warn(`WebRTC ${ice}/${conn} detected -> trying restartIce() without dropping call`);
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

      // If call was answered but ICE hasn't connected after 10s, try one ICE restart
      if (
        !this.isMediaActuallyConnected &&
        this.callAnsweredAt > 0 &&
        !this.iceRestartTried &&
        Date.now() - this.callAnsweredAt > 10000
      ) {
        this.iceRestartTried = true;
        try {
          if (typeof (pc as any).restartIce === 'function') {
            console.warn('WebRTC ICE stalled > 10s -> triggering restartIce()');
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
      console.log('Received remote stream for call with NRP:', peerNrp);
      this.remoteStream = remoteStream;
      this.hasPeerSignaledCall = true;
      this.clearCallRetryTimers();

      // Detect remote hangup if all remote tracks end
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

      this.onRemoteStreamCallback?.(remoteStream);
      void this.checkMediaConnected(call, peerNrp);
    });

    call.on('close', () => {
      if (this.activeCall !== call) return;
      if (!this.isMediaActuallyConnected && !this.hasPeerSignaledCall && this.callRetryTimers.length > 0) {
        this.activeCall = null;
        return;
      }
      // On callee before answering, a silent MediaConnection close (e.g. caller retry replacing call)
      // should not emit HANGUP or kill the incoming call UI — explicit HANGUP signal handles cancel.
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

    // 1. Flush queued outbox packets for this peer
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

    // 2. Also resend any unacknowledged chat packets (> 2s old) on the fresh open connection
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

      // Keep working incoming DataConnection registered if mapped conn is stale/missing
      if (peerNrp && !this.isDataConnHealthy(this.connections.get(peerNrp)) && this.isDataConnHealthy(conn)) {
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
        const msgIds: string[] = Array.isArray(data.msgIds) ? data.msgIds : data.msgId ? [data.msgId] : [];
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

        // Always confirm delivery back to sender (even on retries when prior ACK dropped)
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
          // Ignore stale HANGUP signals (> 10s old)
          if (typeof data.sentAt === 'number' && Date.now() - data.sentAt > 10000) {
            return;
          }
          if (this.isEndingCall && !this.activeCall && this.activeCallPeerNrp === peerNrp) {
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

    // Never overwrite an already healthy open connection with an unopened incoming/outgoing connection
    const existing = this.connections.get(peerNrp);
    if (!existing || !this.isDataConnHealthy(existing) || conn.open) {
      this.connections.set(peerNrp, conn);
    }

    conn.on('open', async () => {
      console.log('DataConnection open with:', peerNrp);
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
      console.log('DataConnection closed/errored with:', peerNrp);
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

    await new Promise((r) => setTimeout(r, 500));
    this.connectPeer();
  }

  async probePeer(targetNrp: string): Promise<{ online: boolean }> {
    const cleanNrp = normalizeNrp(targetNrp);
    if (cleanNrp.length !== 6) {
      return { online: false };
    }

    if (cleanNrp === this.myNrp) {
      return { online: Boolean(this.peerRef.current?.open && !this.peerRef.current?.disconnected) };
    }

    if (this.isDataConnHealthy(this.connections.get(cleanNrp))) {
      return { online: true };
    }

    // Ensure our own peer is open before probing (wait up to 4.5s if still connecting)
    this.ensureConnected();
    const waitStart = Date.now();
    while (
      (!this.peerRef.current || !this.peerRef.current.open || this.peerRef.current.disconnected) &&
      Date.now() - waitStart < 4500
    ) {
      await new Promise((r) => setTimeout(r, 150));
    }

    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected || !peer.open) {
      return { online: false };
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
      }, 8500);

      conn.on('open', () => {
        finish(true);
      });

      conn.on('error', () => {
        finish(false);
      });
    });
  }

  async connectToPeer(peerNrp: string, myProfile: UserProfile): Promise<DataConnection | undefined> {
    this.ensureConnected();
    const cleanNrp = normalizeNrp(peerNrp);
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

    const signalPacket = {
      type: 'CALL_SIGNAL',
      action,
      fromNrp: this.myNrp,
      sentAt: Date.now(),
    };

    let conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(signalPacket);
        return;
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
        conn = undefined;
      }
    }

    if (!this.isDataConnConnecting(conn) && this.myProfile) {
      conn = await this.connectToPeer(cleanNrp, this.myProfile);
    }

    if (conn) {
      conn.once('open', () => {
        try {
          if (this.isDataConnHealthy(conn)) {
            conn.send(signalPacket);
          }
        } catch (e) {}
      });
    }

    // Queue call signal briefly (10s TTL) so RINGING/ANSWERED/HANGUP reliably arrive even if DataConn opens late
    this.outboxQueue.push({
      peerNrp: cleanNrp,
      packet: signalPacket,
      createdAt: Date.now(),
      attempts: 0,
    });
    this.ensureOutboxRetryLoop();
  }

  public isPeerOnline(peerNrp: string): boolean {
    const cleanNrp = normalizeNrp(peerNrp);
    return this.isDataConnHealthy(this.connections.get(cleanNrp));
  }

  public sendTypingStatus(peerNrp: string, isTyping: boolean, mode: 'typing' | 'recording' = 'typing') {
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
    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        return;
      } catch (e) {}
    }
    this.outboxQueue.push({ peerNrp: cleanNrp, packet, createdAt: Date.now(), attempts: 0 });
    this.ensureOutboxRetryLoop();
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
    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        return;
      } catch (e) {}
    }
    this.outboxQueue.push({ peerNrp: cleanNrp, packet, createdAt: Date.now(), attempts: 0 });
    this.ensureOutboxRetryLoop();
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
    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        return;
      } catch (e) {}
    }
    this.outboxQueue.push({ peerNrp: cleanNrp, packet, createdAt: Date.now(), attempts: 0 });
    this.ensureOutboxRetryLoop();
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
      if (!clean || clean === this.myNrp || delivered.has(clean)) return;
      if (this.myProfile) {
        void this.connectToPeer(clean, this.myProfile);
      }
      this.outboxQueue.push({ peerNrp: clean, packet, createdAt: Date.now(), attempts: 0 });
    });
    if (this.outboxQueue.length > 0) {
      this.ensureOutboxRetryLoop();
    }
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

    const conn = this.connections.get(cleanNrp);
    if (this.isDataConnHealthy(conn)) {
      try {
        conn.send(packet);
        return;
      } catch (e) {
        this.evictDataConn(cleanNrp, conn);
      }
    }

    // Queue read receipt briefly so sender gets blue double-ticks once connection stabilizes
    this.outboxQueue.push({
      peerNrp: cleanNrp,
      packet,
      createdAt: Date.now(),
      attempts: 0,
    });
    if (this.myProfile && !this.isDataConnConnecting(this.connections.get(cleanNrp))) {
      void this.connectToPeer(cleanNrp, this.myProfile);
    }
    this.ensureOutboxRetryLoop();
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
      console.log('FCM chat backup signaling dispatched to NRP:', cleanTarget, msgId);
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

    if (!sentOverOpenConn) {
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

      // If P2P DataConnection is still not open after 5s, forward via FCM backup/signaling path
      const fallbackTimer = setTimeout(() => {
        this.chatFallbackTimers.delete(msgId);
        const stillQueued = this.outboxQueue.some((item) => item.packet?.msgId === msgId);
        const curConn = this.connections.get(cleanNrp);
        if (stillQueued || !this.isDataConnHealthy(curConn)) {
          void this.sendFcmChatFallback(cleanNrp, msgId, text, packet, myProfile);
        }
      }, 5000);
      this.chatFallbackTimers.set(msgId, fallbackTimer);
    }

    this.ensureOutboxRetryLoop();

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

  private placePeerCall(cleanNrp: string, stream: MediaStream, type: 'voice' | 'video'): MediaConnection | null {
    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected || !peer.open) {
      this.ensureConnected();
      return null;
    }

    // If current call attempt already started ICE checking/connected, do NOT interrupt it
    const existingPc: RTCPeerConnection | undefined = (this.activeCall as any)?.peerConnection;
    if (
      existingPc &&
      (existingPc.iceConnectionState === 'checking' ||
        existingPc.iceConnectionState === 'connected' ||
        existingPc.iceConnectionState === 'completed' ||
        existingPc.connectionState === 'connected')
    ) {
      return this.activeCall;
    }

    // Close previous unanswered attempt cleanly without triggering HANGUP
    const prevCall = this.activeCall;
    this.activeCall = null;
    if (prevCall) {
      try {
        prevCall.removeAllListeners?.();
        prevCall.close();
      } catch (e) {}
    }

    const peerId = formatPeerId(cleanNrp);
    const call = peer.call(peerId, stream, {
      metadata: {
        type,
        callerNrp: this.myNrp,
        callerName: this.myProfile?.name || this.myNrp,
      },
    });

    this.activeCall = call;
    this.bindMediaCallEvents(call, cleanNrp);

    return call;
  }

  startCall(peerNrp: string, stream: MediaStream, type: 'voice' | 'video'): MediaConnection | null {
    const cleanNrp = normalizeNrp(peerNrp);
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

    // Pre-warm DataConnection in parallel so RINGING / ANSWERED / HANGUP signals travel fast
    if (this.myProfile) {
      void this.connectToPeer(cleanNrp, this.myProfile);
    }

    // Send FCM Push-to-Wake ring signal BEFORE starting PeerJS call
    void this.sendFcmRingSignal(cleanNrp, type);

    const initialCall = this.placePeerCall(cleanNrp, stream, type);

    // Retry peer.call while target peer is still waking up from FCM or PeerJS is connecting
    [1500, 3500, 6000, 9000, 12000].forEach((delay) => {
      const timer = setTimeout(() => {
        this.callRetryTimers = this.callRetryTimers.filter((t) => t !== timer);
        if (
          this.isCallConnected ||
          this.isMediaActuallyConnected ||
          this.hasPeerSignaledCall ||
          this.isEndingCall ||
          this.localStream !== stream
        ) {
          return;
        }
        const peer = this.peerRef.current;
        if (!peer || peer.destroyed || peer.disconnected || !peer.open) {
          this.ensureConnected();
          return;
        }
        console.log(`Retrying peer.call to ${cleanNrp} after ${delay}ms (FCM wake retry)...`);
        this.placePeerCall(cleanNrp, stream, type);
      }, delay);
      this.callRetryTimers.push(timer);
    });

    return initialCall;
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

    const executeAnswer = () => {
      if (this.isEndingCall || this.localStream !== stream) return;
      if (this.activeCall) {
        this.pendingAnswerStream = null;
        try {
          this.activeCall.answer(stream);
          this.attachMediaConnectionMonitor(this.activeCall, normalizeNrp(this.activeCall.peer));
          void this.sendCallSignal(normalizeNrp(this.activeCall.peer), 'ANSWERED');
        } catch (e) {
          console.warn('Error answering activeCall:', e);
        }
      } else {
        this.pendingAnswerStream = stream;
      }
    };

    const peer = this.peerRef.current;
    if (peer && !peer.destroyed && !peer.disconnected && peer.open) {
      executeAnswer();
    } else {
      // Queue answer until PeerJS finishes re-registering on peer.on('open')
      this.pendingAnswerStream = stream;
      this.enqueuePendingOpenTask(executeAnswer);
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

    // Replace video track in active WebRTC RTCPeerConnection sender
    if (this.activeCall) {
      const pc: RTCPeerConnection | undefined = (this.activeCall as any).peerConnection;
      if (pc && typeof pc.getSenders === 'function') {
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

    // Stop previous local video tracks cleanly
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
