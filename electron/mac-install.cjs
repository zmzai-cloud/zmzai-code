const { basename, dirname, join } = require('node:path');
const { lstatSync } = require('node:fs');

const APP = 'ZMZAI Code.app';
function shq(value) { return "'" + String(value).replaceAll("'", "'\\''") + "'"; }
function backupPath(profile) { return join(profile, 'updates', 'rollback.noindex', 'previous.zip'); }
function hasBackup(profile) {
  try { return lstatSync(backupPath(profile)).isFile(); } catch { return false; }
}

// 本机安装和退出更新共用一份事务。临时应用和目标在同一卷，回滚 ZIP 只在落位成功后替换。
// 若恢复旧应用也失败，保留唯一可恢复的原件并在日志中记录位置。
function macInstallScript({ root, profile, source, version, mode, preference, sha512 }) {
  if (basename(root) !== APP || !['install', 'update', 'rollback'].includes(mode)) throw Error('安装参数无效');
  const backup = backupPath(profile);
  const rollback = mode === 'rollback';
  const fresh = mode === 'install';
  const input = rollback ? backup : source;
  const commands = [
    'set -eu', 'umask 077',
    'root=' + shq(root),
    'input=' + shq(input),
    'backup=' + shq(backup),
    'test ! -L "$root" && test ! -L "$input" || exit 1',
    fresh ? 'test ! -e "$root"' : 'test -d "$root"',
    'stage=$(mktemp -d ' + shq(join(dirname(root), '.zmzai-install.XXXXXXXX')) + ')',
    'pending=""',
    'displaced=no',
    'cleanup() {',
    '  if [ -n "$pending" ]; then rm -f "$pending"; fi',
    '  if [ "$displaced" = yes ] && [ -e "$stage/previous" ]; then',
    '    if [ ! -e "$root" ]; then mv "$stage/previous" "$root" || true; fi',
    '    if [ -e "$stage/previous" ]; then echo "请从 $stage/previous 恢复原应用" >&2; return; fi',
    '  fi',
    '  rm -rf "$stage"',
    '}',
    'trap cleanup EXIT',
    'candidate="$stage/ZMZAI Code.app"',
    ...(sha512 ? [
      'cp "$input" "$stage/verified.zip"',
      'input="$stage/verified.zip"',
      'test "$(/usr/bin/openssl dgst -sha512 -binary "$input" | /usr/bin/openssl base64 -A)" = ' + shq(sha512),
    ] : []),
    'if [ -d "$input" ]; then ditto "$input" "$candidate"; else ditto -x -k "$input" "$stage"; fi',
    'test ! -L "$candidate"',
    'test -x "$candidate/Contents/MacOS/ZMZAI Code"',
    'test -x "$candidate/Contents/Frameworks/ZMZAI Code Helper (Renderer).app/Contents/MacOS/ZMZAI Code Helper (Renderer)"',
    'plist="$candidate/Contents/Info.plist"',
    'test "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$plist")" = cloud.zmzai.code',
    'for key in CFBundleName CFBundleExecutable CFBundleDisplayName; do test "$(/usr/bin/plutil -extract "$key" raw "$plist")" = "ZMZAI Code"; done',
    ...(version ? ['test "$(/usr/bin/plutil -extract CFBundleShortVersionString raw "$plist")" = ' + shq(version)] : []),
    '/usr/bin/codesign --verify --deep --strict "$candidate"',
    'test ! -e "$stage/previous"',
  ];
  if (!fresh) commands.push(
    'test "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$root/Contents/Info.plist")" = cloud.zmzai.code',
    '/usr/bin/codesign --verify --deep --strict "$root"',
  );
  if (mode === 'update') commands.push(
    'mkdir -p ' + shq(dirname(backup)),
    'test ! -L "$backup"',
    'if [ -e "$backup" ]; then test -f "$backup"; fi',
    'pending=$(mktemp "$backup.XXXXXXXX")',
    'ditto -c -k --keepParent "$root" "$pending"',
    '/usr/bin/unzip -tq "$pending"',
  );
  commands.push(
    'if /usr/bin/pgrep -f "^/Applications/ZMZAI Code[.]app/Contents/MacOS/ZMZAI Code( |$)" >/dev/null && [ "$root" = "/Applications/ZMZAI Code.app" ]; then echo "ZMZAI Code 正在运行" >&2; exit 32; fi',
  );
  if (fresh) commands.push('test ! -e "$root"', 'mv "$candidate" "$root"');
  else {
    const commit = rollback
      ? 'mv ' + shq(preference.temp) + ' ' + shq(preference.path)
      : 'mv -f "$pending" "$backup"';
    commands.push(
      'displaced=yes',
      'mv "$root" "$stage/previous"',
      'mv "$candidate" "$root"',
      'if ! ' + commit + '; then mv "$root" "$candidate"; exit 1; fi',
      'pending=""',
      'rm -rf "$stage/previous"',
    );
    if (rollback) commands.push('rm -f "$backup"');
  }
  return commands.join('\n');
}
module.exports = { APP, backupPath, hasBackup, macInstallScript, shq };
