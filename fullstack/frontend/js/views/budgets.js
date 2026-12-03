(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const {
    todayISO,
    shiftMonth,
    formatMonthLabel,
    escHtml,
    formatMoney,
    round2
  } = App.utils;

  let selectedMonth = todayISO().slice(0, 7);
  let editingOverall = false;

  function renderMonthToolbar() {
    const curYm = todayISO().slice(0, 7);
    return `
      <div class="page-toolbar">
        <div class="month-stepper" role="group" aria-label="Month">
          <button type="button" class="month-stepper-btn" id="bud-prev-month" aria-label="Previous month">‹</button>
          <span class="month-stepper-label" id="bud-month-label">${escHtml(formatMonthLabel(selectedMonth))}</span>
          <button type="button" class="month-stepper-btn" id="bud-next-month" aria-label="Next month">›</button>
        </div>
        ${selectedMonth !== curYm ? '<button type="button" class="btn btn-ghost btn-sm" id="bud-cur-month">Back to this month</button>' : ''}
        <button type="button" class="btn btn-primary btn-sm page-toolbar-main" id="bud-open-add-cat">+ Budget for a category</button>
      </div>
    `;
  }

  function renderOverallCard(data, budgetStatus) {
    const s = data.settings;
    const ov = budgetStatus.overall;
    const hasLimit = ov.effectiveLimit > 0;
    const showForm = !hasLimit || editingOverall;

    const fillCls = ov.status === 'over' ? 'over' : ov.status === 'warn' ? 'warn' : '';
    const tagCls = ov.status === 'over' ? 'tag-expense' : ov.status === 'warn' ? 'tag-warning' : 'tag-ok';
    const remCls = ov.remaining < 0 ? 'expense-text' : 'income-text';

    let statsHtml = '';
    if (hasLimit) {
      const rolloverTag = ov.rolloverAdd > 0
        ? `<span class="tag tag-ok num">+${escHtml(formatMoney(ov.rolloverAdd, s))} rollover</span>`
        : ov.rollover
          ? '<span class="tag">Rollover on</span>'
          : '';

      statsHtml = `
        <div class="stack-sm">
          <div class="row-between wrap">
            <div class="row gap-2 wrap">
              <span class="small bold num">${escHtml(formatMoney(ov.spent, s))} spent</span>
              <span class="small secondary num">of ${escHtml(formatMoney(ov.effectiveLimit, s))}</span>
              ${rolloverTag}
            </div>
            <span class="tag ${tagCls} num">${ov.pct}%</span>
          </div>

          <div class="progress-track">
            <div class="progress-fill ${fillCls}" style="width:${Math.min(100, ov.pct)}%"></div>
          </div>

          <div class="budget-figures">
            <div class="budget-figure">
              <div class="kpi-label">${ov.remaining < 0 ? 'Over by' : 'Left to spend'}</div>
              <div class="kpi-value num ${ov.remaining < 0 ? 'expense' : 'income'}">${escHtml(formatMoney(Math.abs(ov.remaining), s))}</div>
            </div>
            <div class="budget-figure">
              <div class="kpi-label">Safe to spend per day</div>
              <div class="kpi-value num ${ov.remaining <= 0 ? 'expense' : ''}">${budgetStatus.daysRemaining > 0 ? escHtml(formatMoney(ov.dailyPace, s)) : '—'}</div>
              <div class="kpi-meta">${budgetStatus.daysRemaining > 0 ? budgetStatus.daysRemaining + ' days left' : 'Month ended'}</div>
            </div>
          </div>
        </div>
      `;
    } else {
      statsHtml = `
        <div class="small secondary">
          Set one limit for the whole month. You will see how much is left and what you can safely spend each day.
        </div>
      `;
    }

    const formHtml = showForm ? `
      <form id="bud-overall-form" class="stack-sm ${hasLimit ? 'mt-2' : ''}">
        ${hasLimit ? '<hr class="section-divider">' : ''}
        <div class="form-grid">
          <div class="field">
            <label class="field-label" for="bud-overall-limit">Monthly limit</label>
            <input type="number" inputmode="decimal" step="0.01" min="0" class="input num" id="bud-overall-limit" placeholder="e.g. 35000" value="${ov.baseLimit > 0 ? escHtml(ov.baseLimit) : ''}" required>
          </div>
          <div class="field">
            <label class="field-label" for="bud-overall-rollover">Unused budget</label>
            <label class="row gap-2 small">
              <input type="checkbox" class="checkbox-input" id="bud-overall-rollover" ${ov.rollover ? 'checked' : ''}>
              <span>Carry what is left into next month</span>
            </label>
          </div>
        </div>
        <div class="row wrap gap-2">
          <button type="submit" class="btn btn-primary btn-sm">Save limit</button>
          ${hasLimit ? '<button type="button" class="btn btn-sm" id="bud-overall-cancel">Cancel</button>' : ''}
          ${hasLimit ? '<button type="button" class="btn btn-sm btn-danger-outline" id="bud-overall-clear">Remove limit</button>' : ''}
        </div>
      </form>
    ` : '';

    return `
      <section class="card stack-sm">
        <div class="card-header">
          <div>
            <h2 class="card-title">Monthly budget</h2>
            <div class="card-subtitle">${escHtml(formatMonthLabel(selectedMonth))} · <span class="${remCls} num">${hasLimit ? (ov.remaining >= 0 ? escHtml(formatMoney(ov.remaining, s)) + ' left' : 'Over by ' + escHtml(formatMoney(Math.abs(ov.remaining), s))) : 'No limit set'}</span></div>
          </div>
          ${hasLimit && !editingOverall ? '<button type="button" class="btn btn-sm" id="bud-overall-edit">Change limit</button>' : ''}
        </div>
        ${statsHtml}
        ${formHtml}
      </section>
    `;
  }

  function renderCategoryBudgetsCard(data, budgetStatus, catMap) {
    const s = data.settings;
    const items = budgetStatus.items || [];
    const totalAllocated = round2(items.reduce((acc, it) => acc + it.effectiveLimit, 0));
    const totalBudgetedSpent = round2(items.reduce((acc, it) => acc + it.spent, 0));

    let listHtml = '';
    if (items.length === 0) {
      listHtml = `
        <div class="empty-state">
          No category limits yet. Use "+ Budget for a category" to cap groceries, dining, fuel and more.
        </div>
      `;
    } else {
      listHtml = `
        <div class="stack-sm">
          ${items.map((item) => {
            const cat = catMap[item.categoryId] || { id: item.categoryId, name: 'Uncategorized', color: '#50524E' };
            const fillCls = item.status === 'over' ? 'over' : item.status === 'warn' ? 'warn' : '';
            const tagCls = item.status === 'over' ? 'tag-expense' : item.status === 'warn' ? 'tag-warning' : 'tag-ok';
            const rolloverBadge = item.rollover
              ? (item.rolloverAdd > 0
                  ? `<span class="tag tag-ok num">+${escHtml(formatMoney(item.rolloverAdd, s))} carried</span>`
                  : '<span class="tag">Rollover</span>')
              : '';
            const remText = item.remaining >= 0
              ? `${formatMoney(item.remaining, s)} left`
              : `Over by ${formatMoney(Math.abs(item.remaining), s)}`;
            const remCls = item.remaining < 0 ? 'expense-text' : 'secondary';
            const pacePart = budgetStatus.daysRemaining > 0 && item.remaining > 0
              ? ` · ${formatMoney(item.dailyPace, s)}/day`
              : '';

            return `
              <div class="cat-bar-row bud-cat-row" data-cat-id="${escHtml(item.categoryId)}" title="Show ${escHtml(cat.name)} entries">
                <div class="bud-row-top">
                  <span class="row gap-1 bud-row-name">
                    <span class="color-swatch" style="background:${escHtml(cat.color)}"></span>
                    <span class="small bold">${escHtml(cat.name)}</span>
                    ${rolloverBadge}
                  </span>
                  <span class="small num bud-row-amt"><strong>${escHtml(formatMoney(item.spent, s))}</strong><span class="muted"> / ${escHtml(formatMoney(item.effectiveLimit, s))}</span></span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${fillCls}" style="width:${Math.min(100, item.pct)}%"></div>
                </div>
                <div class="bud-row-foot">
                  <span class="xs ${remCls} num">${escHtml(remText + pacePart)} <span class="tag ${tagCls} num">${item.pct}%</span></span>
                  <span class="row gap-1">
                    <button type="button" class="btn btn-xs bud-edit-cat" data-cat-id="${escHtml(item.categoryId)}">Edit</button>
                    <button type="button" class="btn btn-xs btn-danger-outline bud-rm-cat" data-cat-id="${escHtml(item.categoryId)}">Remove</button>
                  </span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    return `
      <section class="card stack-sm">
        <div class="card-header">
          <div>
            <h2 class="card-title">By category</h2>
            <div class="card-subtitle">
              ${items.length > 0
                ? `<span class="num">${items.length}</span> active · <span class="num">${escHtml(formatMoney(totalBudgetedSpent, s))}</span> spent of <span class="num">${escHtml(formatMoney(totalAllocated, s))}</span>`
                : 'Spending caps for individual categories'}
            </div>
          </div>
        </div>
        ${listHtml}
      </section>
    `;
  }

  function renderUnbudgetedCard(data, catMap) {
    const s = data.settings;
    const { totals } = App.calc.computeCategorySpendForMonth(data.transactions, selectedMonth);
    const budgetedCats = (data.budgets && data.budgets.categories) || {};

    const unbudgeted = Object.entries(totals)
      .filter(([catId, amt]) => amt > 0 && !(budgetedCats[catId] && Number(budgetedCats[catId].limit) > 0))
      .map(([catId, amt]) => ({
        category: catMap[catId] || { id: catId, name: 'Uncategorized', color: '#50524E' },
        spent: amt
      }))
      .sort((a, b) => b.spent - a.spent);

    let bodyHtml = '';
    if (unbudgeted.length === 0) {
      bodyHtml = '<div class="empty-state">Everything you spent on in ' + escHtml(formatMonthLabel(selectedMonth)) + ' has a limit.</div>';
    } else {
      bodyHtml = `
        <div>
          ${unbudgeted.map((u) => `
            <div class="diag-row">
              <div class="row gap-2 cat-bar-row bud-unbud-drill" data-cat-id="${escHtml(u.category.id)}" title="View ${escHtml(u.category.name)} transactions">
                <span class="color-swatch" style="background:${escHtml(u.category.color)}"></span>
                <span class="small bold">${escHtml(u.category.name)}</span>
              </div>
              <div class="row gap-2">
                <span class="small bold expense-text num">${escHtml(formatMoney(u.spent, s))}</span>
                <button type="button" class="btn btn-sm bud-quick-set" data-cat-id="${escHtml(u.category.id)}" data-spent="${escHtml(u.spent)}">Set limit</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }

    return `
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Spending without a limit</h2>
            <div class="card-subtitle">Categories you spent on in ${escHtml(formatMonthLabel(selectedMonth))} with no cap</div>
          </div>
          <span class="tag num">${unbudgeted.length}</span>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function openCategoryBudgetModal(presetCatId, suggestedLimit) {
    const data = App.state.getData();
    const catMap = App.state.getCategoryMap();
    const existingCfg = presetCatId && data.budgets && data.budgets.categories ? data.budgets.categories[presetCatId] : null;
    const activeExpCats = (data.categories || []).filter((c) => !c.archived && c.type === 'expense');

    if (presetCatId && catMap[presetCatId] && !activeExpCats.some((c) => c.id === presetCatId)) {
      activeExpCats.push(catMap[presetCatId]);
    }
    if (activeExpCats.length === 0) {
      App.ui.toast('No expense categories available.');
      return;
    }

    const chosenCatId = presetCatId || activeExpCats[0].id;
    const limitVal = existingCfg && Number(existingCfg.limit) > 0
      ? existingCfg.limit
      : (suggestedLimit > 0 ? Math.ceil(suggestedLimit / 100) * 100 : '');
    const rolloverVal = existingCfg ? Boolean(existingCfg.rollover) : false;

    const catOptions = activeExpCats.map((c) => (
      `<option value="${escHtml(c.id)}" ${c.id === chosenCatId ? 'selected' : ''}>${escHtml(c.name)}</option>`
    )).join('');

    App.ui.openModal({
      title: existingCfg ? 'Edit Category Budget' : 'Set Category Budget',
      bodyHtml: `
        <form id="bud-modal-form" class="stack-sm">
          <div class="field">
            <label class="field-label" for="bud-modal-cat">Expense Category</label>
            <select class="select" id="bud-modal-cat">${catOptions}</select>
          </div>
          <div class="field">
            <label class="field-label" for="bud-modal-limit">Monthly Limit</label>
            <input type="number" inputmode="decimal" step="0.01" min="0" class="input num" id="bud-modal-limit" value="${escHtml(limitVal)}" placeholder="0.00" required>
            <div class="field-hint">Enter 0 to remove this category budget.</div>
          </div>
          <label class="row gap-2 small">
            <input type="checkbox" class="checkbox-input" id="bud-modal-rollover" ${rolloverVal ? 'checked' : ''}>
            <span>Rollover unused previous-month balance</span>
          </label>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="bud-modal-cancel">Cancel</button>
        <button type="submit" form="bud-modal-form" class="btn btn-primary">Save Budget</button>
      `,
      onMount: () => {
        const catSel = document.getElementById('bud-modal-cat');
        const limInp = document.getElementById('bud-modal-limit');
        const rollInp = document.getElementById('bud-modal-rollover');

        catSel.addEventListener('change', () => {
          const cfg = data.budgets && data.budgets.categories ? data.budgets.categories[catSel.value] : null;
          limInp.value = cfg && cfg.limit > 0 ? String(cfg.limit) : '';
          rollInp.checked = Boolean(cfg && cfg.rollover);
        });

        document.getElementById('bud-modal-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('bud-modal-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const cid = catSel.value;
          const lim = Number(limInp.value);
          if (!Number.isFinite(lim) || lim < 0) {
            App.ui.toast('Enter a valid limit.');
            return;
          }
          await App.state.saveCategoryBudget(cid, lim, rollInp.checked);
          App.ui.closeModal();
          const cName = catMap[cid] ? catMap[cid].name : 'Category';
          App.ui.toast(lim > 0 ? `Saved budget for ${cName}.` : `Removed budget for ${cName}.`);
        });
        global.setTimeout(() => limInp.focus(), 20);
      }
    });
  }

  function render(container) {
    const data = App.state.getData();
    const catMap = App.state.getCategoryMap();
    const budgetStatus = App.calc.computeBudgetsStatus(data.budgets, data.transactions, selectedMonth);

    container.innerHTML = `
      <div class="stack-md">
        ${renderMonthToolbar()}
        ${renderOverallCard(data, budgetStatus)}
        ${renderCategoryBudgetsCard(data, budgetStatus, catMap)}
        ${renderUnbudgetedCard(data, catMap)}
      </div>
    `;

    // Month switcher
    document.getElementById('bud-prev-month').addEventListener('click', () => {
      selectedMonth = shiftMonth(selectedMonth, -1);
      render(container);
    });
    document.getElementById('bud-next-month').addEventListener('click', () => {
      selectedMonth = shiftMonth(selectedMonth, 1);
      render(container);
    });
    const curBtn = document.getElementById('bud-cur-month');
    if (curBtn) {
      curBtn.addEventListener('click', () => {
        selectedMonth = todayISO().slice(0, 7);
        render(container);
      });
    }

    document.getElementById('bud-open-add-cat').addEventListener('click', () => openCategoryBudgetModal('', 0));

    // Overall budget handlers
    const editOverallBtn = document.getElementById('bud-overall-edit');
    if (editOverallBtn) {
      editOverallBtn.addEventListener('click', () => {
        editingOverall = true;
        render(container);
        const inp = document.getElementById('bud-overall-limit');
        if (inp) inp.focus();
      });
    }

    const cancelOverallBtn = document.getElementById('bud-overall-cancel');
    if (cancelOverallBtn) {
      cancelOverallBtn.addEventListener('click', () => {
        editingOverall = false;
        render(container);
      });
    }

    const clearOverallBtn = document.getElementById('bud-overall-clear');
    if (clearOverallBtn) {
      clearOverallBtn.addEventListener('click', async () => {
        editingOverall = false;
        await App.state.saveOverallBudget(0, false);
        App.ui.toast('Overall monthly budget cleared.');
      });
    }

    const overallForm = document.getElementById('bud-overall-form');
    if (overallForm) {
      overallForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const lim = Number(document.getElementById('bud-overall-limit').value);
        const roll = document.getElementById('bud-overall-rollover').checked;
        if (!Number.isFinite(lim) || lim < 0) {
          App.ui.toast('Enter a valid non-negative amount.');
          return;
        }
        editingOverall = false;
        await App.state.saveOverallBudget(lim, roll);
        App.ui.toast(lim > 0 ? 'Overall monthly budget saved.' : 'Overall monthly budget cleared.');
      });
    }

    // Category budget rows: drill down, edit, remove
    container.querySelectorAll('.bud-cat-row').forEach((row) => {
      row.addEventListener('click', () => {
        const catId = row.getAttribute('data-cat-id');
        App.ui.navigate('ledger', { categoryId: catId, month: selectedMonth, type: 'expense' });
      });
    });

    container.querySelectorAll('.bud-edit-cat').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const catId = btn.getAttribute('data-cat-id');
        openCategoryBudgetModal(catId, 0);
      });
    });

    container.querySelectorAll('.bud-rm-cat').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const catId = btn.getAttribute('data-cat-id');
        const cName = catMap[catId] ? catMap[catId].name : 'Category';
        await App.state.saveCategoryBudget(catId, 0, false);
        App.ui.toast(`Removed budget for ${cName}.`);
      });
    });

    // Unbudgeted spending rows: drill down + 1-click Set Budget
    container.querySelectorAll('.bud-unbud-drill').forEach((row) => {
      row.addEventListener('click', () => {
        const catId = row.getAttribute('data-cat-id');
        App.ui.navigate('ledger', { categoryId: catId, month: selectedMonth, type: 'expense' });
      });
    });

    container.querySelectorAll('.bud-quick-set').forEach((btn) => {
      btn.addEventListener('click', () => {
        const catId = btn.getAttribute('data-cat-id');
        const spent = Number(btn.getAttribute('data-spent')) || 0;
        openCategoryBudgetModal(catId, spent);
      });
    });
  }

  App.views = App.views || {};
  App.views.budgets = { render };
})(window);
