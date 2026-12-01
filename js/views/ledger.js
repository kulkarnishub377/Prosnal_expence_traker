(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const {
    todayISO,
    nowTime,
    monthKey,
    shiftMonth,
    formatDayHeader,
    formatMonthLabel,
    escHtml,
    formatMoney,
    deepClone
  } = App.utils;

  function createDefaultFilters() {
    return {
      month: todayISO().slice(0, 7),
      dateFrom: '',
      dateTo: '',
      search: '',
      type: 'all',
      accountId: 'all',
      categoryId: 'all',
      tag: 'all',
      sort: 'date_desc',
      minAmount: '',
      maxAmount: ''
    };
  }

  let filters = createDefaultFilters();
  let showMoreFilters = false;
  let bulkMode = false;
  const selectedIds = new Set();

  function buildMonthChoices(transactions) {
    const curYm = todayISO().slice(0, 7);
    const set = new Set([curYm, shiftMonth(curYm, -1)]);
    if (filters.month && filters.month !== 'all') {
      set.add(filters.month);
    }
    (transactions || []).forEach((tx) => {
      if (tx && !tx.deletedAt && tx.date) {
        set.add(monthKey(tx.date));
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }

  function applyParams(params) {
    if (!params || typeof params !== 'object') return;
    filters = { ...createDefaultFilters(), ...params };
    if ((params.dateFrom || params.dateTo) && params.month === undefined) {
      filters.month = 'all';
    }
    if (
      params.dateFrom ||
      params.dateTo ||
      (params.minAmount !== undefined && params.minAmount !== '') ||
      (params.maxAmount !== undefined && params.maxAmount !== '')
    ) {
      showMoreFilters = true;
    }
    selectedIds.clear();
  }

  function hasActiveNonDefaultFilters() {
    const def = createDefaultFilters();
    return (
      filters.month !== def.month ||
      filters.dateFrom !== '' ||
      filters.dateTo !== '' ||
      filters.search !== '' ||
      filters.type !== 'all' ||
      filters.accountId !== 'all' ||
      filters.categoryId !== 'all' ||
      filters.tag !== 'all' ||
      filters.sort !== 'date_desc' ||
      filters.minAmount !== '' ||
      filters.maxAmount !== ''
    );
  }

  function getFilteredTransactions(data) {
    const catMap = App.state.getCategoryMap();
    const accMap = App.state.getAccountMap();
    return App.calc.filterTransactions(data.transactions, filters, catMap, accMap);
  }

  function renderToolbar(data) {
    const monthChoices = buildMonthChoices(data.transactions);
    const monthOpts = [
      `<option value="all" ${filters.month === 'all' ? 'selected' : ''}>All Time</option>`,
      ...monthChoices.map((ym) => (
        `<option value="${escHtml(ym)}" ${filters.month === ym ? 'selected' : ''}>${escHtml(formatMonthLabel(ym))}</option>`
      ))
    ].join('');

    const accounts = data.accounts || [];
    const accOpts = [
      '<option value="all">All Accounts</option>',
      ...accounts.map((a) => (
        `<option value="${escHtml(a.id)}" ${filters.accountId === a.id ? 'selected' : ''}>${escHtml(a.name)}${a.archived ? ' (Archived)' : ''}</option>`
      ))
    ].join('');

    const categories = data.categories || [];
    const expCats = categories.filter((c) => c.type === 'expense');
    const incCats = categories.filter((c) => c.type === 'income');
    const renderCatOpt = (c) => (
      `<option value="${escHtml(c.id)}" ${filters.categoryId === c.id ? 'selected' : ''}>${escHtml(c.name)}${c.archived ? ' (Archived)' : ''}</option>`
    );
    const catOpts = [
      '<option value="all">All Categories</option>',
      expCats.length ? `<optgroup label="Expenses">${expCats.map(renderCatOpt).join('')}</optgroup>` : '',
      incCats.length ? `<optgroup label="Income">${incCats.map(renderCatOpt).join('')}</optgroup>` : ''
    ].join('');

    const tags = App.state.getDistinctTags();
    const tagOpts = [
      '<option value="all">All Tags</option>',
      ...tags.map((t) => `<option value="${escHtml(t)}" ${filters.tag === t ? 'selected' : ''}>#${escHtml(t)}</option>`)
    ].join('');

    const moreActive = Boolean(
      filters.dateFrom ||
      filters.dateTo ||
      filters.minAmount !== '' ||
      filters.maxAmount !== ''
    );

    return `
      <div class="stack-sm">
        <div class="toolbar">
          <input type="search" class="input toolbar-search" id="ledger-search-input" placeholder="Search payee, notes, category, tag..." value="${escHtml(filters.search)}" aria-label="Search transactions">

          <div class="row gap-1">
            <button type="button" class="btn btn-sm btn-icon" id="ledger-prev-month" title="Previous Month" aria-label="Previous Month">‹</button>
            <select class="select" id="ledger-month" aria-label="Filter by month">${monthOpts}</select>
            <button type="button" class="btn btn-sm btn-icon" id="ledger-next-month" title="Next Month" aria-label="Next Month">›</button>
          </div>

          <select class="select" id="ledger-type" aria-label="Filter by type">
            <option value="all" ${filters.type === 'all' ? 'selected' : ''}>All Types</option>
            <option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>Expense</option>
            <option value="income" ${filters.type === 'income' ? 'selected' : ''}>Income</option>
            <option value="transfer" ${filters.type === 'transfer' ? 'selected' : ''}>Transfer</option>
            <option value="lend" ${filters.type === 'lend' ? 'selected' : ''}>Gave / Lent</option>
            <option value="borrow" ${filters.type === 'borrow' ? 'selected' : ''}>Borrowed</option>
          </select>

          <select class="select" id="ledger-account" aria-label="Filter by account">${accOpts}</select>
          <select class="select" id="ledger-category" aria-label="Filter by category">${catOpts}</select>
          <select class="select" id="ledger-tag" aria-label="Filter by tag">${tagOpts}</select>

          <select class="select" id="ledger-sort" aria-label="Sort order">
            <option value="date_desc" ${filters.sort === 'date_desc' ? 'selected' : ''}>Newest First</option>
            <option value="date_asc" ${filters.sort === 'date_asc' ? 'selected' : ''}>Oldest First</option>
            <option value="amount_desc" ${filters.sort === 'amount_desc' ? 'selected' : ''}>Highest Amount</option>
            <option value="amount_asc" ${filters.sort === 'amount_asc' ? 'selected' : ''}>Lowest Amount</option>
          </select>

          <button type="button" class="btn btn-sm ${showMoreFilters || moreActive ? 'btn-neutral' : ''}" id="ledger-toggle-more">More Filters</button>
          <button type="button" class="btn btn-sm ${bulkMode ? 'btn-neutral' : ''}" id="ledger-toggle-bulk">Bulk Select</button>
          <button type="button" class="btn btn-sm" id="ledger-reset-filters">Reset</button>
          <button type="button" class="btn btn-sm" id="ledger-export-csv">Export Filtered CSV</button>
        </div>

        <div class="toolbar ${showMoreFilters ? '' : 'hidden'}" id="ledger-more-bar">
          <div class="row gap-1">
            <label class="xs bold secondary" for="ledger-date-from">From</label>
            <input type="date" class="input" id="ledger-date-from" value="${escHtml(filters.dateFrom)}">
          </div>
          <div class="row gap-1">
            <label class="xs bold secondary" for="ledger-date-to">To</label>
            <input type="date" class="input" id="ledger-date-to" value="${escHtml(filters.dateTo)}">
          </div>
          <div class="row gap-1">
            <label class="xs bold secondary" for="ledger-min-amt">Min</label>
            <input type="number" inputmode="decimal" step="0.01" class="input num" id="ledger-min-amt" placeholder="0" value="${escHtml(filters.minAmount)}">
          </div>
          <div class="row gap-1">
            <label class="xs bold secondary" for="ledger-max-amt">Max</label>
            <input type="number" inputmode="decimal" step="0.01" class="input num" id="ledger-max-amt" placeholder="Any" value="${escHtml(filters.maxAmount)}">
          </div>
        </div>
      </div>
    `;
  }

  function renderSummaryStrip(filtered, s) {
    const sum = App.calc.summarizeTransactions(filtered);
    const netCls = sum.net >= 0 ? 'income-text' : 'expense-text';
    const netSign = sum.net >= 0 ? '+' : '';
    const extraMeta = [
      sum.transfer > 0 ? `<span class="xs muted num">Transfers: ${escHtml(formatMoney(sum.transfer, s))}</span>` : '',
      sum.lend > 0 ? `<span class="xs warn-text num">Lent: ${escHtml(formatMoney(sum.lend, s))}</span>` : '',
      sum.borrow > 0 ? `<span class="xs income-text num">Borrowed: ${escHtml(formatMoney(sum.borrow, s))}</span>` : ''
    ].filter(Boolean).join('');

    return `
      <div class="summary-strip">
        <div class="summary-strip-metrics">
          <span>Entries: <strong class="num">${sum.count}</strong></span>
          <span>Income: <strong class="income-text num">${escHtml(formatMoney(sum.income, s))}</strong></span>
          <span>Expense: <strong class="expense-text num">${escHtml(formatMoney(sum.expense, s))}</strong></span>
          <span>Net: <strong class="num ${netCls}">${netSign}${escHtml(formatMoney(sum.net, s))}</strong></span>
        </div>
        <div class="row wrap gap-2">
          ${extraMeta}
        </div>
      </div>
    `;
  }

  function renderBulkBar(data, filtered) {
    if (!bulkMode) return '';

    const visibleIds = new Set(filtered.map((tx) => tx.id));
    let selectedVisibleCount = 0;
    selectedIds.forEach((id) => {
      if (visibleIds.has(id)) selectedVisibleCount++;
    });

    const activeCats = (data.categories || []).filter((c) => !c.archived);
    const expCats = activeCats.filter((c) => c.type === 'expense');
    const incCats = activeCats.filter((c) => c.type === 'income');
    const catOpts = [
      expCats.length ? `<optgroup label="Expenses">${expCats.map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.name)}</option>`).join('')}</optgroup>` : '',
      incCats.length ? `<optgroup label="Income">${incCats.map((c) => `<option value="${escHtml(c.id)}">${escHtml(c.name)}</option>`).join('')}</optgroup>` : ''
    ].join('');

    return `
      <div class="card card-tight">
        <div class="row-between wrap gap-2">
          <div class="row wrap gap-2">
            <span class="tag tag-ok num" id="bulk-selected-count">${selectedVisibleCount} selected</span>
            <button type="button" class="btn btn-sm" id="bulk-select-all">Select All Visible</button>
            <button type="button" class="btn btn-sm" id="bulk-clear-sel">Clear</button>
          </div>
          <div class="row wrap gap-1">
            <select class="select input-sm input-auto" id="bulk-category-select" aria-label="Bulk category">${catOpts}</select>
            <button type="button" class="btn btn-sm" id="bulk-apply-cat">Change Category</button>

            <input type="text" class="input input-sm input-auto" id="bulk-tag-input" placeholder="Tag name" aria-label="Tag to add">
            <button type="button" class="btn btn-sm" id="bulk-apply-tag">Add Tag</button>

            <button type="button" class="btn btn-sm btn-danger-outline" id="bulk-delete">Move to Trash</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderDayTotalText(dayTxs, s) {
    const sum = App.calc.summarizeTransactions(dayTxs);
    const parts = [];
    if (sum.income > 0) {
      parts.push(`<span class="income-text num">+${escHtml(formatMoney(sum.income, s))}</span>`);
    }
    if (sum.expense > 0) {
      parts.push(`<span class="expense-text num">-${escHtml(formatMoney(sum.expense, s))}</span>`);
    }
    if (sum.lend > 0) {
      parts.push(`<span class="warn-text num">Lent ${escHtml(formatMoney(sum.lend, s))}</span>`);
    }
    if (sum.borrow > 0) {
      parts.push(`<span class="income-text num">Borrowed ${escHtml(formatMoney(sum.borrow, s))}</span>`);
    }
    if (parts.length === 0 && sum.transfer > 0) {
      parts.push(`<span class="muted num">Transfer ${escHtml(formatMoney(sum.transfer, s))}</span>`);
    }
    return parts.join(' · ');
  }

  function renderTransactionsList(data, filtered) {
    const s = data.settings;
    if (filtered.length === 0) {
      const hasAny = (data.transactions || []).some((t) => !t.deletedAt);
      if (!hasAny) {
        return `
          <div class="card">
            <div class="empty-state">
              <div class="mb-2">Your ledger has no transactions yet.</div>
              <button type="button" class="btn btn-primary btn-sm" id="ledger-empty-add">Add Transaction</button>
            </div>
          </div>
        `;
      }
      return `
        <div class="card">
          <div class="empty-state">
            <div class="mb-2">No transactions match the current filters.</div>
            ${hasActiveNonDefaultFilters() ? '<button type="button" class="btn btn-sm" id="ledger-empty-reset">Reset Filters</button>' : ''}
          </div>
        </div>
      `;
    }

    if (filters.sort === 'amount_desc' || filters.sort === 'amount_asc') {
      const rowsHtml = filtered.map((tx) => App.ui.renderTransactionRow(tx, {
        compact: false,
        selectable: bulkMode,
        selected: selectedIds.has(tx.id),
        showDate: true
      })).join('');
      const sortLabel = filters.sort === 'amount_desc' ? 'Sorted by Highest Amount' : 'Sorted by Lowest Amount';
      return `
        <div class="ledger-day-group">
          <div class="ledger-day-header">
            <span>${escHtml(sortLabel)}</span>
            <span class="num">${filtered.length} entries</span>
          </div>
          ${rowsHtml}
        </div>
      `;
    }

    const groups = [];
    const groupMap = {};
    filtered.forEach((tx) => {
      const d = tx.date || 'Unknown';
      if (!groupMap[d]) {
        groupMap[d] = [];
        groups.push({ date: d, items: groupMap[d] });
      }
      groupMap[d].push(tx);
    });

    return `<div class="stack-sm">${groups.map((grp) => {
      const rowsHtml = grp.items.map((tx) => App.ui.renderTransactionRow(tx, {
        compact: false,
        selectable: bulkMode,
        selected: selectedIds.has(tx.id),
        showDate: false
      })).join('');

      return `
        <div class="ledger-day-group">
          <div class="ledger-day-header">
            <span>${escHtml(formatDayHeader(grp.date))}</span>
            <span>${renderDayTotalText(grp.items, s)}</span>
          </div>
          ${rowsHtml}
        </div>
      `;
    }).join('')}</div>`;
  }

  function renderResultsBody(container) {
    const resultsWrap = document.getElementById('ledger-results-wrap');
    if (!resultsWrap) return;

    const data = App.state.getData();
    const filtered = getFilteredTransactions(data);
    resultsWrap.innerHTML = `
      ${renderSummaryStrip(filtered, data.settings)}
      ${renderBulkBar(data, filtered)}
      ${renderTransactionsList(data, filtered)}
    `;
    bindResultsEvents(container, data, filtered);
  }

  function bindResultsEvents(container, data, filtered) {
    const emptyAdd = document.getElementById('ledger-empty-add');
    if (emptyAdd) {
      emptyAdd.addEventListener('click', () => App.ui.openTxModal({ type: 'expense' }));
    }

    const emptyReset = document.getElementById('ledger-empty-reset');
    if (emptyReset) {
      emptyReset.addEventListener('click', () => {
        filters = createDefaultFilters();
        selectedIds.clear();
        render(container);
      });
    }

    // Bulk action handlers
    const selectAllBtn = document.getElementById('bulk-select-all');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        filtered.forEach((tx) => selectedIds.add(tx.id));
        renderResultsBody(container);
      });
    }

    const clearSelBtn = document.getElementById('bulk-clear-sel');
    if (clearSelBtn) {
      clearSelBtn.addEventListener('click', () => {
        selectedIds.clear();
        renderResultsBody(container);
      });
    }

    const applyCatBtn = document.getElementById('bulk-apply-cat');
    if (applyCatBtn) {
      applyCatBtn.addEventListener('click', async () => {
        const visibleIds = filtered.map((t) => t.id).filter((id) => selectedIds.has(id));
        if (visibleIds.length === 0) {
          App.ui.toast('Select at least one transaction first.');
          return;
        }
        const catId = document.getElementById('bulk-category-select').value;
        if (!catId) return;
        selectedIds.clear();
        await App.state.bulkUpdateTransactions(visibleIds, { type: 'category', categoryId: catId });
        App.ui.toast('Updated category for ' + visibleIds.length + ' entries.');
      });
    }

    const applyTagBtn = document.getElementById('bulk-apply-tag');
    if (applyTagBtn) {
      applyTagBtn.addEventListener('click', async () => {
        const visibleIds = filtered.map((t) => t.id).filter((id) => selectedIds.has(id));
        if (visibleIds.length === 0) {
          App.ui.toast('Select at least one transaction first.');
          return;
        }
        const tagVal = (document.getElementById('bulk-tag-input').value || '').trim();
        if (!tagVal) {
          App.ui.toast('Enter a tag name first.');
          document.getElementById('bulk-tag-input').focus();
          return;
        }
        selectedIds.clear();
        await App.state.bulkUpdateTransactions(visibleIds, { type: 'tag', tag: tagVal });
        App.ui.toast('Added tag "' + tagVal + '" to ' + visibleIds.length + ' entries.');
      });
    }

    const bulkDelBtn = document.getElementById('bulk-delete');
    if (bulkDelBtn) {
      bulkDelBtn.addEventListener('click', async () => {
        const visibleIds = filtered.map((t) => t.id).filter((id) => selectedIds.has(id));
        if (visibleIds.length === 0) {
          App.ui.toast('Select at least one transaction first.');
          return;
        }
        const ok = await App.ui.confirmDialog({
          title: 'Move to Trash',
          message: 'Move ' + visibleIds.length + ' selected transaction(s) to Trash? You can restore them from Settings within 30 days.',
          confirmLabel: 'Move to Trash',
          danger: true
        });
        if (!ok) return;
        selectedIds.clear();
        await App.state.bulkUpdateTransactions(visibleIds, { type: 'delete' });
        App.ui.toast('Moved ' + visibleIds.length + ' entries to Trash.');
      });
    }

    // Row checkboxes
    const resultsWrap = document.getElementById('ledger-results-wrap');
    if (!resultsWrap) return;

    resultsWrap.querySelectorAll('.tx-select-cb').forEach((cb) => {
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-tx-id');
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        const countBadge = document.getElementById('bulk-selected-count');
        if (countBadge) {
          const visibleSet = new Set(filtered.map((t) => t.id));
          let count = 0;
          selectedIds.forEach((sid) => { if (visibleSet.has(sid)) count++; });
          countBadge.textContent = count + ' selected';
        }
      });
    });

    // Receipt viewer
    resultsWrap.querySelectorAll('.btn-view-rcpt').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rcptId = btn.getAttribute('data-rcpt');
        const row = btn.closest('.tx-row');
        const txId = row ? row.getAttribute('data-tx-id') : '';
        const tx = (data.transactions || []).find((t) => t.id === txId);
        const title = tx && tx.merchant ? 'Receipt — ' + tx.merchant : 'Receipt Attachment';
        App.ui.viewReceiptModal(rcptId, title);
      });
    });

    // Duplicate action
    resultsWrap.querySelectorAll('.btn-dup-tx').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const txId = btn.getAttribute('data-tx-id');
        const tx = (data.transactions || []).find((t) => t.id === txId);
        if (!tx) return;
        const copy = deepClone(tx);
        delete copy.id;
        delete copy.createdAt;
        delete copy.updatedAt;
        copy.date = todayISO();
        copy.time = nowTime();
        copy.receiptId = null;
        App.ui.openTxModal(copy);
      });
    });

    // Delete action with Undo toast
    resultsWrap.querySelectorAll('.btn-del-tx').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const txId = btn.getAttribute('data-tx-id');
        const trashed = await App.state.deleteTransaction(txId);
        if (trashed) {
          selectedIds.delete(txId);
          App.ui.toast('Moved to Trash.', 'Undo', () => App.state.restoreTrashItem(trashed.id));
        }
      });
    });

    // Row click -> Edit Modal
    resultsWrap.querySelectorAll('.tx-row[data-tx-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const txId = row.getAttribute('data-tx-id');
        const tx = (data.transactions || []).find((t) => t.id === txId);
        if (tx) App.ui.openTxModal(tx);
      });
    });
  }

  function render(container, params) {
    if (params) {
      applyParams(params);
    }

    const data = App.state.getData();
    const activeSet = new Set((data.transactions || []).filter((t) => !t.deletedAt).map((t) => t.id));
    Array.from(selectedIds).forEach((id) => {
      if (!activeSet.has(id)) selectedIds.delete(id);
    });

    container.innerHTML = `
      <div class="stack-md">
        ${renderToolbar(data)}
        <div id="ledger-results-wrap" class="stack-sm"></div>
      </div>
    `;

    renderResultsBody(container);

    // Search input updates results body directly so focus/caret stay intact
    const searchInput = document.getElementById('ledger-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        filters.search = e.target.value;
        renderResultsBody(container);
      });
    }

    const clearCustomDateRange = () => {
      if (filters.dateFrom || filters.dateTo) {
        filters.dateFrom = '';
        filters.dateTo = '';
        const df = document.getElementById('ledger-date-from');
        const dt = document.getElementById('ledger-date-to');
        if (df) df.value = '';
        if (dt) dt.value = '';
      }
    };

    const monthSel = document.getElementById('ledger-month');
    if (monthSel) {
      monthSel.addEventListener('change', (e) => {
        filters.month = e.target.value;
        clearCustomDateRange();
        renderResultsBody(container);
      });
    }

    const prevMonthBtn = document.getElementById('ledger-prev-month');
    if (prevMonthBtn) {
      prevMonthBtn.addEventListener('click', () => {
        const curYm = todayISO().slice(0, 7);
        filters.month = filters.month === 'all' ? shiftMonth(curYm, -1) : shiftMonth(filters.month, -1);
        clearCustomDateRange();
        render(container);
      });
    }

    const nextMonthBtn = document.getElementById('ledger-next-month');
    if (nextMonthBtn) {
      nextMonthBtn.addEventListener('click', () => {
        const curYm = todayISO().slice(0, 7);
        filters.month = filters.month === 'all' ? curYm : shiftMonth(filters.month, 1);
        clearCustomDateRange();
        render(container);
      });
    }

    const bindSelectFilter = (id, key) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', (e) => {
          filters[key] = e.target.value;
          renderResultsBody(container);
        });
      }
    };
    bindSelectFilter('ledger-type', 'type');
    bindSelectFilter('ledger-account', 'accountId');
    bindSelectFilter('ledger-category', 'categoryId');
    bindSelectFilter('ledger-tag', 'tag');
    bindSelectFilter('ledger-sort', 'sort');

    const moreBtn = document.getElementById('ledger-toggle-more');
    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        showMoreFilters = !showMoreFilters;
        const bar = document.getElementById('ledger-more-bar');
        if (bar) bar.classList.toggle('hidden', !showMoreFilters);
        const moreActive = Boolean(filters.dateFrom || filters.dateTo || filters.minAmount !== '' || filters.maxAmount !== '');
        moreBtn.classList.toggle('btn-neutral', showMoreFilters || moreActive);
      });
    }

    const dateFromEl = document.getElementById('ledger-date-from');
    const dateToEl = document.getElementById('ledger-date-to');
    if (dateFromEl) {
      dateFromEl.addEventListener('change', (e) => {
        filters.dateFrom = e.target.value;
        if (filters.dateFrom && filters.month !== 'all') {
          filters.month = 'all';
          if (monthSel) monthSel.value = 'all';
        }
        renderResultsBody(container);
      });
    }
    if (dateToEl) {
      dateToEl.addEventListener('change', (e) => {
        filters.dateTo = e.target.value;
        if (filters.dateTo && filters.month !== 'all') {
          filters.month = 'all';
          if (monthSel) monthSel.value = 'all';
        }
        renderResultsBody(container);
      });
    }

    const minAmtEl = document.getElementById('ledger-min-amt');
    const maxAmtEl = document.getElementById('ledger-max-amt');
    if (minAmtEl) {
      minAmtEl.addEventListener('input', (e) => {
        filters.minAmount = e.target.value;
        renderResultsBody(container);
      });
    }
    if (maxAmtEl) {
      maxAmtEl.addEventListener('input', (e) => {
        filters.maxAmount = e.target.value;
        renderResultsBody(container);
      });
    }

    const bulkBtn = document.getElementById('ledger-toggle-bulk');
    if (bulkBtn) {
      bulkBtn.addEventListener('click', () => {
        bulkMode = !bulkMode;
        if (!bulkMode) selectedIds.clear();
        bulkBtn.classList.toggle('btn-neutral', bulkMode);
        renderResultsBody(container);
      });
    }

    const resetBtn = document.getElementById('ledger-reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        filters = createDefaultFilters();
        selectedIds.clear();
        render(container);
      });
    }

    const exportBtn = document.getElementById('ledger-export-csv');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const currentData = App.state.getData();
        const currentFiltered = getFilteredTransactions(currentData);
        if (currentFiltered.length === 0) {
          App.ui.toast('No filtered transactions to export.');
          return;
        }
        App.backup.exportTransactionsCSV(currentFiltered, currentData, 'ledger-filtered');
        App.ui.toast('Exported ' + currentFiltered.length + ' entries to CSV.');
      });
    }
  }

  App.views = App.views || {};
  App.views.ledger = { render };
})(window);
