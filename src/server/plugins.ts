import fs from 'node:fs';
import path from 'node:path';

export interface PluginTemplate {
  id: string;
  name: string;
  description?: string;
  title: string;
  spec: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  homepage?: string;
  templates?: PluginTemplate[];
}

export interface InstalledPlugin extends PluginManifest {
  enabled: boolean;
  builtin: boolean;
}

interface PluginState {
  enabled: Record<string, boolean>;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;

function catalogDir(): string {
  return path.resolve(__dirname, '..', '..', 'plugins', 'catalog');
}

function readManifest(dir: string): PluginManifest | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')) as PluginManifest;
    if (!data.id || !ID_PATTERN.test(data.id) || !data.name || !data.version) return null;
    return data;
  } catch {
    return null;
  }
}

/** Local plugin registry: installs catalog packs into the data directory. */
export class PluginService {
  private readonly pluginsDir: string;
  private readonly stateFile: string;

  constructor(dataDir: string) {
    this.pluginsDir = path.join(dataDir, 'plugins');
    this.stateFile = path.join(this.pluginsDir, 'state.json');
    fs.mkdirSync(this.pluginsDir, { recursive: true });
  }

  private state(): PluginState {
    try {
      return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as PluginState;
    } catch {
      return { enabled: {} };
    }
  }

  private saveState(state: PluginState): void {
    fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2));
  }

  catalog(): PluginManifest[] {
    try {
      return fs
        .readdirSync(catalogDir(), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => readManifest(path.join(catalogDir(), entry.name)))
        .filter((item): item is PluginManifest => Boolean(item));
    } catch {
      return [];
    }
  }

  list(): InstalledPlugin[] {
    const state = this.state();
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => readManifest(path.join(this.pluginsDir, entry.name)))
      .filter((item): item is PluginManifest => Boolean(item))
      .map((manifest) => ({
        ...manifest,
        enabled: state.enabled[manifest.id] !== false,
        builtin: this.catalog().some((item) => item.id === manifest.id),
      }));
  }

  install(catalogId: string): InstalledPlugin {
    if (!ID_PATTERN.test(catalogId)) throw new Error('插件 ID 不合法');
    const source = path.join(catalogDir(), catalogId);
    const manifest = readManifest(source);
    if (!manifest) throw new Error('插件包里没有有效的 plugin.json');
    const target = path.join(this.pluginsDir, manifest.id);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(source, target, { recursive: true });
    const state = this.state();
    state.enabled[manifest.id] = true;
    this.saveState(state);
    return this.list().find((item) => item.id === manifest.id)!;
  }

  installFromManifest(manifest: PluginManifest): InstalledPlugin {
    if (!manifest?.id || !ID_PATTERN.test(manifest.id) || !manifest.name || !manifest.version) throw new Error('插件清单不合法');
    const templates = Array.isArray(manifest.templates)
      ? manifest.templates.filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.spec === 'string')
      : [];
    const target = path.join(this.pluginsDir, manifest.id);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'plugin.json'), JSON.stringify({ ...manifest, templates }, null, 2));
    const state = this.state();
    state.enabled[manifest.id] = true;
    this.saveState(state);
    return this.list().find((item) => item.id === manifest.id)!;
  }

  setEnabled(id: string, enabled: boolean): InstalledPlugin {
    const plugin = this.list().find((item) => item.id === id);
    if (!plugin) throw new Error('插件未安装');
    const state = this.state();
    state.enabled[id] = enabled;
    this.saveState(state);
    return { ...plugin, enabled };
  }

  uninstall(id: string): void {
    if (!this.list().some((item) => item.id === id)) throw new Error('插件未安装');
    fs.rmSync(path.join(this.pluginsDir, id), { recursive: true, force: true });
    const state = this.state();
    delete state.enabled[id];
    this.saveState(state);
  }

  templates(): PluginTemplate[] {
    return this.list()
      .filter((plugin) => plugin.enabled)
      .flatMap((plugin) => plugin.templates ?? []);
  }
}
