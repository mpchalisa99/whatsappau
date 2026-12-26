import {
  Room,
  RoomEvent,
  Track,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  LocalTrackPublication,
  LocalVideoTrack,
  Participant,
} from 'livekit-client';
import { normalizeNrp } from './crypto';

/**
 * Konfigurasi LiveKit Cloud.
 * CATATAN KEAMANAN: Untuk rilis produksi penuh, pembuatan token JWT (AccessToken)
 * sebaiknya dipindahkan ke server backend agar API Secret tidak tertanam di bundle client.
 * Helper Web Crypto API HS256 di bawah ini dibuat khusus agar prototipe APK internal
 * dapat langsung berjalan tanpa server tambahan.
 */
export const LIVEKIT_URL =
  import.meta.env.VITE_LIVEKIT_URL || 'wss://zoom-diskomlek-1fm77w0s.livekit.cloud';
const LIVEKIT_API_KEY = import.meta.env.VITE_LIVEKIT_API_KEY || 'APIH6DvwubQHEZJ';
const LIVEKIT_API_SECRET =
  import.meta.env.VITE_LIVEKIT_API_SECRET || 'zQVE8zm7R2AoGwMryMYqs9AbD8fIGxEV4HYYMFT9NGX';

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeJson(obj: Record<string, any>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return base64UrlEncodeBytes(bytes);
}

/**
 * Generate a LiveKit AccessToken JWT (HS256) in the browser/WebView using Web Crypto API.
 */
