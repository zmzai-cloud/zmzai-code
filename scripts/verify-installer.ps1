# Use an isolated Windows runner. Never take over a pre-existing installation.
param([Parameter(Mandatory)][string] $Version, [string] $Dist = 'dist')
$ErrorActionPreference = 'Stop'
$setup = (Resolve-Path (Join-Path $Dist "ZMZAI-Code-$Version-Windows-x64-Setup.exe")).Path
$root = Join-Path $env:LOCALAPPDATA 'Programs\ZMZAI Code'
$app = Join-Path $root 'app'
$program = Join-Path $app 'ZMZAI Code.exe'
$remove = Join-Path $root 'Uninstall.exe'
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ZMZAI Code'
$links = @('DesktopDirectory', 'Programs') | ForEach-Object {
    Join-Path ([Environment]::GetFolderPath($_)) 'ZMZAI Code.lnk'
}
foreach ($path in @($root, $entry) + $links) {
    if (Test-Path -LiteralPath $path) { throw "Existing Code installation or shortcut, refusing test: $path" }
}
function Install-Code {
    $result = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
    if ($result.ExitCode -ne 0) { throw "Installer failed: $($result.ExitCode)" }
}
function Test-Installed {
    $info = Get-ItemProperty -LiteralPath $entry
    if ($info.InstallLocation -ne $root -or $info.DisplayVersion -ne $Version -or
        $info.UninstallString -ne ('"' + $remove + '"')) { throw 'Incorrect uninstall entry' }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $links) {
        if (!(Test-Path -LiteralPath $link) -or $shell.CreateShortcut($link).TargetPath -ne $program) {
            throw "Incorrect shortcut: $link"
        }
    }
    $marker = Get-Content -LiteralPath "$app\zmzai-portable.json" -Raw | ConvertFrom-Json
    if ($marker.version -ne $Version -or $marker.arch -ne 'x64') { throw 'Incorrect payload' }
    if (Compare-Object (@($marker.files) + 'zmzai-portable.json') (Get-ChildItem $app -Force).Name) {
        throw 'Unexpected files in ZIP update directory'
    }
    foreach ($file in @($remove, $program, "$app\resources\app.asar")) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing file: $file" }
    }
}
Install-Code
try {
    Test-Installed
    Write-Output 'PASS fresh install, version, desktop, Start menu, uninstall registration, ZIP layout'
    $hash = (Get-FileHash "$app\resources\app.asar").Hash
    $sentinel = Join-Path $root 'unrelated-test-file.txt'
    Set-Content $sentinel 'keep'
    $handle = [IO.File]::OpenRead($program)
    try {
        $busy = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
        if ($busy.ExitCode -eq 0) { throw 'Replaced locked installation' }
    } finally { $handle.Dispose() }
    Test-Installed
    Write-Output 'PASS busy installation preserved'
    Install-Code
    Test-Installed
    if ((Get-FileHash "$app\resources\app.asar").Hash -ne $hash) { throw 'Payload changed on reinstall' }
    Write-Output "PASS reinstall $Version SHA256 $hash"
    if ($env:GITHUB_ACTIONS -eq 'true') {
        node scripts/verify-win.cjs "zmzai-code-v$Version" --installed
        if ($LASTEXITCODE -ne 0) { throw 'Installed app verification failed' }
    }
} finally {
    if (Test-Path -LiteralPath $remove) {
        $process = Start-Process -FilePath $remove -ArgumentList '/S' -PassThru -Wait
        if ($process.ExitCode -ne 0) { throw "Uninstall failed: $($process.ExitCode)" }
    }
}
foreach ($path in @($app, $entry, $remove) + $links) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
}
if ((Get-Content $sentinel) -ne 'keep') { throw 'Unrelated file removed' }
Remove-Item -LiteralPath $sentinel
[IO.Directory]::Delete($root, $false)
Write-Output 'PASS uninstall, removed shortcuts and registration, preserved unrelated file'
