# 开发与验证

## 环境要求

需要 macOS、Swift 编译器和 Chrome。开发推荐 Node.js 24.24.0，支持范围为 `^24.22.3 || >=26.13.1`。打包后使用应用无需单独安装 Swift。

## 常用命令

```sh
npm ci
npm test
npm run test:web
npm start
npm run desktop
npm run build:mac -- --publish never
node scripts/packaged-smoke.cjs
```

Web 和桌面开发入口会预处理已安装的客户端资源。运行 `npm ci` 可恢复依赖。应用使用独立的数据目录，开发和测试可以通过 `ZMZAI_DSH_HOME`、`ZMZAI_DESKTOP_HOME`、`ZMZAI_WORKSPACE` 指定隔离目录。设置 `ZMZAI_SESSION_EPHEMERAL=1` 可跳过钥匙串读写。不要把带本机令牌的网址复制到公开记录。

## 真机升级测试

真机升级测试在临时目录用指定的 ZIP 演练，重定向网络和最后的系统打开命令，避免更换本机已安装应用。

```sh
PACKAGED_UPDATE_ZIP=dist/ZMZAI-Code-<版本>-macOS-arm64.zip \
PACKAGED_SMOKE=1 node --test --test-name-pattern='真机安装包' electron/updater.source-test.cjs
```

## 发布维护

参见[发布、下载、更新与回滚操作手册](releases.md)。标签触发 GitHub Actions，审批通过后发布。官网和客户端使用 GitHub Releases 的同一份签名清单和安装包。
