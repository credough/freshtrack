import { pageSize, state, $, riskOrder, formatNumber, lowStockProductIds } from './state.js';

export function sourceRows(name) {
  if (name === 'inventory') return state.batches;
  if (name === 'expiry') return state.risks;
  if (name === 'reports') return state.reports;
  if (name === 'sales') return state.transactions;
  return state.disposals;
}

export function filtersFor(name) {
  const toolbar = $(`[data-table-tools="${name}"]`);
  const values = {};
  toolbar.querySelectorAll('[data-filter]').forEach((control) => {
    values[control.dataset.filter] = control.value;
  });
  return { ...values, search: $('[data-search]', toolbar)?.value.trim().toLowerCase() || '' };
}

export function matchesSearch(row, search, includeReference = false) {
  if (!search) return true;
  const fields = [row.product_name, row.sku, row.batch_number, row.recipient_name];
  if (includeReference) fields.push(row.sale_reference, row.deduction_type, row.action_taken);
  return fields.some((value) => String(value ?? '').toLowerCase().includes(search));
}

export function filteredRows(name) {
  const filter = filtersFor(name);
  const lowStockIds = filter.stock === 'low' ? lowStockProductIds() : null;
  return sourceRows(name).filter((row) => {
    if (!matchesSearch(row, filter.search, name === 'sales' || name === 'disposals')) return false;
    if (filter.category && Number(row.category_id) !== Number(filter.category)) return false;
    if (filter.status && row.batch_status !== filter.status) return false;
    if (filter.risk && (filter.risk === 'attention'
      ? !['Critical', 'At Risk'].includes(row.risk_tier)
      : row.risk_tier !== filter.risk)) return false;
    if (lowStockIds && !lowStockIds.has(Number(row.product_id))) return false;
    if (filter.type && row.deduction_type !== filter.type) return false;
    if (filter.action && row.action_taken !== filter.action) return false;
    if (filter.month && `${row.report_year}-${String(row.report_month).padStart(2, '0')}` !== filter.month) return false;
    const timestamp = row.transaction_timestamp || row.logged_at;
    const date = timestamp ? String(timestamp).slice(0, 10) : '';
    if (filter['date-from'] && date < filter['date-from']) return false;
    if (filter['date-to'] && date > filter['date-to']) return false;
    return true;
  });
}

export function sortableValue(row, key, tableName) {
  if (key === 'period') return Number(row.report_year) * 100 + Number(row.report_month);
  if (key === 'risk_tier') return riskOrder[row.risk_tier] ?? 99;
  if (key === 'line_total') return row.line_total !== undefined ? Number(row.line_total) : (row.unit_price === null || row.unit_price === '' ? -1 : Number(row.quantity_deducted) * Number(row.unit_price));
  if (key === 'is_voided') return Number(row.is_voided);
  if (['remaining_quantity', 'days_to_expiry', 'projected_waste_units', 'projected_waste_value',
    'total_sales_qty', 'total_sales_revenue', 'discarded_qty', 'donated_qty', 'liquidated_qty',
    'discarded_value_at_cost', 'donated_value_at_cost',
    'quantity_deducted', 'unit_price', 'quantity_removed'].includes(key)) {
    return row[key] === null || row[key] === '' ? -1 : Number(row[key]);
  }
  if (['expiration_date', 'transaction_timestamp', 'logged_at'].includes(key)) return new Date(String(row[key] || '').replace(' ', 'T')).getTime() || 0;
  if (tableName === 'sales' && key === 'is_voided') return Number(row.is_voided);
  return String(row[key] ?? '').toLocaleLowerCase();
}

export function compareRows(a, b, key, name, direction) {
  const left = sortableValue(a, key, name);
  const right = sortableValue(b, key, name);
  const comparison = typeof left === 'number' && typeof right === 'number'
    ? left - right
    : String(left).localeCompare(String(right));
  return direction === 'ascending' ? comparison : -comparison;
}

