/**
 * WB 签到 · 本地服务
 *
 * 只监听 127.0.0.1，所有 /api 请求要求 X-WB-Token（每次启动随机生成、
 * 写进首页 HTML），防止任意网页跨站打回环端口。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import * as store from './lib/store.mjs';
import { checkinOne, allAccounts, isUnauthorized } from './lib/api.mjs';
import { fetchCredits, fetchUsageHistory } from './lib/credits.mjs';
import * as growth from './lib/growth.mjs';
import * as oauth from './lib/oauth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 开发：node server/index.mjs →  ../web
// 编译单文件（bun --compile）：import.meta.url 是虚拟路径，改从可执行文件旁找 web/
const WEB_CANDIDATES = [
  path.join(__dirname, '..', 'web'),
  path.join(path.dirname(process.execPath), 'app', 'web'),
  path.join(path.dirname(process.execPath), 'web'),
];
const WEB = WEB_CANDIDATES.find((dir) => {
  try { return fs.existsSync(path.join(dir, 'index.html')); } catch { return false; }
}) ?? WEB_CANDIDATES[0];
const PORT = Number(process.env.PORT || 4290);
const TOKEN = randomUUID();

const creditsCache = new Map(); // id -> {ts, data}
const tasksCache = new Map(); // id -> {ts, data}
let trendCache = { ts: 0, data: null };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function json(res, body, status = 200) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = '';
    req.on('data', (c) => {
      buf += c;
      if (buf.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(buf ? JSON.parse(buf) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const findAccount = (id) => allAccounts().find((a) => a.id === id);

/* ---------------- 业务 ---------------- */

let checkinJob = null;  // 全部签到的单飞：自动兜底 / 按钮 / 打开即签同时触发只跑一轮

