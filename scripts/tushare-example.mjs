/**
 * Tushare 实时数据示例的页面壳逻辑（不属于组件本身，也不进入发包代码）。
 *
 * 职责边界：组件 <stock-workspace> 不 fetch、不读 localStorage、不解析 URL；
 * 这里负责双 Token 配置 / 缓存、按官方权限分流的 HTTP 取数、把 Tushare 表转换成
 * ChartDataset 并注入 ws.data。数据读取分流逻辑只在本 demo 页与本地代理脚本里。
 *
 * 权限分类依据 Tushare 官方 doc_id=290：
 *   表一「积分接口」（达到积分门槛即可，如日线 / 基础数据）→ 正常 token；
 *   表二「独立权限接口」（需单独开通、与积分无关，如历史分钟）→ backup_token + 积分高速服务器。
 * 正常 token 是兜底：未配置 backup_token 时，独立权限接口也用正常 token，整体照常运行。
 */
import { defineAll, parseWorkspaceConfig, WORKSPACE_EVENTS } from '../dist/index.js';
import { buildDatasetFromTushare } from '../dist/pure.js';

const TOKEN_KEY = 'stock-trade:tushare-token';
const BACKUP_TOKEN_KEY = 'stock-trade:tushare-backup-token';
const FAST_API_KEY = 'stock-trade:tushare-fast-api';
const API = '/api/tushare';
/** 官方 doc_id=290 表二：独立权限接口（本 demo 目前只用到 stk_mins；后续扩展在此登记） */
const PRIVILEGED_APIS = new Set(['stk_mins', 'stk_auction', 'stk_auction_c', 'realtime_quote']);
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

/** 按官方权限分类分流：独立权限接口优先 backup_token + 积分高速服务器，正常 token 兜底 */
function route(apiName) {
  const privileged = PRIVILEGED_APIS.has(apiName);
  const useBackup = privileged && !!backupToken;
  return {
    privileged,
    token: useBackup ? backupToken : token,
    via: useBackup ? 'backup_token' : '正常 token',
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

let loading = 0;
/** 取最新日 K 与最新分时，转换后注入组件 */
async function loadSymbol(raw) {
  const tsCode = normalizeCode(raw);
  if (!tsCode) { setStatus('股票代码格式不正确（6 位代码或 ts_code）', true); return; }
  if (!token) { setStatus('请先配置 Tushare Token（正常 token 兜底所有接口）', true); return; }
  const seq = ++loading;
  setStatus(`正在拉取 ${tsCode} 的 K 线与分时…`);
  const today = new Date();
  const start = new Date(today.getTime() - 200 * 86400000);
  const params = { ts_code: tsCode, start_date: ymd(start), end_date: ymd(today) };
  try {
    const daily = await query('daily', params,
      'ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount');
    const rows = daily.items || [];
    if (!rows.length) throw new Error('daily 未返回数据（可能非交易日或代码无行情）');
    const di = daily.fields.indexOf('trade_date');
    const tradeDate = iso(rows[rows.length - 1][di < 0 ? 2 : di]);
    const dayCompact = tradeDate.replace(/-/g, '');
    // 最新分时：stk_mins(1min) 属官方表二独立权限接口，走 backup_token / 积分高速服务器（未配置则由正常 token 兜底）。
    // 查询范围放宽到近 30 天、结束时间按官方示例给 19:00:00，覆盖分钟数据入库延迟。
    const minStart = new Date(new Date(tradeDate).getTime() - 30 * 86400000);
    const via = route('stk_mins');
    let mins = empty, minuteErr = '';
    try {
      mins = await query('stk_mins', {
        ts_code: tsCode, freq: '1min',
        start_date: `${minStart.toISOString().slice(0, 10)} 09:00:00`,
        end_date: `${tradeDate} 19:00:00`,
      }, 'ts_code,trade_time,open,high,low,close,vol,amount');
    } catch (e) { minuteErr = e.message; }
    const [basic, dailyBasic, limits] = await Promise.all([
      optional(query('stock_basic', { ts_code: tsCode }, 'ts_code,symbol,name,exchange,list_date')),
      optional(query('daily_basic', params, 'ts_code,trade_date,turnover_rate,volume_ratio,float_share')),
      optional(query('stk_limit', { ts_code: tsCode, start_date: dayCompact, end_date: dayCompact },
        'ts_code,trade_date,up_limit,down_limit')),
    ]);
    if (seq !== loading) return;   // 快速切换股票时丢弃过期响应
    // 分钟数据里最新的交易日：若与日 K 最新日不同（分钟入库延迟），以有分时的那天展示
    const ti = mins.fields.indexOf('trade_time');
    const minuteDates = (mins.items || []).map((r) => String(r[ti < 0 ? 1 : ti] || '').slice(0, 10)).filter(Boolean);
    const minuteDate = minuteDates.length ? minuteDates.sort()[minuteDates.length - 1] : '';
    const shownDate = minuteDate && rows.some((r) => iso(r[di < 0 ? 2 : di]) === minuteDate) ? minuteDate : tradeDate;
    const source = {
      stock_basic: basic, daily, daily_basic: dailyBasic, stk_limit: limits, stk_mins: mins,
    };
    const dataset = buildDatasetFromTushare(source, { tradeDate: shownDate });
    ws.data = dataset;
    const pts = (mins.items || []).filter((r) => String(r[ti < 0 ? 1 : ti] || '').startsWith(shownDate)).length;
    const tail = pts
      ? ` · 分时 ${pts} 点（${shownDate}${shownDate !== tradeDate ? '，日 K 最新日无分钟数据' : ''} · ${via.via}${via.upstream ? ' · 积分高速服务器' : ''}）`
      : ` · 分时不可用：${minuteErr || `接口未返回分钟数据（需开通 A股历史分钟 权限，${via.via}）`}`;
    setStatus(`${tsCode} 就绪 · ${dataset.bars?.length ?? 0} 根日 K · 交易日 ${shownDate}${tail}`, !pts);
  } catch (e) {
    if (seq !== loading) return;
    setStatus(`加载失败：${e.message}`, true);
  }
}

el('ts-save').addEventListener('click', () => {
  token = tokenInput.value.trim();
  backupToken = backupInput.value.trim();
  fastApi = fastApiInput.value.trim();
  writeStore(TOKEN_KEY, token);
  writeStore(BACKUP_TOKEN_KEY, backupToken);
  writeStore(FAST_API_KEY, fastApi);
  setStatus(token
    ? `Token 已缓存（正常${backupToken ? ' + backup_token' : '，独立权限接口由正常 token 兜底'}），正在加载…`
    : 'Token 已清除');
  if (token) loadSymbol(codeInput.value || symbolSelect.value);
});
el('ts-clear').addEventListener('click', () => {
  token = ''; backupToken = ''; fastApi = '';
  tokenInput.value = ''; backupInput.value = ''; fastApiInput.value = '';
  writeStore(TOKEN_KEY, ''); writeStore(BACKUP_TOKEN_KEY, ''); writeStore(FAST_API_KEY, '');
  setStatus('Token 与积分高速服务器配置已清除');
});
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
if (token) loadSymbol(codeInput.value);
else setStatus('请配置 Tushare Token 后加载数据');

// 供示例自检 / 契约测试读取，不暴露给组件
window.__tushareExample = { query, loadSymbol, normalizeCode, route, TOKEN_KEY, BACKUP_TOKEN_KEY, FAST_API_KEY };
