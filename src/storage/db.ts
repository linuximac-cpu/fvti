import {
  AttachmentMeta,
  CaseData,
  createDefaultPresets,
  PresetLibraries,
} from '../core/schema';

const DB_NAME = 'fvti_workflow_assistant_db';
const DB_VERSION = 1;

const STORE_CASES = 'cases';
const STORE_ATTACHMENTS = 'attachments';
const STORE_KV = 'kv';

export interface StoredAttachment {
  id: string;
  caseId: string;
  meta: AttachmentMeta;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CASES)) {
        db.createObjectStore(STORE_CASES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ATTACHMENTS)) {
        const store = db.createObjectStore(STORE_ATTACHMENTS, { keyPath: 'id' });
        store.createIndex('caseId', 'caseId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listCases(): Promise<CaseData[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_CASES, 'readonly');
  const all = await txPromise<CaseData[]>(tx.objectStore(STORE_CASES).getAll());
  db.close();
  return all.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function saveCase(caseData: CaseData): Promise<CaseData> {
  const updated: CaseData = { ...caseData, updatedAt: new Date().toISOString() };
  const db = await openDb();
  const tx = db.transaction(STORE_CASES, 'readwrite');
  await txPromise(tx.objectStore(STORE_CASES).put(updated));
  db.close();
  return updated;
}

export async function deleteCase(caseId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE_CASES, STORE_ATTACHMENTS], 'readwrite');
  tx.objectStore(STORE_CASES).delete(caseId);
  const attStore = tx.objectStore(STORE_ATTACHMENTS);
  const index = attStore.index('caseId');
  const keys = await txPromise<IDBValidKey[]>(index.getAllKeys(caseId));
  for (const k of keys) {
    attStore.delete(k);
  }
  db.close();
}

export async function listAttachments(caseId: string): Promise<AttachmentMeta[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
  const index = tx.objectStore(STORE_ATTACHMENTS).index('caseId');
  const items = await txPromise<StoredAttachment[]>(index.getAll(caseId));
  db.close();
  return items
    .map((x) => x.meta)
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

export async function getAttachmentRecord(id: string): Promise<StoredAttachment | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
  const item = await txPromise<StoredAttachment | undefined>(
    tx.objectStore(STORE_ATTACHMENTS).get(id)
  );
  db.close();
  return item;
}

export async function saveAttachment(meta: AttachmentMeta, blob: Blob): Promise<AttachmentMeta> {
  const db = await openDb();
  const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
  const record: StoredAttachment = {
    id: meta.id,
    caseId: meta.caseId,
    meta: { ...meta, updatedAt: new Date().toISOString() },
    blob,
  };
  await txPromise(tx.objectStore(STORE_ATTACHMENTS).put(record));
  db.close();
  return record.meta;
}

export async function updateAttachmentMeta(meta: AttachmentMeta): Promise<AttachmentMeta | null> {
  const existing = await getAttachmentRecord(meta.id);
  if (!existing) return null;
  return saveAttachment({ ...meta, updatedAt: new Date().toISOString() }, existing.blob);
}

/**
 * 覆盖替换附件文件（例如：《快速验收单》打印签章后扫描 PDF 覆盖原待签章 Word/草稿）
 */
export async function replaceAttachmentBlob(
  id: string,
  newBlob: Blob,
  patchMeta: Partial<AttachmentMeta>
): Promise<AttachmentMeta | null> {
  const existing = await getAttachmentRecord(id);
  if (!existing) return null;
  const merged: AttachmentMeta = {
    ...existing.meta,
    ...patchMeta,
    size: newBlob.size,
    updatedAt: new Date().toISOString(),
  };
  return saveAttachment(merged, newBlob);
}

export async function deleteAttachment(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
  await txPromise(tx.objectStore(STORE_ATTACHMENTS).delete(id));
  db.close();
}

export async function getPresets(): Promise<PresetLibraries> {
  const db = await openDb();
  const tx = db.transaction(STORE_KV, 'readonly');
  const row = await txPromise<{ key: string; value: PresetLibraries } | undefined>(
    tx.objectStore(STORE_KV).get('presets')
  );
  db.close();
  return row?.value ?? createDefaultPresets();
}

export async function savePresets(presets: PresetLibraries): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_KV, 'readwrite');
  await txPromise(tx.objectStore(STORE_KV).put({ key: 'presets', value: presets }));
  db.close();
}

export async function getActiveCaseId(): Promise<string | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_KV, 'readonly');
  const row = await txPromise<{ key: string; value: string | null } | undefined>(
    tx.objectStore(STORE_KV).get('activeCaseId')
  );
  db.close();
  return row?.value ?? null;
}

export async function setActiveCaseId(caseId: string | null): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_KV, 'readwrite');
  await txPromise(tx.objectStore(STORE_KV).put({ key: 'activeCaseId', value: caseId }));
  db.close();
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function blobToDataUrl(blob: Blob, mimeType?: string): Promise<string> {
  const b64 = await blobToBase64(blob);
  const type = mimeType || blob.type || 'application/octet-stream';
  return `data:${type};base64,${b64}`;
}
