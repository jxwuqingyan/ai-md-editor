# 变更记录（CHANGELOG）

> 项目功能更新记录，编写整体功能说明时需参考本文件。

## 1.2.1 - 2026-12-24

> 修两个多标签相关的问题；另修了测试在非前台窗口下的偶发超时。

### 修复：打开多个文档后正文不居中、页面被标签栏撑出横向滚动

- **现象**：开多个文档后编辑区正文明显偏右、不再居中，整个页面可以横向滚动，右上角主题按钮等也被挤出窗口。
- **根因**：`.app` 的 grid 只声明了行（`grid-template-rows`），列走默认 `auto`。标签栏里每个标签最宽 200px、总宽超过窗口（实测 9 个标签 → 1834px）时，auto 列被内容撑到 1834px，`.main` 跟着变宽；`.editor-inner` 的 `margin: 0 auto` 是在这个超宽列里居中，于是相对窗口偏右。
- **修法**：`.app` 显式 `grid-template-columns: minmax(0, 1fr)`，`.tabbar` 补 `min-width: 0`，让列宽锁在窗口宽度内，标签由 `.tab-scroll` 横向滚动。
- **配套**：`Tabs.tsx` 在活动标签变化时把它滚动到标签栏可视区中间（新标签追加在末尾，不滚动会看不见当前标签）；菜单的「滚动关闭」监听忽略 `.tab-scroll` 自身滚动，否则右键切到另一个标签时自动居中滚动会立刻把菜单关掉。
- **测试**：E2E 新增 3 条断言——开 12 个长名标签后 `overflowX<=1` 且编辑区中心与滚动区中心差 ≤2px、标签栏可横向滚动且当前标签在可视区内、右键当前标签「关闭其他标签」只剩该标签。

### 修复：右键批量关闭可能静默失败

- **现象**：右键当前标签点「关闭其他标签」，偶发没有任何反应（无提示、标签一个都没关）。
- **两处会静默吞掉的路径**：
  1. 批量关闭的调用方是 `void closeTabs(...)`，`closeTab` 内部若抛异常（写盘 IPC / 编辑器 flush）会变成未处理的 Promise 拒绝，界面表现就是「点了没反应」。现在 `closeTab` 外包一层 `closeTabSafe`，异常转状态栏提示并返回 false；`closeTabs` 走它。
  2. `closeTab` 关闭前先调 `flushEditor()`，而它只把内容交给 `setTabs` 的异步更新；紧接着 `setTabs(rest)` 用的是旧 `tabsRef` 快照，会把刚敲的内容与脏标记一起盖掉。现在把「编辑器改动合并」抽成纯函数 `mergeEditorChange`，`closeTab` 直接同步合并进 `tabsRef` 再算 `rest`。
- **测试**：E2E 用例 `caretToListItem` 改为「Home 未生效就补发直到光标回到行首」——测试窗口非系统前台时按键注入偶发丢失，固定 150ms 等待会让列表退格用例随机超时（与功能本身无关）。

## 1.2.0 - 2026-12-03

> 把 Mermaid 图表补到导出链路上：HTML / PDF / Word 都能带图，不再退化成源码块。

### 新增：导出 HTML / PDF / Word 时渲染 Mermaid 图表

- **背景**：1.1.0 让编辑器里能看图，但导出走的仍是 marked，` ```mermaid ` 只输出成 `<pre><code class="language-mermaid">`，导出文件里还是一段源码。
- **实现**：新增 `apps/desktop/src/main/mermaidExport.ts`。主进程没有 DOM，跑不了 mermaid，因此复用导出 PDF 已有的「隐藏 BrowserWindow」套路：把 mermaid 的 UMD 包（3.3MB）与一段渲染脚本内联进临时 HTML，加载后在页面里逐块 `mermaid.render()`，完成后取回 `document.body.innerHTML` 替换原 HTML。
- **两种输出**：HTML / PDF 用矢量 SVG（PDF 走 `printToPDF`，矢量不失真）；Word 用 2 倍 PNG——Word 对 HTML 内联 SVG 支持很差，常显示空白，于是用 canvas 栅格化。栅格化必须避开 `foreignObject`，所以 PNG 模式关闭 `htmlLabels`，标签改走 SVG 文本，白底填充避免透明发脏。
- **降级**：没有 mermaid 代码块时直接返回原 HTML，不开窗口；渲染异常或超时（20s）只在对应位置留一行错误说明，导出本身不失败。
- **踩坑：`String.replace` 的替换模式**。第一版用字符串替换把 mermaid 包塞进 `</body>` 前面，结果页面里 `mermaid is not defined`——mermaid.min.js 里存在 `$&`、`$'` 这类序列，被 `replace` 当成替换模式展开，整段 HTML 被搅碎。改用函数式替换（`() => ...`）后才正常。
- **验证**：E2E 新增 2 条断言——导出 HTML 含 `class="mermaid-figure"` 与 `<svg>` 且不再有 `language-mermaid`；导出 Word 含 `src="data:image/png;base64,`（268/268 通过）。

## 1.1.0 - 2026-12-02

> 本版主线是把 Mermaid 图表补成真正可用的能力；同时修掉三项与安装包分发有关的问题（文档类型未注册、签名残缺、Release 说明重复）。

### 新增：Mermaid 图表真正渲染成图

- **现象**：文档里的 ```` ```mermaid ```` 代码块在所见即所得里只显示一段源码文本，没有任何图；斜杠菜单、工具栏也没有插入入口。此前 README 写的「Mermaid 图表」名不副实。
- **根因**：`@milkdown/plugin-diagram@7.7.0` 只提供 diagram 节点 schema、与 ```` ```mermaid ```` 的互相转换（remark）以及输入规则 / 命令，**整个包里没有 NodeView，`mermaid.render()` 一次都没调用**。节点 `toDOM` 只是把源码塞进 `div[data-type=diagram]` 的 `textContent`，所以看到的就是源码。
- **修法**：新增 `packages/editor/src/mermaidView.ts`，给 `diagram` 节点挂 NodeView：
  - `mermaid.render(id, code)` 输出 SVG 塞进画布，异步返回带序号校验，避免快速编辑时旧结果覆盖新结果；
  - 主题跟随：读应用根节点的 `--bg-app` 算亮度判断明暗，`theme: 'dark' | 'default'`；用 `MutationObserver` 盯根节点 style，主题一切换就重绘；
  - 语法错误只在图块内显示「Mermaid 图表语法错误 + 报错信息」，不影响文档其它内容；
  - 点击图块进入源码编辑（文本框），失焦 / ⌘·Ctrl+Enter 提交，Esc 放弃，改完立即重绘并把源码写回 ```` ```mermaid ```` 代码块。
- **配套**：`global.css` 加图块样式（居中、超宽横向滚动、悬停淡底、错误与编辑态）；`instance.ts` 在 `diagram` 之后挂上视图插件。
- **验证**：E2E 新增 5 条断言——渲染出 3 个节点且不再显示 `graph TD` 源码、点击带出原文、改源码后重绘、源码写回代码块、切深色后图仍在（266/266 通过）。
- **仍未做**：导出 HTML / PDF / Word 时 Mermaid 仍按源码文本输出，不输出图。

### 修复：安装包里的应用签名残缺，装完被判「已损坏」

- **现象**：从 Release 装的 app，`codesign -dv` 显示 `Identifier=Electron`、`Info.plist=not bound`、`Sealed Resources=none`，`codesign --verify` 报 `code has no resources but signature indicates they must be present`。系统因此可能把应用判成「已损坏」，右键打开也未必管用。
- **根因**：CI 里设了 `CSC_IDENTITY_AUTO_DISCOVERY=false`（没有 Apple Developer 证书，怕打包失败），electron-builder 于是**完全跳过签名**，`.app` 只剩 Electron 二进制自带的 linker-signed 签名——那是给裸二进制用的，不是给 bundle 用的，资源和 `Info.plist` 全都没封签。
- **修法**：新增 `scripts/adhoc-sign.cjs` 作为 `afterPack` 钩子，在打包后、生成 dmg/exe 之前跑 `codesign --force --deep --sign -` 补 ad-hoc 签名，并立刻 `codesign --verify --strict --deep` 自检，签不好就让构建失败。`afterPack` 选在 electron-builder 自己的签名步骤之前执行，因此即使证书发现被关掉也一定会跑到。
- **效果**：产物 `Identifier=com.markdownnote.app`、`Sealed Resources version=2`、`codesign --verify --strict --deep` 通过。ad-hoc 仍过不了 Gatekeeper 公证，首次启动依旧要右键→打开，但不再是「已损坏」，也不会出现签名自相矛盾导致的诡异拦截。

### 修复：Release 说明里出现两条相同的 Full Changelog

- **现象**：v1.0.0 的 Release 正文只有两行完全一样的 `**Full Changelog**: .../commits/v1.0.0`。
- **根因**：`build` 是矩阵 job（macOS arm64 + Windows x64），两个 job 都调 `action-gh-release` 且都开了 `generate_release_notes`；第二个 job 在已存在的正文上再生成一遍，于是同一行被追加两次。
- **修法**：拆成两步，说明只生成一次——「不存在才 `gh release create --generate-notes`，存在就跳过」，附件用 `gh release upload --clobber` 补传。并发创建时后到者失败，回查一次确认存在即可。重发同名 tag 时 `--clobber` 会覆盖旧包，避免留着带 bug 的安装包。

### 修复：安装包不注册文档类型，双击 .md 打不开

- **现象**：装了应用之后，在 Finder 里双击 `.md`、或用「打开方式 → MarkdownNote」打开，弹的是「Apple 无法验证该 md 文件，要移到废纸篓吗」，而不是正常打开；`open -a MarkdownNote x.md` 则静默失败，返回 `error -10820`。看起来像应用被 Gatekeeper 拦了，其实与应用签名无关。
- **根因**：`electron-builder.json` 从来没有配过 `fileAssociations`，产物的 `Info.plist` 里**完全没有 `CFBundleDocumentTypes`**，等于对 LaunchServices 声明「我不支持任何文档类型」。系统因此拒绝把文档交给这个应用；Finder 双击时这个拒绝被包装成那句以文件名为对象的 Gatekeeper 文案（按钮是「移到废纸篓」，只作用于文档），所以弹窗里看不到应用名，也就无从判断到底是哪出问题。
- **定位证据**：给同一个应用的临时克隆注入 `CFBundleDocumentTypes` 并重签后，带 `com.apple.quarantine` 的 md 立刻能打开；清理隔离属性、换后缀、重新注册 LaunchServices 都无效，只有补文档类型有效。
- **修法**：`electron-builder.json` 增加 `fileAssociations`（`md` / `markdown` / `mdown` / `mkd`，`role: Editor`，`rank: Default`），产物 `Info.plist` 由此生成 `CFBundleDocumentTypes`；Windows 的 NSIS 安装包顺带写入同一条关联。
- **范围**：只影响安装包；应用内的打开 / 拖拽 / 最近文件逻辑不变（主进程的 `open-file` 队列本来就已就绪）。

### 分发：安装包只从 Release 获取

- **取消本地打包**：日常收尾不再在本机出 dmg，用户统一从 [Releases](https://github.com/jxwuqingyan/ai-md-editor/releases) 下载。本地 `electron-builder` + `scripts/make-dmg.sh` 降级为应急路径，仅在 CI 不可用或排查打包问题时使用，产物用完即清。
- **发版按需**：日常提交只推 `main`，不升版本号、不打 tag；确定发版时才统一升 5 处版本号、跑 `release:check`、打 `v*` tag。
- **测试不过不发版**：`build` job 的依赖从 `needs: plan` 改为 `needs: [plan, test]`。此前 `test` 与 `build` 并行，测试失败时 Release 照样发布；现在 Release 是唯一下载源，必须先过测试。代价是串行多花 2–3 分钟。

## 1.0.0 - 2026-11-25

> 首个正式版（GA）。此前的 0.6.x – 0.14.x 属于开发阶段，版本号只代表迭代次序；从 1.0.0 起进入语义化版本，文件格式与主要功能接口视为稳定。

### 修复：源码模式下内容下方的大片空白

- **现象**：切到源码模式后，正文下方空出近三分之一屏，长文档甚至只显示到一半（内容被 `textarea` 内部滚动裁掉），看起来像渲染缺了一块。
- **根因是三个值叠加**：`.source-editor` 沿用了 `min-height: 60vh`（把高度写死成视口的 60%）、`.editor-inner` 带着 `padding: 24px 24px 96px`（那 96px 是给渲染视图滚动到底留的呼吸空间）、而容器本身没有撑满滚动区。实测 667px 的编辑区里，`textarea` 只有 461px，其下还有 101px 内边距与 81px 空隙，合计 182px 全是空白。
- **修法**：源码模式给容器加 `editor-inner--source`，改为 `display: flex; flex-direction: column; height: 100%` 且底部内边距收到 24px；`textarea` 用 `flex: 1; min-height: 0` 撑满，滚动交给 `textarea` 自己。修复后 `textarea` 高度 461 → 619px，内容下方留白 182 → 24px，长文档不再被裁切。
- **防回归**：E2E 新增断言「源码模式编辑器撑满编辑区，内容下方无多余留白」，实测 `fillRatio 0.928 / gapBelow 24px / overflowBelow 0`，样式回退会立刻失败。

### 发布：版本号与 tag 强一致

- **版本号统一到 1.0.0**：`package.json`、`apps/desktop/package.json`、`package-lock.json` 的 `version` / `packages[""].version` / `packages["apps/desktop"].version` 共 5 处同步。安装包文件名里的 `${version}`、`Info.plist` 的 `CFBundleShortVersionString` 与 `CFBundleVersion` 都由这一处派生，漏改任何一处都会让产物与 Release 标签对不上。
- **新增 `scripts/check-release-version.mjs`**：一次校验两件事——①5 处版本号必须彼此一致（漏改 `package-lock` 是最常见的疏漏）；②`v*` tag 去掉前缀后必须与包版本完全相同，且 tag 必须以 `v` 开头（否则 `tags: ['v*']` 不会触发打包）。不通过时逐条列出实测值并以退出码 1 结束。
- **CI 前置拦截**：`plan` job 增加 checkout 与「校验 tag 与包版本一致」步骤（仅 tag 触发时执行）。`plan` 是 `build` 的 `needs`，校验失败则整个打包阶段跳过——不会出现「Release 标签写 1.0.1、附件却叫 1.0.0」这种错位发布，也不会白烧一次 macOS 打包。
- **本地自检**：`npm run release:check -- v1.0.0`，打 tag 前跑一次即可；不带参数时取 HEAD 上的 `v*` tag，没有 tag 就只校验 5 处版本是否一致。
- **自检纳入测试**：新增 `test:release`（`apps/desktop/test/checkReleaseVersion.cjs`），用子进程把脚本当黑盒跑四种输入——当前仓库一致、`v1.0.0` 通过、`v0.0.0` 拦下、缺 `v` 前缀拦下。已并入 `npm test`，此后任何一次测试都会顺带检查版本号有没有漏改。
- **验证**：另在临时目录把 `packages["apps/desktop"].version` 改成 1.0.1，确认脚本能精确指出漏改的那一处；workflow YAML 解析通过，`plan` 步骤为「检出代码 → 校验 tag 与包版本一致 → 按触发方式与输入生成矩阵」，`build.needs` 仍为 `plan`。全套测试 355 项通过（单测 82、菜单 3、退出 5、发布校验 4、E2E 261）。
- **本地出包**：`MarkdownNote-1.0.0-arm64.dmg`（Apple Silicon，ad-hoc 签名、未公证），SHA-256 `70e626d69018bb15b3cbf05a80228a3d78ccc6f58130cbcb58e378fe869cbede`；`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 `1.0.0` / `1.0.0`，asar 内 416 个文件与 `apps/desktop/out` 逐字节一致。首次打开仍需「访达中右键→打开」。

### 构建：CI 只在打 tag 时触发

- **触发面收窄**：`on.push` 只保留 `tags: ['v*']`，移除 `branches: [main]` 与 `pull_request`。此前打一次 tag 会留下两条运行记录（main 一条、tag 一条），main 那条只跑测试不产出任何东西；现在只有打 tag 才触发，日常提交到 main 不产生运行记录。
- **手动打包仍可用**：`workflow_dispatch` 的 `targets` 开关保留（`default` / `mac-arm64` / `win-x64` / `all`），想只验证打包而不建 Release 时用它。
- **代价与补偿**：push 到 main 不再有 CI 兜底，验证完全交给本地 `npm test`（355 项）。因此把 E2E 会话恢复用例的超时从 20s 提到 30s，并加了两道保险：①超时分支打印新窗口的标签数、首个标签名与正文片段，失败时能直接看出恢复成了什么；②注入 `lastSession` 前先等 500ms，让渲染层的会话上报防抖落地——**它会用主窗口真实的多标签会话覆盖测试注入的值**，本地时序恰好躲过，CI 上连续两次把发版判成失败。
- **测试数**：E2E 261 项（新增「源码模式编辑器撑满编辑区」「会话注入未被渲染层上报覆盖」两条断言），全套 355 项。

## 0.14.42 - 2026-11-25

### 构建：打包目标可切换，默认不再打 macOS x64

