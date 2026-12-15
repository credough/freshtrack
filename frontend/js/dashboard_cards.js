import {
  state,
  $,
  escapeHtml,
  formatNumber,
  formatMoney,
  formatDate,
  daysText,
  greetingPrefix,
  userFirstName,
  canUse,
  riskOrder,
  riskBadge,
  statusBadge,
  isExpiredBatch,
  lowStockProductIds,
} from './state.js';

let expiryHealthChart = null;
let atRiskProductsChart = null;

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function chartPalette() {
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    text: dark ? '#EEF3EF' : '#18201C',
    muted: dark ? '#A4B2AA' : '#4E5B54',
    grid: dark ? 'rgba(238, 243, 239, 0.1)' : 'rgba(24, 32, 28, 0.08)',
    tooltipBg: dark ? '#0F1512' : '#141A17',
    sage: '#2D6A4F',
    amber: '#D9822B',
    terracotta: '#C04A3A',
    slate: '#2C5E8A',
  };
}

function usableBatches() {
  const today = todayIso();
  return state.batches.filter((batch) =>
    Number(batch.remaining_quantity) > 0
    && ['Active', 'Marked Down', 'Near Expiry'].includes(batch.batch_status)
    && batch.expiration_date >= today
  );
}

function healthBreakdown() {
  let safe = 0;
  let expiringSoon = 0;
  let critical = 0;

  state.risks.forEach((item) => {
    const tier = item.risk_tier;
    if (tier === 'Expired' || tier === 'Critical') {
      critical += 1;
    } else if (tier === 'At Risk' || tier === 'Use Soon') {
      expiringSoon += 1;
    } else {
      safe += 1;
    }
  });

  return { safe, expiringSoon, critical };
}

function immediateFefoCounts() {
  let expiring3d = 0;
  let expiredDisposal = 0;

  state.risks.forEach((item) => {
    const days = Number(item.days_to_expiry);
    if (item.batch_status === 'Expired' || item.risk_tier === 'Expired' || (Number.isFinite(days) && days < 0)) {
      expiredDisposal += 1;
    } else if (Number.isFinite(days) && days >= 0 && days <= 3) {
      expiring3d += 1;
    }
  });

  return { expiring3d, expiredDisposal };
}

export function renderOverviewGreeting() {
  if (state.activeView !== 'overview') return;

  const firstName = userFirstName(state.currentUser?.full_name);
  $('#page-title').textContent = `${greetingPrefix()}, ${firstName}`;

  if (!state.loaded.batches || !state.loaded.risks) {
    $('#page-subtitle').textContent = 'Checking today’s perishable stock and FEFO rotation priorities…';
    return;
  }

  const active = usableBatches();
  const units = active.reduce((sum, batch) => sum + Number(batch.remaining_quantity || 0), 0);
  const { expiring3d, expiredDisposal } = immediateFefoCounts();
  const urgentTotal = expiring3d + expiredDisposal;

  if (urgentTotal > 0) {
    $('#page-subtitle').textContent =
      `${formatNumber(urgentTotal)} ${urgentTotal === 1 ? 'batch needs' : 'batches need'} immediate FEFO action today · ${formatNumber(units)} usable units across ${formatNumber(active.length)} active batches.`;
  } else {
    $('#page-subtitle').textContent =
      `All perishable stock is within safe shelf life · ${formatNumber(units)} usable units across ${formatNumber(active.length)} active batches.`;
  }
}

