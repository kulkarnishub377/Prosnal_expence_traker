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

  function openRecurringModal(existingOrPreset) {
    const data = App.state.getData();
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const isEdit = Boolean(existingOrPreset && existingOrPreset.id);
    if (!isEdit && activeAccounts.length === 0) {
      App.ui.toast('Please create an active account first.');
      App.ui.navigate('accounts');
      return;
    }

    const rule = existingOrPreset || {
      title: '',
      type: 'expense',
      amount: '',
      categoryId: 'cat_utilities',
      accountId: activeAccounts[0] ? activeAccounts[0].id : '',
      debtId: '',
      totalInstallments: '',
      frequency: 'monthly',
      nextDueDate: todayISO(),
      endDate: '',
      autoPost: false,
      paused: false,
      notes: ''
    };
    if (!rule.accountId && activeAccounts[0]) rule.accountId = activeAccounts[0].id;
    if (!rule.frequency) rule.frequency = 'monthly';
    if (!rule.nextDueDate) rule.nextDueDate = todayISO();

    const accList = [...activeAccounts];
    if (rule.accountId && !accList.some((a) => a.id === rule.accountId)) {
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

    function buildDebtOptions(typeVal, selectedDebtId) {
      const wantDir = typeVal === 'borrow' ? 'lent' : 'borrowed';
      const s = data.settings;
      const debts = (data.debts || []).filter((d) => (!d.settled && d.direction === wantDir) || d.id === selectedDebtId);
      const opts = ['<option value="">Standalone Loan / EMI (No linked IOU)</option>'];
      debts.forEach((d) => {
        const rem = Math.max(0, round2((Number(d.amount) || 0) - (Number(d.paidAmount) || 0)));
        opts.push(`<option value="${escHtml(d.id)}" ${d.id === selectedDebtId ? 'selected' : ''}>${escHtml(d.person)} (${escHtml(formatMoney(rem, s, false))} left)</option>`);
      });
      return opts.join('');
    }

    const initialIsLoan = rule.type === 'lend' || rule.type === 'borrow';

    App.ui.openModal({
      title: isEdit ? 'Edit Recurring Rule' : 'Add Recurring / Loan Schedule',
      bodyHtml: `
        <form id="rec-rule-form" class="stack-sm">
          <div class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="rec-title">Title / Bill or Loan Name</label>
              <input type="text" class="input" id="rec-title" value="${escHtml(rule.title)}" placeholder="e.g. Apartment Rent, Car EMI, Repay Friend, Salary" required maxlength="80">
            </div>
            <div class="field">
              <label class="field-label" for="rec-type">Type</label>
              <select class="select" id="rec-type">
                <option value="expense" ${rule.type === 'expense' ? 'selected' : ''}>Expense (Bill / EMI)</option>
                <option value="income" ${rule.type === 'income' ? 'selected' : ''}>Income (Salary / Rent)</option>
                <option value="lend" ${rule.type === 'lend' ? 'selected' : ''}>Loan Repay — Pay Back</option>
                <option value="borrow" ${rule.type === 'borrow' ? 'selected' : ''}>Loan Repay — Collect Back</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-amount">Installment / Bill Amount</label>
              <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input num" id="rec-amount" value="${escHtml(rule.amount !== '' ? rule.amount : '')}" placeholder="0.00" required>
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
            <div class="field ${initialIsLoan ? 'hidden' : ''}" id="rec-category-wrap">
              <label class="field-label" for="rec-category">Category</label>
              <select class="select" id="rec-category">${buildCatOptions(rule.type, rule.categoryId)}</select>
            </div>
            <div class="field ${initialIsLoan ? '' : 'hidden'}" id="rec-debt-wrap">
              <label class="field-label" for="rec-debt-id">Link Borrow / Give IOU</label>
              <select class="select" id="rec-debt-id">${buildDebtOptions(rule.type, rule.debtId)}</select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-mode">Posting Mode</label>
              <select class="select" id="rec-mode">
                <option value="manual" ${!rule.autoPost ? 'selected' : ''}>Manual Confirm (review before posting)</option>
                <option value="auto" ${rule.autoPost ? 'selected' : ''}>Auto-post on due date</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="rec-installments">Total Installments (Optional)</label>
              <input type="number" inputmode="numeric" min="0" step="1" class="input num" id="rec-installments" value="${rule.totalInstallments > 0 ? escHtml(rule.totalInstallments) : ''}" placeholder="e.g. 12 for 1-yr EMI">
            </div>
            <div class="field">
              <label class="field-label" for="rec-end-date">End Date (Optional)</label>
              <input type="date" class="input" id="rec-end-date" value="${escHtml(rule.endDate || '')}">
            </div>
            <div class="field span-2">
              <label class="field-label" for="rec-notes">Notes (Optional)</label>
              <input type="text" class="input" id="rec-notes" value="${escHtml(rule.notes || '')}" placeholder="e.g. Check meter reading or loan ref" maxlength="120">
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
        const catWrap = document.getElementById('rec-category-wrap');
        const catEl = document.getElementById('rec-category');
        const debtWrap = document.getElementById('rec-debt-wrap');
        const debtEl = document.getElementById('rec-debt-id');

        typeEl.addEventListener('change', () => {
          const nextType = typeEl.value;
          const isLoan = nextType === 'lend' || nextType === 'borrow';
          catWrap.classList.toggle('hidden', isLoan);
          debtWrap.classList.toggle('hidden', !isLoan);
          if (isLoan) {
            debtEl.innerHTML = buildDebtOptions(nextType, '');
          } else {
            const fallbackCat = nextType === 'income' ? 'cat_salary' : 'cat_utilities';
            catEl.innerHTML = buildCatOptions(nextType, fallbackCat);
          }
        });

        debtEl.addEventListener('change', () => {
          const titleInp = document.getElementById('rec-title');
          if (!titleInp.value.trim() && debtEl.value) {
            const d = (data.debts || []).find((x) => x.id === debtEl.value);
            if (d) {
              titleInp.value = (typeEl.value === 'borrow' ? 'Collect from ' : 'Repay ') + d.person;
            }
          }
        });

        document.getElementById('rec-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('rec-rule-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const title = document.getElementById('rec-title').value.trim();
          const amount = round2(Number(document.getElementById('rec-amount').value) || 0);
          const nextDueDate = document.getElementById('rec-next-date').value;
          const endDate = document.getElementById('rec-end-date').value;
          const totalInst = Math.max(0, Math.floor(Number(document.getElementById('rec-installments').value) || 0));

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
          const nextType = typeEl.value;
          const isLoan = nextType === 'lend' || nextType === 'borrow';
          const payload = {
            id: isEdit ? rule.id : undefined,
            title,
            type: nextType,
            amount,
            categoryId: isLoan ? '' : catEl.value,
            accountId: document.getElementById('rec-account').value,
            debtId: isLoan ? debtEl.value : '',
            totalInstallments: totalInst,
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
    let monthlyLoanRepay = 0;
    let activeCount = 0;

    const debtMap = {};
    (data.debts || []).forEach((d) => { debtMap[d.id] = d; });

    rules.forEach((r) => {
      if (!App.calc.isRuleActive(r)) return;
      activeCount++;
      const eq = toMonthlyEquivalent(r.amount, r.frequency);
      if (r.type === 'income') monthlyIncome = round2(monthlyIncome + eq);
      else if (r.type === 'lend') monthlyLoanRepay = round2(monthlyLoanRepay + eq);
      else if (r.type === 'expense') monthlyExpense = round2(monthlyExpense + eq);
    });

    const dueRules = rules.filter((r) => App.calc.isRuleDue(r, today));

    container.innerHTML = `
      <div class="stack-md">
        <div class="grid-3">
          <div class="kpi-card">
            <span class="kpi-label">Monthly Bills &amp; EMIs</span>
            <span class="kpi-value expense num">${escHtml(formatMoney(monthlyExpense, s))}</span>
            <span class="kpi-meta num">${activeCount} active · ${monthlyLoanRepay > 0 ? 'Loan payback ' + escHtml(formatMoney(monthlyLoanRepay, s)) + '/mo' : 'Expense rules'}</span>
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
              <h2 class="card-title">Due / Overdue Bills &amp; Loan Repayments</h2>
              <div class="card-subtitle">Adjust the actual amount if needed before marking paid, or skip this cycle</div>
            </div>
            <span class="tag ${dueRules.length > 0 ? 'tag-warning' : 'tag-ok'} num">${dueRules.length} due</span>
          </div>

          ${dueRules.length === 0 ? `
            <div class="empty-state">No bills or loan repayments due today. Upcoming schedules are listed below.</div>
          ` : `
            <div>
              ${dueRules.map((r) => {
                const cat = catMap[r.categoryId];
                const acc = accMap[r.accountId];
                const linkedDebt = r.debtId ? debtMap[r.debtId] : null;
                const isOverdue = r.nextDueDate < today;
                const typeTag = r.type === 'income'
                  ? '<span class="tag tag-income">Income</span>'
                  : r.type === 'lend'
                    ? '<span class="tag tag-warning">Loan Payback</span>'
                    : r.type === 'borrow'
                      ? '<span class="tag tag-ok">Loan Collect</span>'
                      : '<span class="tag tag-expense">Expense</span>';
                const detailLabel = linkedDebt
                  ? 'IOU: ' + linkedDebt.person
                  : (cat ? cat.name : (r.type === 'lend' || r.type === 'borrow' ? 'Loan Schedule' : 'Uncategorized'));
                return `
                  <div class="due-bill-row" data-due-id="${escHtml(r.id)}">
                    <div class="stack-sm">
                      <div class="row wrap gap-1">
                        <span class="bold">${escHtml(r.title)}</span>
                        ${typeTag}
                        <span class="tag ${isOverdue ? 'tag-expense' : 'tag-warning'}">${isOverdue ? 'Overdue' : 'Due Today'}</span>
                      </div>
                      <div class="xs muted">
                        Due <span class="num">${escHtml(formatDate(r.nextDueDate))}</span>
                        · ${escHtml(FREQ_LABELS[r.frequency] || r.frequency)}
                        · ${escHtml(acc ? acc.name : 'Unknown Account')}
                        · ${escHtml(detailLabel)}
                      </div>
                    </div>
                    <div class="row wrap gap-1">
                      <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input due-amt-input num" data-due-amt="${escHtml(r.id)}" value="${escHtml(r.amount)}" aria-label="Actual amount for ${escHtml(r.title)}">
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
              <h2 class="card-title">All Recurring &amp; Loan Schedules</h2>
              <div class="card-subtitle">Manage subscriptions, rent, utilities, loan repayments, and scheduled income</div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-rec-add">+ Add Recurring / Loan</button>
          </div>

          ${rules.length === 0 ? `
            <div class="empty-state">
              <div class="mb-2">No recurring bills, loan repayments, or income rules set up yet.</div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-rec-empty-add">+ Add Recurring / Loan</button>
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
                    <th>Account &amp; Details</th>
                    <th class="right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${rules.map((r) => {
                    const cat = catMap[r.categoryId];
                    const acc = accMap[r.accountId];
                    const linkedDebt = r.debtId ? debtMap[r.debtId] : null;
                    const isIncome = r.type === 'income' || r.type === 'borrow';
                    const isDue = App.calc.isRuleDue(r, today);
                    const typeBadge = r.type === 'income'
                      ? '<span class="tag tag-income">Income</span>'
                      : r.type === 'lend'
                        ? '<span class="tag tag-warning">Loan Payback</span>'
                        : r.type === 'borrow'
                          ? '<span class="tag tag-ok">Loan Collect</span>'
                          : '<span class="tag tag-expense">Expense</span>';
                    const instMeta = r.totalInstallments > 0
                      ? `<span class="tag num">${Number(r.completedCount) || 0}/${r.totalInstallments} paid</span>`
                      : (Number(r.completedCount) > 0 ? `<span class="xs muted num">${r.completedCount} paid</span>` : '');
                    const subDetail = linkedDebt
                      ? 'Linked IOU: ' + linkedDebt.person + (linkedDebt.settled ? ' (Settled)' : '')
                      : (cat ? cat.name : (r.type === 'lend' || r.type === 'borrow' ? 'Loan / EMI' : 'Uncategorized'));
                    return `
                      <tr>
                        <td>
                          <div class="row wrap gap-1">
                            <span class="bold ${r.paused ? 'muted' : ''}">${escHtml(r.title)}</span>
                            ${instMeta}
                            ${r.paused ? '<span class="tag">Paused</span>' : ''}
                          </div>
                          ${r.notes ? `<div class="xs muted">${escHtml(r.notes)}</div>` : ''}
                        </td>
                        <td>${typeBadge}</td>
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
                          <div class="xs muted">${escHtml(subDetail)}</div>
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
  App.views.recurring = { render, openRecurringModal };
})(window);
