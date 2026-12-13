import { execFile } from 'node:child_process';

const POWERSHELL = process.env.POWERSHELL_BIN ?? 'powershell.exe';

function runPowerShell(script: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { timeout: 20_000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? 1 : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? error?.message ?? '') });
    });
  });
}

export async function captureScreen(): Promise<{ width: number; height: number; base64: string }> {
  if (process.platform !== 'win32') throw new Error('当前平台不支持桌面截图');
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
    '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
    '$ms = New-Object System.IO.MemoryStream',
    '$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)',
    'Write-Output ("{0}x{1}" -f $b.Width, $b.Height)',
    'Write-Output ([Convert]::ToBase64String($ms.ToArray()))',
    '$g.Dispose(); $bmp.Dispose(); $ms.Dispose()',
  ].join('; ');
  const result = await runPowerShell(script);
  if (result.code !== 0) throw new Error(result.stderr || '截图失败');
  const [size, base64] = result.stdout.trim().split(/\r?\n/);
  const [width, height] = (size ?? '0x0').split('x').map(Number);
  if (!base64) throw new Error('截图结果为空');
  return { width, height, base64 };
}

export async function clickScreen(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
  if (process.platform !== 'win32') throw new Error('当前平台不支持桌面点击');
  const down = button === 'right' ? '0x0008' : '0x0002';
  const up = button === 'right' ? '0x0010' : '0x0004';
  const script = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class YfyMouse {',
    '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
    '  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint cButtons, UIntPtr dwExtraInfo);',
    '}',
    '"@',
    `[YfyMouse]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null`,
    `[YfyMouse]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero)`,
    `[YfyMouse]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero)`,
  ].join('\n');
  const result = await runPowerShell(script);
  if (result.code !== 0) throw new Error(result.stderr || '点击失败');
}

export async function typeText(text: string): Promise<void> {
  if (process.platform !== 'win32') throw new Error('当前平台不支持键盘输入');
  const encoded = Buffer.from(text, 'utf8').toString('base64');
  const script = [
    `$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))`,
    'Add-Type -AssemblyName System.Windows.Forms',
    'Set-Clipboard -Value $text',
    'Start-Sleep -Milliseconds 80',
    '[System.Windows.Forms.SendKeys]::SendWait("^v")',
  ].join('; ');
  const result = await runPowerShell(script);
  if (result.code !== 0) throw new Error(result.stderr || '输入失败');
}

export async function sendKey(key: string): Promise<void> {
  if (process.platform !== 'win32') throw new Error('当前平台不支持按键');
  const map: Record<string, string> = {
    enter: '{ENTER}', tab: '{TAB}', escape: '{ESC}', backspace: '{BACKSPACE}', delete: '{DELETE}',
    up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', home: '{HOME}', end: '{END}',
    pageup: '{PGUP}', pagedown: '{PGDN}', space: ' ',
  };
  const keySpec = map[key.toLowerCase()];
  if (!keySpec) throw new Error(`不支持的按键：${key}`);
  const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${keySpec}')`;
  const result = await runPowerShell(script);
  if (result.code !== 0) throw new Error(result.stderr || '按键失败');
}
