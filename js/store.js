/* ScannerForge — local persistence (IndexedDB). Nothing leaves the device here. */
(function (global) {
  const DB_NAME = "scannerforge";
  const DB_VERSION = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("pages")) db.createObjectStore("pages", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(storeName, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(storeName, mode);
      const store = t.objectStore(storeName);
      let out;
      try { out = fn(store); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const Store = {
    async getSetting(key, fallback) {
      const v = await tx("kv", "readonly", (s) => s.get(key));
      return v === undefined ? fallback : v;
    },
    async setSetting(key, value) {
      return tx("kv", "readwrite", (s) => s.put(value, key));
    },
    async allPages() {
      const rows = await tx("pages", "readonly", (s) => s.getAll());
      return (rows || []).sort((a, b) => a.order - b.order);
    },
    async putPage(page) {
      return tx("pages", "readwrite", (s) => s.put(page));
    },
    async deletePage(id) {
      return tx("pages", "readwrite", (s) => s.delete(id));
    },
    async clearPages() {
      return tx("pages", "readwrite", (s) => s.clear());
    },
    async clearAll() {
      await tx("pages", "readwrite", (s) => s.clear());
      await tx("kv", "readwrite", (s) => s.clear());
    },
  };

  global.Store = Store;
})(window);
