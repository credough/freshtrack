import {
  pageSize,
  state,
  $,
  escapeHtml,
  formatNumber,
  formatMoney,
  showNotice,
  productLabel,
} from './state.js';
import { apiRequest } from './api.js';
import {
  filteredRows,
  displayRows,
  renderPagination,
  updateSortHeaders,
} from './table_utils.js';

let demandSpoilageChart = null;
let revenueTrendChart = null;

function discardedQtyOf(report) {
  return Number(report.discarded_qty ?? report.total_discarded_qty ?? 0);
}

function reportChartTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    axisText: dark ? '#C8D3CC' : '#334155',
    legendText: dark ? '#EEF3EF' : '#18201C',
    grid: dark ? 'rgba(238, 243, 239, 0.1)' : 'rgba(24, 32, 28, 0.08)',
    tooltipBg: dark ? '#0F1512' : '#141A17',
    sage: '#2D6A4F',
    terracotta: '#C04A3A',
    slate: '#2C5E8A',
    slateFill: dark ? 'rgba(120, 174, 219, 0.18)' : 'rgba(44, 94, 138, 0.14)',
    terracottaFill: dark ? 'rgba(229, 131, 118, 0.18)' : 'rgba(192, 74, 58, 0.13)',
  };
}

function formatMonthLabel(year, month) {
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) {
    return `${year}-${String(month).padStart(2, '0')}`;
  }
  return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(date);
}

