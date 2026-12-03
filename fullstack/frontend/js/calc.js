(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { monthKey, shiftMonth, daysInMonth, todayISO, pad2, round2 } = App.utils;

  // Safe recursive-descent arithmetic expression parser (no eval)
  function evaluateAmountExpr(raw) {
    if (raw === null || raw === undefined) return { ok: false, error: 'Enter an amount.' };
    const cleaned = String(raw).replace(/,/g, '').replace(/\s+/g, '');
    if (!cleaned) return { ok: false, error: 'Enter an amount.' };
    if (!/^[0-9+\-*/().]+$/.test(cleaned)) {
      return { ok: false, error: 'Use numbers or +, -, *, / only.' };
    }

    let pos = 0;

    function peek() {
      return cleaned[pos];
    }

    function parseNumber() {
      const start = pos;
      let dots = 0;
      while (pos < cleaned.length) {
        const ch = cleaned[pos];
        if (ch >= '0' && ch <= '9') {
          pos++;
        } else if (ch === '.') {
          dots++;
          if (dots > 1) throw new Error('Invalid decimal.');
          pos++;
        } else {
          break;
        }
      }
      if (pos === start || cleaned.slice(start, pos) === '.') {
        throw new Error('Invalid number.');
      }
      return parseFloat(cleaned.slice(start, pos));
    }

    function parseFactor() {
      if (peek() === '+') {
        pos++;
        return parseFactor();
      }
      if (peek() === '-') {
        pos++;
        return -parseFactor();
      }
      if (peek() === '(') {
        pos++;
        const val = parseExpr();
        if (peek() !== ')') throw new Error('Missing closing parenthesis.');
        pos++;
        return val;
      }
      return parseNumber();
    }

    function parseTerm() {
      let val = parseFactor();
      while (peek() === '*' || peek() === '/') {
        const op = cleaned[pos++];
        const right = parseFactor();
        if (op === '*') {
          val = val * right;
        } else {
          if (right === 0) throw new Error('Cannot divide by zero.');
          val = val / right;
        }
      }
      return val;
    }

    function parseExpr() {
      let val = parseTerm();
      while (peek() === '+' || peek() === '-') {
        const op = cleaned[pos++];
        const right = parseTerm();
        val = op === '+' ? val + right : val - right;
      }
      return val;
    }

    try {
      const result = parseExpr();
      if (pos !== cleaned.length || !Number.isFinite(result)) {
        return { ok: false, error: 'Invalid expression.' };
      }
      const rounded = round2(result);
      if (rounded <= 0) {
        return { ok: false, error: 'Amount must be greater than 0.' };
      }
      return { ok: true, value: rounded };
    } catch (err) {
      return { ok: false, error: err.message || 'Invalid expression.' };
    }
  }

  function getTxCategoryBreakdown(tx) {
    if (!tx) return [];
    if (tx.type === 'transfer' || tx.type === 'lend' || tx.type === 'borrow') return [];
    if (Array.isArray(tx.splits) && tx.splits.length > 0) {
      return tx.splits.map((s) => ({
        categoryId: s.categoryId || tx.categoryId,
        amount: Number(s.amount) || 0
      }));
    }
    return [{ categoryId: tx.categoryId, amount: Number(tx.amount) || 0 }];
  }

  function computeAccountBalances(accounts, transactions) {
    const map = {};
    (accounts || []).forEach((acc) => {
      map[acc.id] = {
        ...acc,
        balance: Number(acc.openingBalance) || 0,
        inflow: 0,
        outflow: 0
      };
    });

    (transactions || []).forEach((tx) => {
      if (!tx || tx.deletedAt) return;
      const amt = Number(tx.amount) || 0;
      const fee = Number(tx.fee) || 0;
      if (tx.type === 'income' || tx.type === 'borrow') {
        if (map[tx.accountId]) {
          map[tx.accountId].balance = round2(map[tx.accountId].balance + amt);
          map[tx.accountId].inflow = round2(map[tx.accountId].inflow + amt);
        }
      } else if (tx.type === 'expense' || tx.type === 'lend') {
        if (map[tx.accountId]) {
          map[tx.accountId].balance = round2(map[tx.accountId].balance - amt);
          map[tx.accountId].outflow = round2(map[tx.accountId].outflow + amt);
        }
      } else if (tx.type === 'transfer') {
        if (map[tx.accountId]) {
          map[tx.accountId].balance = round2(map[tx.accountId].balance - amt - fee);
          map[tx.accountId].outflow = round2(map[tx.accountId].outflow + amt + fee);
        }
        if (tx.toAccountId && map[tx.toAccountId]) {
          map[tx.toAccountId].balance = round2(map[tx.toAccountId].balance + amt);
          map[tx.toAccountId].inflow = round2(map[tx.toAccountId].inflow + amt);
        }
      }
    });

    return (accounts || []).map((acc) => map[acc.id]);
  }

  function filterTransactions(transactions, filters, categoriesMap, accountsMap) {
    const f = filters || {};
    const q = (f.search || '').trim().toLowerCase();

    const filtered = (transactions || []).filter((tx) => {
      if (!tx || tx.deletedAt) return false;
      if (f.month && f.month !== 'all' && monthKey(tx.date) !== f.month) return false;
      if (f.dateFrom && tx.date < f.dateFrom) return false;
      if (f.dateTo && tx.date > f.dateTo) return false;
      if (f.type && f.type !== 'all' && tx.type !== f.type) return false;
      if (f.accountId && f.accountId !== 'all') {
        if (tx.accountId !== f.accountId && tx.toAccountId !== f.accountId) return false;
      }
      if (f.categoryId && f.categoryId !== 'all') {
        const parts = getTxCategoryBreakdown(tx);
        if (!parts.some((p) => p.categoryId === f.categoryId)) return false;
      }
      if (f.tag && f.tag !== 'all') {
        const tags = Array.isArray(tx.tags) ? tx.tags : [];
        if (!tags.includes(f.tag)) return false;
      }
      if (f.minAmount !== '' && f.minAmount !== undefined && f.minAmount !== null) {
        if (Number(tx.amount) < Number(f.minAmount)) return false;
      }
      if (f.maxAmount !== '' && f.maxAmount !== undefined && f.maxAmount !== null) {
        if (Number(tx.amount) > Number(f.maxAmount)) return false;
      }
      if (q) {
        const catNames = getTxCategoryBreakdown(tx)
          .map((p) => (categoriesMap && categoriesMap[p.categoryId] ? categoriesMap[p.categoryId].name : ''))
          .join(' ');
        const accName = accountsMap && accountsMap[tx.accountId] ? accountsMap[tx.accountId].name : '';
        const toAccName = accountsMap && accountsMap[tx.toAccountId] ? accountsMap[tx.toAccountId].name : '';
        const hay = [
          tx.merchant || '',
          tx.notes || '',
          (tx.tags || []).join(' '),
          catNames,
          accName,
          toAccName,
          String(tx.amount),
          tx.date
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sortMode = f.sort || 'date_desc';
    filtered.sort((a, b) => {
      if (sortMode === 'date_asc') {
        return (a.date + (a.time || '00:00')).localeCompare(b.date + (b.time || '00:00'));
      }
      if (sortMode === 'amount_desc') {
        return Number(b.amount) - Number(a.amount);
      }
      if (sortMode === 'amount_asc') {
        return Number(a.amount) - Number(b.amount);
      }
      // date_desc
      const cmp = (b.date + (b.time || '00:00')).localeCompare(a.date + (a.time || '00:00'));
      if (cmp !== 0) return cmp;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

    return filtered;
  }

  function summarizeTransactions(txList) {
    let count = 0;
    let income = 0;
    let expense = 0;
    let transfer = 0;
    let lend = 0;
    let borrow = 0;
    (txList || []).forEach((tx) => {
      if (!tx || tx.deletedAt) return;
      count++;
      const amt = Number(tx.amount) || 0;
      if (tx.type === 'income') income += amt;
      else if (tx.type === 'expense') expense += amt;
      else if (tx.type === 'lend') lend += amt;
      else if (tx.type === 'borrow') borrow += amt;
      else if (tx.type === 'transfer') {
        transfer += amt;
        if (tx.fee) expense += Number(tx.fee) || 0;
      }
    });
    income = round2(income);
    expense = round2(expense);
    transfer = round2(transfer);
    lend = round2(lend);
    borrow = round2(borrow);
    return {
      count,
      income,
      expense,
      transfer,
      lend,
      borrow,
      net: round2(income - expense)
    };
  }

  function computeCategorySpendForMonth(transactions, ym) {
    const totals = {};
    let totalExpense = 0;
    let fees = 0;
    (transactions || []).forEach((tx) => {
      if (!tx || tx.deletedAt || monthKey(tx.date) !== ym) return;
      if (tx.type === 'expense') {
        getTxCategoryBreakdown(tx).forEach((p) => {
          totals[p.categoryId] = round2((totals[p.categoryId] || 0) + p.amount);
          totalExpense = round2(totalExpense + p.amount);
        });
      } else if (tx.type === 'transfer' && Number(tx.fee) > 0) {
        // Transfer fees are real spending (matches summarizeTransactions) but
        // have no category, so they count toward the total only.
        fees = round2(fees + Number(tx.fee));
        totalExpense = round2(totalExpense + Number(tx.fee));
      }
    });
    return { totals, totalExpense, fees };
  }

  function computeBudgetsStatus(budgets, transactions, ym) {
    const { totals, totalExpense } = computeCategorySpendForMonth(transactions, ym);
    const prevYm = shiftMonth(ym, -1);
    const prevSpend = computeCategorySpendForMonth(transactions, prevYm);

    const today = todayISO();
    const curYm = today.slice(0, 7);
    const totalDays = daysInMonth(ym);
    let daysRemaining = totalDays;
    if (ym === curYm) {
      const dayOfMonth = Number(today.slice(8, 10));
      daysRemaining = Math.max(1, totalDays - dayOfMonth + 1);
    } else if (ym < curYm) {
      daysRemaining = 0;
    }

    const overallObj = budgets && budgets.overall ? budgets.overall : { limit: 0, rollover: false };
    let overallEffective = Number(overallObj.limit) || 0;
    let overallRolloverAdd = 0;
    if (overallObj.rollover && overallEffective > 0) {
      overallRolloverAdd = Math.max(0, round2(overallEffective - prevSpend.totalExpense));
      overallEffective = round2(overallEffective + overallRolloverAdd);
    }

    const items = Object.entries((budgets && budgets.categories) || {})
      .map(([catId, cfg]) => {
        const baseLimit = Number(cfg && cfg.limit) || 0;
        if (baseLimit <= 0) return null;
        const rolloverAdd = cfg.rollover ? Math.max(0, round2(baseLimit - (prevSpend.totals[catId] || 0))) : 0;
        const effectiveLimit = round2(baseLimit + rolloverAdd);
        const spent = totals[catId] || 0;
        const remaining = round2(effectiveLimit - spent);
        const pct = effectiveLimit > 0 ? Math.round((spent / effectiveLimit) * 100) : 0;
        const status = pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok';
        const dailyPace = daysRemaining > 0 && remaining > 0 ? round2(remaining / daysRemaining) : 0;
        return {
          categoryId: catId,
          baseLimit,
          rollover: Boolean(cfg.rollover),
          rolloverAdd,
          effectiveLimit,
          spent,
          remaining,
          pct,
          status,
          dailyPace
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.pct - a.pct);

    const overallRemaining = round2(overallEffective - totalExpense);
    const overallPct = overallEffective > 0 ? Math.round((totalExpense / overallEffective) * 100) : 0;
    const overallStatus = overallPct >= 100 ? 'over' : overallPct >= 80 ? 'warn' : 'ok';
    const overallDailyPace = daysRemaining > 0 && overallRemaining > 0 ? round2(overallRemaining / daysRemaining) : 0;

    return {
      ym,
      daysRemaining,
      overall: {
        baseLimit: Number(overallObj.limit) || 0,
        rollover: Boolean(overallObj.rollover),
        rolloverAdd: overallRolloverAdd,
        effectiveLimit: overallEffective,
        spent: totalExpense,
        remaining: overallRemaining,
        pct: overallPct,
        status: overallStatus,
        dailyPace: overallDailyPace
      },
      items
    };
  }

  // `anchorDay` is the day-of-month the rule was originally set for. Without it,
  // clamping (e.g. Jan 31 -> Feb 28) would permanently shift the rule to the 28th.
  function advanceDate(dateStr, frequency, anchorDay) {
    const parts = dateStr.split('-').map(Number);
    const anchor = Number(anchorDay) >= 1 && Number(anchorDay) <= 31 ? Math.floor(Number(anchorDay)) : parts[2];
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (frequency === 'daily') {
      d.setDate(d.getDate() + 1);
    } else if (frequency === 'weekly') {
      d.setDate(d.getDate() + 7);
    } else if (frequency === 'biweekly') {
      d.setDate(d.getDate() + 14);
    } else if (frequency === 'quarterly') {
      const targetDay = anchor;
      d.setDate(1);
      d.setMonth(d.getMonth() + 3);
      const maxD = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(targetDay, maxD));
    } else if (frequency === 'yearly') {
      const targetDay = anchor;
      d.setDate(1);
      d.setFullYear(d.getFullYear() + 1);
      const maxD = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(targetDay, maxD));
    } else {
      // monthly default
      const targetDay = anchor;
      d.setDate(1);
      d.setMonth(d.getMonth() + 1);
      const maxD = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(targetDay, maxD));
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isRuleActive(rule) {
    if (!rule || rule.paused || !rule.nextDueDate) return false;
    if (rule.endDate && rule.nextDueDate > rule.endDate) return false;
    return true;
  }

  function isRuleDue(rule, upToDate) {
    const today = upToDate || todayISO();
    return isRuleActive(rule) && rule.nextDueDate <= today;
  }

  function getDueOccurrences(rule, upToDate) {
    if (!isRuleActive(rule)) return [];
    const limitDate = upToDate || todayISO();
    const dates = [];
    let cursor = rule.nextDueDate;
    let guard = 0;
    // Safety cap only; callers advance nextDueDate from the last processed date,
    // so any remainder is picked up on the next run.
    while (cursor <= limitDate && guard < 500) {
      if (rule.endDate && cursor > rule.endDate) break;
      dates.push(cursor);
      cursor = advanceDate(cursor, rule.frequency || 'monthly', rule.anchorDay);
      guard++;
    }
    return dates;
  }

  function computeMonthlySeries(transactions, count, endYm) {
    const n = count || 6;
    const end = endYm || todayISO().slice(0, 7);
    const series = [];
    const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = n - 1; i >= 0; i--) {
      const ym = shiftMonth(end, -i);
      const monthTx = (transactions || []).filter((tx) => !tx.deletedAt && monthKey(tx.date) === ym);
      const sum = summarizeTransactions(monthTx);
      const mIdx = Number(ym.slice(5, 7)) - 1;
      series.push({
        ym,
        label: monthsShort[mIdx] + ' ' + ym.slice(2, 4),
        income: sum.income,
        expense: sum.expense,
        net: sum.net,
        savingsRate: sum.income > 0 ? Math.round(((sum.income - sum.expense) / sum.income) * 100) : 0
      });
    }
    return series;
  }

  function computeCategoryReport(transactions, categories, ym) {
    const prevYm = shiftMonth(ym, -1);
    const cur = computeCategorySpendForMonth(transactions, ym);
    const prev = computeCategorySpendForMonth(transactions, prevYm);
    const catMap = {};
    (categories || []).forEach((c) => { catMap[c.id] = c; });

    const rows = Object.keys(cur.totals)
      .map((catId) => {
        const cat = catMap[catId] || { id: catId, name: 'Uncategorized', color: '#50524E', short: '??' };
        const amount = cur.totals[catId] || 0;
        const prevAmount = prev.totals[catId] || 0;
        const share = cur.totalExpense > 0 ? Math.round((amount / cur.totalExpense) * 1000) / 10 : 0;
        const delta = round2(amount - prevAmount);
        const deltaPct = prevAmount > 0 ? Math.round(((amount - prevAmount) / prevAmount) * 100) : null;
        return { category: cat, amount, prevAmount, share, delta, deltaPct };
      })
      .sort((a, b) => b.amount - a.amount);

    if (cur.fees > 0 || prev.fees > 0) {
      const feeCat = { id: '__fees', name: 'Transfer fees', color: '#50524E', short: 'FE' };
      const share = cur.totalExpense > 0 ? Math.round((cur.fees / cur.totalExpense) * 1000) / 10 : 0;
      const delta = round2(cur.fees - prev.fees);
      const deltaPct = prev.fees > 0 ? Math.round(((cur.fees - prev.fees) / prev.fees) * 100) : null;
      if (cur.fees > 0) rows.push({ category: feeCat, amount: cur.fees, prevAmount: prev.fees, share, delta, deltaPct });
    }

    return { ym, prevYm, totalExpense: cur.totalExpense, prevTotalExpense: prev.totalExpense, rows };
  }

  App.calc = {
    evaluateAmountExpr,
    getTxCategoryBreakdown,
    computeAccountBalances,
    filterTransactions,
    summarizeTransactions,
    computeCategorySpendForMonth,
    computeBudgetsStatus,
    advanceDate,
    isRuleActive,
    isRuleDue,
    getDueOccurrences,
    computeMonthlySeries,
    computeCategoryReport
  };
})(window);
