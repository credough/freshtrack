const apiProtocol = window.location.protocol === 'file:' ? 'http:' : window.location.protocol;
const defaultApiBase = `${apiProtocol}//${window.location.hostname || '127.0.0.1'}:8000`;
let apiBase = (localStorage.getItem('freshtrack-api-base') || defaultApiBase).replace(/\/+$/, '');
const state = {
  products: [],
  batches: [],
  risks: [],
  reports: [],
  loaded: { products: false, batches: false, risks: false, reports: false },
};

const viewCopy = {
  overview: ['Overview', 'A clear view of your stock and what needs attention.'],
  inventory: ['Inventory', 'Search batches, check quantities, and review stock status.'],
  expiry: ['Expiry risk', 'Prioritize batches that may expire before they sell.'],
  reports: ['Reports', 'Review monthly sales and non-retail stock outcomes.'],
};

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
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

async function apiRequest(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `Request failed (${response.status}).`);
  }
  return result;
}

function setConnection(online, detail = '') {
  $('#connection-dot').classList.toggle('is-online', online);
  $('#connection-dot').classList.toggle('is-offline', !online);
  $('#connection-label').textContent = online ? 'API connected' : 'API unavailable';
  $('#connection-detail').textContent = detail || apiBase;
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

function showView(name) {
  if (!viewCopy[name]) return;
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
  if (!risk) return '<span class="risk-badge">Not rated</span>';
  return `<span class="risk-badge ${riskClass(risk)}">${escapeHtml(risk)}</span>`;
}

function statusBadge(status) {
  return `<span class="status-badge ${statusClass(status)}">${escapeHtml(status || 'Unknown')}</span>`;
}

function productLabel(product) {
  return `<span class="product-cell"><strong>${escapeHtml(product.product_name)}</strong><span>${escapeHtml(product.sku)}</span></span>`;
}

function renderMetrics() {
  const date = new Date();
  const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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
    stockByProduct.set(batch.product_id, (stockByProduct.get(batch.product_id) || 0) + Number(batch.remaining_quantity || 0));
  });
  const lowStock = activeProducts.filter((product) =>
    (stockByProduct.get(product.product_id) || 0) < Number(product.min_threshold || 0)
  ).length;

  $('#metric-products').textContent = state.loaded.products ? formatNumber(activeProducts.length) : '—';
  $('#metric-units').textContent = state.loaded.batches ? formatNumber(units) : '—';
  $('#metric-risk').textContent = state.loaded.risks ? formatNumber(riskCount) : '—';
  $('#metric-low-stock').textContent = state.loaded.products && state.loaded.batches ? formatNumber(lowStock) : '—';
}

