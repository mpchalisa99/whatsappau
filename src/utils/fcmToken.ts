import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { ensureSilentAnonymousAuth } from './p2pManager';

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(firebaseApp);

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
      void saveFcmTokenToFirestore(activeListenerNrp, token);
    }
  } catch (err) {
    console.warn('FCM skip:', err);
  }
};

export async function saveFcmTokenToFirestore(myNrp: string, token: string): Promise<void> {
  try {
    const cleanNrp = String(myNrp ?? '').trim();
    const cleanToken = String(token ?? '').trim();

    if (!cleanNrp || !NRP_PATTERN.test(cleanNrp)) return;
    if (!cleanToken || cleanToken.length > MAX_FCM_TOKEN_LENGTH) return;

    const saveKey = `${cleanNrp}:${cleanToken}`;
    if (lastSavedKey === saveKey) return;

    if (!auth.currentUser) {
      const authed = await ensureSilentAnonymousAuth();
      if (!authed || !auth.currentUser) return;
    }

    await setDoc(
      doc(db, 'waau_fcm_tokens', cleanNrp),
      {
        nrp: cleanNrp,
        fcmToken: cleanToken,
        platform: 'android',
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    lastSavedKey = saveKey;
  } catch (err) {
    console.warn('FCM skip:', err);
  }
}

export function registerFcmToken(myNrp: string): void {
  try {
    const cleanNrp = String(myNrp ?? '').trim();
    if (!cleanNrp || !NRP_PATTERN.test(cleanNrp)) return;

    activeListenerNrp = cleanNrp;

    if (typeof window === 'undefined') return;

    if (!isListenerRegistered) {
      window.addEventListener('waau-fcm-token', handleFcmTokenEvent);
      isListenerRegistered = true;
    }

    const bridgeTokenRaw = (window as any).AndroidBridge?.getFcmToken?.();
    if (typeof bridgeTokenRaw === 'string') {
      const bridgeToken = bridgeTokenRaw.trim();
      if (bridgeToken) {
        void saveFcmTokenToFirestore(cleanNrp, bridgeToken);
      }
    }
  } catch (err) {
    console.warn('FCM skip:', err);
  }
}
