# Lerche v0.15.9 性能、体积与交互深度优化思路及实现路径探索

> **文档性质**：源码级优化设计与路径探索蓝图（**当前未修改任何业务源码与打包产物**）。所有体积数据、行号定位、底层机制与潜在踩坑点均基于 `D:\Lerche`（已安装版）与 `Office定制\Lerche`（源码树）逐文件实测探明。

---

## 一、现状体检数据（实测基线）

当前运行环境为 **KIOXIA NVMe SSD** + **Windows Defender 实时保护开启**，安装目录 `D:\Lerche` 实测占用如下：

| 位置 | 当前体积 | 文件数 | 现状与问题定位 |
| :--- | ---: | ---: | :--- |
| `Lerche.exe` | **226.85 MB** | 1 | 本地自编译无商业签名的 Electron 主程序；重启后触发 Defender 全量冷扫描与云端信誉校验 |
| `resources\app.asar` | **49.02 MB** | 300 | 含 **15.76 MB** 单体主进程 `out/main/index.js` + **16.6 MB** 已停用语音/ONNX 死资源 + **3.2 MB** 重复 PDF Worker |
| `resources\modules\` | **122.12 MB** | **957** | 7 个模块以松散文件存放；`sheets` 单渲染包 **21.47 MB**、`docs` **14.63 MB**、`slides` **8.11 MB**、`markdown` **5.73 MB** |
| `resources\wasm\` | **16.31 MB** | 3 | `rhwp_bg.wasm`（韩文 HWP，**11.27 MB**）+ `pdfium.wasm`（4.43 MB）+ `hb-subset.wasm`（0.61 MB） |
| `resources\native\` | **11.47 MB** | 2 | `xlsx-sidecar.exe`（11.09 MB）+ `win-clipboard-helper.exe`（0.38 MB） |
| `LICENSES.chromium.html` | **19.37 MB** | 1 | Chromium 开源协议长单页 HTML（纯静态占位） |
| `locales\` | **2.16 MB** | 4 | **已在 `electron-builder.cjs` 的 `afterPack` 裁剪过**（仅剩中/英 4 个 `.pak`，无需再动） |
| `D:\Lerche\UserData\` | **79.41 MB** | — | Chromium `Cache` / `Code Cache` / `GPUCache` / `Dawn*` 缓存，未设上限 |

---

## 二、重启后首次启动 ~1 分钟的根因链路

实测运行中的 4 个 `Lerche.exe` 进程在拉起后 1 秒内全部就绪，累计 CPU 耗时不足 3 秒，说明**不存在业务死循环或网络超时等待**；冷启动 ~60 秒由以下三层叠加：

```mermaid
flowchart LR
  A["双击 Lerche.exe"] --> B["1. Defender 冷扫描<br/>227 MB 未签名 exe + 云信誉查询<br/>约 20~45 秒（重启清空内存白名单）"]
  B --> C["2. 主进程冷加载<br/>读取 49 MB app.asar + V8 无缓存解析<br/>15.76 MB 单体 main/index.js（约 3~8 秒）"]
  C --> D["3. 开机早期系统 I/O 争抢<br/>+ Chromium GPU 进程冷启动（约 5~10 秒）"]
  D --> E["首页渲染完成"]
