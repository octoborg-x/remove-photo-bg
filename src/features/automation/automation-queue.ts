// Pure batch-queue helpers for the Automation tab: combines images picked
// from the Session Library with files or folders chosen directly from disk.
// The queue has no fixed cap; the runner still processes one image at a time
// so a large catalogue cannot exhaust memory.

/** Default capacity: unbounded. An explicit limit is only used by tests. */
const UNBOUNDED = Number.POSITIVE_INFINITY;

export interface AutomationLibrarySource {
  id: number;
  name: string;
  width: number;
  height: number;
  previewUrl: string;
  hasCutout: boolean;
  blob?: Blob;
}

export interface AutomationQueueItem {
  id: string;
  source: 'library' | 'file';
  libraryId?: number;
  name: string;
  width: number;
  height: number;
  previewUrl: string;
  hasCutout: boolean;
  blob?: Blob;
}

export interface QueueAppendResult {
  nextQueue: AutomationQueueItem[];
  addedCount: number;
  skippedOverflow: number;
  skippedDuplicate: number;
}

const IMAGE_MIME_RE = /^image\/(png|jpeg|webp)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

export function isSupportedImageFile(name: string, mimeType: string): boolean {
  if (mimeType && IMAGE_MIME_RE.test(mimeType)) return true;
  return IMAGE_EXT_RE.test(name);
}

export function remainingQueueCapacity(
  queue: readonly AutomationQueueItem[],
  limit: number = UNBOUNDED,
): number {
  return Math.max(0, limit - queue.length);
}

export function appendLibraryToQueue(
  queue: readonly AutomationQueueItem[],
  items: readonly AutomationLibrarySource[],
  limit: number = UNBOUNDED,
): QueueAppendResult {
  const existingLibraryIds = new Set(
    queue.map((item) => item.libraryId).filter((id): id is number => typeof id === 'number'),
  );
  const nextQueue = [...queue];
  let addedCount = 0;
  let skippedOverflow = 0;
  let skippedDuplicate = 0;

  for (const item of items) {
    if (existingLibraryIds.has(item.id)) {
      skippedDuplicate += 1;
      continue;
    }
    if (nextQueue.length >= limit) {
      skippedOverflow += 1;
      continue;
    }
    existingLibraryIds.add(item.id);
    nextQueue.push({
      id: `lib-${item.id}`,
      source: 'library',
      libraryId: item.id,
      name: item.name,
      width: item.width,
      height: item.height,
      previewUrl: item.previewUrl,
      hasCutout: item.hasCutout,
      blob: item.blob,
    });
    addedCount += 1;
  }

  return { nextQueue, addedCount, skippedOverflow, skippedDuplicate };
}

export interface AutomationFileSource {
  id: string;
  name: string;
  width: number;
  height: number;
  previewUrl: string;
  blob?: Blob;
}

export function appendFilesToQueue(
  queue: readonly AutomationQueueItem[],
  items: readonly AutomationFileSource[],
  limit: number = UNBOUNDED,
): QueueAppendResult {
  const nextQueue = [...queue];
  let addedCount = 0;
  let skippedOverflow = 0;

  for (const item of items) {
    if (nextQueue.length >= limit) {
      skippedOverflow += 1;
      continue;
    }
    nextQueue.push({
      id: item.id,
      source: 'file',
      name: item.name,
      width: item.width,
      height: item.height,
      previewUrl: item.previewUrl,
      hasCutout: false,
      blob: item.blob,
    });
    addedCount += 1;
  }

  return { nextQueue, addedCount, skippedOverflow, skippedDuplicate: 0 };
}

export function removeQueueItem(
  queue: readonly AutomationQueueItem[],
  id: string,
): { nextQueue: AutomationQueueItem[]; removed: AutomationQueueItem | null } {
  const removed = queue.find((item) => item.id === id) ?? null;
  if (!removed) return { nextQueue: [...queue], removed: null };
  return { nextQueue: queue.filter((item) => item.id !== id), removed };
}
