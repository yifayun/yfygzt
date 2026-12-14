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

/**
 * Metadata that ships with the app next to the catalog packs and cannot be
 * derived from a single `plugin.json`: which shelf a pack belongs to, its tags,
 * whether it is featured, and its changelog. Keeping it in one index file means
 * the marketplace works offline — no registry round trip to browse.
 */
export interface PluginIndexEntry {
  id: string;
  category?: string;
  tags?: string[];
  featured?: boolean;
  changelog?: { version: string; notes: string }[];
}

export interface PluginCatalogEntry extends PluginManifest {
  category: string;
  tags: string[];
  featured: boolean;
  changelog: { version: string; notes: string }[];
  /** Version currently on disk, or null when the pack is not installed. */
  installedVersion: string | null;
  /** True when the catalog ships a newer version than the installed one. */
  updateAvailable: boolean;
}

export interface PluginUpdate {
  id: string;
  name: string;
  installedVersion: string;
  latestVersion: string;
}

interface PluginState {
  enabled: Record<string, boolean>;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;

function catalogDir(): string {
  return path.resolve(__dirname, '..', '..', 'plugins', 'catalog');
}

function indexPath(): string {
  return path.resolve(__dirname, '..', '..', 'plugins', 'index.json');
}

/**
 * Compares two dotted versions (`1.2.3`, `2.0.0-rc.1`). Numeric segments compare
 * as numbers so `1.10.0` sorts above `1.9.0`; a pre-release tail on an otherwise
 * equal version sorts below the release, which is what "is there an upgrade"
 * means for a pack that publishes release candidates.
 */
export function compareVersions(a: string, b: string): number {
  const split = (value: string) => {
    const [core, ...pre] = value.trim().replace(/^v/i, '').split('+')[0]!.split('-');
    return { core: (core ?? '').split('.'), pre: pre.join('-') };
  };
  const left = split(a);
  const right = split(b);
  const length = Math.max(left.core.length, right.core.length);
  for (let index = 0; index < length; index += 1) {
    const leftRaw = left.core[index] ?? '0';
    const rightRaw = right.core[index] ?? '0';
    const leftNum = Number(leftRaw);
    const rightNum = Number(rightRaw);
    const leftIsNum = Number.isFinite(leftNum);
    const rightIsNum = Number.isFinite(rightNum);
    if (leftIsNum && rightIsNum) {
      if (leftNum !== rightNum) return leftNum < rightNum ? -1 : 1;
      continue;
    }
    const compared = leftRaw.localeCompare(rightRaw);
    if (compared !== 0) return compared < 0 ? -1 : 1;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre.localeCompare(right.pre) < 0 ? -1 : 1;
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

  /** The bundled index, tolerant of a missing or partially written file. */
  index(): PluginIndexEntry[] {
    try {
      const data = JSON.parse(fs.readFileSync(indexPath(), 'utf8')) as { plugins?: unknown };
      if (!Array.isArray(data.plugins)) return [];
      return data.plugins.filter((item): item is PluginIndexEntry => {
        if (!item || typeof item !== 'object') return false;
        const entry = item as PluginIndexEntry;
        return typeof entry.id === 'string' && ID_PATTERN.test(entry.id);
      });
    } catch {
      return [];
    }
  }

  /**
   * The catalog plus everything the marketplace needs to render a card without
   * a network call: shelf, tags, changelog, and the installed version so the UI
   * can offer "update" instead of "install".
   */
  marketplace(): PluginCatalogEntry[] {
    const installed = new Map(this.list().map((plugin) => [plugin.id, plugin]));
    const index = new Map(this.index().map((entry) => [entry.id, entry]));
    return this.catalog().map((manifest) => {
      const entry = index.get(manifest.id);
      const current = installed.get(manifest.id);
      const installedVersion = current?.version ?? null;
      return {
        ...manifest,
        category: entry?.category ?? 'general',
        tags: entry?.tags ?? [],
        featured: entry?.featured ?? false,
        changelog: entry?.changelog ?? [{ version: manifest.version, notes: '—' }],
        installedVersion,
        updateAvailable: Boolean(installedVersion && compareVersions(manifest.version, installedVersion) > 0),
      };
    });
  }

  /** Installed packs whose bundled version is newer than what is on disk. */
  updates(): PluginUpdate[] {
    return this.marketplace()
      .filter((entry) => entry.updateAvailable)
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        installedVersion: entry.installedVersion!,
        latestVersion: entry.version,
      }));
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

  /**
   * Replaces every installed bundle from the catalog, keeping the enabled flag.
   * `install` already overwrites, so an update is just an install that preserves
   * the user's on/off choice instead of force-enabling the pack again.
   */
  updateInstalled(catalogId: string): InstalledPlugin {
    const current = this.list().find((item) => item.id === catalogId);
    if (!current) throw new Error('插件未安装');
    const manifest = readManifest(path.join(catalogDir(), catalogId));
    if (!manifest) throw new Error('插件包里没有有效的 plugin.json');
    if (compareVersions(manifest.version, current.version) <= 0) {
      throw new Error(`已是最新版本（${current.version}）`);
    }
    const target = path.join(this.pluginsDir, manifest.id);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(path.join(catalogDir(), catalogId), target, { recursive: true });
    const state = this.state();
    state.enabled[manifest.id] = current.enabled;
    this.saveState(state);
    return this.list().find((item) => item.id === manifest.id)!;
  }

  /** Updates every installed pack that has a newer bundled version. */
  updateAll(): { updated: InstalledPlugin[]; skipped: string[] } {
    const updated: InstalledPlugin[] = [];
    const skipped: string[] = [];
    for (const update of this.updates()) {
      try {
        updated.push(this.updateInstalled(update.id));
      } catch {
        skipped.push(update.id);
      }
    }
    return { updated, skipped };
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
