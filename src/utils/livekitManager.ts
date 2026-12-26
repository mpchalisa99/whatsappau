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

export function formatLiveKitError(err: unknown): string {
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name ? err.name + ': ' : ''}${err.message}`
        : String(err ?? 'Unknown error');
  const lower = raw.toLowerCase();

  if (
    lower.includes('invalid token') ||
    lower.includes('token') && (lower.includes('invalid') || lower.includes('expired') || lower.includes('malformed') || lower.includes('format')) ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('jwt') ||
    lower.includes('signature') ||
    lower.includes('nbf')
  ) {
    return 'Gagal: Token invalid';
  }
  if (
    lower.includes('notallowederror') ||
    lower.includes('permissiondeniederror') ||
    lower.includes('permission denied') ||
    lower.includes('permission dismissed') ||
    lower.includes('izin mic')
  ) {
    return 'Gagal: Izin mic ditolak';
  }
  if (
    lower.includes('notfounderror') ||
    lower.includes('devicesnotfounderror') ||
    lower.includes('device not found')
  ) {
    return 'Gagal: Mic tidak ditemukan';
  }
  if (
    lower.includes('invalid url') ||
    lower.includes('err_invalid_url') ||
    lower.includes('failed to construct \'websocket\'') ||
    lower.includes('url salah')
  ) {
    return 'Gagal: URL salah';
  }
  if (lower.includes('crypto') && lower.includes('tersedia')) {
    return 'Gagal: Crypto tidak tersedia';
  }
  if (lower.includes('timeout 10 detik') || lower.includes('timed out') || lower.includes('timeout')) {
    return `Gagal: Timeout 10 detik (${raw.replace(/\s+/g, ' ').trim().slice(0, 60)})`;
  }
  if (
    lower.includes('network') ||
    lower.includes('failed to fetch') ||
    lower.includes('could not establish') ||
    lower.includes('connection error') ||
    lower.includes('econn') ||
    lower.includes('websocket') ||
    lower.includes('offline')
  ) {
    return `Gagal: Jaringan (${raw.replace(/\s+/g, ' ').trim().slice(0, 60)})`;
  }

  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Gagal: Koneksi gagal';
  if (cleaned.startsWith('Gagal:')) return cleaned.slice(0, 96);
  return `Gagal: ${cleaned.slice(0, 88)}`;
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
  const cleanRoom = (roomName || '').trim();
  const cleanIdentity = (identity || '').trim();
  if (!cleanRoom) {
    throw new Error('Room name (callId) kosong');
  }
  if (!cleanIdentity) {
    throw new Error('Identitas perangkat (NRP) kosong');
  }
  if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    throw new Error('Token invalid: kredensial API kosong');
  }
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Web Crypto API tidak tersedia');
  }

  const safeTtl = Math.max(3600, Number.isFinite(ttlSeconds) ? Math.floor(ttlSeconds) : 3600);
  const nowSec = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'HS256',
    typ: 'JWT',
  };
  const payload = {
    iss: LIVEKIT_API_KEY,
    sub: cleanIdentity,
    name: (participantName || cleanIdentity).trim(),
    nbf: nowSec - 60,
    exp: nowSec + safeTtl,
    jti: `${cleanIdentity}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    video: {
      roomJoin: true,
      room: cleanRoom,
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
  onStatus?: (status: string) => void;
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
      const playPromise = existing.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((playErr) => {
          console.warn('LiveKit remote audio play blocked:', playErr);
        });
      }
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
    const cleanRoom = (opts.roomName || '').trim();
    const cleanIdentity = (normalizeNrp(opts.identity) || opts.identity || '').trim();
    if (!cleanRoom || !cleanIdentity) {
      const msg = !cleanRoom ? 'Gagal: Room callId kosong' : 'Gagal: NRP perangkat kosong';
      opts.callbacks?.onError?.(msg);
      return false;
    }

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

    const emitStatus = (msg: string) => {
      try {
        this.callbacks.onStatus?.(msg);
      } catch {}
    };

    try {
      // 1. Request microphone permission BEFORE connecting to LiveKit
      emitStatus('Meminta izin mikrofon...');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Izin mic tidak didukung di perangkat/WebView ini');
      }
      let probeStream: MediaStream | null = null;
      try {
        probeStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: opts.isVideo ? { facingMode: 'user' } : false,
        });
      } catch (permErr) {
        // Fallback: if video camera failed on video call, still check mic alone
        if (opts.isVideo) {
          emitStatus('Kamera gagal, meminta izin mikrofon saja...');
          probeStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } else {
          throw permErr;
        }
      } finally {
        // Immediately release probe tracks so LiveKit can acquire hardware cleanly without locking mic
        if (probeStream) {
          probeStream.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch {}
          });
          probeStream = null;
        }
      }
      if (this.connectEpoch !== myEpoch) return false;

      // 2. Generate LiveKit JWT AccessToken
      emitStatus('Mengambil token LiveKit...');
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

      // 3. Connect to LiveKit Cloud with a strict 10-second timeout
      emitStatus('Konek ke LiveKit...');
      let connectTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          connectTimeoutHandle = setTimeout(() => {
            reject(new Error('Timeout 10 detik: LiveKit tidak merespons'));
          }, 10000);
        });
        await Promise.race([room.connect(LIVEKIT_URL, token), timeoutPromise]);
      } catch (connectErr) {
        if (this.connectEpoch === myEpoch) {
          this.isConnected = false;
          this.isConnecting = false;
          const formatted = formatLiveKitError(connectErr);
          console.error('LiveKit room.connect failed:', formatted, connectErr);
          emitStatus(formatted);
          this.callbacks.onError?.(formatted);
        }
        try {
          room.removeAllListeners();
          await room.disconnect();
        } catch {}
        if (this.room === room) {
          this.room = null;
          this.currentRoomName = '';
        }
        return false;
      } finally {
        if (connectTimeoutHandle !== null) {
          clearTimeout(connectTimeoutHandle);
          connectTimeoutHandle = null;
        }
      }

      if (this.connectEpoch !== myEpoch) {
        try {
          await room.disconnect();
        } catch {}
        return false;
      }

      // Guard: ensure Connected callback ran even if room.connect resolved synchronously
      if (!this.isConnected && room.state === 'connected') {
        this.isConnected = true;
        this.isConnecting = false;
        this.callbacks.onConnected?.(cleanRoom);
        try {
          room.startAudio().catch(() => {});
        } catch {}
      }

      // Immediately enable microphone (and camera for video calls)
      emitStatus('Mengaktifkan mikrofon...');
      try {
        await room.localParticipant.setMicrophoneEnabled(this.desiredMicEnabled);
      } catch (micErr) {
        console.warn('LiveKit microphone enable warning:', micErr);
        const micMsg = formatLiveKitError(micErr);
        if (micMsg.includes('Izin mic') || micMsg.includes('Mic tidak ditemukan')) {
          this.callbacks.onError?.(micMsg);
        }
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

      emitStatus('Terhubung ke LiveKit');
      return true;
    } catch (err) {
      if (this.connectEpoch === myEpoch) {
        this.isConnected = false;
        this.isConnecting = false;
        const formatted = formatLiveKitError(err);
        console.error('LiveKit connectToRoom error:', formatted, err);
        emitStatus(formatted);
        this.callbacks.onError?.(formatted);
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
