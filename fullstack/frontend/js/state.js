(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { uid, todayISO, round2, deepClone } = App.utils;

  let ledger = App.seed.createEmptyLedger('INR');
  let bootSource = 'Fresh Setup';
  let lockedStub = false; // holding the PIN-screen placeholder instead of the real ledger
  let unsavedWhileLocked = false; // a save was refused (unlock lost); memory holds unsaved edits
  let conflictPrompt = false;
  const listeners = [];

  function subscribe(fn) {
    listeners.push(fn);
  }

  function notify() {
    listeners.forEach((fn) => {
      try {
        fn(ledger);
      } catch (err) {
        console.error('State listener error:', err);
      }
    });
  }

  let lastSaveWarnAt = 0;
  async function handleConflict() {
    if (conflictPrompt) return;
    conflictPrompt = true;
    try {
      const overwrite = await App.ui.confirmDialog({
        title: 'Data changed elsewhere',
        message: 'This ledger was changed in another tab or device. Overwrite it with what you see here, or cancel to reload the saved copy.',
        confirmLabel: 'Overwrite with mine',
        danger: true
      });
      if (overwrite) {
        App.storage.adoptServerRevision();
        await saveChecked();
        notify();
      } else {
        global.location.reload();
      }
    } finally {
      conflictPrompt = false;
    }
  }

  async function saveChecked() {
    // The placeholder ledger behind the PIN screen must never be written to the server.
    if (lockedStub) return { idbOk: false, mirrorOk: false, locked: true, silent: true };
    const res = await App.storage.saveLedger(ledger);
    if (res && res.authRequired) {
      if (App.ui && App.ui.toast) App.ui.toast('Your session ended. Reloading to sign in again.');
      global.setTimeout(() => global.location.reload(), 1500);
    }
    if (res && res.locked && !res.silent) {
      unsavedWhileLocked = true;
      if (App.ui && App.ui.forceLock) App.ui.forceLock();
    }
    if (res && res.conflict) {
      handleConflict();
    } else if (res && !res.silent && !res.authRequired && !res.idbOk && !res.mirrorOk) {
      const now = Date.now();
      if (now - lastSaveWarnAt > 30000) {
        lastSaveWarnAt = now;
        let msg = 'Could not save to the server. Export a backup now to avoid losing data.';
        if (res.locked) msg = 'Session locked. Unlock with your PIN to keep saving.';
        else if (res.offline) msg = 'Cannot reach the server. Changes are not saved yet.';
        else if (res.message) msg = 'Not saved: ' + res.message;
        if (App.ui && typeof App.ui.toast === 'function') App.ui.toast(msg);
        else console.error(msg);
      }
    }
    return res;
  }

  async function persist() {
    await saveChecked();
    notify();
  }

  function getData() {
    return ledger;
  }

  function getBootSource() {
    return bootSource;
  }

  function getCategoryMap() {
    const map = {};
    (ledger.categories || []).forEach((c) => { map[c.id] = c; });
    return map;
  }

  function getAccountMap() {
    const map = {};
    (ledger.accounts || []).forEach((a) => { map[a.id] = a; });
    return map;
  }

  function getComputedAccounts() {
    return App.calc.computeAccountBalances(ledger.accounts, ledger.transactions);
  }

  function getDistinctTags() {
    const set = new Set();
    (ledger.transactions || []).forEach((tx) => {
      if (tx && !tx.deletedAt && Array.isArray(tx.tags)) {
        tx.tags.forEach((t) => { if (t) set.add(t); });
      }
    });
    return Array.from(set).sort();
  }

  function getDistinctIouPersons() {
    const set = new Set();
    (ledger.debts || []).forEach((d) => {
      if (d && d.person) set.add(d.person);
    });
    return Array.from(set).sort();
  }

  function getDistinctMerchants() {
    const map = {};
    (ledger.transactions || []).forEach((tx) => {
      if (tx && !tx.deletedAt && tx.merchant) {
        map[tx.merchant] = tx.categoryId || map[tx.merchant];
      }
    });
    return map;
  }

  // Theme preference is 'light' | 'dark' | 'system'. The document only ever
  // carries the resolved value so CSS needs a single [data-theme="dark"] rule.
  let themeMedia = null;
  const THEME_BAR_COLORS = { light: '#0E4D3A', dark: '#0A110E' };

  function resolveTheme(pref) {
    if (pref === 'system') {
      return global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return pref === 'dark' ? 'dark' : 'light';
  }

  function applyTheme() {
    const pref = (ledger.settings && ledger.settings.theme) || 'light';
    const resolved = resolveTheme(pref);
    document.documentElement.setAttribute('data-theme', resolved);
    try {
      global.localStorage.setItem('hishob_prefs', JSON.stringify({ settings: { theme: pref, pinEnabled: Boolean(ledger.settings && ledger.settings.pinEnabled) } }));
    } catch (_) { /* storage blocked */ }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', THEME_BAR_COLORS[resolved]);

    if (!themeMedia && global.matchMedia) {
      themeMedia = global.matchMedia('(prefers-color-scheme: dark)');
      const onSystemChange = () => {
        if (ledger.settings && ledger.settings.theme === 'system') {
          applyTheme();
          notify();
        }
      };
      if (typeof themeMedia.addEventListener === 'function') themeMedia.addEventListener('change', onSystemChange);
      else if (typeof themeMedia.addListener === 'function') themeMedia.addListener(onSystemChange);
    }
  }

  function purgeExpiredTrash() {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const removedReceiptIds = [];
    ledger.trash = (ledger.trash || []).filter((item) => {
      const ts = Date.parse(item.deletedAt || '') || Date.now();
      if (ts < cutoff) {
        if (item.receiptId) removedReceiptIds.push(item.receiptId);
        return false;
      }
      return true;
    });
    removedReceiptIds.forEach((id) => App.storage.deleteReceipt(id));
  }

  function normalizeLedgerData(raw) {
    const base = App.seed.createEmptyLedger();
    if (!raw || typeof raw !== 'object') return base;
    return {
      ...base,
      ...raw,
      settings: {
        ...base.settings,
        ...(raw.settings || {}),
        pinLength: raw.settings && raw.settings.pinLength ? Number(raw.settings.pinLength) : 0
      },
      accounts: Array.isArray(raw.accounts) ? raw.accounts : base.accounts,
      categories: Array.isArray(raw.categories) ? raw.categories : base.categories,
      transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
      budgets: {
        overall: { ...base.budgets.overall, ...((raw.budgets && raw.budgets.overall) || {}) },
        categories: (raw.budgets && raw.budgets.categories && typeof raw.budgets.categories === 'object') ? raw.budgets.categories : {}
      },
      recurring: Array.isArray(raw.recurring) ? raw.recurring : [],
      goals: Array.isArray(raw.goals) ? raw.goals : [],
      debts: Array.isArray(raw.debts) ? raw.debts : [],
      trash: Array.isArray(raw.trash) ? raw.trash : []
    };
  }

  async function init() {
    const loaded = await App.storage.loadLedger();
    bootSource = loaded.source;
    if (loaded.data) {
      ledger = normalizeLedgerData(loaded.data);
    } else {
      ledger = App.seed.createEmptyLedger('INR');
      await App.storage.saveLedger(ledger);
    }

    lockedStub = Boolean(loaded.locked);
    purgeExpiredTrash();
    if (!lockedStub) {
      applyTheme();
      await processAutoRecurring();
    }
    notify();

    // Ask browser for durable persistent storage silently on launch
    App.storage.requestPersistence().then(() => notify());
    return ledger;
  }

  async function saveTransaction(txInput, receiptDataUrl) {
    const now = new Date().toISOString();
    const isEdit = Boolean(txInput.id);
    const existing = isEdit ? ledger.transactions.find((t) => t.id === txInput.id) : null;

    let receiptId = existing ? existing.receiptId : null;
    if (receiptDataUrl === '__REMOVE__') {
      if (receiptId) await App.storage.deleteReceipt(receiptId);
      receiptId = null;
    } else if (receiptDataUrl && App.utils.isSafeImageDataUrl(receiptDataUrl)) {
      if (!receiptId) receiptId = uid('rcpt');
      await App.storage.saveReceipt(receiptId, receiptDataUrl);
    }

    const isNonCatType = txInput.type === 'transfer' || txInput.type === 'lend' || txInput.type === 'borrow';
    const record = {
      id: existing ? existing.id : uid('tx'),
      date: txInput.date || todayISO(),
      time: txInput.time || '12:00',
      type: txInput.type || 'expense',
      amount: round2(Number(txInput.amount) || 0),
      categoryId: isNonCatType ? '' : (txInput.categoryId || ''),
      accountId: txInput.accountId,
      toAccountId: txInput.type === 'transfer' ? (txInput.toAccountId || '') : '',
      fee: txInput.type === 'transfer' ? round2(Number(txInput.fee) || 0) : 0,
      debtId: txInput.debtId !== undefined ? txInput.debtId : (existing ? existing.debtId || '' : ''),
      iouRole: txInput.iouRole !== undefined ? txInput.iouRole : (existing ? existing.iouRole || '' : ''),
      person: txInput.person !== undefined ? txInput.person : (existing ? existing.person || '' : ''),
      merchant: (txInput.merchant || '').trim(),
      tags: Array.isArray(txInput.tags) ? txInput.tags : [],
      splits: isNonCatType ? null : (Array.isArray(txInput.splits) && txInput.splits.length > 0 ? txInput.splits : null),
      notes: (txInput.notes || '').trim(),
      receiptId,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    };

    if (existing) {
      ledger.transactions = ledger.transactions.map((t) => (t.id === record.id ? record : t));
    } else {
      ledger.transactions.unshift(record);
    }
    ledger.initialized = true;
    await persist();
    return record;
  }

  async function deleteTransaction(id) {
    const idx = ledger.transactions.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const item = ledger.transactions[idx];
    ledger.transactions.splice(idx, 1);
    const trashed = { ...item, deletedAt: new Date().toISOString() };
    ledger.trash.unshift(trashed);
    await persist();
    return trashed;
  }

  async function restoreTrashItem(id) {
    const idx = ledger.trash.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const item = { ...ledger.trash[idx] };
    delete item.deletedAt;
    ledger.trash.splice(idx, 1);
    ledger.transactions.unshift(item);
    await persist();
    return true;
  }

  async function purgeTrashItem(id) {
    const idx = ledger.trash.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const [removed] = ledger.trash.splice(idx, 1);
    if (removed && removed.receiptId) {
      await App.storage.deleteReceipt(removed.receiptId);
    }
    await persist();
  }

  async function emptyTrash() {
    const ids = ledger.trash.map((t) => t.receiptId).filter(Boolean);
    ledger.trash = [];
    for (const rid of ids) await App.storage.deleteReceipt(rid);
    await persist();
  }

  async function bulkUpdateTransactions(ids, action) {
    const idSet = new Set(ids);
    if (action.type === 'delete') {
      const now = new Date().toISOString();
      const kept = [];
      ledger.transactions.forEach((t) => {
        if (idSet.has(t.id)) {
          ledger.trash.unshift({ ...t, deletedAt: now });
        } else {
          kept.push(t);
        }
      });
      ledger.transactions = kept;
    } else if (action.type === 'category' && action.categoryId) {
      ledger.transactions = ledger.transactions.map((t) => {
        if (idSet.has(t.id) && (t.type === 'expense' || t.type === 'income')) {
          return { ...t, categoryId: action.categoryId, splits: null, updatedAt: new Date().toISOString() };
        }
        return t;
      });
    } else if (action.type === 'tag' && action.tag) {
      ledger.transactions = ledger.transactions.map((t) => {
        if (idSet.has(t.id)) {
          const tags = new Set(t.tags || []);
          tags.add(action.tag);
          return { ...t, tags: Array.from(tags), updatedAt: new Date().toISOString() };
        }
        return t;
      });
    }
    await persist();
  }

  async function saveAccount(accInput) {
    const existing = accInput.id ? ledger.accounts.find((a) => a.id === accInput.id) : null;
    const record = {
      id: existing ? existing.id : uid('acc'),
      name: (accInput.name || 'Account').trim(),
      type: accInput.type || 'bank',
      openingBalance: round2(Number(accInput.openingBalance) || 0),
      creditLimit: round2(Number(accInput.creditLimit) || 0),
      note: (accInput.note || '').trim(),
      archived: Boolean(accInput.archived)
    };
    if (existing) {
      ledger.accounts = ledger.accounts.map((a) => (a.id === record.id ? record : a));
    } else {
      ledger.accounts.push(record);
    }
    ledger.initialized = true;
    await persist();
    return record;
  }

  async function reconcileAccount(accountId, actualBalance, note) {
    const accounts = getComputedAccounts();
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return null;
    const diff = round2(Number(actualBalance) - acc.balance);
    if (Math.abs(diff) < 0.01) return null;

    const isPositive = diff > 0;
    const fallbackCat = isPositive ? 'cat_misc_inc' : 'cat_misc_exp';
    return saveTransaction({
      date: todayISO(),
      time: App.utils.nowTime(),
      type: isPositive ? 'income' : 'expense',
      amount: Math.abs(diff),
      categoryId: fallbackCat,
      accountId,
      merchant: 'Balance Adjustment',
      tags: ['reconcile'],
      notes: note || ('Reconciled balance to ' + App.utils.formatMoney(actualBalance, ledger.settings, false))
    });
  }

  async function saveCategory(catInput) {
    const existing = catInput.id ? ledger.categories.find((c) => c.id === catInput.id) : null;
    const name = (catInput.name || 'Category').trim();
    const record = {
      id: existing ? existing.id : uid('cat'),
      name,
      type: catInput.type || 'expense',
      color: catInput.color || '#0E4D3A',
      short: (catInput.short || name.slice(0, 2)).toUpperCase(),
      archived: Boolean(catInput.archived)
    };
    if (existing) {
      ledger.categories = ledger.categories.map((c) => (c.id === record.id ? record : c));
    } else {
      ledger.categories.push(record);
    }
    await persist();
    return record;
  }

  async function saveOverallBudget(limit, rollover) {
    ledger.budgets.overall = {
      limit: Math.max(0, round2(Number(limit) || 0)),
      rollover: Boolean(rollover)
    };
    await persist();
  }

  async function saveCategoryBudget(categoryId, limit, rollover) {
    const cleanLimit = Math.max(0, round2(Number(limit) || 0));
    if (cleanLimit <= 0) {
      delete ledger.budgets.categories[categoryId];
    } else {
      ledger.budgets.categories[categoryId] = { limit: cleanLimit, rollover: Boolean(rollover) };
    }
    await persist();
  }

  async function saveRecurring(ruleInput) {
    const existing = ruleInput.id ? ledger.recurring.find((r) => r.id === ruleInput.id) : null;
    const typeVal = ruleInput.type || 'expense';
    const isLoan = typeVal === 'lend' || typeVal === 'borrow';
    const record = {
      id: existing ? existing.id : uid('rec'),
      title: (ruleInput.title || 'Recurring Bill').trim(),
      type: typeVal,
      amount: round2(Number(ruleInput.amount) || 0),
      categoryId: isLoan ? '' : (ruleInput.categoryId || 'cat_utilities'),
      accountId: ruleInput.accountId,
      debtId: isLoan ? (ruleInput.debtId || '') : '',
      totalInstallments: Math.max(0, Math.floor(Number(ruleInput.totalInstallments) || 0)),
      completedCount: existing ? (Number(existing.completedCount) || 0) : Math.max(0, Math.floor(Number(ruleInput.completedCount) || 0)),
      frequency: ruleInput.frequency || 'monthly',
      nextDueDate: ruleInput.nextDueDate || todayISO(),
      anchorDay: Number((ruleInput.nextDueDate || todayISO()).slice(8, 10)) || 1,
      endDate: ruleInput.endDate || '',
      autoPost: Boolean(ruleInput.autoPost),
      paused: Boolean(ruleInput.paused),
      notes: (ruleInput.notes || '').trim()
    };
    if (existing) {
      ledger.recurring = ledger.recurring.map((r) => (r.id === record.id ? record : r));
    } else {
      ledger.recurring.push(record);
    }
    await persist();
    return record;
  }

  async function deleteRecurring(id) {
    ledger.recurring = ledger.recurring.filter((r) => r.id !== id);
    await persist();
  }

  function applyRecurringToLinkedDebt(rule, amt, payDate) {
    if (!rule || !rule.debtId) return null;
    const debt = ledger.debts.find((d) => d.id === rule.debtId);
    if (!debt) return null;
    if (!debt.settled) {
      debt.payments = debt.payments || [];
      debt.payments.push({ id: uid('pay'), date: payDate, amount: amt, note: 'Recurring: ' + rule.title });
      debt.paidAmount = round2((Number(debt.paidAmount) || 0) + amt);
      if (debt.paidAmount >= debt.amount) {
        debt.settled = true;
        rule.paused = true;
      }
    }
    return debt;
  }

  async function processAutoRecurring() {
    const today = todayISO();
    let postedCount = 0;
    const now = new Date().toISOString();

    ledger.recurring.forEach((rule) => {
      if (!rule.autoPost || !App.calc.isRuleActive(rule)) return;
      if (rule.totalInstallments > 0 && (rule.completedCount || 0) >= rule.totalInstallments) {
        rule.paused = true;
        return;
      }
      const dueDates = App.calc.getDueOccurrences(rule, today);
      if (dueDates.length === 0) return;

      const isLoan = rule.type === 'lend' || rule.type === 'borrow';
      let lastProcessedDate = null;

      for (const dueDate of dueDates) {
        if (rule.totalInstallments > 0 && (rule.completedCount || 0) >= rule.totalInstallments) {
          rule.paused = true;
          break;
        }
        const linkedDebt = rule.debtId ? ledger.debts.find((d) => d.id === rule.debtId) : null;
        if (linkedDebt && linkedDebt.settled) {
          rule.paused = true;
          break;
        }

        let amt = round2(Number(rule.amount) || 0);
        if (linkedDebt && !linkedDebt.settled) {
          const rem = Math.max(0, round2((Number(linkedDebt.amount) || 0) - (Number(linkedDebt.paidAmount) || 0)));
          if (rem > 0 && amt > rem) amt = rem;
        }
        if (amt <= 0) break;

        ledger.transactions.unshift({
          id: uid('tx'),
          date: dueDate,
          time: '09:00',
          type: rule.type || 'expense',
          amount: amt,
          categoryId: isLoan ? '' : rule.categoryId,
          accountId: rule.accountId,
          toAccountId: '',
          fee: 0,
          debtId: rule.debtId || '',
          iouRole: rule.type === 'lend' ? 'repay_paid' : (rule.type === 'borrow' ? 'repay_received' : ''),
          person: linkedDebt ? linkedDebt.person : '',
          merchant: rule.title,
          tags: isLoan ? ['recurring', 'loan-repay'] : ['recurring'],
          splits: null,
          notes: rule.notes || 'Auto-posted recurring entry',
          receiptId: null,
          createdAt: now,
          updatedAt: now
        });

        applyRecurringToLinkedDebt(rule, amt, dueDate);
        rule.completedCount = (Number(rule.completedCount) || 0) + 1;
        if (rule.totalInstallments > 0 && rule.completedCount >= rule.totalInstallments) {
          rule.paused = true;
        }
        lastProcessedDate = dueDate;
        postedCount++;
      }

      if (lastProcessedDate) {
        rule.nextDueDate = App.calc.advanceDate(lastProcessedDate, rule.frequency || 'monthly', rule.anchorDay);
      }
    });

    if (postedCount > 0) {
      await saveChecked();
    }
    return postedCount;
  }

  async function confirmRecurringPayment(ruleId, customAmount, customDate) {
    const rule = ledger.recurring.find((r) => r.id === ruleId);
    if (!rule) return null;
    const amt = customAmount !== undefined ? round2(Number(customAmount) || rule.amount) : rule.amount;
    const payDate = customDate || rule.nextDueDate || todayISO();
    const isLoan = rule.type === 'lend' || rule.type === 'borrow';
    const linkedDebt = rule.debtId ? ledger.debts.find((d) => d.id === rule.debtId) : null;

    await saveTransaction({
      date: payDate,
      time: App.utils.nowTime(),
      type: rule.type || 'expense',
      amount: amt,
      categoryId: isLoan ? '' : rule.categoryId,
      accountId: rule.accountId,
      debtId: rule.debtId || '',
      iouRole: rule.type === 'lend' ? 'repay_paid' : (rule.type === 'borrow' ? 'repay_received' : ''),
      person: linkedDebt ? linkedDebt.person : '',
      merchant: rule.title,
      tags: isLoan ? ['recurring', 'loan-repay'] : ['recurring'],
      notes: rule.notes || (isLoan ? 'Recurring loan repayment' : 'Confirmed recurring bill')
    });

    applyRecurringToLinkedDebt(rule, amt, payDate);
    rule.completedCount = (Number(rule.completedCount) || 0) + 1;
    if (rule.totalInstallments > 0 && rule.completedCount >= rule.totalInstallments) {
      rule.paused = true;
    }
    rule.nextDueDate = App.calc.advanceDate(rule.nextDueDate || payDate, rule.frequency || 'monthly', rule.anchorDay);
    await persist();
    return rule;
  }

  async function skipRecurringOccurrence(ruleId) {
    const rule = ledger.recurring.find((r) => r.id === ruleId);
    if (!rule) return;
    rule.nextDueDate = App.calc.advanceDate(rule.nextDueDate || todayISO(), rule.frequency || 'monthly', rule.anchorDay);
    await persist();
  }

  async function saveGoal(goalInput) {
    const existing = goalInput.id ? ledger.goals.find((g) => g.id === goalInput.id) : null;
    const record = {
      id: existing ? existing.id : uid('goal'),
      name: (goalInput.name || 'Savings Goal').trim(),
      targetAmount: round2(Number(goalInput.targetAmount) || 0),
      savedAmount: round2(Number(goalInput.savedAmount) || 0),
      targetDate: goalInput.targetDate || '',
      accountId: goalInput.accountId || '',
      notes: (goalInput.notes || '').trim()
    };
    if (existing) {
      ledger.goals = ledger.goals.map((g) => (g.id === record.id ? record : g));
    } else {
      ledger.goals.push(record);
    }
    await persist();
    return record;
  }

  async function contributeGoal(goalId, amount, fromAccountId, toGoalAccountId) {
    const goal = ledger.goals.find((g) => g.id === goalId);
    if (!goal) return;
    const amt = round2(Number(amount) || 0);
    if (amt <= 0) return;
    goal.savedAmount = round2(goal.savedAmount + amt);
    if (fromAccountId && toGoalAccountId && fromAccountId !== toGoalAccountId) {
      await saveTransaction({
        date: todayISO(),
        time: App.utils.nowTime(),
        type: 'transfer',
        amount: amt,
        accountId: fromAccountId,
        toAccountId: toGoalAccountId,
        merchant: 'Goal: ' + goal.name,
        tags: ['goal'],
        notes: 'Contribution toward savings goal'
      });
    } else {
      await persist();
    }
  }

  async function deleteGoal(goalId) {
    ledger.goals = ledger.goals.filter((g) => g.id !== goalId);
    await persist();
  }

  async function saveDebt(debtInput) {
    const existing = debtInput.id ? ledger.debts.find((d) => d.id === debtInput.id) : null;
    const record = {
      id: existing ? existing.id : uid('debt'),
      direction: debtInput.direction || 'lent',
      person: (debtInput.person || '').trim(),
      amount: round2(Number(debtInput.amount) || 0),
      paidAmount: existing ? existing.paidAmount : round2(Number(debtInput.paidAmount) || 0),
      date: debtInput.date || todayISO(),
      dueDate: debtInput.dueDate || '',
      note: (debtInput.note || '').trim(),
      settled: false,
      payments: existing ? (existing.payments || []) : []
    };
    record.settled = record.paidAmount >= record.amount;
    if (existing) {
      ledger.debts = ledger.debts.map((d) => (d.id === record.id ? record : d));
    } else {
      ledger.debts.unshift(record);
    }
    await persist();
    return record;
  }

  async function addDebtPayment(debtId, amount, note, accountId) {
    const debt = ledger.debts.find((d) => d.id === debtId);
    if (!debt) return;
    const amt = round2(Number(amount) || 0);
    if (amt <= 0) return;
    debt.payments = debt.payments || [];
    debt.payments.push({ id: uid('pay'), date: todayISO(), amount: amt, note: (note || '').trim() });
    debt.paidAmount = round2((Number(debt.paidAmount) || 0) + amt);
    if (debt.paidAmount >= debt.amount) debt.settled = true;

    if (accountId) {
      const isLent = debt.direction === 'lent';
      await saveTransaction({
        date: todayISO(),
        time: App.utils.nowTime(),
        type: isLent ? 'borrow' : 'lend',
        amount: amt,
        accountId,
        debtId: debt.id,
        iouRole: isLent ? 'repay_received' : 'repay_paid',
        person: debt.person,
        merchant: (isLent ? 'Repayment from ' : 'Repayment to ') + debt.person,
        tags: ['iou'],
        notes: note || debt.note
      });
    } else {
      await persist();
    }
  }

  async function saveIouEntry(input, receiptDataUrl) {
    const isLent = input.direction !== 'borrowed';
    const person = (input.person || '').trim();
    const debtRecord = {
      id: uid('debt'),
      direction: isLent ? 'lent' : 'borrowed',
      person,
      amount: round2(Number(input.amount) || 0),
      paidAmount: 0,
      date: input.date || todayISO(),
      dueDate: input.dueDate || '',
      note: (input.notes || '').trim(),
      settled: false,
      payments: []
    };
    ledger.debts.unshift(debtRecord);
    ledger.initialized = true;

    if (input.affectAccount && input.accountId) {
      await saveTransaction({
        date: input.date || todayISO(),
        time: input.time || App.utils.nowTime(),
        type: isLent ? 'lend' : 'borrow',
        amount: debtRecord.amount,
        accountId: input.accountId,
        debtId: debtRecord.id,
        iouRole: isLent ? 'lent' : 'borrowed',
        person,
        merchant: (isLent ? 'Gave to ' : 'Borrowed from ') + person,
        tags: input.tags && input.tags.length ? input.tags : ['iou'],
        notes: input.notes || ''
      }, receiptDataUrl);
    } else {
      await persist();
    }
    return debtRecord;
  }

  async function deleteDebt(debtId) {
    ledger.debts = ledger.debts.filter((d) => d.id !== debtId);
    await persist();
  }

  async function updateSettings(patch) {
    ledger.settings = { ...ledger.settings, ...patch };
    applyTheme();
    await persist();
  }

  async function setPin(pin) {
    const cleanPin = String(pin || '').trim();
    await App.storage.setPin(cleanPin); // hashed and stored server-side
    await updateSettings({ pinEnabled: true, pinSalt: '', pinHash: '', pinLength: cleanPin.length || 4 });
  }

  async function removePin() {
    await App.storage.removePin();
    await updateSettings({ pinEnabled: false, pinSalt: '', pinHash: '', pinLength: 0 });
  }

  // The in-memory PIN flags must match what the server enforces (imports/snapshots carry stale ones).
  async function syncPinFlags() {
    const st = await App.storage.getAuthStatus();
    ledger.settings = { ...ledger.settings, pinEnabled: Boolean(st.pinEnabled), pinLength: st.pinLength || 0, pinHash: '', pinSalt: '' };
  }

  // The server checks the PIN and unlocks this session; only then is the real ledger loaded.
  async function verifyPin(pin) {
    if (!ledger.settings.pinEnabled) return true;
    const res = await App.storage.login(pin);
    if (!res.ok) {
      if (res.status === 429 && App.ui && App.ui.toast) App.ui.toast(res.message);
      return false;
    }
    const keepLocalEdits = unsavedWhileLocked && !lockedStub;
    const loaded = await App.storage.loadLedger(); // also refreshes the server revision
    lockedStub = Boolean(loaded.locked);
    if (keepLocalEdits) {
      // Edits made after the unlock ended exist only in memory: push them, never discard them.
      await syncPinFlags();
      const saved = await saveChecked();
      if (saved && saved.ok) unsavedWhileLocked = false;
    } else if (loaded.data && !loaded.locked) {
      ledger = normalizeLedgerData(loaded.data);
      bootSource = loaded.source;
      applyTheme();
      await processAutoRecurring();
    }
    notify(); // repaint: the screen behind the lock still showed the placeholder ledger
    return true;
  }

  async function applyInitialSetup(currencyCode, cashBal, bankBal) {
    const meta = App.utils.getCurrencyMeta(currencyCode);
    ledger.settings.currency = meta.code;
    ledger.settings.numberLocale = meta.locale;
    ledger.initialized = true;
    ledger.setupDismissed = true;
    const cash = ledger.accounts.find((a) => a.id === 'acc_cash');
    const bank = ledger.accounts.find((a) => a.id === 'acc_bank');
    if (cash && cashBal !== '' && cashBal !== null && cashBal !== undefined) {
      cash.openingBalance = round2(Number(cashBal) || 0);
    }
    if (bank && bankBal !== '' && bankBal !== null && bankBal !== undefined) {
      bank.openingBalance = round2(Number(bankBal) || 0);
    }
    await persist();
  }

  async function loadSampleData() {
    await App.storage.savePreRestoreSnapshot(deepClone(ledger));
    const currentTheme = ledger.settings.theme;
    ledger = App.seed.createSampleLedger();
    ledger.settings.theme = currentTheme;
    await syncPinFlags();
    applyTheme();
    await persist();
  }

  // An id may live in transactions or trash, never both (the server enforces this).
  function dedupeTrash() {
    const live = new Set(ledger.transactions.map((t) => t.id));
    ledger.trash = ledger.trash.filter((t) => !live.has(t.id));
  }

  async function importVault(parsedPayload, mode) {
    const { data, receipts } = App.backup.validateVaultPayload(parsedPayload);
    await App.storage.savePreRestoreSnapshot(deepClone(ledger));

    if (mode === 'replace') {
      ledger = normalizeLedgerData(data);
      for (const [rid, val] of Object.entries(receipts || {})) {
        if (App.utils.isSafeImageDataUrl(val)) {
          await App.storage.saveReceipt(rid, val);
        }
      }
    } else {
      const accRes = App.backup.mergeById(ledger.accounts, data.accounts);
      const catRes = App.backup.mergeById(ledger.categories, data.categories);
      const trashedIds = new Set(ledger.trash.map((t) => t.id));
      const txRes = App.backup.mergeById(ledger.transactions, (data.transactions || []).filter((t) => !trashedIds.has(t.id)));
      const recRes = App.backup.mergeById(ledger.recurring, data.recurring);
      const goalRes = App.backup.mergeById(ledger.goals, data.goals);
      const debtRes = App.backup.mergeById(ledger.debts, data.debts);
      ledger.accounts = accRes.items;
      ledger.categories = catRes.items;
      ledger.transactions = txRes.items;
      ledger.recurring = recRes.items;
      ledger.goals = goalRes.items;
      ledger.debts = debtRes.items;
      for (const [rid, val] of Object.entries(receipts || {})) {
        if (App.utils.isSafeImageDataUrl(val)) {
          await App.storage.saveReceipt(rid, val);
        }
      }
    }

    dedupeTrash();
    ledger.initialized = true;
    await syncPinFlags();
    applyTheme();
    await persist();
    return true;
  }

  async function importCsvTransactions(rowsInput) {
    const now = new Date().toISOString();
    let count = 0;
    rowsInput.forEach((item) => {
      ledger.transactions.unshift({
        id: uid('tx'),
        date: item.date || todayISO(),
        time: '12:00',
        type: item.type || 'expense',
        amount: round2(Number(item.amount) || 0),
        categoryId: item.categoryId || 'cat_misc_exp',
        accountId: item.accountId || (ledger.accounts[0] && ledger.accounts[0].id),
        toAccountId: '',
        fee: 0,
        merchant: (item.merchant || '').trim(),
        tags: item.tags || ['csv-import'],
        splits: null,
        notes: (item.notes || '').trim(),
        receiptId: null,
        createdAt: now,
        updatedAt: now
      });
      count++;
    });
    if (count > 0) {
      ledger.initialized = true;
      await persist();
    }
    return count;
  }

  async function restoreLastSafetySnapshot() {
    const snap = await App.storage.getPreRestoreSnapshot();
    if (!snap || !snap.data) return false;
    ledger = normalizeLedgerData(snap.data);
    await syncPinFlags();
    applyTheme();
    await persist();
    return true;
  }

  async function resetAllData() {
    await App.storage.savePreRestoreSnapshot(deepClone(ledger));
    const currentTheme = ledger.settings.theme;
    const currentCurrency = ledger.settings.currency;
    ledger = App.seed.createEmptyLedger(currentCurrency);
    ledger.settings.theme = currentTheme;
    await syncPinFlags();
    applyTheme();
    await persist();
  }

  App.state = {
    init,
    subscribe,
    getData,
    getBootSource,
    getCategoryMap,
    getAccountMap,
    getComputedAccounts,
    getDistinctTags,
    getDistinctMerchants,
    getDistinctIouPersons,
    saveTransaction,
    deleteTransaction,
    restoreTrashItem,
    purgeTrashItem,
    emptyTrash,
    bulkUpdateTransactions,
    saveAccount,
    reconcileAccount,
    saveCategory,
    saveOverallBudget,
    saveCategoryBudget,
    saveRecurring,
    deleteRecurring,
    processAutoRecurring,
    confirmRecurringPayment,
    skipRecurringOccurrence,
    saveGoal,
    contributeGoal,
    deleteGoal,
    saveDebt,
    saveIouEntry,
    addDebtPayment,
    deleteDebt,
    updateSettings,
    setPin,
    removePin,
    verifyPin,
    applyInitialSetup,
    loadSampleData,
    importVault,
    importCsvTransactions,
    restoreLastSafetySnapshot,
    resetAllData
  };
})(window);