- **默认矩阵收敛为 macOS arm64 + Windows x64**：GitHub 的包含计算额度自 2025-12 起按金额计（GitHub Free 私有仓库约 $12/月，macOS runner 约 $0.062/分钟，约合 193 分钟）。同样是打包 job，Intel 机平均 3.3 分钟/次，arm64 只要 1.1 分钟——本计费周期内 36 次 Intel 打包累计约 $7.3，占 $12 额度的大半，是额度被烧穿的**最大单项**；而它又是使用人数最少的产物，因此改为**默认不产出**。
- **新增 `targets` 开关**：`workflow_dispatch` 增加下拉项 `default` / `mac-arm64` / `win-x64` / `all`，`plan` job 按选项生成矩阵 JSON，`build` job 用 `fromJSON` 消费；`v*` tag 触发等同 `default`。需要 Intel 包时执行 `gh workflow run build.yml --ref main -f targets=all`，不必改文件、也不必再恢复常驻三平台。
- **矩阵单一来源**：目标清单只存在于 `plan` 的 `case` 分支里，build job 不再写死 `include`，以后加目标只改一处；`label` 同时用于 job 名称，日志里能直接看出这次打的是哪个平台。
- **验证**：`node` 解析 workflow YAML 通过；把 `plan` 的脚本单独抽出来跑了五种输入，矩阵分别为 `(空)/default → macOS arm64 + Windows x64`、`mac-arm64 → macOS arm64`、`win-x64 → Windows x64`、`all → 三平台`，与预期一致。
- **文档**：README 补上手动触发命令与额度说明；AGENTS 更新第 9 条分发策略、CI 约定第 4 条与技术方案 10.1，新增设计决策 #77。
- 本次仅改 CI 与文档，应用代码无变更（本地包与 0.14.41 功能一致）。
- **本地出包**：`MarkdownNote-0.14.42-arm64.dmg`（约 159 MB，ad-hoc 签名、未公证），SHA-256 `960ed36c6bc9948563b0c7b7480cecaec84f3ce560eebac0e5df4662e6d867de`；`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.42，asar 内 416 个文件与 `out/` 逐字节一致。

## 0.14.41 - 2026-11-25

### 修复：整表选中时左上角的白色缺口；工具栏表格改为行列网格

- **左上角缺口**：整表选中后，角手柄与第一列手柄的交界处露出一小块白色缺口。原因是角手柄自己带 `border-radius: 4px 0 0 0`，紧邻的**第一列手柄也带了 `border-top-left-radius: 4px`**——直角边贴在圆弧上就缺了一块，手柄带变成实色 accent 时最明显。现在手柄带只在外侧收圆角：角手柄保持 4px，第一列 / 第一行手柄一律直角。E2E 直接断言三者圆角与交界坐标（`seamX/seamY ≤ 1px`），不会再被样式回退悄悄破坏。
- **工具栏表格不再是「一键 3×3」**：点表格按钮先展开 8 列 × 6 行的行列网格（与斜杠菜单的二级网格一致的观感与规模），鼠标滑过实时高亮并显示「N 行 × M 列」，点哪一格就插入几行几列；只打开网格不会插入任何东西，点外部或按 Esc 收起。
- **源码模式同步支持**：`insertTable` 的 `` `列x行` `` payload 在源码模式下也会解析（原来写死 3 列 3 行），片段结构与所见即所得模式一致。
- **验证**：E2E 新增 6 条断言——源码模式按网格插入 2 行 × 4 列、网格为 8 × 6、打开网格不插表、滑过网格文案跟随、按网格插入 2 行 × 5 列并收起、整表选中时左上角无缺口（`cornerRadius=4px / colRadius=0px / rowRadius=0px / seam=0,0`）。全套 349 项通过（单测 82/82、菜单 3/3、退出 5/5、E2E 259/259）。截图复核：`/tmp/md-note-shots/toolbar-table-pick.png`、`table-corner.png`。
- **本地出包**：`MarkdownNote-0.14.41-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `d7c621f181b239b1d1722c4e695044cf9075ac53d4ea72ad5a28d3da94a001e4`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.41，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.40 - 2026-11-24

### 体验：主题跟随系统、标签批量关闭与恢复、自动保存可关闭

- **主题支持「跟随系统」**：设置新增 `themeMode`（浅色 / 深色 / 跟随系统），顶栏主题按钮按「浅色 → 深色 → 跟随系统」循环，按钮提示会写明当前模式与下一步；显示菜单新增「主题」子菜单（三个选项带勾选）。跟随系统时用 `prefers-color-scheme` 监听系统外观，用户在系统里切换浅色/深色会**实时**生效，不需要重启。旧版本只写了 `themeId` 的设置会被迁移成对应的显式模式，升级后外观不会突然改变；落盘时同时写 `themeMode` 与生效的 `themeId`，旧版本读回也不会退回错误明暗。
- **标签右键菜单**：关闭、关闭其他标签、关闭左侧标签、关闭右侧标签、复制文件路径、复制文件名、在文件管理器中显示（无路径时最后三项置灰）。批量关闭是**串行**的：遇到未保存确认被取消、或写盘失败就停下，不会一次误点连带关掉一堆文档；关闭时总是从离右键标签最远的一端开始，被右键的标签最后才轮到，视觉上内容不会反复跳动。
- **重新打开关闭的标签（⇧⌘T）**：维护一个 25 条上限的关闭栈。有路径的标签重新从磁盘读（拿到磁盘最新版本）；未命名标签没有磁盘副本，用关闭时记下的内容还原并标记为已修改。原来占用 ⇧⌘T 的「显示标签页栏」改为 `⌃⌘2`（Windows / Linux 为 `Ctrl+Alt+2`），与大纲 `⌃⌘1`、文件树 `⌃⌘3` 的编号规则一致。
- **自动保存可关闭 / 可调间隔**：设置新增 `autoSaveDelayMs`，文件菜单新增「自动保存」子菜单（关闭、停止输入 1 / 1.5 / 3 秒后保存，当前档位带勾选），切换时状态栏给出提示。关闭后只能靠 ⌘S 手动保存，适合 git 仓库里写稿或还在犹豫的段落。
- **修复批量关闭的旧快照问题**：`closeTab` 之前基于 `tabsRef.current` 快照计算剩余标签，而 React 提交前 ref 不会更新——串行批量关闭时后一次会把前一次已关掉的标签重新加回来（实测「关闭其他标签」后标签数不减）。现在关闭时同步推进 `tabsRef` 与 `activeIdRef`，批量关闭才真正逐个落地。
- **设置校验迁到 shared**：`normalizeAppSettings` / `normalizeSessionSnapshot` 从主进程私有函数移到 `@ai-md-editor/shared`，主题迁移、自动保存档位、会话裁剪这些规则可以在单测里直接覆盖，主进程与测试共用同一份实现。
- **验证**：单测新增 11 条断言（主题迁移、非法档位回退、会话裁剪）；E2E 新增/改写 9 条——主题三态循环与系统外观一致、标签右键菜单七项、关闭其他后只剩右键标签、重新打开关闭的标签、关闭自动保存后不写盘、恢复后按间隔写盘。全套 344 项通过（单测 82/82、菜单 3/3、退出 5/5、E2E 254/254）。
- **本地出包**：`MarkdownNote-0.14.40-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `0242545108f00c335542b50b3bc7b5cef4f836cd33f0f77068be347dd1949545`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.40，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.39 - 2026-11-23

### 稳健性：窗口标题、多窗口位置、崩溃兜底、日志与设置写盘

- **窗口标题显示当前文档**：之前全应用没有 `setTitle`，所有窗口标题恒为「MarkdownNote」，多窗口 / Mission Control / 窗口菜单里分不清谁是谁。现在渲染层把当前标签名、磁盘路径、未保存状态同步给主进程（`app:set-window-document`，按窗口独立）：标题显示文档名，macOS 用系统原生「已编辑」小圆点 + `representedFilename`（标题栏文件图标，⌘点击可看路径），其他平台在标题前加 `•`。窗口之间互不影响。
- **多窗口层叠不再重合**：原来每个窗口都用同一份 `settings.windowBounds`，`⇧⌘N` 建出来的新窗口和已有窗口完全重叠，看着像没反应；拖动任意窗口还会把别的位置覆盖掉。现在第一个窗口沿用上次位置并**独占**位置持久化，后续窗口在前一个窗口基础上偏移 28px、贴边时回到工作区左上继续层叠。
- **崩溃与卡死兜底**：新增 `main/crashGuard.ts`。渲染进程消失（崩溃 / OOM / 被系统终止）时弹「重新加载 / 退出应用」而不是留一块白屏；窗口长时间 `unresponsive` 时弹「继续等待 / 重新加载」；主进程未捕获异常与未处理的 Promise 拒绝写入日志并在首次发生时提示一次（不再直接终止进程，避免用户没保存的内容一起没了）。导出 PDF 用的隐藏窗口崩溃只记日志，不打扰用户。
- **主进程日志落盘**：新增 `main/logger.ts`，写系统日志目录（macOS `~/Library/Logs/MarkdownNote/main.log`，单文件 2MB 轮转、保留三份），记录启动/退出、渲染进程崩溃、保存失败、读取设置失败等；帮助菜单新增「打开日志目录」。之前打包后的应用没有任何可采集的错误信息。
- **设置文件原子写**：`settings.json` 从直接 `writeFileSync` 改为「同目录临时文件 + rename」，目标被占用时退回直接覆盖；文件损坏时记录日志再回退默认值。避免崩溃 / 断电留下半截 JSON、下次启动静默丢掉全部偏好（主题、会话、窗口位置）。
- **启动顺序**：最近文件列表不再 `await` 在 `createWindow()` 之前，窗口先出现、列表随后补上并刷新「打开最近文件」子菜单。
- **验证**：E2E 新增 5 条断言——新窗口层叠偏移、新窗口标题等于当前标签名、主窗口标题随文档变化、macOS 已编辑状态同步、日志文件生成且含启动记录；测试脚本把日志目录指向临时目录，不污染真实日志。全套 326 项通过（单测 71/71、菜单 3/3、退出 5/5、E2E 247/247）。
- **本地出包**：`MarkdownNote-0.14.39-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `dd1425e38ed1253d1931381c2724a966faeed9d1c86ca0a5b771fb07d4c55afd`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.39，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.38 - 2026-11-23

### 修复：Dock 栏「退出」要点好几次才真正退出

- **现象**：应用运行中点 Dock 图标菜单的「退出」（或 Cmd+Q），窗口关掉了但应用还挂在 Dock 上，需要再点一遍（有时连点好几下）才彻底退出；如果当时有未保存文档，还会叠出好几个确认对话框。
- **根因**：`app.quit()` 会依次关闭所有窗口，只要有一个窗口在 `close` 事件里 `preventDefault()`，Electron 就**取消整次退出**，并且不会自动重来。原实现把窗口 close 一律拦下来做未保存确认，确认结束后只调 `win.close()`——窗口关掉了，退出动作却已经被取消，应用于是停在「无窗口但仍在运行」的状态，只能再点一次退出。重复点击还会各自新起一份确认流程，重复询问、重复写盘。
- **修复**：`main/window.ts` 新增退出守卫 `setupQuitGuard()`，主入口在 `app.whenReady()` 之前注册 `before-quit`。被拦下时记下「这次是退出请求」（`quitRequested`），逐个窗口走完确认（未落盘文档提示、有路径文档立即写盘、失败/超时让用户选），全部通过后置 `quitAllowed` 并**重新发起 `app.quit()`**，第二次 `before-quit` 直接放行。同一窗口的确认流程用 Promise 复用（红点关闭与 Dock 退出同时发生不会重复弹框），只有本应用创建的窗口参与确认（导出用的隐藏窗口不阻塞退出）。用户取消时状态复位，下次退出重新走流程。
- **验证**：新增 `test/quit.cjs`（真实 Electron 主进程），连续两次调用 `app.quit()` 模拟连点，断言「首次 before-quit 被拦下 → 再次发起未被拦 → 数秒内走到 `will-quit` 且窗口全关」；已并入 `npm test`。全套 247/247（单测 71/71、菜单 3/3、退出 5/5、E2E 242/242）。
- **本地出包**：`MarkdownNote-0.14.38-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `d7e3ffb2423527d2f4d73e0851fbef86d66433c297128b3b58f953fd824ff7e6`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.38，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.37 - 2026-11-23

### 新增：图片与分割线同行末尾也落间隙光标

- **需求**：表格、代码块点行末已经能在右缘出竖线光标，图片与分割线要一致——点它们的同行末尾出竖线，回车才换行。
- **实现**：`gapCursor.ts` 把 `hr` 加入块列表（分割线只有 1px 高，垂直命中范围放宽到 ±8px）；图片单独处理——仅当整段只有这一张图时，取 `nodeDOM` 内部的 `img` 量尺寸（`nodeDOM` 给的是行内包装元素，比图片宽、高度只有行高，直接用会判不出右缘），命中图片右缘到段落末尾的区域后在图片所在段落之后建 GapCursor。`global.css` 拆出 `md-gap-at-image-end` 变体，用 `--md-gap-caret-left` 把竖线横向定位到图片右缘（块仍贴编辑区右缘）。
- **边界**：图文混排的段落不处理，点文字仍走默认编辑；点分割线中部不触发（只认右端）。
- **验证**：E2E 新增 4 条断言——图片竖线贴图片右缘且底边对齐、回车在图片后换行；分割线竖线贴横线右端、回车在分割线后换行且分割线数量不变。原有用例里 `.ProseMirror img` 会命中 ProseMirror 的零宽分隔符（`ProseMirror-separator`），已改为只取真实图片。全套 242/242（单测 71/71、菜单 3/3）。
- **本地出包**：`MarkdownNote-0.14.37-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `a4a4d21682566764d499619d5fe070a44f22478c2f9e34af67864fa01e8c134c`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.37，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.36 - 2026-11-20

### 修复：间隙光标竖线贴到块右缘，而不是掉到下一行

- **现象**：0.14.35 点表格 / 代码块行末后，竖线虽然出现在右缘，但垂直位置跑到了块**下方的下一行**，看起来像「直接换行了」，不是期望的「贴在块右缘的最后一行」。
- **根因**：`.ProseMirror-gapcursor` 用 `position:absolute` 只改了 `right:0`，`top` 仍是 auto（保留块末尾的静态位置，即块下方）。widget 由 ProseMirror 每次重绘，写死的内联 top 会丢。
- **修复**：`gapCursor.ts` 在创建间隙光标时量出块矩形与 widget 静态位置的落差，写入 CSS 变量 `--md-gap-caret-lift` 并给编辑器根加 `md-gap-at-block-end` 类；`global.css` 用 `transform: translateY(calc(-1 * var(--md-gap-caret-lift)))` 把竖线抬到块的最后一行。测量前先清零上一轮位移（否则会量到已上移的位置、偏移越算越小）。选区不再是间隙光标时自动摘掉该类，不影响方向键跨块的默认行为。
- **验证**：E2E 把原「竖线出现」断言加强为**几何断言**——竖线右缘与块右缘相差 ≤6px、竖线上下端落在块的垂直范围内；表格与代码块各一条。全套 238/238（单测 71/71、菜单 3/3）。
- **本地出包**：`MarkdownNote-0.14.36-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `388f5ff2149b9d5f1838c94b7e432b3b1c593e1aa342bc160666544558cdeefc`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.36，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.35 - 2026-11-20

### 修复：块同行末尾落的是「间隙光标竖线」

- **现象**：0.14.34 虽让点表格 / 代码块行末能回车换行，但光标落在块内文本末尾或块后段落，看不到用户期望的「紧贴块右缘的竖线光标」；点块右缘外（`editor-inner`）时事件还落在 ProseMirror 之外，完全无反应。
- **根因**：①`handleClick` 收不到块外点击；②`TextSelection.near` 会把光标跳进块内 / 下一个块；③官方 gapcursor 只在块外侧空隙触发，且 `findFrom(..., mustMove=true)` 会跳过块末尾的合法位置。
- **修复**：`gapCursor.ts` 改为 document 捕获阶段监听 mousedown（覆盖块外点击），命中块右缘区域后直接在块末尾构造 `GapCursor` 并 dispatch，dispatch 后验证选区确为 GapCursor、否则回退。`gapCursorSetup` 给 table / code_block / math_block 补 `createGapCursor`。`global.css` 给 `.ProseMirror` 加 `position:relative`、把 gapcursor widget 用 `right:0` 推到块右缘并画成竖线（替代默认横线），带闪烁动画。
- **验证**：E2E 新增 1 条断言（点击后 `.ProseMirror-gapcursor` 出现），全套 238/238（另有单测 71/71、菜单 3/3）；中途 `npm test` 遇到一次窗口切换竞态的偶发失败，重跑通过。
- **本地出包**：`MarkdownNote-0.14.35-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `8b8e6abe9988aa5be837f720cec6cc8c677c034befeef2927fbde07961688ac7`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 版本 0.14.35，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.34 - 2026-11-19

### 修复：图片 / 表格 / 代码块同行末尾点击落光标并回车换行

