(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { escHtml, formatMoney, formatDate, todayISO, round2 } = App.utils;

  const FREQ_LABELS = {
    daily: 'Daily',
    weekly: 'Weekly',
    biweekly: 'Every 2 Weeks',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly'
  };

  function toMonthlyEquivalent(amount, frequency) {
    const amt = Number(amount) || 0;
    if (frequency === 'daily') return round2(amt * 30);
    if (frequency === 'weekly') return round2((amt * 52) / 12);
    if (frequency === 'biweekly') return round2((amt * 26) / 12);
    if (frequency === 'quarterly') return round2(amt / 3);
    if (frequency === 'yearly') return round2(amt / 12);
    return round2(amt);
  }

  function openRecurringModal(existing) {
    const data = App.state.getData();
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    if (!existing && activeAccounts.length === 0) {
      App.ui.toast('Please create an active account first.');
      App.ui.navigate('accounts');
      return;
    }

    const isEdit = Boolean(existing && existing.id);
    const rule = existing || {
      title: '',
      type: 'expense',
      amount: '',
      categoryId: 'cat_utilities',
      accountId: activeAccounts[0] ? activeAccounts[0].id : '',
      frequency: 'monthly',
      nextDueDate: todayISO(),
      endDate: '',
      autoPost: false,
      paused: false,
      notes: ''
    };

    const accList = [...activeAccounts];
    if (isEdit && rule.accountId && !accList.some((a) => a.id === rule.accountId)) {
      const archivedAcc = data.accounts.find((a) => a.id === rule.accountId);
      if (archivedAcc) accList.push(archivedAcc);
    }

    const accOptions = accList
      .map((a) => `<option value="${escHtml(a.id)}" ${a.id === rule.accountId ? 'selected' : ''}>${escHtml(a.name)}${a.archived ? ' (Archived)' : ''}</option>`)
      .join('');

    const freqOptions = Object.entries(FREQ_LABELS)
      .map(([val, label]) => `<option value="${escHtml(val)}" ${val === (rule.frequency || 'monthly') ? 'selected' : ''}>${escHtml(label)}</option>`)
      .join('');

    function buildCatOptions(typeVal, selectedCatId) {
      const cats = data.categories.filter((c) => !c.archived && c.type === (typeVal === 'income' ? 'income' : 'expense'));
      if (selectedCatId && !cats.some((c) => c.id === selectedCatId)) {
        const oldCat = data.categories.find((c) => c.id === selectedCatId);
        if (oldCat) cats.push(oldCat);
      }
      return cats
        .map((c) => `<option value="${escHtml(c.id)}" ${c.id === selectedCatId ? 'selected' : ''}>${escHtml(c.name)}</option>`)
        .join('');
    }

    App.ui.openModal({
      title: isEdit ? 'Edit Recurring Rule' : 'Add Recurring Rule',
      bodyHtml: `
        <form id="rec-rule-form" class="stack-sm">
          <div class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="rec-title">Title / Bill Name</label>
              <input type="text" class="input" id="rec-title" value="${escHtml(rule.title)}" placeholder="e.g. Apartment Rent, Internet Bill, Salary" required maxlength="80">
            </div>
            <div class="field">
              <label class="field-label" for="rec-type">Type</label>
              <select class="select" id="rec-type">
                <option value="expense" ${rule.type !== 'income' ? 'selected' : ''}>Expense</option>
                <option value="income" ${rule.type === 'income' ? 'selected' : ''}>Income</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-amount">Amount</label>
              <input type="number" step="0.01" min="0.01" class="input num" id="rec-amount" value="${escHtml(rule.amount !== '' ? rule.amount : '')}" placeholder="0.00" required>
            </div>
            <div class="field">
              <label class="field-label" for="rec-freq">Frequency</label>
              <select class="select" id="rec-freq">${freqOptions}</select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-next-date">Next Due Date</label>
              <input type="date" class="input" id="rec-next-date" value="${escHtml(rule.nextDueDate || todayISO())}" required>
            </div>
            <div class="field">
              <label class="field-label" for="rec-account">Account</label>
              <select class="select" id="rec-account" required>${accOptions}</select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-category">Category</label>
              <select class="select" id="rec-category">${buildCatOptions(rule.type, rule.categoryId)}</select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-mode">Posting Mode</label>
              <select class="select" id="rec-mode">
                <option value="manual" ${!rule.autoPost ? 'selected' : ''}>Manual Confirm (review before posting)</option>
                <option value="auto" ${rule.autoPost ? 'selected' : ''}>Auto-post on due date</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-end-date">End Date (Optional)</label>
              <input type="date" class="input" id="rec-end-date" value="${escHtml(rule.endDate || '')}">
            </div>
            <div class="field span-2">
              <label class="field-label" for="rec-notes">Notes (Optional)</label>
              <input type="text" class="input" id="rec-notes" value="${escHtml(rule.notes || '')}" placeholder="e.g. Check meter reading before paying" maxlength="120">
            </div>
            ${isEdit ? `
              <div class="field span-2">
                <label class="row gap-2 small">
                  <input type="checkbox" class="checkbox-input" id="rec-paused" ${rule.paused ? 'checked' : ''}>
                  <span>Pause this recurring rule</span>
                </label>
              </div>
            ` : ''}
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="rec-cancel">Cancel</button>
        <button type="submit" form="rec-rule-form" class="btn btn-primary">${isEdit ? 'Save Rule' : 'Create Rule'}</button>
      `,
      onMount: () => {
        const typeEl = document.getElementById('rec-type');
        const catEl = document.getElementById('rec-category');

        typeEl.addEventListener('change', () => {
          const nextType = typeEl.value;
          const fallbackCat = nextType === 'income' ? 'cat_salary' : 'cat_utilities';
          catEl.innerHTML = buildCatOptions(nextType, fallbackCat);
        });

        document.getElementById('rec-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('rec-rule-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const title = document.getElementById('rec-title').value.trim();
          const amount = round2(Number(document.getElementById('rec-amount').value) || 0);
          const nextDueDate = document.getElementById('rec-next-date').value;
          const endDate = document.getElementById('rec-end-date').value;

          if (!title) {
            App.ui.toast('Enter a rule title.');
            return;
          }
          if (amount <= 0) {
            App.ui.toast('Amount must be greater than 0.');
            return;
          }
          if (!nextDueDate) {
            App.ui.toast('Select a next due date.');
            return;
          }
          if (endDate && endDate < nextDueDate) {
            App.ui.toast('End date cannot be earlier than next due date.');
            return;
          }

          const pausedEl = document.getElementById('rec-paused');
          const payload = {
            id: isEdit ? rule.id : undefined,
            title,
            type: typeEl.value,
            amount,
            categoryId: catEl.value,
            accountId: document.getElementById('rec-account').value,
            frequency: document.getElementById('rec-freq').value,
            nextDueDate,
            endDate,
            autoPost: document.getElementById('rec-mode').value === 'auto',
            paused: pausedEl ? pausedEl.checked : false,
            notes: document.getElementById('rec-notes').value.trim()
          };

          await App.state.saveRecurring(payload);
          if (payload.autoPost && !payload.paused && payload.nextDueDate <= todayISO()) {
            const posted = await App.state.processAutoRecurring();
            if (posted > 0) {
              App.ui.render();
            }
          }
          App.ui.closeModal();
          App.ui.toast(isEdit ? 'Recurring rule updated.' : 'Recurring rule added.');
        });

        global.setTimeout(() => document.getElementById('rec-title').focus(), 20);
      }
    });
  }

  function render(container) {
    const data = App.state.getData();
    const s = data.settings;
    const catMap = App.state.getCategoryMap();
    const accMap = App.state.getAccountMap();
    const today = todayISO();

    const rules = (data.recurring || []).slice().sort((a, b) => {
      if (Boolean(a.paused) !== Boolean(b.paused)) return a.paused ? 1 : -1;
      return (a.nextDueDate || '').localeCompare(b.nextDueDate || '');
    });

    let monthlyExpense = 0;
    let monthlyIncome = 0;
    let activeCount = 0;

    rules.forEach((r) => {
      if (!App.calc.isRuleActive(r)) return;
      activeCount++;
      const eq = toMonthlyEquivalent(r.amount, r.frequency);
      if (r.type === 'income') monthlyIncome = round2(monthlyIncome + eq);
      else monthlyExpense = round2(monthlyExpense + eq);
    });

    const dueRules = rules.filter((r) => App.calc.isRuleDue(r, today));

    container.innerHTML = `
      <div class="stack-md">
        <div class="grid-3">
          <div class="kpi-card">
            <span class="kpi-label">Monthly Projected Expense</span>
            <span class="kpi-value expense num">${escHtml(formatMoney(monthlyExpense, s))}</span>
            <span class="kpi-meta num">${activeCount} active ${activeCount === 1 ? 'rule' : 'rules'}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Monthly Projected Income</span>
            <span class="kpi-value income num">${escHtml(formatMoney(monthlyIncome, s))}</span>
            <span class="kpi-meta">Normalized to monthly average</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Due Now</span>
            <span class="kpi-value ${dueRules.length > 0 ? 'warning' : ''} num">${dueRules.length}</span>
            <span class="kpi-meta">${dueRules.length > 0 ? 'Ready to confirm or skip' : 'All caught up'}</span>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Due / Overdue Bills</h2>
              <div class="card-subtitle">Adjust the actual amount if needed before marking paid, or skip this cycle</div>
            </div>
            <span class="tag ${dueRules.length > 0 ? 'tag-warning' : 'tag-ok'} num">${dueRules.length} due</span>
          </div>

          ${dueRules.length === 0 ? `
            <div class="empty-state">No bills or recurring entries due today. Upcoming schedules are listed below.</div>
          ` : `
            <div>
              ${dueRules.map((r) => {
                const cat = catMap[r.categoryId];
                const acc = accMap[r.accountId];
                const isOverdue = r.nextDueDate < today;
                const isIncome = r.type === 'income';
                return `
                  <div class="due-bill-row" data-due-id="${escHtml(r.id)}">
                    <div class="stack-sm">
                      <div class="row wrap gap-1">
                        <span class="bold">${escHtml(r.title)}</span>
                        <span class="tag ${isIncome ? 'tag-income' : 'tag-expense'}">${isIncome ? 'Income' : 'Expense'}</span>
                        <span class="tag ${isOverdue ? 'tag-expense' : 'tag-warning'}">${isOverdue ? 'Overdue' : 'Due Today'}</span>
                      </div>
                      <div class="xs muted">
                        Due <span class="num">${escHtml(formatDate(r.nextDueDate))}</span>
                        · ${escHtml(FREQ_LABELS[r.frequency] || r.frequency)}
                        · ${escHtml(acc ? acc.name : 'Unknown Account')}
                        · ${escHtml(cat ? cat.name : 'Uncategorized')}
                      </div>
                    </div>
                    <div class="row wrap gap-1">
                      <input type="number" step="0.01" min="0.01" class="input due-amt-input num" data-due-amt="${escHtml(r.id)}" value="${escHtml(r.amount)}" aria-label="Actual amount for ${escHtml(r.title)}">
                      <button type="button" class="btn btn-primary btn-sm" data-rec-due="pay" data-rec-id="${escHtml(r.id)}">Mark Paid</button>
                      <button type="button" class="btn btn-sm" data-rec-due="skip" data-rec-id="${escHtml(r.id)}">Skip</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">All Recurring Rules</h2>
              <div class="card-subtitle">Manage subscriptions, rent, utilities, and scheduled income</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-rec-add">+ Add Recurring Rule</button>
          </div>

          ${rules.length === 0 ? `
            <div class="empty-state">
              <div class="mb-2">No recurring bills or income rules set up yet.</div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-rec-empty-add">+ Add Recurring Rule</button>
            </div>
          ` : `
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Type</th>
                    <th class="right">Amount</th>
                    <th>Frequency</th>
                    <th>Next Due</th>
                    <th>Mode</th>
                    <th>Account &amp; Category</th>
                    <th class="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${rules.map((r) => {
                    const cat = catMap[r.categoryId];
                    const acc = accMap[r.accountId];
                    const isIncome = r.type === 'income';
                    const isDue = !r.paused && r.nextDueDate && r.nextDueDate <= today;
                    return `
                      <tr>
                        <td>
                          <div class="row wrap gap-1">
                            <span class="bold ${r.paused ? 'muted' : ''}">${escHtml(r.title)}</span>
                            ${r.paused ? '<span class="tag">Paused</span>' : ''}
                          </div>
                          ${r.notes ? `<div class="xs muted">${escHtml(r.notes)}</div>` : ''}
                        </td>
                        <td>
                          <span class="tag ${isIncome ? 'tag-income' : 'tag-expense'}">${isIncome ? 'Income' : 'Expense'}</span>
                        </td>
                        <td class="right num bold ${isIncome ? 'income-text' : 'expense-text'}">${escHtml(formatMoney(r.amount, s))}</td>
                        <td>${escHtml(FREQ_LABELS[r.frequency] || r.frequency)}</td>
                        <td class="num">
                          <span class="${isDue ? 'warn-text bold' : ''}">${escHtml(formatDate(r.nextDueDate))}</span>
                          ${r.endDate ? `<div class="xs muted">Ends ${escHtml(formatDate(r.endDate))}</div>` : ''}
                        </td>
                        <td>
                          <span class="tag ${r.autoPost ? 'tag-ok' : ''}">${r.autoPost ? 'Auto-post' : 'Manual Confirm'}</span>
                        </td>
                        <td>
                          <div class="small">${escHtml(acc ? acc.name : 'Unknown')}</div>
                          <div class="xs muted">${escHtml(cat ? cat.name : 'Uncategorized')}</div>
                        </td>
                        <td class="right">
                          <button type="button" class="btn btn-xs" data-rec-act="toggle" data-rec-id="${escHtml(r.id)}">${r.paused ? 'Resume' : 'Pause'}</button>
                          <button type="button" class="btn btn-xs" data-rec-act="edit" data-rec-id="${escHtml(r.id)}">Edit</button>
                          <button type="button" class="btn btn-xs btn-danger-outline" data-rec-act="delete" data-rec-id="${escHtml(r.id)}">Delete</button>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;

    const ruleById = {};
    rules.forEach((r) => { ruleById[r.id] = r; });

    document.getElementById('btn-rec-add').addEventListener('click', () => openRecurringModal(null));
    const emptyAdd = document.getElementById('btn-rec-empty-add');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openRecurringModal(null));

    container.querySelectorAll('[data-rec-due]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-rec-due');
        const id = btn.getAttribute('data-rec-id');
        const rule = ruleById[id];
        if (!rule) return;

        if (act === 'pay') {
          const amtInput = Array.from(container.querySelectorAll('[data-due-amt]'))
            .find((el) => el.getAttribute('data-due-amt') === id);
          const parsed = amtInput ? round2(Number(amtInput.value)) : rule.amount;
          if (!Number.isFinite(parsed) || parsed <= 0) {
            App.ui.toast('Enter a valid amount greater than 0.');
            if (amtInput) amtInput.focus();
            return;
          }
          await App.state.confirmRecurringPayment(rule.id, parsed, todayISO());
          App.ui.toast('Recorded "' + rule.title + '" (' + formatMoney(parsed, s, false) + ').');
        } else if (act === 'skip') {
          await App.state.skipRecurringOccurrence(rule.id);
          App.ui.toast('Skipped current occurrence for "' + rule.title + '".');
        }
      });
    });

    container.querySelectorAll('[data-rec-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-rec-act');
        const id = btn.getAttribute('data-rec-id');
        const rule = ruleById[id];
        if (!rule) return;

        if (act === 'toggle') {
          const nextPaused = !rule.paused;
          await App.state.saveRecurring({ ...rule, paused: nextPaused });
          App.ui.toast(nextPaused ? 'Rule paused.' : 'Rule resumed.');
        } else if (act === 'edit') {
          openRecurringModal(rule);
        } else if (act === 'delete') {
          const ok = await App.ui.confirmDialog({
            title: 'Delete Recurring Rule',
            message: 'Delete "' + rule.title + '"? Existing past transactions in your ledger will be kept.',
            confirmLabel: 'Delete',
            danger: true
          });
          if (!ok) return;
          await App.state.deleteRecurring(rule.id);
          App.ui.toast('Recurring rule deleted.');
        }
      });
    });
  }

  App.views = App.views || {};
  App.views.recurring = { render };
})(window);
