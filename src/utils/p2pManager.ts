import Peer, { DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallRecord, Chat } from '../types';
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
  private keyPair: KeyPairData | null = null;
  private connections: Map<string, DataConnection> = new Map();
  private sharedKeys: Map<string, CryptoKey> = new Map();
  private peerPublicKeys: Map<string, JsonWebKey> = new Map();
  private activeCall: MediaConnection | null = null;

  private onMessageCallback?: (nrp: string, message: Message) => void;
  private onContactDiscoveredCallback?: (profile: UserProfile) => void;
  private onConnectionStatusCallback?: (status: 'connected' | 'connecting' | 'disconnected') => void;
  private onIncomingCallCallback?: (call: MediaConnection, callerNrp: string) => void;

  constructor() {}

  async initialize(
    nrp: string,
    profile: UserProfile,
    callbacks: {
      onMessage: (nrp: string, message: Message) => void;
      onContactDiscovered: (profile: UserProfile) => void;
      onConnectionStatus: (status: 'connected' | 'connecting' | 'disconnected') => void;
      onIncomingCall: (call: MediaConnection, callerNrp: string) => void;
    }
  ) {
    this.myNrp = nrp;
    this.onMessageCallback = callbacks.onMessage;
    this.onContactDiscoveredCallback = callbacks.onContactDiscovered;
    this.onConnectionStatusCallback = callbacks.onConnectionStatus;
    this.onIncomingCallCallback = callbacks.onIncomingCall;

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
      if (this.onIncomingCallCallback) {
        this.onIncomingCallCallback(call, callerNrp);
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
        } else if (data.type === 'ENCRYPTED_MESSAGE') {
          const sharedKey = this.sharedKeys.get(peerNrp);
          if (sharedKey) {
            const decryptedText = await decryptMessage(sharedKey, data.ciphertext, data.iv);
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
              duration: data.duration,
            };
            if (this.onMessageCallback) {
              this.onMessageCallback(peerNrp, msg);
            }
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

  async sendMessage(peerNrp: string, text: string, msgType: string = 'text', extra: any = {}, myProfile: UserProfile) {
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
      // If handshake hasn't completed, send a connection ping or wait
      await new Promise((r) => setTimeout(r, 1000));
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
        duration: extra.duration,
      });
    } else {
      // Fallback unencrypted if key not derived yet
      conn.send({
        type: 'ENCRYPTED_MESSAGE',
        id: msgId,
        senderName: myProfile.name,
        ciphertext: btoa(text),
        iv: btoa('dummyiv12345'),
        msgType,
        timestamp,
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
      duration: extra.duration,
    };
  }

  startCall(peerNrp: string, stream: MediaStream, type: 'voice' | 'video'): MediaConnection | null {
    if (!this.peer) return null;
    const peerId = `wau-nrp-${peerNrp}`;
    const call = this.peer.call(peerId, stream);
    this.activeCall = call;
    return call;
  }

  disconnect() {
    this.peer?.destroy();
    this.peer = null;
    this.connections.clear();
    this.sharedKeys.clear();
  }
}

export const p2pManager = new P2PManager();
