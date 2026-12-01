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
  setMenuLanguage: (language: string) => ipcRenderer.invoke('yfy:set-menu-language', language),
  onCommand: (callback: (command: string) => void) => {
    const handler = (_event: unknown, command: string) => callback(command);
    ipcRenderer.on('yfy:command', handler);
    return () => ipcRenderer.removeListener('yfy:command', handler);
  },
});