- **现象**：表格、代码块这类占满整行的块，点击其「同行最后面」（行末右侧空白）时光标落进块内部——表格落进单元格、代码块落进代码文本，回车只在块内换行 / 加行，无法在块后新建正文段落。图片是 inline 节点，同行右侧本就在段落内，行为正常。
- **根因**：ProseMirror 把这类点击解析为块内末尾位置；官方 gapcursor 只在点击落在块**外侧空隙**时创建间隙光标，对此场景无效（实测 `gap:0`）。
- **修复**：新增 `packages/editor/src/gapCursor.ts`，在 `handleClick` 阶段用 DOM 几何判断——点击是否落在块 boundingRect 右缘窄条内、且垂直方向在最后一行区域；命中就把光标设到块后最近的可写位置（`TextSelection.near`），回车即在块后建段落。只判断行末空白，点块内文字仍走默认编辑逻辑，不误伤块内输入。覆盖 table / code_block / math_block。
- **验证**：E2E 新增 4 条断言——代码块 / 表格点行末回车在块后建段落（代码内容、表格行数不变）、图片同行末尾回车换行、点代码块内文字仍可编辑。`tsc --noEmit`、`npm run build`、`npm test` 全通过（单测 71/71、菜单 3/3、E2E 236/236，2 项因窗口无法激活跳过）。
- **本地出包**：`MarkdownNote-0.14.34-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `ccd17903ebde6f01ec8ea0cdb6b190a0b49bfc419bfcace92201641f8cae600a`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 两处版本均为 0.14.34，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## 0.14.33 - 2026-11-16

### 修复：查找跳转不滚动正文

- **现象**：输入关键词后命中计数正常递增（如 3/5 → 4/5），但正文完全不滚动，当前命中可能停在视口外。
- **根因**：`placeCaretAtTextOffset` 依赖 ProseMirror 的 `tr.scrollIntoView()`，它在 update 阶段走 `scrollToSelection()`；后者要求 DOM 选区的 `focusNode` 落在编辑器内。查找时焦点停在查找输入框，`focusNode` 是输入框，滚动被整个跳过。
- **修复**：新增 `scrollPosIntoView`，按 `view.coordsAtPos` 手动滚 `.editor-scroll`，不依赖焦点也不抢查找框焦点；仍只放光标、不做整段选区，避免高亮糊成一片。
- **验证**：E2E 新增长文档用例——三处命中、回车跳到第二处后 scrollTop 由 0 变 2305px，当前命中进入可视区域；`tsc --noEmit`、`npm run build`、`npm test` 全通过（单测 71/71、菜单 3/3、E2E 232/232，2 项因窗口无法激活跳过）。
- **本地出包**：`MarkdownNote-0.14.33-arm64.dmg`（约 159 MB，Apple Silicon，ad-hoc 签名、未公证），SHA-256 `2aee3fd7a21f97e6f72d7b131be92420c55781d271296ab757ba49e0143d907b`。`hdiutil verify` 通过、`lipo -archs` 为 arm64、`Info.plist` 两处版本均为 0.14.33，asar 内 416 个文件与 `out/` 逐字节一致。首次打开仍需「访达中右键→打开」。

## CI 调整 - 2026-11-15

- **触发策略改为省额度模式**：私有仓库免费 Actions 额度只有 2000 分钟/月，macOS runner 按 10 倍计费（一次三平台打包约 270 计费分钟），此前每次 push 都触发打包，11 月 8 日额度耗尽后所有 run 在排队阶段失败（3~4 秒、零步骤）。现改为：push / PR 只跑测试 job（macOS 完整测试 + Windows 单测与菜单校验），三平台打包只在打 `v*` tag 或手动触发时运行。
- **历史 Release 已清空**：v0.6.0 ~ v0.14.0 共 12 个 Release（约 4.9 GB 附件）已删除，git tag 保留；本地 `apps/desktop/release/` 中的手动打包产物未受影响。

## 0.14.32 - 2026-11-16

### Markdown 日常写作补齐

- **新建默认空白**：新建标签创建空白文档；新增「帮助 → Markdown 语法示例」，需要时可打开参考文档。
- **同名标签辨认**：只有同名标签才显示父目录副标题，文件名比较统一 Unicode 形式并忽略大小写。
- **搜索可取消并提示上限**：取消请求按窗口隔离，目录遍历和长文逐段响应取消；目录扫描、匹配行与结果文件达到上限时设置截断标记，侧栏显示「结果可能不完整，已截断」。
- **只读链接与图片诊断**：检查空链接和失效本地图片，支持尖括号空格路径与查询参数，点击问题跳到对应行；未保存文档的相对图片显示为未检查，不误报缺失，也不更改文档状态。
- **Markdown 往返矩阵**：通过磁盘夹具覆盖常见语法，真实打开、编辑、切换源码并逐字节断言，再验证 HTML 导出保留核心结构与编辑内容。

### 验证

- `npx tsc --noEmit`、`npm run build`、`npm test` 通过；E2E 230/230（2 项因当前系统会话无法激活窗口而跳过）。

## 0.14.31 - 2026-11-14

### 数据安全（产品 Review P0 五项）

- **原子写入**：新增 `apps/desktop/src/main/fileWrite.ts`。保存不再直接 `writeFile(path)`，改为「同目录临时文件 → fsync → rename 替换」，进程崩溃 / 断电不会留下被截断的文档；沿用原文件权限位，临时文件写完即清理。Windows 上目标被占用导致 rename 失败（`EPERM`/`EACCES`/`EBUSY`）时退回直接覆盖写，保证保存本身不会失败。
- **外部改动不再被静默覆盖**：主进程记录每个文件「本应用最后一次读到 / 写成功」的修改时间与大小（`recordDiskStamp` / `assertDiskUnchanged`）。写入前比对，发现磁盘已被别的程序改过就抛 `EXTERNAL_CHANGED`；自动保存跳过分歧标签并暂停，显式「保存」才以编辑器内容覆盖。
- **关闭标签等待写盘**：`closeTab` 改为先 `await` 写盘成功再移除标签；失败保留标签与脏点并在状态栏说明原因，不再把最后一次保存交给没人等待的后台写入。
- **关闭窗口等待真实结果**：退出前写盘改为带 `requestId` 的请求 / 回复（`app:flush-before-close` → `app:flush-reply`），主进程按 id 匹配、15s 超时；返回的失败清单会列出未能保存的文档与原因，用户可选择「取消」留下继续处理。不再用固定 120ms 猜写盘是否完成。
- **保存状态可见**：状态栏新增「正在保存… / 已保存 / 未能保存 / 外部已修改」，失败与外部冲突带重试 / 载入磁盘版本入口；自动保存失败不再被 `catch(() => {})` 吞掉。

### 表格手柄视觉与交互对齐

- **图标随轴切换**：选中整列时插入按钮用左右箭头（插左 / 插右），选中整行时用上下箭头（插上 / 插下）。此前两个轴共用竖箭头，选列时看起来像在加行。
- **「删除整张表」只在角手柄出现**：行列选中时工具条只保留「插入本行/列两侧」与「删除本行/列」三键，避免删行列时误删整表；选中整表时只留「删除整表」一键。
- **手柄与表格无缝**：手柄带宽度改为与手柄一致（`--md-table-gutter: 16px`），手柄与表格、手柄与手柄之间间隙为 0（实测 0px）；分隔改用极细内阴影，选中时连成整条色带，整表选中时四周手柄带一起变蓝并与角手柄连成一体，两端收圆角。
- **工具条不遮表格**：工具条定位从「表格顶部 −44px」改为「整个表格块（含手柄带）上方留 8px」，不再压住列手柄带或表格本体；上方空间不足时落到表格下方。
- **默认隐藏**：手柄与角手柄只在鼠标悬停表格或存在整行 / 整列 / 整表选区时显示，编辑光标落在表内但未选中时不再常驻。

### 文档：README 重写并配上功能截图

- README 从「功能大清单」收敛为「特性导览」：主图 + 三张特色功能图（斜杠插入菜单、表格手柄就近编辑、大纲拖动重排），其余能力压缩成一页可读完的列表，删掉重复的实现细节。
- 新增 `apps/desktop/test/shot-readme.cjs`（不进 `npm test`）：启动真实窗口打开演示文档，用 `capturePage` 截取主界面，并按功能区域裁出斜杠菜单、表格手柄（含选中列）、大纲拖动（半透明条目 + 插入指示线）三张细节图，直接写入 `docs/assets/`。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；单测 61/61、菜单运行时 3/3、E2E **211/211**（新增 12 条断言，其中搜索用例有一次偶发超时，重跑通过）。
- 新增诊断脚本 `apps/desktop/test/table-visual-check.cjs`（不进 `npm test`）：选中整列 / 整表后测量手柄与表格间隙（实测 0px）、工具条与表格是否重叠（实测不重叠），并截图到 `/tmp/md-note-shots/`。
- 重打 `MarkdownNote-0.14.31-arm64.dmg`（166256033 字节 / 约 159 MB，Apple Silicon，ad-hoc 签名，未公证）；SHA-256 `519648916ed0612bc89b7225b74d44223f3ee22c3058c32e56e23e59f1aaf7e6`。`hdiutil verify` 通过、卷内三点布局齐全、`Info.plist` 版本 0.14.31、`lipo -archs` 为 arm64，`app.asar` 内 416 个文件与 `out/` 完全对应。首次打开仍需「访达中右键→打开」。

## 0.14.30 - 2026-11-14

### 优化：表格手柄默认隐藏，新增左上角「选中整张表」角手柄

- **背景**：0.14.28 引入的行列手柄始终铺在表格上方与左侧，阅读时干扰视线；且缺少类似其他编辑器「整表选中」的入口。
- **显隐规则**（`tableHandles.ts` + `global.css`）：手柄与角手柄默认 `visibility: hidden`，仅在三种情况下浮现——鼠标悬停在表格上、编辑光标落在表格内（`md-table-active`，由选区是否落在表格节点区间计算）、存在整行 / 整列 / 整表选区（`md-table-has-selection`）；光标离开后自动收起。`visibility` 不参与 CSS 过渡立即切换：窗口失焦时 Chromium 节流动画帧，过渡式显隐会停在起点导致永不隐藏。
- **角手柄**：左上角 16×16 角手柄（`md-table-corner`），点击构造首格到末格的 `CellSelection` 选中整张表，全部单元格高亮、角手柄变蓝；此时工具条只保留「删除整张表」，行列增删按钮禁用（整表选中时行列语义不明）。删除整张表的入口由「任意列手柄 + 工具条」迁移到角手柄。
- **测试**：E2E 新增 6 条断言——光标在表外时三类手柄默认隐藏、光标进入单元格后浮现、角手柄可点击、整表选中 12 格全高亮、整表选中时工具条只留「删除整张表」、删除后手柄一并收起；全套 **198/198**。表格手柄测试文档在表格后补了一段正文，用于验证光标在表外的隐藏态（真实鼠标点击才会移动选区，合成 `click()` 不行）。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；单测 61/61、菜单运行时 3/3、E2E **198/198**。
- 重打 `MarkdownNote-0.14.30-arm64.dmg`（166237003 字节 / 约 159 MB，Apple Silicon，ad-hoc 签名，未公证）；SHA-256 `d5a642df331cd1a862dc04297f457f1e623f3df658b79d11848fea93e08f0b14`。`hdiutil verify` 校验和有效、卷内三点布局齐全、`Info.plist` 版本 0.14.30、`lipo -archs` 为 arm64，`app.asar` 内 416 个文件与 `out/` 清单一致（抽查 CSS / JS 与 `out/` 逐字节一致且含 `md-table-corner` 代码）。首次打开仍需「访达中右键→打开」。

## 0.14.29 - 2026-11-14

### 修复：Finder「打开方式」启动时报「Cannot create BrowserWindow before app is ready」

- **现象**：右键 Markdown 文档 →「打开方式 → MarkdownNote」时弹 JavaScript 错误对话框。原因是 macOS 在 `app.whenReady()` 完成**之前**就派发 `open-file` 事件，`openFileInRenderer` 直接调 `createWindow()`，而 Electron 不允许在 ready 前创建窗口。
- **修法**：`window.ts` 维护 `pendingOpenFiles` 队列——`app.isReady()` 为 false 时把路径排队，`index.ts` 在就绪回调里 `createWindow()` 之后调用新增的 `flushPendingOpenFiles()` 依次打开；正常双击 dock / `second-instance` 的路径不受影响。
- **测试**：E2E 在 `require('../out/main/index.js')` 之后、`whenReady` resolve 之前同步合成 `open-file` 事件，真实复现「就绪前触发」时序：断言主进程不报错、排队文件在启动后自动打开为活动标签，断言后关闭标签还原现场。全套 **192/192**（新增 2 条）。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；单测 61/61、菜单运行时 3/3、E2E **192/192**。
- 重打 `MarkdownNote-0.14.29-arm64.dmg`（166282462 字节 / 约 159 MB，Apple Silicon，ad-hoc 签名，未公证）；SHA-256 `cb35eca22d2c9905fe039fa32b4633642c248d3097f411a7aaf7d9a3ba16cba5`。`hdiutil verify` 校验和有效、卷内三点布局齐全、`Info.plist` 版本 0.14.29、`lipo -archs` 为 arm64，`app.asar` 内 416 个文件与 `out/` 逐字节一致，包内确认含 `flushPendingOpenFiles` 排队修复。首次打开仍需「访达中右键→打开」。

## 0.14.28 - 2026-11-14

### 新增：表格行列手柄，选中整行 / 整列后直接增删

- **背景**：上一轮按使用者要求精简了原生段落菜单的整组「表格」子菜单，插入表格后就没有增删行列的界面入口了。
- **交互**：新增 `packages/editor/src/tableHandles.ts`，用 table 节点的 NodeView 包一层：表格上方每列一个列手柄、左侧每行一个行手柄；点手柄构造整行 / 整列的 `CellSelection`，选中单元格由预设表格插件的 `selectedCell` 装饰染成浅蓝，手柄变蓝并带六点抓取标记；表格上方浮出工具条——在左 / 上插入、在右 / 下插入、删除这一行 / 列、删除整张表。
- **实现要点**：
  - 手柄是 `contentDOM` 的兄弟节点，`ignoreMutation` 忽略它的变化，避免被当成表格内容被改动；
  - `cellBeforePos` 必须停在**单元格节点前**：单元格内还有一层 paragraph，多进一层会让 `$cell.node(-1)` 变成行节点，`CellSelection` 直接抛 `Not a table node`；
  - 命令统一走 `format` 链路：新增 `tableAddRowBefore` / `tableAddColBefore`（源码模式也支持在光标行 / 列前插入），删除仍用既有 `deleteTableRow` / `deleteTableColumn`（表头行删除会把首个数据行升级为新表头）；
  - 命令后把整格选区收回普通文本光标，否则用户接着打字会一次清空整行 / 整列单元格；表头行禁用「上方插入」，只剩一列 / 表头 + 一个数据行时禁用删除，避免产出非法表格；
  - 工具条挂在 `document.body` 用 fixed 定位，滚动 / 缩放时重算位置，不会被编辑区滚动容器裁掉。
- **诊断脚本**：`apps/desktop/test/table-handles-debug.cjs`（不进 `npm test`），逐步打印行列数、选中单元格数、工具条状态，并保存选中态截图到 `/tmp/md-note-shots/table-handles.png`。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；E2E 新增 20 条断言，全套 **189/189**（全屏 / 最小化 2 项按环境跳过）；单测 61/61、菜单运行时 3/3。
- 代码变更后重打 `MarkdownNote-0.14.28-arm64.dmg`（166229369 字节 / 约 159 MB，Apple Silicon，ad-hoc 签名，未公证）；SHA-256 `245c37443fe7c91d4c7c9dfaf875f7fdbed14a8c630d586e2b2fd73e2dfdb6a6`。`hdiutil verify` 校验和有效、卷内三点布局齐全、`Info.plist` 版本 0.14.28、`lipo -archs` 为 arm64，`app.asar` 内 416 个文件与 `out/` 逐字节一致，包内确认含 `md-table-handle` / `removeTable` / `tableAddRowBefore` 代码。首次打开仍需「访达中右键→打开」。

## 0.14.27 - 2026-11-14

### 修复：警告框插入后直接打字把语法标记写成正文

- **现象**：插入 `> [!NOTE]` 后光标停在标记前，直接输入得到 `77[!NOTE] 内容`——标记不再是引用块首行文本，装饰识别不到，警告框退化成一段带源码标记的普通文字。
- **修法**：`insertSnippet` 增加 `placeholder` 参数，插入后在**新片段区间内**查找占位文字并选中；源码模式对应新增 `insertAndSelect`。原生菜单与工具栏统一走 `FormatAction` 的 `insertCallout`，插入 `\n> [!KIND]\n> 内容\n` 并选中「内容」，用户一打字就替换占位，`[!NOTE]` 始终留在首行。
- **工具栏入口**：新增警告框按钮与 5 种类型下拉（NOTE / TIP / IMPORTANT / WARNING / CAUTION），与原生菜单一致；按钮增多后仍靠 `flex-wrap` 不溢出编辑区。

### 新增：大纲视图拖动标题重排章节

- 侧栏「大纲」面板与独立大纲窗口共用新增的 `OutlineList.tsx`：拖动标题条目，把该标题及其下所有子标题、正文整体搬到目标标题之前 / 之后；指针落在条目上半部为「之前」、下半部为「之后」，落在列表空白处为文末，落点用插入指示线标出。
- 纯函数 `moveOutlineSection`（`packages/shared/src/text.ts`）按「下一个层级不高于当前标题的行」切分章节，按行搬运文本，不改任何一行内容；目标落在自身章节内、拖到自己或下标越界时返回 `moved=false`。front matter、结尾换行与带子标题的整节搬运均有单测覆盖。
- 拖动前先 `flushEditor()` 同步回写、再按最新源码重新解析大纲（渲染用大纲来自 `useDeferredValue`，可能滞后于刚敲的内容），随后 `setActiveContent` + `setMarkdown`；源码模式额外压入撤销栈，只读模式拒绝并在状态栏给出原因。

### 修复：左下角分区线未对齐

- `.filetree-footer` 与 `.toolbar` 各自高度不同（约 34px / 39px），底边对齐导致两条 `border-top` 相差数像素。统一 `--bottom-bar-height: 39px` 的 `min-height`；底栏文字用 `.filetree-root-name` 包一层保留省略号，⋮ 按钮 `align-self: stretch` 让竖线贯通。E2E 断言两者 `rect.top` 差值 ≤1px（实测 0）。

### 精简：原生菜单

- 编辑菜单删「插入换行符」；macOS 自动追加的「自动填充 / 开始听写… / 表情与符号」不在菜单模板里，改在主进程入口用系统默认项开关（`NSDisabledDictationMenuItem` / `NSDisabledCharacterPaletteMenuItem` / `NSDisabledAutoFillMenuItem`）关闭，且必须在菜单构建之前写入。
- 显示菜单删「打字机模式」，并连实现一起清掉：状态、F9 快捷键、持久化字段、`centerCaret`、光标居中监听与相关样式。
- 段落菜单删除整组「表格」子菜单（插入 3×3、增删行列、删整表）。表格插入走工具栏 / 斜杠菜单；行列编辑命令本身保留在分发链路里，仍可由其它入口调用。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；单测新增 11 条章节搬运用例，共 **61/61**；菜单运行时 3/3；E2E 新增 13 条断言、移除 5 条随菜单删去的旧断言，共 **169/169**（全屏 / 最小化 2 项按环境跳过）。
- 斜杠菜单链接表单的键盘路径改用原生 setter + input 事件写入受控 input，消除焦点抖动导致的「地址已填入表单」偶发超时。
- 代码变更后重打 `MarkdownNote-0.14.27-arm64.dmg`（166250602 字节 / 约 159 MB，Apple Silicon，ad-hoc 签名，未公证）；SHA-256 `b855dfe0eaf8865f46a3f1c5653307b36c8a2bde8e00db0a736ac7baeab95c6d`。`hdiutil verify` 校验和有效、卷内三点布局齐全、`Info.plist` 版本 0.14.27、`lipo -archs` 为 arm64，`app.asar` 内 416 个文件与 `out/` 逐字节一致，包内确认含警告框、大纲拖动与菜单精简代码。首次打开仍需「访达中右键→打开」。

## 0.14.26 - 2026-11-14

### 修复：工具栏「代码」按钮点不动、段落下拉重复

- **现象**：工具栏 `<>` 是行内代码按钮，但预设的 `toggleInlineCodeCommand` 在**空选区时直接返回 false**——光标没选中文字时点击毫无反应，后续输入也不会变成代码；原生菜单「行内代码」同样受影响。
- **按钮调整**（按用户确认）：`<>` 改为「代码块」按钮（`codeBlock`），点击直接把当前段落转成可见代码块（`setBlockType` 在空选区也生效），末尾仍由 `trailing.ts` 自动补出可输入段落；源码模式走 `wrap` 插入一对代码围栏。
- **删重复项**：段落下拉只保留正文与标题 1~4，移除与工具栏 / 斜杠菜单 / 原生菜单重复的「引用」「代码块」。代码块仍可从斜杠菜单（`/代码块`）与原生菜单「代码工具」进入，引用仍可从工具栏与斜杠菜单进入。
- **行内代码修复**：入口只保留在原生菜单，改用 ProseMirror `toggleMark(inlineCode)`；空选区时切换 storedMark（与加粗/斜体一致），下一次输入即带代码样式，再点一次取消。

### 验证与出包

- `tsc --noEmit`、`npm run build` 通过；E2E 新增 5 条断言（代码入口唯一、段落下拉不重复、代码块按钮插入可见代码块且末尾补段落、原生菜单行内代码空选区可用），全套 **161/161 通过**；单测 50/50、菜单运行时 3/3。
- 代码变更后重打 `MarkdownNote-0.14.26-arm64.dmg`（159 MB / 166228671 字节）；`hdiutil verify` 校验和有效、ad-hoc 签名、arm64、版本 0.14.26，`app.asar` 内 416 个文件与 `out/` 逐字节一致。首次打开仍需右键→打开。

## 0.14.25 - 2026-11-14

### 修复：任务列表末尾连按两次回车变无序列表

- **现象**：待办列表最后一项回车产生空任务项，再回车只把 `checked` 清掉，留下一个空的无序列表项；想写正文还得先手动删掉它。
- **修法**：新增 `packages/editor/src/listItemExit.ts` 事务后置插件。任务列表里出现「同级有任务项、自身无勾选态、内容为空」的列表项时，把它从列表移除，光标落到列表后的空段落（列表只有一项时整表换成段落）。删除被聚焦的 `<li>` 会让 DOM 选区掉到 body，插件在下一轮 `update` 补一次 `view.focus()`。
- 普通无序列表不受影响：插件只在同级存在任务项时介入。诊断脚本 `apps/desktop/test/task-list-debug.cjs` 可打印每一步的块结构、源码与选区。

### 修复：底部工具栏与斜杠菜单功能不对齐

- **接线补齐**：上一轮改动把 `Toolbar` 接口改成 `onInsertLink(label, url)` / `onPickImage`，但 `App.tsx` 仍在传已删除的 `handleInsertImage`，链接表单与图片选择器都没接上，类型检查失败导致界面一直停在旧版。现已接通。
- **链接**：工具栏「链接」不再插 `[链接文字](url)` 占位，改为弹出「文本 + 地址」表单（复用斜杠菜单的 `slash-form-*` 样式，输入框带 `data-form` 标识，Enter 提交前判输入法组合态）；菜单「超链接」(Cmd/Ctrl+K) 复用同一个表单，工具栏被隐藏时先自动显示。
- **图片**：工具栏「图片」直接调起系统文件选择器（复制到文档同级 `img/` 并插入相对路径），不再插 `![图片](url)` 占位；原生菜单「插入图片占位」删除，「图像」子菜单合并为单项「插入图片…」，`MenuActions.InsertImage` 常量一并移除。
- **按钮对齐斜杠菜单**：有序列表从「更多」浮层平铺到工具栏；新增任务列表、表格（默认 3 行 × 3 列）、公式、分割线按钮；移除「更多」浮层；代码块归入「段落」下拉，工具栏只保留行内代码，消除重复入口。工具栏加 `flex-wrap`，窄窗口换行而不溢出。

### 测试稳定性

- 设置持久化的两条断言原来用固定 900/1200ms sleep 等防抖落盘，机器负载高时会读到旧值（两次完整 `npm test` 各出现一次不同的偶发失败）。改成轮询 `settings.json` 直到目标值出现；窗口 `setBounds` 在受限会话不生效时按环境限制跳过，不再硬判。

### 验证

- `tsc --noEmit`、`npm run build` 通过；E2E 新增 18 条断言（工具栏按钮齐全 / 不溢出 / 代码块归位、表格 3×3、公式、任务列表、有序列表、链接表单与真实链接、菜单复用表单、图片走文件选择器、取消后不插占位、任务列表两次回车写正文），全套 **157 项通过**。

### 本地打包（分发通道临时切换）

- **背景**：GitHub Actions 因账号计费阻断，三平台 Release 暂无法产出；本版本改为本机出包，产物 `apps/desktop/release/MarkdownNote-0.14.25-arm64.dmg`（159 MB / 166228465 字节，Apple Silicon）。
- **流程**：`npm run build` → `electron-builder --mac --arm64 --dir` 只出 `.app` → `scripts/make-dmg.sh 0.14.25 arm64` 组装安装窗口（ad-hoc 签名、HFS+ 可写镜像、应用/箭头/Applications 三点布局、卷图标）→ `hdiutil convert -format UDZO` 压缩。直出 dmg 在受限环境会因挂载卷上的 `.BC.T_*` 临时文件无法清理而失败。
- **校验**：`hdiutil verify` 校验和有效；卷内条目齐全；`codesign -dv` 为 `Signature=adhoc`、架构 `arm64`；`Info.plist` 版本 0.14.25；`app.asar` 内 main / preload / renderer 文件与 `out/` 逐字节一致（本轮修复确认进包）。
- **使用**：ad-hoc 签名未公证，首次打开需在访达中右键→打开。额度恢复前只推 `main`、不打 `v*` tag；额度恢复后恢复三平台 CI 分发，代码无需改动。

## 0.14.24 - 2026-11-14

### 修复：查找回车后「一大片内容」被高亮

- **根因**：`selectTextRange` 把「纯文本偏移」换算成文档位置时，在一个 `descendants` 遍历里累加偏移，但终点 `to` 会在后续每个文本节点里被重新赋值（`return false` 只阻止下钻，不阻止继续遍历兄弟节点），于是终点被推到后面的段落上，选区横跨好几个块——截图里就是「回车后糊一大片」。
- **修法**：抽出 `packages/editor/src/textPos.ts`（`collectTextSegments` / `textOffsetToPos`），先把整篇文本切成「文档位置 ↔ 纯文本偏移」的段落表，再按段查表换算；`selectTextRange`、替换、定位全部改用它。
- **高亮改为装饰**：新增 `packages/editor/src/search.ts`，用 `Decoration.inline` 给命中加 `.md-find-hit`（当前项 `.md-find-hit-active`），只覆盖匹配文字本身，不改文本、不进撤销栈；跳转时只放光标并滚到可见，**焦点留在查找框**（以前会跳到编辑器，导致继续输入跑到正文里）。

### 新增：查找栏支持替换（桌面式两行布局）

- 第一行：`查找 [输入框] 1/6 ↑ ↓ 替换 ×`；展开后第二行：`替换 [输入框] 替换 全部替换`。
- 回车 = 下一个、`Shift+Enter` = 上一个、`Esc` = 关闭；替换框里回车 = 替换当前。
- 替换后立刻按编辑器当前内容重算命中（不等 React 状态回写），避免高亮在防抖窗口里飘到隔壁文字；命中变少时当前项自动夹回范围内。
- 源码模式同样可用：按 Markdown 原文偏移走 textarea 选区 + 字符串替换。
- 关闭查找栏会清掉所有高亮。

### 验证

- E2E 新增 11 条断言：查找栏结构、只高亮匹配文字（不产生整段选区）、计数与高亮数一致、回车跳转且结果不消失、跳转后焦点仍在查找框、替换当前、全部替换、关闭后高亮清除、替换结果写回 Markdown、源码模式可查可替换。全套 **138 项通过**（2 项全屏/最小化因窗口无激活权跳过）。
- 诊断脚本 `apps/desktop/test/find-debug.cjs` 保留，可打印每步的命中数、命中文字、选区长度与命中处放大截图。

## 0.14.23 - 2026-11-14

### 修复：块级公式默认居中

- KaTeX 的 displayMode 给 `.katex-display` **和**它的子级 `.katex` 都加了 `text-align: center`，只改外层没用。现在两层一起改为左对齐，公式与正文、代码块共用同一条左边线（`global.css` 的 `[data-type='math_block']` 规则）。

### 修复：公式后面的行点不进去、无法接着写

- **原因**：`math_block` 的 schema 是 `content: 'text*' + atom: true`，`isTextblock` 为真，所以末尾补段落的判断（非 textblock / `spec.code`）把它当成「能写字的块」放过了；实际它由 NodeView 渲染成 `contentEditable=false` 的 KaTeX，光标进不去，后面也没有落点。
- **修法**：`trailing.ts` 的判断补上 `type.spec.atom === true`，块级公式与表格、代码块一视同仁。
- **同时修掉一个更早就存在的问题**：打开文件 / 切回所见即所得时，编辑器是用 defaultValue 直接建 state 的，**不产生事务**，`appendTransaction` 不会被调用——于是「以表格、代码块、公式结尾的文档」一打开就点不进下方。现在插件在 `view()` 里补一次 `queueMicrotask` 检查。
- 验证：诊断脚本 `apps/desktop/test/math-block-layout.cjs` 打印三种结尾（公式 / 代码块 / 表格）的块结构、公式对齐边界与「点公式下方输入后是否写在公式之后」；E2E 新增 3 条断言（左对齐且与正文同左边线 / 末尾补出可输入段落 / 点下方能继续写），全套 **128 项通过**。

## 0.14.22 - 2026-11-13

### 改进：表格行列网格改成「点行尾的 › 才展开」，悬停不再触发

- **反馈**：`/` 插入表格时鼠标很容易选不中格子。原因是网格跟着悬停走——从「表格」行滑向格子途中，指针稍微扫到旁边条目就触发「悬停其他条目 → 收回」，网格一闪就没，格子点不中。
- **改为**：
  - 悬停条目**不做任何事**（不再展开、也不再收回），网格不会跟着指针闪；
  - 点行尾的 `›` 展开行列网格，再点一次收起；点这一行的其它位置只保证展开，不会误插 3×3；
  - 网格水平方向改为按**整个菜单的右边缘**定位（此前贴着条目放会压在右边那一列条目上），垂直方向仍与点击的那一行对齐；
  - `›` 的可点区域加大（右侧留 9px 内边距）并加悬停高亮，不用像素级对准；
  - 键盘路径不变：`/格` 过滤 → Enter 展开 → ↑↓←→ 调行列 → Enter 插入 → Esc 先收回网格。
- 验证：诊断脚本 `apps/desktop/test/slash-sub-debug.cjs`（原 `slash-hover-debug.cjs` 已重写）逐步打印「悬停不展开 → 点箭头展开 → 悬停 2×5 格子 → 点击插入 2 行 × 5 列 → 再点收起」；E2E 改为 5 条点击语义断言（悬停不展开 / 点箭头展开 / 网格与菜单不重叠 / 悬停其他条目保持展开 / 再点收起），全套 **124 项通过**。

## 0.14.21 - 2026-11-13

### 打包：构建前清空 `out/`，安装包不再被历史产物撑大

- **现象**：`apps/desktop/out` 涨到 415M，`app.asar` 517M、dmg 271M。原因是渲染层的 `build.emptyOutDir` 为关闭状态（本机沙箱里 vite 内部的 rmSync 曾被打断），每次构建都留下上一版带 hash 的 `index-<hash>.js`，一个都没被删——实测堆了 2336 个文件。
- **修复**：新增 `apps/desktop/scripts/clean-out.cjs`，`build` / `dist` 脚本先跑它再构建；清理失败只告警不中断（`index.html` 始终指向新产物）。
- 结果：`out/` 415M → 21M，`app.asar` 517M → 129M，dmg 271M → **159M**。

### 修复：编辑行内公式后段落被切成两段、空格变成 `&#x20;`

