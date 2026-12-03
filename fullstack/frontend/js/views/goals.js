(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { escHtml, formatMoney, formatDate, todayISO, round2 } = App.utils;

  let activeTab = 'goals';
  let showSettled = false;

  function getMonthlySavingHint(goal, remaining, today, settings) {
    if (!goal.targetDate) return '';
    if (remaining <= 0) return 'Target reached';
    const targetMs = Date.parse(goal.targetDate + 'T00:00:00');
    const todayMs = Date.parse(today + 'T00:00:00');
    const daysLeft = Math.round((targetMs - todayMs) / 86400000);
    if (!Number.isFinite(daysLeft)) return 'Target: ' + formatDate(goal.targetDate);
    if (daysLeft <= 0) {
      return 'Target date reached (' + formatDate(goal.targetDate) + ')';
    }
    if (daysLeft <= 31) {
      return 'Target ' + formatDate(goal.targetDate) + ' (' + daysLeft + 'd left) · Need ' + formatMoney(remaining, settings);
    }
    const monthsLeft = Math.max(1, daysLeft / 30.4375);
    const monthlyNeeded = round2(remaining / monthsLeft);
    return 'Target ' + formatDate(goal.targetDate) + ' · Est. ' + formatMoney(monthlyNeeded, settings) + '/mo';
  }

  function openGoalModal(existing) {
    const data = App.state.getData();
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const isEdit = Boolean(existing && existing.id);
    const goal = existing || {
      name: '',
      targetAmount: '',
      savedAmount: 0,
      targetDate: '',
      accountId: '',
      notes: ''
    };

    const accList = [...activeAccounts];
    if (goal.accountId && !accList.some((a) => a.id === goal.accountId)) {
      const oldAcc = data.accounts.find((a) => a.id === goal.accountId);
      if (oldAcc) accList.push(oldAcc);
    }
    const accOpts = [
      '<option value="">No linked account</option>',
      ...accList.map((a) => `<option value="${escHtml(a.id)}" ${a.id === goal.accountId ? 'selected' : ''}>${escHtml(a.name)}${a.archived ? ' (Archived)' : ''}</option>`)
    ].join('');

    App.ui.openModal({
      title: isEdit ? 'Edit Savings Goal' : 'Add Savings Goal',
      bodyHtml: `
        <form id="goal-form" class="stack-sm">
          <div class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="goal-name">Goal Name</label>
              <input type="text" class="input" id="goal-name" value="${escHtml(goal.name)}" placeholder="e.g. Emergency Fund, Laptop Upgrade, Trip" required maxlength="80">
            </div>
            <div class="field">
              <label class="field-label" for="goal-target">Target Amount</label>
              <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input num" id="goal-target" value="${escHtml(goal.targetAmount !== '' ? goal.targetAmount : '')}" placeholder="0.00" required>
            </div>
            <div class="field">
              <label class="field-label" for="goal-saved">Already Saved</label>
              <input type="number" inputmode="decimal" step="0.01" min="0" class="input num" id="goal-saved" value="${escHtml(goal.savedAmount !== undefined ? goal.savedAmount : 0)}">
            </div>
            <div class="field">
              <label class="field-label" for="goal-date">Target Date (Optional)</label>
              <input type="date" class="input" id="goal-date" value="${escHtml(goal.targetDate || '')}">
            </div>
            <div class="field">
              <label class="field-label" for="goal-account">Linked Account (Optional)</label>
              <select class="select" id="goal-account">${accOpts}</select>
            </div>
            <div class="field span-2">
              <label class="field-label" for="goal-notes">Notes (Optional)</label>
              <input type="text" class="input" id="goal-notes" value="${escHtml(goal.notes || '')}" placeholder="e.g. Keep liquid in high-interest savings" maxlength="120">
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="goal-cancel">Cancel</button>
        <button type="submit" form="goal-form" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Create Goal'}</button>
      `,
      onMount: () => {
        document.getElementById('goal-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('goal-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = document.getElementById('goal-name').value.trim();
          const targetAmount = round2(Number(document.getElementById('goal-target').value) || 0);
          const savedAmount = Math.max(0, round2(Number(document.getElementById('goal-saved').value) || 0));
          if (!name) {
            App.ui.toast('Enter a goal name.');
            return;
          }
          if (targetAmount <= 0) {
            App.ui.toast('Target amount must be greater than 0.');
            return;
          }
          await App.state.saveGoal({
            id: isEdit ? goal.id : undefined,
            name,
            targetAmount,
            savedAmount,
            targetDate: document.getElementById('goal-date').value,
            accountId: document.getElementById('goal-account').value,
            notes: document.getElementById('goal-notes').value.trim()
          });
          App.ui.closeModal();
          App.ui.toast(isEdit ? 'Goal updated.' : 'Savings goal created.');
        });
        global.setTimeout(() => document.getElementById('goal-name').focus(), 20);
      }
    });
  }

  function openContributeModal(goal) {
    const data = App.state.getData();
    const s = data.settings;
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const remaining = Math.max(0, round2((Number(goal.targetAmount) || 0) - (Number(goal.savedAmount) || 0)));
    const canTransfer = activeAccounts.length >= 2;

    const defaultTo = activeAccounts.some((a) => a.id === goal.accountId)
      ? goal.accountId
      : (activeAccounts[1] ? activeAccounts[1].id : (activeAccounts[0] ? activeAccounts[0].id : ''));
    const defaultFromObj = activeAccounts.find((a) => a.id !== defaultTo) || activeAccounts[0];
    const defaultFrom = defaultFromObj ? defaultFromObj.id : '';

    const buildAccOpts = (selectedId) => activeAccounts
      .map((a) => `<option value="${escHtml(a.id)}" ${a.id === selectedId ? 'selected' : ''}>${escHtml(a.name)}</option>`)
      .join('');

    App.ui.openModal({
      title: 'Add Contribution — ' + goal.name,
      bodyHtml: `
        <form id="contrib-form" class="stack-sm">
          <div class="card card-tight">
            <div class="row-between small">
              <span class="muted">Saved so far</span>
              <span class="bold num">${escHtml(formatMoney(goal.savedAmount, s, false))} / ${escHtml(formatMoney(goal.targetAmount, s, false))}</span>
            </div>
            <div class="row-between small mt-1">
              <span class="muted">Remaining to target</span>
              <span class="bold num">${escHtml(formatMoney(remaining, s, false))}</span>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="contrib-amt">Contribution Amount</label>
            <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input input-lg-amount num" id="contrib-amt" value="${remaining > 0 ? escHtml(remaining) : ''}" placeholder="0.00" required>
          </div>
          <div class="field">
            <label class="row gap-2 small">
              <input type="checkbox" class="checkbox-input" id="contrib-transfer" ${canTransfer ? '' : 'disabled'}>
              <span>Also transfer money between accounts</span>
            </label>
            ${canTransfer ? '' : '<span class="field-hint">Need at least 2 active accounts to record a transfer.</span>'}
          </div>
          <div class="form-grid hidden" id="contrib-acc-wrap">
            <div class="field">
              <label class="field-label" for="contrib-from">From Account</label>
              <select class="select" id="contrib-from">${buildAccOpts(defaultFrom)}</select>
            </div>
            <div class="field">
              <label class="field-label" for="contrib-to">To Goal Account</label>
              <select class="select" id="contrib-to">${buildAccOpts(defaultTo)}</select>
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="contrib-cancel">Cancel</button>
        <button type="submit" form="contrib-form" class="btn btn-primary">Save Contribution</button>
      `,
      onMount: () => {
        const chk = document.getElementById('contrib-transfer');
        const wrap = document.getElementById('contrib-acc-wrap');
        chk.addEventListener('change', () => {
          wrap.classList.toggle('hidden', !chk.checked);
        });

        document.getElementById('contrib-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('contrib-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const amt = round2(Number(document.getElementById('contrib-amt').value) || 0);
          if (amt <= 0) {
            App.ui.toast('Enter an amount greater than 0.');
            return;
          }
          let fromId = null;
          let toId = null;
          if (chk.checked) {
            fromId = document.getElementById('contrib-from').value;
            toId = document.getElementById('contrib-to').value;
            if (!fromId || !toId || fromId === toId) {
              App.ui.toast('Select two different accounts for the transfer.');
              return;
            }
          }
          await App.state.contributeGoal(goal.id, amt, fromId, toId);
          App.ui.closeModal();
          App.ui.toast('Contribution added to "' + goal.name + '".');
        });
        global.setTimeout(() => document.getElementById('contrib-amt').select(), 20);
      }
    });
  }

  function openDebtModal(existing) {
    const isEdit = Boolean(existing && existing.id);
    const debt = existing || {
      direction: 'lent',
      person: '',
      amount: '',
      paidAmount: 0,
      date: todayISO(),
      dueDate: '',
      note: ''
    };

    App.ui.openModal({
      title: isEdit ? 'Edit IOU Record' : 'Add IOU (Borrowed / Lent)',
      bodyHtml: `
        <form id="iou-form" class="stack-sm">
          <div class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="iou-dir">Direction</label>
              <select class="select" id="iou-dir">
                <option value="lent" ${debt.direction !== 'borrowed' ? 'selected' : ''}>Lent (Someone owes me)</option>
                <option value="borrowed" ${debt.direction === 'borrowed' ? 'selected' : ''}>Borrowed (I owe someone)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="iou-person">Person Name</label>
              <input type="text" class="input" id="iou-person" value="${escHtml(debt.person)}" placeholder="e.g. Rahul, Ananya" required maxlength="60">
            </div>
            <div class="field">
              <label class="field-label" for="iou-amount">Amount</label>
              <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input num" id="iou-amount" value="${escHtml(debt.amount !== '' ? debt.amount : '')}" placeholder="0.00" required>
            </div>
            <div class="field">
              <label class="field-label" for="iou-date">Date</label>
              <input type="date" class="input" id="iou-date" value="${escHtml(debt.date || todayISO())}" required>
            </div>
            <div class="field">
              <label class="field-label" for="iou-due">Due Date (Optional)</label>
              <input type="date" class="input" id="iou-due" value="${escHtml(debt.dueDate || '')}">
            </div>
            <div class="field span-2">
              <label class="field-label" for="iou-note">Note (Optional)</label>
              <input type="text" class="input" id="iou-note" value="${escHtml(debt.note || '')}" placeholder="e.g. Shared dinner, train tickets" maxlength="120">
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="iou-cancel">Cancel</button>
        <button type="submit" form="iou-form" class="btn btn-primary">${isEdit ? 'Save IOU' : 'Add IOU'}</button>
      `,
      onMount: () => {
        document.getElementById('iou-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('iou-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const person = document.getElementById('iou-person').value.trim();
          const amount = round2(Number(document.getElementById('iou-amount').value) || 0);
          if (!person) {
            App.ui.toast('Enter the person name.');
            return;
          }
          if (amount <= 0) {
            App.ui.toast('Amount must be greater than 0.');
            return;
          }
          if (isEdit && amount < (Number(debt.paidAmount) || 0)) {
            App.ui.toast('Total amount cannot be less than already paid amount.');
            return;
          }
          await App.state.saveDebt({
            id: isEdit ? debt.id : undefined,
            direction: document.getElementById('iou-dir').value,
            person,
            amount,
            date: document.getElementById('iou-date').value || todayISO(),
            dueDate: document.getElementById('iou-due').value,
            note: document.getElementById('iou-note').value.trim()
          });
          App.ui.closeModal();
          App.ui.toast(isEdit ? 'IOU updated.' : 'IOU saved.');
        });
        global.setTimeout(() => document.getElementById('iou-person').focus(), 20);
      }
    });
  }

  function openDebtPaymentModal(debt) {
    const data = App.state.getData();
    const s = data.settings;
    const activeAccounts = data.accounts.filter((a) => !a.archived);
    const remaining = Math.max(0, round2((Number(debt.amount) || 0) - (Number(debt.paidAmount) || 0)));
    const isLent = debt.direction === 'lent';

    const accOpts = activeAccounts
      .map((a) => `<option value="${escHtml(a.id)}">${escHtml(a.name)}</option>`)
      .join('');

    App.ui.openModal({
      title: 'Record Payment — ' + debt.person,
      bodyHtml: `
        <form id="iou-pay-form" class="stack-sm">
          <div class="card card-tight">
            <div class="row-between small">
              <span class="muted">${isLent ? 'Owed to you by' : 'You owe'}</span>
              <span class="bold">${escHtml(debt.person)}</span>
            </div>
            <div class="row-between small mt-1">
              <span class="muted">Remaining Balance</span>
              <span class="bold num ${isLent ? 'income-text' : 'expense-text'}">${escHtml(formatMoney(remaining, s, false))}</span>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="iou-pay-amt">
              <span>Payment Amount (Partial or Full)</span>
              <button type="button" class="btn btn-ghost btn-xs" id="iou-pay-full">Full</button>
            </label>
            <input type="number" inputmode="decimal" step="0.01" min="0.01" class="input input-lg-amount num" id="iou-pay-amt" value="${escHtml(remaining)}" required>
          </div>
          <div class="field">
            <label class="field-label" for="iou-pay-note">Payment Note (Optional)</label>
            <input type="text" class="input" id="iou-pay-note" placeholder="e.g. UPI return, Cash settled" maxlength="100">
          </div>
          <div class="field">
            <label class="row gap-2 small">
              <input type="checkbox" class="checkbox-input" id="iou-pay-tx" ${activeAccounts.length > 0 ? '' : 'disabled'}>
              <span>Also record ${isLent ? 'income' : 'expense'} in cash/bank ledger</span>
            </label>
            ${activeAccounts.length > 0 ? '' : '<span class="field-hint">No active accounts available.</span>'}
          </div>
          <div class="field hidden" id="iou-pay-acc-wrap">
            <label class="field-label" for="iou-pay-acc">Account</label>
            <select class="select" id="iou-pay-acc">${accOpts}</select>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="iou-pay-cancel">Cancel</button>
        <button type="submit" form="iou-pay-form" class="btn btn-primary">Record Payment</button>
      `,
      onMount: () => {
        const amtEl = document.getElementById('iou-pay-amt');
        const txChk = document.getElementById('iou-pay-tx');
        const accWrap = document.getElementById('iou-pay-acc-wrap');

        txChk.addEventListener('change', () => {
          accWrap.classList.toggle('hidden', !txChk.checked);
        });
        document.getElementById('iou-pay-full').addEventListener('click', () => {
          amtEl.value = String(remaining);
        });
        document.getElementById('iou-pay-cancel').addEventListener('click', App.ui.closeModal);

        document.getElementById('iou-pay-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const amt = round2(Number(amtEl.value) || 0);
          if (amt <= 0) {
            App.ui.toast('Enter a payment amount greater than 0.');
            return;
          }
          if (amt > remaining + 0.01) {
            App.ui.toast('Payment exceeds remaining balance (' + formatMoney(remaining, s, false) + ').');
            return;
          }
          const note = document.getElementById('iou-pay-note').value.trim();
          const accountId = txChk.checked ? document.getElementById('iou-pay-acc').value : null;
          await App.state.addDebtPayment(debt.id, amt, note, accountId);
          App.ui.closeModal();
          App.ui.toast(amt >= remaining - 0.01 ? 'IOU marked as settled!' : 'Partial payment recorded.');
        });
        global.setTimeout(() => amtEl.select(), 20);
      }
    });
  }

  function renderGoalsTab(data, accMap, today) {
    const s = data.settings;
    const goals = data.goals || [];
    let totalTarget = 0;
    let totalSaved = 0;
    goals.forEach((g) => {
      totalTarget = round2(totalTarget + (Number(g.targetAmount) || 0));
      totalSaved = round2(totalSaved + (Number(g.savedAmount) || 0));
    });
    const overallPct = totalTarget > 0 ? Math.min(100, Math.round((totalSaved / totalTarget) * 100)) : 0;

    return `
      <section class="tab-summary" aria-label="All goals">
        <div class="tab-summary-figures">
          <div class="tab-summary-cell">
            <span class="tab-summary-label">Saved so far</span>
            <strong class="income-text num">${escHtml(formatMoney(totalSaved, s))}</strong>
          </div>
          <div class="tab-summary-cell">
            <span class="tab-summary-label">Across all goals</span>
            <strong class="num">${escHtml(formatMoney(totalTarget, s))}</strong>
          </div>
        </div>
        ${totalTarget > 0 ? `
          <div class="tab-summary-progress">
            <div class="progress-track"><div class="progress-fill" style="width:${overallPct}%"></div></div>
            <span class="xs secondary num">${overallPct}% of the way there</span>
          </div>` : ''}
        <div class="tab-summary-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btn-goal-add">+ New goal</button>
        </div>
      </section>

      ${goals.length === 0 ? `
        <div class="empty-state">
          <div class="mb-2">No goals yet. Set a target for an emergency fund, a trip or your next big purchase.</div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-goal-empty-add">+ New goal</button>
        </div>
      ` : `
        <div class="grid-2">
          ${goals.map((g) => {
            const target = Number(g.targetAmount) || 0;
            const saved = Number(g.savedAmount) || 0;
            const remaining = Math.max(0, round2(target - saved));
            const pct = target > 0 ? Math.round((saved / target) * 100) : 0;
            const widthPct = Math.min(100, Math.max(0, pct));
            const reached = target > 0 && saved >= target;
            const linkedAcc = g.accountId ? accMap[g.accountId] : null;
            const monthlyHint = getMonthlySavingHint(g, remaining, today, s);

            return `
              <div class="card stack-sm item-card" data-goal-id="${escHtml(g.id)}">
                <div class="item-card-head">
                  <div class="item-card-title">
                    <span class="bold">${escHtml(g.name)}</span>
                    ${linkedAcc || reached ? `<div class="item-card-meta">
                      ${linkedAcc ? `<span class="tag">${escHtml(linkedAcc.name)}</span>` : ''}
                      ${reached ? '<span class="tag tag-ok">Goal reached</span>' : ''}
                    </div>` : ''}
                  </div>
                  <span class="item-card-pct num ${reached ? 'income-text' : ''}">${pct}%</span>
                </div>

                <div class="progress-track">
                  <div class="progress-fill" style="width:${widthPct}%"></div>
                </div>

                <div class="item-card-figures">
                  <div>
                    <span class="tab-summary-label">Saved</span>
                    <strong class="num">${escHtml(formatMoney(saved, s))}</strong>
                    <span class="xs muted num">of ${escHtml(formatMoney(target, s))}</span>
                  </div>
                  <div class="right">
                    <span class="tab-summary-label">Still needed</span>
                    <strong class="num">${escHtml(formatMoney(remaining, s))}</strong>
                  </div>
                </div>

                ${monthlyHint ? `<div class="xs ${reached ? 'income-text bold' : 'secondary'} num">${escHtml(monthlyHint)}</div>` : ''}
                ${g.notes ? `<div class="xs muted">${escHtml(g.notes)}</div>` : ''}

                <div class="account-card-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-goal-act="contribute" data-goal-id="${escHtml(g.id)}">Add money</button>
                  <button type="button" class="btn btn-sm" data-goal-act="edit" data-goal-id="${escHtml(g.id)}">Edit</button>
                  <button type="button" class="btn btn-sm btn-danger-outline" data-goal-act="delete" data-goal-id="${escHtml(g.id)}">Delete</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `;
  }

  function renderDebtsTab(data, today) {
    const s = data.settings;
    const debts = data.debts || [];

    let totalOwedToYou = 0;
    let totalYouOwe = 0;
    let settledCount = 0;

    debts.forEach((d) => {
      if (d.settled) {
        settledCount++;
        return;
      }
      const rem = Math.max(0, round2((Number(d.amount) || 0) - (Number(d.paidAmount) || 0)));
      if (d.direction === 'lent') totalOwedToYou = round2(totalOwedToYou + rem);
      else totalYouOwe = round2(totalYouOwe + rem);
    });

    const netIou = round2(totalOwedToYou - totalYouOwe);
    const visible = debts
      .filter((d) => showSettled || !d.settled)
      .slice()
      .sort((a, b) => {
        if (Boolean(a.settled) !== Boolean(b.settled)) return a.settled ? 1 : -1;
        return (b.date || '').localeCompare(a.date || '');
      });

    return `
      <section class="tab-summary" aria-label="Borrowed and lent totals">
        <div class="tab-summary-figures cols-3">
          <div class="tab-summary-cell">
            <span class="tab-summary-label">Others owe you</span>
            <strong class="income-text num">${escHtml(formatMoney(totalOwedToYou, s))}</strong>
          </div>
          <div class="tab-summary-cell">
            <span class="tab-summary-label">You owe</span>
            <strong class="expense-text num">${escHtml(formatMoney(totalYouOwe, s))}</strong>
          </div>
          <div class="tab-summary-cell">
            <span class="tab-summary-label">Net</span>
            <strong class="num ${netIou >= 0 ? 'income-text' : 'expense-text'}">${netIou > 0 ? '+' : ''}${escHtml(formatMoney(netIou, s))}</strong>
          </div>
        </div>
        <div class="tab-summary-actions">
          <label class="row gap-1 small tab-summary-toggle">
            <input type="checkbox" class="checkbox-input" id="chk-iou-settled" ${showSettled ? 'checked' : ''}>
            <span class="num">Show settled (${settledCount})</span>
          </label>
          <button type="button" class="btn btn-sm" id="btn-iou-add" title="Track an IOU without moving money between accounts">+ Note only</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-iou-ledger-add">+ Borrow or lend</button>
        </div>
      </section>

      ${debts.length === 0 ? `
        <div class="empty-state">
          <div class="mb-2">Nothing borrowed or lent. Record money you gave or took so nobody forgets.</div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-iou-empty-add">+ Borrow or lend</button>
        </div>
      ` : (visible.length === 0 ? `
        <div class="empty-state">Everything is settled. Turn on "Show settled" to see past repayments.</div>
      ` : `
        <div class="grid-2">
          ${visible.map((d) => {
            const total = Number(d.amount) || 0;
            const paid = Number(d.paidAmount) || 0;
            const remaining = Math.max(0, round2(total - paid));
            const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
            const isLent = d.direction === 'lent';
            const isOverdue = !d.settled && d.dueDate && d.dueDate < today;
            const payments = Array.isArray(d.payments) ? d.payments : [];

            let statusTag = '<span class="tag">Open</span>';
            if (d.settled) statusTag = '<span class="tag tag-ok">Settled</span>';
            else if (isOverdue) statusTag = '<span class="tag tag-expense">Overdue since ' + escHtml(formatDate(d.dueDate)) + '</span>';
            else if (d.dueDate) statusTag = '<span class="tag tag-warning">Due ' + escHtml(formatDate(d.dueDate)) + '</span>';

            return `
              <div class="card stack-sm item-card" data-debt-id="${escHtml(d.id)}">
                <div class="item-card-head">
                  <div class="item-card-title">
                    <span class="bold">${escHtml(d.person)}</span>
                    <div class="item-card-meta">
                      <span class="tag ${isLent ? 'tag-income' : 'tag-expense'}">${isLent ? 'Owes you' : 'You owe'}</span>
                      ${statusTag}
                    </div>
                  </div>
                  <span class="item-card-pct num">${pct}%<span class="xs muted"> paid</span></span>
                </div>

                <div class="progress-track">
                  <div class="progress-fill" style="width:${pct}%"></div>
                </div>

                <div class="item-card-figures">
                  <div>
                    <span class="tab-summary-label">Paid back</span>
                    <strong class="num">${escHtml(formatMoney(paid, s))}</strong>
                    <span class="xs muted num">of ${escHtml(formatMoney(total, s))}</span>
                  </div>
                  <div class="right">
                    <span class="tab-summary-label">Left</span>
                    <strong class="num ${remaining > 0 ? (isLent ? 'income-text' : 'expense-text') : ''}">${escHtml(formatMoney(remaining, s))}</strong>
                  </div>
                </div>

                <div class="xs muted">
                  <span class="num">${escHtml(formatDate(d.date))}</span>${d.note ? ' · ' + escHtml(d.note) : ''}
                </div>

                ${payments.length > 0 ? `
                  <hr class="section-divider">
                  <div class="stack-sm">
                    <div class="xs bold secondary num">Repayments (${payments.length})</div>
                    ${payments.map((p) => `
                      <div class="row-between xs">
                        <span class="muted"><span class="num">${escHtml(formatDate(p.date))}</span>${p.note ? ' · ' + escHtml(p.note) : ''}</span>
                        <span class="bold num">${escHtml(formatMoney(p.amount, s))}</span>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}

                <div class="account-card-actions">
                  ${!d.settled && remaining > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-debt-act="pay" data-debt-id="${escHtml(d.id)}">Record payment</button>` : ''}
                  ${!d.settled && remaining > 0 ? `<button type="button" class="btn btn-sm" data-debt-act="schedule" data-debt-id="${escHtml(d.id)}">Set reminder</button>` : ''}
                  <button type="button" class="btn btn-sm" data-debt-act="edit" data-debt-id="${escHtml(d.id)}">Edit</button>
                  <button type="button" class="btn btn-sm btn-danger-outline" data-debt-act="delete" data-debt-id="${escHtml(d.id)}">Delete</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `)}
    `;
  }

  function render(container, params) {
    if (params && (params.tab === 'goals' || params.tab === 'ious')) {
      activeTab = params.tab;
    }
    const data = App.state.getData();
    const accMap = App.state.getAccountMap();
    const today = todayISO();
    const goalsCount = (data.goals || []).length;
    const activeIouCount = (data.debts || []).filter((d) => !d.settled).length;

    container.innerHTML = `
      <div class="stack-md">
        <div class="segmented full" id="goals-tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${activeTab === 'goals'}" class="seg-btn ${activeTab === 'goals' ? 'active' : ''}" data-goals-tab="goals">Goals <span class="seg-count num">${goalsCount}</span></button>
          <button type="button" role="tab" aria-selected="${activeTab === 'ious'}" class="seg-btn ${activeTab === 'ious' ? 'active' : ''}" data-goals-tab="ious">Borrow &amp; give <span class="seg-count num">${activeIouCount}</span></button>
        </div>

        ${activeTab === 'goals' ? renderGoalsTab(data, accMap, today) : renderDebtsTab(data, today)}
      </div>
    `;

    container.querySelectorAll('[data-goals-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-goals-tab');
        activeTab = nextTab;
        App.ui.navigate(nextTab === 'ious' ? 'ious' : 'goals');
      });
    });

    if (activeTab === 'goals') {
      const goalById = {};
      (data.goals || []).forEach((g) => { goalById[g.id] = g; });

      const addBtn = document.getElementById('btn-goal-add');
      const emptyAdd = document.getElementById('btn-goal-empty-add');
      if (addBtn) addBtn.addEventListener('click', () => openGoalModal(null));
      if (emptyAdd) emptyAdd.addEventListener('click', () => openGoalModal(null));

      container.querySelectorAll('[data-goal-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-goal-act');
          const id = btn.getAttribute('data-goal-id');
          const goal = goalById[id];
          if (!goal) return;

          if (act === 'contribute') {
            openContributeModal(goal);
          } else if (act === 'edit') {
            openGoalModal(goal);
          } else if (act === 'delete') {
            const ok = await App.ui.confirmDialog({
              title: 'Delete Savings Goal',
              message: 'Delete "' + goal.name + '"? Any existing account transfers in your ledger will stay intact.',
              confirmLabel: 'Delete',
              danger: true
            });
            if (!ok) return;
            await App.state.deleteGoal(goal.id);
            App.ui.toast('Goal deleted.');
          }
        });
      });
    } else {
      const debtById = {};
      (data.debts || []).forEach((d) => { debtById[d.id] = d; });

      const addBtn = document.getElementById('btn-iou-add');
      const ledgerAddBtn = document.getElementById('btn-iou-ledger-add');
      const emptyAdd = document.getElementById('btn-iou-empty-add');
      if (addBtn) addBtn.addEventListener('click', () => openDebtModal(null));
      if (ledgerAddBtn) ledgerAddBtn.addEventListener('click', () => App.ui.openTxModal({ type: 'iou' }));
      if (emptyAdd) emptyAdd.addEventListener('click', () => App.ui.openTxModal({ type: 'iou' }));

      const settledChk = document.getElementById('chk-iou-settled');
      if (settledChk) {
        settledChk.addEventListener('change', () => {
          showSettled = settledChk.checked;
          render(container);
        });
      }

      container.querySelectorAll('[data-debt-act]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-debt-act');
          const id = btn.getAttribute('data-debt-id');
          const debt = debtById[id];
          if (!debt) return;

          if (act === 'pay') {
            openDebtPaymentModal(debt);
          } else if (act === 'schedule') {
            const rem = Math.max(0, round2((Number(debt.amount) || 0) - (Number(debt.paidAmount) || 0)));
            const isBorrowed = debt.direction === 'borrowed';
            App.views.recurring.openRecurringModal({
              title: (isBorrowed ? 'Repay ' : 'Collect from ') + debt.person,
              type: isBorrowed ? 'lend' : 'borrow',
              amount: rem,
              debtId: debt.id,
              notes: debt.note || ''
            });
          } else if (act === 'edit') {
            openDebtModal(debt);
          } else if (act === 'delete') {
            const ok = await App.ui.confirmDialog({
              title: 'Delete IOU Record',
              message: 'Delete this IOU with "' + debt.person + '"?',
              confirmLabel: 'Delete',
              danger: true
            });
            if (!ok) return;
            await App.state.deleteDebt(debt.id);
            App.ui.toast('IOU deleted.');
          }
        });
      });
    }
  }

  App.views = App.views || {};
  App.views.goals = { render };
})(window);
