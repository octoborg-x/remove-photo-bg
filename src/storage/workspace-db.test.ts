import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_STORED_BYTES,
  MAX_STORED_PROJECTS,
  loadProjectArtifacts,
  listProjects,
  saveWorkspaceItem,
  selectProjectsToPrune,
  selectProjectsToPruneByBytes,
  type ProjectArtifacts,
  type ProjectRecord,
} from './workspace-db';

const DB_NAME = 'remove-bg-workspace';

function resetDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

function record(id: string, updatedAt: number): ProjectRecord {
  return {
    id,
    name: `${id}.png`,
    createdAt: updatedAt,
    updatedAt,
    width: 640,
    height: 480,
    modelId: 'birefnet-512',
    provider: 'wasm',
    inferenceMs: 1234,
    maskThreshold: 12,
    maskFeather: 4,
    thumbnailBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }),
  };
}

function artifacts(id: string): ProjectArtifacts {
  return {
    id,
    sourceBlob: new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'image/png' }),
    maskBuffer: new Uint8Array(512 * 512).fill(128).buffer,
    maskWidth: 512,
    maskHeight: 512,
    maskFullRes: false,
    inputSize: 512,
  };
}

async function bytes(blob: Blob): Promise<number[]> {
  return [...new Uint8Array(await blob.arrayBuffer())];
}

beforeEach(async () => {
  await resetDatabase();
});

describe('workspace IndexedDB', () => {
  it('round-trips the source blob and the 512 mask', async () => {
    await saveWorkspaceItem(record('a', 100), artifacts('a'));

    const [meta] = await listProjects();
    expect(meta.id).toBe('a');
    expect(meta.maskThreshold).toBe(12);

    const stored = await loadProjectArtifacts('a');
    expect(stored).not.toBeNull();
    expect(await bytes(stored!.sourceBlob)).toEqual([9, 8, 7, 6]);
    expect(new Uint8Array(stored!.maskBuffer)[0]).toBe(128);
    expect(stored!.maskBuffer.byteLength).toBe(512 * 512);
    expect(stored!.inputSize).toBe(512);
  });

  it('lists the newest project first', async () => {
    await saveWorkspaceItem(record('old', 100), artifacts('old'));
    await saveWorkspaceItem(record('new', 200), artifacts('new'));
    expect((await listProjects()).map((item) => item.id)).toEqual(['new', 'old']);
  });

  it('prunes the oldest project and its artifacts past the budget', async () => {
    for (let i = 0; i < MAX_STORED_PROJECTS + 2; i += 1) {
      await saveWorkspaceItem(record(`p${i}`, i), artifacts(`p${i}`));
    }
    const projects = await listProjects();
    expect(projects).toHaveLength(MAX_STORED_PROJECTS);
    expect(projects.some((item) => item.id === 'p0')).toBe(false);
    expect(projects.some((item) => item.id === 'p1')).toBe(false);
    expect(await loadProjectArtifacts('p0')).toBeNull();
    expect(await loadProjectArtifacts(`p${MAX_STORED_PROJECTS + 1}`)).not.toBeNull();
  });
});

describe('selectProjectsToPrune', () => {
  it('keeps the most recently updated records', () => {
    const records = [
      { id: 'a', updatedAt: 1 },
      { id: 'b', updatedAt: 3 },
      { id: 'c', updatedAt: 2 },
    ];
    expect(selectProjectsToPrune(records, 2)).toEqual(['a']);
    expect(selectProjectsToPrune(records, 3)).toEqual([]);
  });

  it('prunes older records that no longer fit the byte budget', () => {
    const records = [
      { id: 'a', updatedAt: 1 },
      { id: 'b', updatedAt: 3 },
      { id: 'c', updatedAt: 2 },
    ];
    const sizes = new Map([
      ['a', 60],
      ['b', 50],
      ['c', 10],
    ]);
    // Newest (b) is always kept; c fits beside it, a would overflow.
    expect(selectProjectsToPruneByBytes(records, sizes, 100)).toEqual(['a']);
    expect(selectProjectsToPruneByBytes(records, sizes, 200)).toEqual([]);
  });

  it('keeps the newest project even when it alone exceeds the budget', () => {
    const records = [
      { id: 'a', updatedAt: 1 },
      { id: 'b', updatedAt: 2 },
    ];
    const sizes = new Map([
      ['a', 10],
      ['b', 200],
    ]);
    expect(selectProjectsToPruneByBytes(records, sizes, 100)).toEqual(['a']);
  });

  it('keeps ten large library photos inside the default byte budget', () => {
    const records = Array.from({ length: 10 }, (_, index) => ({
      id: `photo-${index}`,
      updatedAt: index,
    }));
    const sizes = new Map(records.map((record) => [record.id, 40 * 1024 * 1024]));
    expect(selectProjectsToPruneByBytes(records, sizes, MAX_STORED_BYTES)).toEqual([]);
  });
});
