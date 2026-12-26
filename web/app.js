/* WB 签到 · 前端。零依赖，所有数据来自本地服务。 */
const TOKEN = document.querySelector('meta[name="wb-token"]')?.content || '';
const $ = (sel) => document.querySelector(sel);

const state = {
  accounts: [],
  config: {},
  logs: [],
  credits: {},
  tasks: {},
  trend: null,
  selectedTaskAccount: null,
  trendRange: 14,
  expiryRange: 7,
  chart: null,
  expiryChart: null,
  busy: false,
};

/* ---------------- 网络 ---------------- */

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'X-WB-Token': TOKEN, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) throw new Error(`请求失败 ${res.status}`);
  if (data.error && !data.accounts) throw new Error(data.error);
  return data;
}

function absorb(snapshot) {
  if (!snapshot) return;
  Object.assign(state, {
    accounts: snapshot.accounts ?? state.accounts,
    config: snapshot.config ?? state.config,
    logs: snapshot.logs ?? state.logs,
    credits: snapshot.credits ?? state.credits,
    tasks: snapshot.tasks ?? state.tasks,
    trend: snapshot.trend ?? state.trend,
  });
}

/* ---------------- 工具 ---------------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const maskName = (a) => {
  const name = a.nickname || a.email || a.uid || '该账号';
  if (/^\d{6,}$/.test(name)) return `${name.slice(0, 3)}****${name.slice(-4)}`;
  return name;
};

const fmtMoney = (v) => {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  return n >= 1000 ? n.toLocaleString('zh-CN', { maximumFractionDigits: 0 }) : n.toFixed(n % 1 ? 2 : 0);
};

const timeOf = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return `${sameDay ? '' : `${p(d.getMonth() + 1)}-${p(d.getDate())} `}${p(d.getHours())}:${p(d.getMinutes())}`;
};

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

function setBusy(on) {
  state.busy = on;
  document.querySelectorAll('.hero-actions .btn').forEach((b) => (b.disabled = on));
}

const todayStr = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const signedToday = (a) => a.lastCheckinDate === todayStr() && a.lastCheckinResult !== 'fail';

/* ---------------- 渲染：概览 ---------------- */

function renderHero() {
  const total = state.accounts.length;
  const signed = state.accounts.filter(signedToday).length;
  const pending = total - signed;
  const set = (k, v) => {
    const el = document.querySelector(`[data-k="${k}"]`);
    if (el) el.textContent = v;
  };
  set('total', total);
  set('signed', signed);
  set('pending', pending);
  $('#checkinAll').textContent = pending ? '全部签到' : '已全部签到';
  $('#checkinAll').disabled = state.busy || !total;
  $('#growthAll').disabled = state.busy || !total;
  $('#refreshCredits').disabled = state.busy || !total;
}

/* ---------------- 渲染：账号 ---------------- */

function statusChip(a) {
  if (a.needsRelogin) return `<span class="chip chip--fail"><i class="chip-dot"></i>需重新登录</span>`;
  if (a.lastCheckinResult === 'fail') return `<span class="chip chip--fail"><i class="chip-dot"></i>签到失败</span>`;
  if (signedToday(a)) return `<span class="chip"><i class="chip-dot"></i>今日已签</span>`;
  return `<span class="chip chip--pending"><i class="chip-dot"></i>待签到</span>`;
}

function renderAccounts() {
  const box = $('#accounts');
  const meta = $('#accountsMeta');
  meta.textContent = state.accounts.length ? `${state.accounts.length} 个账号` : '';

  if (!state.accounts.length) {
    box.innerHTML = `<div class="empty"><strong>还没有账号</strong>点右上角「添加账号」，用独立登录逐个授权</div>`;
    return;
  }

  box.innerHTML = state.accounts
    .map((a, i) => {
      const c = state.credits[a.id];
      // 只显示剩余；总量放 title 里备查
      const amount = c && c.ok ? `<em>剩余</em>${fmtMoney(c.remain)}` : '—';
      const amountTitle = c && c.ok ? `剩余 ${fmtMoney(c.remain)} / 总量 ${fmtMoney(c.total)}` : '';
      const owner = a.tokenOwner === 'checkin' ? '独立凭证' : '客户端凭证';
      return `
      <div class="row" data-account="${esc(a.id)}">
        <div class="row-idx">${i + 1}</div>
        <div class="row-main">
          <div class="row-title">${esc(maskName(a))} ${statusChip(a)}</div>
          <div class="row-sub">${esc(a.uid || '')}${a.uid ? ' · ' : ''}${esc(a.domain)} · ${owner}</div>
        </div>
        <div class="row-right">
          <div class="row-amount" title="${amountTitle}">${amount}</div>
          <button class="btn btn-mini" data-act="checkin" ${state.busy ? 'disabled' : ''}>签到</button>
          <button class="btn btn-mini" data-act="growth">领奖</button>
          <button class="btn btn-mini btn-warn" data-act="remove" title="只从本工具移除，不影响官方账号">删除</button>
        </div>
      </div>`;
    })
    .join('');
}

/* ---------------- 渲染：待体验 ---------------- */

