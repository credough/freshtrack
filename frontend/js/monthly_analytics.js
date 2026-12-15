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

export function renderReports() {
  const all = filteredRows('reports');
  const rows = displayRows('reports', all);
  const page = rows.slice((state.tables.reports.page - 1) * pageSize, state.tables.reports.page * pageSize);
  const totals = all.reduce((sum, report) => ({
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
