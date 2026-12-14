import { contextBridge, ipcRenderer } from 'electron';

const args = process.argv.slice(2);
const tokenArg = args.find((arg) => arg.startsWith('--yfy-token='));
const dataArg = args.find((arg) => arg.startsWith('--yfy-data-dir='));

contextBridge.exposeInMainWorld('yfy', {
  token: tokenArg ? tokenArg.slice('--yfy-token='.length) : '',
  dataDir: dataArg ? dataArg.slice('--yfy-data-dir='.length) : '',
  isDesktop: true,
  pickDirectory: (title?: string) => ipcRenderer.invoke('yfy:pick-directory', title),
  pickFile: (title?: string) => ipcRenderer.invoke('yfy:pick-file', title),
  openExternal: (url: string) => ipcRenderer.invoke('yfy:open-external', url),
  openPath: (target: string) => ipcRenderer.invoke('yfy:open-path', target),
  appInfo: () => ipcRenderer.invoke('yfy:app-info'),
  licenseStatus: () => ipcRenderer.invoke('yfy:license-status'),
  licenseRegister: () => ipcRenderer.invoke('yfy:license-register'),
  licenseActivate: (code: string) => ipcRenderer.invoke('yfy:license-activate', code),
  licenseClaim: () => ipcRenderer.invoke('yfy:license-claim'),
  licenseReset: () => ipcRenderer.invoke('yfy:license-reset'),
  terminalStart: (id: string, cwd: string) => ipcRenderer.invoke('yfy:terminal-start', id, cwd),
  terminalWrite: (id: string, data: string) => ipcRenderer.invoke('yfy:terminal-write', id, data),
  terminalKill: (id: string) => ipcRenderer.invoke('yfy:terminal-kill', id),
  updateState: () => ipcRenderer.invoke('yfy:update-state'),
  updateCheck: () => ipcRenderer.invoke('yfy:update-check'),
  updateDownload: () => ipcRenderer.invoke('yfy:update-download'),
  updateInstall: () => ipcRenderer.invoke('yfy:update-install'),
  updateSkip: () => ipcRenderer.invoke('yfy:update-skip'),
  onUpdateState: (callback: (payload: unknown) => void) => {
    const handler = (_event: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('yfy:update-state', handler);
    return () => ipcRenderer.removeListener('yfy:update-state', handler);
  },
  onTerminalData: (callback: (payload: { id: string; data: string }) => void) => {
    const handler = (_event: unknown, payload: { id: string; data: string }) => callback(payload);
    ipcRenderer.on('yfy:terminal-data', handler);
    return () => ipcRenderer.removeListener('yfy:terminal-data', handler);
  },
  onTerminalExit: (callback: (payload: { id: string; code: number | null }) => void) => {
    const handler = (_event: unknown, payload: { id: string; code: number | null }) => callback(payload);
    ipcRenderer.on('yfy:terminal-exit', handler);
    return () => ipcRenderer.removeListener('yfy:terminal-exit', handler);
  },
  setMenuLanguage: (language: string) => ipcRenderer.invoke('yfy:set-menu-language', language),
  onCommand: (callback: (command: string) => void) => {
    const handler = (_event: unknown, command: string) => callback(command);
    ipcRenderer.on('yfy:command', handler);
    return () => ipcRenderer.removeListener('yfy:command', handler);
  },
});