function taskAccounts() {
  return state.accounts.filter((a) => {
    const t = state.tasks[a.id];
    return t && t.ok && (t.pending || []).length;
  });
}

function renderTasks() {
  const block = $('#tasksBlock');
  const list = taskAccounts();
  if (!list.length) {
    block.hidden = true;
    return;
  }
  block.hidden = false;

  if (!list.some((a) => a.id === state.selectedTaskAccount)) {
    state.selectedTaskAccount = list[0].id;
  }
  const cur = list.find((a) => a.id === state.selectedTaskAccount) || list[0];
  const data = state.tasks[cur.id] || { pending: [] };

  $('#taskPills').innerHTML = list
    .map((a) => {
      const n = (state.tasks[a.id]?.pending || []).length;
      return `<button class="pill" data-task-pill="${esc(a.id)}" aria-selected="${a.id === cur.id}">${esc(maskName(a))} ${n}</button>`;
    })
    .join('');

  const totalReward = (data.pending || []).reduce((s, t) => s + (t.reward || 0), 0);
  $('#tasksMeta').textContent = `${(data.pending || []).length} 项 · +${totalReward} 积分`;

  $('#tasks').innerHTML = (data.pending || [])
    .map(
      (t) => `
      <div class="row task-row">
        <div class="row-main">
          <div class="task-title">${esc(t.title)}</div>
          ${t.description ? `<div class="task-desc">${esc(t.description)}</div>` : ''}
          ${t.target > 1 ? `<div class="task-progress">进度 ${t.current}/${t.target}</div>` : ''}
        </div>
        <div class="row-right">
          <span class="reward">+${t.reward}</span>
          <button class="btn btn-mini" data-act="open-task" data-url="${esc(t.jumpUrl)}">去体验</button>
        </div>
      </div>`
    )
    .join('') || `<div class="empty">这个账号暂时没有待体验任务</div>`;
}


/* ---------------- Chart.js：条形趋势 ---------------- */

const INK = '#18181b';
const INK_3 = '#737373';  // kb 口径对齐 2026-11-29：a11y 4.5:1

function palette(daily) {
  return daily.map((_, i) => (i === daily.length - 1 ? INK : '#e4e4e7'));
}

const calcAvg = (daily) =>
  daily.length ? daily.reduce((s, d) => s + d.credit, 0) / daily.length : 0;

