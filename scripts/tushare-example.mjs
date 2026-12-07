/**
 * Tushare 实时数据示例的页面壳逻辑（不属于组件本身，也不进入发包代码）。
 *
 * 职责边界：组件 <stock-workspace> 不 fetch、不读 localStorage、不解析 URL；
 * 这里负责双 Token 配置 / 缓存、按官方权限分流的 HTTP 取数、失败重试与数据补全、
 * 把 Tushare 表转换成 ChartDataset 并注入 ws.data。取数分流只在本 demo 页与本地代理脚本里。
 *
 * 权限分类依据 Tushare 官方 doc_id=290：
 *   表一「积分接口」（达到积分门槛即可，如日线 / 基础数据）→ backup_token + 积分高速服务器；
 *   表二「独立权限接口 / 需单独开通」（与积分无关，stk_mins 文档明确写「本接口数据需单独开通权限」）
 *     → 正常 token（也是兜底 token）。
 * 正常 token 兜底全部接口：未配置 backup_token 时，积分接口也用它，整体照常运行。
 */
import { defineAll, parseWorkspaceConfig, WORKSPACE_EVENTS } from '../dist/index.js';
import { buildDatasetFromTushare } from '../dist/pure.js';

const TOKEN_KEY = 'stock-trade:tushare-token';
const BACKUP_TOKEN_KEY = 'stock-trade:tushare-backup-token';
const FAST_API_KEY = 'stock-trade:tushare-fast-api';
const API = '/api/tushare';
/** 官方 doc_id=290 表一「积分接口」：配置 backup_token 后走积分高速服务器 */
const POINTS_APIS = new Set(['daily', 'stock_basic', 'daily_basic', 'stk_limit', 'trade_cal', 'adj_factor', 'pro_bar']);
/** 官方 doc_id=290 表二「独立权限接口 / 非积分特权接口」（需单独开通，与积分无关）：一律走正常 token（兜底）
 *  开盘集合竞价 stk_auction_o、收盘集合竞价 stk_auction_c、历史分钟 stk_mins 均属此类。 */
const INDEPENDENT_APIS = new Set(['stk_mins', 'stk_auction_o', 'stk_auction_c', 'realtime_quote']);
/** 接口失败后自动重试 3 次，间隔 3 / 6 / 10 秒（demo 自检可缩短） */
const RETRY_DELAYS = [3000, 6000, 10000];
const SYMBOLS = [
  ['000001.SZ', '平安银行'],
  ['600519.SH', '贵州茅台'],
  ['300750.SZ', '宁德时代'],
  ['000858.SZ', '五粮液'],
  ['601318.SH', '中国平安'],
];

defineAll();
const el = (id) => document.getElementById(id);
const ws = el('workspace');
ws.config = parseWorkspaceConfig(new URLSearchParams(location.search));

const tokenInput = el('ts-token');
const backupInput = el('ts-backup-token');
const fastApiInput = el('ts-fast-api');
const symbolSelect = el('ts-symbol');
const codeInput = el('ts-code');
const statusEl = el('ts-status');
const refreshBtn = el('ts-refresh');
const setStatus = (text, bad = false) => {
  statusEl.textContent = text;
  statusEl.classList.toggle('bad', bad);
  statusEl.classList.toggle('ok', !bad);
};
for (const [code, name] of SYMBOLS) {
  const o = document.createElement('option');
  o.value = code; o.textContent = `${code} ${name}`;
  symbolSelect.append(o);
}

const readStore = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const writeStore = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* 隐私模式忽略 */ } };
let token = readStore(TOKEN_KEY);
let backupToken = readStore(BACKUP_TOKEN_KEY);
let fastApi = readStore(FAST_API_KEY);
if (token) tokenInput.value = token;
if (backupToken) backupInput.value = backupToken;
if (fastApi) fastApiInput.value = fastApi;

/** 按官方权限分类分流：积分接口优先 backup_token + 积分高速服务器；其余（含需单独开通权限的）一律正常 token 兜底 */
function route(apiName) {
  const isPoints = POINTS_APIS.has(apiName);
  const useBackup = isPoints && !!backupToken;
  return {
    isPoints,
    independent: INDEPENDENT_APIS.has(apiName),
    token: useBackup ? backupToken : token,
    via: useBackup ? 'backup_token / 积分高速服务器' : '正常 token（兜底）',
    upstream: useBackup ? fastApi : '',
  };
}