export function renderMetrics() {
  const active = usableBatches();
  const activeProducts = state.products.filter((product) => Number(product.is_active) === 1);
  const units = active.reduce((total, batch) => total + Number(batch.remaining_quantity || 0), 0);
  const lowStock = lowStockProductIds().size;
  const { safe, expiringSoon, critical } = healthBreakdown();
  const { expiring3d, expiredDisposal } = immediateFefoCounts();

  $('#metric-products').textContent = state.loaded.products ? formatNumber(activeProducts.length) : '—';
  $('#metric-active-batches').textContent = state.loaded.batches ? formatNumber(active.length) : '—';
  $('#metric-low-stock').textContent = state.loaded.products && state.loaded.batches ? formatNumber(lowStock) : '—';
  $('#metric-units-note').textContent = state.loaded.batches
    ? `${formatNumber(units)} usable units currently on hand`
    : 'Usable stock across active batches';

  $('#metric-expiring-3d').textContent = state.loaded.risks ? formatNumber(expiring3d) : '—';
  $('#metric-expired-disposal').textContent = state.loaded.risks ? formatNumber(expiredDisposal) : '—';

  $('#health-safe').textContent = state.loaded.risks ? formatNumber(safe) : '—';
  $('#health-expiring').textContent = state.loaded.risks ? formatNumber(expiringSoon) : '—';
  $('#health-critical').textContent = state.loaded.risks ? formatNumber(critical) : '—';

  renderOverviewGreeting();
  renderOverviewCharts();
}

function buildTopAtRiskProducts() {
  const today = todayIso();
  const usableByProduct = new Map();
  const onHandByProduct = new Map();

  state.batches.forEach((batch) => {
    const qty = Number(batch.remaining_quantity || 0);
    if (qty <= 0 || batch.batch_status === 'Depleted') return;
    const pid = Number(batch.product_id);
    onHandByProduct.set(pid, (onHandByProduct.get(pid) || 0) + qty);
    if (['Active', 'Marked Down', 'Near Expiry'].includes(batch.batch_status) && batch.expiration_date >= today) {
      usableByProduct.set(pid, (usableByProduct.get(pid) || 0) + qty);
    }
  });

  const riskByProduct = new Map();
  state.risks.forEach((item) => {
    const pid = Number(item.product_id);
    const days = Number(item.days_to_expiry);
    const existing = riskByProduct.get(pid);
    if (!existing) {
      riskByProduct.set(pid, {
        nearestDays: Number.isFinite(days) ? days : 999,
        worstTier: item.risk_tier,
        nearestBatch: item.batch_number,
        nearestQty: Number(item.remaining_quantity || 0),
      });
      return;
    }
    if (Number.isFinite(days) && days < existing.nearestDays) {
      existing.nearestDays = days;
      existing.nearestBatch = item.batch_number;
      existing.nearestQty = Number(item.remaining_quantity || 0);
    }
    if ((riskOrder[item.risk_tier] ?? 99) < (riskOrder[existing.worstTier] ?? 99)) {
      existing.worstTier = item.risk_tier;
    }
  });

  return state.products
    .filter((product) => Number(product.is_active) === 1)
    .map((product) => {
      const pid = Number(product.product_id);
      const usableQty = usableByProduct.get(pid) || 0;
      const onHandQty = onHandByProduct.get(pid) || 0;
      const minThreshold = Number(product.min_threshold || 0);
      const risk = riskByProduct.get(pid);
      const nearestDays = risk ? risk.nearestDays : 999;
      const worstTier = risk ? risk.worstTier : 'Fresh';
      const isLowStock = usableQty < minThreshold;
      return {
        product_id: pid,
        product_name: product.product_name,
        sku: product.sku,
        usableQty,
        displayQty: usableQty > 0 ? usableQty : onHandQty,
        minThreshold,
        isLowStock,
        nearestDays,
        worstTier,
        nearestBatch: risk?.nearestBatch || '—',
        stockRatio: minThreshold > 0 ? usableQty / minThreshold : 99,
      };
    })
    .filter((entry) => entry.displayQty > 0 || entry.isLowStock)
    .sort((a, b) => {
      const tierDiff = (riskOrder[a.worstTier] ?? 99) - (riskOrder[b.worstTier] ?? 99);
      if (tierDiff !== 0) return tierDiff;
      if (a.nearestDays !== b.nearestDays) return a.nearestDays - b.nearestDays;
      if (a.isLowStock !== b.isLowStock) return a.isLowStock ? -1 : 1;
      return a.stockRatio - b.stockRatio || a.displayQty - b.displayQty;
    })
    .slice(0, 5);
}

