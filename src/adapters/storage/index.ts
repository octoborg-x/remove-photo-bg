/** Storage adapter interface for persistence abstraction */

export interface StorageAdapter {
  /** Save a value by key */
  set(key: string, value: unknown): Promise<void>;
  
  /** Get a value by key */
  get<T>(key: string): Promise<T | null>;
  
  /** Delete a value by key */
  delete(key: string): Promise<void>;
  
  /** Clear all storage */
  clear(): Promise<void>;
  
  /** Get all keys */
  keys(): Promise<string[]>;
}

/** Browser localStorage adapter */
export class LocalStorageAdapter implements StorageAdapter {
  async set(key: string, value: unknown): Promise<void> {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // Handle quota exceeded, etc.
      console.warn('localStorage set failed:', e);
    }
  }
  
  async get<T>(key: string): Promise<T | null> {
    try {
      const item = localStorage.getItem(key);
      return item ? JSON.parse(item) : null;
    } catch {
      return null;
    }
  }
  
  async delete(key: string): Promise<void> {
    localStorage.removeItem(key);
  }
  
  async clear(): Promise<void> {
    localStorage.clear();
  }
  
  async keys(): Promise<string[]> {
    return Object.keys(localStorage);
  }
}

/** Browser sessionStorage adapter */
export class SessionStorageAdapter implements StorageAdapter {
  async set(key: string, value: unknown): Promise<void> {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn('sessionStorage set failed:', e);
    }
  }
  
  async get<T>(key: string): Promise<T | null> {
    try {
      const item = sessionStorage.getItem(key);
      return item ? JSON.parse(item) : null;
    } catch {
      return null;
    }
  }
  
  async delete(key: string): Promise<void> {
    sessionStorage.removeItem(key);
  }
  
  async clear(): Promise<void> {
    sessionStorage.clear();
  }
  
  async keys(): Promise<string[]> {
    return Object.keys(sessionStorage);
  }
}

/** IndexedDB adapter for large blobs */
export class IndexedDBAdapter implements StorageAdapter {
  private db: IDBDatabase | null = null;
  private readonly dbName: string;
  private readonly storeName: string;
  
  constructor(dbName = 'smartcut-storage', storeName = 'blobs') {
    this.dbName = dbName;
    this.storeName = storeName;
  }
  
  private async ensureDB(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, 1);
      
      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
      };
      
      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };
      
      request.onerror = () => reject(request.error);
    });
  }
  
  async set(key: string, value: unknown): Promise<void> {
    const db = await this.ensureDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const request = store.put(value, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
  
  async get<T>(key: string): Promise<T | null> {
    const db = await this.ensureDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result as T | null);
      request.onerror = () => reject(request.error);
    });
  }
  
  async delete(key: string): Promise<void> {
    const db = await this.ensureDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const request = store.delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
  
  async clear(): Promise<void> {
    const db = await this.ensureDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }
  
  async keys(): Promise<string[]> {
    const db = await this.ensureDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const store = tx.objectStore(this.storeName);
      const request = store.getAllKeys();
      request.onsuccess = () => resolve(request.result as string[]);
      request.onerror = () => reject(request.error);
    });
  }
}

/** In-memory adapter for testing */
export class MemoryStorageAdapter implements StorageAdapter {
  private store = new Map<string, unknown>();
  
  async set(key: string, value: unknown): Promise<void> {
    this.store.set(key, value);
  }
  
  async get<T>(key: string): Promise<T | null> {
    return (this.store.get(key) as T) || null;
  }
  
  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
  
  async clear(): Promise<void> {
    this.store.clear();
  }
  
  async keys(): Promise<string[]> {
    return Array.from(this.store.keys());
  }
}