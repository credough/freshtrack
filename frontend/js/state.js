export const pageSize = 25;

export const state = {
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
  activeView: 'overview',
  activeTransactionTab: 'sales',
  overviewSearch: '',
  overviewFilter: 'all',
  selectedBatchId: null,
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

export const viewCopy = {
  overview: ['Overview', 'A clear view of today’s perishable stock and FEFO priorities.'],
  inventory: ['Inventory', 'Search batches, monitor stock levels, and inspect lot status.'],
  expiry: ['Expiry Risk', 'Prioritize perishable batches that may expire before they sell.'],
  transactions: ['Stock Deduction & Disposal Logs', 'Review FEFO sales deductions, disposals, donations, and liquidations.'],
  reports: ['Monthly Reports', 'Analyze monthly retail demand, spoilage losses, and donation outcomes.'],
};

export const $ = (selector, root = document) => root.querySelector(selector);
export const riskOrder = { Expired: 0, Critical: 1, 'At Risk': 2, 'Use Soon': 3, Fresh: 4 };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value) || 0);
}

export function formatMoney(value) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'PHP' }).format(Number(value) || 0);
}

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function daysText(value) {
  const days = Number(value);
  if (!Number.isFinite(days)) return '—';
  if (days === 0) return 'Today';
  const count = Math.abs(days);
  const unit = `${formatNumber(count)} ${count === 1 ? 'day' : 'days'}`;
  return days < 0 ? `${unit} overdue` : unit;
}

export function greetingPrefix() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function userFirstName(fullName) {
  const cleaned = String(fullName || '').trim();
  if (!cleaned) return 'there';
  return cleaned.split(/\s+/)[0];
}

export function userInitials(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'FT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function showNotice(message, type = '') {
  const notice = $('#notice');
  notice.textContent = message;
  notice.className = `notice${type ? ` is-${type}` : ''}`;
  notice.hidden = false;
}

export function clearNotice() {
  $('#notice').hidden = true;
  $('#notice').textContent = '';
  $('#notice').className = 'notice';
}

export function canUse(action) {
  const permissions = {
    deduct: ['warehouse_manager', 'pos_service'],
    dispose: ['warehouse_manager', 'inventory_clerk'],
    evaluate: ['warehouse_manager', 'inventory_clerk'],
  };
  return permissions[action]?.includes(state.currentUser?.role_name) || false;
}

export function canView(name) {
  return state.currentUser?.role_name !== 'pos_service'
    || ['overview', 'inventory', 'expiry'].includes(name);
}

export function roleLabel(role) {
  return String(role || '').replace(/_/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function riskClass(risk) {
  return `risk-${String(risk || '').toLowerCase().replace(/\s+/g, '-')}`;
}

export function statusClass(status) {
  return `status-${String(status || '').toLowerCase().replace(/\s+/g, '-')}`;
}

export function riskBadge(risk) {
  return `<span class="risk-badge ${risk ? riskClass(risk) : ''}">${escapeHtml(risk || 'Not rated')}</span>`;
}

export function statusBadge(status) {
  return `<span class="status-badge ${statusClass(status)}">${escapeHtml(status || 'Unknown')}</span>`;
}

export function actionBadge(action) {
  const css = `action-${String(action || '').toLowerCase()}`;
  return `<span class="status-badge ${css}">${escapeHtml(action || 'Unknown')}</span>`;
}

export function productLabel(product) {
  return `<span class="product-cell"><strong>${escapeHtml(product.product_name)}</strong><span>${escapeHtml(product.sku)}</span></span>`;
}

export function productBatchCells(row) {
  return `<td>${productLabel(row)}</td><td>${escapeHtml(row.batch_number)}</td>`;
}

export function isExpiredBatch(batch) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const expirationDate = String(batch.expiration_date || '').slice(0, 10);
  return batch.batch_status === 'Expired'
    || (/^\d{4}-\d{2}-\d{2}$/.test(expirationDate) && expirationDate < today);
}

export function lowStockProductIds() {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const availableByProduct = new Map();
  state.batches.forEach((batch) => {
    if (Number(batch.remaining_quantity) <= 0
      || !['Active', 'Marked Down', 'Near Expiry'].includes(batch.batch_status)
      || !(batch.expiration_date >= today)) return;
    const productId = Number(batch.product_id);
    availableByProduct.set(productId, (availableByProduct.get(productId) || 0) + Number(batch.remaining_quantity || 0));
  });
  return new Set(state.products.filter((product) =>
    Number(product.is_active) === 1
    && (availableByProduct.get(Number(product.product_id)) || 0) < Number(product.min_threshold || 0)
  ).map((product) => Number(product.product_id)));
}

export function rowAction(batch) {
  if (!canUse('dispose') || Number(batch.remaining_quantity) <= 0) return '';
  const urgent = batch.batch_status === 'Expired' || ['Critical', 'Expired'].includes(batch.risk_tier);
  return `<button type="button" class="row-action${urgent ? ' is-urgent' : ''}" data-dispose-batch="${Number(batch.batch_id)}">Dispose / Donate</button>`;
}
