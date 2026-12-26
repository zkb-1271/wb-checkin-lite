/**
 * 积分：余额（summary + 免费/付费包）与近 30 天用量。
 * 只读接口，不消耗积分。
 */
import { request, isSuccess, messageOf, base } from './api.mjs';

const SUMMARY = '/billing/meter/get-user-resource-summary';
const FREE = '/billing/meter/get-user-resource-free-packages';
const PAID = '/billing/meter/get-user-resource-paid-packages';
const USAGE = '/billing/meter/get-user-request-usage';

const PAID_CODES = [
  'TCACA_code_002_AkiJS3ZHF5',
  'TCACA_code_023_4xbGhMrE6q',
  'TCACA_code_026_BaESVICNoi',
  'TCACA_code_027_0FCGVA6vSa',
  'TCACA_code_009_0XmEQc2xOf',
  'TCACA_code_038_OhvqZtiPKr',
];
const FREE_CODES = [
  'TCACA_code_008_cfWoLwvjU4',
  'TCACA_code_007_nzdH5h4Nl0',
  'TCACA_code_028_NtpWi0jzXs',
  'TCACA_code_029_6wCGEWquYy',
  'TCACA_code_030_BjSt89qTvr',
];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function webHeaders(a) {
  const o = base(a);
  return {
    'X-Client-Platform': 'web',
    Accept: 'application/json, text/plain, */*',
    Origin: o,
    Referer: `${o}/profile/plans-usage`,
  };
}

/** 到期时间归一化成毫秒时间戳；解析不了返回 null。
 *  实测格式 "2026-12-31 23:59:59"，另有 ISO / 纯数字的可能。 */
function parseExpiryMs(v) {
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return v > 1e12 ? v : v < 1e10 ? v * 1000 : null;
  }
  const text = String(v).trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) {
    const t = Date.parse(text.replace(' ', 'T'));
    return Number.isNaN(t) ? null : t;
  }
  const t = Date.parse(text);
  return Number.isNaN(t) ? null : t;
}

const num = (v) => {
  const n = typeof v === 'string' ? Number(v.trim()) : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** 包名/到期日映射：summary 只给码，名字在 free/paid 的返回里。 */
function metaIndex(...responses) {
  const map = new Map();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const code = node.PackageCode || node.packageCode;
    if (code) {
      map.set(code, {
        name: node.SubProductName || node.PackageName || node.ProductName || '',
        expiresAt: node.ExpireTime || node.ExpireAt || node.CycleEndTime || '',
      });
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
  };
  responses.forEach(walk);
  return map;
}

/** 逐笔发放的积分（签到每笔独立 30 天后到期）：
 *  summary 只给按 PackageCode 聚合的 3 个包，**到期预警不能用它**——
 *  free/paid-packages 的 Accounts 里每行是一笔发放，有自己的 CycleEndTime
 *  与 CycleCapacityRemain；必须逐笔取出才能看到「每天签到那 100 分何时到期」。 */
function attrOf(row, key) {
  const arr = Array.isArray(row.AccountAttributes) ? row.AccountAttributes : [];
  const hit = arr.find((x) => x && x.Key === key);
  return hit ? String(hit.Value ?? '') : '';
}

function preciseNum(raw, fallback) {
  const text = String(raw ?? '').trim();
  const v = Number(text !== '' ? text : fallback);
  return Number.isFinite(v) ? v : 0;
}

function normalizeGrants(...responses) {
  const out = [];
  for (const resp of responses) {
    const list = resp?.data?.Accounts;
    if (!Array.isArray(list)) continue;
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      const remain = preciseNum(row.CycleCapacityRemainPrecise, row.CycleCapacityRemain);
      if (!(remain > 0)) continue;  // 用完/过期的不进到期预警
      const expireRaw = row.CycleEndTime || row.ExpiredTime || '';
      const expiresAtMs = parseExpiryMs(expireRaw);
      if (!expiresAtMs) continue;
      out.push({
        code: row.PackageCode || '',
        name: row.SubProductName || row.PackageName || '积分包',
        source: attrOf(row, 'grantSource'),
        reason: attrOf(row, 'grantReason'),
        total: preciseNum(row.CycleCapacitySizePrecise, row.CycleCapacitySize),
        remain,
        expiresAt: expireRaw,
        expiresAtMs,
        status: row.Status ?? 0,
      });
    }
  }
  return out;
}