- **现象**：`行内 $a^2$ 公式` 把公式改成 `$x+1$` 并提交后，Markdown 源码变成
  `行内 $x+1$` + 空行 + `&#x20;公式`，再切回所见即所得就真的成了两段。
- **根因**：行内公式的回车提交分支**只调了 `preventDefault()`，没有 `stopPropagation()`**。事件因此继续冒泡到编辑器的键位链，基础键位表的 `Enter → splitBlock` 在同一位置把段落切开；`preventDefault()` 只对**可取消**的事件生效，而合成事件（自动化、部分输入法路径）一律 `cancelable=false`，所以这个 bug 时隐时现。
  - 清空公式后按退格/删除的提交分支有同样的漏洞，会让这笔按键继续交给编辑器去删公式前后的正文。
  - `stopEvent()` 原来只在编辑态返回 `true`，而 `commit()` 已经把 `editing` 置回 `false`，所以对「提交之后仍在传播的这次按键」失去保护。
- **修复**（`packages/editor/src/mathView.ts`）：
  - 回车、退格/删除两个提交分支都补上 `stopPropagation()`；
  - `stopEvent()` 改为**键盘事件无条件吞掉**（其余事件仍按编辑态判断），彻底断掉「公式里的按键被编辑器再处理一次」这条路。
- 验证：新增诊断脚本 `apps/desktop/test/math-inline-repro.cjs`，覆盖合成回车 / 真实回车 / 失焦提交 / 段首紧邻文字 / 空公式退格删除 五条路径，全部要求「顶层块数量不变 + 公式与正文仍同段」；E2E 补一条「行内公式提交不切开段落」断言（原来只查 `$n+1$` 是否出现，段落被切开也照样通过）。

## 0.14.20 - 2026-11-13

### 新增：公式编辑框底部工具条

- 块级公式进入编辑后，文本框下方多一条工具条：左侧「？查看帮助文档」直接打开公式语法文档（https://katex.org/ ，走系统浏览器，复用 `shell:open-external` 白名单通道），右侧「确定（⌘ / Ctrl + Enter）」可点击提交。
- 平台文案自适应：macOS 显示 `⌘`，其他平台显示 `Ctrl`；行内公式空间不足，不加这条工具条。

### 修复：斜杠菜单的表格行列网格「跑到菜单外面」且点不中格子

- **原因**：0.14.18 为了不遮挡插入区的第二列，把网格挪到了**整个菜单的右外侧**。结果指针从「表格」行移向网格时要先跨过右边那一列（图片等条目），途中触发「悬停其他条目 → 收回网格」，网格一闪就没，格子也就点不中。
- **修复**：改回**贴着当前条目右侧展开**（标准子菜单行为），指针从这一行直接往右滑进网格即可；右侧空间不足时翻到菜单左侧。
- 验证：诊断脚本用**真实鼠标**移动（悬停行 → 移入格子 → 点击）插入 5 列 2 行表格成功；E2E 断言网格与菜单不重叠、悬停其他条目会收回。

## 0.14.19 - 2026-11-13

### 修复：公式插入后只有一个选中框、根本改不了

- **根因**：公式插件把 `math_inline` / `math_block` 定义成 **atom** 节点，只负责用 KaTeX 渲染一遍，既没有编辑界面也不能把光标放进节点内部。点一下只会拿到 NodeSelection——屏幕上就是那个蓝色「框框」，公式无法修改。
- **新增 `packages/editor/src/mathView.ts`（公式节点视图）**：
  - 平时只显示 KaTeX 渲染结果，悬停淡底色提示可点；
  - 单击预览立即换成文本框，里面是**原始 TeX 且自动全选**，可以直接改写；
  - 提交时机：失焦、`⌘/Ctrl + Enter`、行内公式回车；`Esc` 放弃修改并把光标落到公式后面；
  - TeX 清空后提交即删除该公式（块级删完会自动补空段落，文档不会变空）；
  - 提交后光标落在公式之后，**不残留节点选区**，继续输入不会覆盖公式；
  - 数据落点按插件约定：行内公式写节点文本（`toMarkdown` 取 textContent），块级公式写 `attrs.value`；
  - 从斜杠菜单插入公式时**自动进入编辑态**（`requestMathAutoEdit`），插完即可敲 TeX。
