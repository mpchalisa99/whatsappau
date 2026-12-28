import { supabaseSignaling } from './supabaseClient';

const NRP_PATTERN = /^[0-9]{6}$/;
const MAX_FCM_TOKEN_LENGTH = 512;

let activeListenerNrp = '';
let isListenerRegistered = false;
let lastSavedKey = '';

function extractTokenFromEvent(event: Event): string {
  const customEvent = event as CustomEvent<unknown>;
  const detail = customEvent?.detail;
  if (typeof detail === 'string') return detail.trim();
  if (detail && typeof detail === 'object') {
    const record = detail as { token?: unknown; fcmToken?: unknown };
    if (typeof record.fcmToken === 'string') return record.fcmToken.trim();
    if (typeof record.token === 'string') return record.token.trim();
  }
  return '';
}

const handleFcmTokenEvent = (event: Event): void => {
  try {
    const token = extractTokenFromEvent(event);
    if (token && activeListenerNrp) {
      void saveFcmTokenLocallyAndSync(activeListenerNrp, token);
    }
  } catch (err) {
    console.info('FCM skip:', err);
  }
};

export async function saveFcmTokenLocallyAndSync(myNrp: string, token: string): Promise<void> {
  try {
    const cleanNrp = String(myNrp ?? '').trim();
    const cleanToken = String(token ?? '').trim();

    if (!cleanNrp || !NRP_PATTERN.test(cleanNrp)) return;
    if (!cleanToken || cleanToken.length > MAX_FCM_TOKEN_LENGTH) return;

    const saveKey = `${cleanNrp}:${cleanToken}`;
    if (lastSavedKey === saveKey) return;

    try {
      localStorage.setItem('wau_fcm_token', cleanToken);
    } catch {}

    // Save FCM wake-up token to Supabase public.device_tokens (non-blocking fallback if table missing/offline)
    const upsertRes = await supabaseSignaling.upsertDeviceToken(cleanNrp, cleanToken);

    await supabaseSignaling.broadcast(
      'profile_presence',
      {
        nrp: cleanNrp,
        fcmToken: cleanToken,
        platform: 'android',
        updatedAt: Date.now(),
      },
      4000
    );

    if (upsertRes.ok) {
      lastSavedKey = saveKey;
    }
  } catch (err) {
    console.info('FCM sync skip:', err);
  }
}

// Keep export alias for backward compatibility
export const saveFcmTokenToFirestore = saveFcmTokenLocallyAndSync;

export function registerFcmToken(myNrp: string): void {
  try {
    const cleanNrp = String(myNrp ?? '').trim();
    if (!cleanNrp || !NRP_PATTERN.test(cleanNrp)) return;

    activeListenerNrp = cleanNrp;

    if (typeof window === 'undefined') return;

    if (!isListenerRegistered) {
      window.addEventListener('waau-fcm-token', handleFcmTokenEvent);
      window.addEventListener('native-fcm-token', handleFcmTokenEvent);
      isListenerRegistered = true;
    }

    const bridgeTokenRaw = (window as any).AndroidBridge?.getFcmToken?.();
    if (typeof bridgeTokenRaw === 'string' && bridgeTokenRaw.trim()) {
      void saveFcmTokenLocallyAndSync(cleanNrp, bridgeTokenRaw.trim());
      return;
    }

    try {
      const storedToken = localStorage.getItem('wau_fcm_token');
      if (storedToken && storedToken.trim()) {
        void saveFcmTokenLocallyAndSync(cleanNrp, storedToken.trim());
      }
    } catch {}
  } catch (err) {
    console.info('FCM skip:', err);
  }
}
