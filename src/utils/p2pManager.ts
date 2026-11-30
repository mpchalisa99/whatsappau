import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallAction } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  normalizeNrp
} from './crypto';
import { soundManager } from './audio';

export const SIGNAL_SERVER_HOST = 'whatsappau-server.onrender.com';

export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const UNAVAILABLE_BACKOFF_MS = [2500, 3500, 4000];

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

  private standbyWs: WebSocket | null = null;
  private standbyPingInterval: any = null;

  public activeCall: MediaConnection | null = null;
  public localStream: MediaStream | null = null;
  private isCallConnected: boolean = false;
  private callRetryTimers: any[] = [];

  private onMessageCallback?: (nrp: string, message: Message) => void;
  private onMessageStatusCallback?: (nrp: string, msgId: string, status: 'sent' | 'delivered' | 'read') => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onConnectionStatusCallback?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  private onIncomingCallCallback?: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
  private onCallSignalCallback?: (peerNrp: string, action: CallAction) => void;
  private onRemoteStreamCallback?: (remoteStream: MediaStream) => void;

  private unavailableIdAttempts: number = 0;
  private unavailableRetryTimer: any = null;
  private disconnectReconnectTimer: any = null;
  private reconnectVerifyTimer: any = null;
  private wakeReconnectTimer: any = null;
  private connectGuardTimer: any = null;
  private heartbeatInterval: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('Network online detected, scheduling PeerJS check...');
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        this.scheduleWakeReconnect(500);
      });

      window.addEventListener('offline', () => {
        console.log('Network offline detected');
        this.clearReconnectTimers();
        this.isConnectingRef.current = false;
        this.closeStandbySocket();
        this.onConnectionStatusCallback?.('disconnected');
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          console.log('App hidden -> letting KeepAliveService take over without WebView reconnect loops');
          this.clearReconnectTimers();
          this.isConnectingRef.current = false;
          this.closeStandbySocket();
          // Disconnect WebView signaling socket while in background (unless in an active call)
          if (!this.activeCall && this.peerRef.current && !this.peerRef.current.destroyed && !this.peerRef.current.disconnected) {
            try {
              this.peerRef.current.disconnect();
            } catch (e) {}
          }
        } else if (document.visibilityState === 'visible') {
          console.log('App visible -> waiting 1.2s for KeepAliveService handoff before reconnecting PeerJS');
          this.scheduleWakeReconnect(1200);
        }
      });

      window.addEventListener('native-wake-reconnect', () => {
        console.log('native-wake-reconnect received -> waiting 1.2s before ensuring PeerJS connection');
        this.scheduleWakeReconnect(1200, true);
      });
    }
  }

  private clearCallRetryTimers() {
    this.callRetryTimers.forEach((t) => clearTimeout(t));
    this.callRetryTimers = [];
  }

  private closeStandbySocket() {
    if (this.standbyPingInterval) {
      clearInterval(this.standbyPingInterval);
      this.standbyPingInterval = null;
    }
    if (this.standbyWs) {
      const ws = this.standbyWs;
      this.standbyWs = null;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch (e) {}
    }
  }

  private connectStandbySocket(forceWake = false) {
    if (!this.myNrp) return;
    if (!forceWake && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (
      this.standbyWs &&
      (this.standbyWs.readyState === WebSocket.OPEN || this.standbyWs.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      const wsUrl = `wss://${SIGNAL_SERVER_HOST}/standby?nrp=${encodeURIComponent(this.myNrp)}`;
      const ws = new WebSocket(wsUrl);
      this.standbyWs = ws;

      ws.onopen = () => {
        if (this.standbyWs !== ws) return;
        console.log('Standby WebSocket connected for NRP:', this.myNrp);
        if (this.standbyPingInterval) {
          clearInterval(this.standbyPingInterval);
        }
        this.standbyPingInterval = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'PING', nrp: this.myNrp }));
            } catch (e) {}
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        try {
          const data = typeof event.data === 'string' ? JSON.parse(event.data) : null;
          if (data?.type === 'WAKE' || data?.type === 'WAKE_TARGET') {
            this.scheduleWakeReconnect(1200, true);
          }
        } catch (e) {}
      };

      ws.onerror = () => {
        // Silent fallback; PeerJS signaling continues independently
      };

      ws.onclose = () => {
        if (this.standbyWs === ws) {
          this.standbyWs = null;
          if (this.standbyPingInterval) {
            clearInterval(this.standbyPingInterval);
            this.standbyPingInterval = null;
          }
        }
      };
    } catch (e) {
      console.warn('Failed to open standby WebSocket:', e);
    }
  }

  public async sendWakeSignalToTarget(targetNrp: string, callType: 'voice' | 'video'): Promise<void> {
    const cleanTarget = normalizeNrp(targetNrp);
    if (!cleanTarget) return;

    const payload = JSON.stringify({
      type: 'WAKE_TARGET',
      targetNrp: cleanTarget,
      callerName: this.myProfile?.name || this.myNrp,
      callType,
    });

    if (this.standbyWs && this.standbyWs.readyState === WebSocket.OPEN) {
      try {
        this.standbyWs.send(payload);
        console.log('Sent WAKE_TARGET via active standby WS to:', cleanTarget);
        return;
      } catch (e) {
        console.warn('Failed sending WAKE_TARGET via existing standby WS:', e);
      }
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      try {
        const wsUrl = `wss://${SIGNAL_SERVER_HOST}/standby?nrp=${encodeURIComponent(this.myNrp || cleanTarget)}`;
        const tempWs = new WebSocket(wsUrl);

        const timeout = setTimeout(() => {
          try {
            tempWs.close();
          } catch (e) {}
          done();
        }, 4000);

        tempWs.onopen = () => {
          try {
            tempWs.send(payload);
            console.log('Sent WAKE_TARGET via temporary standby WS to:', cleanTarget);
          } catch (e) {}
          setTimeout(() => {
            clearTimeout(timeout);
            try {
              tempWs.close();
            } catch (e) {}
            done();
          }, 150);
        };

        tempWs.onerror = () => {
          clearTimeout(timeout);
          done();
        };

        tempWs.onclose = () => {
          clearTimeout(timeout);
          done();
        };
      } catch (e) {
        done();
      }
    });
  }

  private clearReconnectTimers() {
    if (this.unavailableRetryTimer) {
      clearTimeout(this.unavailableRetryTimer);
      this.unavailableRetryTimer = null;
    }
    if (this.disconnectReconnectTimer) {
      clearTimeout(this.disconnectReconnectTimer);
      this.disconnectReconnectTimer = null;
    }
    if (this.reconnectVerifyTimer) {
      clearTimeout(this.reconnectVerifyTimer);
      this.reconnectVerifyTimer = null;
    }
    if (this.wakeReconnectTimer) {
      clearTimeout(this.wakeReconnectTimer);
      this.wakeReconnectTimer = null;
    }
    if (this.connectGuardTimer) {
      clearTimeout(this.connectGuardTimer);
      this.connectGuardTimer = null;
    }
  }

  private scheduleWakeReconnect(delayMs: number, forceWake = false) {
    if (this.wakeReconnectTimer) {
      clearTimeout(this.wakeReconnectTimer);
      this.wakeReconnectTimer = null;
    }
    this.wakeReconnectTimer = setTimeout(() => {
      this.wakeReconnectTimer = null;
      this.ensureConnected(forceWake);
    }, delayMs);
  }

  public ensureConnected(forceWake = false) {
    if (!this.myNrp) return;
    if (!forceWake && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.onConnectionStatusCallback?.('disconnected');
      return;
    }
    if (this.isConnectingRef.current || this.unavailableRetryTimer) {
      console.log('ensureConnected skipped: connection or backoff already in progress');
      return;
    }

    const peer = this.peerRef.current;
    if (peer && !peer.destroyed) {
      if (peer.open && !peer.disconnected) {
        this.onConnectionStatusCallback?.('connected');
        this.connectStandbySocket(forceWake);
        return;
      }
      if (peer.disconnected) {
        this.attemptSingleReconnect(forceWake);
        return;
      }
    }

    // Peer is null or destroyed -> build fresh instance
    this.connectPeer(forceWake);
  }

  private attemptSingleReconnect(forceWake = false) {
    const peer = this.peerRef.current;
    if (!peer || peer.destroyed || this.isConnectingRef.current) return;
    if (!forceWake && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    this.isConnectingRef.current = true;
    this.onConnectionStatusCallback?.('connecting');
    console.log('Calling peer.reconnect() once...');

    try {
      peer.reconnect();
    } catch (e) {
      console.warn('peer.reconnect() threw:', e);
      this.isConnectingRef.current = false;
      this.connectPeer(forceWake);
      return;
    }

    if (this.reconnectVerifyTimer) {
      clearTimeout(this.reconnectVerifyTimer);
    }
    this.reconnectVerifyTimer = setTimeout(() => {
      this.reconnectVerifyTimer = null;
      const current = this.peerRef.current;
      if (current && current.open && !current.disconnected) {
        this.isConnectingRef.current = false;
        this.onConnectionStatusCallback?.('connected');
        return;
      }
      console.warn('peer.reconnect() did not reach open state within 5s -> destroying & creating new Peer');
      this.isConnectingRef.current = false;
      if (forceWake || typeof document === 'undefined' || document.visibilityState === 'visible') {
        this.connectPeer(forceWake);
      }
    }, 5000);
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
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;

    this.unavailableIdAttempts = 0;
    this.connectPeer();

    // Gentle foreground-only safety check every 15s (respects locks and active timers)
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (
        this.isConnectingRef.current ||
        this.unavailableRetryTimer ||
        this.disconnectReconnectTimer ||
        this.reconnectVerifyTimer ||
        this.wakeReconnectTimer
      ) {
        return;
      }
      const peer = this.peerRef.current;
      if (!peer || peer.destroyed || peer.disconnected) {
        this.ensureConnected();
      }
    }, 15000);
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

  private connectPeer(forceWake = false) {
    if (!this.myNrp) return;
    if (this.isConnectingRef.current) {
      console.log('connectPeer skipped: already connecting');
      return;
    }
    if (!forceWake && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      console.log('connectPeer skipped: app is hidden');
      return;
    }

    this.clearReconnectTimers();

    // Always destroy previous Peer instance before creating a new one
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

    // Safety release lock if PeerJS stalls for >15s without open/error
    this.connectGuardTimer = setTimeout(() => {
      this.connectGuardTimer = null;
      if (this.isConnectingRef.current && (!this.peerRef.current || !this.peerRef.current.open)) {
        this.isConnectingRef.current = false;
      }
    }, 15000);

    const peer = new Peer(peerId, {
      host: SIGNAL_SERVER_HOST,
      port: 443,
      path: '/peerjs/myapp',
      secure: true,
      pingInterval: 5000,
      config: {
        iceCandidatePoolSize: 5,
        iceServers: DEFAULT_ICE_SERVERS,
      },
    });
    this.peerRef.current = peer;

    peer.on('open', (id) => {
      if (this.peerRef.current !== peer) return;
      console.log('Peer connected to signaling server with ID:', id);
      if (this.connectGuardTimer) {
        clearTimeout(this.connectGuardTimer);
        this.connectGuardTimer = null;
      }
      if (this.reconnectVerifyTimer) {
        clearTimeout(this.reconnectVerifyTimer);
        this.reconnectVerifyTimer = null;
      }
      this.isConnectingRef.current = false;
      this.unavailableIdAttempts = 0;
      this.onConnectionStatusCallback?.('connected');

      try {
        (window as any).AndroidBridge?.registerPeerId?.(id);
      } catch (err) {
        console.warn('AndroidBridge registerPeerId error:', err);
      }

      this.connectStandbySocket(forceWake);
      this.flushOutboxQueue();
    });

    peer.on('connection', (conn) => {
      if (this.peerRef.current !== peer) return;
      if (this.myProfile) {
        this.setupConnectionHandlers(conn, this.myProfile);
      }
    });

    peer.on('call', (call) => {
      if (this.peerRef.current !== peer) return;
      const callerPeerId = call.peer;
      const callerNrp = normalizeNrp(callerPeerId);
      this.activeCall = call;
      const isVideo = call.metadata?.type === 'video';
      const callerName = call.metadata?.callerName || `Prajurit (${callerNrp})`;

      try {
        (window as any).AndroidBridge?.onIncomingCall?.(callerName, callerNrp);
      } catch (err) {
        console.warn('AndroidBridge invocation error:', err);
      }

      call.on('stream', (remoteStream) => {
        if (this.activeCall !== call) return;
        console.log('Received remote stream from incoming caller');
        this.isCallConnected = true;
        this.clearCallRetryTimers();
        soundManager.stopAllRingtones();
        if (this.onRemoteStreamCallback) {
          this.onRemoteStreamCallback(remoteStream);
        }
      });

      call.on('close', () => {
        if (this.activeCall !== call) return;
        soundManager.stopAllRingtones();
        this.cleanupCallTracks();
        if (this.onCallSignalCallback) {
          this.onCallSignalCallback(callerNrp, 'HANGUP');
        }
      });

      if (this.onIncomingCallCallback) {
        this.onIncomingCallCallback(call, callerNrp, isVideo);
      }
    });

    peer.on('disconnected', () => {
      if (this.peerRef.current !== peer) return;
      console.warn('PeerJS disconnected from signaling server');
      this.isConnectingRef.current = false;

      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.onConnectionStatusCallback?.('disconnected');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.onConnectionStatusCallback?.('disconnected');
        return;
      }

      this.onConnectionStatusCallback?.('connecting');
      if (this.disconnectReconnectTimer) {
        clearTimeout(this.disconnectReconnectTimer);
      }
      this.disconnectReconnectTimer = setTimeout(() => {
        this.disconnectReconnectTimer = null;
        if (this.peerRef.current !== peer) return;
        this.attemptSingleReconnect();
      }, 2500);
    });

    peer.on('close', () => {
      if (this.peerRef.current !== peer) return;
      this.isConnectingRef.current = false;
    });

    peer.on('error', (err: any) => {
      if (this.peerRef.current !== peer) return;
      console.error('PeerJS error:', err.type, err);
      this.isConnectingRef.current = false;

      if (err.type === 'unavailable-id') {
        const delay = UNAVAILABLE_BACKOFF_MS[Math.min(this.unavailableIdAttempts, UNAVAILABLE_BACKOFF_MS.length - 1)];
        this.unavailableIdAttempts++;
        console.warn(`Peer ID "${peerId}" taken. Destroying peer and retrying in ${delay}ms (attempt #${this.unavailableIdAttempts})...`);

        this.clearReconnectTimers();
        try {
          peer.removeAllListeners();
          peer.destroy();
        } catch (e) {}
        this.peerRef.current = null;
        this.onConnectionStatusCallback?.('connecting');

        this.unavailableRetryTimer = setTimeout(() => {
          this.unavailableRetryTimer = null;
          if (forceWake || typeof document === 'undefined' || document.visibilityState === 'visible') {
            this.connectPeer(forceWake);
          }
        }, delay);
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error' || err.type === 'socket-closed') {
        this.onConnectionStatusCallback?.('disconnected');
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

        if (!this.unavailableRetryTimer && !this.disconnectReconnectTimer) {
          this.onConnectionStatusCallback?.('connecting');
          this.disconnectReconnectTimer = setTimeout(() => {
            this.disconnectReconnectTimer = null;
            this.connectPeer();
          }, 3000);
        }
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
          // Put back in queue until DataConnection opens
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
            avatar: data.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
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
          // Strict rule: DO NOT render ciphertext or garbled text. Ignore failed packet.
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
            avatar: data.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
            statusText: 'Terhubung P2P',
            isOnline: true,
          });
        }

        if (this.onMessageCallback) {
          this.onMessageCallback(peerNrp, msg);
        }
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
    this.unavailableIdAttempts = 0;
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

    await new Promise((r) => setTimeout(r, 600));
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
      // Enqueue into outbox; will flush automatically when conn/peer opens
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
        console.log('Initial outgoing call closed while wake retries are still pending; keeping stream for retry');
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

    // Immediately notify standby/wake server to wake up sleeping receiver APK
    void this.sendWakeSignalToTarget(cleanNrp, type);

    const initialCall = this.placePeerCall(cleanNrp, stream, type);

    // Retry peer.call automatically at 2.5s and 5s if receiver was asleep & just woke up
    [2500, 5000].forEach((delay) => {
      const timer = setTimeout(() => {
        this.callRetryTimers = this.callRetryTimers.filter((t) => t !== timer);
        if (this.isCallConnected || this.localStream !== stream) return;
        const peer = this.peerRef.current;
        if (!peer || peer.destroyed || peer.disconnected) return;
        console.log(`Retrying peer.call to ${cleanNrp} after ${delay}ms wake delay...`);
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
    if (this.activeCall) {
      this.activeCall.answer(stream);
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
    this.closeStandbySocket();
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
