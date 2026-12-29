(function () {
  'use strict';

  const DEV_API = 'https://api-dev.suyogjoshi.com';
  const TOKEN_KEY = 'sj_learner_access_token';
  const USER_KEY = 'sj_learner_user';
  const SAFE_DESTINATIONS = new Set(['/my-learning/', '/my-learning/payment/', '/my-learning/balance/', '/my-learning/change/', '/learn/', '/apply/']);
  const SAFE_COURSE_PATH = /^\/my-learning\/[A-Za-z0-9_-]{1,128}\/$/;

  function apiBaseUrl() {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host === 'dev.suyogjoshi.com' || /^[a-z0-9-]+\.suyogjoshi-dev\.pages\.dev$/.test(host || '')) return DEV_API;
    if (host === 'suyogjoshi.com' || host === 'www.suyogjoshi.com') return 'https://api.suyogjoshi.com';
    return '';
  }

  // Only Dev has an approved PTC entry. Use the same host selection as Learning.
  function ptcAvailable() {
    return apiBaseUrl() === DEV_API;
  }

  function safeDestination(value) {
    if (!value) return '/my-learning/';
    try {
      const url = new URL(value, window.location.origin);
      if (url.origin !== window.location.origin || url.username || url.password) return '/my-learning/';
      if (ptcAvailable() && url.pathname === '/ptc/app/') return url.pathname;
      const allowed = SAFE_DESTINATIONS.has(url.pathname) || SAFE_COURSE_PATH.test(url.pathname);
      if (!allowed) return '/my-learning/';
      const safeQuery = new URLSearchParams();
      ['courseId', 'applicationId', 'enrolmentId'].forEach((name) => {
        const candidate = url.searchParams.get(name);
        if (candidate && /^[A-Za-z0-9_-]{1,128}$/.test(candidate)) {
          safeQuery.set(name, candidate);
        }
      });
      const query = safeQuery.toString();
      return url.pathname + (query ? '?' + query : '');
    } catch (_) {
      return '/my-learning/';
    }
  }

  function readUser() {
    try { return JSON.parse(sessionStorage.getItem(USER_KEY) || 'null'); } catch (_) { return null; }
  }

  function token() { return sessionStorage.getItem(TOKEN_KEY) || ''; }

  function saveSession(accessToken, user) {
    sessionStorage.setItem(TOKEN_KEY, accessToken);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user || {}));
  }

  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  }

  async function request(path, options) {
    const base = apiBaseUrl();
    if (!base) { const error = new Error('UNTRUSTED_HOST'); error.status = 0; throw error; }
    const headers = { ...(options && options.headers ? options.headers : {}) };
    if (options && options.body) headers['Content-Type'] = 'application/json';
    if (token()) headers.Authorization = 'Bearer ' + token();
    let response;
    try {
      response = await fetch(base + path, { ...options, headers, cache: 'no-store' });
    } catch (_) {
      const error = new Error('NETWORK_ERROR');
      error.status = 0;
      throw error;
    }
    let body = {};
    try { body = await response.json(); } catch (_) { body = {}; }
    if (!response.ok) {
      const error = new Error(body.message || 'REQUEST_FAILED');
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  async function restore() {
    const originalToken = token();
    if (!originalToken) return null;
    try {
      const data = await request('/me', { method: 'GET' });
      // A late response must not restore a signed-out profile or replace a newer one.
      if (originalToken !== token()) return null;
      saveSession(originalToken, data.user);
      return data.user;
    } catch (error) {
      if (originalToken === token() && (error.status === 401 || error.status === 403)) clearSession();
      throw error;
    }
  }

  async function logout() {
    const accessToken = token();
    clearSession();
    if (!accessToken) return true;
    const base = apiBaseUrl();
    if (!base) return false;
    try {
      const response = await fetch(base + '/auth/logout', {
        method: 'POST', cache: 'no-store', headers: { Authorization: 'Bearer ' + accessToken },
      });
      return response.ok || response.status === 401 || response.status === 403;
    } catch (_) {
      return false;
    }
  }

  window.sjLearnerAuth = { apiBaseUrl, clearSession, logout, ptcAvailable, readUser, request, restore, safeDestination, saveSession, token };
}());
