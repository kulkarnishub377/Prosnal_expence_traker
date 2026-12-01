(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const {
    CURRENCIES,
    todayISO,
    monthKey,
    pad2,
    formatDate,
    formatMonthLabel,
    escHtml,
    formatMoney,
    formatShortMoney,
    round2
  } = App.utils;

  let activeResizeCleanup = null;

  function addDaysISO(dateStr, days) {
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    d.setDate(d.getDate() + days);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function renderFirstRunSetup(data) {
    if (data.setupDismissed || (data.transactions && data.transactions.length > 0)) {
      return '';
    }
    const curCurrency = (data.settings && data.settings.currency) || 'INR';
    const cashAcc = (data.accounts || []).find((a) => a.id === 'acc_cash');
    const bankAcc = (data.accounts || []).find((a) => a.id === 'acc_bank');

    const currencyOptions = CURRENCIES.map((c) => (
      `<option value="${escHtml(c.code)}" ${c.code === curCurrency ? 'selected' : ''}>${escHtml(c.name)}</option>`
    )).join('');

    return `
      <section class="card stack-sm" aria-label="First-run setup">
        <div class="row-between wrap">
          <div>
            <h2 class="card-title">Quick Setup</h2>
            <div class="card-subtitle">Set your currency and optional starting balances, or explore with sample data.</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="ov-setup-dismiss">Dismiss</button>
        </div>

        <form id="ov-setup-form" class="stack-sm">
          <div class="setup-grid">
            <div class="field">
              <label class="field-label" for="ov-setup-currency">Currency</label>
              <select class="select" id="ov-setup-currency">${currencyOptions}</select>
            </div>
            <div class="field">
              <label class="field-label" for="ov-setup-cash">Cash Opening Balance</label>
              <input type="number" inputmode="decimal" step="0.01" class="input num" id="ov-setup-cash" placeholder="0.00" value="${cashAcc && cashAcc.openingBalance ? escHtml(cashAcc.openingBalance) : ''}">
            </div>
            <div class="field">
              <label class="field-label" for="ov-setup-bank">Primary Bank Balance</label>
              <input type="number" inputmode="decimal" step="0.01" class="input num" id="ov-setup-bank" placeholder="0.00" value="${bankAcc && bankAcc.openingBalance ? escHtml(bankAcc.openingBalance) : ''}">
            </div>
          </div>

          <div class="row wrap gap-2">
            <button type="submit" class="btn btn-primary btn-sm">Save Setup</button>
            <button type="button" class="btn btn-sm" id="ov-load-sample">Load 45-day Sample Data</button>
          </div>
        </form>
      </section>
    `;
  }

  function renderDueBillsBanner(data, today, accMap, catMap) {
    const dueBills = (data.recurring || [])
      .filter((r) => !r.autoPost && App.calc.isRuleDue(r, today))
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));

    if (dueBills.length === 0) return '';

    const rowsHtml = dueBills.map((rule) => {
      const acc = accMap[rule.accountId];
      const cat = catMap[rule.categoryId];
      const isOverdue = rule.nextDueDate < today;
      const dueTag = isOverdue
        ? `<span class="tag tag-expense">Overdue · ${escHtml(formatDate(rule.nextDueDate))}</span>`
        : `<span class="tag tag-warning">Due Today</span>`;
      const metaBits = [
        cat ? escHtml(cat.name) : '',
        acc ? escHtml(acc.name) : ''
      ].filter(Boolean).join(' · ');

      return `
        <div class="due-bill-row" data-due-rule-id="${escHtml(rule.id)}">
          <div class="flex-1">
            <div class="row wrap gap-1">
              <span class="bold small">${escHtml(rule.title)}</span>
              ${dueTag}
              ${rule.type === 'income' ? '<span class="tag tag-income">Income</span>' : (rule.type === 'lend' ? '<span class="tag tag-warning">Loan Payback</span>' : (rule.type === 'borrow' ? '<span class="tag tag-ok">Loan Collect</span>' : ''))}
            </div>
            <div class="xs secondary">${metaBits}</div>
          </div>
          <div class="row wrap gap-1">
            <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input input-sm due-amt-input num" id="due-amt-${escHtml(rule.id)}" value="${escHtml(rule.amount)}" aria-label="Amount for ${escHtml(rule.title)}">
            <button type="button" class="btn btn-primary btn-sm ov-due-confirm" data-rule-id="${escHtml(rule.id)}">Confirm &amp; Pay</button>
            <button type="button" class="btn btn-sm ov-due-skip" data-rule-id="${escHtml(rule.id)}">Skip</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <section class="card card-tight banner-warn" aria-label="Due recurring bills">
        <div class="row-between wrap mb-1">
          <div class="row gap-2">
            <strong class="small">Due Bills Waiting Confirmation</strong>
            <span class="tag tag-warning num">${dueBills.length} due</span>
          </div>
          <button type="button" class="btn btn-sm" id="ov-go-recurring">Manage Bills</button>
        </div>
        <div>${rowsHtml}</div>
      </section>
    `;
  }

  function renderBackupReminderBanner(data) {
    const activeCount = (data.transactions || []).filter((t) => !t.deletedAt).length;
    if (activeCount < 10) return '';

    const s = data.settings || {};
    const reminderDays = Number(s.backupReminderDays) > 0 ? Number(s.backupReminderDays) : 14;
    let needsBackup = false;
    let statusText = 'No local JSON vault backup has been exported yet.';

    if (!s.lastBackupAt) {
      needsBackup = true;
    } else {
      const parsedMs = Date.parse(s.lastBackupAt);
      if (!Number.isFinite(parsedMs)) {
        needsBackup = true;
      } else {
        const daysSince = Math.floor((Date.now() - parsedMs) / (1000 * 60 * 60 * 24));
        if (daysSince >= reminderDays) {
          needsBackup = true;
          statusText = 'Last JSON backup was ' + daysSince + ' days ago.';
        }
      }
    }

    if (!needsBackup) return '';

    return `
      <section class="banner" aria-label="Backup reminder">
        <div class="row wrap gap-2">
          <span class="tag tag-warning">Backup Reminder</span>
          <span class="small">${escHtml(statusText)} Export a copy to keep your records safe.</span>
        </div>
        <div class="row gap-1">
          <button type="button" class="btn btn-sm btn-primary" id="ov-export-backup">Export JSON Backup</button>
          <button type="button" class="btn btn-sm" id="ov-go-settings">Settings</button>
        </div>
      </section>
    `;
  }

  function renderKpiStrip(data, computedAccounts, monthSum, budgetStatus, curYm) {
    const s = data.settings;
    const activeAccounts = computedAccounts.filter((a) => !a.archived);

    let nonCreditTotal = 0;
    let creditNet = 0;
    let creditDebt = 0;
    activeAccounts.forEach((acc) => {
      const bal = Number(acc.balance) || 0;
      if (acc.type === 'credit') {
        creditNet = round2(creditNet + bal);
        if (bal < 0) creditDebt = round2(creditDebt + Math.abs(bal));
      } else {
        nonCreditTotal = round2(nonCreditTotal + bal);
      }
    });
    const netWorth = round2(nonCreditTotal + creditNet);

    const netWorthMeta = creditDebt > 0
      ? `${activeAccounts.length} active · Card debt ${formatMoney(creditDebt, s)}`
      : `${activeAccounts.length} active account${activeAccounts.length === 1 ? '' : 's'}`;

    const monthLabel = formatMonthLabel(curYm);
    const activeMonthTx = (data.transactions || []).filter((t) => !t.deletedAt && monthKey(t.date) === curYm);
    const incCount = activeMonthTx.filter((t) => t.type === 'income').length;
    const expCount = activeMonthTx.filter((t) => t.type === 'expense').length;

    const hasOverallBudget = budgetStatus.overall.effectiveLimit > 0;
    let fourthLabel = 'Monthly Net Cashflow';
    let fourthValue = (monthSum.net >= 0 ? '+' : '') + formatMoney(monthSum.net, s);
    let fourthClass = monthSum.net >= 0 ? 'income' : 'expense';
    let fourthMeta = monthSum.income > 0
      ? `Savings rate ${Math.round((monthSum.net / monthSum.income) * 100)}%`
      : 'No income logged this month';

    if (hasOverallBudget) {
      const ov = budgetStatus.overall;
      fourthLabel = 'Daily Safe-to-Spend';
      fourthValue = formatMoney(ov.dailyPace, s);
      fourthClass = ov.status === 'over' ? 'expense' : ov.status === 'warn' ? 'warning' : 'income';
      if (ov.remaining < 0) {
        fourthMeta = `Over budget by ${formatMoney(Math.abs(ov.remaining), s)}`;
      } else {
        fourthMeta = `${formatMoney(ov.remaining, s)} left · ${budgetStatus.daysRemaining}d left`;
      }
    }

    return `
      <section class="grid-4" aria-label="Key metrics">
        <div class="kpi-card">
          <div class="kpi-label">Net Worth</div>
          <div class="kpi-value num ${netWorth < 0 ? 'expense' : ''}">${escHtml(formatMoney(netWorth, s))}</div>
          <div class="kpi-meta">${escHtml(netWorthMeta)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">This Month Income</div>
          <div class="kpi-value income num">${escHtml(formatMoney(monthSum.income, s))}</div>
          <div class="kpi-meta">${escHtml(monthLabel)} · <span class="num">${incCount}</span> entr${incCount === 1 ? 'y' : 'ies'}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">This Month Expenses</div>
          <div class="kpi-value expense num">${escHtml(formatMoney(monthSum.expense, s))}</div>
          <div class="kpi-meta">${escHtml(monthLabel)} · <span class="num">${expCount}</span> entr${expCount === 1 ? 'y' : 'ies'}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">${escHtml(fourthLabel)}</div>
          <div class="kpi-value ${fourthClass} num">${escHtml(fourthValue)}</div>
          <div class="kpi-meta">${escHtml(fourthMeta)}</div>
        </div>
      </section>
    `;
  }

  function renderRecentTransactionsCard(data) {
    const recent = App.calc.filterTransactions(data.transactions, { month: 'all', sort: 'date_desc' }).slice(0, 8);
    const bodyHtml = recent.length > 0
      ? `<div class="ledger-day-group">${recent.map((tx) => App.ui.renderTransactionRow(tx, { compact: true, showDate: true })).join('')}</div>`
      : `<div class="empty-state">
           <div class="mb-2">No transactions recorded yet.</div>
           <button type="button" class="btn btn-primary btn-sm" id="ov-empty-add">Add First Entry</button>
         </div>`;

    return `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent Transactions</h2>
            <div class="card-subtitle">Latest 8 entries · click any row to edit</div>
          </div>
          <button type="button" class="btn btn-sm" id="ov-view-all-tx">View All</button>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function renderCashflowChartCard() {
    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">6-Month Cashflow</h2>
          <div class="row gap-2 xs secondary">
            <span class="row gap-1"><span class="color-swatch swatch-income"></span>Income</span>
            <span class="row gap-1"><span class="color-swatch swatch-expense"></span>Expense</span>
          </div>
        </div>
        <div class="chart-box">
          <canvas id="ov-cashflow-canvas" class="chart-canvas" aria-label="6-month income vs expense chart"></canvas>
        </div>
      </section>
    `;
  }

  function renderBudgetWatchCard(data, budgetStatus, catMap, curYm) {
    const s = data.settings;
    const hasOverall = budgetStatus.overall.effectiveLimit > 0;
    const topItems = budgetStatus.items.slice(0, 5);

    let contentHtml = '';
    if (!hasOverall && topItems.length === 0) {
      contentHtml = `
        <div class="empty-state">
          <div class="mb-2">No budgets configured yet for ${escHtml(formatMonthLabel(curYm))}.</div>
          <button type="button" class="btn btn-sm" id="ov-empty-budget">Set Monthly Budget</button>
        </div>
      `;
    } else {
      const blocks = [];
      if (hasOverall) {
        const ov = budgetStatus.overall;
        const fillCls = ov.status === 'over' ? 'over' : ov.status === 'warn' ? 'warn' : '';
        const tagCls = ov.status === 'over' ? 'tag-expense' : ov.status === 'warn' ? 'tag-warning' : 'tag-ok';
        blocks.push(`
          <div class="stack-sm">
            <div class="row-between small">
              <span class="bold">Overall Monthly Limit</span>
              <span class="row gap-1">
                <span class="num">${escHtml(formatMoney(ov.spent, s))} / ${escHtml(formatMoney(ov.effectiveLimit, s))}</span>
                <span class="tag ${tagCls} num">${ov.pct}%</span>
              </span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${fillCls}" style="width:${Math.min(100, ov.pct)}%"></div>
            </div>
          </div>
        `);
      }

      if (hasOverall && topItems.length > 0) {
        blocks.push('<hr class="section-divider">');
      }

      if (topItems.length > 0) {
        const catRows = topItems.map((item) => {
          const cat = catMap[item.categoryId] || { id: item.categoryId, name: 'Uncategorized', color: '#50524E' };
          const fillCls = item.status === 'over' ? 'over' : item.status === 'warn' ? 'warn' : '';
          const tagCls = item.status === 'over' ? 'tag-expense' : item.status === 'warn' ? 'tag-warning' : 'tag-ok';
          return `
            <div class="cat-bar-row ov-budget-cat" data-cat-id="${escHtml(item.categoryId)}" title="View ${escHtml(cat.name)} transactions">
              <div class="row-between small mb-1">
                <span class="row gap-1">
                  <span class="color-swatch" style="background:${escHtml(cat.color)}"></span>
                  <span class="bold">${escHtml(cat.name)}</span>
                </span>
                <span class="row gap-1">
                  <span class="num secondary">${escHtml(formatMoney(item.spent, s))} / ${escHtml(formatMoney(item.effectiveLimit, s))}</span>
                  <span class="tag ${tagCls} num">${item.pct}%</span>
                </span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${fillCls}" style="width:${Math.min(100, item.pct)}%"></div>
              </div>
            </div>
          `;
        }).join('');
        blocks.push(`<div class="stack-sm">${catRows}</div>`);
      }

      contentHtml = `<div class="stack-sm">${blocks.join('')}</div>`;
    }

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Budget Watch</h2>
          <button type="button" class="btn btn-sm" id="ov-go-budgets">Budgets</button>
        </div>
        ${contentHtml}
      </section>
    `;
  }

  function renderAccountsSummaryCard(data, computedAccounts) {
    const s = data.settings;
    const activeAccounts = computedAccounts.filter((a) => !a.archived);
    const typeLabels = App.utils.ACCOUNT_TYPE_LABELS || {};

    let bodyHtml = '';
    if (activeAccounts.length === 0) {
      bodyHtml = '<div class="empty-state">No active accounts found.</div>';
    } else {
      bodyHtml = `<div class="stack-sm">${activeAccounts.map((acc) => {
        const isCredit = acc.type === 'credit';
        const usedAmt = isCredit ? Math.max(0, round2(-acc.balance)) : 0;
        const limit = Number(acc.creditLimit) || 0;
        const utilPct = isCredit && limit > 0 ? Math.min(100, Math.round((usedAmt / limit) * 100)) : 0;
        const balCls = acc.balance < 0 ? 'expense-text' : '';

        return `
          <div class="cat-bar-row ov-acc-row" data-acc-id="${escHtml(acc.id)}" title="Filter transactions by ${escHtml(acc.name)}">
            <div class="row-between">
              <div>
                <div class="small bold">${escHtml(acc.name)}</div>
                <div class="xs muted">${escHtml(typeLabels[acc.type] || acc.type)}</div>
              </div>
              <div class="right">
                <div class="small bold num ${balCls}">${escHtml(formatMoney(acc.balance, s))}</div>
                ${isCredit && limit > 0 ? `<div class="xs muted num">${utilPct}% of ${escHtml(formatMoney(limit, s))}</div>` : ''}
              </div>
            </div>
            ${isCredit && limit > 0 ? `
              <div class="progress-track mt-1">
                <div class="progress-fill ${utilPct >= 80 ? 'over' : utilPct >= 50 ? 'warn' : ''}" style="width:${utilPct}%"></div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}</div>`;
    }

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Accounts Summary</h2>
          <button type="button" class="btn btn-sm" id="ov-go-accounts">Accounts</button>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function renderUpcomingBillsCard(data, today, accMap) {
    const s = data.settings;
    const cutoff = addDaysISO(today, 7);
    const upcoming = (data.recurring || [])
      .filter((r) => App.calc.isRuleActive(r) && r.nextDueDate <= cutoff)
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));

    let bodyHtml = '';
    if (upcoming.length === 0) {
      bodyHtml = '<div class="empty-state">No bills due in the next 7 days.</div>';
    } else {
      bodyHtml = `<div>${upcoming.map((r) => {
        const acc = accMap[r.accountId];
        const dueLabel = r.nextDueDate < today
          ? 'Overdue (' + formatDate(r.nextDueDate) + ')'
          : r.nextDueDate === today
            ? 'Today'
            : formatDate(r.nextDueDate);
        const dateCls = r.nextDueDate < today ? 'expense-text' : r.nextDueDate === today ? 'warn-text' : 'muted';
        return `
          <div class="diag-row">
            <div>
              <div class="row gap-1 wrap">
                <span class="small bold">${escHtml(r.title)}</span>
                ${r.autoPost ? '<span class="tag tag-ok">Auto</span>' : '<span class="tag">Manual</span>'}
              </div>
              <div class="xs ${dateCls}">${escHtml(dueLabel)}${acc ? ' · ' + escHtml(acc.name) : ''}</div>
            </div>
            <div class="small bold num ${(r.type === 'income' || r.type === 'borrow') ? 'income-text' : 'expense-text'}">
              ${(r.type === 'income' || r.type === 'borrow') ? '+' : '-'}${escHtml(formatMoney(r.amount, s))}
            </div>
          </div>
        `;
      }).join('')}</div>`;
    }

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Upcoming Bills (Next 7 Days)</h2>
          <button type="button" class="btn btn-sm" id="ov-go-recurring-card">Recurring</button>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function renderIousSummaryCard(data) {
    const s = data.settings;
    const openDebts = (data.debts || []).filter((d) => !d.settled);
    let lentRem = 0;
    let borrowedRem = 0;
    openDebts.forEach((d) => {
      const rem = Math.max(0, round2((Number(d.amount) || 0) - (Number(d.paidAmount) || 0)));
      if (d.direction === 'lent') lentRem = round2(lentRem + rem);
      else borrowedRem = round2(borrowedRem + rem);
    });

    const rowsHtml = openDebts.length === 0
      ? '<div class="empty-state">No open borrowed or lent balances.</div>'
      : `
        <div class="stack-sm">
          <div class="row-between small">
            <span class="secondary">Owed to you (Gave / Lent)</span>
            <strong class="income-text num">${escHtml(formatMoney(lentRem, s))}</strong>
          </div>
          <div class="row-between small">
            <span class="secondary">You owe (Borrowed)</span>
            <strong class="expense-text num">${escHtml(formatMoney(borrowedRem, s))}</strong>
          </div>
        </div>
      `;

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Borrow &amp; Give (IOUs)</h2>
          <div class="row gap-1">
            <button type="button" class="btn btn-sm" id="ov-quick-iou">+ Borrow / Give</button>
            <button type="button" class="btn btn-sm" id="ov-go-ious">View</button>
          </div>
        </div>
        ${rowsHtml}
      </section>
    `;
  }

  function render(container) {
    if (activeResizeCleanup) {
      activeResizeCleanup();
      activeResizeCleanup = null;
    }

    const data = App.state.getData();
    const catMap = App.state.getCategoryMap();
    const accMap = App.state.getAccountMap();
    const computedAccounts = App.state.getComputedAccounts();
    const today = todayISO();
    const curYm = today.slice(0, 7);

    const monthTx = (data.transactions || []).filter((tx) => !tx.deletedAt && monthKey(tx.date) === curYm);
    const monthSum = App.calc.summarizeTransactions(monthTx);
    const budgetStatus = App.calc.computeBudgetsStatus(data.budgets, data.transactions, curYm);

    const sections = [
      renderFirstRunSetup(data),
      renderDueBillsBanner(data, today, accMap, catMap),
      renderBackupReminderBanner(data),
      renderKpiStrip(data, computedAccounts, monthSum, budgetStatus, curYm),
      `<div class="grid-main-side">
        <div class="stack-md">
          ${renderRecentTransactionsCard(data)}
          ${renderCashflowChartCard()}
        </div>
        <div class="stack-md">
          ${renderBudgetWatchCard(data, budgetStatus, catMap, curYm)}
          ${renderAccountsSummaryCard(data, computedAccounts)}
          ${renderIousSummaryCard(data)}
          ${renderUpcomingBillsCard(data, today, accMap)}
        </div>
      </div>`
    ].filter(Boolean);

    container.innerHTML = `<div class="stack-md">${sections.join('')}</div>`;

    // Draw 6-month cashflow chart and keep responsive on resize
    const canvas = document.getElementById('ov-cashflow-canvas');
    if (canvas) {
      const series = App.calc.computeMonthlySeries(data.transactions, 6, curYm);
      const draw = () => {
        if (!document.body.contains(canvas)) return;
        App.charts.drawCashflowBars(canvas, series, formatShortMoney, data.settings);
      };
      draw();
      let resizeTimer = null;
      const onResize = () => {
        if (!document.body.contains(canvas)) {
          global.removeEventListener('resize', onResize);
          return;
        }
        if (resizeTimer) global.clearTimeout(resizeTimer);
        resizeTimer = global.setTimeout(draw, 120);
      };
      global.addEventListener('resize', onResize);
      activeResizeCleanup = () => {
        global.removeEventListener('resize', onResize);
        if (resizeTimer) global.clearTimeout(resizeTimer);
      };
    }

    // Bind First-Run Quick Setup events
    const setupForm = document.getElementById('ov-setup-form');
    if (setupForm) {
      setupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cur = document.getElementById('ov-setup-currency').value;
        const cashVal = document.getElementById('ov-setup-cash').value;
        const bankVal = document.getElementById('ov-setup-bank').value;
        await App.state.applyInitialSetup(cur, cashVal, bankVal);
        App.ui.toast('Initial setup saved.');
      });
    }
    const sampleBtn = document.getElementById('ov-load-sample');
    if (sampleBtn) {
      sampleBtn.addEventListener('click', async () => {
        await App.state.loadSampleData();
        App.ui.toast('45-day sample ledger loaded.');
      });
    }
    const dismissBtn = document.getElementById('ov-setup-dismiss');
    if (dismissBtn) {
      dismissBtn.addEventListener('click', async () => {
        data.setupDismissed = true;
        await App.state.updateSettings({});
      });
    }

    // Bind Due Bills actions
    container.querySelectorAll('.ov-due-confirm').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ruleId = btn.getAttribute('data-rule-id');
        const rule = (data.recurring || []).find((r) => r.id === ruleId);
        const amtInput = document.getElementById('due-amt-' + ruleId);
        const amt = amtInput ? Number(amtInput.value) : (rule ? rule.amount : 0);
        if (!Number.isFinite(amt) || amt <= 0) {
          App.ui.toast('Enter a valid amount greater than 0.');
          if (amtInput) amtInput.focus();
          return;
        }
        await App.state.confirmRecurringPayment(ruleId, amt, todayISO());
        App.ui.toast('Recorded payment for ' + (rule ? rule.title : 'bill') + '.');
      });
    });

    container.querySelectorAll('.ov-due-skip').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ruleId = btn.getAttribute('data-rule-id');
        const rule = (data.recurring || []).find((r) => r.id === ruleId);
        await App.state.skipRecurringOccurrence(ruleId);
        App.ui.toast('Skipped current occurrence for ' + (rule ? rule.title : 'bill') + '.');
      });
    });

    // Bind Backup Reminder actions
    const backupBtn = document.getElementById('ov-export-backup');
    if (backupBtn) {
      backupBtn.addEventListener('click', async () => {
        await App.backup.exportVaultJSON(App.state.getData());
        await App.state.updateSettings({ lastBackupAt: todayISO() });
        App.ui.toast('Full JSON backup exported.');
      });
    }

    // Navigation shortcuts
    const navMap = {
      'ov-view-all-tx': 'ledger',
      'ov-go-budgets': 'budgets',
      'ov-empty-budget': 'budgets',
      'ov-go-accounts': 'accounts',
      'ov-go-recurring': 'recurring',
      'ov-go-recurring-card': 'recurring',
      'ov-go-ious': 'ious',
      'ov-go-settings': 'settings'
    };
    Object.entries(navMap).forEach(([id, route]) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => App.ui.navigate(route));
    });

    const quickIouBtn = document.getElementById('ov-quick-iou');
    if (quickIouBtn) {
      quickIouBtn.addEventListener('click', () => App.ui.openTxModal({ type: 'iou' }));
    }

    const emptyAddBtn = document.getElementById('ov-empty-add');
    if (emptyAddBtn) {
      emptyAddBtn.addEventListener('click', () => App.ui.openTxModal({ type: 'expense' }));
    }

    // Drill-down on Budget Watch categories & Accounts Summary rows
    container.querySelectorAll('.ov-budget-cat').forEach((row) => {
      row.addEventListener('click', () => {
        const catId = row.getAttribute('data-cat-id');
        App.ui.navigate('ledger', { categoryId: catId, month: curYm, type: 'expense' });
      });
    });

    container.querySelectorAll('.ov-acc-row').forEach((row) => {
      row.addEventListener('click', () => {
        const accId = row.getAttribute('data-acc-id');
        App.ui.navigate('ledger', { accountId: accId, month: 'all' });
      });
    });

    // Clicking a recent transaction row opens Edit Modal
    container.querySelectorAll('.tx-row[data-tx-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const txId = row.getAttribute('data-tx-id');
        const tx = (data.transactions || []).find((t) => t.id === txId);
        if (tx) App.ui.openTxModal(tx);
      });
    });
  }

  App.views = App.views || {};
  App.views.overview = { render };
})(window);