- **顺带修掉一个会丢改动的问题**：编辑器内容回写标签状态走变更监听，带 200ms 防抖；而切换源码/渲染模式、切换标签、关闭标签都会卸载编辑器，**防抖中的那次回写会被取消**，刚改的内容只存在编辑器里、没进标签状态（切到源码模式看到的是旧内容，保存也会写旧的）。新增 `EditorInstance.flushMarkdown()` 同步序列化当前文档，并在切模式、切标签、关标签、保存、另存为、全部保存前先 flush。
- 验证：`tsc --noEmit` 零错误、`npm run build` 通过、单测与菜单校验通过；E2E 新增 7 项真实 GUI 断言（KaTeX 渲染且无描边 / 点击进入编辑并带出 TeX / 提交后重渲染无残留框 / 块级写回 Markdown / 行内可编辑并写回 / 插入后自动进入编辑 / 输入内容保存），全套 **121 项通过**。调试脚本 `test/math-edit-debug.cjs` 保留。

### 打包：安装窗口改成标准布局

- 新增 `scripts/make-dmg.sh`（一条命令出安装包）与 `scripts/make-dmg-background.py`（生成箭头图）。
- 窗口布局：应用在左（140,140）、中间箭头（270,140）、Applications 在右（400,140），窗口 540×320、图标 96px、不自动排列；隐藏项（.fseventsd / .Trashes / .DS_Store）在 `.DS_Store` 里被推到窗口外，打开时不会出现在窗口里。
- 实现方式：本机 Finder 自动化权限被拒（AppleScript `-10004`），改用 electron-builder 自带 vendor 的 `ds_store` 纯 Python 实现直接生成 `.DS_Store`；镜像先挂到 `/Volumes/MarkdownNote` 再写布局（背景 alias 需要该路径）。
- 注：新版 Finder 不再显示 `.DS_Store` 里的窗口背景图（alias / bookmark 两种引用都验证无效）。中间箭头改为「文件名是一个空格的文件 + `sips -i` 写入自定义图标 + `SetFile -a C`」，并把 `showIconPreview` 关掉——这样只显示箭头本身，没有缩略图的白色底板，也没有文件名标签。
- 卷图标：镜像里放 `.VolumeIcon.icns`（复用应用图标）并用 `SetFile -a C` 标记自定义图标位，替换系统默认的灰色磁盘镜像图标。

## 0.14.18 - 2026-11-11

### 修复：斜杠菜单的表格行列网格要「点箭头」才出现，悬停没反应

- **现象**：鼠标移到斜杠菜单的「表格」条目上，右侧没有出现行列网格，必须点一下才展开。
- **根因**：悬停其实已经调用了展开逻辑，但定位锚点查的是 `[data-slash-id="table"]`，而菜单行只渲染了 `data-slash-index`——选择器永远命中不到，退回「第一条 `data-slash-index`」，网格被摆到菜单左上角、正好压住光标所在的那一行。鼠标稍有移动就又"悬停到别的条目"把它收回，观感就是悬停无效、只有点击才行。
- **修复**（`packages/editor/src/slash.ts`）：
  - 菜单行补 `data-slash-id`，并记住鼠标**实际悬停到的那一行**作为锚点，网格垂直对齐该行；
  - 水平位置改按**整个菜单**的右边缘计算（右侧放不下则翻到菜单左侧）——插入区是两列布局，贴着条目放会盖住右边那一列，导致「图片」等条目点不到；
  - 鼠标移出菜单 / 移出网格时自动收回（从菜单移进网格本身不算离开，120ms 判定）；
  - 行点击不再直接插入 3×3（悬停时网格已展开），插入统一走「点网格单元格」或键盘 Enter，避免误插。
- 验证：`tsc --noEmit` 零错误、`npm run build` 通过、单测与菜单静态校验通过；E2E 新增 3 项真实鼠标断言（悬停即展开 / 网格与菜单矩形不重叠 / 悬停其他条目后收回），全套 **112 项通过**。调试脚本 `test/slash-hover-debug.cjs` 保留，可打印悬停前后的几何与事件序列。

## 0.14.17 - 2026-11-11

### 修复：列表项开头按退格会并进上一行，删不回文档最前面

- **现象**：光标停在列表项开头按退格，本项文字被并到上一项后面（光标"跳到上一行"），列表在文档开头时更是删不动、也没法在最前面写新内容。
- **根因**：退格走的是 ProseMirror 基础键位表的 `joinTextblockBackward`，它对列表项的处理就是"与上一项合并"，没有"去掉编号"这一步。
- **修复**：新增 `packages/editor/src/listBackspace.ts`，注册 `Backspace` 键位（`$shortcut`，`priority: 80` 高于基础键位表的 50，才能抢在 `joinTextblockBackward` 之前）：
  - 列表项开头按退格 → 本项内容原地变成普通段落、编号消失；其余项**保持原编号续号**（有序列表靠 `order` 属性，例如剩下的从 `3.` 继续，序列化成 Markdown 也是 `3.`）；
  - **连续按**退格 → 光标停在刚摘出的段落开头时，继续把上方列表的最后一项拆成段落，一路往上直到列表散完，退到文档最前面即可直接输入新内容；
  - 连续退格用插件状态（`MDNOTE_LIST_UNLIST_PENDING`）记一次，打字/移光标后自动失效，所以用户自己写在列表下面的普通段落，退格仍是默认的"并入上一项"，不影响常规编辑；
  - 嵌套列表不直接拆（段落会落进 `list_item` 内部导致结构非法），先降级缩进，到顶层后再按一次才去掉编号；
  - 顺带修掉单项空列表退格后留下两个空段落（序列化成 `<br />`）的问题。
- 验证：`tsc --noEmit` 零错误、`npm run build` 通过、单测与菜单静态校验通过；E2E 新增 4 项真实 GUI 断言（第 2 项退格变段落且不并入上一项 / 剩余项续号 3 / 第 1 项退格后最前面可输入 / 空列表退格不留多余空段落），全套 **109 项通过**。调试脚本 `test/list-backspace-debug.cjs` 保留，可复现各分支的 DOM 结构变化。

## 0.14.16 - 2026-11-11

### 修复：文档末尾的代码块下方同样无法输入

- **根因**：0.14.15 的末尾段落保障只判断「末尾节点是不是 textblock」，而代码块恰好是 textblock（内部能放光标），于是被跳过。但代码块是封闭块：Enter 只会在代码里换行，点它下方没有落点，插入代码块之后就没地方接着写正文。
- **修复**：`packages/editor/src/trailing.ts` 的判定改为「非 textblock **或** `type.spec.code === true`」——后者正是代码块的语义标记（斜杠菜单判断「不在代码块里」用的也是同一判据）。末尾是表格、分割线、公式块、代码块时都补一个空段落；标题、正文、引用、列表不补。
- 验证：`tsc --noEmit` 零错误、`npm run build` 通过、单测与菜单静态校验通过；E2E 新增 3 项真实 GUI 断言（载入以代码块结尾的文档后自动补出可输入段落 / 点击代码块下方输入的文字落在段落里且没进代码块 / 用菜单「代码块」把末尾段落转换后仍补出可输入段落）。

## 0.14.15 - 2026-11-10

### 修复：文档末尾的表格无法删除、表格下方无法点进去输入

- **根因**：表格（以及分割线等块级节点）成为文档最后一个节点时，ProseMirror 在它后面没有任何合法的文本位置。点击表格下方空白放不进光标，也无法用 Backspace 选中并删除整张表；`insertSnippet` 在空段落处插入表格会直接 `replaceWith` 替换掉那个空段落，让问题必然出现。
- **末尾可输入段落**：新增编辑器插件 `packages/editor/src/trailing.ts`，在每次文档变更后检查末尾节点，若它不是可直接输入的 textblock，就追加一个空段落作为光标落点。表格下方因此有真实的可点击区域，点一下即可输入；末尾是标题、正文、代码块时不会多补空行。
- **删除整个表格**：新增 `tableDelete` 动作（WYSIWYG 走 `deleteTable` 删除整表节点并设置光标，源码模式走 `deleteTableBlock` 删除构成表格的连续行），并在原生菜单「表格」子菜单加入「删除整个表格」（仅光标位于表格内时可用）。`deleteTableRow` 里原有的「只有表头时删整表」分支改为复用 `deleteTable`。
- **避免误标脏**：末尾空段落序列化成 Markdown 后只影响尾部换行。`useTabs.handleChange` 现在对「仅尾随空白不同」的回调只更新内容、不置 dirty，避免打开以表格结尾的文档就被自动保存改写文件。
- 验证：`tsc --noEmit` 零错误、`npm run build` 通过、单测 50/50（新增源码模式删除整表 4 项）、菜单静态校验通过、E2E 新增 5 项真实 GUI 断言（末尾段落存在 / 点击可输入 / 菜单置灰 / 整表删除 / 删除后正文保留）。

## 0.14.14 - 2026-11-09

### 修复：斜杠菜单交互两处

- **回车插入「最近使用」类别**：斜杠菜单打开（未输入过滤词）时，默认高亮项一直是列表首项「正文」，导致回车插入的是正文而非最近用的类别（如代码块），必须鼠标点。修复：`sync` 在无过滤态把默认 `activeIndex` 设为「最近使用」第一项索引，回车即插入最近类别；输入过滤词后仍回到列表首项（`packages/editor/src/slash.ts`）。
- **表格尺寸网格点击即可插入**：此前在表格二级网格里点选尺寸（尤其是右下角的大尺寸）经常点不中、只能按回车确认。根因有二：①每帧 `mouseover` 用 `innerHTML` 整体重建 8×6 网格，重建后光标下的元素被替换、高亮滞后且点击目标丢失；②单元格间 2.5px 缝隙被点中时 `event.target` 是网格容器而非格子，`closest('[data-sub-r]')` 取不到格子，点击被吞。修复：网格**只构建一次**，悬停只切换高亮 class（新增 `highlightSub`），点击对「缝隙命中」回退到最近一次悬停的行列，右下角一击即插入；格子放大到 16px、缝隙缩到 3px，更好点中（`slash.ts` + `global.css`）。
- 清理：修掉 `link.ts` 一处既有的未使用变量（`mousedown` 回调的 `view`），`tsc --noEmit` 恢复零错误。

## 0.14.13 - 2026-11-09

### 修复：⌘/Ctrl + 点击链接后残留高亮框

- macOS 上按住 ⌘ 点击链接打开后，链接整段会残留一圈蓝色描边框、文字被选中（`ProseMirror-selectednode` 的 NodeSelection 描边 + 文字选区）。原因是拦截时机太晚：`click` 事件才 `preventDefault`，修饰键点击的默认行为在 `mousedown` 阶段就已经让 ProseMirror 建出 NodeSelection。
- 修复：拦截提前到 `mousedown`——确认是修饰键 + 链接 + http/https 后立即 `preventDefault` 并打开，选区与描边框不再产生（`packages/editor/src/link.ts`）。
- 新增截图诊断脚本 `test/shot-link-debug.cjs`（源码模式写链接 → 切 WYSIWYG → ⌘+点击 → 打印选区/描边元素 + 截图），修复前后对比验证框消失。

## 0.14.12 - 2026-11-09

### 新增：编辑器内打开链接（⌘/Ctrl + 点击）

- 此前编辑器里的链接只是普通文字，点击毫无反应（主进程虽有 `setWindowOpenHandler` 兜底，但 WYSIWYG 里点击链接不会触发导航）。现在 **⌘（Windows：Ctrl）+ 点击**链接用系统默认浏览器打开——普通单击保留光标定位语义（点了把光标放进去改文字），与常见编辑器习惯一致。
- 悬停链接出现操作提示（「⌘ 点击打开链接」/「Ctrl+点击打开链接」，不覆盖 Markdown 自带 title），hover 光标变 pointer、显示下划线。
- 安全：新通道 `shell:open-external`，主进程 handler 只放行 **http/https**（渲染内容可被任意文档注入，任意协议不允许执行）；编辑器插件侧同样先过滤非 http 开头的地址。
- **重大排障**：本地 electron-builder 打包会**改写 `apps/desktop/package.json`**——剥掉全部 `scripts` 与 `devDependencies`，只留生产依赖（0.14.11 打包后工作区即被改写，`npm run build` / `npm test` 直接失效）。打包后必须 `git checkout -- apps/desktop/package.json` 恢复再继续，已记入 AGENTS 决策表 53。
- 测试：E2E 扩到 97 项（普通单击不打开、悬停 title 提示、⌘+点击打开——主进程侧替换 `shell.openExternal` 收集调用；链接目标按文本精确匹配，行内片段插入会拆/并段落，不能假设 DOM 顺序与插入顺序一致）。

## 0.14.11 - 2026-11-08

### 优化：斜杠菜单「链接」二级表单 +「图片」打开文件选择器

- **链接 → 语雀式二级表单**：链接条目带 › 箭头，点击 / Enter 展开二级面板——「文本」与「链接地址」两个输入框 + 「确定」按钮（地址为空时禁用）。确认后删掉「/过滤词」并插入 `[文本](地址)`；文本留空时用地址充当；地址含空格或括号时自动用尖括号包裹保证 Markdown 解析不断开。表单内 Enter 确认、Esc 收回（IME 组合态放行）；表单展开期间编辑器失焦不再视为关闭信号，点击面板外一律整体收起。
- **图片 → 打开系统文件选择器**：图片条目（提示语改「本地文件」）确认后经实例回调 `onPickImage` 交还渲染层走既有 `image:choose` 通道——弹系统对话框选图、复制到文档同级 `img/` 目录、插入相对路径引用（未保存文档会先引导落盘）。不再插入 `![图片](url)` 占位语法。
- **链路接线**：`SlashMenuOptions` 新增 `pickImage`，`CreateEditorOptions` 新增 `onPickImage`，`MarkdownEditor` 组件以 ref 转发避免闭包过期。
- 测试：E2E 断言扩到 94 项（链接表单鼠标路径 / 键盘路径——Enter 展开焦点落「文本」框、Tab 切地址框、Enter 确认；「最近使用」验证改用新文档——表格插入会把首个段落吞进单元格，单元格内「/」前一字符是数字按设计不触发）；`shot-slash.cjs` 新增链接表单截图。

## 0.14.10 - 2026-11-08

### 修复：任务列表与无序列表视觉相同

根因：项目未启用 Milkdown 的 Vue 列表组件，任务项的 `checked` 属性只落到 `li` 的 `data-checked` 上——页面既不画复选框、也无法勾选，任务列表看起来和无序列表一模一样。

- **复选框视觉**：CSS 依据 `li[data-item-type="task"]` / `[data-checked]` 自绘——未完成是空心方框，已完成是主题色实底 + 白色对勾，正文置灰加删除线（只作用于自身段落，不影响嵌套子列表）。
- **点击勾选**：新增 `packages/editor/src/task.ts` 插件，点击左侧方框区域切换完成状态，点正文照常定位光标。
- **回车语义**：任务条目里按 Enter 产生**未勾选**的新条目（此前会原样复制勾选态）；空条目按 Enter 清掉勾选属性变回普通列表项（与常见编辑器的「退出任务列表」一致）。
- **切换语义**：「任务列表」改为开关——普通项变任务项、任务项变回普通项；「无序 / 有序列表」对任务项先清勾选属性再切换（此前对已有列表项是空操作，点了没反应）。
- **E2E 修复**：「新窗口恢复偏好」用例把主窗口 zoomPercent 设为 125 后从未恢复，而 `getBoundingClientRect` 是 CSS 像素、`sendInputEvent` 是 DIP 坐标，缩放残留让后续窄目标坐标注入（任务方框）错位 25%——用例结束现恢复 100%。
- 测试：E2E 90 → 93（任务项渲染区分、方框点击勾选、落盘 `- [ ]` / `- [x]` 序列化），新增 `test/shot-task.cjs` 截图脚本。

## 0.14.9 - 2026-11-08

### 优化：斜杠菜单紧凑化 + 表格二级行列网格

- **面板紧凑一档**：宽度 348 → 272px，格式网格改 7 列（13 项 7+6 两行无孤行），图标、胶囊、间距、圆角全面缩小，视觉更轻。
- **表格二级行列网格（语雀式）**：表格条目带 › 箭头，悬停 / 点击 / Enter 展开二级面板——8 列 × 6 行格子悬扫选区，底部实时显示「N 行 × M 列」，点击格子或 Enter 按选中行列插入（上限 10 列 × 20 行，默认 3×3）。
  - 键盘：Enter 展开后 ↑↓ 调行数、←→ 调列数、Enter 确认、Esc 先收回网格再关菜单。
  - 命令层：`format('insertTable', '列数x行数')` 支持动态行列，`instance.ts` 新增 `buildTableSnippet(cols, rows)`。
- 修复测试基建：`sendInputEvent` 方向键的 keyCode 必须用 Chromium 键名（`Down` / `Up` / `Left` / `Right`），`ArrowDown` 会被静默忽略——E2E 此前从未注入过方向键，本次首次踩到。
- 测试：E2E 88 → 90（二级网格默认 3×3、方向键调到 4×4 后插入、点击格子按 2×5 插入）；`test/shot-slash.cjs` 截图脚本同步更新（新增二级网格两张截图）。

## 0.14.8 - 2026-11-08

### 修复：斜杠菜单透明穿透 + 按语雀风格重做视觉

- **致命样式缺陷**：主题 CSS 变量经 React style 注入在 `.app` 元素上，而菜单面板挂在 `body` 下，
  `var(--bg-panel)` 等全部解析失败 → 面板透明底、正文文字穿透混在菜单里。现在面板挂到 `.app` 下，
  并给所有变量补了浅色兜底值，任何挂载位置都不会再透明
