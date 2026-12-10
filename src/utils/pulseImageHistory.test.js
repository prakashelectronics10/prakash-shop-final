import { cacheSentImages, restoreSentImages, removeCachedImages } from "./pulseImageHistory";

function fakeIndexedDB() {
  const records = new Map();
  const descriptors = ["indexedDB", "IDBKeyRange"].map((name) => [name, Object.getOwnPropertyDescriptor(window, name)]);
  const upgrade = jest.fn();
  const db = {
    createObjectStore: () => ({ createIndex: upgrade }),
    close: jest.fn(),
    transaction() {
      let pending = 0;
      let completeTimer;
      const tx = {
        objectStore: () => store,
        abort: () => tx.onabort?.(),
      };
      const finish = () => {
        clearTimeout(completeTimer);
        completeTimer = setTimeout(() => { if (!pending) tx.oncomplete?.(); }, 0);
      };
      const request = (callback) => {
        pending++;
        const result = {};
        queueMicrotask(() => {
          result.result = callback();
          result.onsuccess?.();
          pending--;
          finish();
        });
        return result;
      };
      const store = {
        put: (record) => request(() => records.set(record.key, { ...record })),
        get: (key) => request(() => records.get(key)),
        delete: (key) => request(() => records.delete(key)),
        index: () => ({ openCursor: (threshold) => request(() => {
          for (const [key, record] of records) if (record.expiresAt <= threshold) records.delete(key);
          return null;
        }) }),
      };
      finish();
      return tx;
    },
  };
  let versioned = false;
  Object.defineProperty(window, "indexedDB", { configurable: true, value: {
    open: () => {
      const request = { result: db };
      queueMicrotask(() => {
        if (!versioned) { request.onupgradeneeded(); versioned = true; }
        request.onsuccess();
      });
      return request;
    },
  } });
  Object.defineProperty(window, "IDBKeyRange", { configurable: true, value: { upperBound: (value) => value } });
  return {
    records,
    restore() {
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(window, name, descriptor);
        else delete window[name];
      }
    },
  };
}

test("cache stores full image data separately, restores requested keys only, and deletes by key", async () => {
  const fixture = fakeIndexedDB();
  const first = "data:image/png;base64,YQ==", second = "data:image/webp;base64,Yg==";
  try {
    await cacheSentImages([{ cacheKey: "chatA:1", preview: first }, { cacheKey: "chatB:2", preview: second }, { cacheKey: "unsafe", preview: "https://example.com/img.png" }]);
    expect(fixture.records.size).toBe(2);
    expect(await restoreSentImages(["chatA:1", "missing"])).toEqual(new Map([["chatA:1", first]]));
    await removeCachedImages(["chatA:1"]);
    expect(await restoreSentImages(["chatA:1", "chatB:2"])).toEqual(new Map([["chatB:2", second]]));
  } finally { fixture.restore(); }
});

test("stale unreferenced cached images expire when storage is used again", async () => {
  const fixture = fakeIndexedDB();
  try {
    fixture.records.set("old", { key: "old", preview: "data:image/png;base64,YQ==", expiresAt: Date.now() - 1 });
    await cacheSentImages([{ cacheKey: "new", preview: "data:image/png;base64,Yg==" }]);
    expect(fixture.records.has("old")).toBe(false);
    expect(fixture.records.has("new")).toBe(true);
  } finally { fixture.restore(); }
});
