# Safe uninstall verification without touching the real installation.
#
# Steps:
#   1. rename  D:\Yifuyun Workspace  ->  D:\Yifuyun Workspace.bak   (original is safe)
#   2. copy the .bak tree to a scratch folder and run its uninstaller with
#      /S _?=<scratch>, so the uninstaller can only delete the scratch copy
#   3. check directory / shortcuts / registry removed and user data kept
#   4. restore the rename, the registry entry and the shortcuts
#
# Even if the uninstaller ignores _?= and targets the registry's install path,
# the real tree is still parked under .bak and gets renamed back.
#
#   powershell -ExecutionPolicy Bypass -File scripts\verify-uninstall-copy.ps1 -Confirm

param(
  [switch]$Confirm,
  [string]$SourceDir = 'D:\Yifuyun Workspace',
  [string]$ScratchDir = 'D:\yfy-uninstall-verify'
)

$ErrorActionPreference = 'Stop'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '易付云工作台.lnk'
$startLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\易付云工作台.lnk'
$dataDir = Join-Path $env:APPDATA 'yifuyun-workspace\data'
$backupInstall = "$SourceDir.yfybak"

function Get-DirStats([string]$Path) {
  if (-not (Test-Path $Path)) { return @{ Files = 0; Bytes = 0 } }
  $files = Get-ChildItem $Path -Recurse -File -ErrorAction SilentlyContinue
  return @{ Files = $files.Count; Bytes = ($files | Measure-Object Length -Sum).Sum }
}

function Get-UninstallKey {
  return Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath } |
    Where-Object { $_.DisplayName -like '*Yifuyun*' } |
    Select-Object -First 1
}

$key = Get-UninstallKey
if (-not $key) { throw '没有找到卸载注册表项' }
if (-not (Test-Path $SourceDir)) { throw "安装目录不存在: $SourceDir" }
if (Test-Path $backupInstall) { throw "备份目录已存在，请先处理: $backupInstall" }
if (Get-Process 'Yifuyun Workspace' -ErrorAction SilentlyContinue) { throw '应用正在运行，请先完全退出' }

$before = Get-DirStats $dataDir
Write-Host "源安装: $SourceDir"
Write-Host "数据目录: $dataDir ($($before.Files) 个文件, $($before.Bytes) 字节)"

if (-not $Confirm) {
  Write-Host 'DRY RUN：重命名真实安装 → 副本卸载 → 恢复重命名/注册表/快捷方式；不会丢失真实安装'
  Write-Host '确认执行请加 -Confirm'
  exit 0
}

$backupDir = Join-Path $env:TEMP ('yfy-uninstall-verify-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$regBackup = Join-Path $backupDir 'uninstall.reg'
$keyPath = $key.PSPath -replace '^Microsoft\.PowerShell\.Core\\Registry::', ''
& reg.exe export $keyPath $regBackup /y | Out-Null
foreach ($lnk in @($desktopLnk, $startLnk)) {
  if (Test-Path $lnk) { Copy-Item $lnk (Join-Path $backupDir (Split-Path $lnk -Leaf)) -Force }
}
Write-Host "备份: $backupDir"

$restored = $false
function Restore-Environment {
  if ($restored) { return }
  $script:restored = $true
  if ((Test-Path $backupInstall) -and -not (Test-Path $SourceDir)) {
    Rename-Item $backupInstall $SourceDir
    Write-Host '已恢复安装目录'
  }
  if (Test-Path $regBackup) { & reg.exe import $regBackup | Out-Null }
  foreach ($lnk in @($desktopLnk, $startLnk)) {
    $backup = Join-Path $backupDir (Split-Path $lnk -Leaf)
    if (Test-Path $backup) { Copy-Item $backup $lnk -Force }
  }
}

try {
  Rename-Item $SourceDir $backupInstall
  Write-Host "已重命名真实安装 -> $backupInstall"

  if (Test-Path $ScratchDir) { Remove-Item -Recurse -Force $ScratchDir }
  & robocopy $backupInstall $ScratchDir /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "复制失败 robocopy=$LASTEXITCODE" }

  $copiedUninstaller = Join-Path $ScratchDir 'Uninstall Yifuyun Workspace.exe'
  if (-not (Test-Path $copiedUninstaller)) { throw '副本里没有卸载器' }
  Write-Host "运行副本卸载器（/S _?=$ScratchDir）…"
  $proc = Start-Process -FilePath $copiedUninstaller -ArgumentList "/S _?=$ScratchDir" -Wait -PassThru
  Write-Host "卸载器退出码: $($proc.ExitCode)"

  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline -and (Test-Path $ScratchDir)) { Start-Sleep -Seconds 2 }

  $after = Get-DirStats $dataDir
  $checks = [ordered]@{
    '副本目录已移除' = -not (Test-Path $ScratchDir)
    '注册表项已移除' = -not (Get-UninstallKey)
    '桌面快捷方式已移除' = -not (Test-Path $desktopLnk)
    '开始菜单快捷方式已移除' = -not (Test-Path $startLnk)
    '用户数据保留' = (Test-Path $dataDir) -and ($after.Files -ge $before.Files)
    '真实安装已备份' = (Test-Path (Join-Path $backupInstall 'Yifuyun Workspace.exe'))
  }
  $failed = $false
  foreach ($name in $checks.Keys) {
    Write-Host ("[{0}] {1}" -f ($(if ($checks[$name]) { 'PASS' } else { 'FAIL' })), $name)
    if (-not $checks[$name]) { $failed = $true }
  }
} finally {
  Restore-Environment
}

$still = Get-UninstallKey
Write-Host ("恢复后注册表: {0}" -f ($(if ($still) { $still.DisplayName + ' ' + $still.DisplayVersion } else { '缺失' })))
$exeOk = Test-Path (Join-Path $SourceDir 'Yifuyun Workspace.exe')
Write-Host "[$(if ($exeOk) { 'PASS' } else { 'FAIL' })] 真实安装已恢复"
if ($failed -or -not $exeOk -or -not $still) { throw '卸载验证存在失败项（已尽力恢复）' }
Write-Host '卸载验证通过：卸载器清除了程序目录/快捷方式/注册表，用户数据保留。'