function buildChartConfig(daily, sum) {
  // 平均参考线：虚线 + 右端小标签（读 chart.$avg 动态值，切 7/14/30/全部 时才跟着变）
  const avgLine = {
    id: 'avgLine',
    afterDatasetsDraw(chart) {
      const { ctx, chartArea: area, scales: s } = chart;
      if (!area || !s.y) return;
      const avg = chart.$avg ?? 0;
      const y = s.y.getPixelForValue(avg);
      if (y < area.top + 4 || y > area.bottom - 4) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(24,24,27,0.30)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(area.left, y);
      ctx.lineTo(area.right, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(24,24,27,0.55)';
      ctx.font = '500 9.5px -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`均值 ${fmtMoney(avg)}`, area.right - 2, y - 3);
      ctx.restore();
    },
  };

  return {
    type: 'bar',
    data: {
      labels: daily.map((d) => d.date.slice(5)),
      datasets: [
        {
          data: daily.map((d) => d.credit),
          backgroundColor: palette(daily),
          hoverBackgroundColor: daily.map((_, i) => (i === daily.length - 1 ? '#000' : '#d4d4d8')),
          borderRadius: { topLeft: 3, topRight: 3, bottomLeft: 0, bottomRight: 0 },
          borderSkipped: false,
          barPercentage: 0.72,
          categoryPercentage: 0.92,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 320, easing: 'easeOutQuart' },
      layout: { padding: { top: 12, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false, external: externalTooltip, position: 'nearest' },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: INK_3,
            font: { size: 12 },
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 14,
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(24,24,27,0.09)', drawTicks: false },
          border: { display: false },
          ticks: {
            display: true,
            maxTicksLimit: 3,
            color: INK_3,
            font: { size: 11 },
            padding: 8,
            callback: (v) => fmtMoney(v),
          },
        },
      },
    },
    plugins: [avgLine],
  };
}

function updateChart(chart, daily, sum) {
  chart.data.labels = daily.map((d) => d.date.slice(5));
  const avg = calcAvg(daily);
  chart.$sum = sum;
  chart.$avg = avg;
  chart.$dates = daily.map((d) => d.date);
  chart.data.datasets[0].data = daily.map((d) => d.credit);
  chart.data.datasets[0].backgroundColor = palette(daily);
  chart.data.datasets[0].hoverBackgroundColor = daily.map((_, i) =>
    i === daily.length - 1 ? '#000' : '#d4d4d8'
  );
  chart.update();
}

/**
 * HTML 自绘 tooltip（替代 Chart.js 画布黑块）：
 * 白卡片 + 发丝边 + 多层柔和投影，与整站设计语言一致。
 * caretX/caretY 是相对 canvas 的数据点坐标，直接映射到 #chart 容器。
 */
function externalTooltip(context) {
  const { chart, tooltip } = context;
  const container = chart.canvas.parentElement;
  let el = container.querySelector('.tip-card');
  if (!el) {
    el = document.createElement('div');
    el.className = 'tip-card';
    container.appendChild(el);
  }
  if (tooltip.opacity === 0) {
    el.style.opacity = '0';
    return;
  }
  const point = tooltip.dataPoints?.[0];
  if (!point) return;

  const v = point.parsed.y || 0;
  const total = chart.$sum || 0;
  const share = total ? Math.round((v / total) * 100) : 0;
  const avg = chart.$avg || 0;
  const diff = avg ? v - avg : 0;
  const vs = !avg ? '' : diff >= 0 ? `高于均值 ${fmtMoney(diff)}` : `低于均值 ${fmtMoney(-diff)}`;
  const full = chart.$dates?.[point.dataIndex] || '';
  const [y, m, d] = full.split('-').map(Number);
  const curYear = new Date().getFullYear();
  const dateLabel = full
    ? y === curYear
      ? `${m} 月 ${d} 日`
      : `${y} 年 ${m} 月 ${d} 日`
    : String(point.label || '');

  el.innerHTML = `
    <div class="tip-date">${dateLabel}</div>
    <div class="tip-val">${fmtMoney(v)}<small>积分</small></div>
    <div class="tip-sub">占 ${share}%${vs ? ` · ${vs}` : ''}</div>`;

  const host = container.getBoundingClientRect();
  el.style.opacity = '1';

  // 定位：贴在柱顶右侧（Stripe 式），完全不挡柱子；贴右边时翻到左侧
  // 注意 caretY 是柱子的几何中心，直接用会压在柱子半腰——要用 element.y（柱顶）
  const cw = el.offsetWidth;
  const ch = el.offsetHeight;
  const barTopY = point.element ? point.element.y : tooltip.caretY;
  const anchorX = point.element ? point.element.x : tooltip.caretX;
  // 贴柱子"边缘"而不是中心：右半宽 + 8px，翻面同理，卡片始终黏在柱边
  const half = point.element && point.element.width ? point.element.width / 2 : 8;
  let left = anchorX + half + 8;
  if (left + cw > host.width - 4) left = anchorX - half - 8 - cw;
  left = Math.min(Math.max(left, 4), host.width - cw - 4);
  let top = barTopY - 12;
  top = Math.min(Math.max(top, 4), host.height - ch - 4);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

/* ---------------- 渲染：趋势 ---------------- */

function renderTrend() {
  const t = state.trend;
  const box = $('#trend');
  const set = (k, v) => {
    const el = box.querySelector(`[data-k="${k}"]`);
    if (el) el.textContent = v;
  };
  // 占位时只换图表区域，绝不整卡重写：否则数据回来时 #chart 已不存在
  if (!t || !t.daily) {
    set('today', '—');
    set('week', '—');
    set('month', '—');
    const chart = $('#chart');
    if (chart) chart.innerHTML = `<div class="chart-skeleton"></div>`;
    const table = $('#trendTable');
    if (table) table.innerHTML = '';
    $('#trendMeta').textContent = t === 'error' ? '取数失败，点刷新重试' : '正在取用量…';
    return;
  }
  set('today', fmtMoney(t.total.today));
  set('week', fmtMoney(t.total.week));
  set('month', fmtMoney(t.total.month));

  const daily = state.trendRange === 'all' ? (t.daily || []) : (t.daily || []).slice(-state.trendRange);
  const sum = daily.reduce((acc, d) => acc + d.credit, 0);

  if (!state.chart) {
    const canvas = document.createElement('canvas');
    canvas.height = 168;
    $('#chart').innerHTML = '';
    $('#chart').appendChild(canvas);
    state.chart = new Chart(canvas, buildChartConfig(daily, sum));
    state.chart.$sum = sum;
    state.chart.$avg = calcAvg(daily);
    state.chart.$dates = daily.map((d) => d.date);
  } else {
    updateChart(state.chart, daily, sum);
  }
  // 调试：?tipdemo 强制显示一张 tooltip（验样式用）
  if (new URLSearchParams(location.search).has('tipdemo') && state.chart) {
    const i = Math.min(3, daily.length - 1);
    const d = daily[i];
    if (d) {
      const { left, width } = state.chart.chartArea;
      externalTooltip({
        chart: state.chart,
        tooltip: {
          opacity: 1,
          dataPoints: [{ parsed: { y: d.credit }, label: d.date.slice(5) }],
          caretX: left + (width * (i + 0.5)) / daily.length,
          caretY: state.chart.scales.y.getPixelForValue(d.credit),
        },
      });
    }
  }

  const rows = (t.accounts || [])
    .map((acc) => {
      const a = state.accounts.find((x) => x.id === acc.id);
      const name = a ? maskName(a) : acc.id.slice(0, 12);
      const cell = (v) => (acc.ok ? fmtMoney(v) : '—');
      return `<tr><td>${esc(name)}</td><td>${cell(acc.today)}</td><td>${cell(acc.week)}</td><td>${cell(acc.month)}</td></tr>`;
    })
    .join('');
  $('#trendTable').innerHTML = `<thead><tr><th>账号</th><th>今日</th><th>7 日</th><th>30 日</th></tr></thead><tbody>${rows}</tbody>`;
  $('#trendMeta').textContent =
    state.trendRange === 'all' && daily.length
      ? `更新于 ${timeOf(t.ts)} · 自 ${daily[0].date} 起`
      : `更新于 ${timeOf(t.ts)}`;
}


/* ---------------- 渲染：积分到期（未来 7 天，按账号堆叠） ---------------- */

const EXPIRY_SHADES = ['#18181b', '#8a8a94', '#c9c9d0', '#e4e4e7', '#a8a8b2', '#6b6b74'];

/** 到期预警取「逐笔发放」的积分（grants）：每日签到每笔 100 分独立到期；
 *  summary 的 packages 只是按代码聚合的余额，看不到签到积分的到期日。 */
function expiryItems(c) {
  if (Array.isArray(c.grants)) return c.grants;
  return c.packages || [];  // 旧缓存兜底
}

function sourceLabel(p) {
  const s = String(p.source || '');
  if (s === 'daily_checkin') return '每日签到';
  if (s.startsWith('growth_task')) return '成长任务';
  if (s.startsWith('compensation')) return '补偿返还';
  if (s.startsWith('workbuddy_invite')) return '邀请奖励';
  if (!s) return p.reason || '活动礼包';
  return p.reason || s;
}

function renderExpiry() {
  const chartBox = $('#expiryChart');
  const table = $('#expiryTable');
  const empty = $('#expiryEmpty');
  const legend = $('#expiryLegend');
  const meta = $('#expiryMeta');

  // 收集：未来 7 天内到期、剩余量 > 0 的积分包
  const now = new Date();
  const days = [7, 14, 30].includes(state.expiryRange) ? state.expiryRange : 7;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = startToday + days * 86400000;
  const rows = [];
  const accounts = [];
  for (const a of state.accounts) {
    const c = state.credits[a.id];
    if (!c || !c.ok) continue;
    for (const p of expiryItems(c)) {
      if (!p.expiresAtMs || p.remain <= 0) continue;
      if (p.expiresAtMs < startToday || p.expiresAtMs >= end) continue;
      rows.push({ account: a, pack: p });
      if (!accounts.find((x) => x.id === a.id)) accounts.push(a);
    }
  }
  rows.sort((x, y) => x.pack.expiresAtMs - y.pack.expiresAtMs);

  // 调试：?expdemo 造一批演示数据（仅验样式）
  if (new URLSearchParams(location.search).has('expdemo') && rows.length === 0) {
    const fake = state.accounts.slice(0, 3);
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    [[0, 0, 200], [2, 1, 480], [2, 2, 120], [5, 0, 60], [6, 1, 300]].forEach(([d, ai, amt], k) => {
      const a = fake[ai];
      if (!a) return;
      rows.push({
        account: a,
        pack: { name: `演示积分包 ${k + 1}`, source: 'daily_checkin', remain: amt, expiresAtMs: base + (d + 1) * 86400000 - 60000, expiresAt: '' },
      });
      if (!accounts.find((x) => x.id === a.id)) accounts.push(a);
    });
  }

  // 最近到期（不限窗口）：标题下方常驻一行，窗口再短也能看到下一笔
  const note = $('#expiryNote');
  const future = [];
  for (const a of state.accounts) {
    const c = state.credits[a.id];
    if (!c || !c.ok) continue;
    for (const p of expiryItems(c)) {
      if (!p.expiresAtMs || p.remain <= 0) continue;
      if (p.expiresAtMs < startToday) continue;
      future.push({ ms: p.expiresAtMs, remain: p.remain });
    }
  }
  // 最近那一天的「合计」：多个账号同一天到期要加在一起
  const nearestMs = future.length ? Math.min(...future.map((f) => f.ms)) : null;
  if (nearestMs != null) {
    const d = new Date(nearestMs);
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayEnd = dayStart + 86400000;
    const sameDay = future.filter((f) => f.ms >= dayStart && f.ms < dayEnd);
    const sum = sameDay.reduce((acc, f) => acc + f.remain, 0);
    // 自然日差：今天到期（含当天稍晚几小时）显示「今天」，不是「1 天后」
    const inDays = Math.max(0, Math.round((dayStart - startToday) / 86400000));
    const dayText = inDays === 0 ? '今天' : `${inDays} 天后`;
    const packText = sameDay.length > 1 ? ` · ${sameDay.length} 笔` : '';
    note.innerHTML = `最近到期 <b>${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}</b> · ${dayText} · ${fmtMoney(sum)} 积分${packText}`;
    note.classList.toggle('is-soon', inDays <= 7);
    note.hidden = false;
  } else {
    note.hidden = true;
  }

  if (!rows.length) {
    empty.innerHTML = `<strong>未来 ${days} 天没有积分到期</strong>当前范围内没有要过期的积分包`;
    // 空态：藏图表和表格
    chartBox.style.display = 'none';
    legend.style.display = 'none';
    table.innerHTML = '';
    empty.hidden = false;
    meta.textContent = '';
    if (state.expiryChart) { state.expiryChart.destroy(); state.expiryChart = null; }
    return;
  }
  chartBox.style.display = '';
  legend.style.display = '';
  empty.hidden = true;

  // 7 天的 x 轴（连续日期，哪怕当天没有到期的）
  const dayKeys = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(startToday + i * 86400000);
    dayKeys.push(`${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  const dayIdx = Object.fromEntries(dayKeys.map((k, i) => [k, i]));

  const datasets = accounts.map((a, i) => ({
    label: maskName(a),
    data: dayKeys.map((k) => {
      let sum = 0;
      for (const r of rows) {
        const t = r.pack.expiresAtMs;
        const d = new Date(t);
        const key = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (key === k && r.account.id === a.id) sum += r.pack.remain;
      }
      return Math.round(sum * 100) / 100;
    }),
    backgroundColor: EXPIRY_SHADES[i % EXPIRY_SHADES.length],
    hoverBackgroundColor: EXPIRY_SHADES[i % EXPIRY_SHADES.length],
    borderRadius: 2,
    barPercentage: 0.62,
    categoryPercentage: 0.9,
  }));

  legend.innerHTML = accounts
    .map((a, i) => `<span><i style="background:${EXPIRY_SHADES[i % EXPIRY_SHADES.length]}"></i>${esc(maskName(a))}</span>`)
    .join('');

  const totalExp = rows.reduce((acc, r) => acc + r.pack.remain, 0);
  meta.textContent = `未来 ${days} 天 ${fmtMoney(totalExp)} 积分到期 · ${rows.length} 笔`;

  if (state.expiryChart) { state.expiryChart.destroy(); state.expiryChart = null; }
  const canvas = document.createElement('canvas');
  chartBox.innerHTML = '';
  chartBox.appendChild(canvas);
  state.expiryChart = new Chart(canvas, {
    type: 'bar',
    data: { labels: dayKeys, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 320, easing: 'easeOutQuart' },
      layout: { padding: { top: 12, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false, external: stackedTooltip, position: 'nearest' },
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          border: { display: false },
          ticks: { color: INK_3, font: { size: 12 }, maxRotation: 0 },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          grid: { color: 'rgba(24,24,27,0.09)', drawTicks: false },
          border: { display: false },
          ticks: { display: true, maxTicksLimit: 3, color: INK_3, font: { size: 11 }, padding: 8, callback: (v) => fmtMoney(v) },
        },
      },
    },
  });

  // 明细表：按到期时间排序
  table.innerHTML = `<thead><tr><th>账号</th><th>来源</th><th>积分包</th><th>到期数量</th><th>到期时间</th></tr></thead><tbody>${rows
    .map(
      (r) => `<tr>
        <td>${esc(maskName(r.account))}</td>
        <td>${esc(sourceLabel(r.pack))}</td>
        <td>${esc(r.pack.name)}</td>
        <td>${fmtMoney(r.pack.remain)}</td>
        <td>${esc(r.pack.expiresAt || '')}</td>
      </tr>`
    )
    .join('')}</tbody>`;
}

/** 堆叠柱的 tooltip：列出当天各账号到期量 + 合计，锚在柱群顶端 */
function stackedTooltip(context) {
  const { chart, tooltip } = context;
  const container = chart.canvas.parentElement;
  let el = container.querySelector('.tip-card');
  if (!el) {
    el = document.createElement('div');
    el.className = 'tip-card';
    container.appendChild(el);
  }
  if (tooltip.opacity === 0) {
    el.style.opacity = '0';
    return;
  }
  const points = (tooltip.dataPoints || []).filter((dp) => dp.parsed.y > 0);
  if (!points.length) {
    el.style.opacity = '0';
    return;
  }
  const total = points.reduce((s, dp) => s + dp.parsed.y, 0);
  const lines = points
    .map((dp) => `<div class="tip-sub">${esc(dp.dataset.label)} · ${fmtMoney(dp.parsed.y)}</div>`)
    .join('');
  const label = String(points[0].label || '');
  el.innerHTML = `
    <div class="tip-date">${label} 到期</div>
    <div class="tip-val">${fmtMoney(total)}<small>积分</small></div>
    ${lines}`;

  const host = container.getBoundingClientRect();
  el.style.opacity = '1';
  const cw = el.offsetWidth;
  const ch = el.offsetHeight;
  const minY = Math.min(...points.map((dp) => (dp.element ? dp.element.y : tooltip.caretY)));
  let left = tooltip.caretX - cw / 2;
  left = Math.min(Math.max(left, 4), host.width - cw - 4);
  let top = minY - ch - 8;
  top = Math.min(Math.max(top, 4), host.height - ch - 4);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

/* ---------------- 渲染：设置与日志 ---------------- */

function renderSettings() {
  const c = state.config || {};
  const on = Boolean(c.auto_enabled);
  $('#autoSwitch').setAttribute('aria-checked', String(on));
  $('#growthSwitch').setAttribute('aria-checked', String(Boolean(c.auto_growth)));
  const times = (c.backup_times && c.backup_times.length ? c.backup_times : ['12:00', '18:00', '20:00']);
  document.querySelectorAll('.time-group .time').forEach((el, i) => {
    const v = times[i] || '';
    if (el.textContent !== v) el.textContent = v;
  });
}

function renderLogs() {
  const box = $('#logs');
  if (!state.logs.length) {
    box.innerHTML = `<div class="empty">还没有签到记录</div>`;
    return;
  }
  box.innerHTML = state.logs
    .map((l) => {
      const label = l.result === 'fail' ? '失败' : '成功';
      const cls = l.result === 'fail' ? 'log-result--fail' : '';
      return `<div class="row">
        <span class="log-time">${timeOf(l.ts)}</span>
        <span class="log-name" title="${esc(l.account)}">${esc(l.account)}</span>
        <span class="log-msg">${esc(l.message)}</span>
        <span class="log-result ${cls}">${label}</span>
      </div>`;
    })
    .join('');
}

function renderAll() {
  renderHero();
  renderAccounts();
  renderTasks();
  renderTrend();
  renderExpiry();
  renderSettings();
  renderLogs();
}

/* ---------------- 数据刷新 ---------------- */

async function loadState() {
  const snap = await api('/state');
  absorb(snap);
  renderAll();
}

async function refreshCredits({ silent = false } = {}) {
  setBusy(true);
  try {
    const r = await api('/credits/refresh', { method: 'POST', body: {} });
    absorb(r.state);
    renderHero();
    renderAccounts();
    renderExpiry();
    if (!silent) toast('积分已刷新');
  } catch (e) {
    if (!silent) toast(`积分刷新失败：${e.message}`);
  } finally {
    setBusy(false);
  }
}

async function loadTrend(fresh = false) {
  try {
    const r = await api(`/trend${fresh ? '?fresh=1' : ''}`);
    if (!r.trend || r.trend.error) throw new Error(r.trend?.error || '没有数据');
    state.trend = r.trend;
    renderTrend();
  } catch (e) {
    state.trend = 'error';
    renderTrend();
    $('#trendMeta').textContent = `取数失败：${e.message}`;
  }
}

async function loadTasksFor(accounts) {
  let changed = false;
  for (const a of accounts) {
    try {
      const r = await api(`/tasks?id=${encodeURIComponent(a.id)}`);
      state.tasks[a.id] = r;
      changed = true;
    } catch {}
  }
  if (changed) renderTasks();
}

/* ---------------- 动作 ---------------- */

async function checkin(id) {
  setBusy(true);
  try {
    const r = await api('/checkin', { method: 'POST', body: { id: id || 'all' } });
    absorb(r.state);
    renderAll();
    const msg = r.failed
      ? `${r.total} 个账号：成功 ${r.succeeded}，失败 ${r.failed}`
      : `${r.succeeded} 个账号已处理`;
    toast(msg);
    loadTasksFor(state.accounts);
    if (state.config.auto_growth) loadTrend(true);
  } catch (e) {
    toast(`签到失败：${e.message}`);
  } finally {
    setBusy(false);
  }
}

async function growthAll() {
  setBusy(true);
  try {
    let credit = 0;
    for (const a of state.accounts) {
      try {
        const r = await api('/growth/run', { method: 'POST', body: { id: a.id } });
        credit += (r.travel?.claimed || 0) + (r.tasks?.credit || 0);
      } catch {}
    }
    await loadState();
    loadTasksFor(state.accounts);
    refreshCredits({ silent: true });
    toast(credit ? `成长中心已处理，+${Math.round(credit)} 积分` : '成长中心已处理');
  } catch (e) {
    toast(`处理失败：${e.message}`);
  } finally {
    setBusy(false);
  }
}

async function removeAccount(id) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) return;
  const ok = confirm(`从本工具移除「${maskName(a)}」？\n只删本地凭证，不影响官方账号。`);
  if (!ok) return;
  const r = await api(`/accounts?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  absorb(r.state);
  renderAll();
  toast('已移除');
}

async function saveConfig(patch) {
  const r = await api('/config', { method: 'POST', body: patch });
  state.config = r.config;
  renderSettings();
}

/* ---------------- 添加账号 ---------------- */

let loginTimer = null;

async function startLogin() {
  $('#loginMask').hidden = false;
  $('#loginText').textContent = '正在向官方申请登录…';
  try {
    const r = await api('/login/start', { method: 'POST', body: {} });
    $('#loginText').textContent = '已在浏览器打开授权页，完成登录后会自动添加。';
    let ticks = 0;
    clearInterval(loginTimer);
    loginTimer = setInterval(async () => {
      ticks += 1;
      if (ticks > 300) {
        clearInterval(loginTimer);
        $('#loginText').textContent = '等待超时，请重新发起。';
        return;
      }
      try {
        const p = await api(`/login/poll?id=${encodeURIComponent(r.loginId)}`);
        if (p.status === 'ok') {
          clearInterval(loginTimer);
          $('#loginMask').hidden = true;
          await loadState();
          refreshCredits({ silent: true });
          loadTasksFor(state.accounts);
          loadTrend();
          toast(`已添加 ${p.nickname || '账号'}`);
        } else if (p.status === 'error') {
          clearInterval(loginTimer);
          $('#loginText').textContent = p.error || '登录失败';
        }
      } catch {}
    }, 2000);
  } catch (e) {
    $('#loginText').textContent = `发起登录失败：${e.message}`;
  }
}

/* ---------------- 事件 ---------------- */

$('#checkinAll').addEventListener('click', () => checkin('all'));
$('#growthAll').addEventListener('click', growthAll);
$('#refreshCredits').addEventListener('click', () => refreshCredits());
$('#addAccount').addEventListener('click', startLogin);
$('#trendRefresh').addEventListener('click', () => loadTrend(true));

$('#expiryRange').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-expiry-range]');
  if (!btn) return;
  state.expiryRange = Number(btn.dataset.expiryRange);
  $('#expiryRange')
    .querySelectorAll('button')
    .forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
  renderExpiry();
});

