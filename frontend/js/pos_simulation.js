import { state, $, escapeHtml, showNotice } from './state.js';
import { apiRequest } from './api.js';

export function populateProductOptions() {
  const select = $('#deduction-product');
  const currentValue = select.value;
  select.innerHTML = '<option value="">Choose a product</option>' + state.products.map((product) =>
    `<option value="${Number(product.product_id)}">${escapeHtml(product.product_name)} (${escapeHtml(product.sku)})</option>`
  ).join('');
  if (currentValue) select.value = currentValue;
}

export function openDeductionDialog(preselectedProductId = null) {
  $('#deduction-error').hidden = true;
  $('#deduction-form').reset();
  if (preselectedProductId) {
    $('#deduction-product').value = String(Number(preselectedProductId));
  }
  $('#sale-reference-field').hidden = false;
  $('#sale-reference-field input').required = $('#deduction-type').value === 'Point of Sale';
  if (typeof $('#deduction-dialog').showModal === 'function') $('#deduction-dialog').showModal();
  else showNotice('Your browser does not support the stock deduction dialog.', 'error');
}

export async function submitDeduction(event, loadData) {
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
