# Lerche (v0.17.2)

**Windows PC 纯本地离线办公套件** —— 免费、无广告、零登录、纯离线断网、无后台驻留。

单程序内置 **Docs / Sheets / Slides / PDF / Markdown / HTML / Whiteboard** 七大模块，所有文档读写、公式计算、格式转换与导出均在本地完成。

- **使用说明书（离线单文件 HTML）**：[docs/Lerche使用说明书.html](docs/Lerche使用说明书.html)
- **Windows 安装包**：前往 [Releases (`v0.17.2`)](https://github.com/Suren-ViLL/Lerche/releases/tag/v0.17.2) 下载

---

## 核心特性

- **纯本地离线架构**：零账号登录、零云端同步、零遥测上报、零后台常驻；打包态双层拦截编辑器与惰性转换会话的外部 `http(s)` / `ws(s)` 请求；支持静默导出原子暂存与容器头校验，防止 0 字节或伪装文件覆盖既有导出目标。
- **低内存多标签休眠**：7 大编辑器统一接入 `onTabHidden` 后台缓存释放，并支持空闲标签自动休眠回收（7 模块同开休眠可释放约 48%–50% 私有内存提交量）；首页四角色横幅采用独立透明 WebP 微动效，零空闲定时器与零常驻循环。
- **七大模块与多格式兼容**：
  - **Docs**：`.docx` / `.docm` / `.dotx` / `.dotm` / `.doc` / `.dot` / `.rtf` / `.wps` / `.wpt` / `.odt` / `.ott` / `.hwpx` + Word 2003 XML；支持修订批注、可视化公式编辑器、导航大纲与多格式导出。
  - **Sheets**：`.xlsx` / `.xlsm` / `.xltx` / `.xltm` / `.xls` / `.xlt` / `.et` / `.ett` / `.csv` / `.tsv` / `.ods` / `.ots`；内置原生 Rust 表格计算引擎（`xlsx-sidecar`），支持复合日期公式实时显示与保存持久化、全角数学符号与 HTML/MHTML 伪装表格导入。
  - **Slides**：`.pptx` / `.pptm` / `.ppsx` / `.ppsm` / `.potx` / `.potm` / `.ppt` / `.pps` / `.pot` / `.dps` / `.dpt` / `.odp` / `.otp`；内置多套主题模板与演示工具。
  - **PDF**：新建未保存草稿延迟落盘（关闭零污染）、目录/缩略图/标记侧栏、批注高亮、文字编辑、页面重组、遮罩密文与数字签名。
  - **Markdown / 文本**：`.md` / `.markdown` / `.mdown` / `.mkd` / `.mkdn` / `.mdx` / `.txt` / `.json` / `.xml` / `.yaml` / `.yml` / `.ini` / `.toml` / `.log` / `.conf`；支持块级无损保存、KaTeX / Mermaid / WaveDrom 渲染、大纲侧栏与多编码自动识别。
  - **HTML / 网页存档**：`.html` / `.htm` / `.xhtml` / `.mht` / `.mhtml` / `.svg`；默认纯净预览、分栏源码联动定位与样式面板、交互态休眠保护，支持导出单文件 HTML / PDF / Word。
  - **Whiteboard**：`.board` / `.whiteboard` / `.vsdx` / `.vsdm` 无限画布、流程图与泳道绘图。

---

## Windows 安装包

请前往本仓库 [Releases (`v0.17.2`)](https://github.com/Suren-ViLL/Lerche/releases/tag/v0.17.2) 下载最新 Windows x64 安装程序与离线 HTML 使用说明书：

- 安装包：`Lerche Setup 0.17.2.exe`（`115,995,032` 字节 / `110.62 MiB`）
- SHA-256：`B820F7387D65361263823510F9606628B35E56B4AD665823BDA9CBA7FF693CD6`

---

## 本地开发与构建（Windows x64）

```powershell
# 1. 安装依赖（版本由 package-lock.json 锁定）
npm.cmd ci --prefer-offline --no-audit --no-fund

# 2. 编译各编辑器模块（无 MSVC / Rust 环境时 sheets 直接使用 electron-vite 构建，复用预编译原生二进制）
npm.cmd run build -w @lerche/docs
npm.cmd run build -w @lerche/slides
npm.cmd run build -w @lerche/pdf
npm.cmd run build -w @lerche/markdown
npm.cmd run build -w @lerche/html
npm.cmd run build -w @lerche/whiteboard
npm.cmd exec -w @lerche/sheets -- electron-vite build
npm.cmd run build -w @lerche/cli

# 3. 生成第三方许可声明、编译 Shell 并打包 NSIS 安装包
npm.cmd run notices -w @lerche/shell
npm.cmd run build -w @lerche/shell
Push-Location apps\shell; ..\..\node_modules\.bin\electron-builder.cmd --win; Pop-Location
```

> 仓库内置 `apps/sheets/native/*/target/release/*.exe` 与 `packages/pdf2docx/ocr-helper/win-ocr.exe` 预编译二进制，便于在未安装 Visual Studio C++ Build Tools / Rust 工具链的 Windows 机器上直接重新打包。

---

## 开源许可

本项目采用 [Apache License 2.0](LICENSE) 开源许可，第三方组件许可详见 [NOTICE](NOTICE) 及打包生成的 `THIRD-PARTY-NOTICES.txt`。
