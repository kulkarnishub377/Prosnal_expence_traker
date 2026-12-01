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

  // =========================================================================
  // Dedicated A4 Statement & Complete PDF / HTML Report Builder
  // =========================================================================
  function resolveReportPeriod(preset, customYmInput) {
    const { todayISO, shiftMonth, daysInMonth, pad2, formatMonthLabel } = App.utils;
    const today = todayISO();
    const curYm = today.slice(0, 7);

    if (preset === 'all_time') {
      return {
        preset: 'all_time',
        slug: 'all-time',
        label: 'All Time Complete Statement',
        dateFrom: '',
        dateTo: '',
        focusYm: curYm,
        isSingleMonth: false,
        isAllTime: true,
        daysCount: 1
      };
    }
    if (preset === 'last_month') {
      const ym = shiftMonth(curYm, -1);
      return {
        preset,
        slug: ym,
        label: formatMonthLabel(ym),
        dateFrom: ym + '-01',
        dateTo: ym + '-' + pad2(daysInMonth(ym)),
        focusYm: ym,
        isSingleMonth: true,
        isAllTime: false,
        daysCount: daysInMonth(ym)
      };
    }
    if (preset === 'last_3') {
      const startYm = shiftMonth(curYm, -2);
      return {
        preset,
        slug: startYm + '_to_' + curYm,
        label: formatMonthLabel(startYm) + ' – ' + formatMonthLabel(curYm),
        dateFrom: startYm + '-01',
        dateTo: curYm + '-' + pad2(daysInMonth(curYm)),
        focusYm: curYm,
        isSingleMonth: false,
        isAllTime: false,
        daysCount: 90
      };
    }
    if (preset === 'last_6') {
      const startYm = shiftMonth(curYm, -5);
      return {
        preset,
        slug: startYm + '_to_' + curYm,
        label: formatMonthLabel(startYm) + ' – ' + formatMonthLabel(curYm),
        dateFrom: startYm + '-01',
        dateTo: curYm + '-' + pad2(daysInMonth(curYm)),
        focusYm: curYm,
        isSingleMonth: false,
        isAllTime: false,
        daysCount: 180
      };
    }
    if (preset === 'this_year') {
      const yr = today.slice(0, 4);
      return {
        preset,
        slug: yr,
        label: 'Year ' + yr,
        dateFrom: yr + '-01-01',
        dateTo: yr + '-12-31',
        focusYm: curYm,
        isSingleMonth: false,
        isAllTime: false,
        daysCount: 365
      };
    }
    if (preset === 'custom_month') {
      const ym = /^\d{4}-\d{2}$/.test(customYmInput || '') ? customYmInput : curYm;
      return {
        preset,
        slug: ym,
        label: formatMonthLabel(ym),
        dateFrom: ym + '-01',
        dateTo: ym + '-' + pad2(daysInMonth(ym)),
        focusYm: ym,
        isSingleMonth: true,
        isAllTime: false,
        daysCount: daysInMonth(ym)
      };
    }
    // this_month
    return {
      preset: 'this_month',
      slug: curYm,
      label: formatMonthLabel(curYm),
      dateFrom: curYm + '-01',
      dateTo: curYm + '-' + pad2(daysInMonth(curYm)),
      focusYm: curYm,
      isSingleMonth: true,
      isAllTime: false,
      daysCount: daysInMonth(curYm)
    };
  }

  function buildA4ReportHtml(stateData, periodSpec, sectionsCfg, sortOrder) {
    const { escHtml, formatMoney, formatDate, round2, ACCOUNT_TYPE_LABELS } = App.utils;
    const s = stateData.settings || {};
    const cfg = sectionsCfg || {
      summary: true,
      accounts: true,
      categories: true,
      payeesAndTags: true,
      iousAndGoals: true,
      recurring: true,
      transactions: true
    };
    const money = (v) => escHtml(formatMoney(v, s, false));

    const catMap = {};
    (stateData.categories || []).forEach((c) => { catMap[c.id] = c; });
    const accMap = {};
    (stateData.accounts || []).forEach((a) => { accMap[a.id] = a; });

    const periodFilter = {
      month: 'all',
      dateFrom: periodSpec.dateFrom || '',
      dateTo: periodSpec.dateTo || '',
      sort: sortOrder === 'date_asc' ? 'date_asc' : 'date_desc'
    };
    const periodTx = App.calc.filterTransactions(stateData.transactions, periodFilter, catMap, accMap);
    const sum = App.calc.summarizeTransactions(periodTx);
    const savingsRate = sum.income > 0 ? Math.round(((sum.income - sum.expense) / sum.income) * 100) : null;

    const computedAccs = App.calc.computeAccountBalances(stateData.accounts, stateData.transactions).filter((a) => !a.archived);
    const netWorth = round2(computedAccs.reduce((acc, a) => acc + (Number(a.balance) || 0), 0));

    const periodRangeText = periodSpec.isAllTime
      ? 'All Recorded Dates'
      : formatDate(periodSpec.dateFrom) + ' to ' + formatDate(periodSpec.dateTo);

    const blocks = [];

    if (cfg.summary) {
      const extraBits = [
        sum.transfer > 0 ? 'Transfers: ' + formatMoney(sum.transfer, s, false) : '',
        sum.lend > 0 ? 'Gave / Lent: ' + formatMoney(sum.lend, s, false) : '',
        sum.borrow > 0 ? 'Borrowed: ' + formatMoney(sum.borrow, s, false) : '',
        'Entries: ' + sum.count
      ].filter(Boolean).join('  ·  ');

      blocks.push(`
        <section class="a4-section">
          <h2 class="a4-section-title">1. Executive Financial Summary</h2>
          <div class="a4-kpi-grid">
            <div class="a4-kpi-box">
              <div class="a4-kpi-label">Period Income</div>
              <div class="a4-kpi-val inc num">${money(sum.income)}</div>
            </div>
            <div class="a4-kpi-box">
              <div class="a4-kpi-label">Period Expenses</div>
              <div class="a4-kpi-val exp num">${money(sum.expense)}</div>
            </div>
            <div class="a4-kpi-box">
              <div class="a4-kpi-label">Net Savings (${savingsRate !== null ? savingsRate + '%' : '—'})</div>
              <div class="a4-kpi-val num ${sum.net >= 0 ? 'inc' : 'exp'}">${sum.net > 0 ? '+' : ''}${money(sum.net)}</div>
            </div>
            <div class="a4-kpi-box">
              <div class="a4-kpi-label">Current Net Worth</div>
              <div class="a4-kpi-val num">${money(netWorth)}</div>
            </div>
          </div>
          <div class="xs muted num">${escHtml(extraBits)}</div>
        </section>
      `);
    }

    if (cfg.accounts) {
      blocks.push(`
        <section class="a4-section">
          <h2 class="a4-section-title">Account Balances &amp; Credit Summary</h2>
          ${computedAccs.length === 0 ? '<div class="xs muted">No active accounts.</div>' : `
            <table class="a4-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th class="right">Opening</th>
                  <th class="right">Inflow</th>
                  <th class="right">Outflow</th>
                  <th class="right">Current Balance</th>
                  <th class="right">Credit Limit / Avail</th>
                </tr>
              </thead>
              <tbody>
                ${computedAccs.map((a) => {
                  const limitInfo = a.type === 'credit' && a.creditLimit > 0
                    ? formatMoney(a.creditLimit, s, false) + ' / ' + formatMoney(round2(a.creditLimit + a.balance), s, false)
                    : '—';
                  return `
                    <tr>
                      <td class="bold">${escHtml(a.name)}</td>
                      <td>${escHtml(ACCOUNT_TYPE_LABELS[a.type] || a.type)}</td>
                      <td class="right num">${money(a.openingBalance)}</td>
                      <td class="right num a4-amt-inc">+${money(a.inflow)}</td>
                      <td class="right num a4-amt-exp">-${money(a.outflow)}</td>
                      <td class="right num bold ${a.balance < 0 ? 'a4-amt-exp' : ''}">${money(a.balance)}</td>
                      <td class="right num">${escHtml(limitInfo)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          `}
        </section>
      `);
    }

    if (cfg.categories) {
      const catTotals = {};
      let catGrand = 0;
      periodTx.forEach((tx) => {
        if (tx.type !== 'expense') return;
        App.calc.getTxCategoryBreakdown(tx).forEach((p) => {
          catTotals[p.categoryId] = round2((catTotals[p.categoryId] || 0) + p.amount);
          catGrand = round2(catGrand + p.amount);
        });
      });

      const budgetMap = (stateData.budgets && stateData.budgets.categories) || {};
      const allCatIds = new Set([...Object.keys(catTotals), ...(periodSpec.isSingleMonth ? Object.keys(budgetMap) : [])]);
      const catRows = Array.from(allCatIds)
        .map((cid) => {
          const cat = catMap[cid] || { name: 'Uncategorized' };
          const spent = catTotals[cid] || 0;
          const share = catGrand > 0 ? Math.round((spent / catGrand) * 1000) / 10 : 0;
          const lim = periodSpec.isSingleMonth && budgetMap[cid] ? Number(budgetMap[cid].limit) || 0 : 0;
          const variance = lim > 0 ? round2(lim - spent) : null;
          return { name: cat.name, spent, share, lim, variance };
        })
        .filter((r) => r.spent > 0 || r.lim > 0)
        .sort((a, b) => b.spent - a.spent);

      blocks.push(`
        <section class="a4-section">
          <h2 class="a4-section-title">Category Expense Breakdown${periodSpec.isSingleMonth ? ' &amp; Monthly Budgets' : ''}</h2>
          ${catRows.length === 0 ? '<div class="xs muted">No category expenses in this period.</div>' : `
            <table class="a4-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th class="right">Spent</th>
                  <th class="right">Share</th>
                  ${periodSpec.isSingleMonth ? '<th class="right">Budget Limit</th><th class="right">Variance</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${catRows.map((r) => `
                  <tr>
                    <td class="bold">${escHtml(r.name)}</td>
                    <td class="right num a4-amt-exp">${money(r.spent)}</td>
                    <td class="right num">${r.share}%</td>
                    ${periodSpec.isSingleMonth ? `
                      <td class="right num">${r.lim > 0 ? money(r.lim) : '—'}</td>
                      <td class="right num ${r.variance !== null ? (r.variance < 0 ? 'a4-amt-exp' : 'a4-amt-inc') : ''}">
                        ${r.variance !== null ? (r.variance < 0 ? '-' : '+') + money(Math.abs(r.variance)) : '—'}
                      </td>
                    ` : ''}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `}
        </section>
      `);
    }

    if (cfg.payeesAndTags) {
      const payeeMap = {};
      const tagMap = {};
      periodTx.forEach((tx) => {
        const amt = Number(tx.amount) || 0;
        if (tx.type === 'expense') {
          const pName = (tx.merchant || '').trim() || '(No Payee)';
          if (!payeeMap[pName]) payeeMap[pName] = { name: pName, count: 0, total: 0 };
          payeeMap[pName].count++;
          payeeMap[pName].total = round2(payeeMap[pName].total + amt);
        }
        (tx.tags || []).forEach((tg) => {
          if (!tg) return;
          if (!tagMap[tg]) tagMap[tg] = { tag: tg, count: 0, total: 0 };
          tagMap[tg].count++;
          if (tx.type === 'expense') tagMap[tg].total = round2(tagMap[tg].total + amt);
        });
      });
      const topPayees = Object.values(payeeMap).sort((a, b) => b.total - a.total).slice(0, 10);
      const topTags = Object.values(tagMap).sort((a, b) => b.total - a.total || b.count - a.count).slice(0, 10);

      blocks.push(`
        <section class="a4-section a4-two-col">
          <div>
            <h2 class="a4-section-title">Top Payees / Merchants</h2>
            ${topPayees.length === 0 ? '<div class="xs muted">None in period.</div>' : `
              <table class="a4-table">
                <thead><tr><th>Payee</th><th class="right">Txns</th><th class="right">Expense</th></tr></thead>
                <tbody>
                  ${topPayees.map((p) => `<tr><td>${escHtml(p.name)}</td><td class="right num">${p.count}</td><td class="right num">${money(p.total)}</td></tr>`).join('')}
                </tbody>
              </table>
            `}
          </div>
          <div>
            <h2 class="a4-section-title">Top Tags</h2>
            ${topTags.length === 0 ? '<div class="xs muted">No tagged entries in period.</div>' : `
              <table class="a4-table">
                <thead><tr><th>Tag</th><th class="right">Txns</th><th class="right">Expense</th></tr></thead>
                <tbody>
                  ${topTags.map((t) => `<tr><td>#${escHtml(t.tag)}</td><td class="right num">${t.count}</td><td class="right num">${money(t.total)}</td></tr>`).join('')}
                </tbody>
              </table>
            `}
          </div>
        </section>
      `);
    }

    if (cfg.iousAndGoals) {
      const debts = stateData.debts || [];
      const goals = stateData.goals || [];
      blocks.push(`
        <section class="a4-section a4-two-col">
          <div>
            <h2 class="a4-section-title">Borrow &amp; Give (IOUs)</h2>
            ${debts.length === 0 ? '<div class="xs muted">No IOUs recorded.</div>' : `
              <table class="a4-table">
                <thead><tr><th>Person</th><th>Type</th><th class="right">Remaining</th><th>Status</th></tr></thead>
                <tbody>
                  ${debts.map((d) => {
                    const rem = Math.max(0, round2((Number(d.amount) || 0) - (Number(d.paidAmount) || 0)));
                    return `
                      <tr>
                        <td class="bold">${escHtml(d.person)}</td>
                        <td>${d.direction === 'lent' ? 'Lent' : 'Borrowed'}</td>
                        <td class="right num">${money(rem)}</td>
                        <td>${d.settled ? 'Settled' : (d.dueDate ? 'Due ' + escHtml(formatDate(d.dueDate)) : 'Open')}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            `}
          </div>
          <div>
            <h2 class="a4-section-title">Savings Goals</h2>
            ${goals.length === 0 ? '<div class="xs muted">No savings goals set.</div>' : `
              <table class="a4-table">
                <thead><tr><th>Goal</th><th class="right">Saved</th><th class="right">Target</th><th class="right">%</th></tr></thead>
                <tbody>
                  ${goals.map((g) => {
                    const pct = g.targetAmount > 0 ? Math.round((g.savedAmount / g.targetAmount) * 100) : 0;
                    return `
                      <tr>
                        <td class="bold">${escHtml(g.name)}</td>
                        <td class="right num">${money(g.savedAmount)}</td>
                        <td class="right num">${money(g.targetAmount)}</td>
                        <td class="right num">${pct}%</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            `}
          </div>
        </section>
      `);
    }

    if (cfg.recurring) {
      const rules = stateData.recurring || [];
      blocks.push(`
        <section class="a4-section">
          <h2 class="a4-section-title">Recurring Bills, EMIs &amp; Loan Repayments</h2>
          ${rules.length === 0 ? '<div class="xs muted">No recurring schedules configured.</div>' : `
            <table class="a4-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Type</th>
                  <th>Frequency</th>
                  <th>Next Due</th>
                  <th>Mode</th>
                  <th class="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                ${rules.map((r) => {
                  const typeLbl = r.type === 'income' ? 'Income' : (r.type === 'lend' ? 'Loan Payback' : (r.type === 'borrow' ? 'Loan Collect' : 'Expense'));
                  const instLbl = r.totalInstallments > 0 ? ' [' + (Number(r.completedCount) || 0) + '/' + r.totalInstallments + ']' : '';
                  return `
                  <tr>
                    <td class="bold">${escHtml(r.title + instLbl)}${r.paused ? ' (Paused)' : ''}</td>
                    <td>${escHtml(typeLbl)}</td>
                    <td>${escHtml(r.frequency || 'monthly')}</td>
                    <td class="num">${escHtml(formatDate(r.nextDueDate))}</td>
                    <td>${r.autoPost ? 'Auto-post' : 'Manual Confirm'}</td>
                    <td class="right num bold">${money(r.amount)}</td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          `}
        </section>
      `);
    }

    if (cfg.transactions) {
      blocks.push(`
        <section class="a4-section">
          <h2 class="a4-section-title">Itemized Transaction Register (${periodTx.length} entries)</h2>
          ${periodTx.length === 0 ? '<div class="xs muted">No transactions recorded in this period.</div>' : `
            <table class="a4-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Payee / Description</th>
                  <th>Category / Details</th>
                  <th>Account</th>
                  <th class="right">Amount</th>
                </tr>
              </thead>
              <tbody>
                ${periodTx.map((tx) => {
                  const isTransfer = tx.type === 'transfer';
                  const isLend = tx.type === 'lend';
                  const isBorrow = tx.type === 'borrow';
                  const catName = isTransfer ? 'Transfer'
                    : isLend ? 'Gave / Lent'
                    : isBorrow ? 'Borrowed'
                    : (Array.isArray(tx.splits) && tx.splits.length > 0
                        ? tx.splits.map((sp) => (catMap[sp.categoryId] ? catMap[sp.categoryId].name : '') + ': ' + formatMoney(sp.amount, s, false)).join(', ')
                        : (catMap[tx.categoryId] ? catMap[tx.categoryId].name : 'Uncategorized'));
                  const acc = accMap[tx.accountId];
                  const toAcc = tx.toAccountId ? accMap[tx.toAccountId] : null;
                  const accText = isTransfer
                    ? (acc ? acc.name : '?') + ' → ' + (toAcc ? toAcc.name : '?')
                    : (acc ? acc.name : 'Unknown');
                  const amtClass = tx.type === 'income' || isBorrow ? 'a4-amt-inc'
                    : tx.type === 'expense' ? 'a4-amt-exp'
                    : isLend ? 'a4-amt-warn' : '';
                  const sign = tx.type === 'income' || isBorrow ? '+' : (tx.type === 'expense' || isLend ? '-' : '');
                  const typeLabel = tx.type === 'income' ? 'Income'
                    : tx.type === 'expense' ? 'Expense'
                    : isTransfer ? 'Transfer'
                    : isLend ? 'Gave' : 'Borrowed';
                  const noteLine = tx.notes ? ' · ' + tx.notes : '';
                  const tagLine = tx.tags && tx.tags.length ? ' [' + tx.tags.join(', ') + ']' : '';
                  return `
                    <tr>
                      <td class="num">${escHtml(formatDate(tx.date))}</td>
                      <td>${escHtml(typeLabel)}</td>
                      <td class="bold">${escHtml(tx.merchant || catName)}${escHtml(tagLine)}</td>
                      <td>${escHtml(catName + noteLine)}</td>
                      <td>${escHtml(accText)}</td>
                      <td class="right num ${amtClass}">${sign}${money(tx.amount)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          `}
        </section>
      `);
    }

    return `
      <div class="a4-report">
        <header class="a4-header">
          <div>
            <h1 class="a4-title">Personal Ledger — Financial Statement</h1>
            <div class="a4-subtitle">${escHtml(periodSpec.label)} · ${escHtml(periodRangeText)}</div>
          </div>
          <div class="a4-meta num">
            <div>Currency: <strong>${escHtml(s.currency || 'INR')}</strong></div>
            <div>Generated: ${escHtml(new Date().toLocaleString())}</div>
          </div>
        </header>
        ${blocks.join('')}
        <footer class="a4-footer">
          <span>Personal Ledger (Offline On-Device Statement)</span>
          <span class="num">Page Size: A4 Portrait · ${periodTx.length} register entries</span>
        </footer>
      </div>
    `;
  }

  function buildStandaloneA4Html(reportHtml, titleText) {
    const css = `
      @page { size: A4 portrait; margin: 12mm; }
      * { box-sizing: border-box; }
      body { margin: 0; padding: 16px; background: #FFFFFF; color: #161716; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      .num { font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1; }
      .bold { font-weight: 700; }
      .xs { font-size: 9.5px; }
      .muted { color: #646660; }
      .a4-report { width: 100%; max-width: 186mm; margin: 0 auto; font-size: 10.5px; line-height: 1.38; }
      .a4-header { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 2px solid #14533B; }
      .a4-title { margin: 0; font-size: 16px; font-weight: 700; color: #141413; }
      .a4-subtitle { font-size: 10.5px; color: #50524E; margin-top: 2px; }
      .a4-meta { text-align: right; font-size: 10px; color: #50524E; }
      .a4-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; break-inside: avoid; }
      .a4-kpi-box { border: 1px solid #C8C8C4; border-radius: 3px; padding: 6px 8px; background: #FAFAF8; }
      .a4-kpi-label { font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #525450; }
      .a4-kpi-val { font-size: 13px; font-weight: 700; margin-top: 2px; }
      .a4-kpi-val.inc, .a4-amt-inc { color: #146C43; font-weight: 600; }
      .a4-kpi-val.exp, .a4-amt-exp { color: #B42318; font-weight: 600; }
      .a4-amt-warn { color: #A15C07; font-weight: 600; }
      .a4-section { margin-top: 11px; }
      .a4-section-title { margin: 0 0 5px 0; padding-bottom: 3px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #14533B; border-bottom: 1px solid #141413; break-after: avoid; }
      .a4-two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; break-inside: avoid; }
      .a4-table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
      .a4-table thead { display: table-header-group; }
      .a4-table th { text-align: left; font-size: 8.5px; font-weight: 700; text-transform: uppercase; color: #50524E; background: #F3F3F0; border-top: 1px solid #C8C8C4; border-bottom: 1px solid #A8A8A0; padding: 4px 6px; }
      .a4-table td { padding: 4px 6px; border-bottom: 1px solid #E2E2DC; vertical-align: top; }
      .a4-table tr { break-inside: avoid; }
      .a4-table th.right, .a4-table td.right { text-align: right; }
      .a4-footer { margin-top: 14px; padding-top: 6px; border-top: 1px solid #C8C8C4; display: flex; justify-content: space-between; font-size: 8.5px; color: #72756F; break-inside: avoid; }
      @media print { body { padding: 0; } }
    `;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${App.utils.escHtml(titleText)}</title><style>${css}</style></head><body>${reportHtml}</body></html>`;
  }

  function triggerA4Print(reportHtml) {
    const root = document.getElementById('print-sheet-root');
    if (!root) {
      global.print();
      return;
    }
    root.innerHTML = reportHtml;
    document.body.classList.add('printing-a4-report');

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('printing-a4-report');
      root.innerHTML = '';
      global.removeEventListener('afterprint', cleanup);
    };
    global.addEventListener('afterprint', cleanup);
    global.setTimeout(() => {
      global.print();
      global.setTimeout(cleanup, 1200);
    }, 60);
  }

  function openA4ReportModal(initialPreset, initialCustomYm) {
    const { todayISO, escHtml } = App.utils;
    const presetVal = initialPreset || 'this_month';
    const customYmVal = initialCustomYm || todayISO().slice(0, 7);

    const bodyHtml = `
      <div class="stack-sm">
        <div class="form-grid">
          <div class="field">
            <label class="field-label" for="a4-period">Statement Period</label>
            <select class="select" id="a4-period">
              <option value="this_month" ${presetVal === 'this_month' ? 'selected' : ''}>This Month</option>
              <option value="last_month" ${presetVal === 'last_month' ? 'selected' : ''}>Last Month</option>
              <option value="last_3" ${presetVal === 'last_3' ? 'selected' : ''}>Last 3 Months</option>
              <option value="last_6" ${presetVal === 'last_6' ? 'selected' : ''}>Last 6 Months</option>
              <option value="this_year" ${presetVal === 'this_year' ? 'selected' : ''}>This Year</option>
              <option value="custom_month" ${presetVal === 'custom_month' ? 'selected' : ''}>Custom Month</option>
              <option value="all_time" ${presetVal === 'all_time' ? 'selected' : ''}>All Time (Complete Ledger)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="a4-sort">Register Sort Order</label>
            <select class="select" id="a4-sort">
              <option value="date_asc">Chronological (Oldest First)</option>
              <option value="date_desc">Newest First</option>
            </select>
          </div>
          <div class="field span-2 ${presetVal === 'custom_month' ? '' : 'hidden'}" id="a4-custom-wrap">
            <label class="field-label" for="a4-custom-month">Select Month</label>
            <input type="month" class="input" id="a4-custom-month" value="${escHtml(customYmVal)}">
          </div>
        </div>

        <div class="a4-preset-row">
          <button type="button" class="btn btn-xs" id="a4-pre-all">Full Report (All Sections)</button>
          <button type="button" class="btn btn-xs" id="a4-pre-summary">Summary &amp; Budgets</button>
          <button type="button" class="btn btn-xs" id="a4-pre-register">Register Only</button>
        </div>

        <div class="a4-options-grid">
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-summary" checked><span>Executive Summary KPIs</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-accounts" checked><span>Account Balances &amp; Credit</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-categories" checked><span>Categories &amp; Budgets</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-payees" checked><span>Top Payees &amp; Tags</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-ious" checked><span>Borrow &amp; Give + Savings Goals</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-recurring" checked><span>Recurring Schedules</span></label>
          <label class="row gap-1 small"><input type="checkbox" class="checkbox-input" id="a4-sec-tx" checked><span>Itemized Transaction Register</span></label>
        </div>

        <div id="a4-preview-wrap" class="a4-preview-box hidden"></div>
      </div>
    `;

    const footerHtml = `
      <button type="button" class="btn" id="a4-btn-csv">Export CSV</button>
      <button type="button" class="btn" id="a4-btn-html">Download A4 HTML</button>
      <button type="button" class="btn" id="a4-btn-preview">Preview A4</button>
      <button type="button" class="btn btn-primary" id="a4-btn-print">Print / Save A4 PDF</button>
    `;

    App.ui.openModal({
      title: 'A4 Statement Print & Export Options',
      large: true,
      bodyHtml,
      footerHtml,
      onMount: () => {
        const periodEl = document.getElementById('a4-period');
        const customWrap = document.getElementById('a4-custom-wrap');
        const customMonthEl = document.getElementById('a4-custom-month');
        const sortEl = document.getElementById('a4-sort');
        const previewWrap = document.getElementById('a4-preview-wrap');

        const secIds = {
          summary: 'a4-sec-summary',
          accounts: 'a4-sec-accounts',
          categories: 'a4-sec-categories',
          payeesAndTags: 'a4-sec-payees',
          iousAndGoals: 'a4-sec-ious',
          recurring: 'a4-sec-recurring',
          transactions: 'a4-sec-tx'
        };

        function readSpecAndHtml() {
          const data = App.state.getData();
          const spec = resolveReportPeriod(periodEl.value, customMonthEl.value);
          const cfg = {};
          Object.entries(secIds).forEach(([k, id]) => {
            cfg[k] = document.getElementById(id).checked;
          });
          const html = buildA4ReportHtml(data, spec, cfg, sortEl.value);
          return { data, spec, cfg, html };
        }

        function refreshPreviewIfOpen() {
          if (!previewWrap.classList.contains('hidden')) {
            previewWrap.innerHTML = readSpecAndHtml().html;
          }
        }

        periodEl.addEventListener('change', () => {
          customWrap.classList.toggle('hidden', periodEl.value !== 'custom_month');
          refreshPreviewIfOpen();
        });
        customMonthEl.addEventListener('change', refreshPreviewIfOpen);
        sortEl.addEventListener('change', refreshPreviewIfOpen);
        Object.values(secIds).forEach((id) => {
          document.getElementById(id).addEventListener('change', refreshPreviewIfOpen);
        });

        function applySectionPreset(map) {
          Object.entries(secIds).forEach(([k, id]) => {
            document.getElementById(id).checked = Boolean(map[k]);
          });
          refreshPreviewIfOpen();
        }

        document.getElementById('a4-pre-all').addEventListener('click', () => {
          applySectionPreset({ summary: 1, accounts: 1, categories: 1, payeesAndTags: 1, iousAndGoals: 1, recurring: 1, transactions: 1 });
        });
        document.getElementById('a4-pre-summary').addEventListener('click', () => {
          applySectionPreset({ summary: 1, accounts: 1, categories: 1, payeesAndTags: 1, iousAndGoals: 1, recurring: 0, transactions: 0 });
        });
        document.getElementById('a4-pre-register').addEventListener('click', () => {
          applySectionPreset({ summary: 1, accounts: 0, categories: 0, payeesAndTags: 0, iousAndGoals: 0, recurring: 0, transactions: 1 });
        });

        document.getElementById('a4-btn-preview').addEventListener('click', () => {
          const isHidden = previewWrap.classList.contains('hidden');
          if (isHidden) {
            previewWrap.innerHTML = readSpecAndHtml().html;
            previewWrap.classList.remove('hidden');
            document.getElementById('a4-btn-preview').textContent = 'Hide Preview';
          } else {
            previewWrap.classList.add('hidden');
            document.getElementById('a4-btn-preview').textContent = 'Preview A4';
          }
        });

        document.getElementById('a4-btn-csv').addEventListener('click', () => {
          const { data, spec } = readSpecAndHtml();
          const txList = App.calc.filterTransactions(
            data.transactions,
            { month: 'all', dateFrom: spec.dateFrom, dateTo: spec.dateTo, sort: sortEl.value },
            App.state.getCategoryMap(),
            App.state.getAccountMap()
          );
          if (txList.length === 0) {
            App.ui.toast('No transactions in the selected period.');
            return;
          }
          exportTransactionsCSV(txList, data, 'ledger-statement-' + spec.slug);
          App.ui.toast('Exported ' + txList.length + ' entries to CSV.');
        });

        document.getElementById('a4-btn-html').addEventListener('click', () => {
          const { spec, html } = readSpecAndHtml();
          const fullDoc = buildStandaloneA4Html(html, 'Personal Ledger Statement — ' + spec.label);
          downloadFile('ledger-a4-statement-' + spec.slug + '.html', fullDoc, 'text/html;charset=utf-8');
          App.ui.toast('Downloaded A4 statement HTML.');
        });

        document.getElementById('a4-btn-print').addEventListener('click', () => {
          const { html } = readSpecAndHtml();
          App.ui.closeModal();
          triggerA4Print(html);
        });
      }
    });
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
    syncDiskBackupFile,
    resolveReportPeriod,
    buildA4ReportHtml,
    buildStandaloneA4Html,
    triggerA4Print,
    openA4ReportModal
  };
})(window);
