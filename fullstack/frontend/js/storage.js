(function (global) {
  'use strict';

  // Server-backed storage. Same public surface as the static build, but the ledger,
  // receipts, safety snapshot and PIN live in the Python/SQLite backend.
  const App = (global.LedgerApp = global.LedgerApp || {});

  let revision = 0; // server revision our in-memory ledger is based on
  let saveQueue = Promise.resolve();
  let conflictRevision = null; // server revision reported by the last 409

  async function api(method, path, body) {
    const init = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await global.fetch('/api' + path, init);
    let data = null;
    try { data = await res.json(); } catch (_) { /* empty body */ }
    return { ok: res.ok, status: res.status, data, headers: res.headers };
  }

  // ---- auth --------------------------------------------------------------
  async function getAuthStatus() {
    const r = await api('GET', '/auth/status');
    return r.ok ? r.data : { pinEnabled: false, pinLength: 0, authenticated: true };
  }

  async function login(pin) {
    const r = await api('POST', '/auth/login', { pin: String(pin || '') });
    if (r.ok) return { ok: true };
    return { ok: false, status: r.status, message: (r.data && r.data.detail) || 'Could not sign in.' };
  }

  // Re-lock with the PIN (the account stays signed in).
  async function logout() {
    await saveQueue.catch(() => {}); // let queued saves reach the server while still unlocked
    try { await api('POST', '/auth/lock'); } catch (_) { /* offline: nothing to end */ }
  }

  // ---- accounts ----------------------------------------------------------
  async function me() {
    try {
      const r = await api('GET', '/account/me');
      return r.ok ? r.data : { authenticated: false, registrationOpen: true };
    } catch (_) {
      throw new Error('Cannot reach the Hishob server. Is it running?');
    }
  }

  async function accountCall(method, path, body) {
    const r = await api(method, path, body);
    if (r.ok) return { ok: true, data: r.data };
    return { ok: false, status: r.status, message: (r.data && typeof r.data.detail === 'string' && r.data.detail) || 'Something went wrong. Try again.' };
  }

  const register = (username, password) => accountCall('POST', '/account/register', { username, password });
  const accountLogin = (username, password) => accountCall('POST', '/account/login', { username, password });
  const accountLogout = () => accountCall('POST', '/account/logout').catch(() => ({ ok: false }));
  const changePassword = (currentPassword, newPassword) => accountCall('PUT', '/account/password', { currentPassword, newPassword });
  const deleteAccount = (password) => accountCall('DELETE', '/account', { password });


  async function setPin(pin) {
    const r = await api('PUT', '/auth/pin', { pin: String(pin || '') });
    if (!r.ok) throw new Error((r.data && r.data.detail) || 'Could not save the PIN.');
    return r.data;
  }

  async function removePin() {
    const r = await api('DELETE', '/auth/pin');
    if (!r.ok) throw new Error((r.data && r.data.detail) || 'Could not remove the PIN.');
  }

  // ---- ledger ------------------------------------------------------------
  async function loadLedger() {
    await saveQueue.catch(() => {}); // never read a copy older than an in-flight save
    let r;
    try {
      r = await api('GET', '/ledger');
    } catch (err) {
      throw new Error('Cannot reach the Hishob server. Is it running?');
    }
    if (r.status === 401 && r.data && r.data.detail === 'auth_required') throw new Error('Your session ended. Reload the page to sign in again.');
    if (r.status === 401) {
      // PIN-locked: hand back a stub so the app shows the PIN screen; the real
      // ledger is loaded after a successful login (see state.verifyPin).
      const st = await getAuthStatus();
      return { data: { settings: { pinEnabled: true, pinLength: st.pinLength || 0 } }, source: 'Locked (sign in to load)', locked: true };
    }
    if (!r.ok) throw new Error('Server error while loading data (' + r.status + ').');
    revision = r.data.revision || 0;
    if (!r.data.ledger) return { data: null, source: 'Fresh Setup' };
    return { data: r.data.ledger, source: 'SQLite database' };
  }

  async function doSave(data) {
    try {
      const r = await api('PUT', '/ledger', { ledger: data, baseRevision: revision });
      if (r.ok) {
        revision = r.data.revision;
        return { idbOk: true, mirrorOk: true, ok: true };
      }
      if (r.status === 409 && r.data && r.data.revision != null) conflictRevision = r.data.revision;
      const detail = r.data && typeof r.data.detail === 'string' ? r.data.detail : '';
      return { idbOk: false, mirrorOk: false, ok: false, status: r.status, conflict: r.status === 409,
        locked: r.status === 401 && detail === 'locked', authRequired: r.status === 401 && detail === 'auth_required',
        message: r.data && typeof r.data.detail === 'string' ? r.data.detail : '' };
    } catch (_) {
      return { idbOk: false, mirrorOk: false, ok: false, status: 0, offline: true };
    }
  }

  // After the user chooses "overwrite", base the next save on the server's current revision.
  function adoptServerRevision() {
    if (conflictRevision != null) revision = conflictRevision;
  }

  // Saves are serialised so each one carries the revision returned by the previous.
  function saveLedger(data) {
    const run = () => doSave(data);
    saveQueue = saveQueue.then(run, run);
    return saveQueue;
  }

  // ---- receipts ----------------------------------------------------------
  async function saveReceipt(id, dataUrl) {
    if (!id || !dataUrl) return false;
    try { return (await api('PUT', '/receipts/' + encodeURIComponent(id), { dataUrl })).ok; } catch (_) { return false; }
  }

  async function getReceipt(id) {
    if (!id) return null;
    try {
      const r = await api('GET', '/receipts/' + encodeURIComponent(id));
      return r.ok ? r.data.dataUrl : null;
    } catch (_) { return null; }
  }

  async function deleteReceipt(id) {
    if (!id) return false;
    try { return (await api('DELETE', '/receipts/' + encodeURIComponent(id))).ok; } catch (_) { return false; }
  }

  async function getAllReceipts() {
    try {
      const r = await api('GET', '/receipts');
      return r.ok ? r.data : {};
    } catch (_) { return {}; }
  }

  // ---- safety snapshot ---------------------------------------------------
  async function savePreRestoreSnapshot(data) {
    try { return (await api('PUT', '/snapshot', { data })).ok; } catch (_) { return false; }
  }

  async function getPreRestoreSnapshot() {
    try {
      const r = await api('GET', '/snapshot');
      return r.ok ? r.data.snapshot : null;
    } catch (_) { return null; }
  }

  // ---- linked backup file handle (browser-only; cannot be stored on a server) ----
  function openHandleDB() {
    return new Promise((resolve) => {
      if (!global.indexedDB) { resolve(null); return; }
      try {
        const req = global.indexedDB.open('HishobLocal', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('handles'); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }

  async function setLinkedFileHandle(handle) {
    const db = await openHandleDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(handle || null, 'linked_backup_handle');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  }

  async function getLinkedFileHandle() {
    const db = await openHandleDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const req = db.transaction('handles', 'readonly').objectStore('handles').get('linked_backup_handle');
        req.onsuccess = () => resolve(req.result !== undefined ? req.result : null);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }

  // ---- diagnostics -------------------------------------------------------
  async function getStorageDiagnostics() {
    let server = null;
    try {
      const r = await api('GET', '/diagnostics');
      if (r.ok) server = r.data;
    } catch (_) { /* leave null */ }
    return {
      serverAvailable: Boolean(server),
      server,
      indexedDBAvailable: Boolean(server), // legacy field name used by older views
      localMirrorSizeBytes: server ? server.databaseBytes : 0,
      opfsSupported: false,
      persistSupported: false,
      persisted: Boolean(server), // data is held by the server, not the browser
      usageBytes: server ? server.databaseBytes : null,
      quotaBytes: null,
      fileSystemAccessSupported: typeof global.showSaveFilePicker === 'function'
    };
  }

  async function requestPersistence() {
    return true; // nothing to request: the server owns the data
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
    adoptServerRevision,
    me,
    register,
    accountLogin,
    accountLogout,
    changePassword,
    deleteAccount,
    getAuthStatus,
    login,
    logout,
    setPin,
    removePin
  };
})(window);
