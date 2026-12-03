(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS, uid, pad2, todayISO, deepClone } = App.utils;

  function createEmptyLedger(currencyCode) {
    const cur = currencyCode || 'INR';
    return {
      schemaVersion: 1,
      initialized: false,
      setupDismissed: false,
      settings: {
        currency: cur,
        numberLocale: cur === 'INR' ? 'en-IN' : 'en-US',
        theme: 'light',
        hideBalances: false,
        pinEnabled: false,
        pinHash: '',
        pinSalt: '',
        pinLength: 0,
        lastBackupAt: null,
        lastDiskSyncAt: null,
        linkedBackupName: null,
        backupReminderDays: 14
      },
      accounts: deepClone(DEFAULT_ACCOUNTS),
      categories: deepClone(DEFAULT_CATEGORIES),
      transactions: [],
      budgets: {
        overall: { limit: 0, rollover: false },
        categories: {}
      },
      recurring: [],
      goals: [],
      debts: [],
      trash: []
    };
  }

  function isoOffset(daysOffset) {
    const d = new Date();
    d.setDate(d.getDate() + daysOffset);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function createSampleLedger() {
    const base = createEmptyLedger('INR');
    base.initialized = true;
    base.setupDismissed = true;
    base.accounts = [
      { id: 'acc_cash', name: 'Cash Wallet', type: 'cash', openingBalance: 3200, creditLimit: 0, note: 'Daily petty cash', archived: false },
      { id: 'acc_bank', name: 'HDFC Savings', type: 'bank', openingBalance: 64500, creditLimit: 0, note: 'Primary salary account', archived: false },
      { id: 'acc_upi', name: 'UPI Lite / Wallet', type: 'wallet', openingBalance: 2500, creditLimit: 0, note: 'Quick small payments', archived: false },
      { id: 'acc_card', name: 'Everyday Credit Card', type: 'credit', openingBalance: 0, creditLimit: 100000, note: 'Billing cycle 20th of month', archived: false }
    ];

    const now = new Date().toISOString();
    const tx = (offset, type, amount, catId, accId, merchant, notes, tags, extra) => ({
      id: uid('tx'),
      date: isoOffset(offset),
      time: '10:30',
      type,
      amount,
      categoryId: catId,
      accountId: accId,
      toAccountId: extra && extra.toAccountId ? extra.toAccountId : '',
      fee: extra && extra.fee ? extra.fee : 0,
      merchant: merchant || '',
      tags: tags || [],
      splits: extra && extra.splits ? extra.splits : null,
      notes: notes || '',
      receiptId: null,
      createdAt: now,
      updatedAt: now
    });

    base.transactions = [
      tx(-42, 'income', 68000, 'cat_salary', 'acc_bank', 'Monthly Salary', 'Previous month payroll', ['salary']),
      tx(-40, 'expense', 14500, 'cat_housing', 'acc_bank', 'Apartment Rent', 'Monthly rent transfer', ['fixed']),
      tx(-36, 'expense', 3150, 'cat_groceries', 'acc_bank', 'D-Mart Supermarket', 'Monthly staples', ['household']),
      tx(-33, 'expense', 1840, 'cat_utilities', 'acc_bank', 'State Electricity Board', 'Electricity bill', ['utility']),
      tx(-28, 'expense', 1420, 'cat_transport', 'acc_card', 'IndianOil Fuel', 'Full tank petrol', ['commute']),
      tx(-24, 'expense', 640, 'cat_dining', 'acc_upi', 'South Kitchen', 'Lunch with team', ['work']),
      tx(-21, 'expense', 1299, 'cat_subs', 'acc_card', 'Broadband Fiber', 'Monthly internet plan', ['fixed']),
      tx(-18, 'income', 9500, 'cat_freelance', 'acc_bank', 'Weekend Consulting', 'UI review invoice #104', ['side-income']),
      tx(-14, 'expense', 2480, 'cat_health', 'acc_card', 'City Pharmacy', 'Checkup & medicines', ['medical']),
      tx(-10, 'income', 68000, 'cat_salary', 'acc_bank', 'Monthly Salary', 'Current month payroll', ['salary']),
      tx(-9, 'expense', 14500, 'cat_housing', 'acc_bank', 'Apartment Rent', 'Current month rent', ['fixed']),
      tx(-7, 'transfer', 4500, '', 'acc_bank', 'Card Bill Payment', 'Settled credit card statement', [], { toAccountId: 'acc_card' }),
      tx(-6, 'expense', 2650, 'cat_groceries', 'acc_bank', 'Fresh Mart', 'Split: groceries & home supplies', ['household'], {
        splits: [
          { categoryId: 'cat_groceries', amount: 1950 },
          { categoryId: 'cat_shopping', amount: 700 }
        ]
      }),
      tx(-4, 'expense', 780, 'cat_transport', 'acc_cash', 'Metro & Auto', 'Weekly commute', ['commute']),
      tx(-3, 'expense', 950, 'cat_utilities', 'acc_upi', 'Mobile Recharge', 'Quarterly prepaid pack', ['utility']),
      tx(-2, 'expense', 420, 'cat_dining', 'acc_upi', 'Corner Bakery', 'Coffee & snacks', ['snacks']),
      tx(-1, 'expense', 1620, 'cat_groceries', 'acc_card', 'Local Vegetable Market', 'Weekly fresh produce', ['essential']),
      tx(0, 'expense', 190, 'cat_dining', 'acc_cash', 'Chai Point', 'Morning tea', ['daily'])
    ];

    base.budgets = {
      overall: { limit: 35000, rollover: false },
      categories: {
        cat_groceries: { limit: 7500, rollover: true },
        cat_dining: { limit: 3000, rollover: false },
        cat_transport: { limit: 3500, rollover: false },
        cat_utilities: { limit: 4000, rollover: false },
        cat_shopping: { limit: 4000, rollover: false }
      }
    };

    base.recurring = [
      {
        id: uid('rec'),
        title: 'Apartment Rent',
        type: 'expense',
        amount: 14500,
        categoryId: 'cat_housing',
        accountId: 'acc_bank',
        frequency: 'monthly',
        nextDueDate: isoOffset(21),
        autoPost: false,
        paused: false,
        notes: 'Confirm transfer on 1st'
      },
      {
        id: uid('rec'),
        title: 'Broadband Fiber Plan',
        type: 'expense',
        amount: 1299,
        categoryId: 'cat_subs',
        accountId: 'acc_card',
        frequency: 'monthly',
        nextDueDate: isoOffset(9),
        autoPost: true,
        paused: false,
        notes: 'Auto-debit subscription'
      },
      {
        id: uid('rec'),
        title: 'Electricity Bill',
        type: 'expense',
        amount: 1850,
        categoryId: 'cat_utilities',
        accountId: 'acc_bank',
        frequency: 'monthly',
        nextDueDate: isoOffset(2),
        autoPost: false,
        paused: false,
        notes: 'Verify meter amount before paying'
      }
    ];

    base.goals = [
      {
        id: uid('goal'),
        name: 'Emergency Reserve (6 Months)',
        targetAmount: 200000,
        savedAmount: 85000,
        targetDate: isoOffset(240),
        accountId: 'acc_bank',
        notes: 'Keep liquid in primary savings'
      },
      {
        id: uid('goal'),
        name: 'Work Laptop Upgrade',
        targetAmount: 65000,
        savedAmount: 22000,
        targetDate: isoOffset(120),
        accountId: 'acc_bank',
        notes: ''
      }
    ];

    base.debts = [
      {
        id: uid('debt'),
        direction: 'lent',
        person: 'Rahul Sharma',
        amount: 2400,
        paidAmount: 1000,
        date: isoOffset(-12),
        dueDate: isoOffset(10),
        note: 'Shared dinner & cab booking',
        settled: false,
        payments: [{ id: uid('pay'), date: isoOffset(-5), amount: 1000, note: 'UPI partial return' }]
      },
      {
        id: uid('debt'),
        direction: 'borrowed',
        person: 'Ananya Verma',
        amount: 1200,
        paidAmount: 0,
        date: isoOffset(-4),
        dueDate: isoOffset(7),
        note: 'Movie tickets booking',
        settled: false,
        payments: []
      }
    ];

    base.settings.lastBackupAt = todayISO();
    return base;
  }

  App.seed = {
    createEmptyLedger,
    createSampleLedger
  };
})(window);
