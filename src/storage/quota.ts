// Requests durable storage and reports how much of the device quota the app
// uses. Best-effort: browsers may refuse persistence (private mode, low
// engagement) or omit the estimate API, and neither case is an error.

export interface StorageHealth {
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
}

export async function ensurePersistentStorage(): Promise<StorageHealth> {
  let persisted = false;
  if (navigator.storage?.persist) {
    try {
      persisted = await navigator.storage.persist();
    } catch {
      persisted = false;
    }
  }

  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
    return { persisted, usageBytes: usage, quotaBytes: quota, percentUsed };
  }

  return { persisted, usageBytes: 0, quotaBytes: 0, percentUsed: 0 };
}
