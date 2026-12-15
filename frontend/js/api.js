import { $, showNotice } from './state.js';

const apiProtocol = window.location.protocol === 'file:' ? 'http:' : window.location.protocol;
const defaultApiBase = `${apiProtocol}//${window.location.hostname || '127.0.0.1'}:8000`;
export const apiBase = (localStorage.getItem('freshtrack-api-base') || defaultApiBase).replace(/\/+$/, '');

let unauthorizedHandler = () => {};

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export function setConnection(online) {
  $('#connection-dot').classList.toggle('is-online', online);
  $('#connection-dot').classList.toggle('is-offline', !online);
  $('#connection-label').textContent = online ? 'API connected' : 'API unavailable';
  $('#connection-detail').textContent = apiBase;
}

export async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    setConnection(false);
    const networkError = new Error('Cannot reach the FreshTrack API. Check that the backend is running.');
    networkError.code = 'NETWORK_ERROR';
    throw networkError;
  }
  setConnection(true);
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/login' && path !== '/me') {
    unauthorizedHandler('Your session has expired. Sign in again.');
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
