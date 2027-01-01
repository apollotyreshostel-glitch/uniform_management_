// REST API client connecting frontend directly to the live Express + MongoDB backend on Render.
// Gracefully falls back to localStorage only if backend is unreachable.

const DEFAULT_PROD_API = 'https://uniform-management-fk6n.onrender.com/api';
const ENV_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const RAW_BASE = ENV_BASE || DEFAULT_PROD_API;
export const API_BASE_URL = RAW_BASE;
export const IS_API_CONFIGURED = Boolean(RAW_BASE);

function getAuthHeader() {
  try {
    const token = window.localStorage.getItem('usms_auth_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err) {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.name === 'AbortError' ||
    /failed to fetch|network|timeout|502|503|504|bad gateway|service unavailable/i.test(msg)
  );
}

async function request(endpoint, options = {}, timeoutMs = 45000, retries = 2) {
  if (!RAW_BASE) throw new Error('API_BASE_URL not configured');

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${RAW_BASE}${endpoint}`, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeader(),
          ...(options.headers || {}),
        },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const err = new Error(body.message || `API error (${response.status})`);
        err.status = response.status;
        // Retry only on transient 5xx gateway/cold-start errors
        if (response.status >= 502 && response.status <= 504 && attempt < retries) {
          lastErr = err;
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw err;
      }
      return response.json();
    } catch (err) {
      lastErr = err;
      if (isRetryableError(err) && attempt < retries) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Request failed');
}

export const apiService = {
  health: () => request('/health', {}, 20000, 1),
  publicBranding: () => request('/public-branding', {}, 30000, 1),
  bootstrap: () => request('/bootstrap', {}, 60000, 2),
  syncState: (statePayload) =>
    request('/state/sync', { method: 'PUT', body: JSON.stringify(statePayload) }, 45000, 2),
  resetState: () => request('/state/reset', { method: 'POST' }, 45000, 1),
  login: (credentials) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify(credentials) }, 45000, 1),
  me: () => request('/auth/me', {}, 20000, 1),
};

export default apiService;