```

---

## 三、HTML 左右分栏专项：根因深挖与具体实现路径探索

> **核心诉求**：① 左侧放代码，右侧只做纯净预览与点击定位，不在右侧塞任何浮层/工具；② 点击右侧块标亮左侧代码；③ 彻底解决带折叠（`<details>`/手风琴/Tab）和演示（HTML 幻灯片/动态渲染/遮罩层）的页面在分栏里只能点到最表面那层的 Bug；④ 微调左右分栏比例以优化表达。

### 1. 源码级真相：当前代码里存在的 4 个直接冲突点

通过逐行排查 `apps/html/src/renderer/App.tsx`、`styles.css` 与 `preview/inspector.js`，定位到当前实现的真实症结：

1. **左右面板顺序在 DOM 里本来就是反的**
   - `App.tsx`（L1957–L2068）中，第一个子节点是 `<div className="pane pane-preview">`（在**左**），第二个子节点才是 `<div className="pane pane-source">`（在**右**，`styles.css` L731 还给它加了 `border-left`）。
   - 这导致开启分栏时变成了“左预览、右代码”，不符合常规代码对照习惯。
2. **分栏模式下把预览区当成了“类 PPT 画布编辑器”，塞满了浮层和手柄**
   - `App.tsx`（L387）定义了 `frameMode = mode === 'edit' && v !== 'preview' ? 'inspect' : 'browse'`，即只要切到 `split` 分栏，预览 iframe 就会进入重度编辑的 `inspect` 模式：
     - 外层 `App.tsx`（L1992–L2055）在预览面板上叠加了 `<FloatToolbar>`（悬浮编辑条）和 `<StylePanel>`（280px 宽的右侧属性抽屉），代码区顶部还挂了 `<Breadcrumb>`；
     - 内层 `inspector.js` 注入了 8 个缩放手柄 `handles`（L315）、左侧拖拽把手 `grip`（L344），且单击任何文字都会调用 `beginEdit()` 强行给 DOM 加上 `contenteditable="true"`（L469）进入打字改字状态。
3. **“带折叠和演示的 HTML 只能点最表面那层”的 4 层叠加根因**
   - **根因 A（捕获阶段吞死全部原生点击与按键）**：`inspector.js` L1052 在 `document` 的 **捕获阶段（`capture: true`）** 监听 `click` 并无条件执行了 `e.preventDefault(); e.stopPropagation()`；同时 L1185 捕获拦截了 `ArrowUp/Down/Left/Right` 方向键用于移动选中框，L797 `mousedown` 拦截了拖拽用于画框选区。结果：`<details>/<summary>` 永远展不开，手风琴/Tab 的 `onclick` 永远收不到事件，HTML 演示幻灯片的翻页按钮和键盘方向键全部失灵——页面被彻底“冻死”在初始第一屏最表层！
   - **根因 B（全屏舞台/透明装饰层遮挡命中）**：演示类与动效类 HTML 往往有全屏包裹层、背景光效层或切换遮罩（`position: fixed/absolute; inset: 0`）。`inspector.js` L297 `document.elementFromPoint(x, y)` 只取最顶层第 1 个 DOM，且该外层 `<div class="stage">` 恰巧在静态源码里也有 `data-gx-sid`，于是每次点击都被最外层容器截胡，点不到底下的卡片与正文。
   - **根因 C（JS 动态渲染的演示页节点无 `data-gx-sid`，直接清空代码高亮）**：许多 HTML 演示文稿或折叠组件把各页数据写在 `<script>` 的数组/JSON 或 `<template>` 中，运行时靠 `innerHTML` 动态挂载。点在这些节点上时 `sidOf(el) === null`；当前 `App.tsx` L825 一收到 `msg.dynamic === true` 就立即执行 `editorRef.current?.clearPreviewMatch()` 清空左侧高亮，或者只命中外层静态挂载点 `<div id="app">`，表现就是“只亮最表面那层外壳，点里面没反应”。
   - **根因 D（折叠展开动画后高亮框停留在旧尺寸）**：即便放行点击，`<details>` 展开或 CSS `max-height`/`transform` 过渡在 `click` 之后才完成，单次同步测量会让选中框停留在折叠前的高度。
4. **分栏比例写死 50% : 50%，无分割拖拽条**
   - `styles.css` L726 写死 `.view-split .pane { flex: 1 1 50%; }`，既没有可拖拽分割条，50% 的宽度也容易把右侧 16:9 演示稿或宽表格挤出横向滚动条/触发移动端折行。

---

### 2. HTML 左右分栏改造的具体路径设计（四步闭环）

#### 路径 1：翻转为「左代码 + 右纯净定位预览」，彻底清空右侧杂物
- **DOM 布局调整（`App.tsx` & `styles.css`）**：
  - 将 `<div className="pane pane-source">` 移到左侧（第一列），中间插入 `<div className="split-divider" />`，右侧放 `<div className="pane pane-preview">`（保持在 `view-preview` / `view-source` 下仅用 `display: none` 隐藏另一侧，**绝不卸载组件**，保证 CodeMirror 撤销历史与 iframe 展开/翻页状态在切换视图时不丢失）。
  - 在 `view === 'split'` 时：**完全不渲染** `<FloatToolbar>`、`<StylePanel>`（右侧 100% 纯净，不遮挡任何页面角落）；`<Breadcrumb>` 在分栏下也可一并隐藏，把纵向空间全留给代码和预览。
- **新增第 3 种沙箱模式 `mode = 'locate'`（`inspector.js` & `inspector-protocol.ts`）**：
  - 原有 `'browse'`（纯预览）和 `'inspect'`（重度画布编辑）不动；当 `view === 'split' && canvasMode === 'edit'` 时，`frameMode` 下发 `mode = 'locate'`。
  - 在 `'locate'` 模式下：
    - `handles`（8 个缩放块）、`grip`（拖拽把手）、`areaBox`（橡皮筋框选）、`beginEdit`（`contenteditable` 改字）、`drag`/`slide`（拖拽改排版）**全部关闭**；
    - 右侧仅保留两个 `pointer-events: none` 的轻量视觉框：鼠标悬停时的细虚线框（`hoverBox`）与点击定位后的高亮框（`selectBox`），视觉克制且完全不挡鼠标。

#### 路径 2：透传原生交互 + 深层穿透命中 + 动态节点源码回溯（彻底攻克折叠与演示 HTML）
1. **事件透传（不冻死页面交互）**：
   - 在 `'locate'` 模式下，`click`、`mousedown`、`keydown` **全部取消 `e.stopPropagation()`**，把事件完整交还给页面自身的 `<details>`、手风琴、Tab 脚本和幻灯片键盘翻页监听（`ArrowLeft/Right/Space` 在右侧聚焦时正常翻页！）。
   - **唯一需要拦截的导航边界**：仅当点击到 `<a href="...">` 且 `href` 是外部网址（`http://`/`https://`/`mailto:`）或跨文件相对路径时才 `e.preventDefault()`（防止预览 iframe 跳出当前文档变 404）；若是 `#anchor` 页内锚点、`javascript:...` 或无 `href` 的按钮/折叠条，一律原样放行！
