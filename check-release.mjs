#!/usr/bin/env node
/**
 * 发布链路静态自检 —— 把「踩过的坑」变成可执行的检查，改发版配置后跑一遍即可。
 *
 * 用法：node check-release.mjs   （或 npm run check:release）
 *
 * 为什么存在这个文件：
 * 2026-10-10 首次发布安装包时，连续踩中一串「本地看不出来、只有推上去才炸」的问题
 * （Intel 包拿不到、Windows 一个包都没出、附件名被抹成下划线开头）。这类问题事后排查
 * 要等 CI 跑十几分钟，代价高；而且其中多数是「配置里少写一个字段」这种一眼能查的东西。
 * 所以把每条检查都绑定到一次真实事故上，见下面的 CHECKS。
 *
 * 设计原则：
 * - 只做静态检查，不调用网络、不跑构建，秒级返回，适合放进提交前流程。
 * - 不 fail-fast：一次把所有问题列全，避免修一个跑一次。
 * - 判定条件写「为什么」而不只是「是什么」—— 每条失败信息都带上后果与修法。
 * - 用 yaml 库解析而不是自己扫描文本：手写解析器本身就会成为新的 bug 来源。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import YAML from 'yaml';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const p = (...segs) => path.join(ROOT, ...segs);

const WF = p('.github/workflows/release.yml');
const TAURI_CONF = p('src-tauri/tauri.conf.json');
const PKG = p('package.json');
const CARGO = p('src-tauri/Cargo.toml');
const INDEX_HTML = p('src/index.html');

/** 收集失败项，最后统一输出（不 fail-fast） */
const failures = [];
const notes = [];
const fail = (title, detail) => failures.push({ title, detail });
const note = (msg) => notes.push(msg);

const readText = (f) => readFileSync(f, 'utf8');
const readJson = (f) => JSON.parse(readText(f));
// 含非 ASCII 字符（中文等）。用码点判断而不是正则：正则里的 \\x00 会被某些工具层当成真转义，
// 写出来是个不可见的 NUL 字节，肉眼完全看不出问题（本文件第一版就栽在这上面）。
const hasNonAscii = (s) => [...String(s)].some((ch) => ch.codePointAt(0) > 0x7f);

// ---------------------------------------------------------------- 载入
if (!existsSync(WF)) {
  fail('找不到发布流水线', `${path.relative(ROOT, WF)} 不存在。若是有意删除，请一并删除本脚本与其 npm script。`);
}

let wf = null;
if (existsSync(WF)) {
  try {
    wf = YAML.parse(readText(WF));
  } catch (e) {
    // 真实事故：releaseName 用单引号包了字符串，内层 ${{ ... 'workflow_dispatch' ... }}
    // 的单引号把标量提前闭合 → YAML 解析失败。表达式请放 env: 再在 with: 里引用。
    fail('发布流水线 YAML 解析失败', `${e.message}\n提示：YAML 单引号标量里 ' 是转义符（须写 ''）。${{ }} 表达式若含单引号，不要直接写进被单引号包裹的值里。`);
  }
}

const pkg = readJson(PKG);
const conf = readJson(TAURI_CONF);
const cargoVersion = (readText(CARGO).match(/^version\s*=\s*"([^"]+)"/m) || [])[1];

if (!wf) {
  report();
}

// 取 matrix 与 tauri-action 那一步
const buildJob = wf.jobs?.build;
const matrixInclude = buildJob?.strategy?.matrix?.include;
const steps = buildJob?.steps ?? [];
const actionStep = steps.find((s) => typeof s.uses === 'string' && s.uses.startsWith('tauri-apps/tauri-action'));
const withBlock = actionStep?.with ?? {};

// 触发条件（YAML 会把裸 on 解析成布尔 true，两种都接）
const onBlock = wf.on ?? wf[true];
const pushTags = onBlock?.push?.tags;

// ---------------------------------------------------------------- 检查

