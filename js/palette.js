(function (global) {
  'use strict';

  // Command palette: Ctrl/Cmd + K. Jump to any page, run a quick action,
  // or search transactions by payee, category, tag, note or amount.
  const App = (global.LedgerApp = global.LedgerApp || {});
  const { escHtml, formatMoney, formatDate } = App.utils;

  const ICONS = {
    page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    tx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    cog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>'
  };

  const PAGES = [
    ['overview', 'Overview'],
    ['ledger', 'Transactions'],
    ['budgets', 'Budgets'],
    ['accounts', 'Accounts'],
    ['recurring', 'Recurring & bills'],
    ['ious', 'Borrow & give'],
    ['goals', 'Savings goals'],
    ['reports', 'Reports'],
    ['settings', 'Backup & settings']
  ];

  let items = [];
  let activeIdx = 0;
  let isOpen = false;

  function $(id) {
    return document.getElementById(id);
  }

  function buildActions() {
    const s = App.state.getData().settings;
    return [
      { group: 'Quick actions', label: 'Add expense', icon: 'plus', run: () => App.ui.openTxModal({ type: 'expense' }), keys: 'new expense spend' },
      { group: 'Quick actions', label: 'Add income', icon: 'plus', run: () => App.ui.openTxModal({ type: 'income' }), keys: 'new income salary' },
      { group: 'Quick actions', label: 'Transfer between accounts', icon: 'plus', run: () => App.ui.openTxModal({ type: 'transfer' }), keys: 'move transfer' },
      { group: 'Quick actions', label: 'Borrow or give', icon: 'plus', run: () => App.ui.openTxModal({ type: 'iou' }), keys: 'lend loan iou debt' },
      {
        group: 'Quick actions',
        label: s.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        icon: 'cog',
        run: () => App.state.updateSettings({ theme: s.theme === 'dark' ? 'light' : 'dark' }),
        keys: 'theme dark light mode'
      },
      {
        group: 'Quick actions',
        label: s.hideBalances ? 'Show balances' : 'Hide balances',
        icon: 'cog',
        run: () => App.state.updateSettings({ hideBalances: !s.hideBalances }),
        keys: 'privacy hide show balance'
      }
    ];
  }

  function searchTransactions(q) {
    const data = App.state.getData();
    const catMap = App.state.getCategoryMap();
    const needle = q.toLowerCase();
    const numeric = needle.replace(/[,₹$€£\s]/g, '');
    const out = [];
    const sorted = (data.transactions || [])
      .filter((t) => !t.deletedAt)
      .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    for (const t of sorted) {
      const cat = catMap[t.categoryId];
      const hay = [t.merchant, t.notes, cat && cat.name, (t.tags || []).join(' '), t.person]
        .filter(Boolean).join(' ').toLowerCase();
      const amountHit = numeric && /^\d+(\.\d+)?$/.test(numeric) && String(t.amount).startsWith(numeric);
      if (hay.includes(needle) || amountHit) {
        out.push({
          group: 'Transactions',
          label: t.merchant || (cat ? cat.name : 'Transaction'),
          sub: formatDate(t.date) + ' · ' + formatMoney(t.amount, data.settings),
          icon: 'tx',
          run: () => App.ui.openTxModal(t)
        });
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  function compute(q) {
    const query = q.trim().toLowerCase();
    const pages = PAGES.map(([route, label]) => ({
      group: 'Go to',
      label,
      icon: 'page',
      run: () => App.ui.navigate(route),
      keys: route
    }));
    const actions = buildActions();
    const base = pages.concat(actions);
    if (!query) return actions.slice(0, 4).concat(pages);
    const matches = base.filter((it) => (it.label + ' ' + (it.keys || '')).toLowerCase().includes(query));
    return matches.concat(searchTransactions(query));
  }

  function render() {
    const list = $('cmdk-list');
    if (items.length === 0) {
      list.innerHTML = '<div class="cmdk-empty">Nothing matches. Try a payee, category or amount.</div>';
      return;
    }
    let lastGroup = '';
    list.innerHTML = items.map((it, i) => {
      const head = it.group !== lastGroup ? `<div class="cmdk-group">${escHtml(it.group)}</div>` : '';
      lastGroup = it.group;
      return `${head}
        <button type="button" class="cmdk-item ${i === activeIdx ? 'active' : ''}" role="option" aria-selected="${i === activeIdx}" data-i="${i}">
          ${ICONS[it.icon] || ''}
          <span>${escHtml(it.label)}</span>
          ${it.sub ? `<span class="cmdk-sub">${escHtml(it.sub)}</span>` : ''}
        </button>`;
    }).join('');
    const active = list.querySelector('.cmdk-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function refresh() {
    items = compute($('cmdk-input').value);
    activeIdx = 0;
    render();
  }

  function open() {
    if (isOpen || !App.ui.isUnlocked()) return;
    App.ui.closeModal();
    App.ui.closeTxModal();
    isOpen = true;
    $('cmdk-backdrop').classList.remove('hidden');
    $('cmdk-input').value = '';
    refresh();
    global.setTimeout(() => $('cmdk-input').focus(), 10);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    $('cmdk-backdrop').classList.add('hidden');
  }

  function runItem(i) {
    const it = items[i];
    if (!it) return;
    close();
    global.setTimeout(() => it.run(), 30);
  }

  function init() {
    const input = $('cmdk-input');
    const list = $('cmdk-list');
    if (!input || !list) return;

    input.addEventListener('input', refresh);
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('.cmdk-item');
      if (btn) runItem(Number(btn.getAttribute('data-i')));
    });
    list.addEventListener('mousemove', (e) => {
      const btn = e.target.closest('.cmdk-item');
      if (!btn) return;
      const i = Number(btn.getAttribute('data-i'));
      if (i !== activeIdx) {
        activeIdx = i;
        list.querySelectorAll('.cmdk-item').forEach((el, idx) => {
          el.classList.toggle('active', idx === i);
          el.setAttribute('aria-selected', idx === i ? 'true' : 'false');
        });
      }
    });
    $('cmdk-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'cmdk-backdrop') close();
    });

    ['btn-search-side', 'btn-search-top'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('click', () => {
        document.body.classList.remove('mobile-nav-open');
        open();
      });
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (isOpen) close(); else open();
        return;
      }
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIdx = Math.min(items.length - 1, activeIdx + 1);
        render();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIdx = Math.max(0, activeIdx - 1);
        render();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        runItem(activeIdx);
      }
    }, true);
  }

  App.palette = { open, close };
  document.addEventListener('DOMContentLoaded', init);
})(window);
