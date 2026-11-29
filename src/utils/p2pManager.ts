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

  constructor() {}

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
    this.myNrp = nrp;
    this.myProfile = profile;
    this.onMessageCallback = callbacks.onMessage;
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;
    this.onCallSignalCallback = callbacks.onCallSignal;
    this.onRemoteStreamCallback = callbacks.onRemoteStream;

    // Generate ECDH Key Pair
    this.keyPair = await generateECDHKeyPair();

    const peerId = `wau-nrp-${nrp}`;
    callbacks.onConnectionStatus('connecting');

    this.peer = new Peer(peerId, {
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      },
    });

    this.peer.on('open', (id) => {
      console.log('Peer connected to signaling server with ID:', id);
      callbacks.onConnectionStatus('connected');
    });

    this.peer.on('connection', (conn) => {
      this.setupConnectionHandlers(conn, profile);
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
      callbacks.onConnectionStatus('disconnected');
      this.peer?.reconnect();
    });

    this.peer.on('error', (err) => {
      console.error('PeerJS error:', err);
      callbacks.onConnectionStatus('disconnected');
    });
  }

  private setupConnectionHandlers(conn: DataConnection, myProfile: UserProfile) {
    const peerPeerId = conn.peer;
    const peerNrp = peerPeerId.replace('wau-nrp-', '');

    this.connections.set(peerNrp, conn);

    conn.on('open', async () => {
      console.log('DataConnection open with:', peerNrp);
      // Send Handshake
      if (this.keyPair) {
        conn.send({
          type: 'HANDSHAKE',
          nrp: this.myNrp,
          name: myProfile.name,
          unit: myProfile.unit,
          rank: myProfile.rank,
          avatar: myProfile.avatar,
          publicKey: this.keyPair.exportedPublicKey,
        });
      }
    });

    conn.on('data', async (data: any) => {
      try {
        if (data.type === 'HANDSHAKE') {
          console.log('Received HANDSHAKE from:', data.nrp);
          const peerPubKey = await importPeerPublicKey(data.publicKey);
          this.peerPublicKeys.set(data.nrp, data.publicKey);

          if (this.keyPair) {
            const sharedKey = await deriveSharedAESKey(this.keyPair.privateKey, peerPubKey);
            this.sharedKeys.set(data.nrp, sharedKey);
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
          let decryptedText = data.text || '';
          if (sharedKey && data.ciphertext && data.iv) {
            decryptedText = await decryptMessage(sharedKey, data.ciphertext, data.iv);
          } else if (data.ciphertext) {
            decryptedText = atob(data.ciphertext);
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

  async connectToPeer(peerNrp: string, myProfile: UserProfile): Promise<DataConnection | undefined> {
    if (!this.peer) return undefined;
    if (this.connections.has(peerNrp)) return this.connections.get(peerNrp)!;

    const peerId = `wau-nrp-${peerNrp}`;
    const conn = this.peer.connect(peerId);
    this.setupConnectionHandlers(conn, myProfile);
    return conn;
  }

  async sendCallSignal(peerNrp: string, action: CallAction) {
    let conn = this.connections.get(peerNrp);
    if (!conn && this.myProfile) {
      conn = await this.connectToPeer(peerNrp, this.myProfile);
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
    let conn = this.connections.get(peerNrp);
    if (!conn) {
      conn = await this.connectToPeer(peerNrp, myProfile);
    }

    if (!conn) {
      throw new Error(`Gagal terhubung ke peer NRP ${peerNrp}`);
    }

    // Ensure shared key exists or wait briefly
    let sharedKey = this.sharedKeys.get(peerNrp);
    if (!sharedKey && this.keyPair) {
      await new Promise((r) => setTimeout(r, 600));
      sharedKey = this.sharedKeys.get(peerNrp);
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
      chatId: peerNrp,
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
    if (!this.peer) return null;
    this.localStream = stream;
    const peerId = `wau-nrp-${peerNrp}`;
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
        this.onCallSignalCallback(peerNrp, 'HANGUP');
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
    // Send hangup signal first via DataConnection
    this.sendCallSignal(peerNrp, 'HANGUP');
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
    this.cleanupCallTracks();
    this.peer?.destroy();
    this.peer = null;
    this.connections.clear();
    this.sharedKeys.clear();
  }
}

export const p2pManager = new P2PManager();
