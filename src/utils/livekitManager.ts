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
  DisconnectReason,
} from 'livekit-client';
import { normalizeNrp } from './crypto';

/**
 * Konfigurasi LiveKit Cloud.
 * CATATAN KEAMANAN: Untuk rilis produksi penuh, pembuatan token JWT (AccessToken)
 * sebaiknya dipindahkan ke server backend agar API Secret tidak tertanam di bundle client.
 * Helper Web Crypto API HS256 di bawah ini dibuat khusus agar prototipe APK internal
 * dapat langsung berjalan tanpa server tambahan.
 */
export const LIVEKIT_URL = 'wss://whatsappau-sg-7hdv5qku.livekit.cloud';
const LIVEKIT_API_KEY = 'APInYAhSKTK34RU';
const LIVEKIT_API_SECRET = 'qBPRQhYjP47pPpf8PyhQVd7MxjBllp3OWBE6EFoPhzf';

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

export function extractLiveKitRawError(err: unknown): string {
  if (typeof err === 'string') return err.replace(/\s+/g, ' ').trim();
  if (err instanceof Error) {
    const msg = (err.message || '').replace(/\s+/g, ' ').trim();
    const name = (err.name || '').replace(/\s+/g, ' ').trim();
    if (name && msg && !msg.startsWith(name)) {
      return `${name}: ${msg}`;
    }
    return msg || name || 'Unknown error';
  }
  try {
    return String(err ?? 'Unknown error').replace(/\s+/g, ' ').trim();
  } catch {
    return 'Unknown error';
  }
}

export function formatLiveKitError(err: unknown, stepInfo?: string): string {
  const raw = extractLiveKitRawError(err);
  const cleaned = raw || 'Unknown error';
  if (stepInfo) {
    if (cleaned.startsWith(`Gagal di ${stepInfo}`)) return cleaned;
    return `Gagal di ${stepInfo}: ${cleaned}`;
  }
  if (cleaned.startsWith('Gagal')) return cleaned;
  return `Gagal: ${cleaned}`;
}

/**
 * Generate a LiveKit AccessToken JWT (HS256) directly in the browser/WebView
 * using Web Crypto API (window.crypto.subtle HMAC SHA-256), with zero Node.js deps.
 */
