#!/usr/bin/env bash
# An empty list is valid before the first stable release. API errors must fail closed.
set -euo pipefail
rows=$(gh release list --repo zmzai-cloud/zmzai-code --exclude-pre-releases --exclude-drafts --limit 100 --json tagName,isLatest)
node -e '
  const rows = JSON.parse(process.argv[1]);
  if (rows.length) {
    const latest = rows.find(r => r.isLatest);
    if (!latest) throw Error("找不到 GitHub Latest，停止发布");
    console.log(latest.tagName);
  }
' "$rows"
