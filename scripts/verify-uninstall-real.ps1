# Definitive uninstall verification with full backup/restore.
#
#   1. back up the install tree, user data, registry entry and shortcuts
#   2. run the real uninstaller silently
#   3. check program dir / shortcuts / registry removed and data kept
#   4. restore everything from the backup (always, even on failure)
#
#   powershell -ExecutionPolicy Bypass -File scripts\verify-uninstall-real.ps1 -Confirm

param(
  [switch]$Confirm,
  [string]$SourceDir = 'D:\Yifuyun Workspace',
  [string]$BackupRoot = 'D:\yfy-verify-backup'
)

$ErrorActionPreference = 'Stop'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '易付云工作台.lnk'
$startLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\易付云工作台.lnk'
$dataDir = Join-Path $env:APPDATA 'yifuyun-workspace\data'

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
$uninstaller = Join-Path $SourceDir 'Uninstall Yifuyun Workspace.exe'
if (-not (Test-Path $uninstaller)) { throw "卸载器不存在: $uninstaller" }
if (Get-Process 'Yifuyun Workspace' -ErrorAction SilentlyContinue) { throw '应用正在运行，请先完全退出' }

$beforeData = Get-DirStats $dataDir
Write-Host "卸载器: $uninstaller"
Write-Host "数据目录: $dataDir ($($beforeData.Files) 个文件)"

if (-not $Confirm) {
  Write-Host 'DRY RUN：备份安装/数据/注册表/快捷方式 → 静默卸载 → 校验 → 全量恢复'
  Write-Host '确认执行请加 -Confirm'
  exit 0
}

if (Test-Path $BackupRoot) { Remove-Item -Recurse -Force $BackupRoot }
New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
$appBackup = Join-Path $BackupRoot 'app'
$dataBackup = Join-Path $BackupRoot 'data'
$regBackup = Join-Path $BackupRoot 'uninstall.reg'

Write-Host '备份安装目录…'
& robocopy $SourceDir $appBackup /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
if ($LASTEXITCODE -ge 8) { throw "备份安装目录失败 robocopy=$LASTEXITCODE" }
Write-Host '备份数据目录…'
& robocopy $dataDir $dataBackup /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
if ($LASTEXITCODE -ge 8) { throw "备份数据目录失败 robocopy=$LASTEXITCODE" }
$keyPath = $key.PSPath -replace '^Microsoft\.PowerShell\.Core\\Registry::', ''
& reg.exe export $keyPath $regBackup /y | Out-Null
foreach ($lnk in @($desktopLnk, $startLnk)) {
  if (Test-Path $lnk) { Copy-Item $lnk (Join-Path $BackupRoot (Split-Path $lnk -Leaf)) -Force }
}
Write-Host "备份完成: $BackupRoot"

$failed = $false
try {
  Write-Host '运行真实卸载器（静默）…'
  $proc = Start-Process -FilePath $uninstaller -ArgumentList '/S','/currentuser' -Wait -PassThru
  Write-Host "卸载器退出码: $($proc.ExitCode)"

  $deadline = (Get-Date).AddSeconds(150)
  while ((Get-Date) -lt $deadline -and (Test-Path $SourceDir)) { Start-Sleep -Seconds 2 }

  $afterData = Get-DirStats $dataDir
  $checks = [ordered]@{
    '安装目录已移除' = -not (Test-Path $SourceDir)
    '注册表项已移除' = -not (Get-UninstallKey)
    '桌面快捷方式已移除' = -not (Test-Path $desktopLnk)
    '开始菜单快捷方式已移除' = -not (Test-Path $startLnk)
    '用户数据保留' = (Test-Path $dataDir) -and ($afterData.Files -ge $beforeData.Files)
  }
  foreach ($name in $checks.Keys) {
    Write-Host ("[{0}] {1}" -f ($(if ($checks[$name]) { 'PASS' } else { 'FAIL' })), $name)
    if (-not $checks[$name]) { $failed = $true }
  }
} finally {
  Write-Host '恢复安装目录…'
  if (-not (Test-Path $SourceDir)) {
    & robocopy $appBackup $SourceDir /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
    if ($LASTEXITCODE -ge 8) { Write-Warning "恢复安装目录失败 robocopy=$LASTEXITCODE" }
  }
  if (-not (Test-Path $dataDir)) {
    & robocopy $dataBackup $dataDir /E /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
  }
  if (Test-Path $regBackup) { & reg.exe import $regBackup | Out-Null }
  foreach ($lnk in @($desktopLnk, $startLnk)) {
    $backup = Join-Path $BackupRoot (Split-Path $lnk -Leaf)
    if (Test-Path $backup) { Copy-Item $backup $lnk -Force }
  }
}

$still = Get-UninstallKey
$exeOk = Test-Path (Join-Path $SourceDir 'Yifuyun Workspace.exe')
$dataOk = (Test-Path $dataDir) -and ((Get-DirStats $dataDir).Files -ge $beforeData.Files)
Write-Host ("恢复后注册表: {0}" -f ($(if ($still) { $still.DisplayName + ' ' + $still.DisplayVersion } else { '缺失' })))
Write-Host "[$(if ($exeOk) { 'PASS' } else { 'FAIL' })] 安装目录已恢复"
Write-Host "[$(if ($dataOk) { 'PASS' } else { 'FAIL' })] 数据目录完好"
if ($failed -or -not $exeOk -or -not $still) { throw '卸载验证存在失败项（已从备份恢复）' }
Write-Host '卸载验证通过：程序目录/快捷方式/注册表被清除，用户数据保留；已从备份恢复原状。'