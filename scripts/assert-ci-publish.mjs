#!/usr/bin/env node
// 发布通道防呆：npm 发布统一走 GitHub Actions（推送 v* tag 触发 publish.yml）。
// 本地手动 publish 会与 CI 抢同一版本，触发 E409「previously staged version」。
// prepublishOnly 前置调用；紧急情况下可显式设置 CI_PUBLISH_ALLOW_LOCAL=1 放行。
import { exit } from 'node:process';

if (process.env.GITHUB_ACTIONS === 'true') {
  console.log('CI 发布通道：GitHub Actions 已确认');
  exit(0);
}
if (process.env.CI_PUBLISH_ALLOW_LOCAL === '1') {
  console.warn('警告：已显式放行本地发布，请确认没有同名 tag 触发的 CI 正在发布');
  exit(0);
}
console.error([
  '本地不允许 npm publish：发布统一走 GitHub Actions（.github/workflows/publish.yml）。',
  '流程：升版本号 → 提交 → 打 v* tag → 推送，CI 自动执行带 provenance 的发布。',
  '如确需本地发布（应急），显式设置 CI_PUBLISH_ALLOW_LOCAL=1 后重试。',
].join('\n'));
exit(1);