export function defaultRows(name, rows) {
  if (name === 'sales') return [...rows].sort((a, b) => new Date(String(b.transaction_timestamp).replace(' ', 'T')) - new Date(String(a.transaction_timestamp).replace(' ', 'T')) || Number(b.transaction_id) - Number(a.transaction_id));
  if (name === 'disposals') return [...rows].sort((a, b) => new Date(String(b.logged_at).replace(' ', 'T')) - new Date(String(a.logged_at).replace(' ', 'T')) || Number(b.log_id) - Number(a.log_id));
  return rows;
}

export function displayRows(name, rows) {
  const tableState = state.tables[name];
  const defaultSorted = defaultRows(name, rows);
  if (!tableState.sortKey || !tableState.direction) return defaultSorted;
  return [...defaultSorted].sort((a, b) => compareRows(a, b, tableState.sortKey, name, tableState.direction));
}

export function renderPagination(name, count, label) {
  const root = $(`[data-pagination="${name}"]`);
  const stateForTable = state.tables[name];
  const pages = Math.max(1, Math.ceil(count / pageSize));
  stateForTable.page = Math.min(stateForTable.page, pages);
  const start = count === 0 ? 0 : (stateForTable.page - 1) * pageSize + 1;
  const end = Math.min(stateForTable.page * pageSize, count);
  root.innerHTML = `
    <span class="pagination-summary">${formatNumber(count)} ${label} shown${count ? ` · ${formatNumber(start)}–${formatNumber(end)}` : ''}</span>
    <span class="pagination-actions">
      <button class="pagination-button" type="button" data-page="${stateForTable.page - 1}" ${stateForTable.page <= 1 ? 'disabled' : ''} aria-label="Previous page">Previous</button>
      <span>Page ${stateForTable.page} of ${pages}</span>
      <button class="pagination-button" type="button" data-page="${stateForTable.page + 1}" ${stateForTable.page >= pages ? 'disabled' : ''} aria-label="Next page">Next</button>
    </span>`;
}

export function updateSortHeaders(name) {
  const pane = name === 'sales' || name === 'disposals'
    ? $(`#transactions-${name === 'sales' ? 'sales' : 'disposals'}-pane`)
    : $(`#view-${name}`);
  const sort = state.tables[name];
  pane.querySelectorAll('th[data-sort-key]').forEach((th) => {
    const active = th.dataset.sortKey === sort.sortKey && sort.direction;
    th.setAttribute('aria-sort', active ? sort.direction : 'none');
  });
}

export function resetPage(name) {
  state.tables[name].page = 1;
}

export function cycleSort(name, key, onRender) {
  const table = state.tables[name];
  if (table.sortKey !== key) {
    table.sortKey = key;
    table.direction = 'ascending';
  } else if (table.direction === 'ascending') {
    table.direction = 'descending';
  } else {
    table.sortKey = null;
    table.direction = null;
  }
  onRender(name);
}

export function tableNameFromElement(element) {
  const pane = element.closest('#transactions-sales-pane, #transactions-disposals-pane');
  if (pane) return pane.id.includes('sales') ? 'sales' : 'disposals';
  const view = element.closest('.view-panel');
  if (!view) return null;
  return view.id.replace('view-', '');
}

export function clearTableFilters(name, onRender) {
  const toolbar = $(`[data-table-tools="${name}"]`);
  toolbar.querySelectorAll('[data-filter]').forEach((control) => { control.value = ''; });
  const search = $('[data-search]', toolbar);
  if (search) search.value = '';
  state.tables[name].sortKey = null;
  state.tables[name].direction = null;
  state.tables[name].page = 1;
  onRender(name);
}

export function renderPaginationPage(button, { countSales, onRender }) {
  const root = button.closest('[data-pagination]');
  const name = root.dataset.pagination;
  const filtered = filteredRows(name);
  const count = name === 'sales' && state.groupBySale ? countSales(filtered) : filtered.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  state.tables[name].page = Math.max(1, Math.min(pages, Number(button.dataset.page)));
  onRender(name);
}
