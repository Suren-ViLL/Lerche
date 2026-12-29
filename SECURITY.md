# Security Policy

## Reporting a Vulnerability

Please report suspected vulnerabilities privately via GitHub's
[private vulnerability reporting](https://github.com/Suren-ViLL/Lerche/security/advisories/new)
on this repository rather than opening a public issue.

## Process & Network Security Posture

- Every document window and tab view runs with full Electron renderer lockdown:
  `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- Renderers communicate with the main process exclusively through typed, validated IPC channels.
- Packaged builds block outbound `http(s)` and `ws(s)` requests from editor sessions and hidden conversion windows.
- Every `shell.openExternal` call passes through `@lerche/electron-utils` (`safeExternalUrl`) with strict protocol allowlisting.
- Temporary draft/session directories reject symlinks and enforce path containment before cleanup.
