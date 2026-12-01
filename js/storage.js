(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});

  const DB_NAME = 'ExpenseLedgerDB';
  const DB_VERSION = 1;
  const LEDGER_STORE = 'ledger';
  const RECEIPT_STORE = 'receipts';
  const META_STORE = 'meta';
  const MIRROR_KEY = 'sk_personal_ledger_mirror_v1';
  const LEDGER_KEY = 'primary_ledger';

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((rawResolve) => {
      if (!global.indexedDB) {
        rawResolve(null);
        return;
      }
      // Some browsers (private modes, locked profiles, headless) never answer
      // the open request. Don't leave the app on a blank screen: after a short
      // wait, continue without IndexedDB and rely on the localStorage mirror.
      let settled = false;
      const resolve = (value) => {
        if (settled) return;
        settled = true;
        global.clearTimeout(openTimer);
        rawResolve(value);
      };
      const openTimer = global.setTimeout(() => {
        if (global.console) global.console.warn('[Ledger] IndexedDB did not respond; using local mirror storage.');
        resolve(null);
      }, 4000);
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(LEDGER_STORE)) {
            db.createObjectStore(LEDGER_STORE);
          }
          if (!db.objectStoreNames.contains(RECEIPT_STORE)) {
            db.createObjectStore(RECEIPT_STORE);
          }
          if (!db.objectStoreNames.contains(META_STORE)) {
            db.createObjectStore(META_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function idbGet(storeName, key) {
    return openDB().then((db) => {
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get(key);
          req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    });
  }

  function idbPut(storeName, key, value) {
    return openDB().then((db) => {
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(value, key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }

  function idbDelete(storeName, key) {
    return openDB().then((db) => {
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).delete(key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    });
  }

  function idbGetAllMap(storeName) {
    return openDB().then((db) => {
      if (!db) return {};
      return new Promise((resolve) => {
        try {
          const out = {};
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).openCursor();
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              out[cursor.key] = cursor.value;
              cursor.continue();
            } else {
              resolve(out);
            }
          };
          req.onerror = () => resolve({});
        } catch (_) {
          resolve({});
        }
      });
    });
  }

  function readMirror() {
    try {
      const raw = global.localStorage.getItem(MIRROR_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeMirror(data) {
    try {
      const json = JSON.stringify(data);
      // Guard against exceeding typical 5MB localStorage limit
      if (json.length < 3600000) {
        global.localStorage.setItem(MIRROR_KEY, json);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  async function writeOpfsSnapshot(data) {
    try {
      if (!global.navigator || !global.navigator.storage || !global.navigator.storage.getDirectory) {
        return false;
      }
      const root = await global.navigator.storage.getDirectory();
      const handle = await root.getFileHandle('ledger-autosave.json', { create: true });
      if (typeof handle.createWritable !== 'function') return false;
      const writable = await handle.createWritable();
      await writable.write(JSON.stringify(data));
      await writable.close();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function readOpfsSnapshot() {
    try {
      if (!global.navigator || !global.navigator.storage || !global.navigator.storage.getDirectory) {
        return null;
      }
      const root = await global.navigator.storage.getDirectory();
      const handle = await root.getFileHandle('ledger-autosave.json');
      const file = await handle.getFile();
      const text = await file.text();
      return text ? JSON.parse(text) : null;
    } catch (_) {
      return null;
    }
  }

  async function loadLedger() {
    const idbData = await idbGet(LEDGER_STORE, LEDGER_KEY);
    const mirrorData = readMirror();
    if (idbData && typeof idbData === 'object') {
      // If a previous session could only write the mirror (IndexedDB unavailable),
      // the mirror is newer — prefer it so no entries are lost.
      const idbAt = Date.parse(idbData.updatedAt || '') || 0;
      const mirrorAt = mirrorData && typeof mirrorData === 'object' ? (Date.parse(mirrorData.updatedAt || '') || 0) : 0;
      if (mirrorAt > idbAt) {
        await idbPut(LEDGER_STORE, LEDGER_KEY, mirrorData);
        return { data: mirrorData, source: 'Local Mirror (newer)' };
      }
      // Refresh localStorage mirror silently if missing
      if (!mirrorData) writeMirror(idbData);
      return { data: idbData, source: 'IndexedDB' };
    }

    if (mirrorData && typeof mirrorData === 'object') {
      await idbPut(LEDGER_STORE, LEDGER_KEY, mirrorData);
      return { data: mirrorData, source: 'Local Mirror Recovery' };
    }

    const opfsData = await readOpfsSnapshot();
    if (opfsData && typeof opfsData === 'object') {
      await idbPut(LEDGER_STORE, LEDGER_KEY, opfsData);
      writeMirror(opfsData);
      return { data: opfsData, source: 'OPFS Snapshot Recovery' };
    }

    return { data: null, source: 'Fresh Setup' };
  }

  let opfsTimer = null;

  async function saveLedger(data) {
    const payload = { ...data, updatedAt: new Date().toISOString() };
    const idbOk = await idbPut(LEDGER_STORE, LEDGER_KEY, payload);
    const mirrorOk = writeMirror(payload);

    if (opfsTimer) global.clearTimeout(opfsTimer);
    opfsTimer = global.setTimeout(() => {
      writeOpfsSnapshot(payload);
    }, 1200);

    return { idbOk, mirrorOk };
  }

  async function saveReceipt(id, dataUrl) {
    if (!id || !dataUrl) return false;
    return idbPut(RECEIPT_STORE, id, dataUrl);
  }

  async function getReceipt(id) {
    if (!id) return null;
    return idbGet(RECEIPT_STORE, id);
  }

  async function deleteReceipt(id) {
    if (!id) return false;
    return idbDelete(RECEIPT_STORE, id);
  }

  async function getAllReceipts() {
    return idbGetAllMap(RECEIPT_STORE);
  }

  async function savePreRestoreSnapshot(data) {
    return idbPut(META_STORE, 'pre_restore_snapshot', {
      savedAt: new Date().toISOString(),
      data
    });
  }

  async function getPreRestoreSnapshot() {
    return idbGet(META_STORE, 'pre_restore_snapshot');
  }

  async function setLinkedFileHandle(handle) {
    return idbPut(META_STORE, 'linked_backup_handle', handle || null);
  }

  async function getLinkedFileHandle() {
    return idbGet(META_STORE, 'linked_backup_handle');
  }

  async function getStorageDiagnostics() {
    let persisted = false;
    let persistSupported = false;
    let usageBytes = null;
    let quotaBytes = null;

    if (global.navigator && global.navigator.storage) {
      if (typeof global.navigator.storage.persisted === 'function') {
        persistSupported = true;
        try {
          persisted = await global.navigator.storage.persisted();
        } catch (_) {}
      }
      if (typeof global.navigator.storage.estimate === 'function') {
        try {
          const est = await global.navigator.storage.estimate();
          usageBytes = est.usage ?? null;
          quotaBytes = est.quota ?? null;
        } catch (_) {}
      }
    }

    const db = await openDB();
    const mirrorRaw = global.localStorage ? global.localStorage.getItem(MIRROR_KEY) : null;
    const opfsSupported = Boolean(global.navigator && global.navigator.storage && global.navigator.storage.getDirectory);

    return {
      indexedDBAvailable: Boolean(db),
      localMirrorSizeBytes: mirrorRaw ? mirrorRaw.length : 0,
      opfsSupported,
      persistSupported,
      persisted,
      usageBytes,
      quotaBytes,
      fileSystemAccessSupported: typeof global.showSaveFilePicker === 'function'
    };
  }

  async function requestPersistence() {
    if (global.navigator && global.navigator.storage && typeof global.navigator.storage.persist === 'function') {
      try {
        return await global.navigator.storage.persist();
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  // Fallback pure-JS SHA-256 for non-HTTPS LAN contexts where crypto.subtle is unavailable
  function sha256Fallback(ascii) {
    function rightRotate(value, amount) {
      return (value >>> amount) | (value << (32 - amount));
    }
    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words = [];
    const asciiBitLength = ascii.length * 8;
    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (let i = 0; i < ascii.length; i++) {
      const j = ascii.charCodeAt(i);
      words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (let j = 0; j < words.length;) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const temp1 = hash[7] + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) | 0);
        const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result += ((b < 16) ? 0 : '') + b.toString(16);
      }
    }
    return result;
  }

  async function hashPin(pin, salt) {
    const input = String(salt || 'ledger') + ':' + String(pin || '');
    if (global.crypto && global.crypto.subtle && global.TextEncoder) {
      try {
        const bytes = new TextEncoder().encode(input);
        const digest = await global.crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      } catch (_) {}
    }
    return sha256Fallback(input);
  }

  App.storage = {
    loadLedger,
    saveLedger,
    saveReceipt,
    getReceipt,
    deleteReceipt,
    getAllReceipts,
    savePreRestoreSnapshot,
    getPreRestoreSnapshot,
    setLinkedFileHandle,
    getLinkedFileHandle,
    getStorageDiagnostics,
    requestPersistence,
    hashPin
  };
})(window);