function renderOverviewRisk() {
  const rows = state.risks.slice(0, 6);
  $('#overview-risk-rows').innerHTML = !state.loaded.risks
    ? '<tr><td colspan="4" class="empty-cell">Expiry data could not be loaded.</td></tr>'
    : rows.length ? rows.map((item) => `
    <tr>
      <td>${productLabel(item)}</td>
      <td>${escapeHtml(item.batch_number)}</td>
      <td>${Number(item.days_to_expiry) < 0 ? `${Math.abs(Number(item.days_to_expiry))} days overdue` : `${formatNumber(item.days_to_expiry)} days`}</td>
      <td>${riskBadge(item.risk_tier)}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="empty-cell">No batches currently need expiry tracking.</td></tr>';
}

function renderInventory() {
  const search = $('#inventory-search').value.trim().toLowerCase();
  const selectedStatus = $('#status-filter').value;
  const risksByBatch = new Map(state.risks.map((item) => [String(item.batch_id), item]));
  const batches = state.batches.filter((batch) => {
    const matchesStatus = !selectedStatus || batch.batch_status === selectedStatus;
    const searchText = `${batch.product_name} ${batch.sku} ${batch.batch_number}`.toLowerCase();
    return matchesStatus && (!search || searchText.includes(search));
  });

  $('#inventory-count').textContent = `${formatNumber(batches.length)} ${batches.length === 1 ? 'batch' : 'batches'} shown`;
  $('#inventory-rows').innerHTML = !state.loaded.batches
    ? '<tr><td colspan="6" class="empty-cell">Inventory could not be loaded.</td></tr>'
    : batches.length ? batches.map((batch) => {
    const risk = risksByBatch.get(String(batch.batch_id));
    return `<tr>
      <td>${productLabel(batch)}</td>
      <td>${escapeHtml(batch.batch_number)}</td>
      <td>${statusBadge(batch.batch_status)}</td>
      <td>${formatNumber(batch.remaining_quantity)} ${escapeHtml(batch.unit_of_measure || '')}</td>
      <td>${formatDate(batch.expiration_date)}</td>
      <td>${risk ? riskBadge(risk.risk_tier) : '<span class="risk-badge">—</span>'}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="6" class="empty-cell">No batches match your search.</td></tr>';
}

function renderExpiry() {
  $('#expiry-rows').innerHTML = !state.loaded.risks
    ? '<tr><td colspan="6" class="empty-cell">Expiry data could not be loaded.</td></tr>'
    : state.risks.length ? state.risks.map((item) => `
    <tr>
      <td>${productLabel(item)}</td>
      <td>${escapeHtml(item.batch_number)}</td>
      <td>${formatNumber(item.remaining_quantity)} ${escapeHtml(item.unit_of_measure || '')}</td>
      <td>${Number(item.days_to_expiry) < 0 ? `${Math.abs(Number(item.days_to_expiry))} days overdue` : `${formatNumber(item.days_to_expiry)} days`}</td>
      <td>${formatNumber(item.projected_waste_units)} units <span class="muted-inline">(${formatMoney(item.projected_waste_value)})</span></td>
      <td>${riskBadge(item.risk_tier)}</td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty-cell">No expiry risk data is available.</td></tr>';
}

function renderReports() {
  $('#report-rows').innerHTML = !state.loaded.reports
    ? '<tr><td colspan="7" class="empty-cell">Report data could not be loaded.</td></tr>'
    : state.reports.length ? state.reports.map((report) => `
    <tr>
      <td>${escapeHtml(report.report_year)}-${String(report.report_month).padStart(2, '0')}</td>
      <td>${productLabel(report)}</td>
      <td>${formatNumber(report.total_sales_qty)}</td>
      <td>${formatMoney(report.total_sales_revenue)}</td>
      <td>${formatNumber(report.discarded_qty)}</td>
      <td>${formatNumber(report.donated_qty)}</td>
      <td>${formatNumber(report.liquidated_qty)}</td>
    </tr>`).join('') : '<tr><td colspan="7" class="empty-cell">No monthly report yet. Use “Refresh report” to build it.</td></tr>';
}

function renderAll() {
  renderMetrics();
  renderOverviewRisk();
  renderInventory();
  renderExpiry();
  renderReports();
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

async function loadData() {
  clearNotice();
  $('#refresh-button').disabled = true;

  const requests = await Promise.allSettled([
    apiRequest('/products'),
    apiRequest('/batches'),
    apiRequest('/expiry-risk'),
    apiRequest('/summary'),
  ]);
  const [products, batches, risks, reports] = requests;
  const errors = [];

  if (products.status === 'fulfilled') {
    state.products = products.value.data || [];
    state.loaded.products = true;
  }
  else errors.push(products.reason.message);
  if (batches.status === 'fulfilled') {
    state.batches = batches.value.data || [];
    state.loaded.batches = true;
  }
  else errors.push(batches.reason.message);
  if (risks.status === 'fulfilled') {
    state.risks = risks.value.data || [];
    state.loaded.risks = true;
  }
  else errors.push(risks.reason.message);
  if (reports.status === 'fulfilled') {
    state.reports = reports.value.data || [];
    state.loaded.reports = true;
  }
  else errors.push(reports.reason.message);

  const connected = requests.some((result) => result.status === 'fulfilled');
  setConnection(connected);
  renderAll();
  $('#last-updated').textContent = `Updated ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date())}`;
  $('#refresh-button').disabled = false;

  if (errors.length) {
    showNotice(`Some information could not be loaded: ${errors[0]}`, 'error');
  } else {
    clearNotice();
  }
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
    const response = await apiRequest('/summary');
    state.reports = response.data || [];
    state.loaded.reports = true;
    renderReports();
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
}

function openDeductionDialog() {
  $('#deduction-error').hidden = true;
  $('#deduction-form').reset();
  $('#sale-reference-field').hidden = false;
  $('#sale-reference-field input').required = $('#deduction-type').value === 'Point of Sale';
  if (typeof $('#deduction-dialog').showModal === 'function') {
    $('#deduction-dialog').showModal();
  } else {
    showNotice('Your browser does not support the stock deduction dialog.', 'error');
  }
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
    processed_by: Number(formData.get('processed_by')),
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
    await loadData();
    showNotice('Stock deduction completed.', 'success');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
}

document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => showView(button.dataset.view));
});

document.querySelectorAll('[data-go]').forEach((button) => {
  button.addEventListener('click', () => showView(button.dataset.go));
});

$('#refresh-button').addEventListener('click', loadData);
$('#evaluate-button').addEventListener('click', (event) => evaluateStatuses(event.currentTarget));
$('#evaluate-button-secondary').addEventListener('click', (event) => evaluateStatuses(event.currentTarget));
$('#summary-refresh').addEventListener('click', (event) => refreshSummary(event.currentTarget));
$('#open-deduction').addEventListener('click', openDeductionDialog);
$('#close-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#cancel-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#deduction-form').addEventListener('submit', submitDeduction);
$('#inventory-search').addEventListener('input', renderInventory);
$('#status-filter').addEventListener('change', renderInventory);
$('#deduction-type').addEventListener('change', (event) => {
  const isSale = event.currentTarget.value === 'Point of Sale';
  $('#sale-reference-field').hidden = !isSale;
  $('#sale-reference-field input').required = isSale;
});
$('#theme-toggle').addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

setTheme(localStorage.getItem('freshtrack-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#sale-reference-field input').required = true;
setConnection(false);
loadData();