function truncateLabel(text, max = 18) {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function showChartEmpty(canvasEl, emptyEl, heading, detailHtml) {
  canvasEl.hidden = true;
  emptyEl.hidden = false;
  emptyEl.innerHTML = `<strong>${escapeHtml(heading)}</strong><span>${detailHtml}</span>`;
}

export function renderReportCharts(filtered = null) {
  const demandCanvas = $('#reports-demand-spoilage-chart');
  const demandEmpty = $('#reports-demand-empty');
  const trendCanvas = $('#reports-revenue-trend-chart');
  const trendEmpty = $('#reports-trend-empty');

  if (!demandCanvas || !trendCanvas) return;

  // Always destroy previous Chart.js instances cleanly before re-rendering.
  if (demandSpoilageChart) {
    demandSpoilageChart.destroy();
    demandSpoilageChart = null;
  }
  if (revenueTrendChart) {
    revenueTrendChart.destroy();
    revenueTrendChart = null;
  }

  if (typeof window.Chart === 'undefined') {
    showChartEmpty(demandCanvas, demandEmpty, 'Chart library unavailable.', 'Verify internet access to load Chart.js from CDN.');
    showChartEmpty(trendCanvas, trendEmpty, 'Chart library unavailable.', 'Verify internet access to load Chart.js from CDN.');
    return;
  }

  if (!state.loaded.reports) {
    showChartEmpty(demandCanvas, demandEmpty, 'Loading monthly analytics…', 'Fetching data from <code>summary_monthly_spoilage_and_demand</code>.');
    showChartEmpty(trendCanvas, trendEmpty, 'Loading revenue & spoilage trend…', 'Fetching data from <code>summary_monthly_spoilage_and_demand</code>.');
    return;
  }

  // Empty state when summary_monthly_spoilage_and_demand has no rows yet.
  if (state.reports.length === 0) {
    showChartEmpty(
      demandCanvas,
      demandEmpty,
      'No monthly summary rows yet.',
      'Click <b>Refresh report</b> below to run <code>sp_refresh_monthly_summary</code>.'
    );
    showChartEmpty(
      trendCanvas,
      trendEmpty,
      'No monthly trend data yet.',
      'Click <b>Refresh report</b> below to populate <code>summary_monthly_spoilage_and_demand</code>.'
    );
    return;
  }

  const rows = filtered ?? filteredRows('reports');
  if (rows.length === 0) {
    showChartEmpty(demandCanvas, demandEmpty, 'No matching products.', 'Adjust or clear the report filters to view demand vs. spoilage.');
    showChartEmpty(trendCanvas, trendEmpty, 'No matching months.', 'Adjust or clear the report filters to view monthly trends.');
    return;
  }

  const theme = reportChartTheme();

  // ---------------------------------------------------------------------------
  // Chart 1: Grouped Bar Chart — Monthly Demand vs. Spoilage by Product
  // ---------------------------------------------------------------------------
  const byProduct = new Map();
  rows.forEach((row) => {
    const key = String(row.product_id ?? row.sku ?? row.product_name);
    const current = byProduct.get(key) || {
      product_name: row.product_name || row.sku || 'Product',
      sku: row.sku || '',
      salesQty: 0,
      discardedQty: 0,
    };
    current.salesQty += Number(row.total_sales_qty || 0);
    current.discardedQty += discardedQtyOf(row);
    byProduct.set(key, current);
  });

  const topProducts = [...byProduct.values()]
    .sort((a, b) => (b.salesQty + b.discardedQty) - (a.salesQty + a.discardedQty))
    .slice(0, 10);

  demandCanvas.hidden = false;
  demandEmpty.hidden = true;
  demandSpoilageChart = new window.Chart(demandCanvas, {
    type: 'bar',
    data: {
      labels: topProducts.map((item) => truncateLabel(item.product_name, 16)),
      datasets: [
        {
          label: 'Units Sold (POS)',
          data: topProducts.map((item) => item.salesQty),
          backgroundColor: theme.sage,
          borderRadius: { topLeft: 6, topRight: 6 },
          borderSkipped: 'bottom',
          maxBarThickness: 26,
        },
        {
          label: 'Discarded Units',
          data: topProducts.map((item) => item.discardedQty),
          backgroundColor: theme.terracotta,
          borderRadius: { topLeft: 6, topRight: 6 },
          borderSkipped: 'bottom',
          maxBarThickness: 26,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: theme.legendText,
            usePointStyle: true,
            pointStyle: 'rectRounded',
            boxWidth: 10,
            padding: 14,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 12, weight: '600' },
          },
        },
        tooltip: {
          backgroundColor: theme.tooltipBg,
          padding: 11,
          cornerRadius: 10,
          callbacks: {
            title(items) {
              const prod = topProducts[items[0].dataIndex];
              return prod ? `${prod.product_name}${prod.sku ? ` (${prod.sku})` : ''}` : '';
            },
            label(ctx) {
              return ` ${ctx.dataset.label}: ${formatNumber(ctx.raw)} units`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: theme.axisText,
            maxRotation: 30,
            minRotation: 0,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 11, weight: '600' },
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: theme.grid },
          ticks: {
            color: theme.axisText,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 11 },
          },
        },
      },
    },
  });

  // ---------------------------------------------------------------------------
  // Chart 2: Smooth Line Chart — Sales Revenue vs. Spoilage Loss Trend
  // ---------------------------------------------------------------------------
  const byMonth = new Map();
  rows.forEach((row) => {
    const sortKey = Number(row.report_year) * 100 + Number(row.report_month);
    const current = byMonth.get(sortKey) || {
      sortKey,
      label: formatMonthLabel(row.report_year, row.report_month),
      salesRevenue: 0,
      spoilageLoss: 0,
    };
    current.salesRevenue += Number(row.total_sales_revenue || 0);
    current.spoilageLoss += Number(row.discarded_value_at_cost || 0);
    byMonth.set(sortKey, current);
  });

  const timeline = [...byMonth.values()].sort((a, b) => a.sortKey - b.sortKey);

  trendCanvas.hidden = false;
  trendEmpty.hidden = true;
  revenueTrendChart = new window.Chart(trendCanvas, {
    type: 'line',
    data: {
      labels: timeline.map((entry) => entry.label),
      datasets: [
        {
          label: 'Sales Revenue',
          data: timeline.map((entry) => Number(entry.salesRevenue.toFixed(2))),
          borderColor: theme.slate,
          backgroundColor: theme.slateFill,
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: theme.slate,
        },
        {
          label: 'Spoilage Loss (at Cost)',
          data: timeline.map((entry) => Number(entry.spoilageLoss.toFixed(2))),
          borderColor: theme.terracotta,
          backgroundColor: theme.terracottaFill,
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: theme.terracotta,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: theme.legendText,
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 9,
            padding: 14,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 12, weight: '600' },
          },
        },
        tooltip: {
          backgroundColor: theme.tooltipBg,
          padding: 11,
          cornerRadius: 10,
          callbacks: {
            label(ctx) {
              return ` ${ctx.dataset.label}: ${formatMoney(ctx.raw)}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: theme.axisText,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 11.5, weight: '600' },
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: theme.grid },
          ticks: {
            color: theme.axisText,
            font: { family: '"Plus Jakarta Sans", sans-serif', size: 11 },
            callback(value) {
              return formatMoney(value);
            },
          },
        },
      },
    },
  });
}

function reportTotals(reports) {
  return reports.reduce((sum, report) => ({
    salesQuantity: sum.salesQuantity + Number(report.total_sales_qty || 0),
    salesRevenue: sum.salesRevenue + Number(report.total_sales_revenue || 0),
    discardedQuantity: sum.discardedQuantity + discardedQtyOf(report),
    discardedValue: sum.discardedValue + Number(report.discarded_value_at_cost || 0),
    donatedQuantity: sum.donatedQuantity + Number(report.donated_qty || 0),
    donatedValue: sum.donatedValue + Number(report.donated_value_at_cost || 0),
    liquidatedQuantity: sum.liquidatedQuantity + Number(report.liquidated_qty || 0),
  }), {
    salesQuantity: 0,
    salesRevenue: 0,
    discardedQuantity: 0,
    discardedValue: 0,
    donatedQuantity: 0,
    donatedValue: 0,
    liquidatedQuantity: 0,
  });
}

export function renderReports() {
  const all = filteredRows('reports');
  const rows = displayRows('reports', all);
  const page = rows.slice((state.tables.reports.page - 1) * pageSize, state.tables.reports.page * pageSize);
  $('#reports-export').disabled = !state.loaded.reports || rows.length === 0;
  const totals = reportTotals(all);
  $('#report-rows').innerHTML = !state.loaded.reports
    ? '<tr><td colspan="9" class="empty-cell">Reports could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map((report) => `<tr>
        <td>${escapeHtml(report.report_year)}-${String(report.report_month).padStart(2, '0')}</td>
        <td>${productLabel(report)}</td><td>${formatNumber(report.total_sales_qty)}</td>
        <td>${formatMoney(report.total_sales_revenue)}</td><td>${formatNumber(discardedQtyOf(report))}</td>
        <td>${formatMoney(report.discarded_value_at_cost)}</td>
        <td>${formatNumber(report.donated_qty)}</td>
        <td>${formatMoney(report.donated_value_at_cost)}</td>
        <td>${formatNumber(report.liquidated_qty)}</td>
      </tr>`).join('') : '<tr><td colspan="9" class="empty-cell">No matching records.</td></tr>';
  $('#report-totals').innerHTML = state.loaded.reports && all.length ? `<tr>
    <th scope="row" colspan="2">Filtered totals</th>
    <td>${formatNumber(totals.salesQuantity)}</td><td>${formatMoney(totals.salesRevenue)}</td>
    <td>${formatNumber(totals.discardedQuantity)}</td><td>${formatMoney(totals.discardedValue)}</td>
    <td>${formatNumber(totals.donatedQuantity)}</td><td>${formatMoney(totals.donatedValue)}</td>
    <td>${formatNumber(totals.liquidatedQuantity)}</td>
  </tr>` : '';
  renderPagination('reports', all.length, all.length === 1 ? 'report' : 'reports');
  updateSortHeaders('reports');
  renderReportCharts(all);
}

export function exportReportsCsv() {
  const rows = displayRows('reports', filteredRows('reports'));
  if (!state.loaded.reports || rows.length === 0) return;

  const csvCell = (value) => {
    const text = String(value ?? '');
    const safeText = typeof value === 'string' && /^[\t\r ]*[=+\-@]/.test(text)
      ? `'${text}`
      : text;
    return `"${safeText.replace(/"/g, '""')}"`;
  };
  const records = [
    ['Period', 'Product', 'SKU', 'Units sold', 'Sales revenue (PHP)', 'Discarded units',
      'Discarded value at cost (PHP)', 'Donated units', 'Donated value at cost (PHP)', 'Liquidated units'],
    ...rows.map((report) => [
      `${report.report_year}-${String(report.report_month).padStart(2, '0')}`,
      report.product_name,
      report.sku,
      Number(report.total_sales_qty || 0),
      Number(report.total_sales_revenue || 0),
      discardedQtyOf(report),
      Number(report.discarded_value_at_cost || 0),
      Number(report.donated_qty || 0),
      Number(report.donated_value_at_cost || 0),
      Number(report.liquidated_qty || 0),
    ]),
  ];
  const totals = reportTotals(rows);
  records.push([
    'Filtered totals',
    '',
    '',
    totals.salesQuantity,
    totals.salesRevenue,
    totals.discardedQuantity,
    totals.discardedValue,
    totals.donatedQuantity,
    totals.donatedValue,
    totals.liquidatedQuantity,
  ]);
  const csv = `\uFEFF${records.map((record) => record.map(csvCell).join(',')).join('\r\n')}`;
  const blobUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  link.href = blobUrl;
  link.download = `freshtrack-monthly-report-${date}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 0);
}

export async function refreshSummary(button, loadData) {
  button.disabled = true;
  try {
    await apiRequest('/summary/refresh', { method: 'POST' });
    await loadData({ keepNotice: true });
    showNotice('Monthly report refreshed.', 'success');
  } catch (error) {
    showNotice(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}