$('#trendRange').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-range]');
  if (!btn) return;
  state.trendRange = btn.dataset.range === 'all' ? 'all' : Number(btn.dataset.range);
  $('#trendRange')
    .querySelectorAll('button')
    .forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
  renderTrend();
});

// hover 数值：柱子可能只有 2px 高，热区放大到整列
$('#chart').addEventListener('mouseover', (ev) => {
  const slot = ev.target.closest('.bar-slot');
  const tip = $('#chart .tip');
  if (!slot || !tip) return;
  const credit = Number(slot.dataset.credit || 0);
  const share = Number(slot.dataset.share || 0);
  tip.innerHTML = `<b>${slot.dataset.date.slice(5)}</b><span>${fmtMoney(credit)} 积分 · 占 ${share}%</span>`;
  tip.hidden = false;
  const host = $('#chart').getBoundingClientRect();
  const rect = slot.getBoundingClientRect();
  const x = rect.left - host.left + rect.width / 2;
  tip.style.left = `${Math.min(Math.max(x, 44), host.width - 44)}px`;
});
$('#chart').addEventListener('mouseleave', () => {
  const tip = $('#chart .tip');
  if (tip) tip.hidden = true;
});
$('#tasksRefresh').addEventListener('click', () => loadTasksFor(taskAccounts()));

