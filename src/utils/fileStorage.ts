const DB_NAME = 'waau_local_files_v1';
const DB_VERSION = 1;
const STORE_NAME = 'files';

interface StoredFileRecord {
  id: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  updatedAt: number;
}

const memoryFallbackMap = new Map<string, StoredFileRecord>();
const objectUrlCache = new Map<string, string>();

function openFileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function dataUrlToBlob(dataUrl: string, fallbackMime = 'application/octet-stream'): Blob {
  const parts = dataUrl.split(',', 2);
  const header = parts[0] || '';
  const body = parts[1] || '';
  const mimeMatch = header.match(/data:([^;]+);/i);
  const mimeType = (mimeMatch && mimeMatch[1]) || fallbackMime;
  const binStr = atob(body);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

export async function saveFileToLocalDb(
  fileId: string,
  payload: Blob | string,
  fileName: string = 'whatsappau_file',
  mimeType: string = 'application/octet-stream'
): Promise<string | null> {
  if (!fileId) return null;
  const blob =
    payload instanceof Blob
      ? payload
      : dataUrlToBlob(payload, mimeType || 'application/octet-stream');
  const resolvedMime = mimeType || blob.type || 'application/octet-stream';

  const record: StoredFileRecord = {
    id: fileId,
    blob,
    fileName,
    mimeType: resolvedMime,
    updatedAt: Date.now(),
  };

  memoryFallbackMap.set(fileId, record);

  try {
    const db = await openFileDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write IndexedDB'));
    });
  } catch (err) {
    console.warn('IndexedDB save fallback to memory:', err);
  }

  const existingUrl = objectUrlCache.get(fileId);
  if (existingUrl) {
    return existingUrl;
  }
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(fileId, url);
    return url;
  }
  return null;
}

export async function getFileRecordFromLocalDb(fileId: string): Promise<StoredFileRecord | null> {
  if (!fileId) return null;
  const mem = memoryFallbackMap.get(fileId);
  if (mem) return mem;

  try {
    const db = await openFileDb();
    const record = await new Promise<StoredFileRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(fileId);
      req.onsuccess = () => resolve((req.result as StoredFileRecord) || null);
      req.onerror = () => reject(req.error || new Error('Failed to read IndexedDB'));
    });
    if (record) {
      memoryFallbackMap.set(fileId, record);
    }
    return record;
  } catch (err) {
    console.warn('IndexedDB read error:', err);
    return null;
  }
}

export async function getFileBlobFromLocalDb(fileId: string): Promise<Blob | null> {
  const rec = await getFileRecordFromLocalDb(fileId);
  return rec ? rec.blob : null;
}

export async function getFileObjectUrlFromLocalDb(fileId: string): Promise<string | null> {
  if (!fileId) return null;
  const cached = objectUrlCache.get(fileId);
  if (cached) return cached;

  const rec = await getFileRecordFromLocalDb(fileId);
  if (!rec || !rec.blob) return null;

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(rec.blob);
    objectUrlCache.set(fileId, url);
    return url;
  }
  return null;
}

export async function getFileDataUrlFromLocalDb(fileId: string): Promise<string | null> {
  const rec = await getFileRecordFromLocalDb(fileId);
  if (!rec || !rec.blob) return null;
  return await blobToDataUrl(rec.blob);
}

export async function deleteFileFromLocalDb(fileId: string): Promise<void> {
  if (!fileId) return;
  memoryFallbackMap.delete(fileId);
  const existingUrl = objectUrlCache.get(fileId);
  if (existingUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(existingUrl);
    } catch (e) {}
    objectUrlCache.delete(fileId);
  }
  try {
    const db = await openFileDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(fileId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete IndexedDB'));
    });
  } catch (err) {
    console.warn('IndexedDB delete error:', err);
  }
}
