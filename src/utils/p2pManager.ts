import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallAction } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  normalizeNrp
} from './crypto';
import { soundManager } from './audio';

export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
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
}

export class P2PManager {
  private peerRef: { current: Peer | null } = { current: null };
  private isConnectingRef: { current: boolean } = { current: false };

  private myNrp: string = '';
  private myProfile: UserProfile | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private processedMsgIds: Set<string> = new Set();
  private outboxQueue: OutboxItem[] = [];

  public activeCall: MediaConnection | null = null;
  public localStream: MediaStream | null = null;
  private pendingAnswerStream: MediaStream | null = null;
  private cachedFcmToken: string = '';
  private isCallConnected: boolean = false;
  private callRetryTimers: any[] = [];

  // Background KeepAlive (AudioContext micro-oscillator + Web Lock)
  private bgAudioCtx: AudioContext | null = null;
  private bgOscillator: OscillatorNode | null = null;
  private bgGainNode: GainNode | null = null;
  private bgLockActive: boolean = false;
  private bgLockRelease: (() => void) | null = null;

  private onMessageCallback?: (nrp: string, message: Message) => void;
  private onMessageStatusCallback?: (nrp: string, msgId: string, status: 'sent' | 'delivered' | 'read') => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onConnectionStatusCallback?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  private onIncomingCallCallback?: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
  private onFcmIncomingWakeCallback?: (callerNrp: string, callerName: string, isVideo: boolean) => void;
  private onCallSignalCallback?: (peerNrp: string, action: CallAction) => void;
  private onRemoteStreamCallback?: (remoteStream: MediaStream) => void;

  private retryTimer: any = null;
  private connectGuardTimer: any = null;
  private heartbeatInterval: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      const handleFirstGesture = () => {
        this.unlockSilentAudioLoop();
      };
      window.addEventListener('touchstart', handleFirstGesture, { passive: true });
      window.addEventListener('click', handleFirstGesture, { passive: true });

      window.addEventListener('online', () => {
        console.log('Network online detected -> ensuring PeerJS connection');
        this.destroyAndScheduleReconnect(400);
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
          console.log('App visible -> verifying PeerJS connection');
          if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
            this.bgAudioCtx.resume().catch(() => {});
          }
          this.ensureConnected();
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

      window.addEventListener('native-wake-reconnect', () => {
        console.log('native-wake-reconnect received -> ensuring PeerJS open state');
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        this.ensureConnected();
      });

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

        console.log('native incoming call wake received:', { callerNrp, callerName, isVideo });
        if (this.bgAudioCtx && this.bgAudioCtx.state === 'suspended') {
          this.bgAudioCtx.resume().catch(() => {});
        }
        this.ensureConnected();

        if (callerNrp && !this.activeCall && !this.pendingAnswerStream) {
          this.onFcmIncomingWakeCallback?.(callerNrp, callerName, isVideo);
        }
      };

