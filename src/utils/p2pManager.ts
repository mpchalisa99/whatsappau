import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallAction } from '../types';
import {
  derivePairAesKey,
  encryptMessage,
  decryptMessage,
  uint8ToBase64,
  base64ToUint8,
  normalizeNrp
} from './crypto';

export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

export { normalizeNrp };

export function formatPeerId(nrp: string): string {
  const clean = normalizeNrp(nrp);
  return `wau-nrp-${clean}`;
}

export class P2PManager {
  private peer: Peer | null = null;
  private myNrp: string = '';
  private myProfile: UserProfile | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private processedMsgIds: Set<string> = new Set();
  public activeCall: MediaConnection | null = null;
  public localStream: MediaStream | null = null;

  private onMessageCallback?: (nrp: string, message: Message) => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onConnectionStatusCallback?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  private onIncomingCallCallback?: (call: MediaConnection, callerNrp: string, isVideo: boolean) => void;
  private onCallSignalCallback?: (peerNrp: string, action: CallAction) => void;
  private onRemoteStreamCallback?: (remoteStream: MediaStream) => void;

  private isDestroyingForRetry: boolean = false;
  private heartbeatInterval: any = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('Network online detected, checking PeerJS connection...');
        this.ensureConnected();
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          console.log('App in background (document.hidden === true), disconnecting PeerJS for Native OkHttp Service...');
          if (this.peer && !this.peer.destroyed && !this.peer.disconnected) {
            this.peer.disconnect();
          }
        } else {
          console.log('App in foreground (document.hidden === false), reconnecting PeerJS...');
          this.ensureConnected();
        }
      });

      window.addEventListener('native-wake-reconnect', () => {
        console.log('native-wake-reconnect event received from Android Native, reconnecting PeerJS...');
        this.ensureConnected();
      });
    }
  }

  public ensureConnected() {
    if (!this.myNrp) return;
    if (this.peer && !this.peer.destroyed) {
      if (this.peer.disconnected) {
        console.log('ensureConnected: calling peer.reconnect()...');
        this.onConnectionStatusCallback?.('connecting');
        this.peer.reconnect();
      }
    } else if (!this.isDestroyingForRetry) {
      console.log('ensureConnected: peer instance destroyed or null, re-initializing new Peer...');
      this.initPeerInstance();
    }
  }

  async initialize(
    nrp: string,
    profile: UserProfile,
    callbacks: {
      onMessage: (nrp: string, message: Message) => void;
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
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;

    await this.initPeerInstance();

    // Heartbeat every 10 seconds to auto-reconnect if dropped
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      if (this.peer && !this.peer.destroyed) {
        if (this.peer.disconnected) {
          console.log('Heartbeat: peer disconnected, calling peer.reconnect()...');
          this.onConnectionStatusCallback?.('connecting');
          this.peer.reconnect();
        }
      } else if (!this.isDestroyingForRetry && this.myNrp && this.myProfile) {
        console.log('Heartbeat: peer instance absent, re-initializing...');
        this.initPeerInstance();
      }
    }, 10000);
  }

  private async initPeerInstance() {
    if (this.peer && !this.peer.destroyed) {
      try {
        this.peer.destroy();
      } catch (e) {}
    }

    const peerId = formatPeerId(this.myNrp);
    this.onConnectionStatusCallback?.('connecting');

    this.peer = new Peer(peerId, {
      config: {
        iceServers: DEFAULT_ICE_SERVERS,
      },
    });

    this.peer.on('open', (id) => {
      console.log('Peer connected to signaling server with ID:', id);
      this.isDestroyingForRetry = false;
      this.onConnectionStatusCallback?.('connected');

      try {
        (window as any).AndroidBridge?.registerPeerId?.(id);
      } catch (err) {
        console.warn('AndroidBridge registerPeerId error:', err);
      }
    });

    this.peer.on('connection', (conn) => {
      if (this.myProfile) {
        this.setupConnectionHandlers(conn, this.myProfile);
      }
    });

    this.peer.on('call', (call) => {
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
        console.log('Received remote stream from incoming caller');
        if (this.onRemoteStreamCallback) {
          this.onRemoteStreamCallback(remoteStream);
        }
      });

      call.on('close', () => {
        this.cleanupCallTracks();
        if (this.onCallSignalCallback) {
          this.onCallSignalCallback(callerNrp, 'HANGUP');
        }
      });

      if (this.onIncomingCallCallback) {
        this.onIncomingCallCallback(call, callerNrp, isVideo);
      }
    });

    this.peer.on('disconnected', () => {
      console.warn('PeerJS disconnected from signaling server, attempting reconnect...');
      this.onConnectionStatusCallback?.('disconnected');
      if (this.peer && !this.peer.destroyed) {
        this.peer.reconnect();
      }
    });

    this.peer.on('error', (err: any) => {
      console.error('PeerJS error:', err.type, err);
      this.onConnectionStatusCallback?.('disconnected');

      if (err.type === 'unavailable-id') {
        console.warn('Peer ID is already registered on server. Appending random suffix and retrying in 1500ms...');
        if (!this.isDestroyingForRetry) {
          this.isDestroyingForRetry = true;
          try {
            this.peer?.destroy();
          } catch (e) {}
          this.peer = null;
          setTimeout(() => {
            this.isDestroyingForRetry = false;
            if (this.myNrp && !this.myNrp.includes('-')) {
              this.myNrp = this.myNrp + '-' + Math.random().toString(36).substring(2, 6);
            }
            this.initPeerInstance();
          }, 1500);
        }
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        console.warn('PeerJS network/server error encountered. Retrying initialization in 2000ms...');
        if (!this.isDestroyingForRetry) {
          this.isDestroyingForRetry = true;
          try {
            this.peer?.destroy();
          } catch (e) {}
          this.peer = null;
          setTimeout(() => {
            this.isDestroyingForRetry = false;
            this.initPeerInstance();
          }, 2000);
        }
      }
    });
  }

  private handleIncomingPacket = async (conn: DataConnection, data: any) => {
    try {
      const peerPeerId = conn.peer;
      const peerNrp = normalizeNrp(data?.fromNrp || peerPeerId);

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
        if (data.action === 'HANGUP') {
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
      if (this.onContactDiscoveredCallback) {
        this.onContactDiscoveredCallback({
          id: peerNrp,
          name: `Prajurit (${peerNrp})`,
          rank: 'Prajurit',
          unit: 'Satuan P2P',
          avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
          statusText: 'Terhubung P2P',
          isOnline: true,
        });
      }
    });

    conn.on('data', (data: any) => {
      this.handleIncomingPacket(conn, data);
    });

    conn.on('close', () => {
      console.log('DataConnection closed with:', peerNrp);
      this.connections.delete(peerNrp);
    });
  }

  async resetConnection() {
    console.log('Manual reset connection requested');
    this.onConnectionStatusCallback?.('connecting');
    try {
      this.peer?.destroy();
    } catch (e) {}
    this.peer = null;
    await new Promise((r) => setTimeout(r, 600));
    await this.initPeerInstance();
  }

  async probePeer(targetNrp: string): Promise<{ online: boolean }> {
    const cleanNrp = normalizeNrp(targetNrp);
    if (!this.peer || this.peer.destroyed || cleanNrp.length !== 6) {
      return { online: false };
    }

    if (this.connections.has(cleanNrp) && this.connections.get(cleanNrp)?.open) {
      return { online: true };
    }

    return new Promise((resolve) => {
      const targetPeerId = formatPeerId(cleanNrp);
      let resolved = false;

      const conn = this.peer!.connect(targetPeerId, { reliable: true });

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
    if (!this.peer || this.peer.destroyed) return undefined;
    const cleanNrp = normalizeNrp(peerNrp);
    if (this.connections.has(cleanNrp)) {
      const existing = this.connections.get(cleanNrp)!;
      if (existing.open) return existing;
    }

    const peerId = formatPeerId(cleanNrp);
    const conn = this.peer.connect(peerId, { reliable: true });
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
    }
  }

  async sendMessage(peerNrp: string, text: string, msgType: string = 'text', extra: any = {}, myProfile: UserProfile): Promise<Message> {
    const cleanNrp = normalizeNrp(peerNrp);
    let conn = this.connections.get(cleanNrp);
    if (!conn) {
      conn = await this.connectToPeer(cleanNrp, myProfile);
    }

    if (!conn) {
      throw new Error(`Gagal terhubung ke peer NRP ${cleanNrp}`);
    }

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

    conn.send(packet);

    return {
      id: msgId,
      chatId: cleanNrp,
      senderId: 'ME',
      senderName: 'Saya',
      text, // Plaintext stored locally for sender view
      timestamp,
      type: msgType as any,
      status: 'delivered' as const,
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
    if (!this.peer || this.peer.destroyed) return null;
    this.localStream = stream;
    const cleanNrp = normalizeNrp(peerNrp);
    const peerId = formatPeerId(cleanNrp);
    const call = this.peer.call(peerId, stream, {
      metadata: {
        type,
        callerNrp: this.myNrp,
        callerName: this.myProfile?.name,
      },
    });

    this.activeCall = call;

    call.on('stream', (remoteStream) => {
      console.log('Received remote stream from receiver');
      if (this.onRemoteStreamCallback) {
        this.onRemoteStreamCallback(remoteStream);
      }
    });

    call.on('close', () => {
      this.cleanupCallTracks();
      if (this.onCallSignalCallback) {
        this.onCallSignalCallback(cleanNrp, 'HANGUP');
      }
    });

    return call;
  }

  answerIncomingCall(stream: MediaStream) {
    this.localStream = stream;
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
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    if (this.activeCall) {
      try {
        this.activeCall.close();
      } catch (e) {}
      this.activeCall = null;
    }
  }

  disconnect() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.cleanupCallTracks();
    this.peer?.destroy();
    this.peer = null;
    this.connections.clear();
  }
}

export const p2pManager = new P2PManager();
