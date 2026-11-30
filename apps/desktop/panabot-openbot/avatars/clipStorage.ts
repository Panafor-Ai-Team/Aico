const DATABASE = 'panabot-portrait-clips-v4';
const STORE = 'clips';
const MAX_SAVED_CLIPS = 12;

interface SavedClip {
  image: Blob;
  key: string;
  updatedAt: number;
}

let database: Promise<IDBDatabase | undefined> | undefined;

function openDatabase() {
  database ??= new Promise((resolve) => {
    if (!window.indexedDB) return resolve(undefined);
    const request = window.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore(STORE, { keyPath: 'key' })
        .createIndex('updatedAt', 'updatedAt');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(undefined);
  });
  return database;
}

export async function restoreClip(key: string) {
  const db = await openDatabase();
  if (!db) return;
  return new Promise<Blob | undefined>((resolve) => {
    const request = db.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve((request.result as SavedClip | undefined)?.image);
    request.onerror = () => resolve(undefined);
  });
}

export async function saveClip(key: string, image: Blob) {
  const db = await openDatabase();
  if (!db) return;
  const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
  store.put({ key, image, updatedAt: Date.now() } satisfies SavedClip);
  const request = store.index('updatedAt').getAllKeys();
  request.onsuccess = () => {
    for (const old of request.result.slice(0, -MAX_SAVED_CLIPS)) store.delete(old);
  };
}