      window.addEventListener('native-fcm-incoming-call', handleNativeIncomingCall);
      window.addEventListener('native-incoming-call', handleNativeIncomingCall);
    }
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

  private destroyAndScheduleReconnect(delayMs: number = RECONNECT_DELAY_MS) {
    if (!this.myNrp) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }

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
        console.warn('Active socket HEARTBEAT failed -> recreating Peer in 1.5s', e);
        this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
      }
    } else {
      console.warn(
        `PeerJS socket inactive (readyState=${readyState}, disconnected=${peer?.disconnected}) -> recreating Peer in 1.5s`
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
      onContactDiscovered: (profile: UserProfile) => void;
      onConnectionStatus: (status: 'connected' | 'connecting' | 'disconnected') => void;
      onIncomingCall: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
      onFcmIncomingWake?: (callerNrp: string, callerName: string, isVideo: boolean) => void;
      onCallSignal: (peerNrp: string, action: CallAction) => void;
      onRemoteStream: (remoteStream: MediaStream) => void;
    }
  ) {
    this.myNrp = normalizeNrp(nrp);
    this.myProfile = profile;
    this.onMessageCallback = callbacks.onMessage;
    this.onMessageStatusCallback = callbacks.onMessageStatus;
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;
    this.onFcmIncomingWakeCallback = callbacks.onFcmIncomingWake;
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;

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
      if (conn.open) {
        try {
          conn.send({
            type: 'WAU_PROFILE_SYNC',
            nrp: this.myNrp,
            name: profile.name,
            rank: profile.rank,
            unit: profile.unit,
            avatar: profile.avatar,
          });
        } catch (e) {}
      }
    });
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
      pingInterval: 10000,
      config: {
        iceCandidatePoolSize: 5,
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
      this.onConnectionStatusCallback?.('connected');

      try {
        (window as any).AndroidBridge?.registerPeerId?.(id);
      } catch (err) {
        console.warn('AndroidBridge registerPeerId error:', err);
      }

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

      // Wake Android screen & play system ringtone IMMEDIATELY on first line before processing stream
      try {
        (window as any).AndroidBridge?.onIncomingCall?.(callerName, callerNrp);
      } catch (err) {
        console.warn('AndroidBridge onIncomingCall error:', err);
      }

      if (this.peerRef.current !== peer) return;
      this.activeCall = incomingCall;

      incomingCall.on('stream', (remoteStream) => {
        if (this.activeCall !== incomingCall) return;
        console.log('Received remote stream from incoming caller');
        this.isCallConnected = true;
        this.clearCallRetryTimers();
        soundManager.stopAllRingtones();
        if (this.onRemoteStreamCallback) {
          this.onRemoteStreamCallback(remoteStream);
        }
      });

      incomingCall.on('close', () => {
        if (this.activeCall !== incomingCall) return;
        soundManager.stopAllRingtones();
        this.cleanupCallTracks();
        if (this.onCallSignalCallback) {
          this.onCallSignalCallback(callerNrp, 'HANGUP');
        }
      });

      if (this.pendingAnswerStream) {
        const streamToAnswer = this.pendingAnswerStream;
        this.pendingAnswerStream = null;
        this.isCallConnected = true;
        soundManager.stopAllRingtones();
        try {
          (window as any).AndroidBridge?.stopRingtone?.();
        } catch (e) {}
        incomingCall.answer(streamToAnswer);
        void this.sendCallSignal(callerNrp, 'ANSWERED');
        return;
      }

      if (this.onIncomingCallCallback) {
        this.onIncomingCallCallback(incomingCall, callerNrp, isVideo);
      }
    });

    peer.on('disconnected', () => {
      if (this.peerRef.current !== peer) return;
      console.warn('PeerJS disconnected -> destroying & recreating instance in 1.5s');
      this.isConnectingRef.current = false;
      this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
    });

    peer.on('close', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
    });

    peer.on('error', (err: any) => {
      if (this.peerRef.current !== peer) return;
      console.error('PeerJS error:', err.type, err);
      this.isConnectingRef.current = false;

      if (
        err.type === 'unavailable-id' ||
        err.type === 'network' ||
        err.type === 'server-error' ||
        err.type === 'socket-error' ||
        err.type === 'socket-closed'
      ) {
        console.warn(`PeerJS ${err.type} -> destroying old peer & rebuilding clean instance in 1.5s`);
        this.destroyAndScheduleReconnect(RECONNECT_DELAY_MS);
      }
    });
  }

  public flushOutboxQueue() {
    if (!this.peerRef.current || !this.peerRef.current.open || this.outboxQueue.length === 0) {
      return;
    }

    const pending = [...this.outboxQueue];
    this.outboxQueue = [];

    pending.forEach(async (item) => {
      try {
        let conn = this.connections.get(item.peerNrp);
        if (!conn && this.myProfile) {
          conn = await this.connectToPeer(item.peerNrp, this.myProfile);
        }
        if (conn && conn.open) {
          conn.send(item.packet);
          this.onMessageStatusCallback?.(item.peerNrp, item.packet.msgId, 'delivered');
        } else {
          this.outboxQueue.push(item);
        }
      } catch (e) {
        this.outboxQueue.push(item);
      }
    });
  }

  private flushOutboxForPeer(peerNrp: string, conn: DataConnection) {
    if (!conn.open || this.outboxQueue.length === 0) return;
    const remaining: OutboxItem[] = [];
    for (const item of this.outboxQueue) {
      if (item.peerNrp === peerNrp) {
        try {
          conn.send(item.packet);
          this.onMessageStatusCallback?.(peerNrp, item.packet.msgId, 'delivered');
        } catch (e) {
          remaining.push(item);
        }
      } else {
        remaining.push(item);
      }
    }
    this.outboxQueue = remaining;
  }

  private handleIncomingPacket = async (conn: DataConnection, data: any) => {
    try {
      const peerPeerId = conn.peer;
      const peerNrp = normalizeNrp(data?.fromNrp || data?.nrp || peerPeerId);

      if (data && data.type === 'WAU_PROFILE_SYNC') {
        if (this.onContactDiscoveredCallback && peerNrp) {
          this.onContactDiscoveredCallback({
            id: peerNrp,
            name: data.name || `Prajurit (${peerNrp})`,
            rank: data.rank || 'Prajurit AU',
            unit: data.unit || 'Satuan P2P',
            avatar:
              data.avatar ||
              'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
            statusText: 'Terhubung P2P',
            isOnline: true,
          });
        }
        return;
      }

      if (data && data.type === 'WAU_CHAT') {
        if (this.processedMsgIds.has(data.msgId)) return;
        this.processedMsgIds.add(data.msgId);
        if (this.processedMsgIds.size > 500) {
          const first = this.processedMsgIds.values().next().value;
          if (first) this.processedMsgIds.delete(first);
        }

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

        const msg: Message = {
          id: data.msgId || 'm-' + Date.now(),
          chatId: peerNrp,
          senderId: peerNrp,
          senderName: data.senderName || `Prajurit (${peerNrp})`,
          text: decryptedText,
          timestamp: data.timestamp || Date.now(),
          type: data.msgType || 'text',
          status: 'read',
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
            avatar:
              data.avatar ||
              'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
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
        if (data.action === 'ANSWERED') {
          this.isCallConnected = true;
          this.clearCallRetryTimers();
        } else if (data.action === 'HANGUP') {
          this.isCallConnected = false;
          this.clearCallRetryTimers();
          soundManager.stopAllRingtones();
          this.cleanupCallTracks();
        }
        if (this.onCallSignalCallback) {
          this.onCallSignalCallback(peerNrp, data.action);
        }
      }
    } catch (e) {
      console.error('Failed to handle incoming packet:', e);
    }
  };

  private setupConnectionHandlers(conn: DataConnection, myProfile: UserProfile) {
    const peerPeerId = conn.peer;
    const peerNrp = normalizeNrp(peerPeerId);

    this.connections.set(peerNrp, conn);

    conn.on('open', async () => {
      console.log('DataConnection open with:', peerNrp);
      const activeProfile = this.myProfile || myProfile;
      try {
        conn.send({
          type: 'WAU_PROFILE_SYNC',
          nrp: this.myNrp,
          name: activeProfile.name,
          rank: activeProfile.rank,
          unit: activeProfile.unit,
          avatar: activeProfile.avatar,
        });
      } catch (e) {}

      this.flushOutboxForPeer(peerNrp, conn);
    });

    conn.on('data', (data: any) => {
      this.handleIncomingPacket(conn, data);
    });

    conn.on('close', () => {
      console.log('DataConnection closed with:', peerNrp);
      if (this.connections.get(peerNrp) === conn) {
        this.connections.delete(peerNrp);
      }
    });
  }

  async resetConnection() {
    console.log('Manual reset connection requested');
    this.clearReconnectTimers();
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
    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected || cleanNrp.length !== 6) {
      return { online: false };
    }

    if (this.connections.has(cleanNrp) && this.connections.get(cleanNrp)?.open) {
      return { online: true };
    }

    return new Promise((resolve) => {
      const targetPeerId = formatPeerId(cleanNrp);
      let resolved = false;

      const conn = peer.connect(targetPeerId, { reliable: true });

      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try {
            conn.close();
          } catch (e) {}
          resolve({ online: false });
        }
      }, 4500);

      conn.on('open', () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          if (this.myProfile) {
            this.setupConnectionHandlers(conn, this.myProfile);
          }
          resolve({ online: true });
        }
      });

      conn.on('error', () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timer);
          resolve({ online: false });
        }
      });
    });
  }

  async connectToPeer(peerNrp: string, myProfile: UserProfile): Promise<DataConnection | undefined> {
    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || peer.disconnected) return undefined;
    const cleanNrp = normalizeNrp(peerNrp);
    if (this.connections.has(cleanNrp)) {
      const existing = this.connections.get(cleanNrp)!;
      if (existing.open) return existing;
    }

    const peerId = formatPeerId(cleanNrp);
    const conn = peer.connect(peerId, { reliable: true });
    this.setupConnectionHandlers(conn, myProfile);
    return conn;
  }

  async sendCallSignal(peerNrp: string, action: CallAction) {
    const cleanNrp = normalizeNrp(peerNrp);
    let conn = this.connections.get(cleanNrp);
    if (!conn && this.myProfile) {
      conn = await this.connectToPeer(cleanNrp, this.myProfile);
    }
    if (conn && conn.open) {
      conn.send({
        type: 'CALL_SIGNAL',
        action,
        fromNrp: this.myNrp,
      });
    } else if (conn) {
      conn.once('open', () => {
        try {
          conn?.send({
            type: 'CALL_SIGNAL',
            action,
            fromNrp: this.myNrp,
          });
        } catch (e) {}
      });
    }
  }

  async sendMessage(peerNrp: string, text: string, msgType: string = 'text', extra: any = {}, myProfile: UserProfile): Promise<Message> {
    const cleanNrp = normalizeNrp(peerNrp);
    const aesKey = await derivePairAesKey(this.myNrp, cleanNrp);
    const encrypted = await encryptMessage(aesKey, text);

    const msgId = 'm-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    const timestamp = Date.now();

    const packet = {
      type: 'WAU_CHAT',
      msgId,
      fromNrp: this.myNrp,
      toNrp: cleanNrp,
      senderName: myProfile.name,
      rank: myProfile.rank,
      unit: myProfile.unit,
      avatar: myProfile.avatar,
      iv: encrypted.iv,
      data: encrypted.ciphertext,
      msgType,
      timestamp,
      mediaUrl: extra.mediaUrl,
      fileName: extra.fileName,
      fileSize: extra.fileSize,
      mimeType: extra.mimeType,
      duration: extra.duration,
      location: extra.location,
      contact: extra.contact,
    };

    let conn = this.connections.get(cleanNrp);
    if (!conn) {
      conn = await this.connectToPeer(cleanNrp, myProfile);
    }

    let initialStatus: 'sent' | 'delivered' = 'sent';
    if (conn && conn.open) {
      conn.send(packet);
      initialStatus = 'delivered';
    } else {
      this.outboxQueue.push({ peerNrp: cleanNrp, packet });
    }

    return {
      id: msgId,
      chatId: cleanNrp,
      senderId: 'ME',
      senderName: 'Saya',
      text,
      timestamp,
      type: msgType as any,
      status: initialStatus,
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
    if (!peer || peer.destroyed || peer.disconnected) return null;

    const prevCall = this.activeCall;
    this.activeCall = null;
    if (prevCall) {
      try {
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

    call.on('stream', (remoteStream) => {
      if (this.activeCall !== call) return;
      console.log('Received remote stream from receiver');
      this.isCallConnected = true;
      this.clearCallRetryTimers();
      soundManager.stopAllRingtones();
      if (this.onRemoteStreamCallback) {
        this.onRemoteStreamCallback(remoteStream);
      }
    });

    call.on('close', () => {
      if (this.activeCall !== call) return;
      if (!this.isCallConnected && this.callRetryTimers.length > 0) {
        this.activeCall = null;
        return;
      }
      soundManager.stopAllRingtones();
      this.cleanupCallTracks();
      if (this.onCallSignalCallback) {
        this.onCallSignalCallback(cleanNrp, 'HANGUP');
      }
    });

    return call;
  }

  startCall(peerNrp: string, stream: MediaStream, type: 'voice' | 'video'): MediaConnection | null {
    const cleanNrp = normalizeNrp(peerNrp);
    this.localStream = stream;
    this.isCallConnected = false;
    this.clearCallRetryTimers();

    // Send FCM Push-to-Wake ring signal BEFORE starting PeerJS call
    void this.sendFcmRingSignal(cleanNrp, type);

    const initialCall = this.placePeerCall(cleanNrp, stream, type);

    // Retry peer.call automatically 2 times at 2.5s intervals (2500ms & 5000ms) while target wakes from FCM
    [2500, 5000].forEach((delay) => {
      const timer = setTimeout(() => {
        this.callRetryTimers = this.callRetryTimers.filter((t) => t !== timer);
        if (this.isCallConnected || this.localStream !== stream) return;
        const peer = this.peerRef.current;
        if (!peer || peer.destroyed || peer.disconnected) return;
        console.log(`Retrying peer.call to ${cleanNrp} after ${delay}ms (FCM wake retry)...`);
        this.placePeerCall(cleanNrp, stream, type);
      }, delay);
      this.callRetryTimers.push(timer);
    });

    return initialCall;
  }

  answerIncomingCall(stream: MediaStream) {
    this.localStream = stream;
    this.isCallConnected = true;
    this.clearCallRetryTimers();
    soundManager.stopAllRingtones();
    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {}
    if (this.activeCall) {
      this.pendingAnswerStream = null;
      this.activeCall.answer(stream);
    } else {
      // If user answered right after native-fcm-incoming-call before peer.call retry arrived
      this.pendingAnswerStream = stream;
    }
  }

  hangup(peerNrp: string) {
    const cleanNrp = normalizeNrp(peerNrp);
    this.sendCallSignal(cleanNrp, 'HANGUP');
    this.cleanupCallTracks();
  }

  cleanupCallTracks() {
    this.clearCallRetryTimers();
    this.isCallConnected = false;
    this.pendingAnswerStream = null;
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    const callToClose = this.activeCall;
    this.activeCall = null;
    if (callToClose) {
      try {
        callToClose.close();
      } catch (e) {}
    }
  }

  disconnect() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.clearReconnectTimers();
    this.stopBackgroundKeepAlive();
    this.isConnectingRef.current = false;
    this.cleanupCallTracks();
    if (this.peerRef.current) {
      try {
        this.peerRef.current.removeAllListeners();
        this.peerRef.current.destroy();
      } catch (e) {}
      this.peerRef.current = null;
    }
    this.connections.clear();
  }
}

export const p2pManager = new P2PManager();
