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

function reportTotals(reports) {
  return reports.reduce((sum, report) => ({
    salesQuantity: sum.salesQuantity + Number(report.total_sales_qty || 0),
    salesRevenue: sum.salesRevenue + Number(report.total_sales_revenue || 0),
    discardedQuantity: sum.discardedQuantity + Number(report.discarded_qty || 0),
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
        <td>${formatMoney(report.total_sales_revenue)}</td><td>${formatNumber(report.discarded_qty)}</td>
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
      Number(report.discarded_qty || 0),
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
    await loadData();
    showNotice('Monthly report refreshed.', 'success');
  } catch (error) {
    showNotice(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}
