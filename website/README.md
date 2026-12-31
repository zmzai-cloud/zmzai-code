# ZMZAI Code 官网

官网支持待发布和已发布两种状态。[官网](https://code.zmzai.cloud) 保留历史页面路径。应用源码与发布记录见 [zmzai-cloud/zmzai-code](https://github.com/zmzai-cloud/zmzai-code)。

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

安装了 Chrome 和 Playwright 时，可在另一个终端运行 `node scripts/check-ui.cjs`。可通过 `NODE_PATH` 指向已安装 Playwright 的 node_modules。该脚本覆盖七个中文页面和五个英文页面，检查六种屏宽、语言切换、移动菜单、复制、任务记录切换、下载入口、常见问题和禁用脚本时的内容，截图在未入库的 `_archive/checks/` 中。

## 更新安装包

按版本展示的段落使用独立的 `<!-- since 1.3.0 -->` 和 `<!-- end since -->` 行包围，起止注释放在行首，避免和下载状态标记嵌套。中英文快速上手页的图表与推荐说明仅随 1.3.0 及后续正式版展示。静态包仅在生成页引用时收录 `diagram-1.3.png`。未发布或回退旧版时，两种语言的文案和配图一起撤下。见[候选素材与复验](../docs/1.3.0-delivery-check.md)。

未发布时，仓库内的 `release.json` 保持空版本。首页和下载页显示「即将上线」，更新日志不显示旧版记录。正式版标签使用 `zmzai-code-v<版本>`。macOS 附件为 `ZMZAI-Code-<版本>-macOS-arm64.zip`。Windows 默认提供 `ZMZAI-Code-<版本>-Windows-x64-Setup.exe`，同时保留 `ZMZAI-Code-<版本>-Windows-x64.zip` 便携版。

Windows 安装版由签名清单中的附件决定。生成的 `release.json` 中，`win_setup_size` 和 `win_setup_sha256` 对应 EXE，`win_size` 和 `win_sha256` 始终对应 ZIP。仅在安装版可用时展示的内容用 `<!-- setup -->` 和 `<!-- end setup -->` 包围。回退到没有安装版的旧版时，中英文页面自动恢复 Windows ZIP 下载。正式部署前要求 GitHub 附件和签名清单中的安装版同时存在或同时缺省，并逐包核对大小及校验值。

发布正式版后，官网工作流从主分支生成页面。部署前检查 GitHub 最新正式版的附件、大小和校验值。验证通过后仅显示该版更新说明和下载地址。草稿和预发布版本不会开启下载。使用 GitHub Actions 默认令牌创建发布时，发布工作流需显式触发主分支的 `website.yml`。

## 部署与回滚

[官网工作流](../.github/workflows/website.yml) 在 PR 上校验。合入 `main` 时，仅官网目录或官网工作流的改动触发静态发布。部署包包含十二个中英文页面、样式、脚本、公开图片、字体、站点地图和 robots.txt。官网部署不会上传应用、修改更新清单或创建桌面版发布。

生产环境 `website-production` 限定在 `main` 分支。环境变量 `WEBSITE_HOST` 指向静态站点，环境机密 `WEBSITE_KNOWN_HOSTS` 和 `WEBSITE_DEPLOY_KEY` 分别用于校验服务器和调用受限接收器。发布后运行 `./scripts/check-live.sh`，逐文件比对线上内容，并检查 404、压缩和缓存头。

如需回退，在 [Code website](https://github.com/zmzai-cloud/zmzai-code/actions/workflows/website.yml) 选择 Run workflow，分支选 `main`，在 `revision` 填入曾成功部署的完整 40 位提交 SHA。工作流只接受当前分支历史中包含官网的版本，并重新验证下载地址。留空可恢复当前版本。回滚只影响线上静态文件，下一次官网改动前应将修复同步回主分支。

迁移前的提交记录保存在 [原官网仓库](https://github.com/zmzai-cloud/zmzai-code-site/tree/5a278143ad8d712cccd9c2150e62cd42bea7f6ba)。
