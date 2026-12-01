(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { todayISO, deepClone } = App.utils;

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    global.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function buildVaultPayload(stateData) {
    const receipts = await App.storage.getAllReceipts();
    return {
      format: 'personal-ledger-vault',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: deepClone(stateData),
      receipts
    };
  }

  async function exportVaultJSON(stateData) {
    const payload = await buildVaultPayload(stateData);
    const json = JSON.stringify(payload, null, 2);
    downloadFile('personal-ledger-backup-' + todayISO() + '.json', json, 'application/json;charset=utf-8');
    return payload.exportedAt;
  }

  function csvCell(val) {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function exportTransactionsCSV(txList, stateData, filenamePrefix) {
    const cats = {};
    (stateData.categories || []).forEach((c) => { cats[c.id] = c.name; });
    const accs = {};
    (stateData.accounts || []).forEach((a) => { accs[a.id] = a.name; });

    const header = [
      'Date', 'Time', 'Type', 'Amount', 'Category', 'Account',
      'ToAccount', 'Fee', 'Payee', 'Tags', 'Splits', 'Notes'
    ];
    const rows = [header.map(csvCell).join(',')];

    (txList || []).forEach((tx) => {
      if (!tx || tx.deletedAt) return;
      const catName = tx.type === 'transfer'
        ? 'Transfer'
        : (cats[tx.categoryId] || 'Uncategorized');
      const splitsStr = Array.isArray(tx.splits) && tx.splits.length
        ? tx.splits.map((s) => (cats[s.categoryId] || s.categoryId) + ':' + s.amount).join(' | ')
        : '';
      rows.push([
        tx.date || '',
        tx.time || '',
        tx.type || 'expense',
        tx.amount || 0,
        catName,
        accs[tx.accountId] || '',
        tx.toAccountId ? (accs[tx.toAccountId] || '') : '',
        tx.fee || 0,
        tx.merchant || '',
        Array.isArray(tx.tags) ? tx.tags.join('; ') : '',
        splitsStr,
        tx.notes || ''
      ].map(csvCell).join(','));
    });

    const csv = '\uFEFF' + rows.join('\r\n');
    const prefix = filenamePrefix || 'ledger-transactions';
    downloadFile(prefix + '-' + todayISO() + '.csv', csv, 'text/csv;charset=utf-8');
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const input = String(text || '').replace(/^\uFEFF/, '');

    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (inQuotes) {
        if (ch === '"') {
          if (input[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r') {
          if (input[i + 1] === '\n') i++;
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  }

  function validateVaultPayload(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Backup file is not valid JSON.');
    }
    const candidate = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!Array.isArray(candidate.transactions) || !Array.isArray(candidate.accounts)) {
      throw new Error('Invalid ledger backup format (missing transactions or accounts).');
    }
    return {
      data: candidate,
      receipts: parsed.receipts && typeof parsed.receipts === 'object' ? parsed.receipts : {}
    };
  }

  function mergeById(existingArr, incomingArr) {
    const map = {};
    (existingArr || []).forEach((item) => {
      if (item && item.id) map[item.id] = item;
    });
    let added = 0;
    let updated = 0;
    (incomingArr || []).forEach((item) => {
      if (!item || !item.id) return;
      if (!map[item.id]) {
        map[item.id] = item;
        added++;
      } else {
        const curTs = map[item.id].updatedAt || map[item.id].createdAt || '';
        const incTs = item.updatedAt || item.createdAt || '';
        if (incTs > curTs) {
          map[item.id] = item;
          updated++;
        }
      }
    });
    return { items: Object.values(map), added, updated };
  }

  async function linkDiskBackupFile(stateData) {
    if (typeof global.showSaveFilePicker !== 'function') {
      throw new Error('Linked disk sync is supported in Chrome/Edge desktop browsers. Use Export JSON Vault instead.');
    }
    const handle = await global.showSaveFilePicker({
      suggestedName: 'personal-ledger-auto-backup.json',
      types: [{
        description: 'JSON Backup File',
        accept: { 'application/json': ['.json'] }
      }]
    });
    await App.storage.setLinkedFileHandle(handle);
    await syncDiskBackupFile(stateData, handle);
    return handle.name || 'Linked file';
  }

  async function syncDiskBackupFile(stateData, explicitHandle) {
    const handle = explicitHandle || (await App.storage.getLinkedFileHandle());
    if (!handle) {
      throw new Error('No linked backup file found.');
    }
    if (typeof handle.queryPermission === 'function') {
      let perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && typeof handle.requestPermission === 'function') {
        perm = await handle.requestPermission({ mode: 'readwrite' });
      }
      if (perm !== 'granted') {
        throw new Error('Write permission to the linked backup file was denied.');
      }
    }
    const payload = await buildVaultPayload(stateData);
    const writable = await handle.createWritable();
    await writable.write(JSON.stringify(payload, null, 2));
    await writable.close();
    return new Date().toISOString();
  }

  App.backup = {
    downloadFile,
    buildVaultPayload,
    exportVaultJSON,
    exportTransactionsCSV,
    parseCSV,
    validateVaultPayload,
    mergeById,
    linkDiskBackupFile,
    syncDiskBackupFile
  };
})(window);
