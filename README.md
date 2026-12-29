# Lerche (v0.19.0)

**Windows PC 纯本地离线办公套件** —— 免费、无广告、零登录、纯离线断网、无后台驻留。

单程序内置 **Docs / Sheets / Slides / PDF / Markdown / HTML / Whiteboard** 七大模块，所有文档读写、公式计算、格式转换与导出均在本地完成。

- **使用说明书（离线单文件 HTML）**：[docs/Lerche使用说明书.html](docs/Lerche使用说明书.html)
- **Windows 安装包**：前往 [Releases (`v0.19.0`)](https://github.com/Suren-ViLL/Lerche/releases/tag/v0.19.0) 下载

---

## 核心特性

- **纯本地离线架构**：零账号登录、零云端同步、零遥测上报、零后台常驻；打包态双层拦截编辑器与惰性转换会话的外部 `http(s)` / `ws(s)` 请求；静默导出强制容器头校验与原子写入，防止 0 字节或伪装文件覆盖既有目标 PDF。
- **多标签动态内存架构（v0.19.0 新增）**：开启同源渲染进程共享（`--process-per-site`，同格式多文档共享单个编辑器进程与 V8 基座，全应用至多 7 个模块进程）、全七板块未编辑空白草稿 `2.5s` 自动折叠为 `~1 KB` 占位且切回即原地瞬间还原、以及静默三区（绿/黄/红区）动态内存调节器（先无损压缩缓存与隐藏 V8 堆、仅极端高载才逐一温和挂起干净标签，严格保护已编辑草稿）。同机实测：**10× 空白表格稳定内存从 `2,347.9 MiB` 降至 `517.5 MiB`（`-78.0%`，`O(1)` 平坦）**，**8× 满载表格峰值从 `2,027.8 MiB` 降至 `1,104.2 MiB`（`-45.5%`，渲染进程 `9 → 2`）**，**14× 七板块混合空白标签稳定仅 `383.5 MiB`**。
- **设置 →「集成」可视化接口管理**：设置窗口精简为 **通用 / 集成 / 关于** 三栏；支持一键安装随包离线 `skills/lerche/SKILL.md` 到本机 AI 助手目录，并内置本地 HTTP MCP 服务可视化开关（`127.0.0.1:3093`，支持端口设置、配置复制与实时日志）；**默认关闭、按需懒加载、程序退出零后台常驻**。
- **轻量启动与后台内存回收**：主进程首包瘦身 19.0%（9 个重型格式转换器按需懒加载 + `app-settings` 写穿缓存），Sheets 9 个非首屏弹窗按需懒加载（首包再降 `421.5 KB`），`xlsx-sidecar.exe` 仅在打开工作簿时按需启动且关表 20 秒自动回收；首页四角色采用独立透明 WebP 微动效，零空闲定时器。
- **七大模块与多格式兼容**：
  - **Docs**：`.docx` / `.docm` / `.dotx` / `.dotm` / `.doc` / `.dot` / `.rtf` / `.wps` / `.wpt` / `.odt` / `.ott` / `.hwpx` + Word 2003 XML；支持修订批注、可视化公式编辑器、导航大纲与多格式导出。
  - **Sheets**：`.xlsx` / `.xlsm` / `.xltx` / `.xltm` / `.xls` / `.xlt` / `.et` / `.ett` / `.csv` / `.tsv` / `.ods` / `.ots`；内置原生 Rust 表格计算引擎（`xlsx-sidecar`），支持复合日期公式实时显示与保存持久化、全角数学符号与 HTML/MHTML 伪装表格导入。
  - **Slides**：`.pptx` / `.pptm` / `.ppsx` / `.ppsm` / `.potx` / `.potm` / `.ppt` / `.pps` / `.pot` / `.dps` / `.dpt` / `.odp` / `.otp`；内置多套主题模板与演示工具。
  - **PDF**：新建未保存草稿延迟落盘（关闭零污染）、目录/缩略图/标记侧栏、批注高亮、文字编辑、页面重组、遮罩密文与数字签名。
  - **Markdown / 文本**：`.md` / `.markdown` / `.mdown` / `.mkd` / `.mkdn` / `.mdx` / `.txt` / `.json` / `.xml` / `.yaml` / `.yml` / `.ini` / `.toml` / `.log` / `.conf`；支持块级无损保存、KaTeX / Mermaid / WaveDrom 渲染、大纲侧栏与多编码自动识别。
  - **HTML / 网页存档**：`.html` / `.htm` / `.xhtml` / `.mht` / `.mhtml` / `.svg`；默认纯净预览、分栏源码联动定位与样式面板、交互态休眠保护，支持导出单文件 HTML / PDF / Word。
  - **Whiteboard**：`.board` / `.whiteboard` / `.vsdx` / `.vsdm` 无限画布、流程图与泳道绘图；低矮窗口（高度 `≤ 600px`）左侧工具栏自动切换紧凑双列网格，零内部滚动。

---

## Windows 安装包

请前往本仓库 [Releases (`v0.19.0`)](https://github.com/Suren-ViLL/Lerche/releases/tag/v0.19.0) 下载最新 Windows x64 安装程序与离线 HTML 使用说明书：

- 安装包：`Lerche.Setup.0.19.0.exe`（`116,056,324` 字节 / `110.68 MiB`）
- 安装包 SHA-256：`B093C61AEDB410A8D3B4BF6037FE8F39FD873E13C06EB0DB7F6A27EF82F5ABDF`
- 离线说明书：`Lerche-User-Manual.html`（`66,443` 字节，SHA-256：`7D899BAF82EDC200650565DE68CAF7CE17B620E9026039195C503826585136E7`）

---

## 本地开发与构建（Windows x64）

```powershell
# 1. 安装依赖（版本由 package-lock.json 锁定）
npm.cmd ci --no-audit --no-fund

# 2. 编译各编辑器模块（无 MSVC / Rust 环境时 sheets 直接使用 electron-vite 构建，复用预编译原生二进制）
npm.cmd run build -w @lerche/docs
npm.cmd run build -w @lerche/slides
npm.cmd run build -w @lerche/pdf
npm.cmd run build -w @lerche/markdown
npm.cmd run build -w @lerche/html
npm.cmd run build -w @lerche/whiteboard
npm.cmd exec -w @lerche/sheets -- electron-vite build

# 3. 生成第三方许可声明、编译 Shell 并打包 NSIS 安装包
npm.cmd run notices -w @lerche/shell
npm.cmd run build -w @lerche/shell
Push-Location apps\shell; ..\..\node_modules\.bin\electron-builder.cmd --win --x64 --config electron-builder.cjs; Pop-Location
```

> 仓库内置 `apps/sheets/native/xlsx-engine/target/release/xlsx-sidecar.exe` 预编译二进制，便于在未安装 Visual Studio C++ Build Tools / Rust 工具链的 Windows 机器上直接重新打包。

---

## 开源许可

本项目采用 [Apache License 2.0](LICENSE) 开源许可，第三方组件许可详见 [NOTICE](NOTICE) 及打包生成的 `THIRD-PARTY-NOTICES.txt`。
