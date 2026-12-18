import { SignJWT } from 'jose';
import {
  Room,
  Track,
  VideoQuality,
  type VideoCaptureOptions,
} from 'livekit-client';

export const LIVEKIT_URL =
  (import.meta.env.VITE_LIVEKIT_URL || '').trim() ||
  'wss://zoom-diskomlek-1fm77w0s.livekit.cloud';

const LIVEKIT_API_KEY =
  (import.meta.env.VITE_LIVEKIT_API_KEY || '').trim() || 'APIdDyVZGKigPHD';

const LIVEKIT_API_SECRET =
  (import.meta.env.VITE_LIVEKIT_API_SECRET || '').trim() ||
  'ieWRWJT9jm4nE1OSIn0erlo6HEbI9LDzqqOCWdAAH1q';

export const GROUP_CALL_MAX_PARTICIPANTS = 8;

export async function createLiveKitRoomToken(
  roomName: string,
  myNrp: string,
  myName: string
): Promise<string> {
  const secretKey = new TextEncoder().encode(LIVEKIT_API_SECRET);
  const nowSec = Math.floor(Date.now() / 1000);
  return await new SignJWT({
    name: myName || String(myNrp),
    video: {
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(LIVEKIT_API_KEY)
    .setSubject(String(myNrp))
    .setIssuedAt(nowSec)
    .setNotBefore(nowSec - 10)
    .setExpirationTime(nowSec + 6 * 60 * 60)
    .sign(secretKey);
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
        maxBitrate: 180_000,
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
