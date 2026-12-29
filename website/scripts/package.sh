#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# 仅打包公开文件，排除编辑源文件、脚本和 macOS 元数据。
screenshots=(workbench.png)
if grep -q 'src="/diagram-1.3.png"' features.html en/features.html; then
  screenshots+=(diagram-1.3.png)
fi
COPYFILE_DISABLE=1 tar -czf site.tgz \
  index.html en/index.html en/why.html en/features.html en/roadmap.html en/download.html \
  features.html why.html roadmap.html changelog.html download.html 404.html \
  theme.css theme.js favicon.png apple-touch-icon.png og-image.png logo.png sky.png "${screenshots[@]}" \
  robots.txt sitemap.xml fonts/*.woff2 \
  liveshare/index.html liveshare/viewer.css liveshare/viewer.js
