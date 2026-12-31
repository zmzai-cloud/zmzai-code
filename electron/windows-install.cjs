// Both editions update the same verified folder. Setup keeps its uninstaller
// and shortcuts outside this folder, so only the app is swapped on exit.
const { once } = require('node:events');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { access, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, rm } = require('node:fs/promises');
const { dirname, join, basename, relative, isAbsolute, sep } = require('node:path');
const { constants } = require('node:fs');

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
  catch { throw Error('当前系统缺少 Windows PowerShell 或 tar，请从官网下载更新包。'); }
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
const swap = String.raw`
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
  foreach ($name in @($start.EnvironmentVariables.Keys)) {
    if ($name -like 'ZMZAI_SWAP_*') { $start.EnvironmentVariables.Remove($name) };
  };
  $proc = [Diagnostics.Process]::Start($start);
  if (!$proc) { throw 'Application did not start' };
};
$displaced = $false;
$placed = $false;
try {
  $parent = Get-Process -Id ([int]$env:ZMZAI_SWAP_PID) -ErrorAction SilentlyContinue;
  [IO.File]::WriteAllText([IO.Path]::Combine($stage, 'ready'), 'ready');
  if ($parent -and !$parent.WaitForExit(30000)) { throw 'Application still running' };
  Move-Folder $root $old;
  $displaced = $true;
  Move-Folder $next $root;
  $placed = $true;
  [IO.File]::WriteAllText($result, ('ok ' + $version));
  Open-App;
  try {
    $install = [IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'ZMZAI Code');
    $entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ZMZAI Code';
    if ($root -eq [IO.Path]::Combine($install, 'app') -and
        [IO.File]::Exists([IO.Path]::Combine($install, 'Uninstall.exe')) -and
        (Get-ItemProperty -LiteralPath $entry -ErrorAction Stop).InstallLocation -eq $install) {
      Set-ItemProperty -LiteralPath $entry -Name DisplayVersion -Value $version -ErrorAction Stop
    }
  } catch {};
} catch {
  $message = $_.Exception.Message;
  if ($placed) { Move-Folder $root $next };
  if ($displaced) { Move-Folder $old $root };
  [IO.File]::WriteAllText($result, ('fail ' + $version + ' 1'));
  [IO.File]::AppendAllText($env:ZMZAI_SWAP_LOG, $message + ' (' + $stage + ')' + [Environment]::NewLine);
  if ($displaced) { Open-App };
  exit 1
};
`.trim().replace(/\s*\r?\n\s*/g, ' ');

// Detached PowerShell can exit without running its command on Windows
// (nodejs/node#51018). Start normally, then let .NET launch the independent
// worker. It must acknowledge the hand-off before Electron can exit.
const handoff = `
$ErrorActionPreference = 'Stop';
$start = New-Object System.Diagnostics.ProcessStartInfo;
$start.FileName = $env:ZMZAI_SWAP_SHELL;
$start.Arguments = '-NoLogo -NoProfile -NonInteractive -Command ' + [char]34 + $env:ZMZAI_SWAP_COMMAND + [char]34;
$start.UseShellExecute = $false;
$start.CreateNoWindow = $true;
$start.WorkingDirectory = $env:ZMZAI_SWAP_STAGE;
$worker = [Diagnostics.Process]::Start($start);
$ready = [IO.Path]::Combine($env:ZMZAI_SWAP_STAGE, 'ready');
for ($i=0; $i -lt 200; $i++) {
  if ([IO.File]::Exists($ready)) { exit 0 };
  if ($worker.HasExited) { throw 'Update worker exited before hand-off' };
  Start-Sleep -Milliseconds 50;
};
$worker.Kill();
throw 'Update worker timed out';
`.trim().replace(/\s*\r?\n\s*/g, ' ');

async function launchSwap({root, stage, profile, version, shell}) {
  const log = join(profile, 'logs', 'update-install.log');
  const handle = await open(log, 'a');
  try {
    const launcher = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', handoff], {
      cwd: dirname(root), windowsHide: true, timeout: 20000, stdio: ['ignore',handle.fd,handle.fd],
      env: { ...process.env, ZMZAI_SWAP_ROOT: root, ZMZAI_SWAP_STAGE: stage, ZMZAI_SWAP_PID: String(process.pid),
        ZMZAI_SWAP_VERSION: version, ZMZAI_SWAP_RESULT: join(profile, 'updates', 'last-install.txt'),
        ZMZAI_SWAP_LOG: log, ZMZAI_SWAP_SHELL: shell, ZMZAI_SWAP_COMMAND: swap },
    });
    const [code] = await once(launcher, 'exit');
    if (code !== 0) throw Error('PowerShell exit ' + code);
    await access(join(stage, 'ready'));
  } catch (error) {
    await handle.appendFile('Update hand-off failed: ' + error.message + '\n');
    throw Error('更新程序未就绪，已保留原版。');
  } finally { await handle.close(); }
}
module.exports = { stageWindows, discardStage, launchSwap, marker };