$('#loginCancel').addEventListener('click', () => {
  clearInterval(loginTimer);
  $('#loginMask').hidden = true;
});

$('#accounts').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('[data-account]')?.dataset.account;
  const act = btn.dataset.act;
  if (act === 'checkin') checkin(id);
  if (act === 'remove') removeAccount(id);
  if (act === 'growth') {
    setBusy(true);
    api('/growth/run', { method: 'POST', body: { id } })
      .then(async () => {
        await loadState();
        loadTasksFor(state.accounts);
        refreshCredits({ silent: true });
        toast('成长中心已处理');
      })
      .catch((e) => toast(`处理失败：${e.message}`))
      .finally(() => setBusy(false));
  }
});

$('#taskPills').addEventListener('click', (ev) => {
  const pill = ev.target.closest('[data-task-pill]');
  if (!pill) return;
  state.selectedTaskAccount = pill.dataset.taskPill;
  renderTasks();
});

$('#tasks').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-act="open-task"]');
  if (!btn) return;
  const url = btn.dataset.url;
  if (!url) return toast('这个任务没有跳转地址');
  try {
    window.location.href = url;
  } catch {
    navigator.clipboard?.writeText(url);
    toast('已复制跳转地址');
  }
});

$('#autoSwitch').addEventListener('click', () => {
  saveConfig({ auto_enabled: !state.config.auto_enabled });
});
$('#growthSwitch').addEventListener('click', () => {
  saveConfig({ auto_growth: !state.config.auto_growth });
});
/* 时间药丸 → 点击弹出滚轮选择器（时/分两列，CSS scroll-snap；规范见 ~/kb/ui-app/components/time-picker.md） */
const TIME_ROW = 36;  // 与 .wheel-item 高度一致，改一处要两处同改
let editingSlot = -1;

