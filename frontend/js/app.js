import {
  state,
  viewCopy,
  $,
  escapeHtml,
  showNotice,
  clearNotice,
  canUse,
  canView,
  roleLabel,
} from './state.js';
import { apiRequest, setConnection, setUnauthorizedHandler } from './api.js';
import {
  resetPage,
  cycleSort,
  tableNameFromElement,
  clearTableFilters,
  renderPaginationPage,
} from './table_utils.js';
import { renderMetrics, renderOverviewRisk } from './dashboard_cards.js';
import { renderInventory, renderExpiry, evaluateStatuses } from './batch_risk_table.js';
import { renderReports, refreshSummary, exportReportsCsv } from './monthly_analytics.js';
import { groupSales, renderSales, renderDisposals, setTransactionTab } from './transactions_table.js';
import { populateProductOptions, openDeductionDialog, submitDeduction } from './pos_simulation.js';
import { openDisposalDialog, updateRecipientField, submitDisposal } from './disposal_form.js';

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
  setPasswordVisibility(false);
}

function setPasswordVisibility(visible) {
  $('#login-password').type = visible ? 'text' : 'password';
  $('#toggle-password').textContent = visible ? 'Hide' : 'Show';
  $('#toggle-password').setAttribute('aria-pressed', String(visible));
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
  const refreshButton = $('#refresh-button');
  const refreshLabel = $('span', refreshButton);
  refreshButton.disabled = true;
  refreshLabel.textContent = 'Refreshing…';

  try {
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

    if (errors.length) showNotice(`Some information could not be loaded: ${errors[0]}`, 'error');
    else if (!keepNotice) clearNotice();
    return errors.length === 0;
  } finally {
    refreshButton.disabled = false;
    refreshLabel.textContent = 'Refresh';
  }
}

function renderTableByName(name) {
  if (name === 'inventory') renderInventory();
  else if (name === 'expiry') renderExpiry();
  else if (name === 'reports') renderReports();
  else if (name === 'sales') renderSales();
  else renderDisposals();
}

function renderTable(name) {
  resetPage(name);
  renderTableByName(name);
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('freshtrack-theme', theme);
  const dark = theme === 'dark';
  $('#theme-toggle').setAttribute('aria-label', `Switch to ${dark ? 'light' : 'dark'} mode`);
  $('#theme-label').textContent = `${dark ? 'Light' : 'Dark'} mode`;
  $('#login-theme-toggle').textContent = `Use ${dark ? 'light' : 'dark'} theme`;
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
    setPasswordVisibility(false);
    setSignedInUser(result.user);
    await loadData();
  } catch (requestError) {
    error.textContent = requestError.status === 401
      ? 'Invalid username or password.'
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
  setUnauthorizedHandler(showLoginScreen);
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

let connectionOffline = false;
let checkingConnection = false;

async function checkConnection() {
  if (checkingConnection) return;
  checkingConnection = true;
  try {
    await apiRequest('/health');
    if (connectionOffline) {
      connectionOffline = false;
      if (state.currentUser) {
        await loadData({ keepNotice: true });
        showNotice('API connection restored.', 'success');
      }
    }
  } catch (error) {
    if (error.code === 'NETWORK_ERROR') connectionOffline = true;
  } finally {
    checkingConnection = false;
  }
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => {
  const view = button.dataset.go;
  showView(view);
  if (!button.dataset.dashboardFilter) return;
  clearTableFilters(view, (name) => {
    $(`[data-table-tools="${name}"] [data-filter="${button.dataset.dashboardFilter}"]`).value = button.dataset.filterValue;
    renderTableByName(name);
  });
}));
document.querySelectorAll('[data-table-tools]').forEach((toolbar) => {
  const name = toolbar.dataset.tableTools;
  $('[data-search]', toolbar)?.addEventListener('input', () => renderTable(name));
  toolbar.querySelectorAll('[data-filter]').forEach((control) => control.addEventListener('change', () => renderTable(name)));
  $('[data-clear]', toolbar).addEventListener('click', () => clearTableFilters(name, renderTable));
});
document.querySelectorAll('.view-panel table thead th[data-sort-key]').forEach((header) => {
  header.querySelector('.sort-button').addEventListener('click', () => {
    const name = tableNameFromElement(header);
    if (name && state.tables[name]) cycleSort(name, header.dataset.sortKey, renderTable);
  });
  header.setAttribute('aria-sort', 'none');
});
document.addEventListener('click', (event) => {
  const disposeButton = event.target.closest('[data-dispose-batch]');
  if (disposeButton) openDisposalDialog(disposeButton.dataset.disposeBatch);
  const pageButton = event.target.closest('[data-pagination] [data-page]');
  if (pageButton && !pageButton.disabled) {
    renderPaginationPage(pageButton, {
      countSales: (filtered) => groupSales(filtered).length,
      onRender: renderTableByName,
    });
  }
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
$('#toggle-password').addEventListener('click', () => {
  setPasswordVisibility($('#login-password').type === 'password');
});
$('#logout-button').addEventListener('click', signOut);
$('#login-theme-toggle').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#evaluate-button').addEventListener('click', (event) => evaluateStatuses(event.currentTarget, loadData));
$('#evaluate-button-secondary').addEventListener('click', (event) => evaluateStatuses(event.currentTarget, loadData));
$('#summary-refresh').addEventListener('click', (event) => refreshSummary(event.currentTarget, loadData));
$('#reports-export').addEventListener('click', exportReportsCsv);
$('#open-deduction').addEventListener('click', openDeductionDialog);
$('#close-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#cancel-deduction').addEventListener('click', () => $('#deduction-dialog').close());
$('#deduction-form').addEventListener('submit', (event) => submitDeduction(event, loadData));
$('#deduction-type').addEventListener('change', (event) => {
  const isSale = event.currentTarget.value === 'Point of Sale';
  $('#sale-reference-field').hidden = !isSale;
  $('#sale-reference-field input').required = isSale;
});
$('#close-disposal').addEventListener('click', () => $('#disposal-dialog').close());
$('#cancel-disposal').addEventListener('click', () => $('#disposal-dialog').close());
$('#disposal-form').addEventListener('submit', (event) => submitDisposal(event, loadData));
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
window.addEventListener('online', checkConnection);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkConnection();
});
setInterval(checkConnection, 10000);
initializeApp();
