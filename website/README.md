# ZMZAI Code 官网

当前提供中文 macOS Apple Silicon 调试版。站点继续使用 [原有域名](https://lectern.zmzai.cloud) 和历史页面路径。应用源码与发布记录见 [zmzai-cloud/zmzai-code](https://github.com/zmzai-cloud/zmzai-code)。

## 修改与预览

编辑 `pages/` 下的页面和共享布局。首页的订单免邮任务是本地交互示例，切换会话不会请求模型。功能页 workbench.png 为实际桌面截图，替换时注意核对账号和路径等信息。主视觉 sky.png 为原创生成插画。使用指南、常见问题和更新日志保留原有 URL。页面头信息、下载地址、站点地图和缓存版本由 `release.json` 统一生成。

先从仓库根目录进入 `website/`，使用 Python 3.9 或更新版本运行以下命令。生成的 HTML、站点地图和字体需要一起提交。任何样式、脚本改动都要递增 `asset_rev`，避免浏览器继续使用长期缓存的文件。

```sh
cd website
python3 scripts/sync-version.py
./scripts/build-fonts.sh
python3 scripts/check-release.py
./scripts/guard-pollution.sh --check
python3 -m http.server 47419 --bind 127.0.0.1
```

本地打开 [首页](http://127.0.0.1:47419/)。如需更新分享图，在浏览器中以 1200 × 630、1 倍像素比截取 [分享模板](http://127.0.0.1:47419/assets/og-image.html)，保存为 `og-image.png`。

安装了 Chrome 和 Playwright 时，可在另一个终端运行 `node scripts/check-ui.cjs`。可通过 `NODE_PATH` 指向已安装 Playwright 的 node_modules。该脚本覆盖七个页面，检查六种屏宽、移动菜单、复制、任务记录切换、下载入口、常见问题和禁用脚本时的内容，截图在未入库的 `_archive/checks/` 中。

## 更新安装包

1. 确认应用构建、外部 ZIP 的字节数与摘要已独立核对，GitHub 对应发布页可用。官网主链接使用 GitHub Release 的同名 ZIP，国内备用链接使用 OSS。两个渠道必须发布同一文件。当前下载渠道为调试版，未通过 Apple Developer ID 签名或公证。
2. 修改 `release.json` 中的 `version`、`release_date`、`release_note` 与 `asset_rev`。将原版本说明移到 `pages/changelog.html` 的「此前版本」中。版本号用于构造品牌 ZIP 直链及 `zmzai-code-v<版本>` 标签链接。
3. 从本地对应版本的 ZIP 导入文件长度和 SHA-256，再运行检查。发布流程会在链接缺失或长度不一致时停止。

```sh
python3 scripts/sync-version.py --artifact /path/to/ZMZAI-Code-1.0.0-macOS-arm64.zip
./scripts/build-fonts.sh
python3 scripts/check-release.py --live
git diff --check
```

## 部署与回滚

[官网工作流](../.github/workflows/website.yml) 在 PR 上校验。合入 `main` 时，仅官网目录或官网工作流的改动触发静态发布。部署包包含七个页面、样式、脚本、公开图片、字体、站点地图和 robots.txt。官网部署不会上传应用、修改更新清单或创建桌面版发布。

生产环境 `website-production` 限定在 `main` 分支。环境变量 `WEBSITE_HOST` 指向静态站点，环境机密 `WEBSITE_KNOWN_HOSTS` 和 `WEBSITE_DEPLOY_KEY` 分别用于校验服务器和调用受限接收器。发布后运行 `./scripts/check-live.sh`，逐文件比对线上内容，并检查 404、压缩和缓存头。

如需回退，在 [Code website](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/website.yml) 选择 Run workflow，分支选 `main`，在 `revision` 填入曾成功部署的完整 40 位提交 SHA。工作流只接受当前分支历史中包含官网的版本，并重新验证下载地址。留空可恢复当前版本。回滚只影响线上静态文件，下一次官网改动前应将修复同步回主分支。

迁移前的提交记录保存在 [原官网仓库](https://github.com/zmzai-cloud/zmzai-code-site/tree/5a278143ad8d712cccd9c2150e62cd42bea7f6ba)。
