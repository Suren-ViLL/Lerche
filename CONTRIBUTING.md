# Contributing to Lerche

Thanks for your interest in contributing to **Lerche** (`https://github.com/Suren-ViLL/Lerche`).

## Repository Layout

- `apps/*` — Electron applications (`docs`, `sheets`, `slides`, `pdf`, `markdown`, `html`, `whiteboard`, `shell`), each an npm workspace with `src/main`, `src/renderer`, and `tests/`.
- `packages/*` — Pure TypeScript engines and shared packages (`docx-engine`, `pptx-engine`, `pptx-render`, `pdf2docx`, `html2docx`, `doc2docx`, `hwp2docx`, `ppt2pptx`, `vsdx-reader`, `xlsx-gateway`, `i18n`, `ui`, `electron-utils`, `cli`, etc.).
- `apps/sheets/native/xlsx-engine` — Native Rust spreadsheet sidecar (`xlsx-sidecar.exe`) for high-fidelity `.xlsx` calculation and I/O.

## Local Verification

```powershell
# Typecheck a workspace
npm.cmd run typecheck -w @lerche/shell

# Run unit tests
npm.cmd test -w @lerche/shell
npm.cmd test -w @lerche/electron-utils
npm.cmd test -w @lerche/markdown
npm.cmd test -w @lerche/html
npm.cmd test -w @lerche/whiteboard
```

## Pull Request Guidelines

- Keep changes focused and include unit tests or reproduction scripts for bug fixes.
- Preserve Lerche's offline-first guarantees: do not introduce outbound network calls, login walls, or telemetry.
- Ensure file open/save and export paths keep atomic writes and zero temp-file pollution.