// C1 三处版本号一致。真实事故：发版时漏改一处，三处对不上（AGENTS.md 列为必做项）。
{
  const versions = { 'package.json': pkg.version, 'src-tauri/Cargo.toml': cargoVersion, 'src-tauri/tauri.conf.json': conf.version };
  const uniq = [...new Set(Object.values(versions))];
  if (uniq.length !== 1 || !uniq[0]) {
    fail('三处版本号不一致', `${JSON.stringify(versions, null, 2)}\n修法：把三处 version 改成同一个值（Cargo.lock 由 cargo 自动跟随，不用手改）。`);
  } else {
    note(`版本号一致：${uniq[0]}`);
  }
}

// C2 非 ASCII productName 必须配 WiX 语言。
// 真实事故：中文应用名 + WiX 默认 en-US（代码页 1252）装不下中文 → light.exe 失败；
// 又因 targets:"all" 是先 msi 后 nsis，msi 一挂连 NSIS 的 .exe 一起中断 → Windows 一个包都出不来。
{
  const name = conf.productName ?? '';
  const wixLang = conf.bundle?.windows?.wix?.language;
  if (hasNonAscii(name)) {
    if (!wixLang) {
      fail('中文应用名没配 WiX 语言，Windows 包会全部打不出来',
        `productName = ${JSON.stringify(name)} 含非 ASCII，但 bundle.windows.wix.language 未设置。\n` +
        `默认 en-US 走代码页 1252，装不下中文 → 链接阶段失败；且 targets="all" 先 msi 后 nsis，` +
        `msi 一失败连 NSIS 的 .exe 也不会生成。\n修法：在 src-tauri/tauri.conf.json 加 "bundle": { "windows": { "wix": { "language": "zh-CN" } } }。`);
    } else if (!String(wixLang).startsWith('zh')) {
      fail('WiX 语言与中文应用名不匹配',
        `productName 含中文，但 wix.language = ${JSON.stringify(wixLang)}（非 zh*）。该语言对应的代码页可能装不下中文。`);
    } else {
      note(`WiX 语言：${wixLang}（与中文应用名匹配）`);
    }
  }
}

// C3 macOS 必须让 Tauri 做完整签名。
// 真实事故（2026-10-10）：不配 signingIdentity 时，Tauri 只在链接阶段由 Rust 编译器给二进制
// 加一个 ad-hoc 签名（flags 里带 linker-signed），该签名声明了「资源应被封印」，
// 但 .app 里根本没有 CodeResources → codesign --verify 报
// "code has no resources but signature indicates they must be present" → 用户在 macOS 上看到的是
// **「已损坏」**，而「已损坏」和「无法验证开发者」有本质区别：**前者绕不过**（右键、系统设置都不行），
// 只能靠 xattr 清隔离属性。配上 "-" 后 Tauri 会对整个 bundle 签名（生成 CodeResources），
// 校验通过，提示退回可放行的「无法验证开发者」。
{
  const id = conf.bundle?.macOS?.signingIdentity;
  if (id === undefined || id === null || String(id).trim() === '') {
    fail('macOS 没配签名，发出去的包会被判为「已损坏」且无法绕过',
      `bundle.macOS.signingIdentity 未设置。Tauri 只会留下链接器自动加的 ad-hoc 签名，\n` +
      `它声明了资源封印但 bundle 里没有 CodeResources → codesign 校验失败 → 用户侧显示「已损坏」，\n` +
      `右键与「系统设置 → 隐私与安全性」都放行不了（这两条只对「无法验证开发者」有效）。\n` +
      `修法：在 src-tauri/tauri.conf.json 里加 "bundle": { "macOS": { "signingIdentity": "-" } }\n` +
      `（"-" 表示 ad-hoc 签名，不需要 Apple 开发者账号，零成本）。`);
  } else {
    note(`macOS 签名：signingIdentity="${id}"`);
  }
}

