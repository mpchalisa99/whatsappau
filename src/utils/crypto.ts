/**
 * Web Crypto API utilities for WhatsappAU (Deterministic PBKDF2 AES-256-GCM)
 */

export interface KeyPairData {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  exportedPublicKey: JsonWebKey;
}

export function normalizeNrp(nrp: string): string {
  return (nrp || '').replace(/\D/g, '');
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function generateECDHKeyPair(): Promise<KeyPairData> {
  const kp = await window.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  return {
    publicKey: kp.publicKey,
    privateKey: kp.privateKey,
    exportedPublicKey: await window.crypto.subtle.exportKey('jwk', kp.publicKey),
  };
}

export async function importPeerPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return await window.crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
}

export async function deriveSharedAESKey(privateKey: CryptoKey, peerPublicKey: CryptoKey): Promise<CryptoKey> {
  return await window.crypto.subtle.deriveKey({ name: 'ECDH', public: peerPublicKey }, privateKey, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

/**
 * Derive 100% deterministic AES-GCM CryptoKey for any pair of NRPs using PBKDF2
 */
export async function derivePairAesKey(myNrp: string, peerNrp: string): Promise<CryptoKey> {
  const cleanMy = normalizeNrp(myNrp);
  const cleanPeer = normalizeNrp(peerNrp);
  const pairId = [cleanMy, cleanPeer].sort().join(':');

  const enc = new TextEncoder();
  const passwordKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode('SECRET:' + pairId),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return await window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode('WAU-TNI-AU-E2EE-2026'),
      iterations: 100000,
      hash: 'SHA-256',
    },
    passwordKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt plaintext string using AES-256-GCM with a random 12-byte IV
 */
export async function encryptMessage(aesKey: CryptoKey, plaintext: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);

  const encrypted = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as unknown as Uint8Array<ArrayBuffer>,
    },
    aesKey,
    encoded as unknown as Uint8Array<ArrayBuffer>
  );

  return {
    ciphertext: uint8ToBase64(new Uint8Array(encrypted)),
    iv: uint8ToBase64(iv),
  };
}

/**
 * Decrypt ciphertext string using AES-256-GCM with strict error handling
 */
export async function decryptMessage(aesKey: CryptoKey, ciphertextBase64: string, ivBase64: string): Promise<string> {
  try {
    const ivBytes = base64ToUint8(ivBase64);
    const cipherBytes = base64ToUint8(ciphertextBase64);

    const decrypted = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes as unknown as Uint8Array<ArrayBuffer>,
      },
      aesKey,
      cipherBytes as unknown as Uint8Array<ArrayBuffer>
    );

    return new TextDecoder('utf-8', { fatal: true }).decode(decrypted);
  } catch (err) {
    console.error('Decryption error:', err);
    throw new Error('DECRYPTION_FAILED');
  }
}
