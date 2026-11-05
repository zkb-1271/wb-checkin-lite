/**
 * 成长中心：待体验任务 / 旅行 / 盲盒。
 * 任务报名(accept)只是占进度槽，真正的完成度得用户在客户端里操作。
 */
import { request, isSuccess, isUnauthorized, messageOf, base } from './api.mjs';

const PREFIX = '/v2/activity/growth';

function headers(a) {
  const o = base(a);
  return {
    'X-Client-Platform': 'web',
    Accept: 'application/json, text/plain, */*',
    Origin: o,
    Referer: `${o}/`,
  };
}

const dig = (o, keys) => {
  for (const k of keys) if (o && o[k] != null) return o[k];
  return undefined;
};
const txt = (v) => (typeof v === 'string' ? v.trim() : '');
const numOr = (v, d = 0) => {
  const n = typeof v === 'string' ? Number(v) : Number(v);
  return Number.isFinite(n) ? n : d;
};

const statusOf = (t) =>
  txt(dig(t, ['accept_status', 'acceptStatus', 'status'])).toLowerCase();
const codeOf = (t) => txt(dig(t, ['task_code', 'taskCode', 'code']));

const completed = (t) => {
  const s = statusOf(t);
  if (s === 'claimed' || s === 'completed' || s === 'finished') return true;
  const p = t.progress;
  if (p && typeof p === 'object') {
    const cur = numOr(dig(p, ['current']));
    const target = numOr(dig(p, ['target']), 1) || 1;
    return cur >= target;
  }
  return false;
};

function pendingView(t) {
  const code = codeOf(t);
  if (!code) return null;
  if (completed(t)) return null;
  const p = t.progress && typeof t.progress === 'object' ? t.progress : null;
  return {
    code,
    title: txt(dig(t, ['title', 'name'])) || code,
    description: txt(dig(t, ['task_desc', 'description'])),
    jumpUrl: txt(dig(t, ['jump_url', 'jumpUrl'])),
    reward: numOr(dig(t, ['reward_credit', 'rewardCredit'])),
    current: numOr(p ? dig(p, ['current']) : 0),
    target: numOr(p ? dig(p, ['target']) : 1, 1) || 1,
  };
}

/** 拉待体验清单；顺带把未报名的批量报名（服务端才给进度槽）。 */
export async function fetchPending(a) {
  const r = await request(a, `${PREFIX}/tasks`, { method: 'GET', extra: headers(a) });
  if (isUnauthorized(r)) return { ok: false, unauthorized: true, message: '登录态失效', pending: [] };
  if (!isSuccess(r)) return { ok: false, message: messageOf(r), pending: [] };

  const data = r.data || {};
  const items = dig(data, ['tasks', 'list', 'records']) || [];
  const fresh = items.filter((t) => statusOf(t) === 'not_accepted').map(codeOf).filter(Boolean);
  if (fresh.length) {
    await request(a, `${PREFIX}/tasks/accept`, { body: { task_codes: fresh }, extra: headers(a) });
  }
  const pending = items.map(pendingView).filter(Boolean);
  return { ok: true, pending, total: pending.length };
}

export async function claimTask(a, code) {
  const r = await request(a, `${PREFIX}/tasks/${encodeURIComponent(code)}/claim`, {
    body: {},
    extra: headers(a),
  });
  if (!isSuccess(r)) return { ok: false, message: messageOf(r) };
  const d = r.data || {};
  return { ok: true, already: Boolean(d.already_claimed), credit: numOr(d.credit) };
}

/** 报名单个任务。 */
export async function acceptTask(a, code) {
  const r = await request(a, `${PREFIX}/tasks/accept`, {
    body: { task_codes: [code] },
    extra: headers(a),
  });
  return isSuccess(r) ? { ok: true } : { ok: false, message: messageOf(r) };
}

/** 领掉所有已完成任务的奖励（幂等，重复领不会重复发）。 */
export async function claimAllDone(a) {
  const list = await request(a, `${PREFIX}/tasks`, { method: 'GET', extra: headers(a) });
  if (!isSuccess(list)) return { ok: false, message: messageOf(list) };
  const items = dig(list.data || {}, ['tasks', 'list', 'records']) || [];
  let claimed = 0;
  let credit = 0;
  for (const t of items) {
    if (!completed(t)) continue;
    if (statusOf(t) === 'claimed') continue;
    const code = codeOf(t);
    if (!code) continue;
    const r = await claimTask(a, code);
    if (r.ok && !r.already) {
      claimed += 1;
      credit += r.credit || 0;
    }
  }
  return { ok: true, claimed, credit };
}

/** 旅行：到站领奖 → 重新出发。 */
export async function travel(a) {
  const h = headers(a);
  const status = await request(a, `${PREFIX}/buddy/travel/status`, { method: 'GET', extra: h });
  if (!isSuccess(status)) return { ok: false, message: messageOf(status) };
  const s = status.data || {};
  const arrived = Boolean(dig(s, ['arrived', 'is_arrived', 'isArrived']));
  let claimed = 0;
  if (arrived) {
    const c = await request(a, `${PREFIX}/buddy/travel/claim`, { body: {}, extra: h });
    if (isSuccess(c)) claimed = numOr((c.data || {}).credit);
  }
  const cfg = await request(a, `${PREFIX}/buddy/travel/config`, { method: 'GET', extra: h });
  const target = isSuccess(cfg) ? dig(cfg.data || {}, ['current', 'next', 'target']) : null;
  const dep = await request(a, `${PREFIX}/buddy/travel/depart`, {
    body: target ? { destination: target } : {},
    extra: h,
  });
  return { ok: isSuccess(dep) || claimed > 0, claimed, departed: isSuccess(dep) };
}

/** 盲盒：有多少次抽多少。 */
export async function lottery(a) {
  const h = headers(a);
  const ch = await request(a, `${PREFIX}/lottery/chances`, { method: 'GET', extra: h });
  if (!isSuccess(ch)) return { ok: false, message: messageOf(ch) };
  const left = numOr(dig(ch.data || {}, ['chances', 'count', 'remain', 'times']));
  let drawn = 0;
  let credit = 0;
  for (let i = 0; i < Math.min(left, 20); i++) {
    const r = await request(a, `${PREFIX}/lottery/draw`, { body: {}, extra: h });
    if (!isSuccess(r)) break;
    drawn += 1;
    credit += numOr((r.data || {}).credit);
  }
  return { ok: true, drawn, credit };
}

/** 一键：旅行 + 任务领奖（不含盲盒，抽奖次数留给人）。 */
export async function growthRound(a) {
  const t = await travel(a);
  const c = await claimAllDone(a);
  return { ok: true, travel: t, tasks: c };
}
