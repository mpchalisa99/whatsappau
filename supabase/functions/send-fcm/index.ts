import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface SendFcmRequest {
  to_nrp?: string;
  type?: 'CALL' | 'CHAT' | string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

let cachedAccessToken = '';
let cachedTokenExpiresAt = 0;

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeString(input: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(input));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, '\n');
  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
  const nowMs = Date.now();
  if (cachedAccessToken && nowMs < cachedTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const header = base64UrlEncodeString(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncodeString(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
    },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  const tokenJson = await tokenResp.json();
  if (!tokenResp.ok || !tokenJson?.access_token) {
    throw new Error(`OAuth2 token error (${tokenResp.status}): ${JSON.stringify(tokenJson)}`);
  }

  cachedAccessToken = String(tokenJson.access_token);
  const expiresInSec = Number(tokenJson.expires_in || 3600);
  cachedTokenExpiresAt = nowMs + expiresInSec * 1000;
  return cachedAccessToken;
}

function toStringDataMap(raw: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    out[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return out;
}

function jsonResponse(body: Record<string, unknown>, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const projectId = (Deno.env.get('FIREBASE_PROJECT_ID') || '').trim();
    const clientEmail = (Deno.env.get('FIREBASE_CLIENT_EMAIL') || '').trim();
    const privateKey = (Deno.env.get('FIREBASE_PRIVATE_KEY') || '').trim();

    if (!projectId || !clientEmail || !privateKey) {
      return jsonResponse(
        {
          ok: false,
          error:
            'Missing Firebase secrets (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY).',
        },
        500
      );
    }

    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim();
    const supabaseKey = (
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
      Deno.env.get('SUPABASE_ANON_KEY') ||
      ''
    ).trim();

    if (!supabaseUrl || !supabaseKey) {
      return jsonResponse({ ok: false, error: 'Missing Supabase runtime credentials.' }, 500);
    }

    const payload = (await req.json()) as SendFcmRequest;
    const toNrp = String(payload?.to_nrp || '').replace(/\D/g, '').slice(0, 6);
    const msgType = String(payload?.type || '').trim().toUpperCase();
    const title = String(payload?.title || '').trim();
    const body = String(payload?.body || '').trim();

    if (toNrp.length !== 6) {
      return jsonResponse({ ok: false, error: 'to_nrp harus 6 digit angka.' }, 400);
    }
    if (msgType !== 'CALL' && msgType !== 'CHAT') {
      return jsonResponse({ ok: false, error: 'type harus "CALL" atau "CHAT".' }, 400);
    }

    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: tokenRow, error: dbError } = await supabase
      .from('device_tokens')
      .select('fcm_token')
      .eq('nrp', toNrp)
      .maybeSingle();

    if (dbError) {
      return jsonResponse({ ok: false, error: `DB error: ${dbError.message}` }, 500);
    }

    const fcmToken = typeof tokenRow?.fcm_token === 'string' ? tokenRow.fcm_token.trim() : '';
    if (!fcmToken) {
      return jsonResponse({
        ok: false,
        skipped: true,
        reason: `FCM token untuk NRP ${toNrp} belum tersimpan.`,
      });
    }

    const extraData = toStringDataMap(payload?.data);
    const fcmData: Record<string, string> = {
      ...extraData,
      type: msgType,
      to_nrp: toNrp,
      title:
        title ||
        extraData.callerName ||
        (msgType === 'CALL' ? 'Panggilan Masuk' : 'Pesan Baru WhatsappAU'),
      body:
        body ||
        extraData.message ||
        (msgType === 'CALL'
          ? 'Panggilan taktis masuk'
          : 'Anda menerima pesan terenkripsi baru'),
    };

    if (msgType === 'CHAT' && !fcmData.message) {
      fcmData.message = fcmData.body;
    }
    if (msgType === 'CALL' && !fcmData.callType) {
      fcmData.callType = 'audio';
    }
    if (!fcmData.callerName && fcmData.title) {
      fcmData.callerName = fcmData.title;
    }

    const accessToken = await getGoogleAccessToken(clientEmail, privateKey);
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;

    // Data-only High-Priority payload ensures MyFirebaseMessagingService.onMessageReceived()
    // ALWAYS runs even in Deep Doze / locked / closed state.
    const fcmPayload = {
      message: {
        token: fcmToken,
        data: fcmData,
        android: {
          priority: 'high',
          ttl: msgType === 'CALL' ? '30s' : '2419200s',
          direct_boot_ok: true,
        },
      },
    };

    const fcmResp = await fetch(fcmEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(fcmPayload),
    });

    const fcmResult = await fcmResp.json();
    if (!fcmResp.ok) {
      return jsonResponse(
        {
          ok: false,
          status: fcmResp.status,
          error: fcmResult?.error?.message || 'Gagal mengirim FCM HTTP v1.',
          details: fcmResult,
        },
        fcmResp.status
      );
    }

    return jsonResponse({
      ok: true,
      name: fcmResult?.name || null,
      to_nrp: toNrp,
      type: msgType,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ ok: false, error: message }, 500);
  }
});