2. **穿透表层空壳/遮罩的 `deepLocateAt(x, y, cycleStep)` 算法（`inspector.js`）**：
   - 点击时调用 `const stack = document.elementsFromPoint(x, y)` 拿到该坐标从表及里的完整 DOM 栈，按序过滤：
     1. 剔除 `[data-gx-inspector]`、`<html>`、`<body>` 及宽高为 0 的不可见节点；
     2. **智能识别并跳过“表层透明遮罩 / 全屏舞台壳”**：若栈顶候选节点满足「非媒体/表单原子控件（`img/svg/canvas/video/button/input/summary/a`）+ 自身无直接非空文本子节点（`directTextNodes.length === 0`）+（计算背景全透明 `rgba(_,_,_,0)` 且无可见边框，或面积占视口 `> 75%` 的大包装层）」，且栈下方存在更具体的内层可见元素，则自动穿透跳过该表层壳，直达下方的具体内容块！
     3. **同坐标逐层切换兜底**：记录最近一次点击坐标 `(lastX, lastY)` 与候选栈；若用户**按住 `Alt` 点击同一点**（方便在复杂嵌套卡片中想专门选中外层父卡片或下一层重叠面板），则在 `stack` 候选链中按层级循环切换，并在状态栏微提示当前选中的标签层级（如 `div.card > p`）。
3. **JS 动态生成节点的“文本/选择器 → 源码区间”二级回溯（`inspector.js` + `App.tsx`）**：
   - **情况 A（静态 HTML 折叠/演示，如 `<details>`、CSS Tab、多 `<section class="slide">`）**：因为 `instrument.ts` 在解析阶段已给所有静态标签（包括初始 `display: none` 或未展开的 `<details>` 内部标签！）全部打上了稳定的 `data-gx-sid`，只要第 1 步放行了点击让折叠展开、幻灯片切到第 2 页，用户再点展开后的任意内层段落，该节点天生自带准确的 `data-gx-sid`，直接 `revealRange` 精准标亮左侧对应行！
   - **情况 B（纯 JS 模板/数组动态渲染的演示 HTML，点击节点无 `data-gx-sid`）**：
     - 当 `deepLocateAt` 命中的最内层节点 `sidOf(el) === null` 时，不再像现在这样直接放弃清空高亮！
     - `inspector.js` 向上寻找最近的带 `sid` 静态祖先 `ancestorSid`，同时提取当前动态节点的指纹：`{ rawText: 节点内前 80 个非空白字符, id: el.id, className: el.className, tag: el.tagName, ancestorSid }` 发送给 `App.tsx`。
     - `App.tsx` 收到后执行**源码特征检索**：
       1. 若 `id` 非空，优先在源码中匹配 `id="xxx"` 或 `#xxx`；
       2. 若 `rawText` 长度 ≥ 4（例如幻灯片第 3 页标题 `"核心架构设计"`），在源码全文（天然覆盖 `<template>` 和 `<script>` 里的幻灯片配置数据字符串！）中搜索该文本片段；若命中（哪怕在 JS 数组里），直接调用 `editorRef.current.revealRange(matchStart, matchEnd, false, true)` 标亮左侧定义该内容的那一行代码！
       3. 若动态节点既无 ID 也无有效文本（如纯动态 Canvas 装饰块），再优雅兜底标亮最近的静态挂载容器 `ancestorSid`。
