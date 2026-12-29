// Small fetch wrapper: adds the access token, and on a 401 tries one refresh
// (rotating refresh tokens) before giving up.
const ACCESS = 'rp_access';
const REFRESH = 'rp_refresh';
const USER = 'rp_user';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } },
};

const listeners = new Set();
export const onAuthChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export function getStoredUser() { try { return JSON.parse(store.get(USER) || 'null'); } catch { return null; } }
export function saveSession({ user, accessToken, refreshToken }) {
  if (accessToken) store.set(ACCESS, accessToken);
  if (refreshToken) store.set(REFRESH, refreshToken);
  if (user) store.set(USER, JSON.stringify(user));
  listeners.forEach((fn) => fn(user || getStoredUser()));
}
export function clearSession() { store.set(ACCESS, null); store.set(REFRESH, null); store.set(USER, null); listeners.forEach((fn) => fn(null)); }
export function updateStoredUser(user) { store.set(USER, JSON.stringify(user)); listeners.forEach((fn) => fn(user)); }

let refreshing = null;
async function tryRefresh() {
  const refreshToken = store.get(REFRESH);
  if (!refreshToken) return false;
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }) })
      .then(async (res) => { if (!res.ok) { clearSession(); return false; } saveSession(await res.json()); return true; })
      .catch(() => false)
      .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  }
  return refreshing;
}

export async function api(path, { method = 'GET', body, retry = true, formData } = {}) {
  const headers = {};
  const token = store.get(ACCESS);
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (formData) { payload = formData; }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let res;
  try { res = await fetch(`/api${path}`, { method, headers, body: payload }); }
  catch { throw new Error('Cannot reach the RentPlus server. Is the backend running (npm run dev:api)?'); }
  if (res.status === 401 && retry && store.get(REFRESH) && !path.startsWith('/auth/')) {
    if (await tryRefresh()) return api(path, { method, body, formData, retry: false });
  }
  if (res.status === 429 && retry) {
    const wait = Math.min(2000, Math.max(200, (Number(res.headers.get('retry-after')) || 1) * 1000));
    await new Promise((resolve) => setTimeout(resolve, wait));
    return api(path, { method, body, formData, retry: false });
  }
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    if (res.status >= 500 && !data) throw new Error('Cannot reach the RentPlus server. Is the backend running (npm run dev:api)?');
    const err = new Error(data?.error || `Request failed (${res.status})`); err.status = res.status; err.data = data; throw err;
  }
  return data;
}

export async function logout() {
  const refreshToken = store.get(REFRESH);
  clearSession();
  if (refreshToken) api('/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {});
}
