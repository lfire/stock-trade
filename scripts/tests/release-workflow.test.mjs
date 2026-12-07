// 发布工作流门禁：保证 GitHub Actions 发布所需的触发、权限、校验、凭据双通道与无本地信息。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wf = readFileSync(join(root, '.github/workflows/publish.yml'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('发布工作流：tag 与手动触发、OIDC 权限、版本一致校验、完整校验链', () => {
  assert.ok(/push:\s*\n\s*tags:\s*\n\s*- 'v\*'/.test(wf), '须支持 push tag v*');
  assert.ok(wf.includes('workflow_dispatch:') && wf.includes('dry_run:') && wf.includes('auth:'),
    '手动触发须支持 dry-run 与凭据方式选择');
  assert.ok(wf.includes('contents: read') && wf.includes('id-token: write'),
    'OIDC Trusted Publishing 与 provenance 需要 id-token: write');
  assert.ok(wf.includes("startsWith(github.ref, 'refs/tags/v')") && wf.includes("require('./package.json').version"),
    'tag 触发时必须校验 tag 与 package.json 版本一致');
  for (const cmd of ['npm ci', 'npm run typecheck', 'npm run check', 'npm test', 'npm run build', 'npm pack --dry-run']) {
    assert.ok(wf.includes(cmd), `发布前缺少 ${cmd}`);
  }
  assert.ok(wf.includes("node-version: '24'") && wf.includes('npm@^11.5.1'),
    'Trusted Publishing 要求 Node >= 22.14 与 npm >= 11.5.1');
  assert.ok(wf.includes('concurrency:') && wf.includes('cancel-in-progress: false'), '同版本发布不可并发取消');
});

test('凭据双通道：NPM_TOKEN 用于首发，OIDC 用于免长期 token；不得写入任何真实凭据或本地信息', () => {
  assert.ok(wf.includes('${{ secrets.NPM_TOKEN }}') && wf.includes('NODE_AUTH_TOKEN'), 'token 通道');
  assert.ok(wf.includes('mode=oidc') && wf.includes('OIDC Trusted Publishing'), 'OIDC 通道');
  assert.ok(wf.includes('npm publish --dry-run --access public'), 'dry-run 不实际发布');
  assert.ok(wf.includes('npm publish --access public --provenance'), '正式发布带 provenance');
  assert.ok(wf.includes('npm view "${PKG}@${V}" version'), '发布后校验远端版本');
  assert.ok(wf.includes('PKG=$(node -p "require(\'./package.json\').name")'), '包名从 package.json 读取，避免改名后漏改');
  assert.ok(wf.includes('本次跳过，无需重复发布') && wf.includes('exit 0'),
    '版本已存在时幂等跳过，重复触发不应报错');
  assert.ok(wf.includes('查询 npm 版本失败') && wf.includes('E404|404 Not Found'),
    'npm view 查询失败须终止，不得误判为「尚未发布」');
  assert.ok(!/npm_[A-Za-z0-9]{20,}/.test(wf), '不得把真实 token 写进工作流');
  for (const local of ['/Users/', 'WorkBuddy', '127.0.0.1', 'mirrors.tencent.com', 'git.woa.com']) {
    assert.ok(!wf.includes(local), `工作流不应包含开发者本地信息：${local}`);
  }
  assert.ok(readme.includes('GitHub Actions') && readme.includes('NPM_TOKEN'), 'README 须说明 CI 发布配置');
  assert.equal(pkg.publishConfig?.registry, 'https://registry.npmjs.org/',
    '发布配置须指向官方 registry，不落到默认镜像');
  assert.ok(pkg.scripts.prepublishOnly.includes('node scripts/assert-ci-publish.mjs')
    && readFileSync(join(root, 'scripts/assert-ci-publish.mjs'), 'utf8').includes("process.env.GITHUB_ACTIONS === 'true'")
    && readme.includes('本地不再执行 `npm publish`') && !readme.includes('### 本机发布'),
    '发布统一走 CI：prepublishOnly 防呆 + 文档不再给出本地发布指令');
  assert.equal(pkg.name, '@lfire/stock-chart', '包名须避开与 stockchart 的相似度规则');
  assert.ok(!readFileSync(join(root, 'src/modules/index.ts'), 'utf8').includes("'stock-chart/modules/"),
    '模块子路径映射须跟随包名');
  // 版本不硬编码：发版后只校验 semver 合法且与 lock 同步，避免每次升版都要改测试
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/, '版本须为合法 semver');
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  assert.equal(pkg.version, lock.version, 'package.json 与 package-lock.json 版本须一致');
});

test('发布包不含示例数据：白名单只含 dist / README / LICENSE，示例标的与数据目录不进包', () => {
  assert.deepEqual(pkg.files, ['dist', 'README.md', 'LICENSE'], '发布白名单不得含 src/data 或示例页');
  assert.ok(!readFileSync(join(root, 'src/workspace/template.ts'), 'utf8').includes('贵州茅台')
    && !readFileSync(join(root, 'src/algorithms/chip-distribution.ts'), 'utf8').includes('600519.SH')
    && !readFileSync(join(root, 'dist/workspace/template.js'), 'utf8').includes('贵州茅台'),
    '组件模板 / 算法层不得内置示例标的名称或代码');
  assert.ok(readFileSync(join(root, 'src/core/derive-dataset.ts'), 'utf8').includes('{ symbol: manifest.symbol }'),
    '筹码分布的标的标识由调用方注入');
});