export async function generateLiveKitToken(
  roomName: string,
  participantIdentity: string,
  participantName?: string,
  ttlSeconds: number = 3600
): Promise<string> {
  const cleanRoom = (roomName || '').trim();
  const cleanIdentity = (normalizeNrp(participantIdentity) || participantIdentity || '').trim();
  if (!cleanRoom) {
    throw new Error('Room name (callId) kosong');
  }
  if (!cleanIdentity) {
    throw new Error('Identitas perangkat (NRP) kosong');
  }
  const cleanApiKey = LIVEKIT_API_KEY.trim();
  const cleanApiSecret = LIVEKIT_API_SECRET.trim();
  if (!cleanApiKey || !cleanApiSecret) {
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
    iss: cleanApiKey,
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

  const encodedHeader = base64UrlEncodeJson(header).trim();
  const encodedPayload = base64UrlEncodeJson(payload).trim();
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const keyBytes = new TextEncoder().encode(cleanApiSecret);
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
  const encodedSignature = base64UrlEncodeBytes(new Uint8Array(signatureBuffer)).trim();
  return `${signingInput}.${encodedSignature}`.replace(/\s+/g, '');
}

export interface LiveKitCallbacks {
  onConnected?: (roomName: string) => void;
  onDisconnected?: () => void;
  onLocalStream?: (stream: MediaStream | null) => void;
  onRemoteStream?: (identity: string, stream: MediaStream) => void;
  onRemoteStreamsChanged?: (streams: Record<string, MediaStream>) => void;
  onParticipantsChanged?: (connectedIdentities: string[]) => void;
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

  public getConnectedRemoteIdentities(): string[] {
    if (!this.room) return [];
    const seen = new Set<string>();
    this.room.remoteParticipants.forEach((p: RemoteParticipant) => {
      const key = this.getParticipantKey(p);
      if (key) seen.add(key);
    });
    return Array.from(seen);
  }

  private emitConnectedParticipants(): void {
    try {
      this.callbacks.onParticipantsChanged?.(this.getConnectedRemoteIdentities());
    } catch {}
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
    this.emitConnectedParticipants();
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
    this.emitConnectedParticipants();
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
        this.emitConnectedParticipants();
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

    let currentStep = 'Langkah 1 (Meminta izin mic)';

    const emitStatus = (msg: string) => {
      try {
        this.callbacks.onStatus?.(msg);
      } catch {}
    };

    try {
      // Langkah 1: Minta izin mikrofon terlebih dahulu sebelum connect
      currentStep = 'Langkah 1 (Meminta izin mic)';
      emitStatus('Langkah 1/4: Meminta izin mic...');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('navigator.mediaDevices.getUserMedia tidak tersedia di WebView/browser ini');
      }
      let probeStream: MediaStream | null = null;
      try {
        probeStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: opts.isVideo ? { facingMode: 'user' } : false,
        });
      } catch (permErr) {
        if (opts.isVideo) {
          emitStatus('Langkah 1/4: Kamera tidak tersedia, meminta izin mic...');
          probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw permErr;
        }
      } finally {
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

      // Langkah 2: Generate JWT token di client memakai Web Crypto API (HMAC SHA-256)
      currentStep = 'Langkah 2 (Membuat token sesi)';
      emitStatus('Langkah 2/4: Membuat token sesi...');
      const token = await generateLiveKitToken(
        cleanRoom,
        cleanIdentity,
        opts.participantName || cleanIdentity,
        3600
      );
      if (this.connectEpoch !== myEpoch) return false;

      // Langkah 3: Putuskan room lama, uji WebSocket langsung, lalu room.connect({ autoSubscribe: true }) tanpa wrapper timeout
      currentStep = 'Langkah 3 (Menghubungkan ke server suara)';
      let lastStageCode: '3A' | '3B' | '3C' = '3A';
      let lastStageLabel = 'Uji WebSocket & buka koneksi ke LiveKit';
      let lastLiveKitErrorMsg = '';
      let lastDisconnectReason: string = '';

      // Pastikan room lama benar-benar diputus sebelum membuat new Room() baru
      const currentRoom = this.room;
      this.room = null;
      try {
        currentRoom?.removeAllListeners();
        await currentRoom?.disconnect();
      } catch {}
      if (this.connectEpoch !== myEpoch) return false;

      // Uji WebSocket langsung ke LiveKit sebelum room.connect()
      emitStatus('3A-WS: Membuka WebSocket test ke LiveKit...');
      const wsProbeResult = await new Promise<{ ok: boolean; detail: string }>((resolve) => {
        let settled = false;
        let sawError = false;
        let testWs: WebSocket | null = null;
        let guardTimer: ReturnType<typeof setTimeout> | null = null;
        let errorFallbackTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (ok: boolean, detail: string) => {
          if (settled) return;
          settled = true;
          if (guardTimer) {
            clearTimeout(guardTimer);
            guardTimer = null;
          }
          if (errorFallbackTimer) {
            clearTimeout(errorFallbackTimer);
            errorFallbackTimer = null;
          }
          resolve({ ok, detail });
        };

        try {
          const wsTestUrl = `${LIVEKIT_URL}/rtc?access_token=${token}&auto_subscribe=1&sdk=js`;
          testWs = new WebSocket(wsTestUrl);

          guardTimer = setTimeout(() => {
            const state = testWs ? testWs.readyState : -1;
            try {
              testWs?.close();
            } catch {}
            finish(false, `WS HANG (readyState=${state}, tidak ada event open/close/error dari WebView)`);
          }, 12000);

          testWs.onopen = () => {
            emitStatus('WS OPEN OK');
            try {
              testWs?.close(1000, 'WS probe ok');
            } catch {}
            finish(true, 'WS OPEN OK');
          };

          testWs.onerror = (ev) => {
            sawError = true;
            const typeInfo = ev?.type || 'error';
            emitStatus(`WS ERROR (${typeInfo}), menunggu kode close...`);
            // Give onclose a brief moment to deliver close code & reason
            errorFallbackTimer = setTimeout(() => {
              finish(false, `WS ERROR (type=${typeInfo}, readyState=${testWs?.readyState ?? -1})`);
            }, 400);
          };

          testWs.onclose = (ev) => {
            if (!settled) {
              const reasonText = ev.reason ? `, reason=${ev.reason}` : '';
              const prefix = sawError ? 'WS ERR+CLOSE' : 'WS CLOSE';
              finish(false, `${prefix} (code=${ev.code}, clean=${ev.wasClean}${reasonText})`);
            }
          };
        } catch (wsConstructErr) {
          finish(false, `WS EXCEPTION: ${extractLiveKitRawError(wsConstructErr)}`);
        }
      });

      if (this.connectEpoch !== myEpoch) return false;

      if (!wsProbeResult.ok) {
        this.isConnected = false;
        this.isConnecting = false;
        const wsFailMsg = `Gagal di tahap 3A (${wsProbeResult.detail})`;
        console.error('LiveKit direct WebSocket test failed:', wsFailMsg);
        emitStatus(wsFailMsg);
        this.callbacks.onError?.(wsFailMsg);
        return false;
      }

      emitStatus('WS OPEN OK · 3A: Buka WebSocket ke LiveKit...');

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
      });
      this.room = room;

      room.on(RoomEvent.SignalConnected, () => {
        if (this.connectEpoch !== myEpoch) return;
        lastStageCode = '3B';
        lastStageLabel = 'Signal OK, negosiasi suara';
        emitStatus('3B: Signal OK, negosiasi suara...');
      });

      room.on(RoomEvent.Connected, () => {
        if (this.connectEpoch !== myEpoch) return;
        lastStageCode = '3C';
        lastStageLabel = 'TERHUBUNG';
        this.isConnected = true;
        this.isConnecting = false;
        emitStatus('3C: TERHUBUNG');
        this.callbacks.onConnected?.(cleanRoom);
        this.emitConnectedParticipants();
        try {
          room.startAudio().catch(() => {});
        } catch {}
      });

      room.on(RoomEvent.ParticipantConnected, () => {
        if (this.connectEpoch !== myEpoch) return;
        this.emitConnectedParticipants();
      });

      room.on(RoomEvent.MediaDevicesError, (devErr: Error) => {
        if (this.connectEpoch !== myEpoch) return;
        const rawDevErr = extractLiveKitRawError(devErr);
        if (rawDevErr) {
          lastLiveKitErrorMsg = rawDevErr;
        }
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
        this.emitConnectedParticipants();
        this.callbacks.onParticipantLeft?.(peerKey);
      });

      room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        if (this.connectEpoch !== myEpoch) return;
        this.isConnected = false;
        this.isConnecting = false;
        const reasonName =
          reason !== undefined
            ? DisconnectReason[reason] || `Kode ${String(reason)}`
            : 'UNKNOWN';
        lastDisconnectReason = reasonName;
        const disconnectMsg = `Terputus di tahap ${lastStageCode} (${lastStageLabel}) - Alasan: ${reasonName}${
          lastLiveKitErrorMsg ? ` | ${lastLiveKitErrorMsg}` : ''
        }`;
        emitStatus(disconnectMsg);
        if (reason !== DisconnectReason.CLIENT_INITIATED) {
          this.callbacks.onError?.(disconnectMsg);
        }
        this.clearAllAudioElements();
        this.remoteStreams.clear();
        this.localStream = null;
        this.currentRoomName = '';
        this.room = null;
        this.callbacks.onRemoteStreamsChanged?.({});
        this.callbacks.onParticipantsChanged?.([]);
        this.callbacks.onLocalStream?.(null);
        this.callbacks.onDisconnected?.();
      });

      try {
        lastStageCode = '3A';
        lastStageLabel = 'Buka WebSocket ke LiveKit';
        emitStatus('3A: Buka WebSocket ke LiveKit...');

        await room.connect(LIVEKIT_URL, token, {
          autoSubscribe: true,
        });
      } catch (connectErr) {
        if (this.connectEpoch === myEpoch) {
          this.isConnected = false;
          this.isConnecting = false;
          const rawErr = extractLiveKitRawError(connectErr);
          if (rawErr) {
            lastLiveKitErrorMsg = rawErr;
          }
          const reasonSuffix =
            lastDisconnectReason && !rawErr.includes(lastDisconnectReason)
              ? ` (Disconnect: ${lastDisconnectReason})`
              : '';
          const formatted = `Gagal di tahap ${lastStageCode} (${lastStageLabel}): ${rawErr}${reasonSuffix}`;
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
      }

      if (this.connectEpoch !== myEpoch) {
        try {
          await room.disconnect();
        } catch {}
        return false;
      }

      // Guard: ensure Connected callback ran even if room.connect resolved synchronously
      if (!this.isConnected && room.state === 'connected') {
        lastStageCode = '3C';
        lastStageLabel = 'TERHUBUNG';
        this.isConnected = true;
        this.isConnecting = false;
        emitStatus('3C: TERHUBUNG');
        this.callbacks.onConnected?.(cleanRoom);
        try {
          room.startAudio().catch(() => {});
        } catch {}
      }

      // Langkah 4: Aktifkan mikrofon lokal setelah terhubung
      currentStep = 'Langkah 4 (Mengaktifkan mikrofon lokal)';
      emitStatus('Langkah 4/4: Mengaktifkan mikrofon...');
      try {
        await room.localParticipant.setMicrophoneEnabled(this.desiredMicEnabled);
      } catch (micErr) {
        const micMsg = formatLiveKitError(micErr, currentStep);
        console.warn('LiveKit microphone enable warning:', micMsg, micErr);
        emitStatus(micMsg);
        this.callbacks.onError?.(micMsg);
      }
      if (this.desiredCameraEnabled) {
        try {
          await room.localParticipant.setCameraEnabled(true);
        } catch (camErr) {
          const camMsg = formatLiveKitError(camErr, 'Langkah 4 (Mengaktifkan kamera)');
          console.warn('LiveKit camera enable warning:', camMsg, camErr);
          emitStatus(camMsg);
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
      this.emitConnectedParticipants();

      emitStatus('Terhubung ke server suara LiveKit');
      return true;
    } catch (err) {
      if (this.connectEpoch === myEpoch) {
        this.isConnected = false;
        this.isConnecting = false;
        const formatted = formatLiveKitError(err, currentStep);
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