4. **折叠/翻页动画后的高亮框自适应刷新**：
   - 点击触发后，左侧代码**0 延迟立即滚动标亮**；右侧 `inspector.js` 在 `requestAnimationFrame` 以及 `setTimeout(..., 200)` 各补做一次 `refresh(true)`，确保 `<details>` 展开或幻灯片切换过渡动画结束后，右侧蓝色定位框严丝合缝贴合展开后的新位置。

#### 路径 3：黄金分栏比例微调与丝滑拖拽分割线
- **默认比例选型**：将默认比例从 `50% : 50%` 调整为 **左代码 `42%` : 右预览 `58%`**（实测在 1440px～1920px 屏幕下，42% 宽度约 600～800px，足以完整展示带缩进的 HTML/CSS 代码；右侧 58% 宽度约 830～1100px，能保证绝大多数响应式网页、多列 KPI 卡片和 16:9 演示页面保持桌面端完整排版而不被挤变形）。
- **可拖拽微调与防卡死关键细节**：
  - 中间插入 `.split-divider`（视觉 1px 边框色细线，热区宽 7px，悬停渐变为主题强调色，`cursor: col-resize`）；
  - **关键防踩坑点**：拖拽开始（`pointerdown`）时，必须在父容器加类名让右侧 `<iframe>` 临时设置 **`pointer-events: none`**，并在分割条上调用 `setPointerCapture(e.pointerId)`！否则鼠标往右拖快一旦滑入 iframe 区域，iframe 会吞掉鼠标移动与抬起事件，导致分割线“粘在鼠标上松不开”；
  - 限制左侧代码区比例范围 `[26%, 72%]`（最小不低于 `280px`），松手写入 `localStorage.setItem('htmlapp.splitLeftPct', ...)` 持久记忆，**双击分割线一键恢复默认 `42% : 58%`**。

---

## 四、冷启动、体积与内存优化的具体实现路径探索（P0～P3）

### P0｜系统环境层（零代码修改，收益最大）

1. **Windows Defender 目录排除（立减 20～45 秒冷启动卡顿）**
   - 路径：`Windows 安全中心 → 病毒和威胁防护 → 管理设置 → 排除项 → 添加文件夹 → D:\Lerche`（或管理员 PowerShell 一行：`Add-MpPreference -ExclusionPath "D:\Lerche"`）。
2. **本机自签名代码证书探索（发现仓库内已有现成挂钩！）**
   - **代码发现**：`apps/shell/electron-builder.cjs`（L1217–L1236）已预留了 `LERCHE_WIN_SIGN_MODE=test` 钩子（`config.win.signtoolOptions`）。虽然原仓库未附带私有的 `scripts/win-sign.cjs`，但完全可以用 Windows 自带 `New-SelfSignedCertificate -Type CodeSigningCert` 生成一张本机受信任证书，在打包时给 `Lerche.exe`、`xlsx-sidecar.exe`、`win-clipboard-helper.exe` 签名，消除 Windows 对无签名子进程的额外安全审查开销。

---

### P1｜打包死资源剥离（改动极小、零业务风险，直减 ~39～50 MB）

1. **彻底切断 16.6 MB 语音/ONNX 死资源进入 `app.asar`**
   - **精确路径**：打开 `apps/shell/electron.vite.config.ts`：
     - 删除 L21：`voice: resolve(__dirname, 'src/preload/voice.ts')`
     - 删除 L37–L38：`voice` 与 `voice-overlay` 两个 HTML 入口
     - 删除 L17 & L33：`update` 预加载与 HTML 入口（纯离线版无需更新弹窗）
   - **原理验证**：目前主进程早已移除了语音模块调用，正是 `electron.vite.config.ts` 里的多页面构建入口把 `onnxruntime-web` 的 `ort-wasm-simd-threaded-*.wasm`（14.16 MB）和 `silero-vad-v5-*.onnx`（2.22 MB）编译进了 `out/renderer/assets/`，进而被 `electron-builder` 全数打进 `app.asar`。删掉这几个死入口后，`app.asar` 体积立刻从 **49.02 MB 降到 ~32 MB**！