function truncateLabel(text, max = 22) {
  const value = String(text || '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function renderOverviewCharts() {
  const palette = chartPalette();

  // 1. Batch Expiry Health Doughnut Chart
  const healthCanvas = $('#overview-expiry-chart');
  const healthEmpty = $('#overview-expiry-empty');
  if (expiryHealthChart) {
    expiryHealthChart.destroy();
    expiryHealthChart = null;
  }

  const { safe, expiringSoon, critical } = healthBreakdown();
  const totalBatches = safe + expiringSoon + critical;

  if (!state.loaded.risks || totalBatches === 0 || typeof window.Chart === 'undefined') {
    healthCanvas.hidden = true;
    healthEmpty.hidden = false;
    healthEmpty.textContent = typeof window.Chart === 'undefined'
      ? 'Chart.js could not be loaded. Check your internet connection.'
      : (state.loaded.risks ? 'No active batches available to chart.' : 'Loading expiry health…');
  } else {
    healthCanvas.hidden = false;
    healthEmpty.hidden = true;
    expiryHealthChart = new window.Chart(healthCanvas, {
      type: 'doughnut',
      data: {
        labels: ['Safe', 'Expiring Soon', 'Critical'],
        datasets: [{
          data: [safe, expiringSoon, critical],
          backgroundColor: [palette.sage, palette.amber, palette.terracotta],
          borderColor: 'transparent',
          borderWidth: 2,
          hoverOffset: 6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: palette.text,
              usePointStyle: true,
              pointStyle: 'circle',
              padding: 14,
              font: { family: '"Plus Jakarta Sans", sans-serif', size: 12, weight: '600' },
            },
          },
          tooltip: {
            backgroundColor: palette.tooltipBg,
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label(ctx) {
                const count = Number(ctx.raw || 0);
                const pct = totalBatches > 0 ? Math.round((count / totalBatches) * 100) : 0;
                return ` ${ctx.label}: ${formatNumber(count)} batches (${pct}%)`;
              },
            },
          },
        },
      },
    });
  }

  // 2. Top 5 At-Risk / Low-Stock Products Horizontal Bar Chart
  const atRiskCanvas = $('#overview-atrisk-chart');
  const atRiskEmpty = $('#overview-atrisk-empty');
  if (atRiskProductsChart) {
    atRiskProductsChart.destroy();
    atRiskProductsChart = null;
  }

  const topProducts = state.loaded.products && state.loaded.batches ? buildTopAtRiskProducts() : [];

  if (!topProducts.length || typeof window.Chart === 'undefined') {
    atRiskCanvas.hidden = true;
    atRiskEmpty.hidden = false;
    atRiskEmpty.textContent = typeof window.Chart === 'undefined'
      ? 'Chart.js could not be loaded. Check your internet connection.'
      : (state.loaded.batches ? 'No at-risk or low-stock products detected.' : 'Loading product stock priorities…');
  } else {
    atRiskCanvas.hidden = false;
    atRiskEmpty.hidden = true;
    atRiskProductsChart = new window.Chart(atRiskCanvas, {
      type: 'bar',
      data: {
        labels: topProducts.map((item) => truncateLabel(item.product_name, 22)),
        datasets: [{
          label: 'Remaining Units',
          data: topProducts.map((item) => item.displayQty),
          backgroundColor: topProducts.map((item) => {
            if (item.worstTier === 'Expired' || item.worstTier === 'Critical') return palette.terracotta;
            if (item.worstTier === 'At Risk' || item.isLowStock) return palette.amber;
            return palette.slate;
          }),
          borderRadius: 7,
          barThickness: 22,
        }],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: palette.tooltipBg,
            padding: 11,
            cornerRadius: 10,
            callbacks: {
              title(items) {
                const item = topProducts[items[0].dataIndex];
                return item ? `${item.product_name} (${item.sku})` : '';
              },
              label(ctx) {
                const item = topProducts[ctx.dataIndex];
                const expiry = item.nearestDays < 999 ? daysText(item.nearestDays) : 'No active batch';
                return [
                  ` Remaining: ${formatNumber(item.displayQty)} units (Min: ${formatNumber(item.minThreshold)})`,
                  ` Nearest expiry: ${expiry} · Risk: ${item.worstTier}`,
                ];
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: palette.grid },
            ticks: {
              color: palette.muted,
              font: { family: '"Plus Jakarta Sans", sans-serif', size: 11 },
            },
          },
          y: {
            grid: { display: false },
            ticks: {
              color: palette.text,
              font: { family: '"Plus Jakarta Sans", sans-serif', size: 11.5, weight: '600' },
            },
          },
        },
      },
    });
  }
}

