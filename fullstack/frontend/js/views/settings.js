(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { escHtml, formatMoney, formatDate, CURRENCIES, CATEGORY_COLORS, todayISO } = App.utils;

  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined) return 'Unknown';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  function openCategoryModal(existing) {
    const isEdit = Boolean(existing);
    const bodyHtml = `
      <form id="cat-form" class="form-grid">
        <div class="field span-2">
          <label class="field-label" for="cat-name">Category Name</label>
          <input type="text" class="input" id="cat-name" value="${escHtml(existing ? existing.name : '')}" required placeholder="e.g. Fuel, Childcare, Consulting">
        </div>
        <div class="field">
          <label class="field-label" for="cat-type">Type</label>
          <select class="select" id="cat-type">
            <option value="expense" ${!existing || existing.type === 'expense' ? 'selected' : ''}>Expense</option>
            <option value="income" ${existing && existing.type === 'income' ? 'selected' : ''}>Income</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="cat-short">2-Letter Code &amp; Color</label>
          <div class="row gap-1">
            <input type="text" class="input" id="cat-short" maxlength="3" value="${escHtml(existing ? existing.short : '')}" placeholder="AB">
            <input type="color" class="color-input" id="cat-color" value="${escHtml(existing ? existing.color : CATEGORY_COLORS[0])}">
          </div>
        </div>
        <div class="field span-2">
          <label class="field-label">Quick Palette</label>
          <div class="row wrap gap-1" id="cat-palette-picks">
            ${CATEGORY_COLORS.map((hex) => `
              <button type="button" class="btn btn-xs cat-swatch-pick" data-color="${hex}" title="${hex}">
                <span class="color-swatch" style="background:${hex}"></span>
              </button>
            `).join('')}
          </div>
        </div>
      </form>
    `;
    const footerHtml = `
      <button type="button" class="btn" id="cat-cancel">Cancel</button>
      <button type="submit" form="cat-form" class="btn btn-primary">${isEdit ? 'Update Category' : 'Add Category'}</button>
    `;

    App.ui.openModal({
      title: isEdit ? 'Edit Category' : 'New Category',
      bodyHtml,
      footerHtml,
      onMount: () => {
        document.getElementById('cat-cancel').addEventListener('click', App.ui.closeModal);
        document.querySelectorAll('.cat-swatch-pick').forEach((btn) => {
          btn.addEventListener('click', () => {
            document.getElementById('cat-color').value = btn.getAttribute('data-color');
          });
        });
        document.getElementById('cat-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = document.getElementById('cat-name').value.trim();
          if (!name) return;
          await App.state.saveCategory({
            id: existing ? existing.id : undefined,
            name,
            type: document.getElementById('cat-type').value,
            short: document.getElementById('cat-short').value.trim() || name.slice(0, 2),
            color: document.getElementById('cat-color').value,
            archived: existing ? existing.archived : false
          });
          App.ui.closeModal();
          App.ui.toast(isEdit ? 'Category updated.' : 'Category added.');
        });
      }
    });
  }

  function openCsvImportModal() {
    const data = App.state.getData();
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const expenseCats = data.categories.filter((c) => !c.archived && c.type === 'expense');
    const incomeCats = data.categories.filter((c) => !c.archived && c.type === 'income');

    const bodyHtml = `
      <div class="stack-sm">
        <div class="field">
          <label class="field-label" for="csv-file-input">Choose CSV File (Bank statement or spreadsheet)</label>
          <input type="file" accept=".csv,text/csv" id="csv-file-input" class="input input-file-compact">
        </div>
        <div id="csv-mapper-area" class="hidden stack-sm">
          <div class="csv-map-grid">
            <div class="field">
              <label class="field-label" for="csv-col-date">Date Column</label>
              <select class="select" id="csv-col-date"></select>
            </div>
            <div class="field">
              <label class="field-label" for="csv-col-amount">Amount Column</label>
              <select class="select" id="csv-col-amount"></select>
            </div>
            <div class="field">
              <label class="field-label" for="csv-col-merchant">Payee / Description</label>
              <select class="select" id="csv-col-merchant"></select>
            </div>
            <div class="field">
              <label class="field-label" for="csv-col-type">Type Column (Optional)</label>
              <select class="select" id="csv-col-type"></select>
            </div>
            <div class="field">
              <label class="field-label" for="csv-col-category">Category Column (Optional)</label>
              <select class="select" id="csv-col-category"></select>
            </div>
            <div class="field">
              <label class="field-label" for="csv-target-account">Import Into Account</label>
              <select class="select" id="csv-target-account">
                ${activeAccounts.map((a) => `<option value="${escHtml(a.id)}">${escHtml(a.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="xs muted">Negative amounts in the Amount column are imported as expenses; positive amounts default to expense unless a Type column says "income" or "credit".</div>
          <div class="table-wrap">
            <table class="table" id="csv-preview-table"></table>
          </div>
        </div>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn" id="csv-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="csv-confirm" disabled>Import Rows</button>
    `;

    let parsedRows = [];
    let headers = [];

    App.ui.openModal({
      title: 'Import Transactions from CSV',
      large: true,
      bodyHtml,
      footerHtml,
      onMount: () => {
        const fileEl = document.getElementById('csv-file-input');
        const mapArea = document.getElementById('csv-mapper-area');
        const confirmBtn = document.getElementById('csv-confirm');

        document.getElementById('csv-cancel').addEventListener('click', App.ui.closeModal);

        function fillSelect(id, allowNone, matchWords) {
          const sel = document.getElementById(id);
          let html = allowNone ? '<option value="-1">— None / Auto —</option>' : '';
          let bestIdx = allowNone ? -1 : 0;
          headers.forEach((h, i) => {
            html += `<option value="${i}">${escHtml(h || ('Column ' + (i + 1)))}</option>`;
            const low = (h || '').toLowerCase();
            if (matchWords.some((w) => low.includes(w))) bestIdx = i;
          });
          sel.innerHTML = html;
          sel.value = String(bestIdx);
        }

        function renderPreview() {
          const table = document.getElementById('csv-preview-table');
          const preview = parsedRows.slice(1, 6);
          if (!preview.length) {
            table.innerHTML = '<tr><td class="muted">No data rows found.</td></tr>';
            return;
          }
          table.innerHTML = `
            <thead><tr>${headers.map((h) => `<th>${escHtml(h)}</th>`).join('')}</tr></thead>
            <tbody>${preview.map((r) => `<tr>${headers.map((_, i) => `<td>${escHtml(r[i] || '')}</td>`).join('')}</tr>`).join('')}</tbody>
          `;
        }

        function normalizeDate(raw) {
          const s = (raw || '').trim();
          if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
          const slash = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
          if (slash) {
            let d = Number(slash[1]);
            let m = Number(slash[2]);
            let y = Number(slash[3]);
            if (y < 100) y += 2000;
            if (m > 12 && d <= 12) { const tmp = d; d = m; m = tmp; }
            return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
          }
          const dt = new Date(s);
          if (!isNaN(dt.getTime())) {
            return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
          }
          return todayISO();
        }

        fileEl.addEventListener('change', (e) => {
          const file = e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            parsedRows = App.backup.parseCSV(reader.result);
            if (parsedRows.length < 2) {
              App.ui.toast('CSV file appears empty or missing data rows.');
              return;
            }
            headers = parsedRows[0];
            fillSelect('csv-col-date', false, ['date', 'time', 'posted']);
            fillSelect('csv-col-amount', false, ['amount', 'amt', 'value', 'debit']);
            fillSelect('csv-col-merchant', true, ['payee', 'merchant', 'desc', 'narration', 'memo', 'title']);
            fillSelect('csv-col-type', true, ['type', 'dr/cr', 'kind']);
            fillSelect('csv-col-category', true, ['cat', 'group']);
            mapArea.classList.remove('hidden');
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Import ' + (parsedRows.length - 1) + ' Rows';
            renderPreview();
          };
          reader.readAsText(file);
        });

        confirmBtn.addEventListener('click', async () => {
          const dateIdx = Number(document.getElementById('csv-col-date').value);
          const amtIdx = Number(document.getElementById('csv-col-amount').value);
          const merchIdx = Number(document.getElementById('csv-col-merchant').value);
          const typeIdx = Number(document.getElementById('csv-col-type').value);
          const catIdx = Number(document.getElementById('csv-col-category').value);
          const accountId = document.getElementById('csv-target-account').value;

          const catByName = {};
          data.categories.forEach((c) => { catByName[c.name.toLowerCase()] = c; });

          const batch = [];
          for (let i = 1; i < parsedRows.length; i++) {
            const r = parsedRows[i];
            const rawAmt = String(r[amtIdx] || '').replace(/[^0-9.\-]/g, '');
            const num = parseFloat(rawAmt);
            if (!Number.isFinite(num) || num === 0) continue;

            let txType = 'expense';
            if (typeIdx >= 0) {
              const tv = String(r[typeIdx] || '').toLowerCase();
              if (tv.includes('inc') || tv.includes('credit') || tv === 'cr') txType = 'income';
            } else if (num > 0 && typeIdx === -1) {
              // Keep standard expense default unless column states income
              txType = 'expense';
            }

            const rawCat = catIdx >= 0 ? String(r[catIdx] || '').trim().toLowerCase() : '';
            const matchedCat = rawCat && catByName[rawCat] ? catByName[rawCat] : null;
            const fallbackCatId = txType === 'income'
              ? (incomeCats[0] ? incomeCats[0].id : 'cat_misc_inc')
              : (expenseCats[0] ? expenseCats[0].id : 'cat_misc_exp');

            batch.push({
              date: normalizeDate(r[dateIdx]),
              type: txType,
              amount: Math.abs(num),
              merchant: merchIdx >= 0 ? String(r[merchIdx] || '').trim() : '',
              categoryId: matchedCat ? matchedCat.id : fallbackCatId,
              accountId
            });
          }

          const imported = await App.state.importCsvTransactions(batch);
          App.ui.closeModal();
          App.ui.toast('Imported ' + imported + ' transactions from CSV.');
        });
      }
    });
  }

  function openChangePasswordModal() {
    const bodyHtml = `
      <form id="pw-form" class="stack-sm">
        <div class="field"><label class="field-label" for="pw-current">Current password</label>
          <input class="input" type="password" id="pw-current" autocomplete="current-password" required></div>
        <div class="field"><label class="field-label" for="pw-new">New password</label>
          <input class="input" type="password" id="pw-new" autocomplete="new-password" minlength="8" required></div>
        <div class="field"><label class="field-label" for="pw-confirm">Confirm new password</label>
          <input class="input" type="password" id="pw-confirm" autocomplete="new-password" required></div>
        <div class="xs muted">At least 8 characters. Other devices will be signed out.</div>
      </form>`;
    App.ui.openModal({
      title: 'Change password',
      bodyHtml,
      footerHtml: '<button type="button" class="btn" id="pw-cancel">Cancel</button><button type="submit" form="pw-form" class="btn btn-primary">Change password</button>',
      onMount: () => {
        document.getElementById('pw-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('pw-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const next = document.getElementById('pw-new').value;
          if (next !== document.getElementById('pw-confirm').value) {
            App.ui.toast('New passwords do not match.');
            return;
          }
          const res = await App.storage.changePassword(document.getElementById('pw-current').value, next);
          if (!res.ok) {
            App.ui.toast(res.message);
            return;
          }
          App.ui.closeModal();
          App.ui.toast('Password changed.');
        });
        global.setTimeout(() => document.getElementById('pw-current').focus(), 20);
      }
    });
  }

  function openDeleteAccountModal() {
    const bodyHtml = `
      <form id="del-form" class="stack-sm">
        <div class="small">This permanently deletes your account and <strong>all</strong> your entries, receipts and settings. It cannot be undone. Download a backup first if you may need it.</div>
        <div class="field"><label class="field-label" for="del-password">Type your password to confirm</label>
          <input class="input" type="password" id="del-password" autocomplete="current-password" required></div>
      </form>`;
    App.ui.openModal({
      title: 'Delete account',
      bodyHtml,
      footerHtml: '<button type="button" class="btn" id="del-cancel">Cancel</button><button type="submit" form="del-form" class="btn btn-danger">Delete everything</button>',
      onMount: () => {
        document.getElementById('del-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('del-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const res = await App.storage.deleteAccount(document.getElementById('del-password').value);
          if (!res.ok) {
            App.ui.toast(res.message);
            return;
          }
          try { global.localStorage.removeItem('hishob_prefs'); } catch (_) { /* storage blocked */ }
          global.location.reload();
        });
        global.setTimeout(() => document.getElementById('del-password').focus(), 20);
      }
    });
  }

  function openPinSetupModal() {
    const bodyHtml = `
      <form id="pin-setup-form" class="stack-sm">
        <div class="field">
          <label class="field-label" for="new-pin-input">Enter 4-Digit PIN</label>
          <input type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" enterkeyhint="next" autocomplete="off" class="input num pin-native-input" id="new-pin-input" required placeholder="••••">
        </div>
        <div class="field">
          <label class="field-label" for="confirm-pin-input">Confirm 4-Digit PIN</label>
          <input type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" enterkeyhint="done" autocomplete="off" class="input num pin-native-input" id="confirm-pin-input" required placeholder="••••">
        </div>
        <div class="xs muted">The PIN is hashed on the server (PBKDF2) and required to open your data. Keep a backup in case you forget your PIN.</div>
      </form>
    `;
    const footerHtml = `
      <button type="button" class="btn" id="pin-cancel">Cancel</button>
      <button type="submit" form="pin-setup-form" class="btn btn-primary">Save 4-Digit PIN</button>
    `;
    App.ui.openModal({
      title: 'Set 4-Digit App PIN',
      bodyHtml,
      footerHtml,
      onMount: () => {
        const newPinEl = document.getElementById('new-pin-input');
        const confPinEl = document.getElementById('confirm-pin-input');
        [newPinEl, confPinEl].forEach((inp) => {
          inp.addEventListener('input', () => {
            inp.value = inp.value.replace(/\D/g, '').slice(0, 4);
          });
        });
        document.getElementById('pin-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('pin-setup-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const p1 = newPinEl.value.trim();
          const p2 = confPinEl.value.trim();
          if (!/^\d{4}$/.test(p1)) {
            App.ui.toast('PIN must be exactly 4 digits.');
            newPinEl.focus();
            return;
          }
          if (p1 !== p2) {
            App.ui.toast('PIN entries do not match.');
            confPinEl.focus();
            return;
          }
          try {
            await App.state.setPin(p1);
          } catch (err) {
            App.ui.toast((err && err.message) || 'Could not save the PIN. Try again.');
            return;
          }
          App.ui.closeModal();
          App.ui.toast('4-digit PIN lock enabled.');
        });
        global.setTimeout(() => newPinEl.focus(), 20);
      }
    });
  }

  let settingsRenderToken = 0;

  async function render(container) {
    const token = ++settingsRenderToken;
    const data = App.state.getData();
    const s = data.settings;
    const diag = await App.storage.getStorageDiagnostics();
    const preSnap = await App.storage.getPreRestoreSnapshot();
    const account = await App.storage.me();
    if (token !== settingsRenderToken) return;
    if (App.ui && typeof App.ui.getActiveRoute === 'function' && App.ui.getActiveRoute() !== 'settings') {
      return;
    }
    const activeTxCount = data.transactions.filter((t) => !t.deletedAt).length;
    const isStandalone = global.matchMedia && global.matchMedia('(display-mode: standalone)').matches;

    const expenseCats = data.categories.filter((c) => c.type === 'expense');
    const incomeCats = data.categories.filter((c) => c.type === 'income');

    container.innerHTML = `
      <div class="stack-md">
        <!-- Account -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Account</h2>
              <div class="card-subtitle">Signed in as <strong>${escHtml(account.username || '')}</strong>. Your data is private to this account.</div>
            </div>
          </div>
          <div class="row wrap gap-2 settings-actions">
            <button type="button" class="btn btn-sm" id="btn-change-password">Change password</button>
            <button type="button" class="btn btn-sm" id="btn-sign-out">Sign out</button>
            <button type="button" class="btn btn-sm btn-danger" id="btn-delete-account">Delete account</button>
          </div>
        </section>

        <!-- Backup, Export & Restore -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Backup &amp; restore</h2>
              <div class="card-subtitle">Last backup: ${s.lastBackupAt ? escHtml(s.lastBackupAt.slice(0, 10)) : 'never'}. Your data is stored in the server database, so keep a copy somewhere safe too.</div>
            </div>
          </div>
          <div class="grid-2">
            <div class="stack-sm">
              <div class="small bold">Save a copy</div>
              <div class="row wrap gap-1 settings-actions">
                <button type="button" class="btn btn-primary" id="btn-export-json">Download full backup</button>
                <button type="button" class="btn" id="btn-export-csv">Export entries (CSV)</button>
                <button type="button" class="btn" id="btn-export-a4">Save statement as PDF</button>
              </div>
              <div class="xs muted">The full backup includes every entry, account, budget, bill, goal, IOU and receipt photo.</div>
            </div>

            <div class="stack-sm">
              <div class="small bold">Bring data in</div>
              <div class="row wrap gap-1 settings-actions">
                <label class="btn" for="input-restore-json">Restore from backup</label>
                <input type="file" accept=".json,application/json" id="input-restore-json" class="hidden">
                <button type="button" class="btn" id="btn-open-csv-import">Import bank statement (CSV)</button>
                ${preSnap ? '<button type="button" class="btn btn-sm" id="btn-undo-snapshot">Undo last import or reset</button>' : ''}
              </div>
              <div class="xs muted">Before restoring, the app keeps a copy of your current data so you can undo.</div>
            </div>
          </div>
        </section>

        <!-- Preferences, Currency, Security & Mobile Install -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Preferences &amp; security</h2>
          </div>
          <div class="form-grid">
            <div class="field">
              <label class="field-label" for="pref-currency">Currency</label>
              <select class="select" id="pref-currency">
                ${CURRENCIES.map((c) => `<option value="${c.code}" ${s.currency === c.code ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="pref-locale">Number format</label>
              <select class="select" id="pref-locale">
                <option value="en-IN" ${s.numberLocale === 'en-IN' ? 'selected' : ''}>1,00,000.00 (South Asian)</option>
                <option value="en-US" ${s.numberLocale === 'en-US' ? 'selected' : ''}>100,000.00 (International)</option>
                <option value="de-DE" ${s.numberLocale === 'de-DE' ? 'selected' : ''}>100.000,00 (European)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="pref-theme">Appearance</label>
              <select class="select" id="pref-theme">
                <option value="system" ${s.theme === 'system' ? 'selected' : ''}>Match my device</option>
                <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Light</option>
                <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>Dark</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="pref-backup-days">Remind me to back up</label>
              <select class="select" id="pref-backup-days">
                <option value="7" ${Number(s.backupReminderDays) === 7 ? 'selected' : ''}>Every 7 days</option>
                <option value="14" ${Number(s.backupReminderDays || 14) === 14 ? 'selected' : ''}>Every 14 days</option>
                <option value="30" ${Number(s.backupReminderDays) === 30 ? 'selected' : ''}>Every 30 days</option>
                <option value="0" ${Number(s.backupReminderDays) === 0 ? 'selected' : ''}>Off</option>
              </select>
            </div>
          </div>

          <hr class="section-divider">

          <div class="row-between wrap gap-2">
            <div>
              <div class="small bold">PIN lock</div>
              <div class="xs muted">${s.pinEnabled ? 'On. The app asks for your 4-digit PIN when it opens.' : 'Off. Anyone who can open this site can see your ledger.'}</div>
            </div>
            <div class="row gap-1">
              <button type="button" class="btn btn-sm" id="btn-setup-pin">${s.pinEnabled ? 'Change PIN' : 'Turn on PIN lock'}</button>
              ${s.pinEnabled ? '<button type="button" class="btn btn-sm btn-danger-outline" id="btn-disable-pin">Remove PIN</button>' : ''}
            </div>
          </div>

          <hr class="section-divider">

          <div class="row-between wrap gap-2">
            <div>
              <div class="small bold">Use it as an app</div>
              <div class="xs muted">
                ${isStandalone
                  ? 'Installed. Works fully offline.'
                  : 'Open this page in Chrome or Safari over HTTPS and choose "Install app" or "Add to Home Screen". An internet connection to the server is required.'}
              </div>
            </div>
            <span class="tag ${isStandalone ? 'tag-ok' : ''}">${isStandalone ? 'Installed' : (global.location.protocol === 'file:' ? 'Opened as a file' : 'In browser')}</span>
          </div>
        </section>

        <!-- Categories Manager -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Categories</h2>
              <div class="card-subtitle">Rename, recolour or hide the categories you pick from</div>
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="btn-add-category">+ New category</button>
          </div>
          <details class="settings-details">
            <summary>Spending categories <span class="tag num">${expenseCats.length}</span></summary>
          <div class="cat-chip-grid">
            ${expenseCats.map((c) => `
              <div class="cat-chip-card">
                <span class="row gap-1">
                  <span class="color-swatch" style="background:${escHtml(c.color)}"></span>
                  <span class="small ${c.archived ? 'muted' : ''}">${escHtml(c.name)}</span>
                </span>
                <div class="row gap-1">
                  <button type="button" class="btn btn-ghost btn-xs btn-edit-cat" data-id="${escHtml(c.id)}">Edit</button>
                  <button type="button" class="btn btn-ghost btn-xs btn-arch-cat" data-id="${escHtml(c.id)}">${c.archived ? 'Show' : 'Hide'}</button>
                </div>
              </div>
            `).join('')}
          </div>
          </details>
          <details class="settings-details">
            <summary>Income categories <span class="tag num">${incomeCats.length}</span></summary>
          <div class="cat-chip-grid">
            ${incomeCats.map((c) => `
              <div class="cat-chip-card">
                <span class="row gap-1">
                  <span class="color-swatch" style="background:${escHtml(c.color)}"></span>
                  <span class="small ${c.archived ? 'muted' : ''}">${escHtml(c.name)}</span>
                </span>
                <div class="row gap-1">
                  <button type="button" class="btn btn-ghost btn-xs btn-edit-cat" data-id="${escHtml(c.id)}">Edit</button>
                  <button type="button" class="btn btn-ghost btn-xs btn-arch-cat" data-id="${escHtml(c.id)}">${c.archived ? 'Show' : 'Hide'}</button>
                </div>
              </div>
            `).join('')}
          </div>
          </details>
        </section>

        <!-- Storage Longevity & Diagnostics -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Storage on the server</h2>
              <div class="card-subtitle">Your ledger is saved in the SQLite database behind this app</div>
            </div>
            <span class="tag ${diag.persisted ? 'tag-ok' : 'tag-warning'}">${diag.persisted ? 'Saved on server' : 'Server unreachable'}</span>
          </div>

          <div class="row wrap gap-2 mt-2 settings-actions">
            <a class="btn btn-primary btn-sm" href="/api/backup/database" download>Download database (.db)</a>
            ${diag.fileSystemAccessSupported ? '<button type="button" class="btn btn-sm" id="btn-link-disk-file">Auto-save to a file</button>' : ''}
            ${s.linkedBackupName && diag.fileSystemAccessSupported ? `<button type="button" class="btn btn-sm" id="btn-sync-disk-now">Sync to ${escHtml(s.linkedBackupName)}</button>` : ''}
          </div>

          <details class="settings-details">
            <summary>Technical details</summary>
          <div class="stack-sm">
            <div class="diag-row">
              <span>Database (SQLite)</span>
              <span class="bold ${diag.indexedDBAvailable ? 'income-text' : 'expense-text'}">${diag.indexedDBAvailable ? 'Working (' + activeTxCount + ' entries)' : 'Unavailable'}</span>
            </div>
            <div class="diag-row">
              <span>Database file size</span>
              <span class="num">${formatBytes(diag.localMirrorSizeBytes)}</span>
            </div>
            <div class="diag-row">
              <span>Receipt photos</span>
              <span class="num">${diag.server ? diag.server.receipts + ' (' + formatBytes(diag.server.receiptBytes) + ')' : '-'}</span>
            </div>
            <div class="diag-row">
              <span>Data revision</span>
              <span class="num">${diag.server ? diag.server.revision : '-'}</span>
            </div>
            <div class="diag-row">
              <span>Loaded from</span>
              <span>${escHtml(App.state.getBootSource())}</span>
            </div>
            <div class="diag-row">
              <span>Last full backup</span>
              <span>${s.lastBackupAt ? escHtml(s.lastBackupAt.slice(0, 10)) : 'Never'}</span>
            </div>
          </div>
          </details>

        </section>

        <!-- Trash Bin (30-Day Soft Delete Recovery) -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Trash (${data.trash.length})</h2>
              <div class="card-subtitle">Deleted transactions stay recoverable here for 30 days</div>
            </div>
            ${data.trash.length ? '<button type="button" class="btn btn-sm btn-danger-outline" id="btn-empty-trash">Empty Trash</button>' : ''}
          </div>
          ${data.trash.length === 0
            ? '<div class="empty-state">Trash is empty.</div>'
            : `<div class="table-wrap"><table class="table">
                <thead><tr><th>Date</th><th>Payee / Note</th><th class="right">Amount</th><th class="right">Actions</th></tr></thead>
                <tbody>
                  ${data.trash.map((item) => `
                    <tr>
                      <td class="num">${escHtml(formatDate(item.date))}</td>
                      <td>${escHtml(item.merchant || item.notes || 'Entry')}</td>
                      <td class="right num bold">${escHtml(formatMoney(item.amount, s))}</td>
                      <td class="right">
                        <button type="button" class="btn btn-xs btn-restore-trash" data-id="${escHtml(item.id)}">Restore</button>
                        <button type="button" class="btn btn-xs btn-danger-outline btn-purge-trash" data-id="${escHtml(item.id)}">Delete</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table></div>`
          }
        </section>

        <!-- User Guide & Shortcuts -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Help &amp; guide</h2>
              <div class="card-subtitle">Complete offline help for daily tracking, backups, budgets, and mobile install</div>
            </div>
            <a href="./guide.html" target="_blank" class="btn btn-sm btn-primary">Open Full Feature Guide</a>
          </div>
          <div class="stack-sm">
            <details class="guide-item" open>
              <summary class="guide-summary">1. Fast Daily Entry, Inline Calculator &amp; Splits</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li>Click <strong>Add Entry</strong> (or press <span class="kbd">N</span> on desktop) to log an <strong>Expense</strong>, <strong>Income</strong>, <strong>Transfer</strong>, or <strong>Borrow / Give</strong> entry.</li>
                  <li>Type math directly in Amount (e.g. <code>240 + 65</code> or <code>1200 * 1.05</code>) — the live total evaluates automatically.</li>
                  <li>Use <strong>Split</strong> to divide one receipt across multiple categories (e.g. Groceries + Household supplies).</li>
                  <li>Attach a local <strong>Receipt Photo</strong> (auto-compressed on your device) and click <strong>Save &amp; Add Another</strong> for multiple bills.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">2. Long-Term Data Protection (How Your Records Stay Safe)</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li><strong>Multi-layer storage</strong>: Data lives in a SQLite database on the server (<code>data/hishob.db</code>). Back up that file or use <strong>Download database</strong> above.</li>
                  <li><strong>Persistent Lock</strong>: Enable <strong>Storage Protection</strong> above so your browser exempts this ledger from automatic cleanup.</li>
                  <li><strong>Physical File Backups</strong>: Export a <strong>Full JSON Vault</strong> regularly (or link a disk file in Chrome/Edge desktop). Every restore/reset saves an automatic rollback snapshot first.</li>
                  <li><strong>30-Day Trash Bin</strong>: Deleted entries move to Trash above and stay recoverable for 30 days.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">3. Using Offline on Mobile (GitHub Pages / Install App)</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li><strong>GitHub Pages (Recommended)</strong>: Open your GitHub Pages HTTPS link on your phone -> tap <strong>Install App</strong> (Android Chrome) or <strong>Share -> Add to Home Screen</strong> (iOS Safari).</li>
                  <li><strong>100% Offline</strong>: Once installed, all app files and your financial database run completely offline directly on your phone.</li>
                  <li><strong>Transferring Data Between Devices</strong>: Export Full JSON Vault on one device and Restore -> <em>Merge</em> on the other.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">4. Accounts, Transfers, Reconciling &amp; Credit Cards</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li><strong>Transfers</strong> move balances between accounts (e.g. Bank -> Credit Card payment or Bank -> Cash ATM withdrawal) without inflating expense totals.</li>
                  <li><strong>Credit Cards</strong> track spent balance, credit limit, available credit, and utilization percentage.</li>
                  <li><strong>Reconcile</strong> compares your computed balance with your real bank/wallet balance and posts a clean adjustment entry for any difference.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">5. Budgets, Rollover &amp; Daily Safe Pace</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li>Set an <strong>Overall Monthly Limit</strong> plus individual <strong>Category Budgets</strong>.</li>
                  <li><strong>Daily Safe Pace</strong> divides remaining budget by days left in the month.</li>
                  <li>Enable <strong>Rollover</strong> to carry unused funds from the previous month forward.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">6. Recurring Bills, Savings Goals &amp; Borrow / Give (IOUs)</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li><strong>Recurring &amp; Loan Repayments</strong>: Choose <em>Manual Confirm</em> for variable bills, <em>Auto-post</em> for fixed rent/salary/EMIs, or <strong>Loan Repay (Pay Back / Collect Back)</strong> linked to a Borrow / Give IOU with optional total installments (auto-stops when paid off).</li>
                  <li><strong>Goals</strong>: Track target amounts, monthly required savings, and optional linked account transfers.</li>
                  <li><strong>Borrow / Give (IOUs)</strong>: Use the <strong>Borrow / Give</strong> tab in Add Entry (or the Borrow &amp; Give page) when lending money to someone or borrowing money. It updates your account balance without inflating expenses/income and tracks partial repayments.</li>
                </ul>
              </div>
            </details>

            <details class="guide-item">
              <summary class="guide-summary">7. Reports, CSV Import, Print PDF &amp; Shortcuts</summary>
              <div class="guide-body">
                <ul class="guide-list">
                  <li><strong>Reports</strong>: Inspect 6/12-month cashflow bars, daily cumulative spend vs budget pace, top payees, and click any category or tag to drill down into Transactions.</li>
                  <li><strong>A4 PDF &amp; HTML Reports</strong>: Click <strong>Print / Export A4 PDF</strong> in Reports or above to select sections (Summary, Accounts, Budgets, IOUs/Goals, Recurring, Full Transaction Register), preview A4 layout, download A4 HTML, or save as A4 PDF.</li>
                  <li><strong>CSV Importer</strong>: Map Date, Amount, Payee, Type, and Category columns from bank or Excel CSV files.</li>
                  <li><strong>Shortcuts</strong>: <span class="kbd">N</span> New Entry · <span class="kbd">/</span> Search Ledger · <span class="kbd">Esc</span> Close Dialog · Eye icon hides balances (<span class="mono">••••</span>).</li>
                </ul>
              </div>
            </details>
          </div>
        </section>

        <!-- Demo & Reset Controls -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Sample data &amp; reset</h2>
          </div>
          <div class="row wrap gap-2">
            <button type="button" class="btn btn-sm" id="btn-load-sample">Load 45-Day Sample Ledger</button>
            <button type="button" class="btn btn-sm btn-danger-outline" id="btn-reset-all">Clear &amp; Reset Ledger</button>
            <a href="./tests/self-test.html" target="_blank" class="btn btn-sm">Run Self-Test Diagnostics</a>
          </div>
        </section>
      </div>
    `;

    document.getElementById('btn-sign-out').addEventListener('click', async () => {
      await App.storage.accountLogout();
      try { global.localStorage.removeItem('hishob_prefs'); } catch (_) { /* storage blocked */ }
      global.location.reload();
    });
    document.getElementById('btn-change-password').addEventListener('click', openChangePasswordModal);
    document.getElementById('btn-delete-account').addEventListener('click', openDeleteAccountModal);

    // Wire events cleanly
    const persistBtn = document.getElementById('btn-req-persist');
    if (persistBtn) {
      persistBtn.addEventListener('click', async () => {
        const granted = await App.storage.requestPersistence();
        App.ui.toast(granted ? 'Browser storage lock enabled.' : 'Browser kept standard storage mode — export periodic JSON backups to be safe.');
        App.ui.render();
      });
    }

    const linkBtn = document.getElementById('btn-link-disk-file');
    if (linkBtn) {
      linkBtn.addEventListener('click', async () => {
        try {
          const name = await App.backup.linkDiskBackupFile(App.state.getData());
          await App.state.updateSettings({ linkedBackupName: name, lastDiskSyncAt: new Date().toISOString(), lastBackupAt: todayISO() });
          App.ui.toast('Linked and synced to ' + name);
        } catch (err) {
          if (err && err.name !== 'AbortError') App.ui.toast(err.message || 'Could not link file.');
        }
      });
    }

    const syncNowBtn = document.getElementById('btn-sync-disk-now');
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', async () => {
        try {
          const ts = await App.backup.syncDiskBackupFile(App.state.getData());
          await App.state.updateSettings({ lastDiskSyncAt: ts, lastBackupAt: todayISO() });
          App.ui.toast('Synced backup to disk file.');
        } catch (err) {
          App.ui.toast(err.message || 'Sync failed.');
        }
      });
    }

    document.getElementById('btn-export-json').addEventListener('click', async () => {
      await App.backup.exportVaultJSON(App.state.getData());
      await App.state.updateSettings({ lastBackupAt: todayISO() });
      App.ui.toast('Full JSON backup exported.');
    });

    document.getElementById('btn-export-csv').addEventListener('click', () => {
      App.backup.exportTransactionsCSV(App.state.getData().transactions, App.state.getData(), 'all-transactions');
      App.ui.toast('CSV exported.');
    });

    document.getElementById('btn-export-a4').addEventListener('click', () => {
      App.backup.openA4ReportModal('all_time', todayISO().slice(0, 7));
    });

    document.getElementById('input-restore-json').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          App.backup.validateVaultPayload(parsed);
          App.ui.openModal({
            title: 'Restore Backup Mode',
            bodyHtml: `
              <div class="stack-sm">
                <div class="small">Choose how to import <strong>${escHtml(file.name)}</strong>:</div>
                <div class="small muted">An automatic safety snapshot of your current ledger will be saved before importing.</div>
              </div>
            `,
            footerHtml: `
              <button type="button" class="btn" id="imp-cancel">Cancel</button>
              <button type="button" class="btn" id="imp-merge">Merge (Add Missing)</button>
              <button type="button" class="btn btn-primary" id="imp-replace">Full Replace</button>
            `,
            onMount: () => {
              document.getElementById('imp-cancel').addEventListener('click', App.ui.closeModal);
              document.getElementById('imp-merge').addEventListener('click', async () => {
                await App.state.importVault(parsed, 'merge');
                App.ui.closeModal();
                App.ui.toast('Backup merged cleanly.');
              });
              document.getElementById('imp-replace').addEventListener('click', async () => {
                await App.state.importVault(parsed, 'replace');
                App.ui.closeModal();
                App.ui.toast('Ledger restored from backup.');
              });
            }
          });
        } catch (err) {
          App.ui.toast(err.message || 'Invalid backup JSON file.');
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-open-csv-import').addEventListener('click', openCsvImportModal);

    const undoSnapBtn = document.getElementById('btn-undo-snapshot');
    if (undoSnapBtn) {
      undoSnapBtn.addEventListener('click', async () => {
        const ok = await App.ui.confirmDialog({
          title: 'Restore Pre-Import Snapshot',
          message: 'Revert your ledger back to the state saved right before your last import or reset?'
        });
        if (ok) {
          await App.state.restoreLastSafetySnapshot();
          App.ui.toast('Reverted to pre-import safety snapshot.');
        }
      });
    }

    document.getElementById('pref-currency').addEventListener('change', (e) => {
      const meta = App.utils.getCurrencyMeta(e.target.value);
      App.state.updateSettings({ currency: meta.code, numberLocale: meta.locale });
    });

    document.getElementById('pref-locale').addEventListener('change', (e) => {
      App.state.updateSettings({ numberLocale: e.target.value });
    });

    document.getElementById('pref-theme').addEventListener('change', (e) => {
      App.state.updateSettings({ theme: e.target.value });
    });

    document.getElementById('pref-backup-days').addEventListener('change', (e) => {
      App.state.updateSettings({ backupReminderDays: Number(e.target.value) });
    });

    document.getElementById('btn-setup-pin').addEventListener('click', openPinSetupModal);
    const disablePinBtn = document.getElementById('btn-disable-pin');
    if (disablePinBtn) {
      disablePinBtn.addEventListener('click', async () => {
        const ok = await App.ui.confirmDialog({
          title: 'Remove PIN Lock',
          message: 'Turn off the PIN lock?'
        });
        if (ok) {
          try {
            await App.state.removePin();
          } catch (err) {
            App.ui.toast((err && err.message) || 'Could not remove the PIN. Try again.');
            return;
          }
          App.ui.toast('PIN lock removed.');
        }
      });
    }

    document.getElementById('btn-add-category').addEventListener('click', () => openCategoryModal(null));
    container.querySelectorAll('.btn-edit-cat').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = data.categories.find((c) => c.id === btn.getAttribute('data-id'));
        if (cat) openCategoryModal(cat);
      });
    });
    container.querySelectorAll('.btn-arch-cat').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cat = data.categories.find((c) => c.id === btn.getAttribute('data-id'));
        if (cat) {
          await App.state.saveCategory({ ...cat, archived: !cat.archived });
        }
      });
    });

    const emptyTrashBtn = document.getElementById('btn-empty-trash');
    if (emptyTrashBtn) {
      emptyTrashBtn.addEventListener('click', async () => {
        const ok = await App.ui.confirmDialog({
          title: 'Empty Trash Permanently',
          message: 'Permanently delete all items in Trash? This cannot be undone.',
          confirmLabel: 'Delete Permanently',
          danger: true
        });
        if (ok) {
          await App.state.emptyTrash();
          App.ui.toast('Trash emptied.');
        }
      });
    }

    container.querySelectorAll('.btn-restore-trash').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await App.state.restoreTrashItem(btn.getAttribute('data-id'));
        App.ui.toast('Transaction restored.');
      });
    });

    container.querySelectorAll('.btn-purge-trash').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await App.state.purgeTrashItem(btn.getAttribute('data-id'));
        App.ui.toast('Deleted permanently.');
      });
    });

    document.getElementById('btn-load-sample').addEventListener('click', async () => {
      const ok = await App.ui.confirmDialog({
        title: 'Load 45-Day Sample Ledger',
        message: 'Replace current view with realistic sample transactions, budgets, recurring bills, and goals? (A safety snapshot of current data will be saved first.)',
        confirmLabel: 'Load Sample'
      });
      if (ok) {
        await App.state.loadSampleData();
        App.ui.toast('Sample ledger loaded.');
        App.ui.navigate('overview');
      }
    });

    document.getElementById('btn-reset-all').addEventListener('click', async () => {
      const ok = await App.ui.confirmDialog({
        title: 'Reset Ledger to Blank',
        message: 'Clear all transactions, budgets, goals, and custom accounts? A pre-reset safety snapshot will be kept in local storage.',
        confirmLabel: 'Reset Everything',
        danger: true
      });
      if (ok) {
        await App.state.resetAllData();
        App.ui.toast('Ledger reset to blank.');
      }
    });
  }

  App.views = App.views || {};
  App.views.settings = { render };
})(window);