- 视觉对齐语雀做法：不透明面板遮住原文；「最近使用」浅底胶囊 + 区块分隔线；插入区改两列、
  图标带圆角方块底座（选中/悬停变强调色）；格式网格 7 列（13 项 = 7+6 两行，不出孤行）；
  面板固定 348px 宽、大圆角 + 双层阴影
- 新增 `test/shot-slash.cjs` 截图脚本（浅色默认态 / 过滤态 / 最近使用 / 深色主题四张），
  界面调整先截后改；E2E 87 项断言全部保留并通过

## 0.14.7 - 2026-11-08

### 新功能：斜杠快速插入菜单（输入「/」弹出）

- 在段落/标题里输入「/」弹出浮层菜单：**最近使用**（胶囊，localStorage 记最近 3 项）、
  **格式网格**（正文 / 标题 1~6 / 无序·有序·任务列表 / 引用 / 代码块 / 分割线）、
  **插入列表**（表格 / 图片 / 链接 / 公式，带说明文字）
- 继续输入可过滤：匹配中文名或拼音缩写别名（如 `bg` → 表格、`tp` → 图片）；↑↓ 选择、Enter 确认、Esc 关闭
- 确认时先删掉「/过滤词」再套用动作，**统一走 format()**（与工具栏 / 原生菜单同一条命令链路），撤销历史等行为一致
- 触发规则保守：光标须在文本块内、无选区、不在代码块/行内代码里，且「/」前一个字符不能是
  字母数字、冒号或斜杠——输入网址（https://）、路径（a/b）不误弹
- 面板 fixed 定位挂 body，跟随光标、越界收拢/上翻；编辑器内滚动时跟随；mousedown 阻止默认避免抢焦点
- 实现位置：`packages/editor/src/slash.ts`（自包含 ProseMirror 插件），实例经 `formatRef` 延迟接线 format
- E2E 82 → 87：菜单条目齐全、过滤后点击插入、Enter 确认插入表格、最近使用记录、Esc 关闭

## 0.14.6 - 2026-11-08

### 全功能复查：搜索、导出、重命名、单实例等 11 处缺陷修复

**搜索**
- **缩进行跳转错位**：结果里的列号是「去掉缩进后的展示列」，源码模式却按它去定位原文，
  列表项、引用、缩进段落会偏到缩进之前。现在匹配同时带 `column`（展示）与 `rawColumn`（原始），
  源码模式用 `rawColumn`，WYSIWYG 也改为按行号估算后挑最接近的片段
  （原先 `indexOf` 永远跳第一个同名片段）。
- **旧结果盖新结果**：快速改关键词时，先发出的请求可能后返回并覆盖新结果。加了请求序号，过期回包直接丢弃。
- **扩展名不一致**：文件树认 `.md / .markdown / .txt`，搜索只认 `.md`，导致「树里有、搜不到」。现在统一。
- **正则不支持 Unicode 属性**：`\p{Script=Han}` 这类写法会被判「正则表达式无效」（缺 `u` 标志）。
  现在优先带 `u` 编译，失败再退回不带 `u`。

**重命名**
- 未落盘的未命名文档也能改名，但原生菜单与文件树 ⋮ 菜单仍按「有无磁盘路径」置灰。
  现在两项都可点（文案改为「重命名当前文档…」）。
- 新建文件时输入名以点或空格结尾会产生 `报告..md`，已清理。

**导出**
- **导出的 HTML/Word 图片全裂**：Markdown 里是 `img/xxx.png` 相对路径，导出文件挪到别处就失效。
  现在导出时把能读到的本地图片内联为 data URI（单图 8MB、总量 30MB 上限，读不到或超限保留原样），
  导出文件自包含。
- 导出的 HTML/PDF 标题会带 `.md` 后缀，已去掉。
- 导出失败只在控制台留一行日志，界面无反馈（PDF 打印链路可能整体失败）；现在状态栏提示原因。

**其他**
- **单实例**：`second-instance` 事件没配合 `requestSingleInstanceLock`，属于死代码——
  再启动一次应用会另起一个进程，双击 `.md` 也无法交给已有窗口。现在加锁：
  第二次启动会把窗口提到前台，并把命令行里的文件交给已有窗口打开。
- 粘贴多张图片只会插入第一张，现在全部保存并插入。
- 文件树在 Windows 上新建目录节点的名称取错（只按 `/` 拆路径），会显示整条路径，已修。

## 0.14.5 - 2026-11-08

### 搜索结果列表细节打磨

- **长行预览以省略号截断**：预览行补上 `white-space: nowrap`（text-overflow 生效的前提），
  表格行、长段落在面板边缘不再被硬剪断，统一以 `…` 收尾。
- **文件组之间加发丝分隔线**，组标题上方留出呼吸空间，多文件结果一眼可分。
- **命中高亮更醒目**：`AI` 这类关键词加粗、圆角加大、左右留 2px，浅色/深色主题下都更容易扫到。
- **行号对齐**：固定宽度 + 等宽数字（`tabular-nums`），与正文基线对齐。
- 新增 `test/shot.cjs` 界面截图脚本（`node test/run-e2e.cjs shot.cjs`）：
  自动打开目录、搜索、切换主题并输出四张窗口截图，供视觉调整对照，不参与 `npm test`。

## 0.14.4 - 2026-11-08

### 侧栏搜索栏视觉重做（下划线式）

- 参照系统查找条的样式把侧栏搜索从「边框输入框 + 描边开关芯片」改为**下划线式**：
  - 左侧 `←` 返回按钮（点击或 Esc 关闭搜索，不再用右上角 ✕）；
  - 输入框去边框、透底，占位文字「查找」，整行共用一条底部下划线；
  - 聚焦时下划线变为主题色并加粗一层（`box-shadow`），失焦回到分隔线灰；
  - `Aa` / `「」` / `(.*)` 三个开关改为纯文字按钮：灰色待用、主题色加粗表示开启，
    不再有描边芯片感；全单词图标从 `|“|` 换成更直观的 `「」`。
- 功能与快捷键不变：300ms 防抖自动搜索、结果按文件分组、点击跳转。

## 0.14.3 - 2026-11-08

### 修复：重命名失败

- **输入法拼字时按 Enter 被当成确认**：中文输入法用 Enter 上屏候选词，`keydown` 同样带 `Enter`，
  原先会拿还没上屏的拼音直接提交（名字改出半截或看似没生效）。现在命名对话框、快速打开、
  查找栏的 Enter 都先判断组合状态（`renderer/ime.ts`），拼字中的回车只上屏、不提交。
- **改名后文件树仍显示旧文件名**：改名成功没有触发文件树刷新，树里挂着旧条目，
  看起来像没改成功、点开也打不开。现在改名成功会刷新文件树，且刷新会重读所有已展开目录。
- **失败时没有任何提示**：`renameFile` 的失败结果被丢掉了。现在失败会在状态栏提示原因
  （如「同名文件已存在：xxx.md」），对话框保持打开可直接改名重试。
- **同名文件会被静默覆盖**：`fs.rename` 在多数平台是覆盖语义，改名到已存在的名字会顶掉目标文件。
  现在改名到已存在的名字直接报错；大小写改名（`a.md` → `A.md`）在大小写不敏感的文件系统上仍然放行。
- **重命名不再强制「另存为」**：未落盘的未命名标签双击改名只改标签名（保存时作为默认文件名），
  不再中途弹出系统保存对话框打断操作。
- **未保存改动不再丢**：改名后会把内存里的未保存内容补写到新路径；原逻辑直接把 dirty 清掉，
  之后的自动保存不会再写，未保存的编辑就静默丢了。
- 改名目标带非文本后缀时保留原扩展名（`报告.v2` → `报告.v2.md`），并拒绝 Windows 保留字符与结尾点/空格。

## 0.14.2 - 2026-11-08

### 搜索栏同行布局、新建文件即命名、重命名能力补全

- **侧栏搜索**：`区分大小写 / 全单词 / 正则` 三个开关移到搜索输入框**右侧同一行**，
  不再单独占一行；命中统计改为输入框下方的细字提示（仅有内容时出现）。
- **新建文件先命名**：文件树 ⋮ 菜单的「新建文件」先弹出命名对话框（预填 `未命名.md` 并全选），
  确认后才在目录里创建并打开；`createFile` 主进程通道支持指定文件名（自动补 `.md`、非法字符清理、重名自动加序号）。
- **重命名补全**：
  - 文件树 ⋮ 菜单新增「重命名当前文件…」（无路径时置灰）；
  - 标签栏**双击标签**即可重命名（双击非活动标签会先切过去）；
  - 重命名时未写扩展名沿用原扩展名（`纪要` → `纪要.md`），不再产生无后缀文件；
  - 「重新命名…」作用于未保存的未命名标签时，改为提示并打开「另存为」。

## 0.14.1 - 2026-11-08

### 修复：底部工具栏不再覆盖编辑内容

- 工具栏原先以 `position: absolute` 浮动在编辑区底部居中，滚动时正文从其下方穿过，
  影响阅读与编辑。
- 改为占位布局：编辑区变为纵向 flex（查找栏 / 内容滚动区 / 工具栏），
  工具栏固定在编辑区底部独立成行，内容永远不会与其重叠；
  查找/替换栏同步改为顶部固定行（去掉 sticky 悬浮）。
- 新增 E2E 断言「工具栏不与编辑内容区重叠」，防止回归。

## 0.14.0 - 2026-11-08

### 侧栏操作菜单、文件夹搜索与交互简化

#### 1. 去掉 YAML Front Matter 菜单项

- 段落菜单不再提供「YAML Front Matter」插入项（用法有限、易误触）；
  编辑器与源码模式仍支持手写 `---` 头并正常解析/渲染。

#### 2. 主题一键切换

- 标签栏的主题按钮从「下拉三选」改为**单击直接切换**浅色/深色；
- 悬停提示按当前状态显示「切换到深色/浅色主题」。

#### 3. 文件树底部 ⋮ 操作菜单

- 打开目录后，底部条右侧出现 ⋮ 按钮，弹出菜单包含：
  新建文件 / 搜索 / 在 Finder 中显示（Windows：在资源管理器中显示）/ 打开文件夹… / 刷新；
- 「新建文件」在当前目录创建 `未命名.md`（重名自动追加序号）并打开；
- 「搜索」直接打开侧栏搜索面板；「刷新」重新读取目录（保留展开状态）。

#### 4. 侧栏搜索

- 文件 / 大纲 tab 行右侧新增搜索图标，点开搜索面板；
- 在**当前打开的文件夹**内递归搜索所有 Markdown 文件内容（主进程执行，
  跳过 node_modules / .git / 隐藏目录 / 图片目录，单文件 2MB 上限）；
- 支持三个开关：区分大小写（Aa）、查找整个单词（|“|）、正则表达式（.*）；
- 输入防抖 300ms 自动搜索，结果按文件分组、命中片段高亮；
- 点击匹配行打开对应文件并跳转到该行（源码模式定位光标，所见即所得模式选中文本）；
- 结果有上限保护（50 个文件 / 每文件 20 行），非法正则给出提示。

## 0.13.1 - 2026-11-08

### 公式溢出、导出公式乱码与侧栏体验修复

#### 1. 行内公式上标溢出（编辑器）

- KaTeX 默认 1.21em 在 1.75 行距下，上标/根号会顶进上一行；
  编辑器内压到 1.05em，含行内公式的段落/列表行距自动放大（`:has` 选择器），不再与上一行重叠；
- 块级公式过宽时横向滚动，纵向留 2px 防裁剪。

#### 2. 导出 PDF/HTML 渲染数学公式

- 原先用 marked 直接转换，`$...$` 会原样出现在 PDF 里（表现为「乱码」）；
  现在导出管线先用 `extractMath` 把公式提取成占位符（围栏代码块与行内代码里的 `$` 会被掩码，
  避免误判；`$5, $10` 这类货币文本因首尾空白约束也不会误判），marked 渲染后用
  KaTeX 还原成公式 HTML；
- `katex.min.css` 与全部 woff2 字体以 data URI 内联进导出文件（约 1.5MB，仅含公式的文档才嵌入），
  HTML/PDF 均自包含、离线可看；
- Word 格式无法渲染 KaTeX HTML，保留 TeX 原文；
- 公式逻辑抽成纯函数模块 `src/main/mathExport.ts`，新增 9 项单元测试（提取/掩码/还原/错误兜底）。

#### 3. 侧栏文字放大

- 面板切换 tab 12px → 13px、文件树条目 12.5px → 13.5px、大纲条目 13px → 14px，
  空态提示同步放大，观感更接近常规桌面编辑器。

#### 4. 「打开文件夹」移到侧栏底部

- 侧栏改为纵向 flex 布局：树区/大纲区滚动，「打开文件夹」固定在底部（类似常见编辑器的文件面板）；
- 未打开文件夹时按钮显示「打开文件夹…」，已打开时显示当前目录名（悬停提示完整路径，点击可切换）；
- 空态提示垂直居中。

## 0.13.0 - 2026-11-08

### 会话恢复、退出确认、编码识别与冷启动优化

#### 1. 会话恢复

- 上次打开的文档路径与活动标签写入 `settings.json`（`lastSession`），启动时自动重新打开；
- 文件已被删除或无法读取的条目静默跳过，不会弹一堆错误框；
- 恢复成功后状态栏提示「已恢复上次打开的 N 个文档」；
- 只存路径不存内容：未落盘文档由退出确认负责，不在设置文件里偷偷做草稿持久化。

#### 2. 退出前确认未落盘文档

- 主进程在窗口 `close` 时先向渲染层询问未保存汇总（`app:unsaved-ask` / `app:unsaved-reply`）；
- 「未落盘且有改动」的文档会弹系统对话框确认，取消则不关闭；
- 确认后先让渲染层把所有有路径的改动立即写盘（`app:flush-before-close`），再真正关闭，
  避免改动卡在 1.5s 自动保存防抖窗口里丢掉；
- 渲染层 800ms 内未响应时按「无未保存内容」处理，不会卡住退出。

#### 3. 编码识别

- 读取文件时按 BOM（UTF-8 / UTF-16LE / UTF-16BE）→ 严格 UTF-8 → GBK 的顺序识别，
  中文环境里最常见的 GBK 文档不再乱码；
- 保存时统一写 UTF-8（`TextEncoder` 无法编码 GBK/UTF-16），带 BOM 的文档保留 BOM；
- 标签记录读入编码，状态栏显示当前文档编码（UTF-8 / UTF-8 BOM / GBK / UTF-16），保存后同步更新。

#### 4. 外部修改监听

- 当前活动文档通过 `fs.watch` 监听，检测到外部改动后状态栏提示「文件已被外部程序修改」；
- 文档没有未保存改动时提示带「重新加载」按钮，点击即重新读盘；有改动时只提示、不覆盖用户输入；
- 自身写入（保存/自动保存）在 1.5s 宽限期内被忽略，不会「保存后立刻提示已变更」；
- 文件被整体替换（写临时文件 + rename）后重建 watcher，否则句柄指向旧 inode 不再触发。

#### 5. 冷启动体积

- 编辑器内核（Milkdown + ProseMirror + Shiki + Mermaid + KaTeX）改为动态 `import`，
  渲染入口 chunk 从 **3.18 MB 降到 0.59 MB**，编辑器作为独立 chunk 按需加载；
- 加载期间显示「正在加载编辑器…」占位，不再是一片空白；
- 渲染层新增 `constants.ts` 存 `NO_TABLE_CONTEXT` 这类小常量，避免入口静态依赖整个编辑器包。

#### 6. 性能细节

- 原生菜单重建前比较界面状态签名，状态未变时直接跳过（菜单有近百项，无脑重建会卡）；
- `useMenuBridge` 的分发表只构造一次，通过代理读取最新回调，不再每次渲染重建近百个闭包。

#### 7. 无障碍

- 文件树条目由 `div[role=button]` 改为真正的 `<button>`，Enter/Space 可直接打开；
- 容器统一处理方向键：↑↓ 移动、Home/End 到首尾、→ 展开目录（已展开则进入子项）、← 折叠或回到父目录；
- 补充 `:focus-visible` 可见焦点环。

#### 8. 测试

- 新增 `test/run-unit.cjs` + `test/unit.ts`：纯函数单测 **25 项**（编码识别、`file://` 地址生成、
  Markdown 简化、源码模式表格上下文与格式化），用 esbuild 打包后直接跑，不需要 GUI；
- E2E 增加编码识别、外部修改提示与重新加载、关闭前汇总与立即写盘、会话恢复、文件树键盘导航，
  共 **58 项**；
- `npm test` 顺序：单元测试 → 快捷键静态校验（62 键 + 22 关键键位）→ 菜单运行时（3/3）→ E2E（58/58）。

#### 修复

- 源码模式：只有竖线没有分隔行的普通段落曾被误判成表格，菜单会误启用、格式化还会改写正文；
  现在 `findTableBlock` 要求第二行是合法的 GFM 分隔行。

## 0.12.2 - 2026-11-08

### 全项目复查：数据安全、大文件防护与输入流畅度

#### 1. 自动保存覆盖所有标签

以前只保存「当前活动标签」：敲完立刻切标签或新建标签，原标签的防抖计时器被清掉、也不会再重排，
改动只留在内存里，退出应用就丢了。现在防抖到点后写入**所有**「有路径且 dirty」的标签，
并按写入时的内容快照清 dirty ——写盘期间用户继续编辑，不会被误标成已保存。

#### 2. 关闭标签不再静默丢稿

- 有路径的标签：关闭前补写一次，不打断用户（自动保存的防抖可能还没到）；
- 未落盘的新文档：弹出确认框，取消则保留标签。

#### 3. 打开文件增加体积与二进制校验

