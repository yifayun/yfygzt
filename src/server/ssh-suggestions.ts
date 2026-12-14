import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface HostsEntry {
  name: string;
  address: string;
}

export interface KnownHostEntry {
  host: string;
  port: number;
}

export interface SshConfigEntry {
  alias: string;
  hostname: string | null;
  user: string | null;
  port: number | null;
  identityFile: string | null;
}

const IGNORED_NAMES = new Set(['localhost', 'localhost.localdomain', 'broadcasthost', 'ip6-localhost', 'ip6-loopback']);

export function parseHosts(content: string): HostsEntry[] {
  const entries: HostsEntry[] = [];
  const seen = new Set<string>();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.split('#')[0]?.trim();
    if (!line) continue;
    const tokens = line.split(/\s+/);
    if (tokens.length < 2) continue;
    const address = tokens[0]!;
    if (/^(127\.|0\.0\.0\.0$|::1$|ff0|fe80)/i.test(address)) continue;
    for (const name of tokens.slice(1)) {
      if (!name || IGNORED_NAMES.has(name.toLowerCase()) || seen.has(name)) continue;
      seen.add(name);
      entries.push({ name, address });
    }
    if (entries.length >= 200) break;
  }
  return entries;
}

export function parseSshConfig(content: string, home = os.homedir()): SshConfigEntry[] {
  const entries: SshConfigEntry[] = [];
  let current: (SshConfigEntry & { patterns: string[] }) | null = null;
  const flush = () => {
    if (!current) return;
    const alias = current.patterns.find((pattern) => !/[*?]/.test(pattern));
    if (alias) {
      entries.push({
        alias,
        hostname: current.hostname,
        user: current.user,
        port: current.port,
        identityFile: current.identityFile,
      });
    }
    current = null;
  };

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(\w+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === 'host' || key === 'match') {
      flush();
      if (key === 'host') {
        current = {
          alias: '',
          hostname: null,
          user: null,
          port: null,
          identityFile: null,
          patterns: value.split(/\s+/).filter(Boolean),
        };
      }
      continue;
    }
    if (!current) continue;
    if (key === 'hostname') current.hostname = value;
    else if (key === 'user') current.user = value;
    else if (key === 'port') current.port = Number(value) || null;
    else if (key === 'identityfile') current.identityFile = expandPath(value.replace(/^"|"$/g, ''), home);
    if (entries.length >= 200) break;
  }
  flush();
  return entries.filter((entry, index, list) => list.findIndex((item) => item.alias === entry.alias) === index);
}

// `path.isAbsolute` only understands the running platform's syntax: on Linux a
// config written on Windows (`C:/keys/id_rsa`) looks relative and would be
// rewritten to `~/.ssh/C:/keys/id_rsa`. Recognize both syntaxes everywhere.
const WINDOWS_ABSOLUTE = /^(?:[a-zA-Z]:[\\/]|\\\\)/;

function isAbsoluteAnyPlatform(value: string): boolean {
  return path.isAbsolute(value) || WINDOWS_ABSOLUTE.test(value);
}

function expandPath(value: string, home: string): string {
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  if (isAbsoluteAnyPlatform(value)) return value;
  return path.join(home, '.ssh', value);
}

export function parseKnownHosts(content: string): KnownHostEntry[] {
  const entries: KnownHostEntry[] = [];
  const seen = new Set<string>();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const first = line.split(/\s+/)[0] ?? '';
    if (!first || first.startsWith('|')) continue;
    for (const pattern of first.split(',')) {
      if (!pattern || /[*?]/.test(pattern)) continue;
      let host = pattern;
      let port = 22;
      const bracket = /^\[(.+)\]:(\d+)$/.exec(pattern);
      if (bracket) {
        host = bracket[1]!;
        port = Number(bracket[2]) || 22;
      }
      const key = `${host}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ host, port });
      if (entries.length >= 100) break;
    }
    if (entries.length >= 100) break;
  }
  return entries;
}

function hostsFilePath(): string {
  if (process.platform === 'win32') {
    return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
  }
  return '/etc/hosts';
}

/** Suggestions for the machine dialog: local hosts file and ~/.ssh/config. */
export function readSshSuggestions(): { hostsPath: string; sshConfigPath: string; knownHostsPath: string; hosts: HostsEntry[]; configs: SshConfigEntry[]; knownHosts: KnownHostEntry[] } {
  const hostsPath = hostsFilePath();
  const sshConfigPath = path.join(os.homedir(), '.ssh', 'config');
  const knownHostsPath = path.join(os.homedir(), '.ssh', 'known_hosts');
  let hosts: HostsEntry[] = [];
  let configs: SshConfigEntry[] = [];
  let knownHosts: KnownHostEntry[] = [];
  try {
    hosts = parseHosts(fs.readFileSync(hostsPath, 'utf8'));
  } catch {
    hosts = [];
  }
  try {
    configs = parseSshConfig(fs.readFileSync(sshConfigPath, 'utf8'));
  } catch {
    configs = [];
  }
  try {
    knownHosts = parseKnownHosts(fs.readFileSync(knownHostsPath, 'utf8'));
  } catch {
    knownHosts = [];
  }
  return { hostsPath, sshConfigPath, knownHostsPath, hosts, configs, knownHosts };
}