function currentTimes() {
  const c = state.config || {};
  const t = (c.backup_times && c.backup_times.length ? c.backup_times : ['12:00', '18:00', '20:00']).slice();
  while (t.length < 3) t.push('12:00');
  return t;
}

function buildWheel(el, count) {
  el.innerHTML = Array.from(
    { length: count },
    (_, i) => `<div class="wheel-item" role="option" data-v="${i}">${String(i).padStart(2, '0')}</div>`
  ).join('');
  el.addEventListener('scroll', () => syncWheel(el), { passive: true });
  el.addEventListener('click', (ev) => {
    const item = ev.target.closest('.wheel-item');
    if (item) setWheel(el, Number(item.dataset.v), true);
  });
  el.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
    ev.preventDefault();
    const n = el.children.length;
    const next = (wheelIndex(el) + (ev.key === 'ArrowUp' ? -1 : 1) + n) % n;
    setWheel(el, next, true);
  });
}

function wheelIndex(el) {
  const n = el.children.length || 1;
  return Math.max(0, Math.min(n - 1, Math.round(el.scrollTop / TIME_ROW)));
}

function syncWheel(el) {
  const idx = wheelIndex(el);
  if (el.dataset.idx === String(idx)) return;
  el.dataset.idx = String(idx);
  [...el.children].forEach((c, i) => c.classList.toggle('is-active', i === idx));
}

