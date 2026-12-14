import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import { buildMenuTemplate } from './menu';
import { LicenseManager } from './license';
import { TerminalManager } from './terminal';
import { UpdateManager } from './updater';

const DEV_URL = process.env.YFY_WEB_URL ?? null;
const DATA_ROOT = process.env.YFY_DATA_DIR ?? path.join(app.getPath('userData'), 'data');

// Keep Chromium's own cache inside our data directory. Some Windows profiles
// carry broken ACLs on AppData\Roaming\Electron which makes the GPU cache
// creation fail hard.
try {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  app.setPath('userData', path.join(DATA_ROOT, 'shell'));
} catch {
  // keep Electron's default if the data directory is not writable yet
}

if (process.env.YFY_DISABLE_GPU === '1') {
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}

const LOG_FILE = path.join(DATA_ROOT, 'logs', 'desktop.log');
function log(line: string): void {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // logging must never take the app down
  }
}

let mainWindow: BrowserWindow | null = null;
let menuLanguage = 'zh-CN';
let licenseManager: LicenseManager | null = null;
let terminalManager: TerminalManager | null = null;
let updateManager: UpdateManager | null = null;

function installMenu(): void {
  const template = buildMenuTemplate(menuLanguage, {
    command: (name) => mainWindow?.webContents.send('yfy:command', name),
    about: () => {
      void dialog.showMessageBox({
        type: 'info',
        title: menuLanguage.startsWith('en') ? 'About' : '关于',
        message: '易付云工作台',
        detail: `版本 ${app.getVersion()}\n本地优先的多 Agent 协作工作台`,
        buttons: ['OK'],
      });
    },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
let closeServer: (() => Promise<void>) | null = null;

async function boot(): Promise<void> {
  const token = crypto.randomBytes(24).toString('hex');
  const serverModule = require(path.join(__dirname, '..', 'server', 'index.js')) as typeof import('../server/index');
  log(`starting server data=${DATA_ROOT} dev=${Boolean(DEV_URL)}`);
  const server = await serverModule.startServer({
    dataDir: DATA_ROOT,
    port: 0,
    staticDir: path.join(app.getAppPath(), 'dist', 'web'),
    token: DEV_URL ? null : token,
    safeStorage,
    version: app.getVersion(),
  });
  closeServer = server.close;
  const cliInfoFile = path.join(DATA_ROOT, 'cli.json');
  try {
    fs.writeFileSync(cliInfoFile, JSON.stringify({ url: `http://127.0.0.1:${server.port}`, token: DEV_URL ? null : token, pid: process.pid }), { mode: 0o600 });
    app.on('will-quit', () => {
      try {
        fs.unlinkSync(cliInfoFile);
      } catch {
        // already removed
      }
    });
  } catch (error) {
    log(`cli info write failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  log(`server ready on ${server.port}`);

  const url = DEV_URL ?? `http://127.0.0.1:${server.port}/`;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#0a0c0f',
    title: '易付云工作台',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      additionalArguments: [`--yfy-token=${DEV_URL ? '' : token}`, `--yfy-data-dir=${DATA_ROOT}`],
    },
  });

  mainWindow.once('ready-to-show', () => {
    log('window ready');
    mainWindow?.show();
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => log(`renderer gone: ${details.reason}`));
  mainWindow.webContents.on('did-fail-load', (_event, code, description) => log(`load failed ${code} ${description}`));
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    void shell.openExternal(target);
    return { action: 'deny' };
  });
  installMenu();
  await mainWindow.loadURL(url);
  mainWindow.on('closed', () => {
    terminalManager?.killAll();
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  app.setAppUserModelId('cn.yifuyun.workspace');

  ipcMain.handle('yfy:set-menu-language', (_event, language: string) => {
    menuLanguage = String(language || 'zh-CN');
    installMenu();
    return true;
  });
  log(`app ready electron=${process.versions.electron} node=${process.versions.node}`);

  ipcMain.handle('yfy:pick-directory', async (_event, title?: string) => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: title ?? '选择目录',
    });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle('yfy:pick-file', async (_event, title?: string) => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], title: title ?? '选择文件' });
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle('yfy:open-external', async (_event, url: string) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  });
  ipcMain.handle('yfy:open-path', async (_event, target: string) => {
    await shell.openPath(target);
  });
  ipcMain.handle('yfy:app-info', async () => ({
    version: app.getVersion(),
    dataDir: DATA_ROOT,
    platform: process.platform,
  }));

  licenseManager = new LicenseManager(DATA_ROOT, safeStorage);
  terminalManager = new TerminalManager((channel, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(channel, payload);
  });
  ipcMain.handle('yfy:terminal-start', (_event, id: string, cwd: string) => terminalManager!.start(String(id), String(cwd)));
  ipcMain.handle('yfy:terminal-write', (_event, id: string, data: string) => {
    terminalManager!.write(String(id), String(data));
    return true;
  });
  ipcMain.handle('yfy:terminal-kill', (_event, id: string) => {
    terminalManager!.kill(String(id));
    return true;
  });
  ipcMain.handle('yfy:license-status', async () => licenseManager!.status());
  ipcMain.handle('yfy:license-register', async () => licenseManager!.register());
  ipcMain.handle('yfy:license-activate', async (_event, code: string) => licenseManager!.activate(code));
  ipcMain.handle('yfy:license-claim', async () => licenseManager!.claim());
  ipcMain.handle('yfy:license-reset', async () => licenseManager!.reset());

  updateManager = new UpdateManager(DATA_ROOT, log, (state) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('yfy:update-state', state);
  });
  ipcMain.handle('yfy:update-state', async () => updateManager!.current);
  ipcMain.handle('yfy:update-check', async () => updateManager!.check(true));
  ipcMain.handle('yfy:update-download', async () => updateManager!.download());
  ipcMain.handle('yfy:update-install', async () => updateManager!.install());
  ipcMain.handle('yfy:update-skip', async () => updateManager!.skip());

  try {
    await boot();
    // Start background update checks only after the window/server are up: a
    // first-run download must never delay the app becoming usable.
    updateManager?.start();
  } catch (error) {
    log(`boot failed ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    dialog.showErrorBox('启动失败', String(error instanceof Error ? error.stack ?? error.message : error));
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void boot();
  });
});

process.on('uncaughtException', (error) => {
  log(`uncaught ${error.stack ?? error.message}`);
});

app.on('window-all-closed', async () => {
  if (process.platform !== 'darwin') {
    if (closeServer) await closeServer().catch(() => undefined);
    closeServer = null;
    app.quit();
  }
});

app.on('before-quit', async () => {
  updateManager?.stop();
  if (closeServer) {
    await closeServer().catch(() => undefined);
    closeServer = null;
  }
});