主进程打开路径时先 `stat`：超过 20 MB、或内容含 NUL 字节（图片/压缩包/PDF 等）直接拒绝，
并用系统对话框说明原因，不再静默失败。此前把二进制大文件拖进窗口会把 Markdown 当 UTF-8 读进内存、窗口长时间无响应。
文件选择对话框与拖拽打开走同一条校验。

#### 4. 输入流畅度

- 大纲提取改用 `useDeferredValue`：remark 全量解析降为低优先级，连续输入只解析最后一次，长文档不再每敲一个字卡一下；
- 查找栏关闭时不再计算全文纯文本（此前每次按键都遍历一遍文档）；
- 源码模式表格上下文改用 ref 读内容，按键不再重建监听与 200ms 轮询定时器；
- 源码撤销栈挡掉与栈顶相同的快照（重复压栈会让 `Cmd+Z`「按几下都没反应」）。

#### 5. 健壮性与安全

- 渲染层新增 `ErrorBoundary`：组件抛错时给出「重新加载 / 复制错误详情」，不再整窗白屏；
- 导出 PDF 改为先写临时 HTML 再 `loadFile`：大文档的 `data:` URL 会超过 Chromium 的导航长度上限，此前会导出空白页；
- CSP 补齐 `object-src 'none'` / `base-uri 'self'` / `form-action 'none'`；
- 图片本地地址不再编码 Windows 盘符（`C:` 曾被编码成 `C%3A`，`file:///C%3A/...` 不是合法地址）。

#### 6. 其它

- 另存为后同步写入最近文件列表（此前只有保存 / 重命名会写）；
- 删除未使用的 `AppInfo` / `DocMeta` 类型，修正若干仍在描述「assets 目录」的过时注释；
- 自动化测试 44 → 45 项：新增「后台标签在 1.5s 防抖后自动保存」端到端断言；
- 根目录 `TODO.md` 中的事项已全部完成，文件随之删除，遗留与规划改由本文件承接。

## 0.12.1 - 2026-11-08

### 收尾 TODO 剩余项：光标上下文、菜单语义与 Windows 快捷键自动化

#### 1. 源码模式表格上下文覆盖程序化光标定位

此前只监听 `keyup` / `click` / `input` / `select`，程序化调用 `setSelectionRange`
（查找替换、脚本定位光标等场景）不派发任何事件，表格菜单会停留在旧状态。现在：

- `useSourceTableContext.ts` 增加 `document` 的 `selectionchange` 监听，并用 200ms 低频轮询兜底；
- hook 内先按「是否在表格 / 是否在表头」去重再上报，轮询不会引发原生菜单重建；
- E2E 新增两条断言，专门用「静默」光标定位（不派发 `select`）验证表头 ↔ 数据行的菜单文案切换。

#### 2. 表头删除语义：决策保留并说明清楚

GFM 表格必须保留表头，当前行为是「删掉旧表头，首个数据行升级为表头」。评估后**保留该语义**（不改为置灰）：
菜单文案已标注「删除当前表格行（表头）」，并给 macOS 菜单加悬停说明「删除表头行后，首个数据行会成为新表头；
表格只有表头时会删除整张表」；WYSIWYG 与源码模式行为一致，E2E 覆盖删除后表格合法、只有表头时删整表、
数据行删除不受影响，并新增一条语义提示断言。`item()` 构造菜单项时新增可选 `toolTip`。

#### 3. Windows 快捷键验证改为三层自动化

- `test/menuAccelerators.cjs`：在原有 62 个快捷键的写法与唯一性检查之外，新增 22 个平台关键键位断言
  （撤消/重做、`Alt+↑↓`、`F11`、`Alt+Shift+K`、`Ctrl+Alt+*` 及对应的 macOS `Ctrl+Command+*`）。
- 新增 `test/menuRuntime.cjs`：加载构建产物构造真实原生菜单，断言当前平台关键快捷键（含隐藏项）已注册，
  并逐项点击由 `item()` 构造的菜单项，验证「一点击 = 一条 `menu:action`、动作与源码声明一致」
  （拦截 `webContents.send` 且不转发，测试不会真的改动文档）。
- `test/run-e2e.cjs` 改为通用启动器（默认 `e2e.cjs`，可传脚本名复用），`npm test` 串起静态检查、菜单运行时校验与 E2E。
- CI 新增独立 `test` job：macOS 跑完整 `npm test`，`windows-latest` 跑静态检查 + 菜单运行时校验；
  与打包 job 互不依赖，不会阻塞 Release 上传。Windows runner 命令里的 `@ai-md-editor/desktop` 必须加引号
  （PowerShell 会把 `@` 当成 splatting）。
- 已实测：`webContents.sendInputEvent` 注入的按键不会触发原生菜单 accelerator（`Cmd+Z` 无反应），
  因此 OS 级按键分发不能用注入事件断言；应用侧可控的键位注册与动作绑定已全部自动化，实机只剩键盘手感抽查。

#### 4. 文档与版本

- README / AGENTS / TODO / `docs/技术方案文档.md` 同步：订正技术方案顶部「配置持久化仍为内存态」的过时描述，
  补充三层测试与 CI 说明；AGENTS 补充版本号踩坑（`retry@0.12.0` 与项目版本号相同，禁止全局替换 lock）。
- 版本号升到 **0.12.1**：根 `package.json`、`apps/desktop/package.json`、`package-lock.json` 的
  顶层 `version` 与两个 workspace 条目。TODO 中所有遗留空项已清空。

### 验证

- `tsc --noEmit`、`npm run build` 通过。
- `npm test`：快捷键静态检查 62 项 + 22 个平台关键键位通过；菜单运行时校验 3/3 通过（验证 99 个菜单项）；
  E2E 44/44 通过（无 GUI 焦点时全屏/最小化自动跳过，有焦点时正常执行）。
- CI 新增 `test` job（macOS 全量 / Windows 菜单与键位），与三平台打包 job 并行执行。
  Windows runner 上的静态检查与菜单运行时校验已通过；首轮 macOS E2E 暴露「窗口尺寸断言硬编码请求值」的问题
  （runner 工作区会把 `1000×700` 裁成 `1000×684`），已改为与窗口实际 bounds 比对。
  Intel dmg 打包偶发 `hdiutil detach` 失败属于 runner 环境抖动，重跑失败 job 即可。

## 0.12.0 - 2026-11-08

### 收尾 TODO 遗留项：表格上下文、缩放比例、撤销体验与代码结构

#### 1. 表格菜单按光标上下文置灰

此前「表格 → 在下方插入行 / 删除当前表格列」在光标不在表格内时仍可点击，只是没有反应。
现在把「光标是否在表格 / 是否在表头」纳入 `MenuViewState`（新增 `inTable`、`inTableHeader`）：

- WYSIWYG：新增 ProseMirror 插件监听选区与文档变化，只有上下文真正变化时才上报（避免每次按键重建原生菜单）
- 源码模式：按 textarea 光标所在行推断（该行以 `|` 开头即在表格内，下一行是分隔行即表头）
- 主进程据此置灰四个增删行列菜单项

#### 2. 表头行现在可以删除

GFM 表格必须保留表头，此前光标在表头时「删除当前表格行」直接无效。现在：

- WYSIWYG：删掉旧表头，把第一个数据行升级为表头（列数、内容、对齐方式不变），菜单文案同时变成「删除当前表格行（表头）」
- 源码模式：删除表头行并把分隔行下移一行，序列化结果同样合法
- 只有表头没有数据行时，删除行等同于删除整张表（并补一个空段落）

实现上有一处必须注意：**不能用「先 delete 表头行、再 replaceWith 提升新表头」的两步事务**。
删掉表头会让文档短暂违反「表格必须以表头行开头」的内容表达式，第二步的坐标随即错位
（实测表现为表头被清空、凭空多一行）。正确做法是按新的行序列**整表重建后一次替换**。

#### 3. 缩放改为离散档位并显示百分比

- 缩放改用 `setZoomFactor` + 离散档位（50%、67%、80%、90%、100%、110%、125%、150%、175%、200%、250%、300%），
  不再出现 110%、132% 这类由 `zoomLevel` 换算出来的奇怪中间值
- 「显示 → 缩放」收成子菜单，首项直接显示「当前缩放 110%」
- 状态栏右侧常显当前缩放百分比
- IPC `app:zoom` 现在返回调整后的百分比

#### 4. 源码模式撤销栈合并连续键入

原来每敲一个字就压一条快照，200 条上限几秒就被打满，撤销变成「一字一退」。
现在 600ms 内的连续修改合并为一条记录（停顿后自动开新记录），一次撤销回到这段输入之前。

#### 5. 「在文件树中显示」支持深层目录

此前打开文件时无条件把文件树根目录改成文件所在目录，于是树根永远等于文件父目录，
深层目录的逐级展开永远不会发生。现在只有当文件**不在**当前树根内时才切换根目录，
「在文件树中显示」可以真正从根目录逐级展开并滚动到目标文件。

#### 6. 代码结构整理（回到 500 行以内）

- `App.tsx` 980 → 470 行，拆出 `hooks/`：`useTabs`（文档/标签/文件读写/自动保存）、
  `useDisplayState`（主题/侧栏/显示开关/缩放/窗口状态/菜单同步）、`useEditorRuntime`（编辑器生命周期）、
  `useEditing`（格式化/撤销/粘贴/复制导出）、`useFindReplace`（查找替换）、
  `useSourceTableContext`（源码模式表格上下文）、`useMenuBridge`（菜单动作分发）；
  侧栏另拆为 `Sidebar.tsx`
- `packages/editor` 692 行拆为 `types.ts` / `highlight.ts` / `commands.ts` / `selection.ts` / `instance.ts`，
  `index.ts` 只做出口转发；`commands.ts` 内的命令只依赖 EditorView，便于单独推理

#### 7. 新增自动化测试（可在无 GUI 会话的沙箱里跑）

- `apps/desktop/test/e2e.cjs`：真实 Electron 主进程 + preload + 渲染层，通过原生菜单通道派发动作，
  覆盖 40 项断言：表格置灰、表头删除（双模式）、删列、缩放档位与状态栏、三种复制格式、打印 IPC、全屏/退出/最小化（无法激活窗口时自动跳过）、深层目录文件树定位、源码撤销合并、图片保存与显示、偏好持久化
- `apps/desktop/test/menuAccelerators.cjs`：静态校验 macOS / Windows 两套快捷键的写法与唯一性（62 个快捷键无冲突）
- `apps/desktop/test/run-e2e.cjs`：E2E 启动器，剔除宿主注入的 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` 后派生 Electron 子进程
- 运行：`npm test`（或分别 `npm run test:menu` / `npm run test:e2e --workspace @ai-md-editor/desktop`）

#### 8. 文档与工程整理

- **移除全部第三方产品名引用**：README / AGENTS / docs / 源码注释 / 界面示例文案 / 包描述里不再出现对标对象的名字或内部引擎名，产品定位统一表述为「跨平台本地 Markdown 编辑器，所见即所得」；`docs/技术方案文档.md` 第 2 节由「逆向分析结论」改写为「架构范式参考」，去掉具体产品的架构细节，只保留可复用的架构结论
- **`change_log.md` 改名 `CHANGELOG.md`**（AGENTS / README / TODO 内的引用同步更新），并订正文档中与实际不符的描述（包管理 pnpm → npm workspaces、动效库未引入实际用 CSS 过渡、主题只有明暗两套、全文搜索尚未实现等）
- **清理无用文件**：根目录游离的 `assets/` 测试截图、`electron.vite.config.*.mjs` 构建临时配置、`*.tsbuildinfo`、空的 `release/` 目录、各处 `.DS_Store`

#### 9. 插入图片修复：改存同级 `img/` 目录，编辑器内可正常显示

之前插入图片有两个问题，都已修复：

- **保存位置错误/失败**：原先由渲染层算出「文档目录」再交给主进程拼 `assets/`，未保存的新文档传空目录时，主进程 `join('.', 'assets')` 会写到**应用进程的当前工作目录**——打包后那里通常不可写，于是插入图片直接失败，即使成功也落到了与文档无关的地方。
  现在改为把**文档绝对路径**传给主进程，由主进程用 `dirname` 计算同级目录；目录名统一为 **`img/`**，Markdown 写相对路径 `![图片](img/xxx.png)`，文档与 `img/` 目录一起拷走即可正常显示。
- **编辑器里显示不出来**：渲染页的基址是应用的 `index.html`，相对路径会解析到应用目录下。新增 `packages/editor/src/images.ts`：只把 DOM 上的 `src` 换成绝对 `file://` 地址（原始相对路径记录在 `data-md-src`），**Markdown 文本仍保持相对路径**；切换标签时由 `setImageBaseDir` 重新解析。CSP 的 `img-src` 显式加上 `file:`。
- **未保存文档**：粘贴/选择图片时若文档还没有路径，先弹出「另存为」，取消则中止并提示，不再把图片写到进程目录。
- **失败可见**：图片保存失败会在状态栏短暂显示原因（5 秒自动消失），不再只打控制台。

#### 10. 偏好记忆与拖拽增强

- **设置持久化**：新增 `apps/desktop/src/main/settings.ts`，把主题、侧栏开关与面板、标签栏/工具栏可见性、缩放百分比、
  窗口尺寸与位置写入 `userData/settings.json`。读取带字段校验（损坏/越界回落默认值，窗口坐标不在任何屏幕内时回到默认尺寸），
  写入 300ms 防抖、退出前强制落盘；渲染层启动后经 IPC 拉取并应用，缩放用新增的 `app:set-zoom` 恢复到上次档位。
- **拖拽图片插入**：把图片文件拖进窗口，直接复制到文档同级 `img/` 目录并在光标处插入（新增 `image:from-path` IPC）。
- **拖拽文件夹**：拖文件夹进窗口即设为文件树根目录，不用再点「打开文件夹」。
- **修复拖拽完全不生效**：旧代码读 `File.path`，而 Electron 32+ 已移除该属性，导致拖 `.md` 也打不开；
  改为 preload 暴露 `webUtils.getPathForFile`，并新增 `fs:stat` 判断拖入的是文件还是目录。
- 新增几条状态栏/界面文案与样式（设置项恢复期间不回写默认值，避免覆盖用户偏好）。
- **图片扩展名安全兜底**：不再用 `路径.split('.').pop()` 取后缀（目录名含点、文件无后缀时会把路径片段写进文件名），
  改为 `extname` + 图片扩展名白名单，非法值统一回退 `.png`；粘贴、选择图片、拖拽复制三条链路共用同一规范化函数。
- **启动时强制同步缩放**：`app:set-zoom` 无论设置是否为 100% 都执行一次，纠正 Chromium 自行记忆的页面缩放与
  设置文件之间的漂移（曾导致状态栏显示 100% 而实际是 125%）。
