import { serverlessRequest } from './serverless-api.js';

/** What the backend is. Telegram's own hosting has no health endpoint to ask. */
export async function fetchHealth() {
  if (location.hostname.endsWith('.tgcloud.ai')) return { ok: true, serverless: true };
  const response = await fetch('/api/health');
  if (!response.ok) throw new Error(`API ${response.status}`);
  return response.json();
}

export function createApiClient({ telegram, localApi, getHealth, setConnection }) {
  return async function apiRequest(path, options = {}) {
    const health = await getHealth();
    if (!health) throw new Error("Сесію API не авторизовано");
    if (health.serverless) return serverlessRequest(telegram, path, options, setConnection);
    const headers = {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    };
    if (telegram?.initData) headers.Authorization = `tma ${telegram.initData}`;
    else if (localApi && health.devAuthEnabled) headers["x-dev-user-id"] = health.devAuthUserId;
    let response;
    try {
      response = await fetch(path, { ...options, headers });
    } catch {
      setConnection?.("Не вдалося з’єднатися з API. Перевір сервер і базу даних.", "error");
      throw new Error("Сервер недоступний");
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 || response.status >= 500) {
        setConnection?.(data?.error || `Помилка API ${response.status}`, "error");
      }
      throw new Error(data?.error || `Помилка API ${response.status}`);
    }
    return data;
  };
}