function countdownMeta(item) {
  const days = Number(item.days_to_expiry);
  if (item.batch_status === 'Expired' || item.risk_tier === 'Expired' || (Number.isFinite(days) && days < 0)) {
    const overdue = Number.isFinite(days) ? Math.abs(days) : 0;
    return {
      label: overdue > 0 ? `Expired ${overdue}d ago` : 'Expired',
      pillClass: 'countdown-critical',
      rowClass: 'is-urgent-item',
    };
  }
  if (days === 0) {
    return { label: 'Expires today', pillClass: 'countdown-critical', rowClass: 'is-urgent-item' };
  }
  if (days <= 3 || item.risk_tier === 'Critical') {
    return {
      label: `${formatNumber(days)} ${days === 1 ? 'day' : 'days'} left`,
      pillClass: 'countdown-critical',
      rowClass: 'is-urgent-item',
    };
  }
  if (days <= 7 || item.risk_tier === 'At Risk' || item.risk_tier === 'Use Soon') {
    return {
      label: `${formatNumber(days)} days left`,
      pillClass: 'countdown-warning',
      rowClass: 'is-warn-item',
    };
  }
  return {
    label: `${formatNumber(days)} days left`,
    pillClass: 'countdown-safe',
    rowClass: 'is-safe-item',
  };
}

function filteredFefoBatches() {
  const search = state.overviewSearch.trim().toLowerCase();
  const filter = state.overviewFilter;
  const lowStockIds = filter === 'low-stock' ? lowStockProductIds() : null;

  return [...state.risks]
    .sort((a, b) => Number(a.days_to_expiry) - Number(b.days_to_expiry) || Number(a.batch_id) - Number(b.batch_id))
    .filter((item) => {
      if (search) {
        const matches = [item.product_name, item.sku, item.batch_number, item.supplier_name, item.category_name]
          .some((field) => String(field ?? '').toLowerCase().includes(search));
        if (!matches) return false;
      }
      if (filter === 'expiring') {
        const days = Number(item.days_to_expiry);
        return (Number.isFinite(days) && days >= 0 && days <= 7) || ['At Risk', 'Use Soon'].includes(item.risk_tier);
      }
      if (filter === 'critical') {
        const days = Number(item.days_to_expiry);
        return ['Critical', 'Expired'].includes(item.risk_tier) || (Number.isFinite(days) && days <= 3);
      }
      if (filter === 'low-stock') {
        return lowStockIds.has(Number(item.product_id));
      }
      return true;
    });
}

