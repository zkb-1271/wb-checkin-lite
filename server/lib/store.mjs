/**
 * 账号库 / 配置 / 日志。目录与文件格式与 WB-Checkin 完全一致（~/.wb-checkin），
 * 这样两个程序可以共用同一份账号，不用重新登录。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA_DIR =
  process.env.WB_CHECKIN_DIR || path.join(os.homedir(), '.wb-checkin');

const ACCOUNTS = path.join(DATA_DIR, 'accounts.json');
const CONFIG = path.join(DATA_DIR, 'config.json');
const LOGS = path.join(DATA_DIR, 'checkin-logs.json');
const LOCK = path.join(DATA_DIR, '.lite.lock');

const MAX_LOGS = 500;

export const DEFAULT_CONFIG = {
  auto_enabled: true,
  backup_times: ['12:00', '18:00', '20:00'],
  auto_growth: true,
};

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(DATA_DIR, 0o700);
  } catch {}
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 原子写 + 0600：先写临时文件再 rename，避免读到半个 JSON。 */
export function writePrivate(file, text) {
  ensureDir();
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

/** 进程内串行 + 跨进程文件锁，避免和 WB-Checkin App 同时写账号库。 */
let chain = Promise.resolve();
async function withLock(fn) {
  const run = async () => {
    let handle = null;
    for (let i = 0; i < 40; i++) {
      try {
        handle = fs.openSync(LOCK, 'wx');
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    try {
      return await fn();
    } finally {
      if (handle !== null) {
        try {
          fs.closeSync(handle);
          fs.unlinkSync(LOCK);
        } catch {}
      }
    }
  };
  const next = chain.then(run, run);
  chain = next.catch(() => {});
  return next;
}

export const loadAccounts = () => {
  const list = readJson(ACCOUNTS, []);
  return Array.isArray(list) ? list : [];
};

export const saveAccounts = (list) =>
  withLock(() => writePrivate(ACCOUNTS, JSON.stringify(list, null, 2)));

export function loadConfig() {
  const raw = readJson(CONFIG, {});
  const cfg = { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
  // 旧版只有 backup_hour/backup_minute，迁移成数组
  if (!Array.isArray(cfg.backup_times) || cfg.backup_times.length === 0) {
    const h = String(cfg.backup_hour ?? 12).padStart(2, '0');
    const m = String(cfg.backup_minute ?? 0).padStart(2, '0');
    cfg.backup_times = [`${h}:${m}`];
  }
  cfg.backup_times = cfg.backup_times
    .filter((t) => /^\d{1,2}:\d{2}$/.test(String(t)))
    .map((t) => {
      const [h, m] = t.split(':');
      return `${String(Number(h)).padStart(2, '0')}:${m}`;
    });
  if (!cfg.backup_times.length) cfg.backup_times = ['12:00'];
  return cfg;
}

export function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch };
  writePrivate(CONFIG, JSON.stringify(next, null, 2));
  return next;
}

export const loadLogs = () => {
  const list = readJson(LOGS, []);
  if (!Array.isArray(list)) return [];
  // 过滤历史遗留的重复「今日已签到」记录；下次 pushLog 落盘时会一并清掉
  return list.filter((l) => l && l.result !== 'already');
};

export async function pushLog(entry) {
  return withLock(() => {
    const list = loadLogs();
    list.unshift(entry);
    writePrivate(LOGS, JSON.stringify(list.slice(0, MAX_LOGS), null, 2));
    return entry;
  });
}

/** 合并一条账号记录：按 id 命中则更新，否则追加。 */
export async function upsertAccount(account) {
  return withLock(() => {
    const list = loadAccounts();
    const idx = list.findIndex(
      (a) => a.id && account.id && a.id === account.id
    );
    if (idx >= 0) list[idx] = { ...list[idx], ...account };
    else list.push(account);
    writePrivate(ACCOUNTS, JSON.stringify(list, null, 2));
    return list;
  });
}

export async function patchAccount(id, patch) {
  return withLock(() => {
    const list = loadAccounts();
    const idx = list.findIndex((a) => a.id === id);
    if (idx < 0) return list;
    list[idx] = { ...list[idx], ...patch };
    writePrivate(ACCOUNTS, JSON.stringify(list, null, 2));
    return list;
  });
}

export async function removeAccount(id) {
  return withLock(() => {
    const list = loadAccounts().filter((a) => a.id !== id);
    writePrivate(ACCOUNTS, JSON.stringify(list, null, 2));
    return list;
  });
}

/** 前端可见字段：绝不含 token。 */
export function view(a) {
  return {
    id: a.id || '',
    uid: a.uid || null,
    nickname: a.nickname || null,
    email: a.email || null,
    domain: a.domain || 'www.codebuddy.cn',
    hasRefreshToken: Boolean(a.refresh_token),
    tokenOwner: a.token_owner === 'checkin' ? 'checkin' : 'client',
    needsRelogin: Boolean(a.needs_relogin),
    needsReloginReason: a.needs_relogin_reason || null,
    expiresAt: a.expiresAt ?? null,
    lastCheckinDate: a.last_checkin_date || null,
    lastCheckinResult: a.last_checkin_result || null,
    lastCheckinMessage: a.last_checkin_message || null,
    lastCheckinAt: a.last_checkin_at || null,
    createdAt: a.createdAt ?? null,
  };
}

export const maskName = (a) => {
  const name = a.nickname || a.email || a.uid || '该账号';
  if (/^\d{6,}$/.test(name)) return `${name.slice(0, 3)}****${name.slice(-4)}`;
  return name;
};

export const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