- **测试可复现**：`npm test` 现在由 `test/run-e2e.cjs` 启动，自动剔除宿主终端注入的 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS`
  （否则 Electron 会退化成 Node 并报 `bad option: --no-sandbox`）；E2E 使用独立的临时 `userData`，每次运行前清空，
  避免上一轮残留的页面缩放污染放大档位与鼠标点击坐标。

### 验证

- `tsc --noEmit`、`npm run build` 通过
- `npm test`：快捷键检查 62 项通过；E2E 40/40 通过（含图片 9 项：相对路径解析并真实加载、文本保持相对路径、未保存文档拒绝并把原因回传、保存到同级 `img/`、粘贴端到端落盘、拖拽复制、未知扩展名回退 png、切换标签后仍正确解析、statPath 类型判断；设置 5 项：侧栏开关落盘、窗口尺寸落盘、新窗口恢复主题/工具栏/缩放、新窗口可关闭）
- 全屏 / 最小化两项在无 GUI 会话的沙箱里会因窗口无法激活而跳过（有焦点时正常执行）
- 仍需实机验证：Windows 平台整体（快捷键、Alt+↑↓ 移动行等），对应自动化覆盖见 0.12.1 小节

## 0.11.0 - 2026-11-07

### 菜单功能审计与撤销重做

逐项核对原生菜单的实际可用性，而不是沿用菜单文案。发现并修复以下问题：

- **撤销/重做完全无效**：编辑器从未启用 Milkdown 的 history 插件，`Cmd/Ctrl+Z` 在整个 WYSIWYG 编辑器里没有任何作用。现在启用 `@milkdown/kit/plugin/history`，编辑菜单改用自定义动作：WYSIWYG 走 ProseMirror 历史命令，源码模式使用自建快照栈（200 步），查找框等原生输入框交给浏览器。另注册 `Ctrl+Y` 作为 Windows 习惯的重做快捷键。
- **「显示」菜单出现两个「全屏」**：原先用 `role: 'togglefullscreen'`，macOS 会在此之上再注入系统窗口项，于是两个「全屏」并存；同时 `role: 'minimize'` 带系统图标，导致「保持窗口在最前端 / 全屏 / 最小化」三行与上方菜单文字不对齐。改为自定义菜单项（进入/退出全屏、最小化），文案随全屏状态变化，四项样式统一。
- **删除重复与无效菜单项**：
  - 文件 →「新建标签页」与「新建」完全同一功能，改为隐藏项，`Cmd/Ctrl+T` 仍可用
  - 文件 →「导入 Markdown / 文本文件…」与「打开…」完全相同，删除
  - 编辑 →「选择」子菜单里的「全选」与顶级「全选」重复，删除
  - 段落 →「代码块」与「代码工具 → 代码块」重复，只保留后者
  - 格式 →「链接操作」子菜单整体冗余（「插入/编辑链接」同超链接、「移除链接样式」同清除样式），删除
  - 表格 →「删除当前行 / 列」改名为「删除当前表格行 / 列」，避免与段落菜单的「删除当前行」混淆
- **「上移该行」在引用块/列表内失效**：行操作与插入段落用 `$from.index(1)` 取顶层块序号，光标嵌在引用块或列表项里时拿到的是父容器内的序号。改为 `index(0)`。
- **「删除当前表格列」毫无反应**：遍历时只处理 `table_row`、跳过 `table_header_row`，表头少删一列后列数不一致，prosemirror-tables 的自动修复又把整列补回来。现在两种行类型都处理。
- **「在文件树中显示」此前只是切面板**：现在会自动逐级展开父目录并滚动到高亮项。
- **未保存文档的菜单项不再静默失效**：没有磁盘路径时，「重新命名」「从磁盘重新加载」「在文件管理器中显示」「在文件树中显示」自动置灰（`MenuViewState.hasPath`）。

### 验证

- Web / Node `tsc --noEmit`、`npm run build` 通过
- 实测：WYSIWYG 输入文字 → `edit:undo` 回退 → `edit:redo` 前进；插入表格后撤销可完整移除；源码模式撤销可回退到上一份快照
- 41 项段落/格式动作效果扫描：只有「转为段落」「正文中降低标题」「非列表中缩进」「无样式文本清除样式」等上下文不适用项无 DOM 变化，属预期
- 上下文复测：标题升降级、列表增缩进、引用块内上移行、加粗后清除样式、表格加行加列删行删列全部生效
- 菜单结构实测：「显示」菜单仅剩一个全屏入口，无 `role` 项，底部三项与自定义项同构
- 未覆盖项（沙箱限制）：剪贴板三类复制、缩放、全屏/最小化、打印，已在 0.12.x 的端到端测试中补齐

## 0.10.0 - 2026-11-07

### 菜单功能完整性复查与修复

逐项核对「菜单定义 → 原生菜单项 → 渲染层分发 → 编辑器实现」四层，确认 92 个菜单动作全部接线，35 个格式化动作在 WYSIWYG 与源码模式双通道均已实现，并修复复查中发现的真实缺陷：

- **YAML Front Matter 内容损坏**：此前插入后被当成分割线 + 段落，写回时变成 `***` / `-----`，文档被改写。新增 `frontmatter.ts`（remark-frontmatter 解析 + Milkdown 节点 + `yaml` stringify handler），现在渲染为独立的元信息区块，往返保持 `---` 包夹原文
- **大纲被 Front Matter 干扰**：文件头两条 `---` 会被 remark 判成 Setext 标题，导致大纲出现幽灵条目。`markdown-core` 同步启用 remark-frontmatter，front matter 文档的大纲只剩真实标题
- **目录 / 警告框语法被转义**：`[TOC]` 与 `> [!WARNING]` 写回时变成 `\[TOC]`、`> \[!WARNING]`，语法失效。新增定向解除转义的 `text` stringify handler，只放行这两类标记，其余文本仍按默认规则转义
- **警告框与目录只有文字没有呈现**：新增 `decorations.ts`，警告框渲染为带类型色条的提示块（NOTE/TIP/IMPORTANT/WARNING/CAUTION，源码标记隐藏），`[TOC]` 下方实时生成可点击的标题目录
- **「复制一份到…」错误绑定为另存为**：原来会把当前文档改到新路径；现在写入副本并在新标签打开，原文档与标签保持不变
- **打印输出整窗界面**：新增 `@media print` 规则，隐藏标签栏、侧栏、工具栏、状态栏、浮层，仅输出正文
- **表格插入空表头**：改为插入带「列 1/2/3」表头的 3×3 表格
- **块级片段插入破坏段落结构**：含定义块（链接引用、脚注）或块级结构的片段原先在段落中间替换会把标题拆成空标题。现在按「行内 / 块级」分别插入：行内片段替换选区，块级片段插入到当前顶层块之后（空段落则直接替换）
- **编辑器初始化失败只留空白**：`MarkdownEditor` 增加失败捕获与错误提示，不再静默
- **关闭标签在 setState 回调内做副作用**：改为先算后更新，避免 React 严格模式下重复触发
- 序列化默认值改为 `bullet: '-'` / `rule: '-'`，保存时不再把 `-` 列表改写成 `*`
- 导出 HTML/PDF/Word 时自动剔除 Front Matter，`[TOC]` 展开为带锚点的目录

### 验证

- Web / Node `tsc --noEmit`、`npm run build` 通过
- 富文本往返测试：Front Matter、下划线、删除线、任务列表、表格、公式、脚注、警告框、`[TOC]` 全部保持语义一致（仅表格单元格对齐空格不同）
- 渲染测试：Front Matter 区块、2 个警告框（class 正确、源码标记 `display:none`）、目录块 2 个可点击条目、大纲只含真实标题
- 交互测试：只读模式切换、查找匹配计数与跳转、标签栏/工具栏/专注/打字机开关、字数统计与大纲窗口、大纲点击跳转滚动
- 55 个菜单动作在 WYSIWYG 与源码模式批量触发零运行时异常

### 已知限制

- 引用式链接（`[文字][ref]`）会被 Milkdown 归一为行内链接（`[文字](url)`），链接语义不变
- 导出的 HTML / PDF / Word 由 marked 渲染，Mermaid 图表与 KaTeX 公式按源码文本输出

## 0.9.0 - 2026-11-07

### 原生功能菜单全面补全（文件/编辑/段落/格式/显示五组）

- 移除「主题 / 窗口 / 帮助」菜单，只保留文件、编辑、段落、格式、显示五组；主题仍由标签栏右上角按钮控制
- 主进程 `menu.ts` 重建完整菜单层级（共 100+ 菜单项），新增动态「打开最近文件」子菜单与菜单勾选状态
- 新增 `menu:state` 通道：渲染层把只读、专注、打字机、工具栏、侧栏、源码模式等状态同步到主进程，菜单勾选项与实际界面一致
- `menu:action` 升级为 `{ action, payload? }` 消息，支持最近文件路径、警告框类型等参数

### 文件 / 编辑能力

- 新增：新建窗口、快速打开（最近文件 + 文件树两层模糊搜索）、打开最近文件子菜单、重命名、复制一份、从磁盘重新加载、保存全部、在文件管理器/文件树中显示、打印、从本地文件选择图片并存入 `assets/`
- 新增：复制为 Markdown / 纯文本 / HTML 代码、粘贴为纯文本、选择当前行、上移/下移/删除行、插入换行符
- 新增：应用内查找替换栏（匹配计数、上一处/下一处、替换、全部替换），WYSIWYG 与源码模式均可定位选区

### 段落 / 格式能力

- 新增：五/六级标题、标题升降级、表格插入与增删行列、公式块/内联公式、代码工具、警告框（NOTE/TIP/IMPORTANT/WARNING/CAUTION）
- 新增：任务列表与任务状态（完成/未完成/取消）、列表缩进与反缩进、上下插入段落、链接引用、脚注、内容目录、YAML Front Matter
- 新增：下划线（自定义 Milkdown mark + remark 转换 + stringify handler，`<u>…</u>` 往返不丢）、删除线、注释、清除样式
- 编辑器内核扩展 `FormatAction` 至 30+ 命令；预设没有的能力下沉到 ProseMirror transaction（行移动、任务状态、表格行列、清除 marks 等）
- 新增 `sourceActions.ts` 纯函数模块，保证源码模式下所有菜单动作与 WYSIWYG 等价

### 显示模式

- 新增：只读、专注、打字机模式（光标居中）、标签栏/工具栏显隐、字数统计窗口、大纲窗口、窗口置顶
- 新增：实际大小 / 放大 / 缩小（Electron webContents 缩放），显示菜单保留全屏与最小化
- 渲染层拆出 `menuHandlers.ts`（动作分发）、`Dialogs.tsx`（查找/快速打开/重命名/浮层）与 `sourceActions.ts`，避免根组件承担全部逻辑

### 验证

- Web / Node `tsc --noEmit` 通过，`npm run build` 通过
- Electron 冒烟测试：75 个菜单 accelerator 全部合法；真实主进程成功构建五组菜单（文件 22 / 编辑 22 / 段落 34 / 格式 14 / 显示 24 项）
- 55 个菜单动作在 WYSIWYG 与源码模式批量触发均无运行时异常
- 下划线往返验证：DOM 生成 `<u>`，序列化回 `<u>Mark</u>downNote`

## 0.8.0 - 2026-11-07

### 顶部界面与原生菜单

- 新增 macOS 原生应用菜单：文件/编辑/段落/格式/显示/主题/窗口/帮助，菜单不占用应用窗口
- 删除窗口内独立功能顶栏，减少 40px 纵向占用；标签栏改为可滚动标签 + 固定右侧动作区
- 深浅主题合并为右上角单个主题按钮与下拉，支持明确选择浅色/深色
- 侧栏收缩/展开统一到右上角按钮，侧栏折叠时宽度归零，编辑区获得完整宽度
- 主进程、preload、共享类型新增 `menu:action` 白名单事件链路，工具栏与系统菜单共用统一格式化入口
- 快捷键改由原生菜单加速器统一注册，避免与渲染层重复触发；补充按钮 `:focus-visible` 键盘焦点样式

## 0.7.1 - 2026-11-02

### 大纲与工具栏修复

- 大纲改用 remark AST 提取，修复 C#、下划线、HTML 实体、Setext 标题及代码块标题识别异常
- 大纲按标题序号定位 ProseMirror 节点，修复特殊文本和重复标题点击跳转失败
- 修复编辑器异步初始化期间打开文件可能丢失内容的问题
- 源码模式大纲跳转改为按行号定位选区，兼容自动换行
- 底部工具栏统一使用本地 SVG 图标，修复行内代码显示为 `&lt;&gt;` 及 Emoji 跨平台显示异常
- 大纲条目补充 Enter/空格键触发，完善键盘可访问性

## Unreleased - 2026-11-01

### 五项功能开发

#### 功能1：文件树 / 文件管理器

- 新增左侧「文件」面板：浏览目录、懒加载展开/折叠、点击打开 `.md/.markdown/.txt` 文件
- 主进程新增 `handleReadDir`（readdir + withFileTypes，过滤隐藏文件/node_modules，目录优先排序）与 `handleChooseFolder`（showOpenDialog openDirectory）
- 打开文件时自动将文件树定位到该文件所在目录

#### 功能2：底部常用工具栏

- 新增 `Toolbar.tsx` 底部浮动工具栏：段落下拉（正文/H1-H4/引用/代码块）、加粗/斜体/行内代码/链接/图片/引用/无序列表、更多菜单（有序列表/分割线）
- wysiwyg 模式走 `editor.format`（callCommand 分发），源码模式走选区降级

#### 功能3：导出 PDF / HTML / Word

- 新增 `export.ts`：`buildHtml`（marked 渲染 + 内联样式单文件）、`exportHtml`、`exportWord`（加 Word ProgId meta）、`exportPdf`（隐藏窗口 + printToPDF，A4）
- 顶栏「导出」下拉菜单：HTML / PDF / Word 三种格式

#### 功能4：数学公式（LaTeX）

- 接入 `@milkdown/plugin-math` + KaTeX，支持 `$行内$` 与 `$$块级$$`
- 引入 `katex.min.css` 样式

#### 功能5：Mermaid 图表

- 接入 `@milkdown/plugin-diagram`（7.7.0）+ mermaid（10.9.0），```` ```mermaid ```` 代码块渲染为 SVG
- 编辑器新增 `diagram` 插件，与 `math` 同签名（`MilkdownPlugin[]`）

### 顶栏布局调整

- 功能按钮（打开/最近/保存/另存为/源码/侧栏/深色）从右侧移到左侧
- 应用名「MarkdownNote」移到顶栏右侧，颜色弱化为次要文字色

### 构建配置

- renderer 构建目标改为 `esnext`（Electron 45 / Chrome 126+ 原生支持）
- 构建不再由 vite 清空输出目录（`emptyOutDir: false`），规避沙箱环境的 rmSync 拦截

## 0.6.0 - 2026-10-27

### v1.1 引入：代码块语法高亮（Shiki）

- 接入 `@milkdown/plugin-highlight` + Shiki 4.x，代码块按语言高亮
- 用 Shiki CSS 变量主题：token 颜色输出为 `var(--s-token-*)`，明暗切换零成本（无需重建编辑器）
- 主题系统新增 `syntax` token 集（GitHub Light / Dark 配色），`tokensToCssVars` 输出 `--s-*` 变量
- 支持 28 种常用语言（JS/TS/JSX/Python/Go/Rust/Java/C/C++/Shell/SQL/YAML/Docker 等）
- 代码块背景跟随 `--s-background`，明暗主题自动适配

### M5 补充：图片光标处插入 + 大纲点击跳转 + 最近文件 UI

- 图片光标处插入：粘贴图片时在光标位置插入 markdown 图片语法（原为追加文档末尾）
- 编辑器新增 `insertAtCursor` 接口：解析 markdown 片段并在光标选区替换插入
- 源码模式下同样支持光标处插入（基于 textarea selectionStart/End 选区替换）
- 大纲点击跳转：点击侧边栏大纲条目，编辑器平滑滚动到对应标题并聚焦
- 编辑器新增 `scrollToHeading` 接口（按标题文本定位 ProseMirror heading 节点）
- 源码模式下大纲点击同样可用：按行号估算滚动源码 textarea
- 最近文件下拉菜单：顶部栏「最近」按钮，列出最近打开的文件，点击快速打开
- 大纲条目补全可访问性（role/tabIndex/title 提示）

### M5：打包配置与图标

- 补齐打包配置：固定 electron 版本（45.0.0）、补 author/description 字段
- 生成应用图标：手绘 SVG 图标 → icon.png/icon.icns（圆角蓝底 + 白色 M 字标）
- electron-builder 配置完善：buildResources 目录、dmg 内容布局（应用 + Applications 链接）
- 更新 README：项目简介、特性、技术栈、目录结构、开发/打包说明

### M4：源码/渲染模式切换

- 新增视图模式切换：wysiwyg（Milkdown 所见即所得）与 source（源码 textarea）
- 顶部栏「源码/渲染」切换按钮 + 快捷键 Cmd/Ctrl+/
- 源码模式：等宽字体 textarea 直接编辑 Markdown 源码，实时同步大纲与字数
- 渲染模式：Milkdown WYSIWYG 编辑，切换时内容双向同步（经 tabs 状态中转）
- 状态栏第一项动态显示当前模式（Markdown / 源码）

## 0.5.0 - 2026-10-27

### M3 补充：自动保存 + 最近文件 + 拖拽打开

- 自动保存：编辑内容变化后防抖 1.5s 自动写入（仅当标签有路径且 dirty）
- 最近文件：主进程持久化到 userData/recent.json（最多 20 条，去重置顶），新增 GetRecent/AddRecent IPC
- 拖拽打开：把 .md 文件拖到窗口内打开；macOS 拖到 Dock 图标 / Finder「打开方式」也支持（open-file 事件）
- 新增 OpenPath IPC：按路径读取文件并记录最近文件

## 0.4.0 - 2026-10-27

### M3 里程碑：多标签页

- 新增 `Tabs` 组件：标签栏 UI（活动态高亮、关闭按钮、dirty 圆点标记、新建按钮）
- App 引入标签状态管理：tabs 数组（id/path/name/content/dirty）+ 活动标签
- 架构：单编辑器实例 + 切换内容，切换标签时载入对应内容
- 打开文件新建标签（同路径复用已有标签）、保存/另存为更新对应标签、关闭标签自动切换相邻标签
- 关闭最后一个标签时保留空文档，避免编辑器无内容

## 0.3.0 - 2026-10-26

### M2 里程碑：文件操作 + 图片粘贴

- 新增文件系统 IPC（主进程 `ipc.ts`）：打开/保存对话框、读写文件、保存图片
- 扩展 preload 白名单 API：openFile / saveFileAs / readFile / writeFile / saveImage
- 共享 IPC 契约类型（`packages/shared`）：通道名枚举 + 请求/响应类型
- 渲染层接入：打开文件、Cmd/Ctrl+S 保存、另存为、标题栏显示当前文件名
- 图片粘贴：写入文档同级 `assets/` 目录，用相对路径引用（时间戳 + 随机后缀命名）
- 图片粘贴暂采用「追加到文档末尾」简化实现，后续优化为光标处插入

## 0.2.0 - 2026-10-26

### M1 里程碑：接入 Milkdown 实现 WYSIWYG 编辑

- 接入 Milkdown 7.22.3（`@milkdown/kit` + `@milkdown/react`）编辑器内核
- 封装 `createEditor` 接口（`packages/editor`）：getMarkdown / setMarkdown / destroy / onChange
- 启用 CommonMark + GFM 预设（标题、列表、任务列表、表格、代码块、引用、链接等）
- 新增 `MarkdownEditor` React 组件，命令式管理编辑器生命周期
- 打通数据流：编辑器内容 ↔ 状态栏（行数/字数）↔ 侧边栏大纲（实时提取）
- 自定义 Milkdown 主题样式，贴合 UI-UX 设计规范（克制动效、极简排版）
- 中文 IME 适配：基于 ProseMirror 内置 composition 事件，拼音组合输入正常
- 补齐缺失的 `@types/react`、`@types/react-dom` 类型包

## 0.1.0 - 2026-10-25

### 工程初始化（M0 里程碑）

- 搭建 pnpm Monorepo 工程骨架
- 建立 `apps/desktop`（Electron 主进程 + preload + React 渲染进程）
- 建立 `packages/{editor,markdown-core,theme,shared}` 四个基础包
- 落地 UI-UX 设计规范的 design tokens（`packages/theme`）
- 实现应用骨架：顶部栏 / 侧边栏大纲 / 编辑区 / 状态栏，支持明暗主题切换
- 遵循 Electron 安全基线（contextIsolation / sandbox / CSP）
