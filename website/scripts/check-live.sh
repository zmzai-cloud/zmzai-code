#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
site=https://code.zmzai.cloud
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
rev=$(python3 -c 'import json; print(json.load(open("release.json"))["asset_rev"])')
check_file() {
  curl --retry-all-errors --retry 3 -fsS --compressed --max-time 25 "$site/$1" -o "$tmp"
  cmp "$2" "$tmp"
  printf 'OK /%s\n' "$1"
}
check_file '' index.html
check_file 'liveshare/' liveshare/index.html
tar -tzf site.tgz | while IFS= read -r file; do
  check_file "$file" "$file"
done
for file in download.html theme.css theme.js sky.png workbench.png og-image.png; do
  check_file "$file?v=$rev" "$file"
done
code=$(curl --retry-all-errors --retry 3 -sS --compressed --max-time 25 -o "$tmp" -w '%{http_code}' "$site/__missing-page__")
test "$code" = 404
cmp 404.html "$tmp"
curl --retry-all-errors --retry 3 -fsSI --max-time 25 -H 'Accept-Encoding: gzip' "$site/theme.css" > "$tmp"
grep -qi 'content-encoding: gzip' "$tmp"
grep -qi 'cache-control:.*immutable' "$tmp"
echo 'OK 404 / gzip / immutable'
