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
            <h2 class="card-title">Set up your ledger</h2>
            <div class="card-subtitle">Pick your currency and add what you have in cash and in the bank today. You can change these later.</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="ov-setup-dismiss">Skip for now</button>
        </div>

        <form id="ov-setup-form" class="stack-sm">
          <div class="setup-grid">
            <div class="field">
              <label class="field-label" for="ov-setup-currency">Currency</label>
              <select class="select" id="ov-setup-currency">${currencyOptions}</select>
            </div>
            <div class="field">
              <label class="field-label" for="ov-setup-cash">Cash in hand</label>
              <input type="number" inputmode="decimal" step="0.01" class="input num" id="ov-setup-cash" placeholder="0.00" value="${cashAcc && cashAcc.openingBalance ? escHtml(cashAcc.openingBalance) : ''}">
            </div>
            <div class="field">
              <label class="field-label" for="ov-setup-bank">Bank balance</label>
              <input type="number" inputmode="decimal" step="0.01" class="input num" id="ov-setup-bank" placeholder="0.00" value="${bankAcc && bankAcc.openingBalance ? escHtml(bankAcc.openingBalance) : ''}">
            </div>
          </div>

          <div class="row wrap gap-2">
            <button type="submit" class="btn btn-primary btn-sm">Save and start</button>
            <button type="button" class="btn btn-sm" id="ov-load-sample">Try with sample data</button>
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
        ? `<span class="tag tag-expense">Overdue since ${escHtml(formatDate(rule.nextDueDate))}</span>`
        : `<span class="tag tag-warning">Due today</span>`;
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
              ${rule.type === 'income' ? '<span class="tag tag-income">Income</span>' : (rule.type === 'lend' ? '<span class="tag tag-warning">Loan payback</span>' : (rule.type === 'borrow' ? '<span class="tag tag-ok">Loan to collect</span>' : ''))}
            </div>
            <div class="xs secondary">${metaBits}</div>
          </div>
          <div class="row wrap gap-1">
            <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input input-sm due-amt-input num" id="due-amt-${escHtml(rule.id)}" value="${escHtml(rule.amount)}" aria-label="Amount for ${escHtml(rule.title)}">
            <button type="button" class="btn btn-primary btn-sm ov-due-confirm" data-rule-id="${escHtml(rule.id)}">Mark as paid</button>
            <button type="button" class="btn btn-sm ov-due-skip" data-rule-id="${escHtml(rule.id)}">Skip</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <section class="card card-tight attention-card" aria-label="Bills waiting for you">
        <div class="row-between wrap mb-1">
          <div class="row gap-2">
            <strong class="small">Bills waiting for you</strong>
            <span class="tag tag-warning num">${dueBills.length} due</span>
          </div>
          <button type="button" class="btn btn-sm" id="ov-go-recurring">Manage bills</button>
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
    let statusText = 'You have not saved a backup yet.';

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
          statusText = 'Your last backup was ' + daysSince + ' days ago.';
        }
      }
    }

    if (!needsBackup) return '';

    return `
      <section class="banner" aria-label="Backup reminder">
        <div class="row wrap gap-2">
          <span class="tag tag-warning">Backup</span>
          <span class="small">${escHtml(statusText)} Your data lives only on this device, so keep a copy somewhere safe.</span>
        </div>
        <div class="row gap-1">
          <button type="button" class="btn btn-sm btn-primary" id="ov-export-backup">Download backup</button>
          <button type="button" class="btn btn-sm" id="ov-go-settings">Backup options</button>
        </div>
      </section>
    `;
  }

  function greetingFor(date) {
    const h = date.getHours();
    return h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  // "maria.k" -> "MK", "ashok" -> "AS"
  function initialsFor(name) {
    const parts = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (parts.length === 0) return '?';
    const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2);
    return letters.toUpperCase();
  }

  function renderHero(data, computedAccounts, monthSum, budgetStatus, curYm) {
    const s = data.settings;
    const username = (App.currentUser && App.currentUser.username) || '';
    const activeAccounts = computedAccounts.filter((a) => !a.archived);

    let netWorth = 0;
    let creditDebt = 0;
    activeAccounts.forEach((acc) => {
      const bal = Number(acc.balance) || 0;
      netWorth = round2(netWorth + bal);
      if (acc.type === 'credit' && bal < 0) creditDebt = round2(creditDebt + Math.abs(bal));
    });

    const now = new Date();
    const dateLabel = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
    const accountsLine = `${activeAccounts.length} account${activeAccounts.length === 1 ? '' : 's'}`
      + (creditDebt > 0 ? ` · ${formatMoney(creditDebt, s)} on cards` : '');

    const net = monthSum.net;
    const ov = budgetStatus.overall;
    const totalDays = App.utils.daysInMonth(curYm);
    const dayOfMonth = now.getDate();
    const monthPct = Math.min(100, Math.round((dayOfMonth / totalDays) * 100));
    const hasBudget = ov.effectiveLimit > 0;

    // The meter: how much of the budget is used vs how much of the month has passed.
    let meterHtml;
    let statusLine;
    if (hasBudget) {
      const over = ov.remaining < 0;
      const ahead = !over && ov.pct > monthPct + 8;
      statusLine = over
        ? `Over budget by <strong class="num">${escHtml(formatMoney(Math.abs(ov.remaining), s))}</strong>`
        : `<strong class="num">${escHtml(formatMoney(ov.remaining, s))}</strong> left · about <strong class="num">${escHtml(formatMoney(ov.dailyPace, s))}</strong> a day`;
      const paceTag = over
        ? '<span class="hero-tag over">Over budget</span>'
        : ahead
          ? '<span class="hero-tag warn">Spending ahead of the month</span>'
          : '<span class="hero-tag ok">On pace</span>';
      meterHtml = `
        <div class="hero-meter" role="img" aria-label="${ov.pct}% of budget used, ${monthPct}% of the month passed">
          <div class="hero-meter-track">
            <div class="hero-meter-fill ${over ? 'over' : ''}" style="width:${Math.min(100, ov.pct)}%"></div>
            <div class="hero-meter-today ${monthPct < 8 ? 'edge-start' : monthPct > 92 ? 'edge-end' : ''}" style="left:${monthPct}%"><span>Today</span></div>
          </div>
        </div>
        <div class="hero-meter-caption">
          <span>${statusLine}</span>
          ${paceTag}
        </div>`;
    } else {
      const keptPct = monthSum.income > 0 ? Math.round((net / monthSum.income) * 100) : null;
      statusLine = keptPct !== null
        ? `You kept <strong class="num">${keptPct}%</strong> of this month's income.`
        : 'Set a monthly budget to see your spending pace here.';
      meterHtml = `
        <div class="hero-meter-caption">
          <span>${statusLine}</span>
          <button type="button" class="hero-link" id="ov-hero-set-budget">Set a budget</button>
        </div>`;
    }

    const plusIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

    return `
      <section class="hero" aria-label="This month at a glance">
        <div class="hero-head">
          <div class="hero-user">
            <span class="hero-avatar" aria-hidden="true">${escHtml(initialsFor(username))}</span>
            <div class="hero-user-text">
              <div class="hero-hello">${escHtml(greetingFor(now))}</div>
              <div class="hero-name" title="${escHtml(username)}">${escHtml(username || 'Welcome')}</div>
              <div class="hero-date">${escHtml(dateLabel)}</div>
            </div>
          </div>
          <div class="hero-networth">
            <span class="hero-networth-label">Net worth</span>
            <span class="hero-networth-value num">${escHtml(formatMoney(netWorth, s))}</span>
            <span class="hero-networth-sub">${escHtml(accountsLine)}</span>
          </div>
        </div>

        <div class="hero-spent">
          <p class="hero-label">Spent in ${escHtml(formatMonthLabel(curYm))}</p>
          <p class="hero-balance num">${escHtml(formatMoney(monthSum.expense, s))}${hasBudget ? `<span class="hero-of num"> of ${escHtml(formatMoney(ov.effectiveLimit, s))}</span>` : ''}</p>
        </div>

        ${meterHtml}

        <div class="hero-stats">
          <div class="hero-stat">
            <div class="hero-stat-label">Income</div>
            <div class="hero-stat-value num pos">${escHtml(formatMoney(monthSum.income, s))}</div>
          </div>
          <div class="hero-stat">
            <div class="hero-stat-label">Left over</div>
            <div class="hero-stat-value num ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : '−'}${escHtml(formatMoney(Math.abs(net), s))}</div>
          </div>
          <div class="hero-stat">
            <div class="hero-stat-label">Daily average</div>
            <div class="hero-stat-value num">${escHtml(formatMoney(round2(monthSum.expense / Math.max(1, dayOfMonth)), s))}</div>
          </div>
        </div>

        <div class="hero-actions">
          <button type="button" class="btn btn-gold" id="ov-hero-expense">${plusIcon}Add expense</button>
          <button type="button" class="btn btn-on-dark" id="ov-hero-income">Add income</button>
          <button type="button" class="btn btn-on-dark" id="ov-hero-transfer">Transfer</button>
        </div>
      </section>
    `;
  }

  function renderSpendingCard(data, curYm) {
    const s = data.settings;
    const report = App.calc.computeCategoryReport(data.transactions, data.categories, curYm);
    const rows = report.rows.filter((r) => r.amount > 0);
    let bodyHtml;
    if (rows.length === 0) {
      bodyHtml = '<div class="empty-state">No spending logged this month yet.<br>Your category breakdown will appear here.</div>';
    } else {
      const top = rows.slice(0, 5);
      const restAmt = round2(rows.slice(5).reduce((sum, r) => sum + r.amount, 0));
      const slices = top.map((r) => ({ id: r.category.id, name: r.category.name, color: r.category.color, amount: r.amount }));
      if (restAmt > 0) slices.push({ id: '', name: 'Everything else', color: '#9AA79F', amount: restAmt });
      const total = report.totalExpense || 1;
      const R = 52;
      const C = 2 * Math.PI * R;
      let offset = 0;
      const arcs = slices.map((sl) => {
        const len = (sl.amount / total) * C;
        const gap = slices.length > 1 ? 2 : 0;
        const drawLen = Math.max(0, len - gap);
        const el = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${escHtml(sl.color)}" stroke-width="16" stroke-dasharray="${drawLen.toFixed(2)} ${(C - drawLen).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)"></circle>`;
        offset += len;
        return el;
      }).join('');
      const legend = slices.map((sl) => `
        <div class="donut-legend-row" ${sl.id ? `data-cat-id="${escHtml(sl.id)}"` : ''}>
          <span class="color-swatch" style="background:${escHtml(sl.color)}"></span>
          <span class="name">${escHtml(sl.name)}</span>
          <span class="num bold">${escHtml(formatMoney(sl.amount, s))}</span>
        </div>`).join('');
      bodyHtml = `
        <div class="donut-wrap">
          <svg class="donut-svg" viewBox="0 0 140 140" role="img" aria-label="Spending by category this month">
            <circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--bg-muted)" stroke-width="16"></circle>
            ${arcs}
            <text x="70" y="66" text-anchor="middle" class="donut-center-label">Spent</text>
            <text x="70" y="84" text-anchor="middle" class="donut-center-value">${escHtml(formatShortMoney(report.totalExpense, s))}</text>
          </svg>
          <div class="donut-legend">${legend}</div>
        </div>`;
    }
    return `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Where it went</h2>
            <div class="card-subtitle">${escHtml(formatMonthLabel(curYm))} spending by category</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-go-reports">Full report</button>
        </div>
        ${bodyHtml}
      </section>`;
  }

  function renderInsightsCard(data, curYm, today) {
    const s = data.settings;
    const report = App.calc.computeCategoryReport(data.transactions, data.categories, curYm);
    const items = [];
    const svgOpen = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">';
    const ico = {
      up: svgOpen + '<polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/></svg>',
      down: svgOpen + '<polyline points="3 7 9 13 13 9 21 17"/><polyline points="15 17 21 17 21 11"/></svg>',
      star: svgOpen + '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
      coin: svgOpen + '<circle cx="12" cy="12" r="9"/><path d="M9 9h6M9 12h6M10 9c4 0 4 4 0 4h-1l4 4"/></svg>'
    };

    if (report.prevTotalExpense > 0 && report.totalExpense > 0 && Number(today.slice(8, 10)) >= 7) {
      const dayOfMonth = Number(today.slice(8, 10));
      const totalDays = App.utils.daysInMonth(curYm);
      const projected = round2((report.totalExpense / Math.max(1, dayOfMonth)) * totalDays);
      const diffPct = Math.round(((projected - report.prevTotalExpense) / report.prevTotalExpense) * 100);
      if (Math.abs(diffPct) >= 5) {
        items.push({
          icon: diffPct > 0 ? 'up' : 'down',
          cls: diffPct > 0 ? 'bad' : '',
          title: diffPct > 0 ? `On track to spend ${diffPct}% more than last month` : `On track to spend ${Math.abs(diffPct)}% less than last month`,
          text: `Projected ${formatMoney(projected, s)} against ${formatMoney(report.prevTotalExpense, s)} last month.`
        });
      }
    }

    const risers = report.rows.filter((r) => r.delta > 0 && r.deltaPct !== null && r.deltaPct >= 25 && r.amount > 0);
    if (risers.length > 0) {
      const top = risers.sort((a, b) => b.delta - a.delta)[0];
      items.push({
        icon: 'up',
        cls: 'warn',
        title: `${top.category.name} is up ${top.deltaPct}% on last month`,
        text: `${formatMoney(top.amount, s)} so far, ${formatMoney(top.delta, s)} more than the same category last month.`
      });
    }

    const monthExp = (data.transactions || []).filter((t) => !t.deletedAt && t.type === 'expense' && monthKey(t.date) === curYm);
    if (monthExp.length > 0) {
      const biggest = monthExp.reduce((m, t) => (t.amount > m.amount ? t : m), monthExp[0]);
      items.push({
        icon: 'coin',
        cls: 'coin',
        title: `Biggest expense: ${formatMoney(biggest.amount, s)}`,
        text: `${biggest.merchant || 'Unnamed'} on ${formatDate(biggest.date)}.`
      });

      const dayOfMonth = Number(today.slice(8, 10));
      const spentDays = new Set(monthExp.map((t) => t.date));
      const noSpendDays = Math.max(0, dayOfMonth - spentDays.size);
      if (noSpendDays >= 3) {
        items.push({
          icon: 'star',
          cls: '',
          title: `${noSpendDays} no-spend days this month`,
          text: 'Days with nothing logged as an expense.'
        });
      }
    }

    const body = items.length === 0
      ? '<div class="empty-state">Log a few expenses and tips about your spending will show up here.</div>'
      : `<div class="insight-list">${items.slice(0, 4).map((it) => `
          <div class="insight">
            <div class="insight-icon ${it.cls}">${ico[it.icon]}</div>
            <div>
              <div class="insight-title">${escHtml(it.title)}</div>
              <div class="insight-text">${escHtml(it.text)}</div>
            </div>
          </div>`).join('')}</div>`;

    return `
      <section class="card">
        <div class="card-header"><h2 class="card-title">Worth knowing</h2></div>
        ${body}
      </section>`;
  }

  function renderRecentTransactionsCard(data) {
    const recent = App.calc.filterTransactions(data.transactions, { month: 'all', sort: 'date_desc' }).slice(0, 8);
    const bodyHtml = recent.length > 0
      ? `<div class="ledger-day-group">${recent.map((tx) => App.ui.renderTransactionRow(tx, { compact: true, showDate: true })).join('')}</div>`
      : `<div class="empty-state">
           <div class="mb-2">Nothing logged yet.</div>
           <button type="button" class="btn btn-primary btn-sm" id="ov-empty-add">Add your first entry</button>
         </div>`;

    return `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent activity</h2>
            <div class="card-subtitle">Tap an entry to edit it</div>
          </div>
          <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-view-all-tx">See all</button>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function renderCashflowChartCard() {
    return `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Income vs spending</h2>
            <div class="card-subtitle">Last 6 months</div>
          </div>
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
          <div class="mb-2">No budget set for ${escHtml(formatMonthLabel(curYm))}. A limit shows you when spending runs ahead.</div>
          <button type="button" class="btn btn-primary btn-sm" id="ov-empty-budget">Set a budget</button>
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
              <span class="bold">Whole month</span>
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
          <h2 class="card-title">Budgets</h2>
          <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-go-budgets">Manage</button>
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
      bodyHtml = '<div class="empty-state">Add an account to track where your money sits.</div>';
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
          <h2 class="card-title">Accounts</h2>
          <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-go-accounts">Manage</button>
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
      // Manual bills already due are listed in "Bills waiting for you" with actions.
      .filter((r) => r.autoPost || !App.calc.isRuleDue(r, today))
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));

    let bodyHtml = '';
    if (upcoming.length === 0) {
      bodyHtml = '<div class="empty-state">Nothing due in the next 7 days.</div>';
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
                ${r.autoPost ? '<span class="tag tag-ok">Auto-pay</span>' : '<span class="tag">You pay</span>'}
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
          <h2 class="card-title">Coming up this week</h2>
          <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-go-recurring-card">All bills</button>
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
      ? '<div class="empty-state">Nobody owes you, and you owe nobody.</div>'
      : `
        <div class="stack-sm">
          <div class="row-between small">
            <span class="secondary">Others owe you</span>
            <strong class="income-text num">${escHtml(formatMoney(lentRem, s))}</strong>
          </div>
          <div class="row-between small">
            <span class="secondary">You owe others</span>
            <strong class="expense-text num">${escHtml(formatMoney(borrowedRem, s))}</strong>
          </div>
        </div>
      `;

    return `
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Borrowed &amp; lent</h2>
          <div class="row gap-1">
            <button type="button" class="btn btn-sm" id="ov-quick-iou">Record</button>
            <button type="button" class="btn btn-ghost btn-sm see-all" id="ov-go-ious">See all</button>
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
      renderHero(data, computedAccounts, monthSum, budgetStatus, curYm),
      renderDueBillsBanner(data, today, accMap, catMap),
      renderBackupReminderBanner(data),
      `<div class="grid-main-side">
        <div class="stack-md">
          ${renderRecentTransactionsCard(data)}
          ${renderSpendingCard(data, curYm)}
          ${renderCashflowChartCard()}
        </div>
        <div class="stack-md">
          ${renderBudgetWatchCard(data, budgetStatus, catMap, curYm)}
          ${renderUpcomingBillsCard(data, today, accMap)}
          ${renderAccountsSummaryCard(data, computedAccounts)}
          ${renderIousSummaryCard(data)}
          ${renderInsightsCard(data, curYm, today)}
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
        App.ui.toast('Setup saved. Add your first expense with the + button.');
      });
    }
    const sampleBtn = document.getElementById('ov-load-sample');
    if (sampleBtn) {
      sampleBtn.addEventListener('click', async () => {
        await App.state.loadSampleData();
        App.ui.toast('Sample data loaded.');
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
        App.ui.toast((rule ? rule.title : 'Bill') + ' marked as paid.');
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
        App.ui.toast('Backup downloaded.');
      });
    }

    // Navigation shortcuts
    const navMap = {
      'ov-view-all-tx': 'ledger',
      'ov-go-budgets': 'budgets',
      'ov-empty-budget': 'budgets',
      'ov-hero-set-budget': 'budgets',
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

    const heroBind = { 'ov-hero-expense': 'expense', 'ov-hero-income': 'income', 'ov-hero-transfer': 'transfer' };
    Object.entries(heroBind).forEach(([id, type]) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => App.ui.openTxModal({ type }));
    });
    const reportsBtn = document.getElementById('ov-go-reports');
    if (reportsBtn) reportsBtn.addEventListener('click', () => App.ui.navigate('reports'));
    container.querySelectorAll('.donut-legend-row[data-cat-id]').forEach((row) => {
      row.addEventListener('click', () => {
        App.ui.navigate('ledger', { categoryId: row.getAttribute('data-cat-id'), month: curYm, type: 'expense' });
      });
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
