(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const {
    escHtml,
    formatMoney,
    formatShortMoney,
    formatDate,
    formatMonthLabel,
    todayISO,
    shiftMonth,
    daysInMonth,
    pad2,
    round2
  } = App.utils;

  let selectedPreset = 'this_month';
  let customYm = todayISO().slice(0, 7);
  let activeResizeHandler = null;

  function daysInclusive(fromIso, toIso) {
    const startMs = Date.parse(fromIso + 'T00:00:00');
    const endMs = Date.parse(toIso + 'T00:00:00');
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 1;
    return Math.round((endMs - startMs) / 86400000) + 1;
  }

  function getPeriodSpec(preset, ymInput) {
    const today = todayISO();
    const curYm = today.slice(0, 7);

    if (preset === 'last_month') {
      const ym = shiftMonth(curYm, -1);
      const dateFrom = ym + '-01';
      const dateTo = ym + '-' + pad2(daysInMonth(ym));
      return {
        preset,
        slug: ym,
        label: formatMonthLabel(ym),
        dateFrom,
        dateTo,
        prevDateFrom: shiftMonth(ym, -1) + '-01',
        prevDateTo: shiftMonth(ym, -1) + '-' + pad2(daysInMonth(shiftMonth(ym, -1))),
        focusYm: ym,
        isSingleMonth: true,
        trendMonths: 6,
        daysCount: daysInMonth(ym)
      };
    }

    if (preset === 'last_3') {
      const startYm = shiftMonth(curYm, -2);
      const prevStart = shiftMonth(startYm, -3);
      const prevEnd = shiftMonth(startYm, -1);
      const dateFrom = startYm + '-01';
      const dateTo = curYm + '-' + pad2(daysInMonth(curYm));
      return {
        preset,
        slug: startYm + '_to_' + curYm,
        label: formatMonthLabel(startYm) + ' – ' + formatMonthLabel(curYm),
        dateFrom,
        dateTo,
        prevDateFrom: prevStart + '-01',
        prevDateTo: prevEnd + '-' + pad2(daysInMonth(prevEnd)),
        focusYm: curYm,
        isSingleMonth: false,
        trendMonths: 6,
        daysCount: daysInclusive(dateFrom, today < dateTo ? today : dateTo)
      };
    }

    if (preset === 'last_6') {
      const startYm = shiftMonth(curYm, -5);
      const prevStart = shiftMonth(startYm, -6);
      const prevEnd = shiftMonth(startYm, -1);
      const dateFrom = startYm + '-01';
      const dateTo = curYm + '-' + pad2(daysInMonth(curYm));
      return {
        preset,
        slug: startYm + '_to_' + curYm,
        label: formatMonthLabel(startYm) + ' – ' + formatMonthLabel(curYm),
        dateFrom,
        dateTo,
        prevDateFrom: prevStart + '-01',
        prevDateTo: prevEnd + '-' + pad2(daysInMonth(prevEnd)),
        focusYm: curYm,
        isSingleMonth: false,
        trendMonths: 6,
        daysCount: daysInclusive(dateFrom, today < dateTo ? today : dateTo)
      };
    }

    if (preset === 'this_year') {
      const year = Number(today.slice(0, 4));
      const dateFrom = year + '-01-01';
      const dateTo = year + '-12-31';
      return {
        preset,
        slug: String(year),
        label: 'Year ' + year,
        dateFrom,
        dateTo,
        prevDateFrom: (year - 1) + '-01-01',
        prevDateTo: (year - 1) + '-12-31',
        focusYm: curYm,
        isSingleMonth: false,
        trendMonths: 12,
        daysCount: daysInclusive(dateFrom, today < dateTo ? today : dateTo)
      };
    }

    if (preset === 'custom_month') {
      const ym = /^\d{4}-\d{2}$/.test(ymInput || '') ? ymInput : curYm;
      const dateFrom = ym + '-01';
      const dateTo = ym + '-' + pad2(daysInMonth(ym));
      const prevYm = shiftMonth(ym, -1);
      const elapsed = ym === curYm ? Number(today.slice(8, 10)) : daysInMonth(ym);
      return {
        preset,
        slug: ym,
        label: formatMonthLabel(ym),
        dateFrom,
        dateTo,
        prevDateFrom: prevYm + '-01',
        prevDateTo: prevYm + '-' + pad2(daysInMonth(prevYm)),
        focusYm: ym,
        isSingleMonth: true,
        trendMonths: 6,
        daysCount: Math.max(1, elapsed)
      };
    }

    // Default: this_month
    const dateFrom = curYm + '-01';
    const dateTo = curYm + '-' + pad2(daysInMonth(curYm));
    const prevYm = shiftMonth(curYm, -1);
    return {
      preset: 'this_month',
      slug: curYm,
      label: formatMonthLabel(curYm),
      dateFrom,
      dateTo,
      prevDateFrom: prevYm + '-01',
      prevDateTo: prevYm + '-' + pad2(daysInMonth(prevYm)),
      focusYm: curYm,
      isSingleMonth: true,
      trendMonths: 6,
      daysCount: Math.max(1, Number(today.slice(8, 10)))
    };
  }

  function computeCategoryBreakdown(transactions, categories, spec, catMap) {
    if (spec.isSingleMonth) {
      return App.calc.computeCategoryReport(transactions, categories, spec.focusYm).rows;
    }

    const curTotals = {};
    const prevTotals = {};
    let curTotalExp = 0;

    (transactions || []).forEach((tx) => {
      if (!tx || tx.deletedAt || tx.type !== 'expense') return;
      if (tx.date >= spec.dateFrom && tx.date <= spec.dateTo) {
        App.calc.getTxCategoryBreakdown(tx).forEach((p) => {
          curTotals[p.categoryId] = round2((curTotals[p.categoryId] || 0) + p.amount);
          curTotalExp = round2(curTotalExp + p.amount);
        });
      } else if (tx.date >= spec.prevDateFrom && tx.date <= spec.prevDateTo) {
        App.calc.getTxCategoryBreakdown(tx).forEach((p) => {
          prevTotals[p.categoryId] = round2((prevTotals[p.categoryId] || 0) + p.amount);
        });
      }
    });

    return Object.keys(curTotals)
      .map((catId) => {
        const cat = catMap[catId] || { id: catId, name: 'Uncategorized', color: '#50524E', short: '??' };
        const amount = curTotals[catId] || 0;
        const prevAmount = prevTotals[catId] || 0;
        const share = curTotalExp > 0 ? Math.round((amount / curTotalExp) * 1000) / 10 : 0;
        const delta = round2(amount - prevAmount);
        const deltaPct = prevAmount > 0 ? Math.round(((amount - prevAmount) / prevAmount) * 100) : null;
        return { category: cat, amount, prevAmount, share, delta, deltaPct };
      })
      .sort((a, b) => b.amount - a.amount);
  }

  function computeTopPayees(periodTx, totalExpense) {
    const map = {};
    periodTx.forEach((tx) => {
      if (tx.type !== 'expense') return;
      const rawName = (tx.merchant || '').trim();
      const key = rawName ? rawName.toLowerCase() : '__none__';
      if (!map[key]) {
        map[key] = { name: rawName || '(No Payee)', rawName, count: 0, total: 0 };
      }
      map[key].count++;
      map[key].total = round2(map[key].total + (Number(tx.amount) || 0));
    });

    return Object.values(map)
      .sort((a, b) => b.total - a.total)
      .slice(0, 10)
      .map((p) => ({
        ...p,
        share: totalExpense > 0 ? Math.round((p.total / totalExpense) * 1000) / 10 : 0
      }));
  }

  function computeAccountActivity(periodTx, accounts) {
    const map = {};
    (accounts || []).forEach((acc) => {
      map[acc.id] = {
        id: acc.id,
        name: acc.name,
        archived: Boolean(acc.archived),
        inflow: 0,
        outflow: 0,
        txCount: 0
      };
    });

    periodTx.forEach((tx) => {
      const amt = Number(tx.amount) || 0;
      const fee = Number(tx.fee) || 0;
      if ((tx.type === 'income' || tx.type === 'borrow') && map[tx.accountId]) {
        map[tx.accountId].inflow = round2(map[tx.accountId].inflow + amt);
        map[tx.accountId].txCount++;
      } else if ((tx.type === 'expense' || tx.type === 'lend') && map[tx.accountId]) {
        map[tx.accountId].outflow = round2(map[tx.accountId].outflow + amt);
        map[tx.accountId].txCount++;
      } else if (tx.type === 'transfer') {
        if (map[tx.accountId]) {
          map[tx.accountId].outflow = round2(map[tx.accountId].outflow + amt + fee);
          map[tx.accountId].txCount++;
        }
        if (tx.toAccountId && map[tx.toAccountId]) {
          map[tx.toAccountId].inflow = round2(map[tx.toAccountId].inflow + amt);
          map[tx.toAccountId].txCount++;
        }
      }
    });

    return Object.values(map)
      .filter((a) => !a.archived || a.txCount > 0)
      .map((a) => ({
        ...a,
        net: round2(a.inflow - a.outflow)
      }));
  }

  function computeTopTags(periodTx) {
    const map = {};
    periodTx.forEach((tx) => {
      const tags = Array.isArray(tx.tags) ? tx.tags : [];
      const amt = Number(tx.amount) || 0;
      tags.forEach((tag) => {
        const clean = (tag || '').trim();
        if (!clean) return;
        if (!map[clean]) {
          map[clean] = { tag: clean, count: 0, expense: 0, income: 0 };
        }
        map[clean].count++;
        if (tx.type === 'expense') map[clean].expense = round2(map[clean].expense + amt);
        else if (tx.type === 'income') map[clean].income = round2(map[clean].income + amt);
      });
    });

    return Object.values(map)
      .sort((a, b) => (b.expense - a.expense) || (b.count - a.count))
      .slice(0, 10);
  }

  function render(container) {
    const data = App.state.getData();
    const s = data.settings;
    const catMap = App.state.getCategoryMap();
    const accMap = App.state.getAccountMap();
    const spec = getPeriodSpec(selectedPreset, customYm);

    const periodTx = App.calc.filterTransactions(
      data.transactions,
      { dateFrom: spec.dateFrom, dateTo: spec.dateTo, sort: 'date_desc' },
      catMap,
      accMap
    );

    const summary = App.calc.summarizeTransactions(periodTx);
    const savingsRate = summary.income > 0
      ? Math.round(((summary.income - summary.expense) / summary.income) * 100)
      : null;
    const avgDailySpend = round2(summary.expense / spec.daysCount);

    const trendSeries = App.calc.computeMonthlySeries(data.transactions, spec.trendMonths, spec.focusYm);
    const overallLimit = (data.budgets && data.budgets.overall && Number(data.budgets.overall.limit)) || 0;
    const categoryRows = computeCategoryBreakdown(data.transactions, data.categories, spec, catMap);
    const topPayees = computeTopPayees(periodTx, summary.expense);
    const accountActivity = computeAccountActivity(periodTx, data.accounts);
    const topTags = computeTopTags(periodTx);

    const netClass = summary.net < -0.009 ? 'expense' : (summary.net > 0.009 ? 'income' : '');
    const rateClass = savingsRate === null ? '' : (savingsRate < 0 ? 'expense' : (savingsRate >= 20 ? 'income' : 'warning'));

    container.innerHTML = `
      <div class="stack-md">
        <div class="print-only-header">
          <div class="row-between">
            <div>
              <div class="bold">Personal Ledger — Financial Report</div>
              <div class="small">${escHtml(spec.label)} (${escHtml(formatDate(spec.dateFrom))} – ${escHtml(formatDate(spec.dateTo))})</div>
            </div>
            <div class="right small">
              <div>Currency: ${escHtml(s.currency || 'INR')}</div>
              <div>Generated: ${escHtml(new Date().toLocaleString())}</div>
            </div>
          </div>
        </div>

        <div class="report-head no-print">
          <div class="report-period">
            <label class="field-label" for="rep-preset">Period</label>
            <div class="report-period-row">
          <select class="select" id="rep-preset">
            <option value="this_month" ${selectedPreset === 'this_month' ? 'selected' : ''}>This month</option>
            <option value="last_month" ${selectedPreset === 'last_month' ? 'selected' : ''}>Last month</option>
            <option value="last_3" ${selectedPreset === 'last_3' ? 'selected' : ''}>Last 3 months</option>
            <option value="last_6" ${selectedPreset === 'last_6' ? 'selected' : ''}>Last 6 months</option>
            <option value="this_year" ${selectedPreset === 'this_year' ? 'selected' : ''}>This year</option>
            <option value="custom_month" ${selectedPreset === 'custom_month' ? 'selected' : ''}>Pick a month</option>
          </select>
          <input type="month" class="input ${selectedPreset === 'custom_month' ? '' : 'hidden'}" id="rep-custom-month" value="${escHtml(customYm)}" aria-label="Custom report month">
            </div>
            <span class="xs muted num">${escHtml(formatDate(spec.dateFrom))} – ${escHtml(formatDate(spec.dateTo))}</span>
          </div>
          <div class="report-actions">
            <button type="button" class="btn btn-sm" id="rep-export-csv">Export CSV</button>
            <button type="button" class="btn btn-primary btn-sm" id="rep-print">Save as PDF</button>
          </div>
        </div>

        <div class="kpi-strip">
          <div class="kpi-card">
            <span class="kpi-label">Income</span>
            <span class="kpi-value income num">${escHtml(formatMoney(summary.income, s))}</span>
            <span class="kpi-meta num">${escHtml(spec.label)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Spending</span>
            <span class="kpi-value expense num">${escHtml(formatMoney(summary.expense, s))}</span>
            <span class="kpi-meta num">${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Saved</span>
            <span class="kpi-value ${netClass} num">${summary.net > 0 ? '+' : ''}${escHtml(formatMoney(summary.net, s))}</span>
            <span class="kpi-meta">Income minus expense</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Savings rate</span>
            <span class="kpi-value ${rateClass} num">${savingsRate !== null ? savingsRate + '%' : '—'}</span>
            <span class="kpi-meta">${savingsRate !== null ? 'Of your income' : 'No income in this period'}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Average per day</span>
            <span class="kpi-value num">${escHtml(formatMoney(avgDailySpend, s))}</span>
            <span class="kpi-meta num">Across ${spec.daysCount} ${spec.daysCount === 1 ? 'day' : 'days'}</span>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Income vs spending</h2>
                <div class="card-subtitle">Last ${spec.trendMonths} months ending ${escHtml(formatMonthLabel(spec.focusYm))}</div>
              </div>
              <div class="row gap-2 xs">
                <span class="row gap-1"><span class="color-swatch swatch-income"></span>Income</span>
                <span class="row gap-1"><span class="color-swatch swatch-expense"></span>Expense</span>
              </div>
            </div>
            <div class="chart-box">
              <canvas class="chart-canvas" id="rep-cashflow-canvas"></canvas>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Daily spending</h2>
                <div class="card-subtitle">${escHtml(formatMonthLabel(spec.focusYm))}${overallLimit > 0 ? ' · Budget ' + escHtml(formatMoney(overallLimit, s)) : ''}</div>
              </div>
              <span class="xs muted">Line shows the running total, bars show each day</span>
            </div>
            <div class="chart-box">
              <canvas class="chart-canvas" id="rep-daily-canvas"></canvas>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">By category</h2>
              <div class="card-subtitle">Tap a category to see its entries</div>
            </div>
            <span class="small bold num">${escHtml(formatMoney(summary.expense, s))} total</span>
          </div>
          <div id="rep-category-bars">
            ${App.charts.renderCategoryBarsHtml(categoryRows, s, 'No expenses recorded for this period.')}
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Where you spend most</h2>
                <div class="card-subtitle">Top 10 payees in this period</div>
              </div>
            </div>
            ${topPayees.length === 0 ? `
              <div class="empty-state">No expense entries in this period.</div>
            ` : `
              <div class="table-wrap">
                <table class="table">
                  <thead>
                    <tr>
                      <th>Payee</th>
                      <th class="right">Entries</th>
                      <th class="right">Total</th>
                      <th class="right">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${topPayees.map((p) => `
                      <tr>
                        <td class="bold">${escHtml(p.name)}</td>
                        <td class="right num">${p.count}</td>
                        <td class="right num bold expense-text">${escHtml(formatMoney(p.total, s))}</td>
                        <td class="right num muted">${p.share}%</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>

          <div class="stack-md">
            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Accounts</h2>
                  <div class="card-subtitle">Money in, money out and the change in this period</div>
                </div>
              </div>
              ${accountActivity.length === 0 ? `
                <div class="empty-state">No account activity in this period.</div>
              ` : `
                <div class="table-wrap">
                  <table class="table">
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th class="right">In</th>
                        <th class="right">Out</th>
                        <th class="right">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${accountActivity.map((a) => `
                        <tr>
                          <td>
                            <div class="row wrap gap-1">
                              <span class="bold">${escHtml(a.name)}</span>
                              ${a.archived ? '<span class="tag">Archived</span>' : ''}
                            </div>
                          </td>
                          <td class="right num income-text">+${escHtml(formatMoney(a.inflow, s))}</td>
                          <td class="right num expense-text">-${escHtml(formatMoney(a.outflow, s))}</td>
                          <td class="right num bold ${a.net > 0 ? 'income-text' : (a.net < 0 ? 'expense-text' : '')}">${a.net > 0 ? '+' : ''}${escHtml(formatMoney(a.net, s))}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              `}
            </div>

            <div class="card">
              <div class="card-header">
                <div>
                  <h2 class="card-title">Tags</h2>
                  <div class="card-subtitle">Tap a tag to see its entries</div>
                </div>
              </div>
              ${topTags.length === 0 ? `
                <div class="empty-state">No tagged entries in this period.</div>
              ` : `
                <div class="table-wrap">
                  <table class="table">
                    <thead>
                      <tr>
                        <th>Tag</th>
                        <th class="right">Entries</th>
                        <th class="right">Expense</th>
                        <th class="right">Income</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${topTags.map((t) => `
                        <tr>
                          <td><button type="button" class="btn btn-xs" data-rep-tag="${escHtml(t.tag)}">#${escHtml(t.tag)}</button></td>
                          <td class="right num">${t.count}</td>
                          <td class="right num expense-text">${t.expense > 0 ? escHtml(formatMoney(t.expense, s)) : '—'}</td>
                          <td class="right num income-text">${t.income > 0 ? escHtml(formatMoney(t.income, s)) : '—'}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    // Wire period toolbar controls
    const presetEl = document.getElementById('rep-preset');
    const customMonthEl = document.getElementById('rep-custom-month');

    presetEl.addEventListener('change', () => {
      selectedPreset = presetEl.value;
      render(container);
    });

    customMonthEl.addEventListener('change', () => {
      if (customMonthEl.value) {
        customYm = customMonthEl.value;
        selectedPreset = 'custom_month';
        render(container);
      }
    });

    document.getElementById('rep-print').addEventListener('click', () => {
      App.backup.openA4ReportModal(selectedPreset, customYm);
    });

    document.getElementById('rep-export-csv').addEventListener('click', () => {
      if (periodTx.length === 0) {
        App.ui.toast('No transactions in this period to export.');
        return;
      }
      App.backup.exportTransactionsCSV(periodTx, data, 'ledger-report-' + spec.slug);
      App.ui.toast('Exported ' + periodTx.length + ' transactions to CSV.');
    });

    // Category drill-down
    container.querySelectorAll('#rep-category-bars .cat-bar-row[data-cat-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const catId = row.getAttribute('data-cat-id');
        if (!catId) return;
        if (spec.isSingleMonth) {
          App.ui.navigate('ledger', { categoryId: catId, month: spec.focusYm });
        } else {
          App.ui.navigate('ledger', {
            categoryId: catId,
            month: 'all',
            dateFrom: spec.dateFrom,
            dateTo: spec.dateTo
          });
        }
      });
    });

    // Tag drill-down
    container.querySelectorAll('[data-rep-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.getAttribute('data-rep-tag');
        if (!tag) return;
        if (spec.isSingleMonth) {
          App.ui.navigate('ledger', { tag, month: spec.focusYm });
        } else {
          App.ui.navigate('ledger', {
            tag,
            month: 'all',
            dateFrom: spec.dateFrom,
            dateTo: spec.dateTo
          });
        }
      });
    });

    // Draw charts and keep resize handler clean
    const drawAllCharts = () => {
      const cashCanvas = document.getElementById('rep-cashflow-canvas');
      const dailyCanvas = document.getElementById('rep-daily-canvas');
      if (!cashCanvas || !dailyCanvas || !document.body.contains(cashCanvas)) return;
      App.charts.drawCashflowBars(cashCanvas, trendSeries, formatShortMoney, s);
      App.charts.drawDailySpendChart(dailyCanvas, data.transactions, spec.focusYm, overallLimit, formatShortMoney, s);
    };

    global.requestAnimationFrame(drawAllCharts);

    if (activeResizeHandler) {
      global.removeEventListener('resize', activeResizeHandler);
    }
    let resizeTimer = null;
    activeResizeHandler = () => {
      const cashCanvas = document.getElementById('rep-cashflow-canvas');
      if (!cashCanvas || !document.body.contains(cashCanvas)) {
        global.removeEventListener('resize', activeResizeHandler);
        activeResizeHandler = null;
        return;
      }
      if (resizeTimer) global.clearTimeout(resizeTimer);
      resizeTimer = global.setTimeout(drawAllCharts, 120);
    };
    global.addEventListener('resize', activeResizeHandler);
  }

  App.views = App.views || {};
  App.views.reports = { render };
})(window);
