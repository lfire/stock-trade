// Tushare 接入示例契约：页面壳负责 token / HTTP / 转换，组件保持纯输入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const src = (f) => readFileSync(join(root, f), 'utf8');

test('Tushare 示例入口：页面壳配置 Token / 切换股票，复用纯函数适配层', () => {
  const page = src('tushare.html');
  const shell = src('scripts/tushare-example.mjs');
  const serve = src('scripts/serve.mjs');
  assert.ok(page.includes('<stock-workspace id="workspace">') && page.includes('scripts/tushare-example.mjs'),
    '新示例入口复用同一个 workspace 组件');
  assert.ok(page.includes('id="ts-refresh"') && page.includes('数据补全刷新')
    && shell.includes('RETRY_DELAYS = [3000, 6000, 10000]') && shell.includes('queryWithRetry')
    && shell.includes('async function refreshFailed()') && shell.includes('syncRefresh'),
    '失败后 3/6/10 秒自动重试 3 次；全局补全按钮只重发失败接口，全成功时置灰');
  assert.ok(shell.includes("queryWithRetry('stk_auction_o'") && shell.includes("queryWithRetry('stk_auction_c'")
    && shell.includes('ts_code,trade_date,open,high,low,close,vol,amount,vwap')
    && page.includes('id="ts-auction"') && shell.includes('竞价汇总（每交易日一条）'),
    '开盘/收盘竞价汇总接口已接入，仅作 demo 诊断展示，不伪造组件 auction 序列');
  assert.ok(!shell.includes('dataset.auction =') && !shell.includes("phase: 'open'"),
    '竞价过程序列不在 demo 侧伪造');
  assert.ok(shell.includes("queryWithRetry('stk_auction_o'") && shell.includes("queryWithRetry('stk_auction_c'")
    && shell.includes('ts_code,trade_date,open,high,low,close,vol,amount,vwap')
    && page.includes('id="ts-auction"') && shell.includes('竞价汇总（每交易日一条）'),
    '开盘/收盘竞价汇总接口已接入，仅作 demo 诊断展示，不伪造组件 auction 序列');
  assert.ok(!shell.includes('dataset.auction =') && !shell.includes("phase: 'open'"),
    '竞价过程序列不在 demo 侧伪造');
  assert.ok(page.includes('id="ts-backup-token"') && page.includes('id="ts-fast-api"')
    && page.includes('backup_token') && page.includes('积分高速服务器'),
    '双 Token 与积分高速服务器配置入口齐备');
  assert.ok(shell.includes('doc_id=290') && shell.includes('POINTS_APIS') && shell.includes('INDEPENDENT_APIS')
    && shell.includes("'stock-trade:tushare-backup-token'") && shell.includes("'stock-trade:tushare-fast-api'"),
    '按官方表一（积分接口）/ 表二（独立权限接口）分类');
  assert.ok(shell.includes("const useBackup = isPoints && !!backupToken")
    && shell.includes('token: useBackup ? backupToken : token')
    && shell.includes("INDEPENDENT_APIS = new Set(['stk_mins'"),
    '积分接口配 backup_token 才走积分高速服务器；stk_mins 等独立权限接口一律走正常 token');
  assert.ok(shell.includes("'stk_auction_o', 'stk_auction_c'")
    && !(shell.split('\n').find((l) => l.includes('POINTS_APIS =')) || '').includes('stk_auction'),
    '开盘 stk_auction_o / 收盘 stk_auction_c 属非积分特权接口，不走 backup_token');
  assert.ok(shell.includes('积分接口 ${pointsVia.via}'), '状态栏展示积分接口实际分流');
  assert.ok(shell.includes('body.upstream = r.upstream') && serve.includes('delete parsed.upstream'),
    '高速服务器地址经代理无状态转发并剔除，不发给上游');
  assert.ok(page.includes('id="ts-token"') && page.includes('id="ts-save"') && page.includes('id="ts-clear"')
    && page.includes('id="ts-symbol"') && page.includes('id="ts-code"') && page.includes('id="ts-load"'),
    'Token 配置（保存 / 清除）与股票切换控件齐备');
  assert.ok(shell.includes("from '../dist/pure.js'") && shell.includes('buildDatasetFromTushare'),
    'Tushare 表 → ChartDataset 复用 dist/pure.js 的纯函数适配层');
  assert.ok(shell.includes('localStorage') && shell.includes("'stock-trade:tushare-token'")
    && shell.includes("const API = '/api/tushare'") && shell.includes("api_name: apiName"),
    'Token 缓存到 localStorage，按 doc_id=130 的 {api_name, token, params, fields} 协议取数');
  for (const api of ["'daily'", "'stk_mins'", "'stock_basic'", "'daily_basic'", "'stk_limit'"]) {
    assert.ok(shell.includes(api), `缺少基础数据接口 ${api}`);
  }
  assert.ok(shell.includes('freq: \'1min\'') && shell.includes('normalizeCode'),
    '最新分时取 1min 分钟线；6 位代码可补交易所后缀');
  assert.ok(serve.includes("url.pathname === '/api/tushare'") && serve.includes('http://tus.sxdata.top/tu_share/')
    && !serve.includes('writeFile') && !serve.includes('localStorage'),
    '同源无状态代理转发，服务端不缓存 / 不落盘 Token');
  assert.ok(shell.includes('let minuteErr') && shell.includes('minuteDates') && shell.includes('分时不可用：')
    && shell.includes('19:00:00') && shell.includes("queryWithRetry('stk_mins'"),
    'stk_mins 单独处理并保留失败原因，查询覆盖近 30 天与官方 19:00 结束时间');
  assert.ok(shell.includes('同源代理 ${API} 不可用') && serve.includes('Tushare 代理：POST /api/tushare'),
    '代理缺失时给出重启服务的明确诊断，启动日志打印代理端点');
  assert.ok(src('README.md').includes('Tushare 实时数据示例'));
});

test('架构边界：组件本体不 fetch / 不读 localStorage / 不识别 Tushare', () => {
  const paths = ['src/elements/stock-workspace.ts', 'src/workspace/controls.ts', 'src/workspace/head.ts',
    'src/workspace/template.ts', 'src/core/chart-context.ts'];
  for (const p of paths) {
    const t = src(p);
    assert.ok(!t.includes('localStorage') && !t.includes('tus.sxdata.top') && !t.includes('tushareToken')
      && !t.includes('POINTS_APIS') && !t.includes('backup_token'),
      `${p} 不得承担 Token / HTTP 接入职责`);
  }
});
