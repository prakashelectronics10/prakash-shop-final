// Keep large images out of the synchronous, small sessionStorage quota. Only
// opaque keys live in the temporary chat history; the image cache is device-local.
const DB_NAME = "prakash-pulse-image-history";
const STORE = "images";
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

function openCache() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error("Image storage unavailable"));
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex("expiresAt", "expiresAt");
    };
    let blocked = false;
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("Image storage blocked")); };
  });
}

async function withCache(action) {
  const db = await openCache();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error("Image storage interrupted"));
      try { result = action(tx.objectStore(STORE)); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally { db.close(); }
}

function prune(store, now, keep = new Set()) {
  const cursor = store.index("expiresAt").openCursor(IDBKeyRange.upperBound(now));
  cursor.onsuccess = () => {
    if (!cursor.result) return;
    if (!keep.has(cursor.result.primaryKey)) cursor.result.delete();
    cursor.result.continue();
  };
}

function validPreview(value) {
  return typeof value === "string" && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(value);
}

export function cacheSentImages(images) {
  if (!images.length) return Promise.resolve();
  return withCache((store) => {
    const now = Date.now();
    for (const image of images) {
      if (image.cacheKey && validPreview(image.preview)) {
        store.put({ key: image.cacheKey, preview: image.preview, expiresAt: now + MAX_AGE });
      }
    }
    prune(store, now);
  });
}

export function restoreSentImages(keys) {
  if (!keys.length) return Promise.resolve(new Map());
  return withCache((store) => {
    const found = new Map();
    const now = Date.now();
    for (const key of new Set(keys)) {
      const request = store.get(key);
      request.onsuccess = () => {
        const record = request.result;
        if (!record || !validPreview(record.preview)) return;
        found.set(key, record.preview);
        store.put({ ...record, expiresAt: now + MAX_AGE });
      };
    }
    prune(store, now, new Set(keys));
    return found;
  });
}

export function removeCachedImages(keys) {
  if (!keys.length) return Promise.resolve();
  return withCache((store) => {
    for (const key of new Set(keys)) store.delete(key);
  });
}
