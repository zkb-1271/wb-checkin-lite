/**
 * 官方接口封装。字段与错误判定照抄 WB-Checkin 的 Rust 实现，避免行为分叉。
 */
import { patchAccount, loadAccounts } from './store.mjs';

const BASE_DEFAULT = 'https://www.codebuddy.cn';
const ALLOWED_HOSTS = ['www.codebuddy.cn', 'www.workbuddy.cn'];
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

const CHECKIN_STATUS = '/v2/billing/meter/checkin-activity-status';
const CHECKIN_STATUS_FALLBACK = '/v2/billing/meter/checkin-status';
const CHECKIN_SUBMIT = '/v2/billing/meter/daily-checkin';
const TOKEN_REFRESH = '/v2/plugin/auth/token/refresh';

export const base = (a) =>
  ALLOWED_HOSTS.includes(a.domain) ? `https://${a.domain}` : BASE_DEFAULT;

export const origin = (a) => base(a);

const codeOf = (r) => (Number.isFinite(r?.code) ? r.code : -1);
export const isSuccess = (r) => codeOf(r) === 0 || codeOf(r) === 200;
export const messageOf = (r) =>
  r?.message || r?.msg || r?.error || '未知错误';

export function isUnauthorized(r) {
  const code = codeOf(r);
  if (code === 401 || code === 403) return true;
  const msg = String(messageOf(r)).toLowerCase();
  if (
    ['unauthorized', 'invalid_token', 'invalid token', 'token expired', 'token has expired'].some(
      (n) => msg.includes(n)
    )
  )
    return true;
  const subject = ['登录', '凭证', '鉴权', '授权'].some((w) => msg.includes(w));
  const state = ['失效', '过期', '无效', '未登录'].some((w) => msg.includes(w));
  return subject && state;
}

function headers(a, extra = {}) {
  const h = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': UA,
    ...extra,
  };
  if (a.access_token) h.Authorization = `Bearer ${a.access_token}`;
  if (a.uid) h['X-User-Id'] = a.uid;
  if (a.domain) h['X-Domain'] = a.domain;
  const ent = a.enterpriseId || a.enterprise_id;
  if (ent) {
    h['X-Enterprise-Id'] = ent;
    h['X-Tenant-Id'] = ent;
  }
  return h;
}

/** 原始请求。网络失败统一回 {code:-1}，和官方错误信封同构。 */
export async function request(a, p, { method = 'POST', body = {}, extra = {} } = {}) {
  const url = p.startsWith('http') ? p : `${base(a)}${p}`;
  try {
    const res = await fetch(url, {
      method,
      headers: headers(a, extra),
      body: method === 'GET' ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { code: res.status, message: text.slice(0, 300) };
    }
  } catch (error) {
    return { code: -1, message: String(error?.message || error) };
  }
}

/* ---------------- token 续期：单飞 + 轮换写回 ---------------- */

const refreshing = new Map();

export async function refreshToken(a) {
  if (refreshing.has(a.id)) return refreshing.get(a.id);
  const job = (async () => {
    if (!a.refresh_token) throw new Error('缺少 refresh token，需要重新登录');
    const r = await request(a, TOKEN_REFRESH, {
      extra: { 'X-Refresh-Token': a.refresh_token },
    });
    if (!isSuccess(r)) throw new Error(`刷新失败：${messageOf(r)}`);
    const d = r.data || {};
    const patch = { refreshedAt: Date.now() };
    const access = d.accessToken || d.access_token;
    if (access) patch.access_token = access;
    const refresh = d.refreshToken || d.refresh_token;
    if (refresh) patch.refresh_token = refresh;
    for (const k of ['expiresAt', 'refreshExpiresAt', 'refreshExpiresIn', 'expiresIn']) {
      if (d[k] != null) patch[k] = d[k];
    }
    if (!patch.access_token) throw new Error('刷新响应缺少 accessToken');
    await patchAccount(a.id, patch);
    Object.assign(a, patch);
    return a;
  })();
  refreshing.set(a.id, job);
  try {
    return await job;
  } finally {
    refreshing.delete(a.id);
  }
}

/** 401 时刷新一次再重试。 */
async function withRetry(a, fn) {
  let r = await fn(a);
  if (isUnauthorized(r) && a.refresh_token) {
    try {
      await refreshToken(a);
      r = await fn(a);
    } catch (error) {
      return { ...r, refreshError: String(error.message || error) };
    }
  }
  return r;
}

/* ---------------- 签到 ---------------- */

export async function fetchStatus(a) {
  const prim = await withRetry(a, (acc) => request(acc, CHECKIN_STATUS));
  if (isSuccess(prim)) {
    const d = prim.data || {};
    return { ok: true, checkedIn: Boolean(d.today_checked_in ?? d.todayCheckedIn) };
  }
  const fallback = await request(a, CHECKIN_STATUS_FALLBACK);
  if (isSuccess(fallback)) {
    const d = fallback.data || {};
    return { ok: true, checkedIn: Boolean(d.today_checked_in ?? d.todayCheckedIn) };
  }
  return { ok: false, error: messageOf(fallback), code: codeOf(fallback) };
}

export async function submitCheckin(a) {
  const r = await withRetry(a, (acc) => request(acc, CHECKIN_SUBMIT));
  if (isSuccess(r)) return { ok: true, already: false, message: '签到成功' };
  const msg = messageOf(r);
  if (String(msg).includes('已签到') || String(msg).toLowerCase().includes('repeat')) {
    return { ok: true, already: true, message: '今日已签到' };
  }
  return { ok: false, error: msg, code: codeOf(r) };
}

/* ---------------- 兜底：单账号签到 + 落库 + 日志 ---------------- */

export async function checkinOne(account, { persist = true } = {}) {
  const status = await fetchStatus(account);
  let result;
  if (status.ok && status.checkedIn) {
    result = { ok: true, already: true, message: '今日已签到' };
  } else {
    result = await submitCheckin(account);
  }
  if (persist) {
    const { pushLog, today } = await import('./store.mjs');
    await patchAccount(account.id, {
      last_checkin_at: Date.now(),
      last_checkin_date: today(),
      last_checkin_result: result.ok ? (result.already ? 'already' : 'ok') : 'fail',
      last_checkin_message: result.ok ? result.message : result.error,
    });
    // 幂等的「今日已签到」不写日志，只记录真正签到成功（及失败）的记录
    if (!result.already) {
      await pushLog({
        account: account.nickname || account.email || account.uid || '该账号',
        accountId: account.id,
        date: today(),
        message: result.ok ? result.message : result.error,
        result: result.ok ? 'ok' : 'fail',
        ts: Date.now(),
      });
    }
  }
  return result;
}

export const allAccounts = () => loadAccounts();
