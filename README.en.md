<p align="center">
  <img src="website/logo.png" width="64" height="64" alt="ZMZAI Code">
</p>

<h1 align="center">ZMZAI Code</h1>

<p align="center">
  <strong>Open-source desktop AI coding workbench</strong> — open a local repository, assign tasks in natural language, inspect every file diff, verify with real tests, and continue from your phone via ZMZAI Go.
</p>

<p align="center">
  <a href="README.md">简体中文</a> ·
  <a href="https://code.zmzai.cloud">Website</a> ·
  <a href="https://github.com/zmzai-cloud/zmzai-code/releases/latest">Download</a> ·
  <a href="https://code.zmzai.cloud/features.html">Quick Start</a> ·
  <a href="https://code.zmzai.cloud/roadmap.html">FAQ & Roadmap</a> ·
  <a href="https://github.com/zmzai-cloud/zmzai-code/issues">Issues</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-blue.svg" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-black.svg" alt="macOS Apple Silicon">
  <img src="https://img.shields.io/badge/Windows-x64-0078D4.svg" alt="Windows x64">
</p>

![ZMZAI Code Workbench: adding rollback rejection tests and passing all 11 test cases](website/workbench.png)

## Why ZMZAI Code?

Most AI coding setups either lock you inside a proprietary IDE fork or run opaque edits in a terminal without a clean diff & approval trail. **ZMZAI Code** gives you a dedicated, open-source desktop workbench focused on **inspectable diffs, explicit command approval, verifiable test receipts, and seamless mobile handoff**.

| Capability | ZMZAI Code (Open Source) | Cursor / Windsurf | Terminal Agents (CLI) |
| :--- | :--- | :--- | :--- |
| **License & Transparency** | **Apache-2.0 open source** | Proprietary closed-source | Mixed (some open source) |
| **Local-First Workspace** | Local files, local diffs, local command execution | Local files + proprietary cloud features | Local files |
| **Visual Diff & Command Approval** | **Built-in GUI diff review + explicit directory/command approval** | IDE-integrated | Terminal text output |
| **Mobile Handoff (ZMZAI Go)** | **Continue sessions & approve actions from phone (`go.zmzai.cloud`), keys stay on desktop** | Not built-in | Requires custom SSH / third-party wrapper |
| **Model & Cost Visibility** | Unified Relay multi-model routing + per-task token & tool-call breakdown | Fixed vendor subscription tiers | BYOK / provider API |

## Key Features

- **Local repository, natural language tasks**: Start read-only (`"Read this repo, list entrypoints and test commands, don't edit files yet"`), then move to bug fixes, refactors, and test generation. All files, diffs, and commands run locally.
- **Inspectable execution & verifiable receipts**: Every run surfaces file diffs, command output, and test results. Destructive or elevated commands require explicit approval; interrupting a run preserves already-written edits cleanly.
- **Continue from your phone with ZMZAI Go**: Pair `go.zmzai.cloud` on mobile with your desktop pairing code to monitor progress, reply, and approve pending commands while away from your desk. Model calls, billing, and API keys stay strictly on your computer; remote arbitrary shell is disabled.
- **Unified models & transparent usage**: Sign in with a ZMZAI account to select Relay models and reasoning effort, with clear balance, token usage, and tool-call breakdowns.
- **Safe updates & rollback**: macOS builds verify signature manifests, byte lengths, and SHA-512 before applying updates and keep the previous version for rollback.

## Real-World Verification

We run ZMZAI Code on its own updater module: restricted to test files only, with network and publish disabled, asked to add a test ensuring rollback to a version higher than current is rejected. It wrote the test and all 11 cases passed outside the workbench. See four full project evaluation logs in [docs/evaluation-1.0.0.md](docs/evaluation-1.0.0.md).

## Download & Install

Official installers are published on [GitHub Releases](https://github.com/zmzai-cloud/zmzai-code/releases/latest) with file sizes and SHA-256 checksums, or via [code.zmzai.cloud/download.html](https://code.zmzai.cloud/download.html).

| Platform | Package | Notes |
| :--- | :--- | :--- |
| **macOS Apple Silicon** | `ZMZAI-Code-<version>-macOS-arm64.zip` | Unzip and drag `ZMZAI Code.app` to Applications. Currently ad-hoc signed (not yet Apple Developer ID notarized), so macOS Gatekeeper may prompt on first launch. |
| **Windows x64** | `ZMZAI-Code-<version>-Windows-x64.zip` | Portable build: extract all files and run `ZMZAI Code.exe`. Unsigned; requires re-login after exit. |

Verify the ZIP's SHA-256 against the release checksum before extracting.

## Quick Start (3 Steps)

1. Install and launch **ZMZAI Code**, then sign in with your ZMZAI account (macOS sessions are stored in Keychain; passwords are not saved by the app).
2. Open a local project (try a copy of a repo first) or use the default workspace `~/ZMZAI Code/default-workspace`, and confirm directory permissions.
3. Run a read-only prompt first: `"Read this repository, list its entry points and test commands, and do not modify files yet."` Once model and permissions look right, ask it to edit code and run tests.

## Contributing & License

Contributions, bug reports, and feature ideas are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Licensed under [Apache-2.0](LICENSE). Uses open-source components including DeepSeek; third-party notices remain with their respective packages.