/** Tushare HTTP：POST JSON {api_name, token, params, fields}，返回 {fields, items} */
async function query(apiName, params, fields = '') {
  const r = route(apiName);
  if (!r.token) throw new Error('请先配置 Tushare Token（正常 token 可兜底所有接口）');
  const body = { api_name: apiName, token: r.token, params, fields };
  if (r.upstream) body.upstream = r.upstream;   // 积分高速服务器地址（可选，默认走代理内置镜像站）
  const resp = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await resp.json().catch(() => null);
  if (resp.status === 404 || !j) {
    throw new Error(`同源代理 ${API} 不可用（HTTP ${resp.status}）：请用 npm run serve 启动服务，若服务在改动前已启动需重启（Node 进程不会热更新）`);
  }
  if (j.code !== 0) {
    const hint = j.code === 2002 ? '（积分 / 权限不足）' : '';
    throw new Error(`${apiName}：${j.msg || `code ${j.code}`}${hint} [${r.via}]`);
  }
  return { fields: j.data?.fields || [], items: j.data?.items || [] };
}

const empty = { fields: [], items: [] };
/** 成功响应缓存（供补全后重新组装 dataset）与失败接口账本（供「数据补全刷新」重发） */
const responses = new Map();
const failed = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const syncRefresh = () => { if (refreshBtn) refreshBtn.disabled = failed.size === 0; };
function markFailed(api, params, fields) { failed.set(api, { params, fields }); syncRefresh(); }
function markOk(api, result) { failed.delete(api); responses.set(api, result); syncRefresh(); }

/** 单次取数（手动补全用，不再触发自动重试） */
async function queryOnce(apiName, params, fields = '') {
  try {
    const r = await query(apiName, params, fields);
    markOk(apiName, r);
    return r;
  } catch (e) {
    markFailed(apiName, params, fields);
    throw e;
  }
}

/** 接口失败后按 3 / 6 / 10 秒自动重试 3 次；切换股票时中止过期的重试链 */
async function queryWithRetry(apiName, params, fields = '', seq = loading) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    try {
      const r = await query(apiName, params, fields);
      markOk(apiName, r);
      return r;
    } catch (e) {
      lastErr = e;
      markFailed(apiName, params, fields);
      if (attempt < RETRY_DELAYS.length) {
        const wait = RETRY_DELAYS[attempt];
        setStatus(`${apiName} 失败，${wait / 1000}s 后自动重试（${attempt + 1}/${RETRY_DELAYS.length}）：${e.message}`, true);
        await sleep(wait);
        if (seq !== loading) throw e;   // 已被新的加载任务取代
      }
    }
  }
  throw lastErr;
}
const optional = (p) => p.catch((e) => { console.warn(`[tushare] 可选接口降级：${e.message}`); return empty; });
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const iso = (s) => /^\d{8}$/.test(String(s)) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : String(s);

/** 6 位代码补全交易所后缀；已是 ts_code 则原样返回 */
function normalizeCode(v) {
  const s = String(v || '').trim().toUpperCase();
  if (/^\d{6}\.(SZ|SH|BJ)$/.test(s)) return s;
  if (!/^\d{6}$/.test(s)) return '';
  if (s.startsWith('6')) return `${s}.SH`;
  if (/^(0|3)/.test(s)) return `${s}.SZ`;
  return `${s}.BJ`;
}