// C4 非 ASCII productName 必须显式指定附件名。
// 真实事故：GitHub 会丢弃附件名里的非 ASCII 字符，中文应用名被抹成 `_0.2.1_aarch64.dmg` 这种认不出的名字。
{
  const name = conf.productName ?? '';
  const pattern = withBlock.releaseAssetNamePattern;
  if (hasNonAscii(name) && !pattern) {
    fail('附件名会被 GitHub 抹掉中文',
      `productName = ${JSON.stringify(name)} 含非 ASCII，但未设 releaseAssetNamePattern。\n` +
      `GitHub 只保留 ASCII 文件名，附件会变成 "_1.2.3_aarch64.dmg" 这种看不出是什么的名字。\n` +
      `修法：加 releaseAssetNamePattern: 'Duely_[version]_[arch][setup].[ext]'（可用变量见 tauri-action 文档）。`);
  } else if (pattern) {
    if (!pattern.includes('[version]')) {
      fail('附件名模板缺 [version]', `releaseAssetNamePattern = ${JSON.stringify(pattern)} 未包含 [version]，多版本会互相覆盖。`);
    }
    if (!pattern.includes('[arch]')) {
      fail('附件名模板缺 [arch]', `releaseAssetNamePattern = ${JSON.stringify(pattern)} 未包含 [arch]，同版本不同架构会互相覆盖。\n` +
        `真实事故对照：macOS 两个架构的产物曾因同名互相覆盖，最终只剩一个。`);
    }
    note(`附件名模板：${pattern}`);
  }
}

// C5 matrix.args 必须真的传进 action。
// 真实事故：matrix 里定义了 --target 却没传给 action，两个 macOS job 都按 runner 原生架构
// （macos-latest 现在是 arm64）构建，产出两个同名 aarch64 包互相覆盖 → Intel 包永远拿不到。
{
  if (!Array.isArray(matrixInclude) || matrixInclude.length === 0) {
    fail('找不到构建矩阵', `jobs.build.strategy.matrix.include 缺失或为空，无法判断目标平台/架构。`);
  } else {
    const missing = matrixInclude.filter((e) => !('args' in e));
    if (missing.length) {
      fail('构建矩阵有条目没写 args', `${JSON.stringify(missing)}\n每个条目都要有 args 字段（不需要额外参数时写空串 ''），否则无法与 with.args 对应。`);
    }

    const declared = withBlock.args;
    if (declared === undefined) {
      fail('目标架构参数没传进 action，Intel 包拿不到',
        `tauri-action 的 with 里没有 args，matrix 中的 args 就完全不起作用：\n` +
        `两个 macOS job 会都按构建机自身架构（macos-latest 现为 arm64）构建，产出同名文件互相覆盖。\n` +
        `修法：在 with 下加一行  args: \${{ matrix.args }}`);
    } else if (String(declared).replace(/\s/g, '') !== '${{matrix.args}}') {
      fail('args 没接上 matrix',
        `with.args = ${JSON.stringify(declared)}，应为 "\${{ matrix.args }}"（把每个矩阵条目的参数传下去）。`);
    } else {
      note(`矩阵参数已传入：${matrixInclude.map((e) => `${e.platform ?? '?'}${e.args ? ' ' + e.args : ''}`).join(' / ')}`);
    }
  }
}

