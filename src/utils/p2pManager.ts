import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallAction } from '../types';
import {
  generateECDHKeyPair,
  importPeerPublicKey,
  deriveSharedAESKey,
  encryptMessage,
  decryptMessage,
  KeyPairData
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

export function normalizeNrp(nrp: string): string {
  return (nrp || '').replace(/\D/g, '');
}

export function formatPeerId(nrp: string): string {
  const clean = normalizeNrp(nrp);
  return `wau-nrp-${clean}`;
}

export class P2PManager {
  private peer: Peer | null = null;
  private myNrp: string = '';
  private myProfile: UserProfile | null = null;
  private keyPair: KeyPairData | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private sharedKeys: Map<string, CryptoKey> = new Map();
  private peerPublicKeys: Map<string, JsonWebKey> = new Map();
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

    // Generate ECDH Key Pair for AES-256-GCM
    if (!this.keyPair) {
      this.keyPair = await generateECDHKeyPair();
    }

    await this.initPeerInstance();

    // Heartbeat every 10 seconds to auto-reconnect if dropped (only when app is in foreground)
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        // Allow Native OkHttp Service to listen for incoming signals while in background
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

      // Native Android Bridge registration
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
      const callerPeerId = call.peer; // e.g. wau-nrp-531042
      const callerNrp = callerPeerId.replace('wau-nrp-', '');
      this.activeCall = call;
      const isVideo = call.metadata?.type === 'video';
      const callerName = call.metadata?.callerName || `Prajurit (${callerNrp})`;

      // Trigger Android native layer immediately to wake up lock screen & display full-screen call UI
      try {
        (window as any).AndroidBridge?.onIncomingCall?.(callerName, callerNrp);
      } catch (err) {
        console.warn('AndroidBridge invocation error:', err);
      }

      // Setup stream listener on incoming call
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

      // Anti-stuck: if ID is taken (e.g. after reload/restart), destroy and append a random suffix to guarantee uniqueness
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
            // Append random 4-char suffix to avoid collision on public server
            if (this.myNrp && !this.myNrp.includes('-')) {
              this.myNrp = this.myNrp + '-' + Math.random().toString(36).substring(2, 6);
            }
            this.initPeerInstance();
          }, 1500);
        }
      }
    });
  }

  private setupConnectionHandlers(conn: DataConnection, myProfile: UserProfile) {
    const peerPeerId = conn.peer;
    const peerNrp = peerPeerId.replace('wau-nrp-', '');

    this.connections.set(peerNrp, conn);

    conn.on('open', async () => {
      console.log('DataConnection open with:', peerNrp);
      // Send Handshake with public ECDH key and unique keyId session timestamp
      if (this.keyPair) {
        const keyId = 'k-' + Date.now();
        conn.send({
          type: 'HANDSHAKE',
          nrp: this.myNrp,
          name: myProfile.name,
          unit: myProfile.unit,
          rank: myProfile.rank,
          avatar: myProfile.avatar,
          publicKey: this.keyPair.exportedPublicKey,
          keyId,
        });
      }
    });

    conn.on('data', async (data: any) => {
      try {
        if (data.type === 'HANDSHAKE') {
          console.log('Received HANDSHAKE from:', data.nrp, 'keyId:', data.keyId);
          const peerPubKey = await importPeerPublicKey(data.publicKey);
          this.peerPublicKeys.set(data.nrp, data.publicKey);

          if (this.keyPair) {
            const sharedKey = await deriveSharedAESKey(this.keyPair.privateKey, peerPubKey);
            this.sharedKeys.set(data.nrp, sharedKey);
            if (data.keyId) {
              // Store session keyId mapping if needed
              sessionStorage.setItem(`wau_key_${data.nrp}`, data.keyId);
            }
          }

          if (this.onContactDiscoveredCallback) {
            this.onContactDiscoveredCallback({
              id: data.nrp,
              name: data.name,
              rank: data.rank || 'Prajurit',
              unit: data.unit,
              avatar: data.avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
              statusText: 'Terhubung P2P',
              isOnline: true,
            });
          }
        } else if (data.type === 'REQUEST_KEY_SYNC') {
          console.log('Received REQUEST_KEY_SYNC from:', peerNrp, 'Re-sending HANDSHAKE...');
          if (this.keyPair && this.myProfile) {
            conn.send({
              type: 'HANDSHAKE',
              nrp: this.myNrp,
              name: this.myProfile.name,
              unit: this.myProfile.unit,
              rank: this.myProfile.rank,
              avatar: this.myProfile.avatar,
              publicKey: this.keyPair.exportedPublicKey,
              keyId: 'k-' + Date.now(),
            });
          }
        } else if (data.type === 'CALL_SIGNAL') {
          console.log('Received CALL_SIGNAL:', data.action, 'from:', peerNrp);
          if (data.action === 'HANGUP') {
            this.cleanupCallTracks();
          }
          if (this.onCallSignalCallback) {
            this.onCallSignalCallback(peerNrp, data.action);
          }
        } else if (data.type === 'ENCRYPTED_MESSAGE') {
          const sharedKey = this.sharedKeys.get(peerNrp);
          let decryptedText = '';
          let decryptionSuccess = false;

          if (sharedKey && data.ciphertext && data.iv) {
            try {
              decryptedText = await decryptMessage(sharedKey, data.ciphertext, data.iv);
              decryptionSuccess = true;
            } catch (err) {
              console.warn('Decryption failed with current sharedKey, requesting key sync...');
              conn.send({ type: 'REQUEST_KEY_SYNC' });
            }
          }

          if (!decryptionSuccess) {
            decryptedText = '🔒 Menunggu sinkronisasi kunci enkripsi...';
          }

          const msg: Message = {
            id: data.id || 'm-' + Date.now(),
            chatId: peerNrp,
            senderId: peerNrp,
            senderName: data.senderName || peerNrp,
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

          if (this.onMessageCallback) {
            this.onMessageCallback(peerNrp, msg);
          }
        }
      } catch (e) {
        console.error('Failed to handle incoming P2P data:', e);
      }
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

    // If we already have an open connection with peer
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
        callerNrp: this.myNrp,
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

    // Ensure shared key exists or wait briefly
    let sharedKey = this.sharedKeys.get(cleanNrp);
    if (!sharedKey && this.keyPair) {
      await new Promise((r) => setTimeout(r, 600));
      sharedKey = this.sharedKeys.get(cleanNrp);
    }

    const msgId = 'm-' + Date.now();
    const timestamp = Date.now();

    if (sharedKey) {
      const encrypted = await encryptMessage(sharedKey, text);
      conn.send({
        type: 'ENCRYPTED_MESSAGE',
        id: msgId,
        senderName: myProfile.name,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        msgType,
        timestamp,
        mediaUrl: extra.mediaUrl,
        fileName: extra.fileName,
        fileSize: extra.fileSize,
        mimeType: extra.mimeType,
        duration: extra.duration,
        location: extra.location,
        contact: extra.contact,
      });
    } else {
      // Direct base64 if key exchange still in progress
      conn.send({
        type: 'ENCRYPTED_MESSAGE',
        id: msgId,
        senderName: myProfile.name,
        ciphertext: btoa(text),
        iv: btoa('123456789012'),
        msgType,
        timestamp,
        mediaUrl: extra.mediaUrl,
        fileName: extra.fileName,
        fileSize: extra.fileSize,
        mimeType: extra.mimeType,
        duration: extra.duration,
        location: extra.location,
        contact: extra.contact,
      });
    }

    return {
      id: msgId,
      chatId: cleanNrp,
      senderId: 'ME',
      senderName: 'Saya',
      text,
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
    this.sharedKeys.clear();
  }
}

export const p2pManager = new P2PManager();
