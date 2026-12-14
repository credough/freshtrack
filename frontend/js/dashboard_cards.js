import {
  state,
  $,
  escapeHtml,
  formatNumber,
  daysText,
  riskBadge,
  productLabel,
  rowAction,
} from './state.js';

export function renderMetrics() {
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

export function renderOverviewRisk() {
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
