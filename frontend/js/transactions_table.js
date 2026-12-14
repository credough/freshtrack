import {
  pageSize,
  state,
  $,
  escapeHtml,
  formatNumber,
  formatMoney,
  formatDateTime,
  actionBadge,
  productLabel,
} from './state.js';
import {
  filteredRows,
  displayRows,
  renderPagination,
  updateSortHeaders,
} from './table_utils.js';

function transactionLineTotal(row) {
  return row.unit_price === null || row.unit_price === '' ? '' : formatMoney(Number(row.quantity_deducted) * Number(row.unit_price));
}

function transactionRow(row, extraClass = '') {
  const status = Number(row.is_voided) ? '<span class="status-badge action-discarded">Voided</span>' : '<span class="status-badge status-active">Completed</span>';
  return `<tr class="${Number(row.is_voided) ? 'muted-row ' : ''}${extraClass}">
    <td>${formatDateTime(row.transaction_timestamp)}</td><td>${escapeHtml(row.sale_reference || '—')}</td>
    <td>${productLabel(row)}</td><td>${escapeHtml(row.batch_number)}</td>
    <td>${escapeHtml(row.deduction_type)}</td><td>${formatNumber(row.quantity_deducted)}</td>
    <td>${row.unit_price === null ? '—' : formatMoney(row.unit_price)}</td><td>${transactionLineTotal(row)}</td>
    <td>${escapeHtml(row.processed_by_name)}</td><td>${status}</td>
  </tr>`;
}

export function groupSales(rows) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = row.sale_reference ? `sale:${row.sale_reference}` : `transaction:${row.transaction_id}`;
    if (!groups.has(key)) groups.set(key, { key, sale_reference: row.sale_reference, rows: [] });
    groups.get(key).rows.push(row);
  });
  return [...groups.values()].map((group) => {
    const lines = group.rows;
    const first = lines[0];
    return {
      ...first,
      key: group.key,
      rows: lines,
      product_name: lines.length === 1 ? first.product_name : `${lines.length} batch lines`,
      sku: lines.length === 1 ? first.sku : '',
      batch_number: lines.length === 1 ? first.batch_number : 'Multiple batches',
      quantity_deducted: lines.reduce((total, row) => total + Number(row.quantity_deducted), 0),
      unit_price: null,
      is_voided: lines.every((row) => Number(row.is_voided)) ? 1 : 0,
      processed_by_name: [...new Set(lines.map((row) => row.processed_by_name))].join(', '),
      line_total: lines.every((row) => row.unit_price === null || row.unit_price === '')
        ? null
        : lines.reduce((total, row) => total + (row.unit_price === null || row.unit_price === '' ? 0 : Number(row.quantity_deducted) * Number(row.unit_price)), 0),
    };
  });
}

function groupSummaryRow(group) {
  const expanded = state.expandedSales.has(group.key);
  const status = group.rows.every((row) => Number(row.is_voided))
    ? '<span class="status-badge action-discarded">Voided</span>'
    : group.rows.some((row) => Number(row.is_voided))
      ? '<span class="status-badge status-near-expiry">Mixed</span>'
      : '<span class="status-badge status-active">Completed</span>';
  const detail = expanded ? `<tr class="group-detail-row"><td colspan="10"><div class="table-wrap">
    <table class="group-detail-table"><tbody>${group.rows.map((row) => transactionRow(row)).join('')}</tbody></table>
    </div></td></tr>` : '';
  return `<tr class="${group.rows.every((row) => Number(row.is_voided)) ? 'muted-row' : ''}">
    <td>${formatDateTime(group.transaction_timestamp)}</td>
    <td><button type="button" class="group-toggle" data-sale-group="${escapeHtml(group.key)}" aria-expanded="${expanded}">${expanded ? '−' : '+'}</button>${escapeHtml(group.sale_reference || '—')}</td>
    <td>${group.rows.length === 1 ? productLabel(group) : `${formatNumber(group.rows.length)} batch lines`}</td>
    <td>${escapeHtml(group.batch_number)}</td><td>${escapeHtml(group.deduction_type)}</td>
    <td>${formatNumber(group.quantity_deducted)}</td><td>—</td><td>${group.line_total === null ? '' : formatMoney(group.line_total)}</td>
    <td>${escapeHtml(group.processed_by_name)}</td><td>${status}</td>
  </tr>${detail}`;
}

export function renderSales() {
  const filtered = filteredRows('sales');
  const all = state.groupBySale ? groupSales(filtered) : filtered;
  const rows = displayRows('sales', all);
  const page = rows.slice((state.tables.sales.page - 1) * pageSize, state.tables.sales.page * pageSize);
  $('#sales-count').textContent = `${formatNumber(all.length)} ${all.length === 1 ? (state.groupBySale ? 'sale' : 'transaction') : (state.groupBySale ? 'sales' : 'transactions')} shown`;
  $('#sales-rows').innerHTML = !state.loaded.transactions
    ? '<tr><td colspan="10" class="empty-cell">Transactions could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map((row) => state.groupBySale ? groupSummaryRow(row) : transactionRow(row)).join('')
      : '<tr><td colspan="10" class="empty-cell">No matching records.</td></tr>';
  renderPagination('sales', all.length, state.groupBySale ? (all.length === 1 ? 'sale' : 'sales') : (all.length === 1 ? 'transaction' : 'transactions'));
  updateSortHeaders('sales');
}

function disposalRow(row) {
  return `<tr><td>${formatDateTime(row.logged_at)}</td><td>${productLabel(row)}</td><td>${escapeHtml(row.batch_number)}</td>
    <td>${actionBadge(row.action_taken)}</td><td>${formatNumber(row.quantity_removed)}</td>
    <td>${escapeHtml(row.recipient_name || '—')}</td><td>${escapeHtml(row.reason_notes || '—')}</td>
    <td>${escapeHtml(row.logged_by_name)}</td></tr>`;
}

export function renderDisposals() {
  const all = filteredRows('disposals');
  const rows = displayRows('disposals', all);
  const page = rows.slice((state.tables.disposals.page - 1) * pageSize, state.tables.disposals.page * pageSize);
  $('#disposals-rows').innerHTML = !state.loaded.disposals
    ? '<tr><td colspan="8" class="empty-cell">Disposal history could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map(disposalRow).join('') : '<tr><td colspan="8" class="empty-cell">No matching records.</td></tr>';
  renderPagination('disposals', all.length, all.length === 1 ? 'record' : 'records');
  updateSortHeaders('disposals');
}

export function setTransactionTab(tab) {
  state.activeTransactionTab = tab;
  document.querySelectorAll('[data-transaction-tab]').forEach((button) => {
    const active = button.dataset.transactionTab === tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('#transactions-sales-pane').classList.toggle('is-active', tab === 'sales');
  $('#transactions-sales-pane').hidden = tab !== 'sales';
  $('#transactions-disposals-pane').classList.toggle('is-active', tab === 'disposals');
  $('#transactions-disposals-pane').hidden = tab !== 'disposals';
}