/** 用已缓存的响应组装 ChartDataset 并注入组件；返回状态栏后缀信息 */
function compose() {
  const daily = responses.get('daily') || empty;
  const rows = daily.items || [];
  if (!rows.length) return null;
  const di = daily.fields.indexOf('trade_date');
  const tradeDate = iso(rows[rows.length - 1][di < 0 ? 2 : di]);
  const mins = responses.get('stk_mins') || empty;
  const ti = mins.fields.indexOf('trade_time');
  const minuteDates = (mins.items || []).map((r) => String(r[ti < 0 ? 1 : ti] || '').slice(0, 10)).filter(Boolean);
  const minuteDate = minuteDates.length ? minuteDates.sort()[minuteDates.length - 1] : '';
  const shownDate = minuteDate && rows.some((r) => iso(r[di < 0 ? 2 : di]) === minuteDate) ? minuteDate : tradeDate;
  const dataset = buildDatasetFromTushare({
    stock_basic: responses.get('stock_basic') || empty,
    daily,
    daily_basic: responses.get('daily_basic') || empty,
    stk_limit: responses.get('stk_limit') || empty,
    stk_mins: mins,
  }, { tradeDate: shownDate });
  // demo 诊断区：展示竞价汇总（不属于组件发包代码）
  const auctionBox = el('ts-auction');
  if (auctionBox) {
    const brief = (api) => {
      const t = responses.get(api) || empty;
      const row = (t.items || []).find((r) => String(r[0]) === dataset.manifest.tsCode) || (t.items || [])[0];
      if (!row) return `${api.startsWith('stk_auction_o') ? '开盘' : '收盘'} —`;
      const obj = Object.fromEntries(t.fields.map((f, i) => [f, row[i]]));
      return `${api.startsWith('stk_auction_o') ? '开盘' : '收盘'} ${Number(obj.close ?? 0).toFixed(2)} / 量 ${Number(obj.vol ?? 0)} 股`;
    };
    auctionBox.textContent = `竞价汇总（每交易日一条）：${brief('stk_auction_o')} · ${brief('stk_auction_c')}；组件竞价列需 9 秒过程数据，公开接口无此能力，按缺数据降级隐藏`;
  }
  ws.data = dataset;
  const pts = (mins.items || []).filter((r) => String(r[ti < 0 ? 1 : ti] || '').startsWith(shownDate)).length;
  const via = route('stk_mins');
  return { dataset, shownDate, tradeDate, pts, via };
}

let loading = 0;
/** 取最新日 K 与最新分时，转换后注入组件 */
async function loadSymbol(raw) {
  const tsCode = normalizeCode(raw);
  if (!tsCode) { setStatus('股票代码格式不正确（6 位代码或 ts_code）', true); return; }
  if (!token) { setStatus('请先配置 Tushare Token（正常 token 兜底所有接口）', true); return; }
  const seq = ++loading;
  failed.clear(); responses.clear(); syncRefresh();
  setStatus(`正在拉取 ${tsCode} 的 K 线与分时…`);
  const today = new Date();
  const start = new Date(today.getTime() - 200 * 86400000);
  const params = { ts_code: tsCode, start_date: ymd(start), end_date: ymd(today) };
  try {
    const daily = await queryWithRetry('daily', params,
      'ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount', seq);
    if (seq !== loading) return;
    if (!(daily.items || []).length) throw new Error('daily 未返回数据（可能非交易日或代码无行情）');
    const di = daily.fields.indexOf('trade_date');
    const tradeDate = iso(daily.items[daily.items.length - 1][di < 0 ? 2 : di]);
    const dayCompact = tradeDate.replace(/-/g, '');
    // 最新分时：stk_mins 属官方表二独立权限接口（文档明确需单独开通），一律走正常 token（兜底）
    const minStart = new Date(new Date(tradeDate).getTime() - 30 * 86400000);
    let minuteErr = '';
    try {
      await queryWithRetry('stk_mins', {
        ts_code: tsCode, freq: '1min',
        start_date: `${minStart.toISOString().slice(0, 10)} 09:00:00`,
        end_date: `${tradeDate} 19:00:00`,
      }, 'ts_code,trade_time,open,high,low,close,vol,amount', seq);
    } catch (e) { minuteErr = e.message; }
    await Promise.all([
      optional(queryWithRetry('stock_basic', { ts_code: tsCode }, 'ts_code,symbol,name,exchange,list_date', seq)),
      optional(queryWithRetry('daily_basic', params, 'ts_code,trade_date,turnover_rate,volume_ratio,float_share', seq)),
      optional(queryWithRetry('stk_limit', { ts_code: tsCode, start_date: dayCompact, end_date: dayCompact },
        'ts_code,trade_date,up_limit,down_limit', seq)),
      // 开盘 / 收盘集合竞价汇总（doc_id=353/354，非积分特权接口 → 正常 token）；
      // 官方只给每股票每日一条 OHLC 汇总，无 9 秒过程数据，故仅作 demo 诊断展示，不伪造组件 auction 序列。
      optional(queryWithRetry('stk_auction_o', { ts_code: tsCode, trade_date: dayCompact },
        'ts_code,trade_date,open,high,low,close,vol,amount,vwap', seq)),
      optional(queryWithRetry('stk_auction_c', { ts_code: tsCode, trade_date: dayCompact },
        'ts_code,trade_date,open,high,low,close,vol,amount,vwap', seq)),
    ]);
    if (seq !== loading) return;   // 快速切换股票时丢弃过期响应
    const c = compose();
    if (!c) throw new Error('daily 未返回数据（可能非交易日或代码无行情）');
    const pointsVia = route('daily');
    const tail = c.pts
      ? ` · 分时 ${c.pts} 点（${c.shownDate}${c.shownDate !== c.tradeDate ? '，日 K 最新日无分钟数据' : ''} · ${c.via.via}）`
      : ` · 分时不可用：${minuteErr || `接口未返回分钟数据（需开通 A股历史分钟 权限，${c.via.via}）`}`;
    const aucOk = ['stk_auction_o', 'stk_auction_c'].filter((a) => (responses.get(a)?.items || []).length && !failed.has(a)).length;
    setStatus(`${tsCode} 就绪 · ${c.dataset.bars?.length ?? 0} 根日 K · 交易日 ${c.shownDate}${tail} · 积分接口 ${pointsVia.via} · 竞价汇总 ${aucOk}/2`, !c.pts);
  } catch (e) {
    if (seq !== loading) return;
    setStatus(`加载失败：${e.message}`, true);
  }
}