export async function generateLiveKitToken(
  roomName: string,
  identity: string,
  participantName?: string,
  ttlSeconds: number = 3600
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'HS256',
    typ: 'JWT',
  };
  const payload = {
    iss: LIVEKIT_API_KEY,
    sub: identity,
    name: participantName || identity,
    nbf: nowSec - 10,
    exp: nowSec + ttlSeconds,
    jti: `${identity}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    video: {
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  };

  const encodedHeader = base64UrlEncodeJson(header);
  const encodedPayload = base64UrlEncodeJson(payload);
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const keyBytes = new TextEncoder().encode(LIVEKIT_API_SECRET);
  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signatureBuffer = await window.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const encodedSignature = base64UrlEncodeBytes(new Uint8Array(signatureBuffer));
  return `${signingInput}.${encodedSignature}`;
}

export interface LiveKitCallbacks {
  onConnected?: (roomName: string) => void;
  onDisconnected?: () => void;
  onLocalStream?: (stream: MediaStream | null) => void;
  onRemoteStream?: (identity: string, stream: MediaStream) => void;
  onRemoteStreamsChanged?: (streams: Record<string, MediaStream>) => void;
  onParticipantLeft?: (identity: string) => void;
  onError?: (err: unknown) => void;
}

class LiveKitManager {
  private room: Room | null = null;
  private currentRoomName: string = '';
  private callbacks: LiveKitCallbacks = {};
  private remoteAudioElements: Map<string, HTMLMediaElement> = new Map();
  private remoteStreams: Map<string, MediaStream> = new Map();
  public localStream: MediaStream | null = null;
  public isConnected: boolean = false;
  private isConnecting: boolean = false;
  private desiredMicEnabled: boolean = true;
  private desiredCameraEnabled: boolean = false;
  private currentFacingMode: 'user' | 'environment' = 'user';
  private connectEpoch: number = 0;

  public getCurrentRoomName(): string {
    return this.currentRoomName;
  }

  public isActive(): boolean {
    return Boolean(this.room || this.isConnecting);
  }

  public isMicrophoneEnabled(): boolean {
    if (this.room?.localParticipant) {
      return this.room.localParticipant.isMicrophoneEnabled;
    }
    return this.desiredMicEnabled;
  }

  public isCameraEnabled(): boolean {
    if (this.room?.localParticipant) {
      return this.room.localParticipant.isCameraEnabled;
    }
    return this.desiredCameraEnabled;
  }

  public getRemoteStreamsRecord(): Record<string, MediaStream> {
    const out: Record<string, MediaStream> = {};
    this.remoteStreams.forEach((stream, id) => {
      out[id] = stream;
    });
    return out;
  }

  private getParticipantKey(participant: Participant): string {
    const raw = participant?.identity || '';
    return normalizeNrp(raw) || raw;
  }

  private ensureAudioElement(trackKey: string, track: RemoteTrack): void {
    try {
      let existing = this.remoteAudioElements.get(trackKey);
      if (!existing) {
        const el = track.attach() as HTMLMediaElement;
        el.setAttribute('data-waau-livekit-audio', trackKey);
        el.setAttribute('autoplay', '');
        el.setAttribute('playsinline', '');
        (el as HTMLAudioElement).volume = 1.0;
        el.muted = false;
        el.style.display = 'none';
        document.body.appendChild(el);
        this.remoteAudioElements.set(trackKey, el);
        existing = el;
      } else {
        track.attach(existing);
        existing.muted = false;
        (existing as HTMLAudioElement).volume = 1.0;
      }
      existing.play().catch(() => {});
    } catch (err) {
      console.warn('LiveKit audio attach warning:', err);
    }
  }

  private removeAudioElement(trackKey: string): void {
    const el = this.remoteAudioElements.get(trackKey);
    if (!el) return;
    try {
      el.pause();
      el.srcObject = null;
      el.remove();
    } catch {}
    this.remoteAudioElements.delete(trackKey);
  }

  private clearAllAudioElements(): void {
    this.remoteAudioElements.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {}
    });
    this.remoteAudioElements.clear();
  }

  private rebuildLocalStream(): void {
    const room = this.room;
    if (!room) {
      this.localStream = null;
      this.callbacks.onLocalStream?.(null);
      return;
    }
    const tracks: MediaStreamTrack[] = [];
    room.localParticipant.trackPublications.forEach((pub: LocalTrackPublication) => {
      if (pub.track && pub.track.mediaStreamTrack && pub.track.mediaStreamTrack.readyState !== 'ended') {
        tracks.push(pub.track.mediaStreamTrack);
      }
    });
    this.localStream = tracks.length > 0 ? new MediaStream(tracks) : null;
    this.callbacks.onLocalStream?.(this.localStream);
  }

  private handleRemoteTrackAdded(
    track: RemoteTrack,
    publication: RemoteTrackPublication,
    participant: RemoteParticipant
  ): void {
    const peerKey = this.getParticipantKey(participant);
    if (!peerKey || !track.mediaStreamTrack) return;

    if (track.kind === Track.Kind.Audio) {
      const audioKey = `${peerKey}_${publication.trackSid || track.sid || 'audio'}`;
      this.ensureAudioElement(audioKey, track);
    }

    let stream = this.remoteStreams.get(peerKey);
    if (!stream) {
      stream = new MediaStream();
      this.remoteStreams.set(peerKey, stream);
    }
    const exists = stream.getTracks().some((t) => t.id === track.mediaStreamTrack.id);
    if (!exists) {
      stream.addTrack(track.mediaStreamTrack);
    }

    // Clone stream reference slightly? Keep same MediaStream object and emit new record so React updates
    this.callbacks.onRemoteStream?.(peerKey, stream);
    this.callbacks.onRemoteStreamsChanged?.(this.getRemoteStreamsRecord());
  }

  private handleRemoteTrackRemoved(
    track: RemoteTrack,
    publication: RemoteTrackPublication,
    participant: RemoteParticipant
  ): void {
    const peerKey = this.getParticipantKey(participant);
    if (track.kind === Track.Kind.Audio) {
      const audioKey = `${peerKey}_${publication.trackSid || track.sid || 'audio'}`;
      this.removeAudioElement(audioKey);
    }

    const stream = this.remoteStreams.get(peerKey);
    if (stream && track.mediaStreamTrack) {
      try {
        stream.removeTrack(track.mediaStreamTrack);
      } catch {}
      if (stream.getTracks().length === 0) {
        this.remoteStreams.delete(peerKey);
      }
    }
    this.callbacks.onRemoteStreamsChanged?.(this.getRemoteStreamsRecord());
  }

  public async connectToRoom(opts: {
    roomName: string;
    identity: string;
    participantName?: string;
    isVideo: boolean;
    callbacks?: LiveKitCallbacks;
  }): Promise<boolean> {
    const myEpoch = ++this.connectEpoch;
    const cleanRoom = opts.roomName.trim();
    const cleanIdentity = normalizeNrp(opts.identity) || opts.identity.trim();
    if (!cleanRoom || !cleanIdentity) return false;

    // Avoid duplicate connect if already connected to the exact same room
    if (this.room && this.currentRoomName === cleanRoom && (this.isConnected || this.isConnecting)) {
      this.callbacks = opts.callbacks || this.callbacks;
      if (this.isConnected) {
        this.callbacks.onConnected?.(cleanRoom);
      }
      return true;
    }

    await this.disconnectInternal(false);
    if (this.connectEpoch !== myEpoch) return false;

    this.callbacks = opts.callbacks || {};
    this.currentRoomName = cleanRoom;
    this.isConnecting = true;
    this.isConnected = false;
    this.desiredMicEnabled = true;
    this.desiredCameraEnabled = opts.isVideo;
    this.currentFacingMode = 'user';

    try {
      const token = await generateLiveKitToken(cleanRoom, cleanIdentity, opts.participantName);
      if (this.connectEpoch !== myEpoch) return false;

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        videoCaptureDefaults: {
          facingMode: 'user',
        },
      });
      this.room = room;

      room.on(RoomEvent.Connected, () => {
        if (this.connectEpoch !== myEpoch) return;
        this.isConnected = true;
        this.isConnecting = false;
        this.callbacks.onConnected?.(cleanRoom);
        try {
          room.startAudio().catch(() => {});
        } catch {}
      });

      room.on(
        RoomEvent.TrackSubscribed,
        (
          track: RemoteTrack,
          publication: RemoteTrackPublication,
          participant: RemoteParticipant
        ) => {
          if (this.connectEpoch !== myEpoch) return;
          this.handleRemoteTrackAdded(track, publication, participant);
        }
      );

      room.on(
        RoomEvent.TrackUnsubscribed,
        (
          track: RemoteTrack,
          publication: RemoteTrackPublication,
          participant: RemoteParticipant
        ) => {
          if (this.connectEpoch !== myEpoch) return;
          this.handleRemoteTrackRemoved(track, publication, participant);
        }
      );

      room.on(RoomEvent.LocalTrackPublished, () => {
        if (this.connectEpoch !== myEpoch) return;
        this.rebuildLocalStream();
      });

      room.on(RoomEvent.LocalTrackUnpublished, () => {
        if (this.connectEpoch !== myEpoch) return;
        this.rebuildLocalStream();
      });

      room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
        if (this.connectEpoch !== myEpoch) return;
        const peerKey = this.getParticipantKey(participant);
        Array.from(this.remoteAudioElements.keys())
          .filter((k) => k.startsWith(`${peerKey}_`))
          .forEach((k) => this.removeAudioElement(k));
        this.remoteStreams.delete(peerKey);
        this.callbacks.onRemoteStreamsChanged?.(this.getRemoteStreamsRecord());
        this.callbacks.onParticipantLeft?.(peerKey);
      });

      room.on(RoomEvent.Disconnected, () => {
        if (this.connectEpoch !== myEpoch) return;
        this.isConnected = false;
        this.isConnecting = false;
        this.clearAllAudioElements();
        this.remoteStreams.clear();
        this.localStream = null;
        this.currentRoomName = '';
        this.room = null;
        this.callbacks.onRemoteStreamsChanged?.({});
        this.callbacks.onLocalStream?.(null);
        this.callbacks.onDisconnected?.();
      });

      await room.connect(LIVEKIT_URL, token);
      if (this.connectEpoch !== myEpoch) {
        try {
          await room.disconnect();
        } catch {}
        return false;
      }

      // Immediately enable microphone (and camera for video calls)
      try {
        await room.localParticipant.setMicrophoneEnabled(this.desiredMicEnabled);
      } catch (micErr) {
        console.warn('LiveKit microphone enable warning:', micErr);
      }
      if (this.desiredCameraEnabled) {
        try {
          await room.localParticipant.setCameraEnabled(true);
        } catch (camErr) {
          console.warn('LiveKit camera enable warning:', camErr);
        }
      }

      this.rebuildLocalStream();

      // Sync any remote tracks that were already subscribed before connect resolved
      room.remoteParticipants.forEach((participant) => {
        participant.trackPublications.forEach((pub) => {
          if (pub.isSubscribed && pub.track) {
            this.handleRemoteTrackAdded(pub.track as RemoteTrack, pub, participant);
          }
        });
      });

      return true;
    } catch (err) {
      if (this.connectEpoch === myEpoch) {
        this.isConnected = false;
        this.isConnecting = false;
        console.error('LiveKit connectToRoom error:', err);
        this.callbacks.onError?.(err);
      }
      return false;
    }
  }

  public async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    this.desiredMicEnabled = enabled;
    if (!this.room) return;
    try {
      await this.room.localParticipant.setMicrophoneEnabled(enabled);
      this.rebuildLocalStream();
    } catch (err) {
      console.warn('LiveKit setMicrophoneEnabled error:', err);
    }
  }

  public async setCameraEnabled(enabled: boolean): Promise<MediaStream | null> {
    this.desiredCameraEnabled = enabled;
    if (!this.room) return this.localStream;
    try {
      await this.room.localParticipant.setCameraEnabled(enabled);
      this.rebuildLocalStream();
    } catch (err) {
      console.warn('LiveKit setCameraEnabled error:', err);
    }
    return this.localStream;
  }

  public async switchCamera(targetFacing: 'user' | 'environment'): Promise<MediaStream | null> {
    this.currentFacingMode = targetFacing;
    if (!this.room) return this.localStream;
    try {
      const camPub = this.room.localParticipant.getTrackPublication(Track.Source.Camera);
      const localVideoTrack = camPub?.videoTrack as LocalVideoTrack | undefined;
      if (localVideoTrack) {
        await localVideoTrack.restartTrack({ facingMode: targetFacing });
        this.rebuildLocalStream();
      } else {
        await this.room.localParticipant.setCameraEnabled(true, { facingMode: targetFacing });
        this.rebuildLocalStream();
      }
    } catch (err) {
      console.warn('LiveKit switchCamera error:', err);
    }
    return this.localStream;
  }

  public resumeAudioPlayback(): void {
    try {
      this.room?.startAudio().catch(() => {});
    } catch {}
    this.remoteAudioElements.forEach((el) => {
      try {
        el.muted = false;
        (el as HTMLAudioElement).volume = 1.0;
        el.play().catch(() => {});
      } catch {}
    });
  }

  private async disconnectInternal(emitCallback: boolean): Promise<void> {
    const roomToClose = this.room;
    this.room = null;
    this.currentRoomName = '';
    this.isConnected = false;
    this.isConnecting = false;
    this.clearAllAudioElements();
    this.remoteStreams.clear();
    this.localStream = null;
    if (roomToClose) {
      try {
        roomToClose.localParticipant.trackPublications.forEach((pub) => {
          try {
            pub.track?.stop();
          } catch {}
        });
      } catch {}
      try {
        roomToClose.removeAllListeners();
        await roomToClose.disconnect();
      } catch {}
    }
    if (emitCallback) {
      this.callbacks.onRemoteStreamsChanged?.({});
      this.callbacks.onLocalStream?.(null);
      this.callbacks.onDisconnected?.();
    }
  }

  public async disconnect(): Promise<void> {
    this.connectEpoch++;
    await this.disconnectInternal(false);
  }
}

export const livekitManager = new LiveKitManager();
