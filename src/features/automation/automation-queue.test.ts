import { describe, it, expect } from 'vitest';
import {
  appendFilesToQueue,
  appendLibraryToQueue,
  isSupportedImageFile,
  remainingQueueCapacity,
  removeQueueItem,
  type AutomationQueueItem,
} from './automation-queue';

describe('automation-queue', () => {
  it('accepts an unbounded queue across Library and local files/folder additions', () => {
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
    expect(remainingQueueCapacity(first.nextQueue)).toBe(Number.POSITIVE_INFINITY);

    // Re-adding duplicates from Library does not consume slots.
    const dup = appendLibraryToQueue(first.nextQueue, libraryBatch.slice(0, 5));
    expect(dup.addedCount).toBe(0);
    expect(dup.skippedDuplicate).toBe(5);
    expect(dup.nextQueue).toHaveLength(30);

    // A folder of 25 files is added in full: there is no batch cap.
    const folderFiles = Array.from({ length: 25 }, (_, i) => ({
      id: `file-${i + 1}`,
      name: `folder-${i + 1}.jpg`,
      width: 1000,
      height: 1000,
      previewUrl: `blob:file-${i + 1}`,
    }));

    const completed = appendFilesToQueue(first.nextQueue, folderFiles);
    expect(completed.addedCount).toBe(25);
    expect(completed.skippedOverflow).toBe(0);
    expect(completed.nextQueue).toHaveLength(55);
  });

  it('honours an explicit capacity when a caller supplies one', () => {
    const files = Array.from({ length: 5 }, (_, i) => ({
      id: `file-${i + 1}`,
      name: `folder-${i + 1}.jpg`,
      width: 1000,
      height: 1000,
      previewUrl: `blob:file-${i + 1}`,
    }));
    const res = appendFilesToQueue([], files, 2);
    expect(res.addedCount).toBe(2);
    expect(res.skippedOverflow).toBe(3);
    expect(remainingQueueCapacity(res.nextQueue, 2)).toBe(0);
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