export async function fetchCredits(a) {
  const now = new Date();
  const h = webHeaders(a);
  const [summary, free, paid] = await Promise.all([
    request(a, SUMMARY, { body: {}, extra: h }),
    request(a, FREE, {
      body: {
        PageNumber: 1,
        PageSize: 200,
        Status: [0, 3],
        SlicePeriodStartTime: `${ymd(now)} 00:00:00`,
        SlicePeriodEndTime: `${ymd(now)} 23:59:59`,
        PackageCodes: FREE_CODES,
      },
      extra: h,
    }),
    request(a, PAID, {
      body: {
        PageNumber: 1,
        PageSize: 200,
        Status: [0, 3],
        PackageCodes: PAID_CODES,
        NeedRenewInfo: true,
      },
      extra: h,
    }),
  ]);

  if (!isSuccess(summary)) {
    return { ok: false, message: messageOf(summary), unauthorized: false };
  }

  const meta = metaIndex(free, paid);
  const packages = (summary.data?.Packages || []).map((p) => {
    const code = p.PackageCode || '';
    const m = meta.get(code) || {};
    const expireRaw = m.expiresAt || '';
    return {
      code,
      name: m.name || code || '积分包',
      total: num(p.CycleTotalCapacity),
      remain: num(p.CycleRemainCapacity),
      used: num(p.CycleUsedCapacity),
      unit: p.CapacityUnit || 'credits',
      expiresAt: expireRaw,
      expiresAtMs: parseExpiryMs(expireRaw),
    };
  });

  const total = packages.reduce((s, p) => s + p.total, 0);
  const remain = packages.reduce((s, p) => s + p.remain, 0);
  const used = packages.reduce((s, p) => s + p.used, 0);
  const grants = normalizeGrants(free, paid);
  return { ok: true, total, remain, used, unit: packages[0]?.unit || 'credits', packages, grants };
}

function rowDate(item) {
  const raw = item.requestTime ?? item.request_time ?? item.time;
  if (typeof raw === 'number') {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return ymd(new Date(ms));
  }
  if (typeof raw === 'string') {
    const head = raw.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(head)) return head;
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) return ymd(new Date(t));
  }
  return null;
}

/** 指定起止日期的逐日消耗（接口单次跨度上限约 32 天，超过会静默返回空数组；分页拉全）。 */
export async function fetchUsageSpan(a, startStr, endStr) {
  const rows = [];
  for (let pageNum = 1; pageNum <= 20; pageNum++) {
    const r = await request(a, USAGE, {
      body: { startTime: `${startStr} 00:00:00`, endTime: `${endStr} 23:59:59`, pageNum, pageSize: 1000 },
      extra: webHeaders(a),
    });
    if (!isSuccess(r)) return { ok: false, message: messageOf(r), rows: [], total: 0 };
    const page = r.data?.data || r.data?.list || r.data?.records || [];
    rows.push(...page);
    const total = num(r.data?.total) || rows.length;
    if (page.length === 0 || rows.length >= total) break;
  }
  const byDay = new Map();
  for (const row of rows) {
    const d = rowDate(row);
    if (!d) continue;
    byDay.set(d, (byDay.get(d) || 0) + Math.max(0, num(row.credit)));
  }
  return { ok: true, rows, byDay };
}

