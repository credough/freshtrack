const apiProtocol = window.location.protocol === 'file:' ? 'http:' : window.location.protocol;
const defaultApiBase = `${apiProtocol}//${window.location.hostname || '127.0.0.1'}:8000`;
const apiBase = (localStorage.getItem('freshtrack-api-base') || defaultApiBase).replace(/\/+$/, '');
const pageSize = 25;
const state = {
  currentUser: null,
  products: [],
  categories: [],
  batches: [],
  risks: [],
  reports: [],
  transactions: [],
  disposals: [],
  loaded: { products: false, categories: false, batches: false, risks: false, reports: false, transactions: false, disposals: false },
  disposalBatch: null,
  activeTransactionTab: 'sales',
  groupBySale: false,
  expandedSales: new Set(),
  tables: {
    inventory: { page: 1, sortKey: null, direction: null },
    expiry: { page: 1, sortKey: null, direction: null },
    reports: { page: 1, sortKey: null, direction: null },
    sales: { page: 1, sortKey: null, direction: null },
    disposals: { page: 1, sortKey: null, direction: null },
  },
};

const viewCopy = {
  overview: ['Overview', 'A clear view of your stock and what needs attention.'],
  inventory: ['Inventory', 'Search batches, check quantities, and review stock status.'],
  expiry: ['Expiry risk', 'Prioritize batches that may expire before they sell.'],
  transactions: ['Transactions', 'Review sales, deductions, disposals, and donations.'],
  reports: ['Reports', 'Review monthly sales and non-retail stock outcomes.'],
};

const $ = (selector, root = document) => root.querySelector(selector);
const riskOrder = { Expired: 0, Critical: 1, 'At Risk': 2, 'Use Soon': 3, Fresh: 4 };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value) || 0);
}

function formatMoney(value) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'PHP' }).format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function daysText(value) {
  const days = Number(value);
  if (!Number.isFinite(days)) return '—';
  const count = Math.abs(days);
  const unit = `${formatNumber(count)} ${count === 1 ? 'day' : 'days'}`;
  return days < 0 ? `${unit} overdue` : unit;
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/login' && path !== '/me') {
    showLoginScreen('Your session has expired. Sign in again.');
  }
  if (response.status === 403 && !$('#app-shell').hidden) {
    showNotice(result.error || 'Your role does not allow this action.', 'error');
  }
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function setConnection(online) {
  $('#connection-dot').classList.toggle('is-online', online);
  $('#connection-dot').classList.toggle('is-offline', !online);
  $('#connection-label').textContent = online ? 'API connected' : 'API unavailable';
  $('#connection-detail').textContent = apiBase;
}

function showNotice(message, type = '') {
  const notice = $('#notice');
  notice.textContent = message;
  notice.className = `notice${type ? ` is-${type}` : ''}`;
  notice.hidden = false;
}

function clearNotice() {
  $('#notice').hidden = true;
  $('#notice').textContent = '';
  $('#notice').className = 'notice';
}

function canUse(action) {
  const permissions = {
    deduct: ['warehouse_manager', 'pos_service'],
    dispose: ['warehouse_manager', 'inventory_clerk'],
    evaluate: ['warehouse_manager', 'inventory_clerk'],
  };
  return permissions[action]?.includes(state.currentUser?.role_name) || false;
}

function canView(name) {
  return state.currentUser?.role_name !== 'pos_service'
    || ['overview', 'inventory', 'expiry'].includes(name);
}

