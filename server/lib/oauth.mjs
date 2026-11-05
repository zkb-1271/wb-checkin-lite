/**
 * 独立登录（添加账号）。走官方 auth/state → 浏览器授权 → 轮询 token，
 * 每个账号各自授权，不受「客户端同一时刻只能登录一个号」的限制。
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { upsertAccount } from './store.mjs';

const API = 'https://www.codebuddy.cn';
const PREFIX = '/v2/plugin';
const PLATFORM = 'workbuddy';
const ALLOWED = ['www.codebuddy.cn', 'www.workbuddy.cn'];
const SESSION_MS = 10 * 60 * 1000;
const PENDING_CODE = 11217;

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

const sessions = new Map();

const ok = (r) => r && (r.code === 0 || r.code === 200);

async function call(url, { method = 'GET', token, body } = {}) {
  const h = { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA };
  if (token) h.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(url, {
      method,
      headers: h,
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { code: res.status, message: text.slice(0, 200) };
    }
  } catch (error) {
    return { code: -1, message: String(error?.message || error) };
  }
}

function hostAllowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED.includes(u.hostname);
  } catch {
    return false;
  }
}

/** 从 JWT payload 里取 sub / name，资料接口失败时用来认人。 */
function tokenOwner(jwt) {
  try {
    const part = String(jwt).split('.')[1];
    if (!part) return {};
    const json = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return { sub: json.sub || json.uid, name: json.name || json.nickname };
  } catch {
    return {};
  }
}

function normTs(v) {
  if (v == null) return null;
  const n = typeof v === 'string' ? Number(v) : Number(v);
  if (!Number.isFinite(n)) return null;
  return n < 1e10 ? n * 1000 : n;
}

export async function start() {
  const r = await call(`${API}${PREFIX}/auth/state?platform=${PLATFORM}`, { method: 'POST' });
  if (!ok(r)) throw new Error(`申请登录 state 失败：${r.message || r.code}`);
  const d = r.data || {};
  const state = d.state;
  const authUrl = d.authUrl || d.auth_url || d.url;
  if (!state) throw new Error('登录响应缺少 state');
  if (!authUrl || !hostAllowed(authUrl)) throw new Error(`登录地址不在官方白名单：${authUrl}`);

  const loginId = randomUUID();
  sessions.set(loginId, { state, authUrl, expiresAt: Date.now() + SESSION_MS, done: false, result: null });
  openInBrowser(authUrl);
  return { loginId, authUrl, expiresIn: Math.round(SESSION_MS / 1000) };
}

function openInBrowser(url) {
  execFile('open', [url], () => {});
}

export function cancel(loginId) {
  return sessions.delete(loginId);
}

export async function poll(loginId) {
  const s = sessions.get(loginId);
  if (!s) return { done: true, status: 'error', error: '登录会话不存在或已取消' };
  if (s.done) return s.result;
  if (Date.now() > s.expiresAt) {
    s.done = true;
    s.result = { done: true, status: 'error', error: '登录超时，请重新发起' };
    return s.result;
  }

  const r = await call(`${API}${PREFIX}/auth/token?state=${encodeURIComponent(s.state)}`);
  if (ok(r)) {
    const d = r.data || {};
    const access = d.accessToken || d.access_token;
    if (!access) return { done: false, status: 'pending' };
    const domain = ALLOWED.includes(d.domain) ? d.domain : 'www.codebuddy.cn';
    const profile = await fetchProfile(s.state, access, domain);
    const account = buildAccount(d, profile, domain);
    await upsertAccount(account);
    s.done = true;
    s.result = { done: true, status: 'ok', accountId: account.id, nickname: account.nickname };
    return s.result;
  }

  if (r.code === PENDING_CODE) return { done: false, status: 'pending' };
  s.done = true;
  s.result = { done: true, status: 'error', error: `官方返回 ${r.code} ${r.message || ''}`.trim() };
  return s.result;
}

async function fetchProfile(state, access, domain) {
  const r = await call(`${API}${PREFIX}/login/account?state=${encodeURIComponent(state)}`, {
    token: access,
  });
  return ok(r) ? r.data || {} : {};
}

function buildAccount(d, profile, domain) {
  const access = d.accessToken || d.access_token;
  const refresh = d.refreshToken || d.refresh_token || null;
  const jwt = tokenOwner(access);
  const uid = profile.uid || d.uid || jwt.sub || '';
  return {
    id: `uid:${uid}`,
    uid,
    nickname: profile.nickname || d.nickname || jwt.name || null,
    email: profile.email || d.email || null,
    enterpriseId: profile.enterpriseId || profile.enterprise_id || d.enterpriseId || null,
    domain,
    access_token: access,
    refresh_token: refresh,
    token_type: d.tokenType || 'Bearer',
    token_owner: 'checkin',
    expiresAt: normTs(d.expiresAt ?? d.expires_at) ?? (d.expiresIn ? Date.now() + d.expiresIn * 1000 : null),
    refreshExpiresAt: normTs(d.refreshExpiresAt ?? d.refresh_expires_at) ?? null,
    refreshedAt: Date.now(),
    createdAt: Date.now(),
    source: 'oauth',
    profile_raw: profile || null,
    needs_relogin: false,
    last_checkin_date: null,
    last_checkin_result: null,
    last_checkin_message: null,
    last_checkin_at: null,
  };
}
