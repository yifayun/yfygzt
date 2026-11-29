import { describe, expect, it } from 'vitest';
import { buildMenuTemplate } from '../src/desktop/menu';

const actions = { command: () => undefined, about: () => undefined };

describe('native menu', () => {
  it('is Chinese by default', () => {
    const menu = buildMenuTemplate('zh-CN', actions);
    expect(menu.map((item) => item.label)).toEqual(['文件', '编辑', '视图', '窗口', '帮助']);
    const file = menu[0]!.submenu as { label?: string }[];
    expect(file.map((item) => item.label)).toContain('新建任务');
    expect(file.map((item) => item.label)).toContain('设置');
  });

  it('follows the English UI language', () => {
    const menu = buildMenuTemplate('en-US', actions);
    expect(menu.map((item) => item.label)).toEqual(['File', 'Edit', 'View', 'Window', 'Help']);
  });
});
