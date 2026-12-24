import { serverlessRequest } from './serverless-api.js';

/** The words for an error in the language of the app. It is known by its code, see `error_…` in public/i18n.js. */
export function errorText(error, tr) {
  const key = `error_${error.code}`, text = tr(key);
  return text === key ? tr('error_BAD_REQUEST') : text;
}

const withCode = (code, message) => Object.assign(new Error(message), { code });
/** Of the server that ran before Telegram's hosting: it answers with a status and a text of its own. */
const CODES = { 400: 'BAD_REQUEST', 401: 'NO_USER', 404: 'NOT_FOUND', 409: 'DUPLICATE', 429: 'RATE_LIMITED' };

/** What the backend is. Telegram's own hosting has no health endpoint to ask. */
export async function fetchHealth() {
  if (location.hostname.endsWith('.tgcloud.ai')) return { ok: true, serverless: true };
  const response = await fetch('/api/health');
  if (!response.ok) throw new Error(`API ${response.status}`);
  return response.json();
}

/** `setConnection` is given the error when the server cannot be used. */
export function createApiClient({ telegram, localApi, getHealth, setConnection }) {
  return async function apiRequest(path, options = {}) {
    const health = await getHealth();
    if (!health) throw withCode('OFFLINE', 'No server');
    if (health.serverless) return serverlessRequest(telegram, path, options, setConnection);
    const headers = {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };
    if (telegram?.initData) headers.Authorization = `tma ${telegram.initData}`;
    else if (localApi && health.devAuthEnabled) headers["x-dev-user-id"] = health.devAuthUserId;
    const response = await fetch(path, { ...options, headers }).catch(() => null);
    const data = !response || response.status === 204 ? null : await response.json().catch(() => null);
    if (response?.ok) return data;
    const error = withCode(CODES[response?.status] ?? 'OFFLINE', data?.error || `API ${response?.status}`);
    if (['NO_USER', 'OFFLINE'].includes(error.code)) setConnection?.(error);
    throw error;
  };
}