/** 近 N 天逐日消耗 + 今日/7 日/30 日汇总。 */
export async function fetchUsage(a, days = 30) {
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - (days - 1));
  const r = await fetchUsageSpan(a, ymd(start), ymd(today));
  if (!r.ok) return { ok: false, message: r.message, daily: [] };

  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = ymd(d);
    daily.push({ date: key, credit: Number((r.byDay.get(key) || 0).toFixed(2)) });
  }
  const sum = (n) => daily.slice(-n).reduce((s, x) => s + x.credit, 0);
  return {
    ok: true,
    daily,
    today: Number(sum(1).toFixed(2)),
    week: Number(sum(7).toFixed(2)),
    month: Number(sum(30).toFixed(2)),
  };
}

const WINDOW_DAYS = 28; // 安全落在接口 ~32 天跨度上限内
const MAX_WINDOWS = 13; // 最多回溯约 1 年

/** 全量历史用量：28 天一段向前回溯（每批 4 段并行），叠加本地已存历史（store: {date: credit}）。 */
export async function fetchUsageHistory(a, storeByDay = {}) {
  const byDay = { ...storeByDay };
  const windows = [];
  const now = new Date();
  for (let w = 0; w < MAX_WINDOWS; w++) {
    const end = new Date(now);
    end.setDate(end.getDate() - w * WINDOW_DAYS);
    const start = new Date(end);
    start.setDate(start.getDate() - (WINDOW_DAYS - 1));
    windows.push({ start: ymd(start), end: ymd(end) });
  }

  let okCount = 0;
  let lastError = '';
  for (let i = 0; i < windows.length; i += 4) {
    const batch = windows.slice(i, i + 4);
    const results = await Promise.all(batch.map((win) => fetchUsageSpan(a, win.start, win.end)));
    results.forEach((res, idx) => {
      if (!res.ok) {
        lastError = res.message || '取数失败';
        return;
      }
      okCount += 1;
      // 窗口内每一天都覆盖（没请求的天就是 0），旧天用本地历史兜底不在窗口内的部分
      const w = batch[idx];
      for (let d = new Date(`${w.start}T00:00:00`); ymd(d) <= w.end; d.setDate(d.getDate() + 1)) {
        const key = ymd(d);
        byDay[key] = Number((res.byDay.get(key) || 0).toFixed(2));
      }
    });

    // 提前收尾：本批最老的窗口为空、且末尾已连续出现 >=2 个空窗口，不再往更早挖
    const oldest = batch[batch.length - 1];
    const tailEmpty = results[results.length - 1]?.ok && (results[results.length - 1].byDay.size === 0);
    const prevEmpty = results.length > 1 && results[results.length - 2]?.ok && (results[results.length - 2].byDay.size === 0);
    if (tailEmpty && (prevEmpty || batch.length < 4)) {
      const nonZeroDates = Object.keys(byDay).filter((k) => byDay[k] > 0).sort();
      const earliestNonZero = nonZeroDates[0] || oldest.end;
      if (oldest.end <= earliestNonZero) break;
    }
    if (results.every((r) => !r.ok)) break;
  }

  if (okCount === 0) return { ok: false, message: lastError || '取数失败', daily: [], byDay: storeByDay };

  // 保证从今天连续延伸到最早有记录的一天
  const todayKey = ymd(now);
  const keys = Object.keys(byDay).filter((k) => k <= todayKey).sort();
  const nonZeroDates = keys.filter((k) => byDay[k] > 0);
  const startKey = nonZeroDates[0] || keys[0] || todayKey;
  const daily = [];
  for (let d = new Date(`${startKey}T00:00:00`); ymd(d) <= todayKey; d.setDate(d.getDate() + 1)) {
    const key = ymd(d);
    byDay[key] = Number((byDay[key] || 0).toFixed(2));
    daily.push({ date: key, credit: byDay[key] });
  }

  const sumLast = (n) => daily.slice(-n).reduce((s, x) => s + x.credit, 0);
  return {
    ok: true,
    daily,
    byDay,
    today: Number(sumLast(1).toFixed(2)),
    week: Number(sumLast(7).toFixed(2)),
    month: Number(sumLast(30).toFixed(2)),
    all: Number(daily.reduce((s, x) => s + x.credit, 0).toFixed(2)),
  };
}