2. **消除 `app.asar` 内重复打包的 3.2 MB PDF Worker**
   - **精确路径**：实测 `app.asar` 内同时存在 `out/main/pdf.worker-NB1PBVQH.js`（2.23 MB）与 `out/main/chunks/pdf.worker-NB1PBVQH.js`（2.23 MB），以及两份 `pdf-B6l8FRA5.js`（0.97 MB × 2）。
   - **解决路径**：当把下述 **P2-1（PDF 转换模块动态 `import()` 懒加载）** 落地并检查 `out/main` 产物引用关系后，统一 Rollup chunk 输出路径或在 `electron-builder.cjs` 的 `files` 过滤掉未被主入口引用的重复顶层 worker 文件，安全省下 **3.2 MB**。

3. **`afterPack` 自动清理 19.37 MB Chromium 许可证大网页**
   - **精确路径**：`apps/shell/electron-builder.cjs`（L1190 `afterPack` 钩子，紧挨现有的 `locales` 裁剪逻辑下方）追加：
     ```js
     rmSync(join(context.appOutDir, 'LICENSES.chromium.html'), { force: true })
     ```
   - **收益**：安装目录直接少一个 **19.37 MB** 的无用超大 HTML。

4. **（踩坑预警）22 国内置帮助文档与韩文 HWP 引擎的取舍路径**
   - **帮助文档踩坑点**：排查 `package.json`（L30）发现工程内置了校验脚本 `tools/check-help-langs.mjs`，如果直接从源码树物理删除阿语/泰语/俄语等 `.md` 文件，跑全量校验脚本会报错。**稳妥路径**：保留源码文件不动，仅在 `apps/shell/electron.vite.config.ts` 写一个 10 行的 Rollup `load` 插件——在生产打包（`command === 'build'`）时，对非 `.zh.md` / `.zh-TW.md` / `.en.md` 的帮助文件直接返回空字符串 `export default ""`，既不破坏工程测试，又把打包体积和 hundreds 个小 chunk 清干净！
   - **韩文引擎 `rhwp_bg.wasm`（11.27 MB）**：位于 `electron-builder.cjs` L132 `assertExtraResourceSources()` 与 L935 `extraResources`。若确认不需要打开韩国 `.hwp` 文档，注释这两处即可再减 **11.27 MB**（`packages/hwp2docx` 只有在真正打开 `.hwp` 文件时才会去读该 wasm，日常零影响）。

---

### P2｜主进程与编辑器首开提速（V8 编译缓存 + 动态拆包）

1. **开启 Node 22 原生 V8 编译字节码缓存（2 行代码，极高性价比）**
   - **可行性验证**：`apps/shell/package.json` 使用 **Electron 43.8.8**（内置 Node 22+），原生提供 `node:module` 的 `enableCompileCache(cacheDir)` API，无需引入任何第三方 npm 包！
   - **精确路径**：必须在主进程加载重型业务代码之前生效——可新建一个极薄的引导入口 `apps/shell/src/main/bootstrap.ts`（仅 6 行）：
     ```ts
     import { enableCompileCache } from 'node:module'
     import { app } from 'electron'
     import { join } from 'node:path'
     try { enableCompileCache(join(app.getPath('userData'), 'v8-compile-cache')) } catch {}
     await import('./index')
     ```
   - **为什么必须用 `bootstrap.ts` 再动态 `import('./index')`？（关键技术细节！）**：
     如果在原本 15.76 MB 的 `index.ts` 第一行调 `enableCompileCache()`，此时 `index.js` 这整个 15.76 MB 单文件**已经被 V8 解析编译完了**，缓存对 `index.js` 自身根本来不及生效！通过一个不到 1 KB 的 `bootstrap.js` 先开启 `v8-compile-cache`，再动态加载主逻辑 chunk，**整块主进程代码的 V8 字节码就全部落入 `D:\Lerche\UserData\v8-compile-cache` 持久化缓存**，重启电脑后冷启动也能直接跳过 JS 语法解析与字节码编译！