async function checkinAll(only) {
  if (!only && checkinJob) return checkinJob;
  const run = async () => {
    const accounts = only ? [only] : allAccounts();
    const results = [];
    for (const a of accounts) {
      try {
        const r = await checkinOne(a);
        results.push({ id: a.id, ok: r.ok, message: r.message || r.error });
      } catch (error) {
        results.push({ id: a.id, ok: false, message: String(error.message || error) });
      }
    }
    return {
      total: results.length,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  };
  if (only) return run();
  checkinJob = run().finally(() => { checkinJob = null; });
  return checkinJob;
}

async function refreshCredits(accounts) {
  const out = [];
  for (const a of accounts) {
    const data = await fetchCredits(a);
    creditsCache.set(a.id, { ts: Date.now(), data });
    out.push({ id: a.id, ...data });
  }
  return out;
}

const HISTORY_FILE = path.join(store.DATA_DIR, 'usage-history.json');
const LEGACY_USAGE_CACHE = path.join(store.DATA_DIR, 'usage-cache.json');

/** 本地逐日历史 + 老 WB-Checkin 的 usage-cache.json（可补到更早的日期）。 */
function loadUsageHistoryStore() {
  const saved = store.readJson(HISTORY_FILE, {});
  const map = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const legacy = store.readJson(LEGACY_USAGE_CACHE, null);
  for (const acc of legacy?.accounts || []) {
    if (!acc?.id || !Array.isArray(acc.days)) continue;
    const m = { ...(map[acc.id] || {}) };
    for (const d of acc.days) {
      if (d?.date && m[d.date] == null) m[d.date] = Number(d.credit || 0);
    }
    map[acc.id] = m;
  }
  return map;
}

async function refreshTrend(accounts) {
  const histStore = loadUsageHistoryStore();
  // 并行取，多账号同时按 28 天窗口回溯全量历史
  const perAccount = await Promise.all(
    accounts.map(async (a) => {
      try {
        const u = await fetchUsageHistory(a, histStore[a.id] || {});
        if (u.ok && u.byDay) histStore[a.id] = u.byDay;
        return {
          id: a.id,
          ok: u.ok,
          message: u.message,
          daily: u.daily || [],
          today: u.today || 0,
          week: u.week || 0,
          month: u.month || 0,
          all: u.all || 0,
        };
      } catch (error) {
        return { id: a.id, ok: false, message: String(error?.message || error), daily: [] };
      }
    })
  );
  store.writePrivate(HISTORY_FILE, JSON.stringify(histStore));

  const merged = new Map();
  for (const acc of perAccount) {
    for (const row of acc.daily || []) {
      merged.set(row.date, (merged.get(row.date) || 0) + row.credit);
    }
  }
  const dates = [...merged.keys()].sort();
  const sumAcc = (k) => Number(perAccount.reduce((s, a) => s + (a[k] || 0), 0).toFixed(2));
  const data = {
    ts: Date.now(),
    daily: dates.map((d) => ({ date: d, credit: Number(merged.get(d).toFixed(2)) })),
    total: {
      today: sumAcc('today'),
      week: sumAcc('week'),
      month: sumAcc('month'),
      all: sumAcc('all'),
    },
    accounts: perAccount,
  };
  trendCache = { ts: Date.now(), data };
  return data;
}

function stateSnapshot() {
  return {
    accounts: allAccounts().map(store.view),
    config: store.loadConfig(),
    logs: store.loadLogs().slice(0, 60),
    credits: Object.fromEntries([...creditsCache].map(([k, v]) => [k, v.data])),
    tasks: Object.fromEntries([...tasksCache].map(([k, v]) => [k, v.data])),
    trend: trendCache.data,
    serverNow: Date.now(),
  };
}

/* ---------------- 定时签到 ---------------- */

let lastRunAt = 0;
let autoRunning = false;

function backupMinutes(cfg) {
  return (cfg.backup_times || []).map((t) => {
    const [h, m] = String(t).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  });
}

/**
 * 多时刻兜底：12:00 / 18:00 / 20:00 各守一次。
 * - 全签完就直接歇着；有漏签（含启动时失败的）到下一个时刻自动补
 * - 10 分钟冷却：签失败也不会每 30 秒轰炸官方接口
 * - 启动即签不受时刻表限制（对齐原版行为）
 */
async function autoTick(reason) {
  const cfg = store.loadConfig();
  if (!cfg.auto_enabled || autoRunning) return;

  const accounts = allAccounts();
  if (!accounts.length) return;
  const today = store.today();
  if (accounts.every((a) => a.last_checkin_date === today)) return;

  const now = new Date();
  if (reason !== 'boot') {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (!backupMinutes(cfg).some((t) => nowMin >= t)) return;
    if (Date.now() - lastRunAt < 10 * 60 * 1000) return;
  }

  autoRunning = true;
  lastRunAt = Date.now();
  try {
    await checkinAll();
    if (cfg.auto_growth) {
      for (const a of allAccounts()) {
        try {
          await growth.growthRound(a);
        } catch {}
      }
    }
  } finally {
    autoRunning = false;
  }
}

/* ---------------- 路由 ---------------- */

async function handleApi(req, res, url) {
  const p = url.pathname.replace(/^\/api/, '');
  const method = req.method;

  if (p === '/state' && method === 'GET') return json(res, stateSnapshot());

  if (p === '/checkin' && method === 'POST') {
    const { id } = await readBody(req);
    const target = id && id !== 'all' ? findAccount(id) : null;
    if (id && id !== 'all' && !target) return json(res, { error: '账号不存在' }, 404);
    const result = await checkinAll(target);
    return json(res, { ...result, state: stateSnapshot() });
  }

  if (p === '/credits/refresh' && method === 'POST') {
    const list = await refreshCredits(allAccounts());
    return json(res, { list, state: stateSnapshot() });
  }

  if (p === '/trend' && method === 'GET') {
    const fresh = url.searchParams.get('fresh') === '1';
    if (fresh || !trendCache.data) await refreshTrend(allAccounts());
    return json(res, { trend: trendCache.data });
  }

  if (p === '/tasks' && method === 'GET') {
    const id = url.searchParams.get('id');
    const acc = findAccount(id);
    if (!acc) return json(res, { error: '账号不存在' }, 404);
    const fresh = url.searchParams.get('fresh') === '1';
    const cached = tasksCache.get(id);
    if (!fresh && cached && Date.now() - cached.ts < 60_000) return json(res, cached.data);
    const data = await growth.fetchPending(acc);
    tasksCache.set(id, { ts: Date.now(), data });
    return json(res, data);
  }

  if (p === '/tasks/claim' && method === 'POST') {
    const { id, code } = await readBody(req);
    const acc = findAccount(id);
    if (!acc) return json(res, { error: '账号不存在' }, 404);
    const r = await growth.claimTask(acc, code);
    tasksCache.delete(id);
    return json(res, r);
  }

  if (p === '/growth/run' && method === 'POST') {
    const { id } = await readBody(req);
    const acc = findAccount(id);
    if (!acc) return json(res, { error: '账号不存在' }, 404);
    const r = await growth.growthRound(acc);
    tasksCache.delete(id);
    return json(res, r);
  }

  if (p === '/growth/lottery' && method === 'POST') {
    const { id } = await readBody(req);
    const acc = findAccount(id);
    if (!acc) return json(res, { error: '账号不存在' }, 404);
    return json(res, await growth.lottery(acc));
  }

  if (p === '/login/start' && method === 'POST') {
    try {
      return json(res, await oauth.start());
    } catch (error) {
      return json(res, { error: String(error.message || error) }, 400);
    }
  }

  if (p === '/login/poll' && method === 'GET') {
    return json(res, await oauth.poll(url.searchParams.get('id')));
  }

  if (p === '/login/cancel' && method === 'POST') {
    const { id } = await readBody(req);
    oauth.cancel(id);
    return json(res, { ok: true });
  }

  if (p === '/accounts' && method === 'DELETE') {
    const id = url.searchParams.get('id');
    await store.removeAccount(id);
    creditsCache.delete(id);
    tasksCache.delete(id);
    return json(res, { state: stateSnapshot() });
  }

  if (p === '/config' && method === 'POST') {
    const patch = await readBody(req);
    const config = store.saveConfig(patch);
    return json(res, { config });
  }

  if (p === '/switch' && method === 'POST') {
    return json(
      res,
      { error: '账号切换还没接（要改官方客户端登录态并重启客户端），下个版本做' },
      501
    );
  }

  return json(res, { error: 'not found' }, 404);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(WEB, rel.replace(/^\/+/, ''));
  if (!file.startsWith(WEB)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404).end('not found');
      return;
    }
    let body = buf;
    if (rel === '/index.html') {
      body = Buffer.from(buf.toString('utf8').replace('__WB_TOKEN__', TOKEN));
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (url.pathname.startsWith('/api')) {
    if (req.headers['x-wb-token'] !== TOKEN) return json(res, { error: 'bad token' }, 403);
    try {
      await handleApi(req, res, url);
    } catch (error) {
      json(res, { error: String(error?.message || error) }, 500);
    }
    return;
  }
  serveStatic(req, res, url);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`WB 签到 · 本地服务 http://127.0.0.1:${PORT}`);
  console.log(`数据目录 ${store.DATA_DIR}`);
  if (process.env.WB_DEV) console.log(`token ${TOKEN}`);
  // 开发时用 WB_NO_BOOT_SIGN=1 跳过启动即签，避免反复重启刷日志
  if (!process.env.WB_NO_BOOT_SIGN) setTimeout(() => autoTick('boot'), 2500);
  setInterval(() => autoTick('tick'), 30_000);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));

// 外壳被强杀时（来不及发 SIGTERM），node 子进程跟着退，别留孤儿端口
setInterval(() => {
  if (process.ppid === 1) process.exit(0);
}, 15_000);