export function renderBatchDetails(batch) {
  const container = $('#batch-detail-card');
  if (!batch) {
    container.innerHTML = '<div class="empty-panel">Select a batch from the FEFO priority list to inspect lot details and actions.</div>';
    return;
  }

  const expired = isExpiredBatch(batch);
  const canDeduct = canUse('deduct') && !expired && Number(batch.remaining_quantity) > 0;
  const canDispose = canUse('dispose') && Number(batch.remaining_quantity) > 0;
  const burnRate = Number(batch.avg_daily_burn_rate || 0);
  const projectedWaste = Number(batch.projected_waste_units || 0);
  const projectedWasteVal = Number(batch.projected_waste_value || 0);

  container.innerHTML = `
    <div class="batch-detail-top">
      <div>
        <h3>${escapeHtml(batch.product_name)}</h3>
        <p class="batch-detail-sub">${escapeHtml(batch.category_name || 'Perishable')} · SKU ${escapeHtml(batch.sku)}</p>
      </div>
      <span class="batch-code-pill">${escapeHtml(batch.batch_number)}</span>
    </div>

    <div class="batch-pill-row">
      ${statusBadge(batch.batch_status)}
      ${riskBadge(batch.risk_tier)}
    </div>

    <div class="batch-meta-grid">
      <div class="batch-meta-item">
        <span>Supplier</span>
        <strong>${escapeHtml(batch.supplier_name || 'Not recorded')}</strong>
      </div>
      <div class="batch-meta-item">
        <span>Remaining Quantity</span>
        <strong>${formatNumber(batch.remaining_quantity)} / ${formatNumber(batch.initial_quantity)} ${escapeHtml(batch.unit_of_measure || 'units')}</strong>
      </div>
      <div class="batch-meta-item">
        <span>Expiration Date</span>
        <strong>${formatDate(batch.expiration_date)} (${daysText(batch.days_to_expiry)})</strong>
      </div>
      <div class="batch-meta-item">
        <span>Selling Price / Unit Cost</span>
        <strong>${formatMoney(batch.effective_selling_price)} / ${formatMoney(batch.unit_cost)}</strong>
      </div>
      <div class="batch-meta-item">
        <span>7-Day Daily Burn Rate</span>
        <strong>${burnRate > 0 ? `${formatNumber(burnRate)} units/day` : 'No recent sales'}</strong>
      </div>
      <div class="batch-meta-item">
        <span>Projected Waste</span>
        <strong>${formatNumber(projectedWaste)} units (${formatMoney(projectedWasteVal)})</strong>
      </div>
    </div>

    <div class="batch-detail-actions">
      ${canDeduct ? `<button type="button" class="button button-primary" data-deduct-product="${Number(batch.product_id)}">Deduct Stock (FEFO)</button>` : ''}
      ${canDispose ? `<button type="button" class="button ${expired ? 'button-terracotta' : 'button-secondary'}" data-dispose-batch="${Number(batch.batch_id)}">${expired ? 'Dispose Expired Batch' : 'Dispose / Donate'}</button>` : ''}
      <button type="button" class="button button-secondary" data-go="expiry">View in Expiry Risk</button>
    </div>
  `;
}

export function selectOverviewBatch(batchId) {
  state.selectedBatchId = Number(batchId);
  renderOverviewRisk();
}

export function renderOverviewRisk() {
  const listEl = $('#fefo-queue-list');
  const subtitleEl = $('#fefo-queue-subtitle');

  if (!state.loaded.risks) {
    listEl.innerHTML = '<div class="empty-panel">Expiry priority queue could not be loaded. Check the API connection.</div>';
    renderBatchDetails(null);
    return;
  }

  const filtered = filteredFefoBatches();
  const topFive = filtered.slice(0, 5);

  const filterNames = {
    all: 'All on-hand batches',
    expiring: 'Expiring Soon filter',
    critical: 'Critical & Expired filter',
    'low-stock': 'Low Stock products filter',
  };
  subtitleEl.textContent = `${filterNames[state.overviewFilter] || 'All batches'} · Showing ${topFive.length} of ${formatNumber(filtered.length)} matching`;

  if (!topFive.length) {
    listEl.innerHTML = '<div class="empty-panel">No batches match the active search or quick filter.</div>';
    renderBatchDetails(null);
    return;
  }

  let selected = topFive.find((item) => Number(item.batch_id) === Number(state.selectedBatchId));
  if (!selected) {
    selected = topFive[0];
    state.selectedBatchId = Number(selected.batch_id);
  }

  listEl.innerHTML = topFive.map((item) => {
    const isSelected = Number(item.batch_id) === Number(selected.batch_id);
    const meta = countdownMeta(item);
    return `
      <button
        type="button"
        role="option"
        aria-selected="${isSelected}"
        class="fefo-item ${meta.rowClass}${isSelected ? ' is-selected' : ''}"
        data-select-batch="${Number(item.batch_id)}"
      >
        <span class="fefo-item-body">
          <strong>${escapeHtml(item.product_name)}</strong>
          <span>Batch ${escapeHtml(item.batch_number)} · ${formatNumber(item.remaining_quantity)} ${escapeHtml(item.unit_of_measure || 'units')} left</span>
        </span>
        <span class="countdown-pill ${meta.pillClass}">${escapeHtml(meta.label)}</span>
      </button>
    `;
  }).join('');

  renderBatchDetails(selected);
}
