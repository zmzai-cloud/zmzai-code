#!/bin/sh
# Run from the Code checkout. No credentials or live services are needed.
set -eu
umask 077
if [ "$#" -gt 2 ]; then
  echo 'Usage: sh scripts/auth-check/run.sh [auth-checkout] [auth-revision]' >&2
  exit 2
fi
AUTH_DIR="$(cd -P "${1:-../zmzai-auth}" && pwd)"
SCRIPT_DIR="$(cd -P "$(dirname "$0")" && pwd)"
export PATH="$(dirname "$(command -v node)"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
TMP="$(mktemp -d /private/tmp/zmzai-code-auth.XXXXXXXX)"
cleanup() {
  # Only the fresh private directory created by this run. Do not follow symlinks.
  /usr/bin/find -P "$TMP" -depth -delete
}
trap cleanup EXIT
cd "$TMP"
env -i HOME="$TMP" TMPDIR="$TMP" PATH="$PATH" LANG=en_US.UTF-8 \
  /usr/bin/sandbox-exec -f "$SCRIPT_DIR/loopback.sb" node "$SCRIPT_DIR/verify-auth.mjs" "$AUTH_DIR" "${2:-e9b43d9}"
