import {
  state,
  $,
  escapeHtml,
  formatNumber,
  formatMoney,
  formatDate,
  showNotice,
  isExpiredBatch,
} from './state.js';
import { apiRequest } from './api.js';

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

function showDisposalError(message) {
  const error = $('#disposal-error');
  error.textContent = message;
  error.hidden = false;
}

export function openDisposalDialog(batchId) {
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

export function updateRecipientField() {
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

export async function submitDisposal(event, loadData) {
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

  const productName = String(batch.product_name || 'Unknown product').replace(/[\r\n]/g, ' ');
  const batchNumber = String(batch.batch_number || 'Unknown batch').replace(/[\r\n]/g, ' ');
  const unit = String(batch.unit_of_measure || 'units').replace(/[\r\n]/g, ' ');
  const remainingQuantity = Number(batch.remaining_quantity) - quantity;
  const confirmed = window.confirm([
    'Confirm this inventory action?',
    `Action: ${action}`,
    `Product: ${productName}`,
    `Batch: ${batchNumber}`,
    `Quantity to remove: ${formatNumber(quantity)} ${unit}`,
    `Remaining stock: ${formatNumber(remainingQuantity)} ${unit}`,
  ].join('\n'));
  if (!confirmed) return;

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
    showNotice(
      `${actionLabel} ${formatNumber(result.quantity_removed)} ${Number(result.quantity_removed) === 1 ? 'unit' : 'units'} of ${result.product_name}. Remaining quantity in batch ${batchNumber}: ${formatNumber(result.remaining_quantity)} ${unit}.${warning}`,
      warning ? 'error' : 'success'
    );
  } catch (requestError) {
    showDisposalError(requestError.message);
  } finally {
    button.disabled = false;
  }
}
