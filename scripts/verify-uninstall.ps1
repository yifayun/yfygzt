# Verifies that the installed app uninstalls cleanly while keeping user data.
#
# Dry run (default) prints what would happen. Pass -Confirm to actually run the
# uninstaller silently, then optionally reinstall with -Installer <setup.exe>.
#
#   powershell -ExecutionPolicy Bypass -File scripts\verify-uninstall.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\verify-uninstall.ps1 -Confirm -Installer D:\yfy-dist\Yifuyun-Workspace-Setup-0.4.3.exe

param(
  [switch]$Confirm,
  [string]$Installer = '',
  [string]$InstallDir = 'D:\Yifuyun Workspace'
)

$ErrorActionPreference = 'Stop'
$uninstallKey = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
  ForEach-Object { Get-ItemProperty $_.PSPath } |
  Where-Object { $_.DisplayName -like '*Yifuyun*' } |
  Select-Object -First 1

if (-not $uninstallKey) { throw '没有找到卸载注册表项（应用可能未安装）' }
$uninstaller = ($uninstallKey.UninstallString -replace '^"([^"]+)".*$', '$1')
$dataDir = Join-Path $env:APPDATA 'yifuyun-workspace\data'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '易付云工作台.lnk'
$startLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\易付云工作台.lnk'

function Get-DirStats([string]$Path) {
  if (-not (Test-Path $Path)) { return @{ Files = 0; Bytes = 0 } }
  $files = Get-ChildItem $Path -Recurse -File -ErrorAction SilentlyContinue
  return @{ Files = $files.Count; Bytes = ($files | Measure-Object Length -Sum).Sum }
}

$beforeData = Get-DirStats $dataDir
Write-Host "应用: $($uninstallKey.DisplayName) $($uninstallKey.DisplayVersion)"
Write-Host "安装目录: $InstallDir"
Write-Host "卸载器: $uninstaller"
Write-Host "数据目录: $dataDir（$($beforeData.Files) 个文件, $($beforeData.Bytes) 字节）"

if (-not (Test-Path $uninstaller)) { throw "卸载器不存在: $uninstaller" }
if (-not (Test-Path $InstallDir)) { throw "安装目录不存在: $InstallDir" }

if (-not $Confirm) {
  Write-Host ''
  Write-Host 'DRY RUN：将执行以下步骤（不会改动系统）：'
  Write-Host "  1. 静默运行卸载器: `"$uninstaller`" /S"
  Write-Host '  2. 等待安装目录、快捷方式与注册表项被移除'
  Write-Host '  3. 校验数据目录仍保留'
  if ($Installer) { Write-Host "  4. 重新静默安装: $Installer /S" }
  Write-Host ''
  Write-Host '确认执行请加 -Confirm'
  exit 0
}

$shortcutBackup = @{}
foreach ($lnk in @($desktopLnk, $startLnk)) {
  if (Test-Path $lnk) {
    $backup = "$lnk.yfybak"
    Copy-Item $lnk $backup -Force
    $shortcutBackup[$lnk] = $backup
  }
}

$regBackup = Join-Path $env:TEMP 'yfy-uninstall-backup.reg'
$keyPath = $uninstallKey.PSPath -replace '^Microsoft\.PowerShell\.Core\\Registry::', ''
& reg.exe export $keyPath $regBackup /y | Out-Null

Write-Host '开始静默卸载…'
$process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
Write-Host "卸载器退出码: $($process.ExitCode)"

$deadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $deadline) {
  $stillDir = Test-Path $InstallDir
  $stillReg = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath } |
    Where-Object { $_.DisplayName -like '*Yifuyun*' }
  if (-not $stillDir -and -not $stillReg) { break }
  Start-Sleep -Seconds 2
}

$afterData = Get-DirStats $dataDir
$checks = [ordered]@{
  '安装目录已移除' = -not (Test-Path $InstallDir)
  '注册表项已移除' = -not (Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath } | Where-Object { $_.DisplayName -like '*Yifuyun*' })
  '桌面快捷方式已移除' = -not (Test-Path $desktopLnk)
  '开始菜单快捷方式已移除' = -not (Test-Path $startLnk)
  '用户数据仍保留' = (Test-Path $dataDir) -and ($afterData.Files -ge $beforeData.Files)
}
$failed = $false
foreach ($name in $checks.Keys) {
  Write-Host ("[{0}] {1}" -f ($(if ($checks[$name]) { 'PASS' } else { 'FAIL' })), $name)
  if (-not $checks[$name]) { $failed = $true }
}

if ($failed) {
  Write-Host '恢复注册表与快捷方式备份…'
  if (Test-Path $regBackup) { & reg.exe import $regBackup | Out-Null }
  foreach ($lnk in $shortcutBackup.Keys) { Copy-Item $shortcutBackup[$lnk] $lnk -Force }
  throw '卸载验证失败：已恢复注册表与快捷方式'
}

if ($Installer) {
  Write-Host "重新安装: $Installer"
  Start-Process -FilePath $Installer -ArgumentList '/S' -Wait
  Write-Host '重装完成（首次启动会重建快捷方式）'
}

Write-Host '卸载验证通过。'
