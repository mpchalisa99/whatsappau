import { SignJWT } from 'jose';
import {
  Room,
  Track,
  VideoQuality,
  type VideoCaptureOptions,
} from 'livekit-client';

export const LIVEKIT_URL = (
  (import.meta.env.VITE_LIVEKIT_URL || '').trim() ||
  'wss://zoom-diskomlek-1fm77w0s.livekit.cloud'
)
  .replace(/\s+/g, '')
  .replace(/\/+$/, '');

const LIVEKIT_API_KEY =
  (import.meta.env.VITE_LIVEKIT_API_KEY || '').trim() || 'APIdDyVZGKigPHD';

const LIVEKIT_API_SECRET =
  (import.meta.env.VITE_LIVEKIT_API_SECRET || '').trim() ||
  'ieWRWJT9jm4nE1OSIn0erlo6HEbI9LDzqqOCWdAAH1q';

export const GROUP_CALL_MAX_PARTICIPANTS = 4;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createJwtWithWebCrypto(
  payload: Record<string, any>,
  secret: string
): Promise<string> {
  const encoder = new TextEncoder();
  const headerB64 = toBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;

  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto subtle API tidak tersedia untuk membuat token LiveKit.');
  }

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: { name: 'SHA-256' } },
    false,
    ['sign']
  );
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    encoder.encode(signingInput)
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function createLiveKitRoomToken(
  roomName: string,
  myNrp: string,
  myName: string
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const nbf = nowSec - 60;
  const exp = nowSec + 7200;
  const identity = String(myNrp);
  const participantName = myName || identity;
  const videoGrant = {
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  };

  try {
    const secretKey = new TextEncoder().encode(LIVEKIT_API_SECRET);
    const jwtPromise = new SignJWT({
      name: participantName,
      video: videoGrant,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(LIVEKIT_API_KEY)
      .setSubject(identity)
      .setIssuedAt(nowSec)
      .setNotBefore(nbf)
      .setExpirationTime(exp)
      .sign(secretKey);

    const token = await Promise.race([
      jwtPromise,
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('jose SignJWT timeout')), 3000)
      ),
    ]);

    if (typeof token === 'string' && token.split('.').length === 3) {
      return token;
    }
    throw new Error('Format token jose tidak valid');
  } catch (joseErr) {
    console.warn('jose SignJWT fallback to Web Crypto HMAC SHA-256:', joseErr);
    return await createJwtWithWebCrypto(
      {
        iss: LIVEKIT_API_KEY,
        sub: identity,
        name: participantName,
        nbf,
        exp,
        iat: nowSec,
        video: videoGrant,
      },
      LIVEKIT_API_SECRET
    );
  }
}

export function getGroupVideoCaptureOptions(
  facingMode: 'user' | 'environment' = 'user'
): VideoCaptureOptions {
  return {
    facingMode,
    resolution: {
      width: 320,
      height: 240,
      frameRate: 15,
    },
    frameRate: { ideal: 15, max: 15 },
  };
}

export function createLiveKitGroupRoom(): Room {
  return new Room({
    adaptiveStream: true,
    dynacast: true,
    videoCaptureDefaults: getGroupVideoCaptureOptions('user'),
    publishDefaults: {
      simulcast: true,
      videoEncoding: {
        maxBitrate: 200_000,
        maxFramerate: 15,
      },
    },
    stopLocalTrackOnUnpublish: true,
  });
}

export function applyLiveKitSubscriptionQuality(room: Room) {
  const totalParticipants = room.remoteParticipants.size + 1;
  const targetQuality = totalParticipants > 4 ? VideoQuality.LOW : VideoQuality.HIGH;

  room.remoteParticipants.forEach((participant) => {
    participant.trackPublications.forEach((pub) => {
      if (pub.kind === Track.Kind.Video && pub.isSubscribed) {
        try {
          pub.setVideoQuality(targetQuality);
        } catch {}
      }
    });
  });
}
