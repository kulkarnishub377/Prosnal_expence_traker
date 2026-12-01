(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { ACCOUNT_TYPE_LABELS, escHtml, formatMoney, round2 } = App.utils;

  let showArchived = false;

  function openAccountModal(existing) {
    const isEdit = Boolean(existing && existing.id);
    const acc = existing || {
      name: '',
      type: 'bank',
      openingBalance: 0,
      creditLimit: 0,
      note: '',
      archived: false
    };

    const typeOpts = Object.entries(ACCOUNT_TYPE_LABELS)
      .map(([val, label]) => `<option value="${escHtml(val)}" ${acc.type === val ? 'selected' : ''}>${escHtml(label)}</option>`)
      .join('');

    App.ui.openModal({
      title: isEdit ? 'Edit Account' : 'Add Account',
      bodyHtml: `
        <form id="acc-form" class="stack-sm">
          <div class="form-grid">
            <div class="field span-2">
              <label class="field-label" for="acc-name">Account Name</label>
              <input type="text" class="input" id="acc-name" value="${escHtml(acc.name)}" placeholder="e.g. Primary Bank, Cash Wallet, Credit Card" required maxlength="60">
            </div>
            <div class="field">
              <label class="field-label" for="acc-type">Account Type</label>
              <select class="select" id="acc-type">${typeOpts}</select>
            </div>
            <div class="field">
              <label class="field-label" for="acc-opening">Opening Balance</label>
              <input type="number" inputmode="decimal" step="0.01" class="input num" id="acc-opening" value="${escHtml(acc.openingBalance !== undefined ? acc.openingBalance : 0)}">
              <span class="field-hint" id="acc-opening-hint">For credit cards with unpaid balance, enter negative (e.g. -5000).</span>
            </div>
            <div class="field span-2 ${acc.type === 'credit' ? '' : 'hidden'}" id="acc-limit-wrap">
              <label class="field-label" for="acc-limit">Credit Limit</label>
              <input type="number" inputmode="decimal" step="0.01" min="0" class="input num" id="acc-limit" value="${escHtml(acc.creditLimit || 0)}" placeholder="e.g. 100000">
            </div>
            <div class="field span-2">
              <label class="field-label" for="acc-note">Note (Optional)</label>
              <input type="text" class="input" id="acc-note" value="${escHtml(acc.note || '')}" placeholder="e.g. Billing cycle 20th, salary account" maxlength="120">
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="acc-cancel">Cancel</button>
        <button type="submit" form="acc-form" class="btn btn-primary">${isEdit ? 'Save Changes' : 'Create Account'}</button>
      `,
      onMount: () => {
        const typeEl = document.getElementById('acc-type');
        const limitWrap = document.getElementById('acc-limit-wrap');
        const hintEl = document.getElementById('acc-opening-hint');

        const syncTypeUI = () => {
          const isCredit = typeEl.value === 'credit';
          limitWrap.classList.toggle('hidden', !isCredit);
          hintEl.classList.toggle('hidden', !isCredit);
        };
        syncTypeUI();
        typeEl.addEventListener('change', syncTypeUI);

        document.getElementById('acc-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('acc-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = document.getElementById('acc-name').value.trim();
          if (!name) {
            App.ui.toast('Enter an account name.');
            return;
          }
          const type = typeEl.value;
          const openingBalance = round2(Number(document.getElementById('acc-opening').value) || 0);
          const creditLimit = type === 'credit'
            ? Math.max(0, round2(Number(document.getElementById('acc-limit').value) || 0))
            : 0;
          const note = document.getElementById('acc-note').value.trim();

          await App.state.saveAccount({
            id: isEdit ? acc.id : undefined,
            name,
            type,
            openingBalance,
            creditLimit,
            note,
            archived: Boolean(acc.archived)
          });
          App.ui.closeModal();
          App.ui.toast(isEdit ? 'Account updated.' : 'Account added.');
        });

        global.setTimeout(() => document.getElementById('acc-name').focus(), 20);
      }
    });
  }

  function openReconcileModal(computedAcc) {
    const s = App.state.getData().settings;
    const currentBal = round2(computedAcc.balance);

    App.ui.openModal({
      title: 'Reconcile — ' + computedAcc.name,
      bodyHtml: `
        <form id="rec-acc-form" class="stack-sm">
          <div class="card card-tight">
            <div class="row-between small">
              <span class="muted">Current Computed Balance</span>
              <span class="bold num">${escHtml(formatMoney(currentBal, s, false))}</span>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="rec-actual-bal">Actual Balance (from statement / wallet)</label>
            <input type="number" inputmode="decimal" step="0.01" class="input input-lg-amount num" id="rec-actual-bal" value="${escHtml(currentBal)}" required>
            <span class="field-hint" id="rec-diff-preview">No adjustment needed.</span>
          </div>
          <div class="field">
            <label class="field-label" for="rec-note">Adjustment Note (Optional)</label>
            <input type="text" class="input" id="rec-note" placeholder="e.g. Monthly bank statement check" maxlength="120">
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn" id="rec-cancel">Cancel</button>
        <button type="submit" form="rec-acc-form" class="btn btn-primary">Post Adjustment</button>
      `,
      onMount: () => {
        const inputEl = document.getElementById('rec-actual-bal');
        const previewEl = document.getElementById('rec-diff-preview');

        const updateDiff = () => {
          const val = Number(inputEl.value);
          if (!Number.isFinite(val)) {
            previewEl.textContent = 'Enter a valid number.';
            previewEl.className = 'field-hint expense-text';
            return;
          }
          const diff = round2(val - currentBal);
          if (Math.abs(diff) < 0.01) {
            previewEl.textContent = 'Matches computed balance — no adjustment needed.';
            previewEl.className = 'field-hint muted';
          } else if (diff > 0) {
            previewEl.textContent = 'Will record +' + formatMoney(diff, s, false) + ' income adjustment.';
            previewEl.className = 'field-hint income-text num bold';
          } else {
            previewEl.textContent = 'Will record -' + formatMoney(Math.abs(diff), s, false) + ' expense adjustment.';
            previewEl.className = 'field-hint expense-text num bold';
          }
        };

        inputEl.addEventListener('input', updateDiff);
        updateDiff();

        document.getElementById('rec-cancel').addEventListener('click', App.ui.closeModal);
        document.getElementById('rec-acc-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const actualVal = Number(inputEl.value);
          if (!Number.isFinite(actualVal)) {
            App.ui.toast('Enter a valid balance amount.');
            return;
          }
          const diff = round2(actualVal - currentBal);
          if (Math.abs(diff) < 0.01) {
            App.ui.closeModal();
            App.ui.toast('Balance already matches.');
            return;
          }
          const note = document.getElementById('rec-note').value.trim();
          await App.state.reconcileAccount(computedAcc.id, actualVal, note);
          App.ui.closeModal();
          App.ui.toast('Balance reconciled.');
        });

        global.setTimeout(() => inputEl.select(), 20);
      }
    });
  }

  function renderAccountCard(acc, settings, isArchived) {
    const isCredit = acc.type === 'credit';
    const typeLabel = ACCOUNT_TYPE_LABELS[acc.type] || acc.type;
    const balClass = acc.balance < -0.009 ? 'expense-text' : (acc.balance > 0.009 ? 'income-text' : '');

    let creditHtml = '';
    if (isCredit) {
      const limit = round2(Number(acc.creditLimit) || 0);
      const owed = acc.balance < 0 ? round2(-acc.balance) : 0;
      if (limit > 0) {
        const available = round2(limit + acc.balance);
        const utilPct = Math.max(0, Math.round((owed / limit) * 100));
        const barWidth = Math.min(100, utilPct);
        const fillClass = utilPct >= 80 ? 'over' : (utilPct >= 50 ? 'warn' : '');
        creditHtml = `
          <div class="stack-sm">
            <div class="row-between xs">
              <span class="muted">Limit: <span class="num">${escHtml(formatMoney(limit, settings))}</span></span>
              <span class="muted">Avail: <span class="num bold ${available < 0 ? 'expense-text' : ''}">${escHtml(formatMoney(available, settings))}</span></span>
            </div>
            <div class="row-between xs">
              <span class="muted">Credit Utilization</span>
              <span class="num bold ${utilPct >= 80 ? 'expense-text' : (utilPct >= 50 ? 'warn-text' : '')}">${utilPct}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${fillClass}" style="width:${barWidth}%"></div>
            </div>
          </div>
        `;
      } else {
        creditHtml = `
          <div class="xs muted">No credit limit set · Owed: <span class="num bold">${escHtml(formatMoney(owed, settings))}</span></div>
        `;
      }
    }

    return `
      <div class="account-card" data-acc-id="${escHtml(acc.id)}">
        <div class="account-card-head">
          <div class="stack-sm">
            <div class="row wrap gap-1">
              <span class="bold">${escHtml(acc.name)}</span>
              <span class="tag">${escHtml(typeLabel)}</span>
              ${isArchived ? '<span class="tag tag-warning">Archived</span>' : ''}
            </div>
            ${acc.note ? `<div class="xs muted">${escHtml(acc.note)}</div>` : ''}
          </div>
          <div class="right">
            <div class="bold num ${balClass}">${escHtml(formatMoney(acc.balance, settings))}</div>
            ${isCredit && acc.balance < -0.009 ? '<div class="xs muted">Balance owed</div>' : ''}
          </div>
        </div>

        <div class="row-between xs muted">
          <span>Inflow: <span class="num income-text">+${escHtml(formatMoney(acc.inflow, settings))}</span></span>
          <span>Outflow: <span class="num expense-text">-${escHtml(formatMoney(acc.outflow, settings))}</span></span>
        </div>

        ${creditHtml}

        <div class="account-card-actions">
          ${isArchived ? '' : `<button type="button" class="btn btn-sm" data-acc-act="reconcile" data-acc-id="${escHtml(acc.id)}">Reconcile</button>`}
          <button type="button" class="btn btn-sm" data-acc-act="edit" data-acc-id="${escHtml(acc.id)}">Edit</button>
          <button type="button" class="btn btn-sm" data-acc-act="ledger" data-acc-id="${escHtml(acc.id)}">View Ledger</button>
          <button type="button" class="btn btn-sm" data-acc-act="toggle-archive" data-acc-id="${escHtml(acc.id)}">${isArchived ? 'Unarchive' : 'Archive'}</button>
        </div>
      </div>
    `;
  }

  function render(container) {
    const data = App.state.getData();
    const s = data.settings;
    const computed = App.state.getComputedAccounts();
    const active = computed.filter((a) => !a.archived);
    const archived = computed.filter((a) => a.archived);

    let totalAssets = 0;
    let creditDebt = 0;
    let netWorth = 0;
    let creditCount = 0;

    active.forEach((acc) => {
      netWorth = round2(netWorth + acc.balance);
      if (acc.type === 'credit') {
        creditCount++;
        if (acc.balance < 0) {
          creditDebt = round2(creditDebt + Math.abs(acc.balance));
        } else if (acc.balance > 0) {
          totalAssets = round2(totalAssets + acc.balance);
        }
      } else {
        totalAssets = round2(totalAssets + acc.balance);
      }
    });

    const netClass = netWorth < -0.009 ? 'expense' : (netWorth > 0.009 ? 'income' : '');

    container.innerHTML = `
      <div class="stack-md">
        <div class="grid-4">
          <div class="kpi-card">
            <span class="kpi-label">Total Assets</span>
            <span class="kpi-value income num">${escHtml(formatMoney(totalAssets, s))}</span>
            <span class="kpi-meta">Cash, bank &amp; wallets</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Credit Card Debt</span>
            <span class="kpi-value ${creditDebt > 0 ? 'expense' : ''} num">${escHtml(formatMoney(creditDebt, s))}</span>
            <span class="kpi-meta num">${creditCount} credit ${creditCount === 1 ? 'card' : 'cards'}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Net Worth</span>
            <span class="kpi-value ${netClass} num">${escHtml(formatMoney(netWorth, s))}</span>
            <span class="kpi-meta">Assets minus card debt</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Active Accounts</span>
            <span class="kpi-value num">${active.length}</span>
            <span class="kpi-meta num">${archived.length} archived</span>
          </div>
        </div>

        <div class="summary-strip">
          <div class="summary-strip-metrics">
            <span class="bold">Your Accounts</span>
            <span class="muted small">Track live balances, credit limits, and reconcile statements</span>
          </div>
          <div class="row wrap gap-2">
            <button type="button" class="btn btn-sm" id="btn-acc-transfer" ${active.length < 2 ? 'disabled title="Need at least 2 active accounts"' : ''}>Transfer Between Accounts</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-acc-add">+ Add Account</button>
          </div>
        </div>

        ${active.length === 0 ? `
          <div class="empty-state">
            <div class="mb-2">No active accounts yet. Add a cash wallet, bank account, or credit card to start tracking.</div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-acc-empty-add">+ Add Account</button>
          </div>
        ` : `
          <div class="grid-3">
            ${active.map((acc) => renderAccountCard(acc, s, false)).join('')}
          </div>
        `}

        ${archived.length > 0 ? `
          <div class="card card-tight">
            <div class="row-between">
              <span class="small bold secondary num">Archived Accounts (${archived.length})</span>
              <button type="button" class="btn btn-sm" id="btn-toggle-archived">${showArchived ? 'Hide' : 'Show'}</button>
            </div>
            ${showArchived ? `
              <div class="grid-3 mt-2">
                ${archived.map((acc) => renderAccountCard(acc, s, true)).join('')}
              </div>
            ` : ''}
          </div>
        ` : ''}
      </div>
    `;

    const accById = {};
    computed.forEach((a) => { accById[a.id] = a; });

    document.getElementById('btn-acc-add').addEventListener('click', () => openAccountModal(null));
    const emptyAdd = document.getElementById('btn-acc-empty-add');
    if (emptyAdd) emptyAdd.addEventListener('click', () => openAccountModal(null));

    const transferBtn = document.getElementById('btn-acc-transfer');
    if (transferBtn) {
      transferBtn.addEventListener('click', () => App.ui.openTxModal({ type: 'transfer' }));
    }

    const archToggle = document.getElementById('btn-toggle-archived');
    if (archToggle) {
      archToggle.addEventListener('click', () => {
        showArchived = !showArchived;
        render(container);
      });
    }

    container.querySelectorAll('[data-acc-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.getAttribute('data-acc-act');
        const id = btn.getAttribute('data-acc-id');
        const acc = accById[id];
        if (!acc) return;

        if (act === 'reconcile') {
          openReconcileModal(acc);
        } else if (act === 'edit') {
          openAccountModal(acc);
        } else if (act === 'ledger') {
          App.ui.navigate('ledger', { accountId: acc.id, month: 'all' });
        } else if (act === 'toggle-archive') {
          const nextArchived = !acc.archived;
          if (nextArchived && active.length <= 1) {
            const ok = await App.ui.confirmDialog({
              title: 'Archive Last Active Account?',
              message: 'Archiving "' + acc.name + '" will leave zero active accounts for logging transactions. Continue?',
              confirmLabel: 'Archive',
              danger: true
            });
            if (!ok) return;
          } else if (nextArchived && Math.abs(acc.balance) >= 0.01) {
            const ok = await App.ui.confirmDialog({
              title: 'Archive Account?',
              message: '"' + acc.name + '" still has a balance of ' + formatMoney(acc.balance, s, false) + '. Archived accounts are excluded from active net worth but keep their ledger history.',
              confirmLabel: 'Archive'
            });
            if (!ok) return;
          }

          await App.state.saveAccount({
            id: acc.id,
            name: acc.name,
            type: acc.type,
            openingBalance: acc.openingBalance,
            creditLimit: acc.creditLimit,
            note: acc.note,
            archived: nextArchived
          });
          App.ui.toast(
            nextArchived ? 'Account archived.' : 'Account restored to active.',
            'Undo',
            () => App.state.saveAccount({
              id: acc.id,
              name: acc.name,
              type: acc.type,
              openingBalance: acc.openingBalance,
              creditLimit: acc.creditLimit,
              note: acc.note,
              archived: !nextArchived
            })
          );
        }
      });
    });
  }

  App.views = App.views || {};
  App.views.accounts = { render };
})(window);
