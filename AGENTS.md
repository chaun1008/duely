# AGENTS.md

本文件是给在**这个仓库里工作的 agent** 的约定。改动代码前先读一遍。

## 文档与语言

- **名字**：中文名 **如期而至**，英文名 **Duely**（due「到期」+ duly「按时」）。文档里首次出现用「Duely（如期而至）」的对照写法。
  仓库名 / npm 包名 / Cargo 包名已统一为 `duely` / `Duely` —— Cargo 包名用大写 `Duely`，
  这样 dev 模式下可执行文件名就是 `Duely`，macOS Dock 悬停气泡显示正确的英文名（纯 ASCII，不会触发中文可执行名那个崩溃）。
- **唯二例外是 bundle identifier `com.ruqierzhi` 与由它决定的数据目录**（`~/Library/Application Support/com.ruqierzhi/`）——
  **不要改**：老用户的本地数据（events/categories/settings.json）认这个标识，改了等于让数据「搬家」。
  以后若真要迁移，得先写数据搬迁逻辑再改。
- **README 必须中英同步**：`README.md`（中文，仓库首页展示）与 `README.en.md`（英文）是**同一份文档的两个版本**。
  改动任意一份的任何内容（功能、命令、截图、目录结构、路线图、措辞…）时，**在同一次改动里把另一份一起改掉**，
  不要留到「之后再说」。
- **界面文案以应用内置的 i18n 为准**：写 README / 截图说明时，按钮名、设置项名等取自 `src/app.js` 里的
  `I18N.zh` 与 `I18N.en`，不要自己另翻一套，否则和实际界面对不上（例如按钮是 `+ 新增提醒` / `+ Add Reminder`）。
- 代码注释用中文（HTML / CSS / JS / Rust 一致），与现有风格保持一致。
- 新增截图放 `docs/screenshots/`（`.gitignore` 已放行该目录下的 png）。
  **新增任何 `.md` 文件都要在 `.gitignore` 里补一条 `!文件名`** —— 用户全局 gitignore 排除了 `*.md`，
  不补的话文件不会被 git 跟踪，推到 GitHub 上就是裂图 / 缺文件。
- **截图分两套，与 README 一一对应**：
  - `docs/screenshots/*.png` —— 中文界面，`README.md` 引用
  - `docs/screenshots/en-*.png` —— **英文界面**，`README.en.md` 引用
  界面一改两套都要重出。生成方式：真实 `style.css` + 从 `src/index.html` 抽的真实标记，
  文案取 `I18N.zh` / `I18N.en`（不要自己另翻）；无头 Chrome `--force-device-scale-factor=2`，
  窗口 1100×879（主页/弹窗/日历/浅色）或 1100×829（分类/废纸篓/设置）。
  注意：弹窗标题、规则芯片、续订周期下拉等是 JS 填的（没有 `data-i18n`），须在脚本里补上；
  弹窗 HTML 不能拼进 `<script>`（会让整段 JS 语法报错）。

## 版本与发布

**发版由用户发起 —— 用户没有明确要求，就不要发布，也不要打 tag（本地 tag 也算）。
用户开口要求发版时，下面三件事同步做完，缺一不可**：

1. **更新 `CHANGELOG.md`**：把「未发布」小节整理成新版本条目，日期写发布当天，
   按 `新增 / 变更 / 修复 / 移除 / 内部` 分类。条目写「用户能看到的行为」，
   别把中间过程的反复（先删后加之类）也记进去。格式与写法照文件头与既有条目。
2. **同步版本号**：`package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`
   三处 `version` 必须一致（`Cargo.lock` 里本包的 version 由 cargo 自动更新，不用手改）。
3. **打附注 tag**：`git tag -a vX.Y.Z`，tag 名与版本号一致（带 `v` 前缀），
   附注里写该版本要点。

约定：

- **tag 必须与代码里的版本号对得上**：不允许 tag 是 `v0.2.0` 而三处 `version` 还是 `0.1.0`。
- 版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)：加功能升 minor，修 bug 升 patch，
  破坏兼容才动 major。
- 只改 `CHANGELOG.md` 的文字、或改代码但**不对外发版本**时，**不要**动版本号 ——
  版本号只在「正式发布一个版本」时才升。
- **打 tag、推 tag、建 Release，一律只在用户明确要求时做**。不要因为「这个版本的内容改完了」
  或「CHANGELOG 的条目整理好了」就顺手 `git tag` —— 本地 tag 虽然技术上不算对外发布，
  但会让人误以为已经发过版，也很容易被后来的 `git push --tags` 一起带出去。

### 发布流水线（自动化）

`.github/workflows/release.yml`：推 `v*` tag 即自动构建**并把安装包上传到对应 Release**，
不要再在本地手工打包发布。

- 三个 job：macOS arm64 / macOS x64 / Windows x64。**Tauri 不支持交叉编译** ——
  Windows 的 `.msi` / `.exe` 只能在 Windows 上构建，所以出双平台包必须有 CI。
