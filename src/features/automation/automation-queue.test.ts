import { describe, it, expect } from 'vitest';
import {
  AUTOMATION_QUEUE_LIMIT,
  appendFilesToQueue,
  appendLibraryToQueue,
  isSupportedImageFile,
  remainingQueueCapacity,
  removeQueueItem,
  type AutomationQueueItem,
} from './automation-queue';

describe('automation-queue', () => {
  it('caps the queue at 50 items across Library and local files/folder additions', () => {
    expect(AUTOMATION_QUEUE_LIMIT).toBe(50);

    const libraryBatch = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      name: `lib-${i + 1}.png`,
      width: 800,
      height: 800,
      previewUrl: `blob:lib-${i + 1}`,
      hasCutout: true,
    }));

    const first = appendLibraryToQueue([], libraryBatch);
    expect(first.addedCount).toBe(30);
    expect(first.skippedOverflow).toBe(0);
    expect(remainingQueueCapacity(first.nextQueue)).toBe(20);

    // Re-adding duplicates from Library does not consume slots.
    const dup = appendLibraryToQueue(first.nextQueue, libraryBatch.slice(0, 5));
    expect(dup.addedCount).toBe(0);
    expect(dup.skippedDuplicate).toBe(5);
    expect(dup.nextQueue).toHaveLength(30);

    // Completing the remaining 20 slots from a folder of 25 files stops cleanly at 50.
    const folderFiles = Array.from({ length: 25 }, (_, i) => ({
      id: `file-${i + 1}`,
      name: `folder-${i + 1}.jpg`,
      width: 1000,
      height: 1000,
      previewUrl: `blob:file-${i + 1}`,
    }));

    const completed = appendFilesToQueue(first.nextQueue, folderFiles);
    expect(completed.addedCount).toBe(20);
    expect(completed.skippedOverflow).toBe(5);
    expect(completed.nextQueue).toHaveLength(50);
    expect(remainingQueueCapacity(completed.nextQueue)).toBe(0);
  });

  it('removes individual items and frees capacity', () => {
    const queue: AutomationQueueItem[] = [
      {
        id: 'lib-1',
        source: 'library',
        libraryId: 1,
        name: 'a.png',
        width: 100,
        height: 100,
        previewUrl: 'blob:a',
        hasCutout: true,
      },
      {
        id: 'file-1',
        source: 'file',
        name: 'b.jpg',
        width: 100,
        height: 100,
        previewUrl: 'blob:b',
        hasCutout: false,
      },
    ];
    const res = removeQueueItem(queue, 'lib-1');
    expect(res.removed?.id).toBe('lib-1');
    expect(res.nextQueue.map((q) => q.id)).toEqual(['file-1']);
  });

  it('filters folder uploads to supported PNG/JPG/WebP images', () => {
    expect(isSupportedImageFile('photo.jpg', 'image/jpeg')).toBe(true);
    expect(isSupportedImageFile('cut.webp', '')).toBe(true);
    expect(isSupportedImageFile('item.PNG', '')).toBe(true);
    expect(isSupportedImageFile('.DS_Store', '')).toBe(false);
    expect(isSupportedImageFile('notes.txt', 'text/plain')).toBe(false);
  });
});
