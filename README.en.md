<p align="center">
  <img src="website/logo.png" width="64" height="64" alt="ZMZAI Code">
</p>

<h1 align="center">ZMZAI Code</h1>

<p align="center">
  <strong>Open-source desktop AI coding workbench</strong> — open a local repository, assign tasks in natural language, inspect every file diff, verify with real tests, and continue from your phone via ZMZAI Go.
</p>

<p align="center">
  <a href="README.md">简体中文</a> ·
  <a href="https://code.zmzai.cloud/en/">Website</a> ·
  <a href="https://github.com/zmzai-cloud/zmzai-code/releases/latest">Download</a> ·
  <a href="https://code.zmzai.cloud/en/features.html">Quick Start</a> ·
  <a href="https://code.zmzai.cloud/en/roadmap.html">FAQ</a> ·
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
| **Mobile Handoff (ZMZAI Go)** | **Continue sessions and approve actions from a paired phone without sharing model API keys with it** | Not built-in | Requires custom SSH / third-party wrapper |
| **Model & Cost Visibility** | Tokens per turn, Relay balance and tool usage | Fixed vendor subscription tiers | BYOK / provider API |

## Key Features

- **Local projects** — File edits and commands run on your computer. Model requests can include prompts, code and command output. The desktop sends them through Relay or to your configured provider.
- **Review changes** — Inspect diffs, command output and test results. When prompted, check the command and directory before approving. Stopping a task leaves changes already written to disk.
- **Continue from your phone** — Sign in to [ZMZAI Go](https://go.zmzai.cloud/pair) with the same account and enter the desktop pairing code. Keep the computer online to review progress, reply and handle approvals. The desktop sends model requests. Your phone receives neither model API keys nor terminal access.
- **Track usage** — Check token counts after each turn and view your Relay balance and tool usage in the app. Paid Relay tools are billed separately. Custom providers apply their own rates.
- **Safe updates & rollback**: macOS builds verify signature manifests, byte lengths, and SHA-512 before applying updates and keep the previous version for rollback.

## Desktop companions in 1.4.0

![Nine featured companions in ZMZAI Code](docs/1.4.0-yunzai/studio.png)

Open Settings → 云崽 → 管理云崽 to choose a companion. A question mark means a task needs your input. Open the floating panel to return to the conversation, track to-dos across projects, or spend stars earned from work on interactions and room decorations.

Pick a built-in design or import an image locally. To create a companion in chat, type `/yunzai` followed by a description and an optional reference image. You can preview the result before saving. Everyday companion activity runs locally. Chat creation and optional AI answers use your selected model and may incur charges.

## Diagrams and suggested replies

![A successful task advances the queue. A failure or interruption pauses it for review.](website/diagram-1.3.png)

Search for an earlier answer in Task Center, zoom in on its Mermaid diagram, switch to a hand-drawn style, copy the image or read the source.

Suggested replies are on by default. If a suggestion appears in the empty input, click it or press Tab to edit the draft, then send it yourself. The app saves the latest pending suggestion on this device. Generating a suggestion can send relevant text from the last two turns and applicable instructions to the selected provider. You may incur charges even if you ignore the suggestion. Turn it off or change the model under Settings → Conversation. Switching providers requires your confirmation.

On a paired phone, ZMZAI Go supports checking progress, continuing a conversation and reviewing approval requests. Use the desktop for diagrams and suggested replies. See the [Quick Start](https://code.zmzai.cloud/en/features.html) for the stable version.

## Real-World Verification

We run ZMZAI Code on its own updater module: restricted to test files only, with network and publish disabled, asked to add a test ensuring rollback to a version higher than current is rejected. It wrote the test and all 11 cases passed outside the workbench. See four full project evaluation logs in [docs/evaluation-1.0.0.md](docs/evaluation-1.0.0.md).

## Download & Install

Get the package for your platform and its SHA-256 checksum from the [download page](https://code.zmzai.cloud/en/download.html) or [GitHub Releases](https://github.com/zmzai-cloud/zmzai-code/releases/latest).

| Platform | Package | Notes |
| :--- | :--- | :--- |
| **macOS Apple Silicon** | `ZMZAI-Code-<version>-macOS-arm64.zip` | Unzip and drag `ZMZAI Code.app` to Applications. The build uses an ad hoc signature and is not notarized. Gatekeeper may block it on first launch. |
| **Windows x64 installer** | `ZMZAI-Code-<version>-Windows-x64-Setup.exe` | Recommended. Installs for the current user, adds desktop and Start menu shortcuts and supports removal in Windows Settings. |
| **Windows x64 portable** | `ZMZAI-Code-<version>-Windows-x64.zip` | Extract all files into a separate writable folder and run `ZMZAI Code.exe`. Existing portable installations can keep updating in place. |

Verify the SHA-256 before running or extracting the package. Both Windows editions are unsigned and require a new sign-in after you quit. Use the portable ZIP for older releases without an installer.

## Quick Start (3 Steps)

1. Launch **ZMZAI Code** and sign in with a ZMZAI account that has access to at least one Relay model. You can then add a compatible provider under Settings → Models. On macOS, the app stores your session in Keychain and does not save your password.
2. Open a local project (try a copy of a repo first) or select **Work outside a project** to use the shared default folder `~/ZMZAI Code/default-workspace`, and confirm directory permissions.
3. Run a read-only prompt first: `"Read this repository, list its entry points and test commands, and do not modify files yet."` Once model and permissions look right, ask it to edit code and run tests.

## Contributing & License

Contributions, bug reports, and feature ideas are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Licensed under [Apache-2.0](LICENSE). Uses open-source components including DeepSeek; third-party notices remain with their respective packages.