function roleLabel(role) {
  return String(role || '').replace(/_/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function applyRoleAccess() {
  const role = state.currentUser?.role_name;
  $('#open-deduction').hidden = !canUse('deduct');
  $('#evaluate-button').hidden = !canUse('evaluate');
  $('#evaluate-button-secondary').hidden = !canUse('evaluate');
  $('#summary-refresh').hidden = role !== 'warehouse_manager';
  $('[data-view="transactions"]').hidden = role === 'pos_service';
  $('[data-view="reports"]').hidden = role === 'pos_service';
}

function showLoginScreen(message = '') {
  state.currentUser = null;
  $('#app-shell').hidden = true;
  $('#login-screen').hidden = false;
  $('#login-error').textContent = message;
  $('#login-error').hidden = !message;
  $('#login-form').reset();
}

function setSignedInUser(user) {
  state.currentUser = user;
  $('#signed-in-name').textContent = user.full_name;
  $('#signed-in-role').textContent = roleLabel(user.role_name);
  applyRoleAccess();
  if (!canView(document.querySelector('.view-panel.is-visible')?.id.replace('view-', ''))) {
    showView('overview');
  }
  $('#login-screen').hidden = true;
  $('#app-shell').hidden = false;
}

function showView(name) {
  if (!viewCopy[name] || !canView(name)) return;
  document.querySelectorAll('.view-panel').forEach((panel) => {
    const active = panel.id === `view-${name}`;
    panel.classList.toggle('is-visible', active);
    panel.hidden = !active;
  });
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('#page-title').textContent = viewCopy[name][0];
  $('#page-subtitle').textContent = viewCopy[name][1];
}

function riskClass(risk) {
  return `risk-${String(risk || '').toLowerCase().replace(/\s+/g, '-')}`;
}

function statusClass(status) {
  return `status-${String(status || '').toLowerCase().replace(/\s+/g, '-')}`;
}

function riskBadge(risk) {
  return `<span class="risk-badge ${risk ? riskClass(risk) : ''}">${escapeHtml(risk || 'Not rated')}</span>`;
}

function statusBadge(status) {
  return `<span class="status-badge ${statusClass(status)}">${escapeHtml(status || 'Unknown')}</span>`;
}

function actionBadge(action) {
  const css = `action-${String(action || '').toLowerCase()}`;
  return `<span class="status-badge ${css}">${escapeHtml(action || 'Unknown')}</span>`;
}

function productLabel(product) {
  return `<span class="product-cell"><strong>${escapeHtml(product.product_name)}</strong><span>${escapeHtml(product.sku)}</span></span>`;
}

function isExpiredBatch(batch) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const expirationDate = String(batch.expiration_date || '').slice(0, 10);
  return batch.batch_status === 'Expired'
    || (/^\d{4}-\d{2}-\d{2}$/.test(expirationDate) && expirationDate < today);
}

function rowAction(batch) {
  if (!canUse('dispose') || Number(batch.remaining_quantity) <= 0) return '';
  const urgent = batch.batch_status === 'Expired' || ['Critical', 'Expired'].includes(batch.risk_tier);
  return `<button type="button" class="row-action${urgent ? ' is-urgent' : ''}" data-dispose-batch="${Number(batch.batch_id)}">Dispose / Donate</button>`;
}

function renderMetrics() {
  const todayDate = new Date();
  const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
  const available = state.batches.filter((batch) =>
    Number(batch.remaining_quantity) > 0
    && ['Active', 'Marked Down', 'Near Expiry'].includes(batch.batch_status)
    && batch.expiration_date >= today
  );
  const activeProducts = state.products.filter((product) => Number(product.is_active) === 1);
  const units = available.reduce((total, batch) => total + Number(batch.remaining_quantity || 0), 0);
  const riskCount = state.risks.filter((item) => ['Critical', 'At Risk'].includes(item.risk_tier)).length;
  const stockByProduct = new Map();
  available.forEach((batch) => {
    stockByProduct.set(Number(batch.product_id), (stockByProduct.get(Number(batch.product_id)) || 0) + Number(batch.remaining_quantity || 0));
  });
  const lowStock = activeProducts.filter((product) =>
    (stockByProduct.get(Number(product.product_id)) || 0) < Number(product.min_threshold || 0)
  ).length;

  $('#metric-products').textContent = state.loaded.products ? formatNumber(activeProducts.length) : '—';
  $('#metric-units').textContent = state.loaded.batches ? formatNumber(units) : '—';
  $('#metric-risk').textContent = state.loaded.risks ? formatNumber(riskCount) : '—';
  $('#metric-low-stock').textContent = state.loaded.products && state.loaded.batches ? formatNumber(lowStock) : '—';
}

function renderOverviewRisk() {
  const rows = state.risks.slice(0, 6);
  $('#overview-risk-rows').innerHTML = !state.loaded.risks
    ? '<tr><td colspan="5" class="empty-cell">Expiry data could not be loaded.</td></tr>'
    : rows.length ? rows.map((item) => `
      <tr>
        <td>${productLabel(item)}</td><td>${escapeHtml(item.batch_number)}</td>
        <td>${daysText(item.days_to_expiry)}</td><td>${riskBadge(item.risk_tier)}</td><td>${rowAction(item)}</td>
      </tr>`).join('')
      : '<tr><td colspan="5" class="empty-cell">No batches currently need expiry tracking.</td></tr>';
}

function sourceRows(name) {
  if (name === 'inventory') return state.batches;
  if (name === 'expiry') return state.risks;
  if (name === 'reports') return state.reports;
  if (name === 'sales') return state.transactions;
  return state.disposals;
}

function filtersFor(name) {
  const toolbar = $(`[data-table-tools="${name}"]`);
  const values = {};
  toolbar.querySelectorAll('[data-filter]').forEach((control) => {
    values[control.dataset.filter] = control.value;
  });
  return { ...values, search: $('[data-search]', toolbar)?.value.trim().toLowerCase() || '' };
}

function matchesSearch(row, search, includeReference = false) {
  if (!search) return true;
  const fields = [row.product_name, row.sku, row.batch_number, row.recipient_name];
  if (includeReference) fields.push(row.sale_reference, row.deduction_type, row.action_taken);
  return fields.some((value) => String(value ?? '').toLowerCase().includes(search));
}

function filteredRows(name) {
  const filter = filtersFor(name);
  return sourceRows(name).filter((row) => {
    if (!matchesSearch(row, filter.search, name === 'sales' || name === 'disposals')) return false;
    if (filter.category && Number(row.category_id) !== Number(filter.category)) return false;
    if (filter.status && row.batch_status !== filter.status) return false;
    if (filter.risk && row.risk_tier !== filter.risk) return false;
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

function sortableValue(row, key, tableName) {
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

function compareRows(a, b, key, name, direction) {
  const left = sortableValue(a, key, name);
  const right = sortableValue(b, key, name);
  const comparison = typeof left === 'number' && typeof right === 'number'
    ? left - right
    : String(left).localeCompare(String(right));
  return direction === 'ascending' ? comparison : -comparison;
}

function defaultRows(name, rows) {
  if (name === 'sales') return [...rows].sort((a, b) => new Date(String(b.transaction_timestamp).replace(' ', 'T')) - new Date(String(a.transaction_timestamp).replace(' ', 'T')) || Number(b.transaction_id) - Number(a.transaction_id));
  if (name === 'disposals') return [...rows].sort((a, b) => new Date(String(b.logged_at).replace(' ', 'T')) - new Date(String(a.logged_at).replace(' ', 'T')) || Number(b.log_id) - Number(a.log_id));
  return rows;
}

function displayRows(name, rows) {
  const tableState = state.tables[name];
  const defaultSorted = defaultRows(name, rows);
  if (!tableState.sortKey || !tableState.direction) return defaultSorted;
  return [...defaultSorted].sort((a, b) => compareRows(a, b, tableState.sortKey, name, tableState.direction));
}

function renderPagination(name, count, label) {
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

function updateSortHeaders(name) {
  const pane = name === 'sales' || name === 'disposals'
    ? $(`#transactions-${name === 'sales' ? 'sales' : 'disposals'}-pane`)
    : $(`#view-${name}`);
  const sort = state.tables[name];
  pane.querySelectorAll('th[data-sort-key]').forEach((th) => {
    const active = th.dataset.sortKey === sort.sortKey && sort.direction;
    th.setAttribute('aria-sort', active ? sort.direction : 'none');
  });
}

function productBatchCells(row) {
  return `<td>${productLabel(row)}</td><td>${escapeHtml(row.batch_number)}</td>`;
}

function renderInventory() {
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

function renderExpiry() {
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

function renderReports() {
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

function groupSales(rows) {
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

function renderSales() {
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

function renderDisposals() {
  const all = filteredRows('disposals');
  const rows = displayRows('disposals', all);
  const page = rows.slice((state.tables.disposals.page - 1) * pageSize, state.tables.disposals.page * pageSize);
  $('#disposals-rows').innerHTML = !state.loaded.disposals
    ? '<tr><td colspan="8" class="empty-cell">Disposal history could not be loaded. Check the API connection and refresh.</td></tr>'
    : page.length ? page.map(disposalRow).join('') : '<tr><td colspan="8" class="empty-cell">No matching records.</td></tr>';
  renderPagination('disposals', all.length, all.length === 1 ? 'record' : 'records');
  updateSortHeaders('disposals');
}

function renderAll() {
  renderMetrics();
  renderOverviewRisk();
  renderInventory();
  renderExpiry();
  renderReports();
  renderSales();
  renderDisposals();
  populateProductOptions();
}

function populateProductOptions() {
  const select = $('#deduction-product');
  const currentValue = select.value;
  select.innerHTML = '<option value="">Choose a product</option>' + state.products.map((product) =>
    `<option value="${Number(product.product_id)}">${escapeHtml(product.product_name)} (${escapeHtml(product.sku)})</option>`
  ).join('');
  if (currentValue) select.value = currentValue;
}

function populateFilterOptions() {
  document.querySelectorAll('[data-filter="category"]').forEach((select) => {
    const currentValue = select.value;
    select.innerHTML = '<option value="">All categories</option>' + state.categories.map((category) =>
      `<option value="${Number(category.category_id)}">${escapeHtml(category.category_name)}</option>`
    ).join('');
    select.value = currentValue;
  });

  const monthSelect = $('[data-filter="month"]');
  const selectedMonth = monthSelect.value;
  const months = [...new Set(state.reports.map((report) =>
    `${report.report_year}-${String(report.report_month).padStart(2, '0')}`
  ))].sort().reverse();
  monthSelect.innerHTML = '<option value="">All months</option>' + months.map((month) =>
    `<option value="${month}">${month}</option>`
  ).join('');
  monthSelect.value = selectedMonth;
}

async function loadData({ keepNotice = false } = {}) {
  if (!keepNotice) clearNotice();
  $('#refresh-button').disabled = true;

  const endpoints = [
    ['health', '/health'],
    ['products', '/products'],
    ['categories', '/categories'],
    ['batches', '/batches'],
    ['risks', '/expiry-risk'],
  ];
  if (state.currentUser.role_name !== 'pos_service') {
    endpoints.push(
      ['reports', '/summary'],
      ['transactions', '/transactions'],
      ['disposals', '/disposals'],
    );
  }
  const results = await Promise.allSettled(endpoints.map(([, path]) => apiRequest(path)));
  const errors = [];
  results.forEach((result, index) => {
    const [key] = endpoints[index];
    if (result.status !== 'fulfilled') {
      if (key !== 'health') errors.push(result.reason.message);
      return;
    }
    if (key === 'health') return;
    state[key] = result.value.data || [];
    state.loaded[key] = true;
  });

  setConnection(results[0].status === 'fulfilled');
  populateFilterOptions();
  renderAll();
  $('#last-updated').textContent = `Updated ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date())}`;
  $('#refresh-button').disabled = false;

  if (errors.length) showNotice(`Some information could not be loaded: ${errors[0]}`, 'error');
  else if (!keepNotice) clearNotice();
  return errors.length === 0;
}

function resetPage(name) {
  state.tables[name].page = 1;
}

function renderTable(name) {
  resetPage(name);
  if (name === 'inventory') renderInventory();
  else if (name === 'expiry') renderExpiry();
  else if (name === 'reports') renderReports();
  else if (name === 'sales') renderSales();
  else renderDisposals();
}

function cycleSort(name, key) {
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
  renderTable(name);
}

function tableNameFromElement(element) {
  const pane = element.closest('#transactions-sales-pane, #transactions-disposals-pane');
  if (pane) return pane.id.includes('sales') ? 'sales' : 'disposals';
  const view = element.closest('.view-panel');
  if (!view) return null;
  return view.id.replace('view-', '');
}

function clearTableFilters(name) {
  const toolbar = $(`[data-table-tools="${name}"]`);
  toolbar.querySelectorAll('[data-filter]').forEach((control) => { control.value = ''; });
  const search = $('[data-search]', toolbar);
  if (search) search.value = '';
  state.tables[name].sortKey = null;
  state.tables[name].direction = null;
  state.tables[name].page = 1;
  renderTable(name);
}

function renderPaginationPage(button) {
  const root = button.closest('[data-pagination]');
  const name = root.dataset.pagination;
  const filtered = filteredRows(name);
  const count = name === 'sales' && state.groupBySale ? groupSales(filtered).length : filtered.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  state.tables[name].page = Math.max(1, Math.min(pages, Number(button.dataset.page)));
  if (name === 'inventory') renderInventory();
  else if (name === 'expiry') renderExpiry();
  else if (name === 'reports') renderReports();
  else if (name === 'sales') renderSales();
  else renderDisposals();
}

async function evaluateStatuses(button) {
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

async function refreshSummary(button) {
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

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('freshtrack-theme', theme);
  const dark = theme === 'dark';
  $('#theme-toggle').setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} mode`);
  $('#theme-label').textContent = `${dark ? 'Light' : 'Dark'} mode`;
  $('#login-theme-toggle').textContent = `Use ${dark ? 'light' : 'dark'} theme`;
}

function openDeductionDialog() {
  $('#deduction-error').hidden = true;
  $('#deduction-form').reset();
  $('#sale-reference-field').hidden = false;
  $('#sale-reference-field input').required = $('#deduction-type').value === 'Point of Sale';
  if (typeof $('#deduction-dialog').showModal === 'function') $('#deduction-dialog').showModal();
  else showNotice('Your browser does not support the stock deduction dialog.', 'error');
}

async function submitDeduction(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = $('#submit-deduction');
  const errorBox = $('#deduction-error');
  const formData = new FormData(form);
  const payload = {
    product_id: Number(formData.get('product_id')),
    quantity: Number(formData.get('quantity')),
    deduction_type: String(formData.get('deduction_type')),
  };
  const saleReference = String(formData.get('sale_reference') || '').trim();
  if (payload.deduction_type === 'Point of Sale') payload.sale_reference = saleReference;
  else if (saleReference) payload.sale_reference = saleReference;

  submitButton.disabled = true;
  errorBox.hidden = true;
  try {
    await apiRequest('/deductions', { method: 'POST', body: JSON.stringify(payload) });
    $('#deduction-dialog').close();
    await loadData({ keepNotice: true });
    showNotice('Stock deduction completed.', 'success');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

async function submitLogin(event) {
  event.preventDefault();
  const username = $('#login-username').value.trim();
  const password = $('#login-password').value;
  const error = $('#login-error');
  const button = $('#login-submit');
  error.hidden = true;
  if (!username || !password) {
    error.textContent = 'Enter your username and password.';
    error.hidden = false;
    return;
  }

  button.disabled = true;
  try {
    const result = await apiRequest('/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    $('#login-form').reset();
    setSignedInUser(result.user);
    await loadData();
  } catch (requestError) {
    error.textContent = requestError.status === 401
      ? 'Invalid username or password.'
      : requestError.message === 'Failed to fetch'
        ? 'Cannot reach the FreshTrack API. Check that the backend is running.'
        : requestError.message;
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
}

async function signOut() {
  const button = $('#logout-button');
  button.disabled = true;
  try {
    await apiRequest('/logout', { method: 'POST' });
    showLoginScreen();
  } catch (error) {
    showNotice(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function initializeApp() {
  setTheme(localStorage.getItem('freshtrack-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  setTransactionTab('sales');
  setConnection(false);
  try {
    const result = await apiRequest('/me');
    setSignedInUser(result.user);
    await loadData();
  } catch (error) {
    if (error.status === 401) showLoginScreen();
    else showLoginScreen('Cannot reach the FreshTrack API. Check that the backend is running.');
  }
}

function findBatch(batchId) {
  return state.batches.find((batch) => Number(batch.batch_id) === Number(batchId))
    || state.risks.find((batch) => Number(batch.batch_id) === Number(batchId))
    || null;
}

function setDisposalSummary(batch) {
  const costValue = Number(batch.remaining_quantity) * Number(batch.unit_cost);
  const fields = [
    ['Product', batch.product_name],
    ['SKU', batch.sku],
    ['Batch', batch.batch_number],
    ['Expires', formatDate(batch.expiration_date)],
    ['Quantity on hand', `${formatNumber(batch.remaining_quantity)} ${batch.unit_of_measure || 'units'}`],
    ['Value at cost', formatMoney(costValue)],
  ];
  $('#disposal-batch-summary').innerHTML = fields.map(([label, value]) =>
    `<div class="batch-summary-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`
  ).join('');
}

function openDisposalDialog(batchId) {
  const batch = findBatch(batchId);
  if (!batch || Number(batch.remaining_quantity) <= 0) {
    showNotice('This batch has no stock left to remove. Refresh the page and try again.', 'error');
    return;
  }
  state.disposalBatch = batch;
  $('#disposal-form').reset();
  $('#disposal-error').hidden = true;
  $('#disposal-quantity').min = '1';
  $('#disposal-quantity').max = String(Number(batch.remaining_quantity));
  $('#disposal-quantity').value = '';
  setDisposalSummary(batch);
  updateRecipientField();
  $('#disposal-dialog').showModal();
}

function updateRecipientField() {
  const action = $('#disposal-action');
  const expired = isExpiredBatch(state.disposalBatch || {});
  ['Donated', 'Liquidated'].forEach((value) => {
    action.querySelector(`option[value="${value}"]`).disabled = expired;
  });
  $('#expired-action-note').hidden = !expired;
  if (expired && ['Donated', 'Liquidated'].includes(action.value)) {
    action.value = 'Discarded';
    showDisposalError('Expired batches cannot be donated or liquidated.');
  }
  const required = action.value !== 'Discarded';
  $('#recipient-field').hidden = !required;
  $('#disposal-recipient').required = required;
}

function showDisposalError(message) {
  const error = $('#disposal-error');
  error.textContent = message;
  error.hidden = false;
}

async function submitDisposal(event) {
  event.preventDefault();
  const batch = state.disposalBatch;
  const error = $('#disposal-error');
  const button = $('#submit-disposal');
  const action = $('#disposal-action').value;
  const quantity = Number($('#disposal-quantity').value);
  const recipient = $('#disposal-recipient').value.trim();
  error.hidden = true;

  if (!batch) return showDisposalError('Choose an inventory batch before recording this action.');
  if (['Donated', 'Liquidated'].includes(action) && isExpiredBatch(batch)) {
    return showDisposalError('Expired batches cannot be donated or liquidated.');
  }
  if (!Number.isInteger(quantity) || quantity < 1) return showDisposalError('Enter a quantity of at least 1.');
  if (quantity > Number(batch.remaining_quantity)) return showDisposalError(`Only ${formatNumber(batch.remaining_quantity)} units remain in this batch.`);
  if (action !== 'Discarded' && !recipient) return showDisposalError('Enter the recipient name for this donation or liquidation.');

  button.disabled = true;
  try {
    const result = await apiRequest('/disposals', {
      method: 'POST',
      body: JSON.stringify({
        batch_id: Number(batch.batch_id),
        quantity,
        action_taken: action,
        recipient_name: recipient,
        reason_notes: $('#disposal-reason').value.trim(),
      }),
    });
    $('#disposal-dialog').close();
    state.disposalBatch = null;
    const dataRefreshed = await loadData({ keepNotice: true });
    const actionLabel = { Discarded: 'Discarded', Donated: 'Donated', Liquidated: 'Liquidated' }[result.action_taken];
    const refreshWarnings = [
      result.report_refreshed === false ? 'Monthly report refresh failed.' : '',
      !dataRefreshed ? 'Some dashboard data could not be refreshed.' : '',
    ].filter(Boolean);
    const warning = refreshWarnings.length ? ` ${refreshWarnings.join(' ')}` : '';
    showNotice(`${actionLabel} ${formatNumber(result.quantity_removed)} ${Number(result.quantity_removed) === 1 ? 'unit' : 'units'} of ${result.product_name}.${warning}`, warning ? 'error' : 'success');
  } catch (requestError) {
    showDisposalError(requestError.message);
  } finally {
    button.disabled = false;
  }
}

function setTransactionTab(tab) {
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

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.go)));
document.querySelectorAll('[data-table-tools]').forEach((toolbar) => {
  const name = toolbar.dataset.tableTools;
  $('[data-search]', toolbar)?.addEventListener('input', () => renderTable(name));
  toolbar.querySelectorAll('[data-filter]').forEach((control) => control.addEventListener('change', () => renderTable(name)));
  $('[data-clear]', toolbar).addEventListener('click', () => clearTableFilters(name));
});
document.querySelectorAll('.view-panel table thead th[data-sort-key]').forEach((header) => {
  header.querySelector('.sort-button').addEventListener('click', () => {
    const name = tableNameFromElement(header);
    if (name && state.tables[name]) cycleSort(name, header.dataset.sortKey);
  });
  header.setAttribute('aria-sort', 'none');
});
document.addEventListener('click', (event) => {
  const disposeButton = event.target.closest('[data-dispose-batch]');
  if (disposeButton) openDisposalDialog(disposeButton.dataset.disposeBatch);
  const pageButton = event.target.closest('[data-pagination] [data-page]');
  if (pageButton && !pageButton.disabled) renderPaginationPage(pageButton);
  const groupButton = event.target.closest('[data-sale-group]');
  if (groupButton) {
    const key = groupButton.dataset.saleGroup;
    if (state.expandedSales.has(key)) state.expandedSales.delete(key);
    else state.expandedSales.add(key);
    renderSales();
  }
});

$('#refresh-button').addEventListener('click', () => loadData());
$('#login-form').addEventListener('submit', submitLogin);
$('#logout-button').addEventListener('click', signOut);
$('#login-theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#evaluate-button').addEventListener('click', (event) => evaluateStatuses(event.currentTarget));
$('#evaluate-button-secondary').addEventListener('click', (event) => evaluateStatuses(event.currentTarget));
$('#summary-refresh').addEventListener('click', (event) => refreshSummary(event.currentTarget));
$('#open-deduction').addEventListener('click', openDeductionDialog);
$('#close-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#cancel-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#deduction-form').addEventListener('submit', submitDeduction);
$('#deduction-type').addEventListener('change', (event) => {
  const isSale = event.currentTarget.value === 'Point of Sale';
  $('#sale-reference-field').hidden = !isSale;
  $('#sale-reference-field input').required = isSale;
});
$('#close-disposal').addEventListener('click', () => $('#disposal-dialog').close());
$('#cancel-disposal').addEventListener('click', () => $('#disposal-dialog').close());
$('#disposal-form').addEventListener('submit', submitDisposal);
$('#disposal-action').addEventListener('change', updateRecipientField);
$('#disposal-quantity').addEventListener('input', () => {
  $('#disposal-error').hidden = true;
});
$('#disposal-recipient').addEventListener('input', () => {
  $('#disposal-error').hidden = true;
});
$('#remove-all').addEventListener('click', () => {
  if (state.disposalBatch) $('#disposal-quantity').value = String(Number(state.disposalBatch.remaining_quantity));
});
document.querySelectorAll('[data-transaction-tab]').forEach((button) => button.addEventListener('click', () => setTransactionTab(button.dataset.transactionTab)));
$('#group-by-sale').addEventListener('change', (event) => {
  state.groupBySale = event.currentTarget.checked;
  state.expandedSales.clear();
  resetPage('sales');
  renderSales();
});
$('#theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#sale-reference-field input').required = true;
initializeApp();