- ⛔ **改完发布配置必须跑 `npm run check:release`**（脚本 `check-release.mjs`）。
  它把下面这些「本地看不出来、只有推上去才炸」的坑做成静态检查：三处版本号一致性、
  YAML 可解析、`args` 有没有接上 matrix、中文应用名有没有配 WiX 语言、附件名模板、
  写权限、正文里的产物名、前端入口是否 `type="module"`、关键文件是否被 gitignore 吞掉。
  秒级返回、不跑网络与构建。CI 里也挂了同一步（构建之前），本地忘了跑还有 CI 兜。
  **新增检查请一起补进脚本**：每加一条都对应一次真实事故，别加无的放矢的检查。
- Release 正文由流水线统一生成（下载对照表 + 未签名放行说明）；逐版本的详细变更仍写在 `CHANGELOG.md`。
- 补传安装包：在 Actions 里手动触发该 workflow，`tag` 填要挂载的 tag 名。
- ⛔ **必须把 matrix 里的 `args` 传进 action**（`args: ${{ matrix.args }}`）。漏了的话 `--target` 完全不生效：
  两个 macOS job 都按 runner 原生架构构建（`macos-latest` 现在是 arm64），产出两个同名 aarch64 dmg，
  后传的覆盖先传的 → **Intel dmg 永远拿不到**。（首次跑真实踩到，Release 上只剩 aarch64。）
- ⛔ **`productName` 是中文时，MSI 必须把 WiX 语言设成 `zh-CN`**（已写入 `tauri.conf.json` 的
  `bundle.windows.wix.language`）。WiX 默认 `en-US` 走 codepage 1252，装不下中文字符 → `light.exe` 失败；
  而 `targets: "all"` 是**先 msi 后 nsis**，msi 一挂就连 NSIS 的 `.exe` 一起中断 → Windows 一个包都出不来。
- ⛔ **必须配 `bundle.macOS.signingIdentity = "-"`**（已写入 `tauri.conf.json`）。不配的话 Tauri 只留下
  链接器自动加的 ad-hoc 签名：它声明了资源封印，但 bundle 里没有 `CodeResources` →
  `codesign --verify` 报 `code has no resources but signature indicates they must be present` →
  用户在 macOS 上看到**「已损坏」**。**「已损坏」绕不过**（右键与系统设置都放行不了），
  和可放行的「无法验证开发者」是两回事。配 `"-"` 后 Tauri 做完整 ad-hoc 签名（不需要开发者账号）。
  流水线里已加「验证 macOS 签名有效」一步兜底。
- **写 macOS 放行指引别用「右键 → 打开」**：新版 macOS（15+）已取消该绕过方式，老教程一律失效。
  正确写法：先把 app 从 dmg 拖进「应用程序」（dmg 挂载时带 quarantine，在里面直接运行必被拦）→
  终端 `xattr -dr com.apple.quarantine "/Applications/如期而至.app"`。
- **附件名用 `releaseAssetNamePattern: 'Duely_[version]_[arch][setup].[ext]'`**：GitHub 会把附件名里的
  非 ASCII 字符直接抹掉，中文 productName 会变成 `_0.2.1_aarch64.dmg` 这种认不出的名字。
- ⚠️ **`src/index.html` 里 `app.js` 的 `type="module"` 不许去掉**：`vite build` 只处理 module 脚本，
  普通 `<script src>` 既不打包也不拷贝 → 产物里没有 app.js 而 index.html 仍引用它，
  **打包出来的应用打开是空壳**（`/app.js` 404，dev 模式下看不出来）。
- 打包链路自检：`npm run build` 能在
  `src-tauri/target/release/bundle/` 下产出 `.app` / `.dmg`。
  注意 **dmg 那一步要挂载磁盘映像，沙箱里会被拦**（`bundle_dmg.sh` 失败、报 `/Volumes/...` 拒绝），
  需在沙箱外跑。

## 开发环境

- Node.js 需要 **20.19+ / 22.12+**（Vite 8 的要求）。
- **dev server 必须在沙箱外启动**：在沙箱内起的 Vite 会把文件读取代理到 broker socket，broker 被回收后，
  进程会**占着 3000 端口却读不到任何文件**（页面只剩裸 HTML、样式 404）。
  识别特征：`dev-server.log` 里出现 `connect ENOENT …/broker.sock`，或「入口 HTML 500、静态资源 404」。
  处置：结束僵死进程后，用干净环境（去掉 brokered-fs 垫片）+ 独立会话重新启动。
- **改图标后必须重编二进制**：`tauri-build` 没对 `icons/` 声明 `rerun-if-changed`，只跑 `npm run icon` 不会生效。
  dev 下 `touch src-tauri/tauri.conf.json` 后重启；打包时 `tauri build` 会自动重跑 build script。

## 验证

- 前端改动：`node --check src/app.js` + `npm run build:vite` 必须通过。
- 涉及布局 / 视觉的改动，用无头 Chrome 按真实 CSS + 真实标记渲染核对（可量像素位置，
  比肉眼判断可靠）；注意 headless 的整页截图会把 `position: sticky` 元素画在滚动位置，属于截图假象。
- 提交前：`cargo check`、`cargo test`、`npm run build` 通过。