function setWheel(el, idx, smooth = false) {
  el.dataset.idx = '';
  el.scrollTo({ top: idx * TIME_ROW, behavior: smooth ? 'smooth' : 'auto' });
  syncWheel(el);
}

buildWheel($('#wheelHour'), 24);
buildWheel($('#wheelMinute'), 60);

function openTimePop(slot, anchor) {
  editingSlot = slot;
  const [h, m] = (currentTimes()[slot] || '12:00').split(':').map(Number);
  document.querySelectorAll('.time-group .time').forEach((b) =>
    b.setAttribute('aria-expanded', String(Number(b.dataset.slot) === slot))
  );
  const pop = $('#timePop');
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = r.left + r.width / 2 - pr.width / 2;
  left = Math.min(Math.max(left, 8), window.innerWidth - pr.width - 8);
  let top = r.bottom + 8;
  if (top + pr.height > window.innerHeight - 8) top = r.top - pr.height - 8;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  // 先显示再定位滚动：hidden 时 scrollTop 设不进去；打开用 auto，别让它从 00 滚一遍
  requestAnimationFrame(() => {
    setWheel($('#wheelHour'), h || 0);
    setWheel($('#wheelMinute'), m || 0);
    $('#wheelHour').focus({ preventScroll: true });  // 键盘可立即用 ↑↓，不弹输入法
  });
}