// C6 流水线要能建 Release：tag 触发 + 写权限 + tagName。
// 缺任一，构建成功也不会把安装包挂到 Release 上（用户仍然看不到安装包）。
{
  if (!Array.isArray(pushTags) || !pushTags.some((t) => String(t).includes('v*'))) {
    fail('没有「推 tag 触发」的规则',
      `on.push.tags 现为 ${JSON.stringify(pushTags)}，不含 v* 形式。\n发版靠推 tag 触发构建，缺了这条就只能手动触发。`);
  }
  if (onBlock?.workflow_dispatch === undefined) {
    note('未配置手动触发（workflow_dispatch）—— 以后补传安装包只能重新推 tag');
  }
  if (wf.permissions?.contents !== 'write') {
    fail('缺少写权限，Release 建不出来',
      `permissions.contents = ${JSON.stringify(wf.permissions?.contents)}，应为 "write"。\n没有该权限时构建能过、但创建 Release / 上传附件会 403。`);
  }
  if (!withBlock.tagName) {
    fail('没告诉 action 要挂到哪个 tag', `tauri-action 的 with.tagName 为空，产物不会被上传到任何 Release。`);
  }
  if (!withBlock.releaseName && !withBlock.releaseId) {
    note('未设 releaseName：若该 tag 尚无 Release，action 会因缺名字而无法创建');
  }
}

// C7 Release 正文不得残留过期的产物名。
// 真实事故：改成 zh-CN 打包后产物是 *_x64.msi，正文里却还写着 *_x64_en-US.msi，指南对不上实际文件。
{
  const body = withBlock.releaseBody;
  const wixLang = conf.bundle?.windows?.wix?.language;
  if (body === undefined) {
    note('未设 releaseBody：Release 正文会只有 tag 附注，用户看不到「该下哪个包」的指引');
  } else {
    if (String(wixLang ?? '').startsWith('zh') && String(body).includes('en-US.msi')) {
      fail('Release 正文与实际产物名不符',
        `正文里写着 "*_en-US.msi"，但 wix.language = ${JSON.stringify(wixLang)}，实际产物不含 en-US。\n` +
        `用户会照着正文找一个不存在的文件。修法：改成 "*_x64.msi"。`);
    }
    // 正文提到的 dmg 架构要与矩阵一致（改架构时容易漏改文档）
    if (Array.isArray(matrixInclude)) {
      const targets = matrixInclude.map((e) => String(e.args ?? '')).join(' ');
      for (const [arch, token] of [['aarch64', 'aarch64'], ['x64', 'x86_64']]) {
        const inMatrix = arch === 'aarch64' ? targets.includes('aarch64-apple-darwin') : targets.includes('x86_64-apple-darwin');
        const inBody = String(body).includes(`_${arch}.dmg`);
        if (inBody && !inMatrix) {
          fail('Release 正文提到了矩阵里没有的架构',
            `正文写了 "*_${arch}.dmg"，但矩阵未包含相应 --target。用户会找不到这个文件。`);
        }
      }
    }
  }
}

