// API helper: wraps fetch with the stored JWT and consistent error handling.
// Plain global (no modules) so Babel standalone can load files independently.
window.api = (() => {
  const TOKEN_KEY = 'ce_token';
  const USER_KEY = 'ce_user';

  function getToken() { return localStorage.getItem(TOKEN_KEY); }
  function getUser() {
    try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
  }
  function saveSession(token, user) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }
  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  async function request(path, { method = 'GET', body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((json.error && json.error.message) || `Request failed (${res.status})`);
      err.code = json.error && json.error.code;
      err.status = res.status;
      throw err;
    }
    return json;
  }

  return { getToken, getUser, saveSession, clearSession, request };
})();
