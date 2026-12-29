#!/bin/sh
# Explicit opt-in. Do not use a live Relay URL, auth session or database.
set -eu
unset CDPATH
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[ "$#" = 0 ] || fail 'Usage: sh scripts/billing-check/run.sh'
here=$(cd -P "$(dirname "$0")" && pwd)
code=$(cd -P "$here/../.." && pwd)
relay=$(cd -P "$code/../zmzai-relay" && pwd) || fail 'Missing sibling checkout zmzai-relay'
node=$(command -v node) || fail 'Node 24 required'
mongo=$(command -v mongod) || fail 'Local mongod required'
[ -f "$relay/node_modules/vitest/vitest.mjs" ] && [ -d "$code/node_modules" ] ||
  fail 'Install Code and Relay dependencies before running this check'
case "$(uname -s)" in
  Darwin)
    [ -x /usr/bin/sandbox-exec ] || fail 'Loopback sandbox unavailable'
    set -- /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
    ;;
  Linux)
    command -v unshare >/dev/null && command -v ip >/dev/null || fail 'Network namespaces and iproute2 required'
    set -- unshare -Urn -- /bin/sh -ec 'ip link set lo up; exec "$@"' isolated
    ;;
  *) fail 'Cannot guarantee loopback isolation on this platform' ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/code-billing.XXXXXXXX")
work=$(cd -P "$work" && pwd)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$work/home" "$work/tmp" "$work/bin"
cd "$work"
env -i HOME="$work/home" TMPDIR="$work/tmp" NODE_NO_WARNINGS=1 NO_COLOR=1 \
  PATH="$work/bin:$(dirname "$node"):/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  MONGO_EXEC="$mongo" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 \
  GIT_ALLOW_PROTOCOL=file GIT_NO_LAZY_FETCH=1 "$@" /bin/sh -es -- "$code" "$relay" <<'ISOLATED'
umask 077
code=$1
relay=$2
node -e 'const [major,minor,patch]=process.versions.node.split(".").map(Number); if (major!==24 || minor<22 || (minor===22 && patch<3)){console.error("Node 24.22.3+ (24.x) required");process.exit(1)}'
CODE_REV=$(git -C "$code" rev-parse --verify HEAD)
RELAY_REV=3db8c1f7577babdeea105e9146d526589a385cb7
export CODE_REV RELAY_REV
mkdir code relay relay/node_modules
git -C "$code" archive --output="$PWD/code.tar" "$CODE_REV" -- package.json artifact-share.mjs \
  blog-gateway.mjs conversation-options.mjs diagnostics.mjs image-history.mjs model-settings.mjs \
  relay-mcp.mjs relay-model-refresh.mjs reply-cache.mjs reply-model.mjs reply-service.mjs \
  vision.mjs visual-guidance.mjs
git -C "$relay" archive --output="$PWD/relay.tar" "$RELAY_REV" -- app/api/v1/chat/completions app/api/responses \
  config lib providers scripts/lib tests/chat-budget.test.ts tests/mongo-replica.ts \
  vitest.config.mts package.json tsconfig.json
tar -xf code.tar -C code
tar -xf relay.tar -C relay
cp "$code/scripts/billing-check/driver.mjs" code/driver.mjs
cp "$code/scripts/billing-check/relay.mjs" relay/tests/code-billing.test.mjs
ln -s "$code/node_modules" code/node_modules
# Keep Vitest's mutable cache in the disposable copy, next to package links.
for dep in "$relay/node_modules/"*; do ln -s "$dep" relay/node_modules/; done
printf '%s\n' '#!/bin/sh' 'exec "$MONGO_EXEC" --nounixsocket "$@"' > bin/mongod
chmod 700 bin/mongod
cd relay
if ! node node_modules/vitest/vitest.mjs run --no-file-parallelism --maxWorkers=1 \
   --reporter=json --outputFile=../report.json tests/chat-budget.test.ts tests/code-billing.test.mjs > ../test.log 2>&1; then
  echo 'Local billing check failed. No data exported.' >&2
  if [ -f ../report.json ]; then
    node -e 'const r=require("../report.json");console.error({passed:r.numPassedTests,failed:r.numFailedTests})'
  fi
  exit 1
fi
node -e '
const {numPassedTests, numTotalTests} = require("../report.json");
if (numPassedTests !== 18 || numTotalTests !== 18) throw new Error("Expected 17 Relay tests and 1 Code integration test");
console.log(JSON.stringify({testsPassed: numPassedTests, ...require("../synthetic-summary.json")}, null, 2));
'
ISOLATED