// C8 打包红线的静态部分：前端入口脚本必须是 module。
// 真实事故：普通 <script src="app.js"> 下 vite build 既不打包也不拷贝，
// dist/ 没有 app.js 而 index.html 仍引用它 → 打包出来的应用打开是空壳（dev 下完全看不出来）。
{
  if (!existsSync(INDEX_HTML)) {
    fail('找不到前端入口', `${path.relative(ROOT, INDEX_HTML)} 不存在。`);
  } else {
    const html = readText(INDEX_HTML);
    const tags = [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>/gi)].map((m) => m[0]);
    const external = tags.filter((t) => !/src\s*=\s*["']https?:/i.test(t));
    if (external.length === 0) {
      note('前端入口没有外部 script 标签（全部内联）');
    }
    for (const t of external) {
      if (!/\btype\s*=\s*["']module["']/i.test(t)) {
        fail('入口脚本缺 type="module"，打包出来的应用会是空壳',
          `命中：${t}\n` +
          `vite build 只处理 module 脚本，普通 <script src> 既不打包也不拷贝：产物里没有该 js，` +
          `而 index.html 仍引用它 → 打开就是空白。dev 模式下看不出来，只有打包才暴露。\n` +
          `修法：给该标签加 type="module"。`);
      }
    }
    // 产物若已存在，校验 index.html 引用到的资源确实在 dist 里（直接复现「空壳」现象）
    const distDir = p('dist');
    const distHtml = p('dist/index.html');
    if (existsSync(distDir) && existsSync(distHtml)) {
      const built = readText(distHtml);
      const refs = [...built.matchAll(/(?:src|href)\s*=\s*["'](\/[^"']+|\.\/[^"']+|[^"'/:][^"']*\.(?:js|css))["']/gi)].map((m) => m[1]);
      const missing = refs
        .map((r) => r.replace(/^\.\//, '').replace(/^\//, ''))
        .filter((r) => !r.startsWith('http') && !existsSync(p('dist', r)));
      if (missing.length) {
        fail('dist/ 里缺前端入口引用的资源，打包后会是空壳',
          `dist/index.html 引用了但文件不存在：${JSON.stringify(missing)}\n` +
          `先跑 npm run build:vite 重新产出 dist/。`);
      } else if (refs.length) {
        note(`dist/ 资源引用完整（${refs.length} 项）`);
      }
    }
  }
}

// C9 关键文件不能被 gitignore 静默吞掉。
// 真实事故：本机全局规则含 .github / docs / *.md / *.png / scripts，
// 未被放行的新文件不进 git status、git add 也跳过 → 推上去就是缺文件 / 裂图，本地完全看不出来。
{
  // 除了固定的关键文件，还动态纳入 .github/workflows/ 下的每个文件 ——
  // 以后新增流水线时不用回来改这里，新文件照样会被检查。
  const dynamic = [];
  const wfDir = p('.github/workflows');
  if (existsSync(wfDir)) {
    for (const f of readdirSync(wfDir)) {
      if (f.endsWith('.yml') || f.endsWith('.yaml')) dynamic.push(`.github/workflows/${f}`);
    }
  }
  const prime = [...new Set([...dynamic, '.github/workflows/release.yml', 'CHANGELOG.md', 'AGENTS.md', 'README.md'])];

  const swallowed = [];
  for (const rel of prime) {
    if (!existsSync(p(rel))) continue;
    let tracked = true;
    try {
      execFileSync('git', ['ls-files', '--error-unmatch', rel], { cwd: ROOT, stdio: 'pipe' });
    } catch {
      tracked = false;
    }
    if (tracked) continue;
    try {
      execFileSync('git', ['check-ignore', '-q', rel], { cwd: ROOT, stdio: 'pipe' });
      swallowed.push(rel); // check-ignore 成功 = 被忽略
    } catch {
      /* 未被忽略，正常 */
    }
  }
  if (swallowed.length) {
    fail('关键文件被 gitignore 吞掉，不会被提交',
      `${JSON.stringify(swallowed)}\n` +
      `判据：文件未被 git 跟踪，且 git check-ignore 判定为忽略。这类文件不进 git status、git add 也会跳过，` +
      `推上去就缺文件（README 裂图、流水线不生效），本地完全看不出来。\n` +
      `修法：在 .gitignore 里按「先放行目录、再放行文件」补 ! 规则（目录被排除时 git 不进去看）。`);
  }
}

// ---------------------------------------------------------------- 输出
function report() {
  const rel = (f) => path.relative(ROOT, f);
  console.log(`发布链路自检 —— ${rel(WF)} / ${rel(TAURI_CONF)} / ${rel(INDEX_HTML)}`);
  console.log('');

  for (const n of notes) console.log(`  · ${n}`);

  if (failures.length === 0) {
    console.log('');
    console.log('✅ 全部通过');
    process.exit(0);
  }

  console.log('');
  console.log(`❌ 发现 ${failures.length} 个问题：`);
  failures.forEach((f, i) => {
    console.log('');
    console.log(`  ${i + 1}. ${f.title}`);
    for (const line of String(f.detail).split('\n')) console.log(`     ${line}`);
  });
  console.log('');
  console.log('这些问题都会在 CI 上才暴露（每次十几分钟），本地先修掉。');
  process.exit(1);
}

report();
