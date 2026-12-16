// Windows portable builds have no installer. Stage a verified, complete folder
// beside the current build. Only the final rename needs to run after exit.
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { access, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm } = require('node:fs/promises');
const { dirname, join, basename, relative, isAbsolute, sep } = require('node:path');
const { constants, openSync, closeSync } = require('node:fs');

const exe = 'ZMZAI Code.exe';
const marker = 'zmzai-portable.json';
const system = name => join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
const powershell = () => system('WindowsPowerShell\\v1.0\\powershell.exe');

async function validateFolder(folder, version, key) {
  const read = async name => JSON.parse(await readFile(join(folder, name), 'utf8'));
  const pkg = await read('resources/app/package.json');
  const info = await read(marker);
  const files = await readdir(folder, { withFileTypes: true });
  const expected = new Set([...info.files, marker]);
  if (pkg.name !== 'zmzai-code' || pkg.version !== version || !key || pkg.updatePublicKey !== key ||
      info.version !== version || info.arch !== 'x64' || !expected.has(exe) ||
      !(await lstat(join(folder, exe))).isFile() || (await lstat(folder)).isSymbolicLink()) {
    throw Error('应用目录、版本或更新公钥不匹配');
  }
  if (files.length !== expected.size || files.some(file => file.isSymbolicLink() || !expected.has(file.name))) {
    throw Error('请将 ZMZAI Code 完整解压到单独的文件夹，将其他文件移出后再更新。');
  }
}

async function stageWindows({ executable, profile, archive, current, version, key, verify,
  tar = system('tar.exe'), shell = powershell() }) {
  const root = dirname(executable);
  const path = relative(root, profile);
  if (basename(executable) !== exe || root === dirname(root) || (!isAbsolute(path) && path !== '..' && !path.startsWith('..'+sep))) {
    throw Error('请在独立的应用目录中更新 ZMZAI Code');
  }
  await validateFolder(root, current, key);
  try { await access(shell); await access(tar); }
  catch { throw Error('当前系统缺少 Windows PowerShell 或 tar，请从官网下载便携版。'); }
  const stage = await mkdtemp(join(dirname(root), '.zmzai-update-')).catch(() => {
    throw Error('无法写入安装目录，请将应用文件夹移到可写位置后重试。');
  });
  const candidate = join(stage, 'next');
  const zip = join(stage, 'update.zip');
  try {
    await copyFile(archive, zip, constants.COPYFILE_EXCL);
    await verify(zip);
    await mkdir(candidate);
    await promisify(execFile)(tar, ['-xf', 'update.zip', '-C', 'next'], { cwd: stage, windowsHide: true, timeout: 300000 })
      .catch(() => { throw Error('更新包解压失败，请检查磁盘空间和安装路径。'); });
    await validateFolder(candidate, version, key);
    await rm(zip);
    return { root, candidate, stage, version, profile, shell };
  } catch (error) {
    await discardStage({stage});
    throw error;
  }
}

async function discardStage({stage}) {
  await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}

// Static script, no interpolation of paths into shell code. Never remove an
// existing directory. Keep the previous portable installation as a backup.
// Keep -Command on one line for Windows PowerShell 5.1 hosts.
const swap = `
$ErrorActionPreference = 'Stop';
$root = $env:ZMZAI_SWAP_ROOT;
$stage = $env:ZMZAI_SWAP_STAGE;
$next = [IO.Path]::Combine($stage, 'next');
$old = [IO.Path]::Combine($stage, 'previous');
$result = $env:ZMZAI_SWAP_RESULT;
$version = $env:ZMZAI_SWAP_VERSION;
function Move-Folder($from, $to) {
  for ($i=0; $i -lt 40; $i++) {
    try { [IO.Directory]::Move($from, $to); return }
    catch { if ($i -eq 39) { throw }; Start-Sleep -Milliseconds 250 };
  };
};
function Open-App {
  $start = New-Object System.Diagnostics.ProcessStartInfo;
  $start.FileName = [IO.Path]::Combine($root, 'ZMZAI Code.exe');
  $start.WorkingDirectory = $root;
  $start.UseShellExecute = $false;
  $proc = [Diagnostics.Process]::Start($start);
  if (!$proc) { throw 'Application did not start' };
};
$displaced = $false;
$placed = $false;
try {
  $parent = Get-Process -Id ([int]$env:ZMZAI_SWAP_PID) -ErrorAction SilentlyContinue;
  if ($parent -and !$parent.WaitForExit(30000)) { throw 'Application still running' };
  Move-Folder $root $old;
  $displaced = $true;
  Move-Folder $next $root;
  $placed = $true;
  [IO.File]::WriteAllText($result, ('ok ' + $version));
  Open-App;
} catch {
  $message = $_.Exception.Message;
  if ($placed) { Move-Folder $root $next };
  if ($displaced) { Move-Folder $old $root };
  [IO.File]::WriteAllText($result, ('fail ' + $version + ' 1'));
  [Console]::Error.WriteLine($message + ' (' + $stage + ')');
  if ($displaced) { Open-App };
  exit 1
};
`.trim().replace(/\s*\r?\n\s*/g, ' ');

function launchSwap({root, stage, profile, version, shell}, pid = process.pid) {
  const log = join(profile, 'logs', 'update-install.log');
  const fd = openSync(log, 'a');
  let worker;
  try {
    worker = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', swap], {
      cwd: dirname(root), detached: true, windowsHide: true, stdio: ['ignore', fd, fd],
      env: { ...process.env, ZMZAI_SWAP_ROOT: root, ZMZAI_SWAP_STAGE: stage, ZMZAI_SWAP_PID: String(pid),
        ZMZAI_SWAP_VERSION: version, ZMZAI_SWAP_RESULT: join(profile, 'updates', 'last-install.txt') },
    });
  } finally { closeSync(fd); }
  return new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('spawn', () => { worker.unref(); resolve(worker); });
  });
}
module.exports = { stageWindows, discardStage, launchSwap, marker };
