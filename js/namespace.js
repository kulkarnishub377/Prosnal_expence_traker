(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});

  const CURRENCIES = [
    { code: 'INR', symbol: '₹', name: 'Indian Rupee (₹)', locale: 'en-IN' },
    { code: 'USD', symbol: '$', name: 'US Dollar ($)', locale: 'en-US' },
    { code: 'EUR', symbol: '€', name: 'Euro (€)', locale: 'de-DE' },
    { code: 'GBP', symbol: '£', name: 'British Pound (£)', locale: 'en-GB' },
    { code: 'AED', symbol: 'AED', name: 'UAE Dirham (AED)', locale: 'en-AE' },
    { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar (S$)', locale: 'en-SG' },
    { code: 'CAD', symbol: 'C$', name: 'Canadian Dollar (C$)', locale: 'en-CA' },
    { code: 'AUD', symbol: 'A$', name: 'Australian Dollar (A$)', locale: 'en-AU' },
    { code: 'JPY', symbol: '¥', name: 'Japanese Yen (¥)', locale: 'ja-JP' }
  ];

  // Vivid-but-balanced palette so category tiles read clearly on the rounded UI
  const CATEGORY_COLORS = [
    '#1F9D6B', '#E07B39', '#4F7CAC', '#8A6F4D', '#D69A1C',
    '#C4568B', '#D64545', '#7C6BC4', '#3E9BA8', '#2E86C1',
    '#B5651D', '#6E7C75'
  ];

  const DEFAULT_CATEGORIES = [
    { id: 'cat_groceries', name: 'Groceries', type: 'expense', color: '#1F9D6B', short: 'GR' },
    { id: 'cat_dining', name: 'Dining & Tea', type: 'expense', color: '#E07B39', short: 'DN' },
    { id: 'cat_transport', name: 'Transport & Fuel', type: 'expense', color: '#4F7CAC', short: 'TR' },
    { id: 'cat_housing', name: 'Rent & Housing', type: 'expense', color: '#8A6F4D', short: 'HS' },
    { id: 'cat_utilities', name: 'Utilities & Bills', type: 'expense', color: '#D69A1C', short: 'UT' },
    { id: 'cat_shopping', name: 'Shopping', type: 'expense', color: '#C4568B', short: 'SH' },
    { id: 'cat_health', name: 'Health & Medical', type: 'expense', color: '#D64545', short: 'HL' },
    { id: 'cat_subs', name: 'Subscriptions', type: 'expense', color: '#7C6BC4', short: 'SB' },
    { id: 'cat_education', name: 'Education', type: 'expense', color: '#3E9BA8', short: 'ED' },
    { id: 'cat_travel', name: 'Travel', type: 'expense', color: '#2E86C1', short: 'TV' },
    { id: 'cat_personal', name: 'Personal & Family', type: 'expense', color: '#B5651D', short: 'PF' },
    { id: 'cat_misc_exp', name: 'Other Expense', type: 'expense', color: '#6E7C75', short: 'EX' },

    { id: 'cat_salary', name: 'Salary', type: 'income', color: '#0E7A4F', short: 'SL' },
    { id: 'cat_freelance', name: 'Freelance & Side', type: 'income', color: '#2FA36B', short: 'FL' },
    { id: 'cat_interest', name: 'Interest & Returns', type: 'income', color: '#6FA33A', short: 'IN' },
    { id: 'cat_refund', name: 'Refund & Cashback', type: 'income', color: '#D69A1C', short: 'RF' },
    { id: 'cat_misc_inc', name: 'Other Income', type: 'income', color: '#5F7A6E', short: 'OI' }
  ];

  const DEFAULT_ACCOUNTS = [
    { id: 'acc_cash', name: 'Cash Wallet', type: 'cash', openingBalance: 0, creditLimit: 0, note: 'Physical cash on hand', archived: false },
    { id: 'acc_bank', name: 'Primary Bank', type: 'bank', openingBalance: 0, creditLimit: 0, note: 'Main savings / checking account', archived: false }
  ];

  const ACCOUNT_TYPE_LABELS = {
    cash: 'Cash',
    bank: 'Bank Account',
    savings: 'Savings',
    wallet: 'UPI / Digital Wallet',
    credit: 'Credit Card',
    other: 'Other'
  };

  function uid(prefix) {
    const p = prefix || 'id';
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return p + '_' + global.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    }
    return p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function nowTime() {
    const d = new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function monthKey(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return todayISO().slice(0, 7);
    return dateStr.slice(0, 7);
  }

  function shiftMonth(ym, delta) {
    const parts = (ym || todayISO().slice(0, 7)).split('-').map(Number);
    const d = new Date(parts[0], (parts[1] - 1) + delta, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function daysInMonth(ym) {
    const parts = ym.split('-').map(Number);
    return new Date(parts[0], parts[1], 0).getDate();
  }

  function formatDate(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3) return dateStr;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return pad2(d.getDate()) + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function formatDayHeader(dateStr) {
    const today = todayISO();
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    const yestISO = yest.getFullYear() + '-' + pad2(yest.getMonth() + 1) + '-' + pad2(yest.getDate());
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const base = days[d.getDay()] + ', ' + formatDate(dateStr);
    if (dateStr === today) return 'Today — ' + base;
    if (dateStr === yestISO) return 'Yesterday — ' + base;
    return base;
  }

  function formatMonthLabel(ym) {
    if (!ym || ym === 'all') return 'All Time';
    const parts = ym.split('-').map(Number);
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return (months[(parts[1] || 1) - 1] || '') + ' ' + parts[0];
  }

  function escHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCurrencyMeta(code) {
    return CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
  }

  function formatMoney(amount, settings, allowMask) {
    const opts = settings || {};
    if (allowMask !== false && opts.hideBalances) {
      const meta = getCurrencyMeta(opts.currency || 'INR');
      return meta.symbol + ' ••••';
    }
    const num = Number(amount) || 0;
    const abs = Math.abs(num);
    const meta = getCurrencyMeta(opts.currency || 'INR');
    const locale = opts.numberLocale || meta.locale || 'en-IN';
    const maxFrac = meta.code === 'JPY' ? 0 : 2;
    let formatted;
    try {
      formatted = abs.toLocaleString(locale, {
        minimumFractionDigits: maxFrac,
        maximumFractionDigits: maxFrac
      });
    } catch (_) {
      formatted = abs.toFixed(maxFrac);
    }
    const sign = num < -0.0001 ? '-' : '';
    const space = meta.symbol.length > 2 ? ' ' : '';
    return sign + meta.symbol + space + formatted;
  }

  function formatShortMoney(amount, settings) {
    const num = Number(amount) || 0;
    const abs = Math.abs(num);
    const meta = getCurrencyMeta((settings && settings.currency) || 'INR');
    const sign = num < 0 ? '-' : '';
    if (meta.code === 'INR') {
      if (abs >= 10000000) return sign + meta.symbol + (abs / 10000000).toFixed(1) + 'Cr';
      if (abs >= 100000) return sign + meta.symbol + (abs / 100000).toFixed(1) + 'L';
      if (abs >= 1000) return sign + meta.symbol + (abs / 1000).toFixed(1) + 'k';
      return sign + meta.symbol + Math.round(abs);
    }
    if (abs >= 1000000) return sign + meta.symbol + (abs / 1000000).toFixed(1) + 'M';
    if (abs >= 1000) return sign + meta.symbol + (abs / 1000).toFixed(1) + 'k';
    return sign + meta.symbol + Math.round(abs);
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function compressImageFile(file, maxWidth, quality) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('Please select a valid image file.'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image format.'));
        img.onload = () => {
          const limit = maxWidth || 1000;
          let w = img.width;
          let h = img.height;
          if (w > limit) {
            h = Math.round((h * limit) / w);
            w = limit;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          try {
            const out = canvas.toDataURL('image/jpeg', quality || 0.72);
            resolve(out);
          } catch (err) {
            reject(err);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function isSafeImageDataUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(url.trim());
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  App.utils = {
    CURRENCIES,
    CATEGORY_COLORS,
    DEFAULT_CATEGORIES,
    DEFAULT_ACCOUNTS,
    ACCOUNT_TYPE_LABELS,
    uid,
    pad2,
    todayISO,
    nowTime,
    monthKey,
    shiftMonth,
    daysInMonth,
    formatDate,
    formatDayHeader,
    formatMonthLabel,
    escHtml,
    getCurrencyMeta,
    formatMoney,
    formatShortMoney,
    round2,
    compressImageFile,
    isSafeImageDataUrl,
    deepClone
  };
})(window);
