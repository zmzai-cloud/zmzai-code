# ZMZAI Code（macOS 调试版）

ZMZAI Code 是一个基于开源组件构建的桌面 Agent 工作台，默认中文，使用 Muzhi 登录和 Relay 模型；不迁移历史会话。当前仅构建 Apple Silicon macOS 调试版。

首次安装请从 [ZMZAI Code 0.1.5 调试版](https://github.com/zmzai-cloud/zmzai-code/releases/tag/zmzai-code-v0.1.5) 下载 Apple Silicon 安装包。已安装的用户也可以在应用菜单中检查更新。GitHub Releases 中标记为 Latest 的 Lectern 属于历史产品线。

## 运行

兼容旧版更新器的本地产物位于 `dist/mac-arm64/Lectern.app`，应用显示名为 ZMZAI Code；打开后使用 Muzhi 账号登录。账号密码不保存，登录会话存储在 macOS 钥匙串中。应用菜单提供退出登录、检查更新、重启并更新和回滚上一版本。工作台数据保存在 `~/Library/Application Support/zmzai-dsh`，Electron 自身数据位于 `~/Library/Application Support/zmzai-dsh-desktop`，与旧版 Lectern 分离。运行中会话过期时，需重启并重新登录。

调试包使用 ad-hoc 签名，**未通过 Apple Developer ID 签名和公证**，首次打开可能被 macOS 拦截，不应当被描述为可信的正式发行版。只验证了 Apple Silicon，不支持将此包作为 Windows 版本。

## 开发与构建

构建需要 macOS、Node.js 24.9 或更新版本和 Swift 编译工具；运行打包后的应用不需要 Swift 编译器。

```sh
npm ci
npm test
npm run desktop
npm run build:mac
```

构建使用本地 `node_modules/electron/dist` 中的 Electron 运行时，预编译钥匙串助手，并在生成 ZIP 前执行 ad-hoc 签名和严格签名验证。Web 调试入口为 `npm start`，其退出登录命令为 `npm run logout`。

macOS 的显示名由 `CFBundleDisplayName` 设置为 ZMZAI Code。`productName` 和 `CFBundleName` 使用 Lectern，供 Electron 定位 `Lectern Helper.app` 及其 Renderer 等子进程。安装和更新脚本使用 `/Applications/Lectern.app`。

## 调试更新与回滚

调试版只检查 `releases/lectern-dsh/`，不读取或覆盖旧版稳定更新通道。客户端下载并验证 SHA-512 和长度，应用退出后安装，并保留上一版应用；菜单可手动回滚上一版。发布脚本先上传版本文件并从公网回读校验，备份旧清单后才更新通道清单。

```sh
node scripts/publish-debug.mjs publish --debug
node scripts/publish-debug.mjs rollback <备份对象键> <当前版本> --debug
node scripts/publish-debug.mjs withdraw <当前版本> --debug
```

脚本默认读取旧项目中本机的 `.env.release`，也可使用 `LECTERN_RELEASE_CONFIG` 指定配置文件；不要把凭据写入仓库。首次发布没有旧清单时可撤下当前清单。清单回退或撤下只影响尚未更新的客户端；已经安装新版的用户需要使用应用菜单中的本地回滚。调试通道不具备 Developer ID 或公证保障，也不替代多平台正式发布验收。

## 开源说明

本项目使用 DeepSeek Harness 等开源组件，相关许可和版权声明以各依赖包附带的文件为准。