function closeTimePop() {
  editingSlot = -1;
  $('#timePop').hidden = true;
  document.querySelectorAll('.time-group .time').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

function commitTimePop() {
  if (editingSlot < 0) return;
  const h = wheelIndex($('#wheelHour'));
  const m = wheelIndex($('#wheelMinute'));
  const times = currentTimes();
  times[editingSlot] = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  saveConfig({ backup_times: times });
  closeTimePop();
}

document.querySelectorAll('.time-group .time').forEach((btn) => {
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', () => {
    if (Number(btn.dataset.slot) === editingSlot) return closeTimePop();
    openTimePop(Number(btn.dataset.slot), btn);
  });
});

$('#tpOk').addEventListener('click', commitTimePop);
$('#tpCancel').addEventListener('click', closeTimePop);

// 点外面 / Esc / Enter
document.addEventListener('mousedown', (ev) => {
  if ($('#timePop').hidden) return;
  if (ev.target.closest('#timePop') || ev.target.closest('.time-group')) return;
  closeTimePop();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('#timePop').hidden) closeTimePop();
  if (ev.key === 'Enter' && !$('#timePop').hidden) commitTimePop();
});

/* ---------------- 打开主界面：必签到 + 刷新界面数据 ---------------- */

let lastShowAt = 0;
async function onShow() {
  // visibilitychange / focus / 外壳显式调用 可能同时到位，2.5s 内只处理一次
  const now = Date.now();
  if (now - lastShowAt < 2500) return;
  lastShowAt = now;

  // 1) 无论如何先签一轮（幂等：已签只会返回「今日已签到」）
  try {
    const r = await api('/checkin', { method: 'POST', body: { id: 'all' } });
    absorb(r.state);
    renderAll();
    if (r.total) {
      toast(
        r.failed
          ? `自动签到：${r.succeeded}/${r.total} 成功，${r.failed} 个失败`
          : `打开已签到 · ${r.succeeded} 个账号`
      );
    }
  } catch (e) {
    toast(`自动签到失败：${e.message}`);
  }

  // 2) 打开就刷新：积分（含到期）、趋势、待体验
  refreshCredits({ silent: true });
  loadTrend(true);
  loadTasksFor(state.accounts);
  loadState().catch(() => {});
}

window.__wbOnShow = onShow;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) onShow();
});
window.addEventListener('focus', () => onShow());

/* ---------------- 启动 ---------------- */

(async () => {
  // 调试：?exprange=14 直接以 14 天窗口渲染
  const wantRange = Number(new URLSearchParams(location.search).get('exprange'));
  if ([7, 14, 30].includes(wantRange)) {
    state.expiryRange = wantRange;
    document.querySelectorAll('#expiryRange button').forEach((b) =>
      b.setAttribute('aria-selected', String(Number(b.dataset.expiryRange) === wantRange))
    );
  }
  try {
    await loadState();
  } catch (e) {
    toast(`读取状态失败：${e.message}`);
  }
  refreshCredits({ silent: true });
  loadTasksFor(state.accounts);
  loadTrend();
  // 调试：?noanim=1 禁用动效（截图验样式，避免截在淡入中）
  if (new URLSearchParams(location.search).has('noanim')) {
    document.head.insertAdjacentHTML('beforeend', '<style>*{animation:none!important;transition:none!important}</style>');
  }
  // 调试：?toastdemo=1 直接显示一条 toast（验居中）
  if (new URLSearchParams(location.search).has('toastdemo')) {
    setTimeout(() => toast('打开已签到 · 3 个账号'), 800);
  }
  // 调试：?timepop=1 直接弹出时间调整器（验样式）
  if (new URLSearchParams(location.search).has('timepop')) {
    setTimeout(() => {
      const b = document.querySelector('.time-group .time[data-slot="1"]');
      if (b) openTimePop(1, b);
    }, 700);
  }
  setInterval(() => loadState().catch(() => {}), 60_000);
})();
