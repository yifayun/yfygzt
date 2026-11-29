import type { MenuItemConstructorOptions } from 'electron';

interface Labels {
  file: string;
  newTask: string;
  settings: string;
  quit: string;
  edit: string;
  undo: string;
  redo: string;
  cut: string;
  copy: string;
  paste: string;
  selectAll: string;
  view: string;
  reload: string;
  forceReload: string;
  devTools: string;
  resetZoom: string;
  zoomIn: string;
  zoomOut: string;
  fullscreen: string;
  window: string;
  minimize: string;
  close: string;
  help: string;
  guide: string;
  about: string;
}

const ZH: Labels = {
  file: '文件',
  newTask: '新建任务',
  settings: '设置',
  quit: '退出',
  edit: '编辑',
  undo: '撤销',
  redo: '重做',
  cut: '剪切',
  copy: '复制',
  paste: '粘贴',
  selectAll: '全选',
  view: '视图',
  reload: '重新加载',
  forceReload: '强制重新加载',
  devTools: '开发者工具',
  resetZoom: '重置缩放',
  zoomIn: '放大',
  zoomOut: '缩小',
  fullscreen: '全屏',
  window: '窗口',
  minimize: '最小化',
  close: '关闭',
  help: '帮助',
  guide: '使用教程',
  about: '关于',
};

const EN: Labels = {
  file: 'File',
  newTask: 'New task',
  settings: 'Settings',
  quit: 'Quit',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  selectAll: 'Select all',
  view: 'View',
  reload: 'Reload',
  forceReload: 'Force reload',
  devTools: 'Developer tools',
  resetZoom: 'Actual size',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fullscreen: 'Full screen',
  window: 'Window',
  minimize: 'Minimize',
  close: 'Close',
  help: 'Help',
  guide: 'Guide',
  about: 'About',
};

export interface MenuActions {
  command: (name: 'new-task' | 'settings' | 'guide') => void;
  about: () => void;
}

/** Native application menu, localised with the same language as the UI. */
export function buildMenuTemplate(language: string, actions: MenuActions): MenuItemConstructorOptions[] {
  const labels = language.startsWith('en') ? EN : ZH;
  return [
    {
      label: labels.file,
      submenu: [
        { label: labels.newTask, accelerator: 'CmdOrCtrl+N', click: () => actions.command('new-task') },
        { label: labels.settings, accelerator: 'CmdOrCtrl+,', click: () => actions.command('settings') },
        { type: 'separator' },
        { label: labels.quit, role: 'quit' },
      ],
    },
    {
      label: labels.edit,
      submenu: [
        { label: labels.undo, role: 'undo' },
        { label: labels.redo, role: 'redo' },
        { type: 'separator' },
        { label: labels.cut, role: 'cut' },
        { label: labels.copy, role: 'copy' },
        { label: labels.paste, role: 'paste' },
        { label: labels.selectAll, role: 'selectAll' },
      ],
    },
    {
      label: labels.view,
      submenu: [
        { label: labels.reload, role: 'reload' },
        { label: labels.forceReload, role: 'forceReload' },
        { label: labels.devTools, role: 'toggleDevTools' },
        { type: 'separator' },
        { label: labels.resetZoom, role: 'resetZoom' },
        { label: labels.zoomIn, role: 'zoomIn' },
        { label: labels.zoomOut, role: 'zoomOut' },
        { type: 'separator' },
        { label: labels.fullscreen, role: 'togglefullscreen' },
      ],
    },
    {
      label: labels.window,
      submenu: [
        { label: labels.minimize, role: 'minimize' },
        { label: labels.close, role: 'close' },
      ],
    },
    {
      label: labels.help,
      submenu: [
        { label: labels.guide, accelerator: 'F1', click: () => actions.command('guide') },
        { label: labels.about, click: () => actions.about() },
      ],
    },
  ];
}