2. **主进程重型转换器懒加载拆分（15.76 MB → 核心首屏大幅瘦身）**
   - **精确路径**：`apps/shell/src/main/index.ts`：
     - L308–L312 的 `./pdf2docx-local`、`./pdf2pptx-local`、`./pdf2xlsx-local`、`../../../../packages/pdf2docx/src` 目前是顶层静态导入，但实际只在 **PDF 转 Word/PPT/Excel（L7343/7527/7638）** 和 **OLE 嵌入对象预览（L614）** 时才用到；
     - L157 `@lerche/ai-provider`、L186 `@lerche/ai-search`、L486 `./updater`、L237 `./mcp/app-mcp` 在纯本地离线启动首页时完全不需要执行；
     - 将上述模块改为调用处 `await import(...)` 后，`electron-vite`（底层 Rollup）会自动把 PDFium 抽取器、OOXML 生成器、MCP SDK 等切分到 `out/main/chunks/` 下，**打开软件进首页时完全不读盘、不解析这些重模块**。

3. **编辑器渲染包按需拆包路径（首开标签页提速）**
   - **Markdown（5.73 MB）**：`mermaid.core` + 各图谱插件占了 **~2.4 MB**，`pdf.worker` + `pdf` 占 **~2.2 MB**。确保 Mermaid 仅在正文匹配到 ```` ```mermaid ```` 代码块时才动态加载渲染，打开普通 `.md` 笔记首屏 JS 解析量直接砍掉 60%+。
   - **Slides（8.11 MB）**：`three.module.js`（1.62 MB，仅 3D 模型/切换需要）与 `thesaurus-en.js`（1.09 MB，英文同义词词典）配置 Rollup 异步分包，首开普通 PPT 少解析 ~2.7 MB JS。

---

### P3｜运行期内存、I/O 与打包合并（含探明的重磅避坑点）

1. **`resources\modules` 957 个松散文件打入 ASAR 的可行性与关键陷阱（已探明！）**
   - **重磅踩坑预警**：在检查 `packages/electron-utils/src/renderer-protocol.ts`（L24–L35）时发现，`lerche` 渲染器协议当前是用 **`electron.net.fetch(pathToFileURL(file).toString())`** 读取 `resources/modules/*` 下的 HTML/JS/CSS 的！
     - Chromium 的 `net.fetch('file:///...')` 走的是浏览器底层网络栈，**不认识 Node 层的 `.asar` 虚拟归档路径**！如果直接改 `electron-builder.cjs` 把 `modules` 塞进 `app.asar`，所有 7 个编辑器打开都会直接 **404 白屏**！
   - **正确打通路径**：
     1. 先改造 `packages/electron-utils/src/renderer-protocol.ts`：用 Node 原生 `fs.promises.readFile(file)`（Electron 对 Node `fs` 做了透明 `.asar` 虚拟化支持）替代 `net.fetch(pathToFileURL(file))`，配合标准扩展名 MIME 映射表（`.html/.js/.mjs/.css/.wasm/.woff2/.ttf/.svg/.png/.json`）返回 `new Response(buf, { headers: { 'Content-Type': mime } })`；
     2. 同时确认各模块的 `preload/index.js`（Electron `BrowserWindow` / `WebContentsView` 的 `webPreferences.preload` 原生支持 `.asar` 内路径）；
     3. 验证 7 个模块开发态与打包态均加载正常后，再在 `electron-builder.cjs` 中将 `modules/*` 并入 `asar` 归档，即可把 **957 个松散文件彻底收敛为 1 个连续归档文件**，消除冷盘碎片随机读与杀毒逐文件扫描！

2. **Rust 表格引擎 `xlsx-sidecar.exe`（11 MB）空闲自动回收**
   - **精确路径**：`apps/shell/src/main/index.ts` 已现成导入了 `stopSheetsSidecar`（L273）。只需在标签页关闭回调（`tabManager` 变更与 `detachedWindow` 关闭处）检查：当活跃的 `sheets` 标签页数量变为 `0` 且无后台导出任务（`!hasActiveQueuedWorkbook()`，L254 已导出！）时，启动一个 `60_000 ms` 的 `.unref()` 定时器；若 60 秒内未再打开新表格，自动调用 `stopSheetsSidecar()` 释放后台常驻进程，下次再开 `.xlsx` 时 `sheets-main` 会自动透明拉起。

3. **异步清理 Temp 目录的“双击关联文件启动”竞态防护（关键边界细节！）**
   - **精确路径**：`apps/shell/src/main/index.ts` L8117 `sweepOwnedTempDirsSync()`。
   - **潜在竞态陷阱**：如果简单粗暴地把启动时的同步清理改成 `setTimeout(..., 2000)` 异步全删，当用户是**直接双击桌面上的一个 `.doc` / `.xls` / `.wps` 文件启动 Lerche** 时，第 0.5 秒 `openWithLastSession(pendingLaunchPaths)` 就已经在 `Temp\lerche-imports` 下生成了转换后的临时工作文件，第 2 秒异步清理一跑就会**把刚打开的文件删掉**！
   - **安全异步路径**：在进程最开头记录 `const BOOT_TIME_MS = Date.now()`；
     - **启动后延迟异步清理（`setTimeout(..., 3000)`）**：遍历目标临时子目录时，检查文件/目录的 `stat.mtimeMs < BOOT_TIME_MS - 60_000`（**只删本次启动前遗留的老旧残余**，绝不碰本次启动新生成的文件），既把 `readdir`/`rm` 移出冷启动关键路径，又 100% 杜绝误删竞态；
     - **退出时（`app.on('will-quit')`）**：所有窗口均已关闭，继续执行全量 `sweepOwnedTempDirsSync()` 清空本次运行产生的一切临时目录，保证零残留。

4. **Chromium 离线轻量化启动开关与缓存封顶**
   - **精确路径**：在 `apps/shell/src/main/index.ts` 顶层（**必须在 `app.whenReady()` 之前**）追加：
     ```ts
     app.commandLine.appendSwitch('disk-cache-size', String(50 * 1024 * 1024)) // UserData 缓存封顶 50 MB
     app.commandLine.appendSwitch('disable-background-networking')
     app.commandLine.appendSwitch('disable-component-update')
     app.commandLine.appendSwitch('disable-features', 'MediaRouter,AutofillServerCommunication')
     ```

---

## 五、分阶段落地路线建议（供你拍板勾选）

为了稳妥推进、每一步都可独立验证不返工，建议按下面 **A / B / C 三包** 来选：

| 组合包 | 包含内容 | 改动风险 | 预期直接效果 |
| :--- | :--- | :---: | :--- |
| **包 A（强烈推荐必做）**<br/>**HTML 分栏重做 + 冷启动与瘦身核心包** | • **HTML 分栏**：左代码 `42%` + 右纯净定位预览 `58%`（可拖拽记忆）+ 右侧清空全部浮层手柄 + `locate` 模式透传点击/按键 + `elementsFromPoint` 穿透表层遮罩 + 动态演示节点文本回溯定位源码<br/>• **启动加速**：`bootstrap.ts` 开启 V8 字节码持久化缓存 + 主进程 PDF 转换/AI/MCP 懒加载拆包 + Chromium 离线开关与 50 MB 缓存上限 + 带时间戳保护的异步 Temp 清理<br/>• **无损瘦身**：剥离 16.6 MB 语音/ONNX 死入口 + 去重 3.2 MB PDF Worker + `afterPack` 删除 19.4 MB `LICENSES.chromium.html` + 生产构建屏蔽非中/英帮助文档 | **低**<br/>（不动各编辑器文档排版内核） | • HTML 折叠/演示页面分栏点击定位彻底丝滑<br/>• 安装目录直减 **~40 MB+**（`app.asar` 缩减 1/3）<br/>• 主进程首屏 JS 解析大幅提速，配合 Defender 排除项冷启动压至 **2～4 秒**，另附 `xlsx-sidecar` 空闲 60s 自动回收 |
| **包 B（可选加选）**<br/>**移除韩文 HWP 引擎** | • 从 `electron-builder.cjs` 移除 `rhwp_bg.wasm` | **极低**（仅不能开韩国 `.hwp`） | 再减 **11.27 MB** 安装体积 |
| **包 C（进阶深改，可选）**<br/>**957 个模块松散文件并入 ASAR** | • 改造 `renderer-protocol.ts` 为 Node `fs.readFile` + MIME 映射，并将 `resources/modules/*` 打包进 ASAR | **中**（需逐一回归测试 7 个模块静态资源与 Worker 加载） | 消除 `resources\modules` 下 957 个零散小文件，进一步提升冷盘顺序读取效率 |
