/**
 * Web Crypto API utilities for WhatsappAU (ECDH P-256 + AES-256-GCM)
 */

export interface KeyPairData {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  exportedPublicKey: JsonWebKey;
}

/**
 * Generate ECDH P-256 key pair for end-to-end key agreement
 */
export async function generateECDHKeyPair(): Promise<KeyPairData> {
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    ['deriveKey', 'deriveBits']
  );

  const exportedPublicKey = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);

  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    exportedPublicKey,
  };
}

/**
 * Import a peer's exported public JWK
 */
export async function importPeerPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return await window.crypto.subtle.importKey(
    'jwk',
    jwk,
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    []
  );
}

/**
 * Derive shared AES-GCM key from our private key and peer's public key
 */
export async function deriveSharedAESKey(privateKey: CryptoKey, peerPublicKey: CryptoKey): Promise<CryptoKey> {
  return await window.crypto.subtle.deriveKey(
    {
      name: 'ECDH',
      public: peerPublicKey,
    },
    privateKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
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
      iv,
    },
    aesKey,
    encoded
  );

  // Convert to base64 for transmission
  const ciphertextBase64 = btoa(String.fromCharCode(...new Uint8Array(encrypted)));
  const ivBase64 = btoa(String.fromCharCode(...iv));

  return { ciphertext: ciphertextBase64, iv: ivBase64 };
}

/**
 * Decrypt ciphertext string using AES-256-GCM
 */
export async function decryptMessage(aesKey: CryptoKey, ciphertextBase64: string, ivBase64: string): Promise<string> {
  const ivBytes = Uint8Array.from(atob(ivBase64), c => c.charCodeAt(0));
  const cipherBytes = Uint8Array.from(atob(ciphertextBase64), c => c.charCodeAt(0));

  const decrypted = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes,
    },
    aesKey,
    cipherBytes
  );

  return new TextDecoder().decode(decrypted);
}