/** 数据补全刷新：只重发仍失败的接口，成功后重新组装数据；全部成功时按钮置灰 */
async function refreshFailed() {
  const items = [...failed.entries()];
  if (!items.length) { syncRefresh(); return; }
  setStatus(`正在补全 ${items.length} 个失败接口…`);
  await Promise.all(items.map(([api, cfg]) =>
    queryOnce(api, cfg.params, cfg.fields).catch((e) => { console.warn(`[tushare] 补全失败：${e.message}`); })));
  const c = compose();
  syncRefresh();
  setStatus(failed.size
    ? `补全完成，仍有 ${failed.size} 个接口失败（${[...failed.keys()].join('、')}），可再次点击补全`
    : `数据补全完成${c ? ` · ${c.pts} 个分时点` : ''}`, failed.size > 0);
}

el('ts-save').addEventListener('click', () => {
  token = tokenInput.value.trim();
  backupToken = backupInput.value.trim();
  fastApi = fastApiInput.value.trim();
  writeStore(TOKEN_KEY, token);
  writeStore(BACKUP_TOKEN_KEY, backupToken);
  writeStore(FAST_API_KEY, fastApi);
  setStatus(token
    ? `Token 已缓存（兜底 token${backupToken ? ' + 积分高速 backup_token' : '，积分接口也由它兜底'}），正在加载…`
    : (backupToken ? '请先配置兜底 token：backup_token 仅用于积分接口，不能单独使用' : 'Token 已清除'), !token && !!backupToken);
  if (token) loadSymbol(codeInput.value || symbolSelect.value);
});
el('ts-clear').addEventListener('click', () => {
  token = ''; backupToken = ''; fastApi = '';
  tokenInput.value = ''; backupInput.value = ''; fastApiInput.value = '';
  writeStore(TOKEN_KEY, ''); writeStore(BACKUP_TOKEN_KEY, ''); writeStore(FAST_API_KEY, '');
  setStatus('Token 与积分高速服务器配置已清除');
});
refreshBtn.addEventListener('click', refreshFailed);
symbolSelect.addEventListener('change', () => {
  codeInput.value = symbolSelect.value;
  loadSymbol(symbolSelect.value);
});
el('ts-load').addEventListener('click', () => loadSymbol(codeInput.value));
codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSymbol(codeInput.value); });

ws.addEventListener(WORKSPACE_EVENTS.CONFIG_CHANGE, (e) => {
  const patch = e.detail?.patch;
  if (patch && 'theme' in patch) document.documentElement.dataset.theme = String(patch.theme) === 'dark' ? 'dark' : 'light';
});
ws.addEventListener('chart-error', (e) => setStatus(`组件错误：${e.detail?.message || e.message}`, true));

codeInput.value = symbolSelect.value;
syncRefresh();
if (token) loadSymbol(codeInput.value);
else setStatus('请配置 Tushare Token 后加载数据');

// 供示例自检 / 契约测试读取，不暴露给组件
window.__tushareExample = { query, loadSymbol, normalizeCode, route, refreshFailed,
  TOKEN_KEY, BACKUP_TOKEN_KEY, FAST_API_KEY, RETRY_DELAYS, failed, responses };
