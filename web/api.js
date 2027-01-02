import { localizeDisplayName, localizeError, t } from './i18n.js';

function resolveStorage(kind) {
  if (kind === 'localStorage') return localStorage;
  if (kind === 'sessionStorage') return sessionStorage;
  return null;
}

export function readStorage(kind, key) {
  try {
    return resolveStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStorage(kind, key, value) {
  try {
    resolveStorage(kind)?.setItem(key, value);
  } catch {}
}

export function removeStorage(kind, key) {
  try {
    resolveStorage(kind)?.removeItem(key);
  } catch {}
}

/** For how long to wait for a host that has gone quiet: browsers set no limit of their own. A busy one may take many seconds. */
export const ANSWER_MS = 30000;

function withDisplayNames(status) {
  if (Array.isArray(status?.displays)) for (const d of status.displays) d.name = localizeDisplayName(d.name);
  return status;
}

export async function api(path, method = 'GET', body, { signal, headers } = {}) {
  if (method === 'GET' && path === '/api/status' && body === undefined && window.__trInitialStatus) {
    const initial = window.__trInitialStatus;
    window.__trInitialStatus = null;
    return withDisplayNames(initial);
  }
  let response;
  let text;
  try {
    if (method === 'GET' && path === '/api/status' && body === undefined && window.__trStatusFetch) {
      const prefetched = window.__trStatusFetch;
      window.__trStatusFetch = null;
      response = await prefetched;
    } else {
      response = await fetch(path, {
        method,
        cache: 'no-store',
        headers: body === undefined ? { ...headers } : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    }
    text = await response.text();
  } catch (err) {
    if (err instanceof TypeError) {
      const error = new Error(t('conn.lost'));
      error.detail = err.message || String(err);
      error.cause = err;
      throw error;
    }
    throw err;
  }
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    const error = new Error(t('err.response'));
    error.status = response.status;
    error.detail = `Unexpected response (HTTP ${response.status})`;
    throw error;
  }
  if (!response.ok) {
    const rawError = typeof data.error === 'string' ? data.error.trim() : '';
    const error = new Error(localizeError(rawError, data.code, response.status));
    error.status = response.status;
    error.code = data.code;
    error.by = typeof data.by === 'string' ? data.by : '';
    error.authRequired = Boolean(data.authRequired);
    error.detail = rawError || `HTTP ${response.status}`;
    throw error;
  }
  return withDisplayNames(data);
}
