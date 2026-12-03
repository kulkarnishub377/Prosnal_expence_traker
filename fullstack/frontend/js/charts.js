(function (global) {
  'use strict';

  const App = (global.LedgerApp = global.LedgerApp || {});
  const { daysInMonth, monthKey, escHtml, round2 } = App.utils;

  function getThemeColors() {
    const cs = global.getComputedStyle(document.documentElement);
    return {
      textPrimary: cs.getPropertyValue('--text-primary').trim() || '#161716',
      textMuted: cs.getPropertyValue('--text-muted').trim() || '#72756F',
      border: cs.getPropertyValue('--border-hairline').trim() || '#DCDCD5',
      surface: cs.getPropertyValue('--bg-surface').trim() || '#FFFFFF',
      income: cs.getPropertyValue('--income-color').trim() || '#146C43',
      expense: cs.getPropertyValue('--expense-color').trim() || '#B42318',
      accent: cs.getPropertyValue('--accent-primary').trim() || '#0E4D3A',
      warning: cs.getPropertyValue('--warning-color').trim() || '#A15C07'
    };
  }

  const FONT = '"Figtree", system-ui, sans-serif';

  function roundTopRect(ctx, x, y, w, h, r) {
    if (h <= 0) return;
    const rad = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  }

  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(global.devicePixelRatio || 1, 2);
    const width = Math.max(260, Math.floor(rect.width || canvas.parentElement.clientWidth || 320));
    const height = Math.max(160, Math.floor(rect.height || canvas.parentElement.clientHeight || 220));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width, height };
  }

  function drawCashflowBars(canvas, series, formatShortMoney, settings) {
    if (!canvas) return;
    const { ctx, width, height } = setupCanvas(canvas);
    const c = getThemeColors();

    ctx.clearRect(0, 0, width, height);

    if (!series || series.length === 0) {
      ctx.fillStyle = c.textMuted;
      ctx.font = '12px ' + FONT;
      ctx.textAlign = 'center';
      ctx.fillText('No monthly cashflow data yet.', width / 2, height / 2);
      return;
    }

    const pad = { top: 18, right: 10, bottom: 28, left: 54 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    let maxVal = 0;
    series.forEach((s) => {
      if (s.income > maxVal) maxVal = s.income;
      if (s.expense > maxVal) maxVal = s.expense;
    });
    if (maxVal <= 0) maxVal = 1000;
    maxVal = maxVal * 1.12;

    // Horizontal gridlines
    const steps = 4;
    ctx.font = '11px ' + FONT;
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= steps; i++) {
      const val = (maxVal * i) / steps;
      const y = pad.top + plotH - (plotH * i) / steps;
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, Math.round(y) + 0.5);
      ctx.lineTo(width - pad.right, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = c.textMuted;
      ctx.textAlign = 'right';
      ctx.fillText(formatShortMoney(val, settings), pad.left - 6, y);
    }

    // Bars
    const groupW = plotW / series.length;
    const barW = Math.max(8, Math.min(26, groupW * 0.3));
    const gap = Math.max(2, barW * 0.2);

    series.forEach((s, idx) => {
      const center = pad.left + groupW * idx + groupW / 2;
      const incH = (s.income / maxVal) * plotH;
      const expH = (s.expense / maxVal) * plotH;

      // Income bar
      ctx.fillStyle = c.income;
      roundTopRect(ctx, Math.round(center - barW - gap / 2), Math.round(pad.top + plotH - incH), Math.round(barW), Math.round(incH), 5);

      // Expense bar
      ctx.fillStyle = c.expense;
      roundTopRect(ctx, Math.round(center + gap / 2), Math.round(pad.top + plotH - expH), Math.round(barW), Math.round(expH), 5);

      // X-axis label
      ctx.fillStyle = c.textMuted;
      ctx.font = '11px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(s.label, center, pad.top + plotH + 7);
    });
  }

  function drawDailySpendChart(canvas, transactions, ym, budgetLimit, formatShortMoney, settings) {
    if (!canvas) return;
    const { ctx, width, height } = setupCanvas(canvas);
    const c = getThemeColors();
    ctx.clearRect(0, 0, width, height);

    const totalDays = daysInMonth(ym);
    const daily = new Array(totalDays).fill(0);
    (transactions || []).forEach((tx) => {
      if (!tx || tx.deletedAt || tx.type !== 'expense' || monthKey(tx.date) !== ym) return;
      const day = Number(tx.date.slice(8, 10));
      if (day >= 1 && day <= totalDays) {
        daily[day - 1] = round2(daily[day - 1] + (Number(tx.amount) || 0));
      }
    });

    const cum = [];
    let run = 0;
    for (let i = 0; i < totalDays; i++) {
      run = round2(run + daily[i]);
      cum.push(run);
    }

    const pad = { top: 16, right: 10, bottom: 26, left: 54 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    let maxVal = Math.max(run, Number(budgetLimit) || 0);
    if (maxVal <= 0) maxVal = 1000;
    maxVal = maxVal * 1.1;

    const steps = 4;
    ctx.font = '11px ' + FONT;
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= steps; i++) {
      const val = (maxVal * i) / steps;
      const y = pad.top + plotH - (plotH * i) / steps;
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, Math.round(y) + 0.5);
      ctx.lineTo(width - pad.right, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = c.textMuted;
      ctx.textAlign = 'right';
      ctx.fillText(formatShortMoney(val, settings), pad.left - 6, y);
    }

    // Daily bars (scaled softly against max daily or 35% height)
    const maxDaily = Math.max(1, ...daily);
    const slotW = plotW / totalDays;
    const barW = Math.max(2, slotW * 0.58);
    ctx.fillStyle = c.border;
    daily.forEach((dVal, i) => {
      if (dVal <= 0) return;
      const barH = (dVal / maxDaily) * (plotH * 0.42);
      const x = pad.left + i * slotW + (slotW - barW) / 2;
      roundTopRect(ctx, Math.round(x), Math.round(pad.top + plotH - barH), Math.max(2, Math.round(barW)), Math.round(barH), 2);
    });

    // Optional Budget Limit horizontal & steady pace line
    if (budgetLimit > 0) {
      const limitY = pad.top + plotH - (budgetLimit / maxVal) * plotH;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pad.left, limitY);
      ctx.lineTo(width - pad.right, limitY);
      ctx.stroke();
      ctx.restore();
    }

    // Cumulative actual line
    ctx.strokeStyle = c.expense;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    cum.forEach((val, i) => {
      const x = pad.left + (i + 0.5) * slotW;
      const y = pad.top + plotH - (val / maxVal) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // X-axis key day ticks
    const tickDays = [1, 5, 10, 15, 20, 25, totalDays];
    ctx.fillStyle = c.textMuted;
    ctx.font = '11px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    tickDays.forEach((day) => {
      const x = pad.left + (day - 0.5) * slotW;
      ctx.fillText(String(day), x, pad.top + plotH + 6);
    });
  }

  function renderCategoryBarsHtml(rows, settings, onEmptyText) {
    const { formatMoney } = App.utils;
    if (!rows || rows.length === 0) {
      return '<div class="empty-state">' + escHtml(onEmptyText || 'No expenses recorded for this period.') + '</div>';
    }
    return '<div class="stack-sm">' + rows.map((r) => {
      const deltaBadge = r.deltaPct !== null
        ? '<span class="xs ' + (r.delta > 0 ? 'expense-text' : 'income-text') + '">(' + (r.delta > 0 ? '+' : '') + r.deltaPct + '% vs prev)</span>'
        : '';
      return `
        <div class="cat-bar-row" data-cat-id="${escHtml(r.category.id)}">
          <div class="row-between small mb-1">
            <span class="row gap-1">
              <span class="color-swatch" style="background:${escHtml(r.category.color)}"></span>
              <span class="bold">${escHtml(r.category.name)}</span>
              <span class="xs muted num">${r.share}%</span>
            </span>
            <span class="row gap-1">
              ${deltaBadge}
              <span class="bold num">${escHtml(formatMoney(r.amount, settings))}</span>
            </span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${Math.min(100, Math.max(2, r.share))}%;background:${escHtml(r.category.color)};"></div>
          </div>
        </div>
      `;
    }).join('') + '</div>';
  }

  App.charts = {
    drawCashflowBars,
    drawDailySpendChart,
    renderCategoryBarsHtml
  };
})(window);
