import {
  pageSize,
  state,
  $,
  escapeHtml,
  formatNumber,
  formatMoney,
  formatDate,
  daysText,
  showNotice,
  riskBadge,
  statusBadge,
  productBatchCells,
  rowAction,
} from './state.js';
import { apiRequest } from './api.js';
import {
  filteredRows,
  displayRows,
  renderPagination,
  updateSortHeaders,
} from './table_utils.js';

export function renderInventory() {
  const all = filteredRows('inventory');
  const rows = displayRows('inventory', all);
  const startIndex = (state.tables.inventory.page - 1) * pageSize;
  const page = rows.slice(startIndex, startIndex + pageSize);
  const riskByBatch = new Map(state.risks.map((item) => [String(item.batch_id), item]));
  $('#inventory-count').textContent = `${formatNumber(all.length)} ${all.length === 1 ? 'batch' : 'batches'} shown`;
  $('#inventory-rows').innerHTML = !state.loaded.batches
    ? '<tr><td colspan="7" class="empty-cell">Inventory could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map((batch) => {
      const risk = riskByBatch.get(String(batch.batch_id));
      const row = { ...batch, risk_tier: risk?.risk_tier };
      return `<tr>${productBatchCells(batch)}<td>${statusBadge(batch.batch_status)}</td>
        <td>${formatNumber(batch.remaining_quantity)} ${escapeHtml(batch.unit_of_measure || '')}</td>
        <td>${formatDate(batch.expiration_date)}</td><td>${riskBadge(risk?.risk_tier)}</td><td>${rowAction(row)}</td></tr>`;
    }).join('') : '<tr><td colspan="7" class="empty-cell">No matching records.</td></tr>';
  renderPagination('inventory', all.length, all.length === 1 ? 'batch' : 'batches');
  updateSortHeaders('inventory');
}

export function renderExpiry() {
  const all = filteredRows('expiry');
  const rows = displayRows('expiry', all);
  const page = rows.slice((state.tables.expiry.page - 1) * pageSize, state.tables.expiry.page * pageSize);
  $('#expiry-rows').innerHTML = !state.loaded.risks
    ? '<tr><td colspan="7" class="empty-cell">Expiry risk could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map((item) => `<tr>${productBatchCells(item)}
        <td>${formatNumber(item.remaining_quantity)} ${escapeHtml(item.unit_of_measure || '')}</td>
        <td>${daysText(item.days_to_expiry)}</td>
        <td>${formatNumber(item.projected_waste_units)} units (${formatMoney(item.projected_waste_value)})</td>
        <td>${riskBadge(item.risk_tier)}</td><td>${rowAction(item)}</td></tr>`).join('')
      : '<tr><td colspan="7" class="empty-cell">No matching records.</td></tr>';
  renderPagination('expiry', all.length, all.length === 1 ? 'batch' : 'batches');
  updateSortHeaders('expiry');
}

export async function evaluateStatuses(button, loadData) {
  button.disabled = true;
  try {
    await apiRequest('/batch-statuses/evaluate', { method: 'POST' });
    await loadData();
    showNotice('Batch expiry and markdown statuses have been evaluated.', 'success');
  } catch (error) {
    showNotice(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}
