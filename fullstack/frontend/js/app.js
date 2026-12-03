(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { escHtml, formatMoney, todayISO, nowTime } = App.utils;

  const ROUTE_TITLES = {
    overview: 'Overview',
    ledger: 'Transactions',
    budgets: 'Budgets',
    accounts: 'Accounts',
    recurring: 'Recurring & Bills',
    ious: 'Borrow & Give',
    goals: 'Savings Goals',
    reports: 'Reports',
    settings: 'Settings'
  };

  let activeRoute = 'overview';
  let routeParams = null;
  let deferredInstallPrompt = null;
  let isUnlocked = false;
  let stateInitialized = false;
  let pinBuffer = '';

  // Transaction Modal State
  let txEditId = null;
  let txType = 'expense';
  let txSplitsMode = false;
  let txReceiptState = null; // null (keep/none), dataUrl string, or '__REMOVE__'

  function toast(message, actionLabel, onAction) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${escHtml(message)}</span>`;
    if (actionLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        onAction();
        el.remove();
      });
      el.appendChild(btn);
    }
    root.appendChild(el);
    global.setTimeout(() => {
      if (el.parentNode) el.remove();
    }, actionLabel ? 5500 : 3200);
  }

  function openModal({ title, bodyHtml, footerHtml, large, onMount }) {
    const backdrop = document.getElementById('generic-modal-backdrop');
    const modal = document.getElementById('generic-modal');
    const titleEl = document.getElementById('generic-modal-title');
    const bodyEl = document.getElementById('generic-modal-body');
    const footerEl = document.getElementById('generic-modal-footer');

    modal.classList.toggle('modal-lg', Boolean(large));
    titleEl.textContent = title || 'Dialog';
    bodyEl.innerHTML = bodyHtml || '';
    if (footerHtml) {
      footerEl.innerHTML = footerHtml;
      footerEl.classList.remove('hidden');
    } else {
      footerEl.innerHTML = '';
      footerEl.classList.add('hidden');
    }
    backdrop.classList.remove('hidden');
    if (typeof onMount === 'function') onMount();
  }

  function closeModal() {
    document.getElementById('generic-modal-backdrop').classList.add('hidden');
    document.getElementById('generic-modal-body').innerHTML = '';
    document.getElementById('generic-modal-footer').innerHTML = '';
  }

  function confirmDialog({ title, message, confirmLabel, danger }) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        closeModal();
        resolve(val);
      };
      openModal({
        title: title || 'Confirm Action',
        bodyHtml: `<div class="small">${escHtml(message || 'Are you sure?')}</div>`,
        footerHtml: `
          <button type="button" class="btn" id="conf-no">Cancel</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="conf-yes">${escHtml(confirmLabel || 'Confirm')}</button>
        `,
        onMount: () => {
          document.getElementById('conf-no').addEventListener('click', () => done(false));
          document.getElementById('conf-yes').addEventListener('click', () => done(true));
        }
      });
    });
  }

  async function viewReceiptModal(receiptId, title) {
    const dataUrl = await App.storage.getReceipt(receiptId);
    if (!dataUrl || !App.utils.isSafeImageDataUrl(dataUrl)) {
      toast('Receipt image not found locally or invalid.');
      return;
    }
    const safeUrl = escHtml(dataUrl);
    openModal({
      title: title || 'Receipt Attachment',
      bodyHtml: `<div class="center"><img src="${safeUrl}" class="receipt-preview" alt="Receipt image"></div>`,
      footerHtml: `
        <a href="${safeUrl}" download="receipt-${escHtml(receiptId)}.jpg" class="btn">Download</a>
        <button type="button" class="btn btn-primary" id="rcpt-close">Close</button>
      `,
      onMount: () => {
        document.getElementById('rcpt-close').addEventListener('click', closeModal);
      }
    });
  }

  function renderTransactionRow(tx, opts) {
    const options = opts || {};
    const data = App.state.getData();
    const catMap = App.state.getCategoryMap();
    const accMap = App.state.getAccountMap();
    const s = data.settings;

    const isTransfer = tx.type === 'transfer';
    const isLend = tx.type === 'lend';
    const isBorrow = tx.type === 'borrow';
    let cat;
    if (isTransfer) {
      cat = { name: 'Transfer', color: '#4A524D', short: 'TF' };
    } else if (isLend) {
      cat = { name: tx.iouRole === 'repay_paid' ? 'Debt Repaid' : 'Gave / Lent', color: '#D69A1C', short: 'GV' };
    } else if (isBorrow) {
      cat = { name: tx.iouRole === 'repay_received' ? 'Loan Returned' : 'Borrowed', color: '#0E4D3A', short: 'BR' };
    } else {
      cat = catMap[tx.categoryId] || { name: 'Uncategorized', color: '#50524E', short: '??' };
    }

    const acc = accMap[tx.accountId];
    const toAcc = tx.toAccountId ? accMap[tx.toAccountId] : null;
    const accLabel = isTransfer
      ? (acc ? acc.name : '?') + ' → ' + (toAcc ? toAcc.name : '?')
      : (acc ? acc.name : 'Unknown');

    const titleText = tx.merchant || (isTransfer ? accLabel : cat.name);
    const sign = (tx.type === 'income' || isBorrow) ? '+' : (tx.type === 'expense' || isLend) ? '-' : '';
    const isSplit = Array.isArray(tx.splits) && tx.splits.length > 0;
    const tagsHtml = (tx.tags || []).slice(0, 3).map((t) => `<span class="tag">${escHtml(t)}</span>`).join('');
    const splitTag = isSplit ? `<span class="tag">Split (${tx.splits.length})</span>` : '';
    const receiptBtn = tx.receiptId
      ? `<button type="button" class="btn btn-ghost btn-xs btn-view-rcpt" data-rcpt="${escHtml(tx.receiptId)}" title="View Receipt">Receipt</button>`
      : '';

    const subBits = [
      `<span>${escHtml(cat.name)}</span>`,
      options.showDate ? `<span>${escHtml(App.utils.formatDate(tx.date))}</span>` : '',
      tx.notes ? `<span class="muted">${escHtml(tx.notes)}</span>` : '',
      splitTag,
      tagsHtml
    ].filter(Boolean).join('');

    return `
      <div class="tx-row ${options.selectable ? 'selectable' : ''}" data-tx-id="${escHtml(tx.id)}">
        ${options.selectable ? `<input type="checkbox" class="checkbox-input tx-select-cb" data-tx-id="${escHtml(tx.id)}" ${options.selected ? 'checked' : ''}>` : ''}
        <div class="tx-cat-box" style="background:${escHtml(cat.color)}">${escHtml(cat.short || cat.name.slice(0, 2).toUpperCase())}</div>
        <div class="tx-main">
          <div class="tx-title">${escHtml(titleText)}</div>
          <div class="tx-sub">${subBits}</div>
        </div>
        <div class="tx-account">${escHtml(accLabel)}</div>
        <div class="tx-amount num ${escHtml(tx.type)}">${sign}${escHtml(formatMoney(tx.amount, s))}</div>
        ${options.compact ? '' : `
          <div class="tx-actions">
            ${receiptBtn}
            <button type="button" class="btn btn-ghost btn-xs btn-dup-tx" data-tx-id="${escHtml(tx.id)}" title="Duplicate as today">Copy</button>
            <button type="button" class="btn btn-ghost btn-xs btn-del-tx" data-tx-id="${escHtml(tx.id)}" title="Move to Trash">Del</button>
          </div>
        `}
      </div>
    `;
  }

  // =========================================================================
  // Quick Add / Edit Transaction Modal Logic
  // =========================================================================
  function populateTxSelects(typeVal, presetItem) {
    const data = App.state.getData();
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const accList = [...activeAccounts];
    if (presetItem) {
      [presetItem.accountId, presetItem.toAccountId].forEach((aid) => {
        if (aid && !accList.some((a) => a.id === aid)) {
          const archivedAcc = data.accounts.find((a) => a.id === aid);
          if (archivedAcc) accList.push(archivedAcc);
        }
      });
    }

    const accSel = document.getElementById('tx-account');
    const toAccSel = document.getElementById('tx-to-account');
    const catSel = document.getElementById('tx-category');

    const accOpts = accList.map((a) => `<option value="${escHtml(a.id)}">${escHtml(a.name)}${a.archived ? ' (Archived)' : ''}</option>`).join('');
    accSel.innerHTML = accOpts;
    toAccSel.innerHTML = accOpts;

    if (accList.length > 1) {
      toAccSel.selectedIndex = 1;
    }

    const targetType = typeVal === 'income' ? 'income' : 'expense';
    const cats = data.categories.filter((c) => !c.archived && c.type === targetType);
    if (presetItem && presetItem.categoryId && !cats.some((c) => c.id === presetItem.categoryId)) {
      const archivedCat = data.categories.find((c) => c.id === presetItem.categoryId && c.type === targetType);
      if (archivedCat) cats.push(archivedCat);
    }
    catSel.innerHTML = cats.map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.name)}${c.archived ? ' (Archived)' : ''}</option>`).join('');
  }

  function syncIouAccountLabel() {
    if (txType !== 'iou') return;
    const dir = document.getElementById('tx-iou-dir').value;
    document.getElementById('tx-account-label').textContent = dir === 'borrowed' ? 'Into Account' : 'From Account';
  }

  function setTxTypeUI(typeVal, presetItem) {
    txType = typeVal;
    document.querySelectorAll('#tx-type-tabs .seg-btn').forEach((btn) => {
      const t = btn.getAttribute('data-type');
      btn.classList.toggle('active', t === typeVal);
      btn.classList.toggle('expense', t === 'expense' && t === typeVal);
      btn.classList.toggle('income', t === 'income' && t === typeVal);
    });

    const isTransfer = typeVal === 'transfer';
    const isIou = typeVal === 'iou';
    document.getElementById('tx-account-label').textContent = isTransfer ? 'From account' : 'Account';
    document.getElementById('tx-account-wrap').classList.toggle('span-2', !isTransfer);
    document.getElementById('tx-to-account-wrap').classList.toggle('hidden', !isTransfer);
    document.getElementById('tx-category-wrap').classList.toggle('hidden', isTransfer || isIou);
    document.getElementById('tx-iou-wrap').classList.toggle('hidden', !isIou);

    const merchField = document.getElementById('tx-merchant').closest('.field');
    if (merchField) merchField.classList.toggle('hidden', isIou);

    if (isTransfer || isIou) {
      txSplitsMode = false;
      document.getElementById('tx-splits-wrap').classList.add('hidden');
    }
    const prevAcc = document.getElementById('tx-account').value;
    const prevCat = document.getElementById('tx-category').value;
    populateTxSelects(typeVal, presetItem);
    if (prevAcc) document.getElementById('tx-account').value = prevAcc;
    if (prevCat && !isTransfer && !isIou) {
      const hasCat = Array.from(document.getElementById('tx-category').options).some((o) => o.value === prevCat);
      if (hasCat) document.getElementById('tx-category').value = prevCat;
    }
    if (isIou) syncIouAccountLabel();
    renderCatPicker();
    renderRecentChips();
    if (txSplitsMode && !isTransfer && !isIou) {
      const data = App.state.getData();
      const cats = data.categories.filter((c) => !c.archived && c.type === (typeVal === 'income' ? 'income' : 'expense'));
      const catOptsHtml = cats.map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.name)}</option>`).join('');
      document.querySelectorAll('#tx-splits-list .split-cat').forEach((sel) => {
        const cur = sel.value;
        sel.innerHTML = catOptsHtml;
        if (cats.some((c) => c.id === cur)) sel.value = cur;
      });
    }
  }

  function addSplitRow(catId, amountVal) {
    const list = document.getElementById('tx-splits-list');
    const data = App.state.getData();
    const targetType = txType === 'income' ? 'income' : 'expense';
    const cats = data.categories.filter((c) => !c.archived && c.type === targetType);
    if (catId && !cats.some((c) => c.id === catId)) {
      const archivedCat = data.categories.find((c) => c.id === catId);
      if (archivedCat) cats.push(archivedCat);
    }
    const row = document.createElement('div');
    row.className = 'split-row';
    row.innerHTML = `
      <select class="select input-sm split-cat">
        ${cats.map((c) => `<option value="${escHtml(c.id)}" ${c.id === catId ? 'selected' : ''}>${escHtml(c.name)}${c.archived ? ' (Archived)' : ''}</option>`).join('')}
      </select>
      <input type="number" inputmode="decimal" step="0.01" min="0" class="input input-sm split-amt" value="${amountVal !== undefined ? escHtml(amountVal) : ''}" placeholder="0.00">
      <button type="button" class="btn btn-xs btn-danger-outline split-rm">✕</button>
    `;
    row.querySelector('.split-rm').addEventListener('click', () => {
      row.remove();
      updateSplitSummary();
    });
    row.querySelector('.split-amt').addEventListener('input', updateSplitSummary);
    list.appendChild(row);
    updateSplitSummary();
  }

  function updateSplitSummary() {
    const summaryEl = document.getElementById('tx-split-summary');
    const expr = App.calc.evaluateAmountExpr(document.getElementById('tx-amount').value);
    const total = expr.ok ? expr.value : 0;
    let splitSum = 0;
    document.querySelectorAll('#tx-splits-list .split-amt').forEach((inp) => {
      splitSum += Number(inp.value) || 0;
    });
    splitSum = App.utils.round2(splitSum);
    const diff = App.utils.round2(total - splitSum);
    const s = App.state.getData().settings;
    if (Math.abs(diff) < 0.01 && splitSum > 0) {
      summaryEl.innerHTML = `<span class="income-text">Split total matches (${escHtml(formatMoney(splitSum, s, false))})</span>`;
    } else {
      summaryEl.innerHTML = `Split sum: ${escHtml(formatMoney(splitSum, s, false))} · Difference: <span class="expense-text">${escHtml(formatMoney(diff, s, false))}</span>`;
    }
  }

  function refreshDatalists() {
    const merchants = Object.keys(App.state.getDistinctMerchants()).sort();
    const tags = App.state.getDistinctTags();
    const persons = App.state.getDistinctIouPersons();
    document.getElementById('merchant-datalist').innerHTML = merchants.map((m) => `<option value="${escHtml(m)}">`).join('');
    document.getElementById('tags-datalist').innerHTML = tags.map((t) => `<option value="${escHtml(t)}">`).join('');
    const personList = document.getElementById('iou-person-datalist');
    if (personList) {
      personList.innerHTML = persons.map((p) => `<option value="${escHtml(p)}">`).join('');
    }
  }

  // Visual category tiles that mirror the (hidden) #tx-category select
  function renderCatPicker() {
    const picker = document.getElementById('tx-cat-picker');
    const sel = document.getElementById('tx-category');
    if (!picker || !sel) return;
    const catMap = App.state.getCategoryMap();
    const current = sel.value;
    picker.innerHTML = Array.from(sel.options).map((opt) => {
      const cat = catMap[opt.value] || { name: opt.textContent, color: '#69776F' };
      const label = cat.name || opt.textContent;
      const short = cat.short || label.slice(0, 2).toUpperCase();
      const on = opt.value === current;
      return `
        <button type="button" class="cat-pick ${on ? 'selected' : ''}" role="radio" aria-checked="${on}" data-cat-id="${escHtml(opt.value)}">
          <span class="cat-pick-dot" style="background:${escHtml(cat.color || '#69776F')}">${escHtml(short)}</span>
          <span class="cat-pick-name">${escHtml(label)}</span>
        </button>`;
    }).join('');
    const selected = picker.querySelector('.cat-pick.selected');
    if (selected && typeof selected.scrollIntoView === 'function') {
      selected.scrollIntoView({ block: 'nearest' });
    }
  }

  // One-tap recent payees (most recent first) for the current entry type
  function renderRecentChips() {
    const wrap = document.getElementById('tx-recent-chips');
    if (!wrap) return;
    if (txEditId || txType === 'transfer' || txType === 'iou') {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }
    const seen = new Set();
    const picks = [];
    const sorted = (App.state.getData().transactions || [])
      .filter((t) => !t.deletedAt && t.type === txType && t.merchant)
      .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    for (const t of sorted) {
      const key = t.merchant.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      picks.push({ merchant: t.merchant.trim(), categoryId: t.categoryId, accountId: t.accountId });
      if (picks.length >= 8) break;
    }
    wrap.classList.toggle('hidden', picks.length === 0);
    wrap.innerHTML = picks.map((p, i) => `<button type="button" class="chip" data-idx="${i}">${escHtml(p.merchant)}</button>`).join('');
    wrap.onclick = (e) => {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      const p = picks[Number(btn.getAttribute('data-idx'))];
      if (!p) return;
      document.getElementById('tx-merchant').value = p.merchant;
      const catSel = document.getElementById('tx-category');
      if (p.categoryId && Array.from(catSel.options).some((o) => o.value === p.categoryId)) {
        catSel.value = p.categoryId;
        renderCatPicker();
      }
      const accSel = document.getElementById('tx-account');
      if (p.accountId && Array.from(accSel.options).some((o) => o.value === p.accountId)) {
        accSel.value = p.accountId;
      }
      document.getElementById('tx-amount').focus();
    };
  }

  async function openTxModal(txOrPreset) {
    const data = App.state.getData();
    if (!data.accounts.some((a) => !a.archived)) {
      toast('Please create an active account first.');
      navigate('accounts');
      return;
    }

    refreshDatalists();
    const isEdit = Boolean(txOrPreset && txOrPreset.id);
    const item = txOrPreset || {};
    txEditId = isEdit ? item.id : null;
    txReceiptState = null;

    document.getElementById('tx-modal-title').textContent = isEdit ? 'Edit transaction' : 'Add transaction';
    document.getElementById('tx-btn-save').textContent = isEdit ? 'Update entry' : 'Save entry';
    document.getElementById('tx-btn-save-new').classList.toggle('hidden', isEdit);
    document.getElementById('tx-btn-delete').classList.toggle('hidden', !isEdit);
    document.getElementById('tx-btn-duplicate').classList.toggle('hidden', !isEdit);

    const uiType = (item.type === 'lend' || item.type === 'borrow' || item.type === 'iou') ? 'iou' : (item.type || 'expense');
    setTxTypeUI(uiType, item);

    const iouDirEl = document.getElementById('tx-iou-dir');
    const iouPersonEl = document.getElementById('tx-iou-person');
    const iouDueEl = document.getElementById('tx-iou-due');
    const iouAffectEl = document.getElementById('tx-iou-affect-acc');
    if (item.type === 'borrow' || item.direction === 'borrowed') iouDirEl.value = 'borrowed';
    else iouDirEl.value = 'lent';
    iouPersonEl.value = item.person || '';
    iouDueEl.value = item.dueDate || '';
    iouAffectEl.checked = true;
    iouAffectEl.disabled = isEdit;
    syncIouAccountLabel();

    document.getElementById('tx-amount').value = item.amount !== undefined ? String(item.amount) : '';
    document.getElementById('tx-date').value = item.date || todayISO();
    document.getElementById('tx-time').value = item.time || nowTime();
    if (item.accountId) document.getElementById('tx-account').value = item.accountId;
    if (item.toAccountId) document.getElementById('tx-to-account').value = item.toAccountId;
    if (item.categoryId) document.getElementById('tx-category').value = item.categoryId;
    renderCatPicker();
    renderRecentChips();
    document.getElementById('tx-merchant').value = item.merchant || '';
    document.getElementById('tx-tags').value = Array.isArray(item.tags) ? item.tags.join(', ') : '';
    document.getElementById('tx-notes').value = item.notes || '';
    document.getElementById('tx-receipt-input').value = '';

    // Splits
    const splitsList = document.getElementById('tx-splits-list');
    splitsList.innerHTML = '';
    txSplitsMode = Boolean(Array.isArray(item.splits) && item.splits.length > 0);
    document.getElementById('tx-splits-wrap').classList.toggle('hidden', !txSplitsMode);
    if (txSplitsMode) {
      item.splits.forEach((sp) => addSplitRow(sp.categoryId, sp.amount));
    }

    // Receipt preview
    const previewWrap = document.getElementById('tx-receipt-preview-wrap');
    const previewImg = document.getElementById('tx-receipt-preview');
    const clearBtn = document.getElementById('tx-receipt-clear');
    previewWrap.classList.add('hidden');
    clearBtn.classList.add('hidden');
    if (isEdit && item.receiptId) {
      const existingImg = await App.storage.getReceipt(item.receiptId);
      if (existingImg && App.utils.isSafeImageDataUrl(existingImg)) {
        previewImg.src = existingImg;
        previewWrap.classList.remove('hidden');
        clearBtn.classList.remove('hidden');
      }
    }

    updateCalcPreview();
    document.getElementById('tx-modal-backdrop').classList.remove('hidden');
    global.setTimeout(() => document.getElementById('tx-amount').focus(), 20);
  }

  function closeTxModal() {
    document.getElementById('tx-modal-backdrop').classList.add('hidden');
    txEditId = null;
    txReceiptState = null;
  }

  function updateCalcPreview() {
    const raw = document.getElementById('tx-amount').value;
    const el = document.getElementById('tx-calc-preview');
    if (!raw.trim()) {
      el.textContent = 'Supports +, -, *, / (e.g. 240+65)';
      el.className = 'xs muted';
      return;
    }
    const res = App.calc.evaluateAmountExpr(raw);
    if (res.ok) {
      el.textContent = '= ' + formatMoney(res.value, App.state.getData().settings, false);
      el.className = 'xs income-text num bold';
    } else {
      el.textContent = res.error;
      el.className = 'xs expense-text';
    }
    if (txSplitsMode) updateSplitSummary();
  }

  async function handleSaveTx(keepOpen) {
    const expr = App.calc.evaluateAmountExpr(document.getElementById('tx-amount').value);
    if (!expr.ok) {
      toast(expr.error);
      document.getElementById('tx-amount').focus();
      return;
    }

    const accountId = document.getElementById('tx-account').value;
    const toAccountId = document.getElementById('tx-to-account').value;
    if (txType === 'transfer' && accountId === toAccountId) {
      toast('From and To accounts must be different.');
      return;
    }

    let splits = null;
    if (txSplitsMode && txType !== 'transfer') {
      splits = [];
      let sum = 0;
      document.querySelectorAll('#tx-splits-list .split-row').forEach((row) => {
        const catId = row.querySelector('.split-cat').value;
        const amt = App.utils.round2(Number(row.querySelector('.split-amt').value) || 0);
        if (amt > 0) {
          splits.push({ categoryId: catId, amount: amt });
          sum = App.utils.round2(sum + amt);
        }
      });
      if (splits.length < 2) {
        toast('Add at least 2 split rows with amounts > 0, or turn off Split.');
        return;
      }
      if (Math.abs(sum - expr.value) > 0.01) {
        toast('Split amounts must add up to ' + formatMoney(expr.value, App.state.getData().settings, false));
        return;
      }
    }

    const rawTags = document.getElementById('tx-tags').value;
    const tags = rawTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (txType === 'iou') {
      const dir = document.getElementById('tx-iou-dir').value;
      const person = document.getElementById('tx-iou-person').value.trim();
      if (!person) {
        toast('Enter the person name for Borrow / Give.');
        document.getElementById('tx-iou-person').focus();
        return;
      }
      const dateVal = document.getElementById('tx-date').value || todayISO();
      const timeVal = document.getElementById('tx-time').value || nowTime();
      const notesVal = document.getElementById('tx-notes').value;

      if (txEditId) {
        const isBorrowed = dir === 'borrowed';
        await App.state.saveTransaction({
          id: txEditId,
          date: dateVal,
          time: timeVal,
          type: isBorrowed ? 'borrow' : 'lend',
          amount: expr.value,
          accountId,
          person,
          merchant: (isBorrowed ? 'Borrowed from ' : 'Gave to ') + person,
          tags,
          notes: notesVal
        }, txReceiptState);
        toast('Borrow / Give entry updated.');
      } else {
        await App.state.saveIouEntry({
          direction: dir,
          person,
          amount: expr.value,
          date: dateVal,
          time: timeVal,
          dueDate: document.getElementById('tx-iou-due').value,
          accountId,
          affectAccount: document.getElementById('tx-iou-affect-acc').checked,
          tags,
          notes: notesVal
        }, txReceiptState);
        toast(dir === 'borrowed' ? 'Borrowed record saved.' : 'Gave / Lent record saved.');
      }

      if (keepOpen) {
        await openTxModal({ type: 'iou', accountId, date: dateVal });
      } else {
        closeTxModal();
      }
      return;
    }

    const payload = {
      id: txEditId || undefined,
      date: document.getElementById('tx-date').value || todayISO(),
      time: document.getElementById('tx-time').value || nowTime(),
      type: txType,
      amount: expr.value,
      accountId,
      toAccountId: txType === 'transfer' ? toAccountId : '',
      categoryId: txType === 'transfer' ? '' : (splits ? splits[0].categoryId : document.getElementById('tx-category').value),
      splits,
      merchant: document.getElementById('tx-merchant').value,
      tags,
      notes: document.getElementById('tx-notes').value
    };

    const wasEdit = Boolean(txEditId);
    await App.state.saveTransaction(payload, txReceiptState);
    toast(wasEdit ? 'Entry updated.' : 'Entry saved.');

    if (keepOpen) {
      await openTxModal({ type: txType, accountId, date: payload.date });
    } else {
      closeTxModal();
    }
  }

  // =========================================================================
  // PIN Lock Controller (4-digit native numeric keyboard)
  // =========================================================================
  let pinVerifying = false;

  function isLegacyMultiDigitPin() {
    if (!stateInitialized) return false;
    const s = App.state.getData().settings;
    return Boolean(s && s.pinEnabled && !s.pinLength);
  }

  function renderPinDots(filledCount, totalDots) {
    const dots = document.getElementById('pin-dots');
    if (!dots) return;
    const count = typeof filledCount === 'number' ? filledCount : pinBuffer.length;
    const total = typeof totalDots === 'number' ? totalDots : 4;
    let html = '';
    for (let i = 0; i < total; i++) {
      html += `<span class="pin-dot ${i < count ? 'filled' : ''}"></span>`;
    }
    dots.innerHTML = html;
  }

  function showLockScreen(preserveExisting) {
    isUnlocked = false;
    const inputEl = document.getElementById('pin-native-input');
    const errEl = document.getElementById('pin-error');
    const toggleBtn = document.getElementById('pin-show-toggle');
    const legacy = isLegacyMultiDigitPin();
    const maxLen = legacy ? 6 : 4;

    if (inputEl) {
      inputEl.maxLength = maxLen;
      if (!preserveExisting) {
        inputEl.value = '';
      } else {
        inputEl.value = String(inputEl.value || '').replace(/\D/g, '').slice(0, maxLen);
      }
      inputEl.type = 'password';
    }
    pinBuffer = preserveExisting && inputEl ? inputEl.value : '';
    if (toggleBtn) {
      toggleBtn.textContent = 'Show';
      toggleBtn.setAttribute('aria-pressed', 'false');
    }
    if (errEl) errEl.textContent = '';
    renderPinDots(pinBuffer.length, Math.max(4, pinBuffer.length));
    document.getElementById('pin-overlay').classList.remove('hidden');
    document.documentElement.classList.remove('pin-prelock');
    if (inputEl && document.activeElement !== inputEl) {
      requestAnimationFrame(() => inputEl.focus());
    }
  }

  function finishUnlockSuccess(inputEl, errEl) {
    isUnlocked = true;
    pinBuffer = '';
    if (inputEl) {
      inputEl.value = '';
      inputEl.maxLength = 4;
      inputEl.blur();
    }
    if (errEl) errEl.textContent = '';
    renderPinDots(0, 4);
    document.getElementById('pin-overlay').classList.add('hidden');
    document.documentElement.classList.remove('pin-prelock');
    // An app-icon shortcut (#add-income, #budgets ...) that launched us while locked
    handleLaunchHash();
  }

  async function attemptUnlock(rawVal, forceSubmit) {
    const inputEl = document.getElementById('pin-native-input');
    const errEl = document.getElementById('pin-error');
    const legacy = isLegacyMultiDigitPin();
    const maxLen = legacy ? 6 : 4;
    const clean = String(rawVal !== undefined ? rawVal : (inputEl ? inputEl.value : ''))
      .replace(/\D/g, '')
      .slice(0, maxLen);

    if (inputEl && inputEl.value !== clean) {
      inputEl.value = clean;
    }
    pinBuffer = clean;
    renderPinDots(clean.length, Math.max(4, clean.length));

    if (!stateInitialized) {
      if (errEl) errEl.textContent = '';
      return;
    }

    if (isUnlocked || !App.state.getData().settings.pinEnabled) {
      finishUnlockSuccess(inputEl, errEl);
      return;
    }

    if (clean.length < 4) {
      if (errEl) {
        errEl.textContent = forceSubmit ? 'Enter your 4-digit PIN.' : '';
      }
      if (forceSubmit && inputEl) inputEl.focus();
      return;
    }

    if (pinVerifying) return;
    pinVerifying = true;
    try {
      const ok = await App.state.verifyPin(clean);
      if (ok) {
        if (legacy && clean.length === 4) {
          App.state.updateSettings({ pinLength: 4 }).catch(() => {});
        } else if (legacy && clean.length > 4) {
          toast('Unlocked. Open Settings to update to a 4-digit PIN.');
        }
        finishUnlockSuccess(inputEl, errEl);
        return;
      }

      if (legacy && clean.length < 6 && !forceSubmit) {
        if (errEl) errEl.textContent = '';
        return;
      }

      if (errEl) errEl.textContent = 'That PIN is not right. Try again.';
      const pinBox = document.querySelector('.pin-box');
      if (pinBox) {
        pinBox.classList.remove('shake');
        void pinBox.offsetWidth; // restart the animation
        pinBox.classList.add('shake');
      }
      pinBuffer = '';
      if (inputEl) {
        inputEl.value = '';
        inputEl.focus();
      }
      renderPinDots(0, 4);
    } finally {
      pinVerifying = false;
    }
  }

  // =========================================================================
  // Navigation & Rendering
  // =========================================================================
  function updateChrome() {
    const data = App.state.getData();
    const s = data.settings;

    document.getElementById('page-title').textContent = ROUTE_TITLES[activeRoute] || 'Overview';

    document.querySelectorAll('#sidebar-nav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-route') === activeRoute);
    });

    document.querySelectorAll('#mobile-nav .mobile-nav-btn[data-route]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-route') === activeRoute);
    });

    const today = todayISO();
    const dueCount = (data.recurring || []).filter((r) => !r.autoPost && App.calc.isRuleDue(r, today)).length;
    const dueBadge = document.getElementById('nav-due-badge');
    dueBadge.textContent = String(dueCount);
    dueBadge.classList.toggle('hidden', dueCount === 0);

    const openIousCount = (data.debts || []).filter((d) => !d.settled).length;
    const iouBadge = document.getElementById('nav-iou-badge');
    if (iouBadge) {
      iouBadge.textContent = String(openIousCount);
      iouBadge.classList.toggle('hidden', openIousCount === 0);
    }

    document.getElementById('btn-lock-now').classList.toggle('hidden', !s.pinEnabled);
    const topLockBtn = document.getElementById('btn-lock-top');
    if (topLockBtn) topLockBtn.classList.toggle('hidden', !s.pinEnabled);

    const statusBadge = document.getElementById('storage-status-badge');
    const activeCount = (data.transactions || []).filter((t) => !t.deletedAt).length;
    statusBadge.textContent = activeCount + ' saved';

    const privBtns = [document.getElementById('btn-privacy-side'), document.getElementById('btn-privacy-top')];
    privBtns.forEach((b) => {
      if (b) b.classList.toggle('btn-neutral', Boolean(s.hideBalances));
    });
  }

  function setMobileNavOpen(open) {
    const isOpen = Boolean(open);
    document.body.classList.toggle('mobile-nav-open', isOpen);
    ['btn-mobile-menu', 'btn-mobile-more'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
    const moreBtn = document.getElementById('btn-mobile-more');
    if (moreBtn) moreBtn.classList.toggle('active', isOpen);
  }

  function render() {
    updateChrome();
    const container = document.getElementById('app-content');
    const viewKey = activeRoute === 'ious' ? 'goals' : activeRoute;
    const view = App.views && App.views[viewKey];
    const params = activeRoute === 'ious'
      ? { ...(routeParams || {}), tab: 'ious' }
      : (activeRoute === 'goals' ? { ...(routeParams || {}), tab: 'goals' } : routeParams);
    routeParams = null;
    if (view && typeof view.render === 'function') {
      try {
        // Some pages render asynchronously, so catch both sync throws and rejections.
        Promise.resolve(view.render(container, params)).catch((err) => renderViewError(container, err));
      } catch (err) {
        renderViewError(container, err);
      }
    } else {
      renderViewError(container, new Error('The "' + activeRoute + '" page is missing.'));
    }
  }

  // One page failing should not take the whole app down: show a message with a way out.
  function renderViewError(container, err) {
    if (global.console) global.console.error('[Hishob] page failed:', err);
    const title = ROUTE_TITLES[activeRoute] || 'this page';
    container.innerHTML = `
      <section class="card stack-sm" role="alert">
        <h2 class="card-title">${escHtml(title)} could not be shown</h2>
        <p class="small secondary">Something went wrong while opening it. Your entries are safe on this device.</p>
        <div class="row wrap gap-2">
          <button type="button" class="btn btn-primary btn-sm" id="view-error-retry">Try again</button>
          ${activeRoute !== 'overview' ? '<button type="button" class="btn btn-sm" id="view-error-home">Go to Overview</button>' : ''}
        </div>
        <details class="settings-details"><summary>Technical details</summary>
          <pre class="xs muted" style="white-space:pre-wrap;margin:8px 0 0">${escHtml(String((err && (err.stack || err.message)) || err)).slice(0, 1200)}</pre>
        </details>
      </section>`;
    const retry = document.getElementById('view-error-retry');
    if (retry) retry.addEventListener('click', () => render());
    const home = document.getElementById('view-error-home');
    if (home) home.addEventListener('click', () => navigate('overview'));
  }

  // Full-screen fallback for a failure while the app is starting. Works with no
  // CSS, no other scripts and no 500.html (so it also works in the single-file build).
  let bootFinished = false;
  let crashShown = false;
  function showCrashScreen(err) {
    if (crashShown) return;
    crashShown = true;
    if (global.console) global.console.error('[Hishob] failed to start:', err);
    let raw = null;
    // Entries live on the server, so there is no local copy to offer for download.
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;z-index:300;display:grid;place-items:center;padding:24px;background:#F0F3EE;color:#101A16;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;overflow:auto';
    box.innerHTML = `
      <div style="max-width:380px">
        <div style="font-size:64px;font-weight:800;letter-spacing:-.04em;line-height:1">500</div>
        <h1 style="margin:10px 0 8px;font-size:24px">Something went wrong</h1>
        <p style="margin:0 0 18px;color:#43524B">Hishob couldn’t start. This is a problem in the app, not something you did.</p>
        <p style="margin:0 0 20px;padding:10px 14px;border-radius:10px;background:#FCEFD6;color:#7A4A00;font-size:14px;text-align:left">Your entries are stored on the server and haven’t been deleted.</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          <button type="button" id="crash-reload" style="height:48px;border-radius:10px;border:0;background:#0E4D3A;color:#fff;font:inherit;font-weight:650;cursor:pointer">Try again</button>
          ${raw ? '<button type="button" id="crash-save" style="height:48px;border-radius:10px;border:1px solid #DDE3DB;background:#fff;color:#101A16;font:inherit;font-weight:650;cursor:pointer">Download my data</button>' : ''}
        </div>
        <details style="margin-top:16px;text-align:left;font-size:12px;color:#69776F"><summary style="cursor:pointer">Technical details</summary>
          <pre style="white-space:pre-wrap;margin:8px 0 0"></pre></details>
      </div>`;
    box.querySelector('pre').textContent = String((err && (err.stack || err.message)) || err).slice(0, 1200);
    document.body.appendChild(box);
    box.querySelector('#crash-reload').addEventListener('click', () => global.location.reload());
    const saveBtn = box.querySelector('#crash-save');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'hishob-backup-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        global.setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }
  }
  // Errors before the first screen is up mean the app cannot start. After that, a
  // single failing click or page must not replace the whole app.
  global.addEventListener('error', (e) => { if (!bootFinished) showCrashScreen(e.error || e.message); });
  global.addEventListener('unhandledrejection', (e) => { if (!bootFinished) showCrashScreen(e.reason); });

  function navigate(route, params) {
    setMobileNavOpen(false);
    if (!ROUTE_TITLES[route]) route = 'overview';
    activeRoute = route;
    routeParams = params || null;
    render();
    window.scrollTo(0, 0);
  }

  function wireGlobalEvents() {
    // Nav clicks
    document.querySelectorAll('#sidebar-nav .nav-item, #mobile-nav .mobile-nav-btn[data-route]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-route')));
    });

    const toggleDrawer = () => {
      setMobileNavOpen(!document.body.classList.contains('mobile-nav-open'));
    };
    const mobileMenuBtn = document.getElementById('btn-mobile-menu');
    if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', toggleDrawer);
    const mobileMoreBtn = document.getElementById('btn-mobile-more');
    if (mobileMoreBtn) mobileMoreBtn.addEventListener('click', toggleDrawer);
    const sidebarCloseBtn = document.getElementById('btn-sidebar-close');
    if (sidebarCloseBtn) sidebarCloseBtn.addEventListener('click', () => setMobileNavOpen(false));
    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', () => setMobileNavOpen(false));

    // Quick Add triggers
    ['btn-add-side', 'btn-add-top', 'btn-add-mobile'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', () => {
          setMobileNavOpen(false);
          openTxModal({ type: 'expense' });
        });
      }
    });

    // Privacy mask toggle
    const togglePrivacy = () => {
      const cur = Boolean(App.state.getData().settings.hideBalances);
      App.state.updateSettings({ hideBalances: !cur });
    };
    ['btn-privacy-side', 'btn-privacy-top'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', togglePrivacy);
    });

    // Theme toggle — flips whatever is on screen now (also leaves "system" mode)
    const toggleTheme = () => {
      const shown = document.documentElement.getAttribute('data-theme');
      App.state.updateSettings({ theme: shown === 'dark' ? 'light' : 'dark' });
    };
    ['btn-theme-toggle', 'btn-theme-top'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', toggleTheme);
    });

    // Quick backup
    document.getElementById('btn-quick-backup').addEventListener('click', async () => {
      setMobileNavOpen(false);
      await App.backup.exportVaultJSON(App.state.getData());
      await App.state.updateSettings({ lastBackupAt: todayISO() });
      toast('Full JSON backup exported.');
    });

    // Lock buttons (sidebar footer + top bar)
    const lockNow = () => {
      setMobileNavOpen(false);
      isUnlocked = false;
      App.storage.logout(); // end the server session so the API is locked too
      showLockScreen();
    };
    document.getElementById('btn-lock-now').addEventListener('click', lockNow);
    const topLockBtn = document.getElementById('btn-lock-top');
    if (topLockBtn) topLockBtn.addEventListener('click', lockNow);

    // Generic modal close
    document.getElementById('generic-modal-close').addEventListener('click', closeModal);
    document.getElementById('generic-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'generic-modal-backdrop') closeModal();
    });

    // Transaction Modal bindings
    document.getElementById('tx-modal-close').addEventListener('click', closeTxModal);
    document.getElementById('tx-btn-cancel').addEventListener('click', closeTxModal);
    document.getElementById('tx-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'tx-modal-backdrop') closeTxModal();
    });

    document.querySelectorAll('#tx-type-tabs .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => setTxTypeUI(btn.getAttribute('data-type')));
    });

    document.getElementById('tx-iou-dir').addEventListener('change', syncIouAccountLabel);

    const txAmtInput = document.getElementById('tx-amount');
    txAmtInput.addEventListener('input', updateCalcPreview);
    const txCalcOps = document.getElementById('tx-calc-ops');
    if (txCalcOps) {
      txCalcOps.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-op]');
        if (!btn) return;
        const op = btn.getAttribute('data-op');
        if (op === '=') {
          const res = App.calc.evaluateAmountExpr(txAmtInput.value);
          if (res.ok && res.value > 0) {
            txAmtInput.value = String(App.calc.round2(res.value));
            updateCalcPreview();
          }
          txAmtInput.focus();
          return;
        }
        const cur = txAmtInput.value.trim();
        if (!cur) {
          txAmtInput.focus();
          return;
        }
        if (/[+\-*/]$/.test(cur)) {
          txAmtInput.value = cur.slice(0, -1) + op;
        } else {
          txAmtInput.value = cur + op;
        }
        updateCalcPreview();
        txAmtInput.focus();
      });
    }
    document.getElementById('tx-date-today').addEventListener('click', () => {
      document.getElementById('tx-date').value = todayISO();
      document.getElementById('tx-time').value = nowTime();
    });

    document.getElementById('tx-merchant').addEventListener('change', (e) => {
      if (txEditId || txType === 'transfer') return;
      const map = App.state.getDistinctMerchants();
      const matchedCat = map[e.target.value.trim()];
      if (matchedCat) {
        const sel = document.getElementById('tx-category');
        if (Array.from(sel.options).some((o) => o.value === matchedCat)) {
          sel.value = matchedCat;
          renderCatPicker();
        }
      }
    });

    document.getElementById('tx-cat-picker').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-pick');
      if (!btn) return;
      document.getElementById('tx-category').value = btn.getAttribute('data-cat-id');
      renderCatPicker();
    });

    document.getElementById('tx-toggle-split').addEventListener('click', () => {
      txSplitsMode = !txSplitsMode;
      document.getElementById('tx-splits-wrap').classList.toggle('hidden', !txSplitsMode);
      if (txSplitsMode && document.getElementById('tx-splits-list').children.length === 0) {
        const curCat = document.getElementById('tx-category').value;
        addSplitRow(curCat, '');
        addSplitRow(curCat, '');
      }
      updateSplitSummary();
    });

    document.getElementById('tx-add-split-row').addEventListener('click', () => {
      addSplitRow(document.getElementById('tx-category').value, '');
    });

    document.getElementById('tx-receipt-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const compressed = await App.utils.compressImageFile(file, 1000, 0.72);
        txReceiptState = compressed;
        document.getElementById('tx-receipt-preview').src = compressed;
        document.getElementById('tx-receipt-preview-wrap').classList.remove('hidden');
        document.getElementById('tx-receipt-clear').classList.remove('hidden');
      } catch (err) {
        toast(err.message || 'Could not process receipt image.');
      }
    });

    document.getElementById('tx-receipt-clear').addEventListener('click', () => {
      txReceiptState = '__REMOVE__';
      document.getElementById('tx-receipt-input').value = '';
      document.getElementById('tx-receipt-preview-wrap').classList.add('hidden');
      document.getElementById('tx-receipt-clear').classList.add('hidden');
    });

    document.getElementById('tx-form').addEventListener('submit', (e) => {
      e.preventDefault();
      handleSaveTx(false);
    });
    document.getElementById('tx-btn-save-new').addEventListener('click', () => handleSaveTx(true));
    document.getElementById('tx-btn-delete').addEventListener('click', async () => {
      if (!txEditId) return;
      const targetId = txEditId;
      closeTxModal();
      const trashed = await App.state.deleteTransaction(targetId);
      if (trashed) {
        toast('Moved to Trash.', 'Undo', () => App.state.restoreTrashItem(trashed.id));
      }
    });
    document.getElementById('tx-btn-duplicate').addEventListener('click', () => {
      if (!txEditId) return;
      const orig = App.state.getData().transactions.find((t) => t.id === txEditId);
      if (!orig) return;
      const copy = App.utils.deepClone(orig);
      delete copy.id;
      delete copy.createdAt;
      delete copy.updatedAt;
      copy.date = todayISO();
      copy.time = nowTime();
      copy.receiptId = null;
      openTxModal(copy);
    });

    // PIN native keyboard unlock
    const pinInputEl = document.getElementById('pin-native-input');
    const pinFormEl = document.getElementById('pin-unlock-form');
    const pinToggleEl = document.getElementById('pin-show-toggle');
    if (pinInputEl) {
      pinInputEl.addEventListener('input', () => {
        attemptUnlock(pinInputEl.value, false);
      });
    }
    // Tapping the dots focuses the (visually hidden) PIN field and opens the keypad
    const pinDotsEl = document.getElementById('pin-dots');
    if (pinDotsEl && pinInputEl) {
      pinDotsEl.addEventListener('click', () => pinInputEl.focus());
    }
    if (pinFormEl) {
      pinFormEl.addEventListener('submit', (e) => {
        e.preventDefault();
        attemptUnlock(pinInputEl ? pinInputEl.value : '', true);
      });
    }
    if (pinToggleEl && pinInputEl) {
      pinToggleEl.addEventListener('click', () => {
        const showPlain = pinInputEl.type === 'password';
        pinInputEl.type = showPlain ? 'text' : 'password';
        pinToggleEl.textContent = showPlain ? 'Hide' : 'Show';
        pinToggleEl.setAttribute('aria-pressed', showPlain ? 'true' : 'false');
        pinInputEl.focus();
      });
    }

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (App.state.getData().settings.pinEnabled && !isUnlocked) {
        return;
      }

      if (e.key === 'Escape') {
        if (!document.getElementById('tx-modal-backdrop').classList.contains('hidden')) closeTxModal();
        else if (!document.getElementById('generic-modal-backdrop').classList.contains('hidden')) closeModal();
        else if (document.body.classList.contains('mobile-nav-open')) setMobileNavOpen(false);
        return;
      }

      const txOpen = !document.getElementById('tx-modal-backdrop').classList.contains('hidden');
      const genOpen = !document.getElementById('generic-modal-backdrop').classList.contains('hidden');
      if (txOpen || genOpen || e.ctrlKey || e.metaKey || e.altKey) return;

      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openTxModal({ type: 'expense' });
      } else if (e.key === '/') {
        e.preventDefault();
        if (activeRoute !== 'ledger') navigate('ledger');
        global.setTimeout(() => {
          const searchEl = document.getElementById('ledger-search-input');
          if (searchEl) searchEl.focus();
        }, 40);
      }
    });

    // PWA Install Prompt
    global.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      document.getElementById('btn-install-pwa').classList.remove('hidden');
    });

    document.getElementById('btn-install-pwa').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      document.getElementById('btn-install-pwa').classList.add('hidden');
    });
  }

  // The server build keeps no offline cache (it would hold API responses), so remove any
  // service worker left over from the static build on this origin.
  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => {});
      if (global.caches) {
        global.caches.keys().then((keys) => keys.forEach((k) => global.caches.delete(k))).catch(() => {});
      }
    }
  }

  // Called when the server refuses a save because the PIN unlock ended.
  function forceLock() {
    if (!App.state.getData().settings.pinEnabled) App.state.getData().settings.pinEnabled = true;
    isUnlocked = false;
    showLockScreen();
  }

  App.ui = {
    forceLock,
    navigate,
    getActiveRoute: () => activeRoute,
    isUnlocked: () => isUnlocked || !App.state.getData().settings.pinEnabled,
    render,
    toast,
    openModal,
    closeModal,
    confirmDialog,
    openTxModal,
    closeTxModal,
    viewReceiptModal,
    renderTransactionRow
  };

  async function boot() {
    wireGlobalEvents();
    registerServiceWorker();
    App.state.subscribe(() => render());
    const me = await App.authUI.ensureSignedIn(); // sign in / create account before any data loads
    App.currentUser = { username: (me && me.username) || '' };
    const data = await App.state.init();
    stateInitialized = true;

    if (data.settings.pinEnabled && !isUnlocked) {
      showLockScreen(true);
      const pinInputEl = document.getElementById('pin-native-input');
      if (pinInputEl && pinInputEl.value && pinInputEl.value.length >= 4) {
        attemptUnlock(pinInputEl.value, false);
      }
    } else {
      isUnlocked = true;
      document.documentElement.classList.remove('pin-prelock');
      document.getElementById('pin-overlay').classList.add('hidden');
    }

    render();
    handleLaunchHash();
    // Home-screen / app-icon shortcuts change the URL hash while the app is
    // already open (no reload), so keep listening.
    global.addEventListener('hashchange', handleLaunchHash);
    bootFinished = true;
  }

  // Shortcuts from the installed app icon: #add, #add-income, #add-transfer,
  // or a page name such as #ledger / #budgets.
  const QUICK_ADD_HASHES = {
    add: 'expense',
    'add-expense': 'expense',
    'add-income': 'income',
    'add-transfer': 'transfer'
  };

  function handleLaunchHash() {
    if (!isUnlocked && App.state.getData().settings.pinEnabled) return;
    const hash = (global.location.hash || '').replace('#', '').trim();
    if (!hash) return;
    const clearHash = () => {
      if (global.history && typeof global.history.replaceState === 'function') {
        global.history.replaceState(null, '', global.location.pathname + global.location.search);
      }
    };
    if (QUICK_ADD_HASHES[hash]) {
      clearHash(); // so a reload doesn't reopen the form
      openTxModal({ type: QUICK_ADD_HASHES[hash] });
    } else if (ROUTE_TITLES[hash]) {
      clearHash();
      navigate(hash);
    }
  }

  document.addEventListener('DOMContentLoaded', () => { boot().catch(showCrashScreen); });
})(window);
