// IndexedDB workspace: the uploaded source and the model's raw mask survive a
// mobile reload without keeping a full-resolution RGBA buffer or a full-res
// cut-out PNG on disk. Metadata (and a tiny thumbnail) live in `projects`; the
// heavy blobs live in `artifacts` and are loaded one project at a time.

import type { TextOverlay } from '../features/background-removal/text-overlay';
import type { ScenePresetSettings } from '../features/automation/preset-types';

const DB_NAME = 'remove-bg-workspace';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_ARTIFACTS = 'artifacts';
export const MAX_STORED_PROJECTS = 60;
/** Soft byte budget; the newest project is always kept even if it alone is larger. */
export const MAX_STORED_BYTES = 1024 * 1024 * 1024;

export interface ProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  modelId: string;
  provider: string;
  inferenceMs: number;
  maskThreshold: number;
  maskFeather: number;
  thumbnailBlob: Blob;
  /**
   * False for a photo added to the Library before it was processed. Older
   * records omit it and are treated as processed.
   */
  hasResult?: boolean;
}

/**
 * Non-destructive edit layers kept beside the pixels, so a project reopened
 * from the Library still shows the Scene, shadow, photography effects, the
 * editable text layer and the dragged product position.
 */
export interface ProjectEditState {
  /** Editable text overlays; `textBaseBlob` holds the pixels under them. */
  textOverlays: TextOverlay[];
  textVisible: boolean;
  textBaseBlob?: Blob;
  scene: ScenePresetSettings;
  sceneEnabled: boolean;
  /** Layer-eye state for the composite layers; hidden layers stay enabled. */
  sceneVisible?: boolean;
  shadowVisible?: boolean;
  effectsVisible?: boolean;
  /** Layer eyes for the Photo background and the product. */
  bgVisible: boolean;
  productVisible: boolean;
  productOffset: { x: number; y: number };
}

export interface ProjectArtifacts {
  id: string;
  sourceBlob: Blob;
  /**
   * Raw alpha mask. `maskFullRes` distinguishes the model-input square (512 ×
   * 512, 262 KB) from a stitched full-resolution mask used by tiled runs.
   */
  maskBuffer: ArrayBuffer;
  maskWidth: number;
  maskHeight: number;
  maskFullRes: boolean;
  /** Model input size, needed to crop the letterbox padding from a square mask. */
  inputSize: number;
  /**
   * Present when the visible result was edited after inference (crop, resize,
   * retouch). Restoring that exact image is cheaper than recompositing.
   */
  resultBlob?: Blob;
  /** Scene/effects/text layers, restored after the pixels are in place. */
  editState?: ProjectEditState;
}

const hasIndexedDb = (): boolean =>
  typeof indexedDB !== 'undefined' && indexedDB !== null;

function openWorkspaceDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const projects = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
        db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** Oldest records beyond `maxKeep`, in the order they should be deleted. */
export function selectProjectsToPrune(
  records: readonly Pick<ProjectRecord, 'id' | 'updatedAt'>[],
  maxKeep: number,
): string[] {
  if (records.length <= maxKeep) return [];
  const oldestFirst = [...records].sort((a, b) => a.updatedAt - b.updatedAt);
  return oldestFirst.slice(0, oldestFirst.length - maxKeep).map((record) => record.id);
}

/** Keeps the newest records while their combined size stays under `maxBytes`. */
export function selectProjectsToPruneByBytes(
  records: readonly Pick<ProjectRecord, 'id' | 'updatedAt'>[],
  sizes: ReadonlyMap<string, number>,
  maxBytes: number,
): string[] {
  if (records.length <= 1) return [];
  const newestFirst = [...records].sort((a, b) => b.updatedAt - a.updatedAt);
  let total = sizes.get(newestFirst[0].id) ?? 0;
  const stale: string[] = [];
  for (const record of newestFirst.slice(1)) {
    const size = sizes.get(record.id) ?? 0;
    if (total + size > maxBytes) stale.push(record.id);
    else total += size;
  }
  return stale;
}

async function readProjects(db: IDBDatabase): Promise<ProjectRecord[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).index('updatedAt').getAll();
    req.onsuccess = () => resolve(req.result as ProjectRecord[]);
    req.onerror = () => reject(req.error);
  });
}

function readArtifacts(db: IDBDatabase): Promise<ProjectArtifacts[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readonly');
    const req = tx.objectStore(STORE_ARTIFACTS).getAll();
    req.onsuccess = () => resolve(req.result as ProjectArtifacts[]);
    req.onerror = () => reject(req.error);
  });
}

function artifactBytes(artifacts: ProjectArtifacts): number {
  return (
    (artifacts.sourceBlob?.size ?? 0) +
    (artifacts.resultBlob?.size ?? 0) +
    (artifacts.editState?.textBaseBlob?.size ?? 0) +
    (artifacts.maskBuffer?.byteLength ?? 0)
  );
}

async function pruneOldProjects(db: IDBDatabase, maxKeep: number): Promise<void> {
  const [all, artifacts] = await Promise.all([readProjects(db), readArtifacts(db)]);
  const stale = new Set(selectProjectsToPrune(all, maxKeep));
  const sizes = new Map<string, number>();
  for (const record of all) sizes.set(record.id, record.thumbnailBlob?.size ?? 0);
  for (const item of artifacts) sizes.set(item.id, (sizes.get(item.id) ?? 0) + artifactBytes(item));
  for (const id of selectProjectsToPruneByBytes(
    all.filter((record) => !stale.has(record.id)),
    sizes,
    MAX_STORED_BYTES,
  )) {
    stale.add(id);
  }
  if (!stale.size) return;
  const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
  for (const id of stale) {
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.objectStore(STORE_ARTIFACTS).delete(id);
  }
  await transactionDone(tx);
}

export async function saveWorkspaceItem(
  meta: ProjectRecord,
  artifacts: ProjectArtifacts,
): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openWorkspaceDB();
  try {
    const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(meta);
    tx.objectStore(STORE_ARTIFACTS).put(artifacts);
    await transactionDone(tx);
    await pruneOldProjects(db, MAX_STORED_PROJECTS);
  } finally {
    db.close();
  }
}

export async function listProjects(): Promise<ProjectRecord[]> {
  if (!hasIndexedDb()) return [];
  const db = await openWorkspaceDB();
  try {
    const items = await readProjects(db);
    return items.reverse();
  } finally {
    db.close();
  }
}

export async function loadProjectArtifacts(id: string): Promise<ProjectArtifacts | null> {
  if (!hasIndexedDb()) return null;
  const db = await openWorkspaceDB();
  try {
    return await new Promise<ProjectArtifacts | null>((resolve, reject) => {
      const tx = db.transaction(STORE_ARTIFACTS, 'readonly');
      const req = tx.objectStore(STORE_ARTIFACTS).get(id);
      req.onsuccess = () => resolve((req.result as ProjectArtifacts) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function updateProjectMaskSettings(
  id: string,
  maskThreshold: number,
  maskFeather: number,
): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openWorkspaceDB();
  try {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    const store = tx.objectStore(STORE_PROJECTS);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const record = getReq.result as ProjectRecord | undefined;
      if (!record) return;
      record.maskThreshold = maskThreshold;
      record.maskFeather = maskFeather;
      record.updatedAt = Date.now();
      store.put(record);
    };
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteProject(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openWorkspaceDB();
  try {
    const tx = db.transaction([STORE_PROJECTS, STORE_ARTIFACTS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.objectStore(STORE_ARTIFACTS).delete(id);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}
