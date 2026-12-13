import fs from 'node:fs/promises';
import type { Machine, MachineCapabilities } from '../shared/types';
import type { Repo } from '../db/repo';
import type { Host } from '../host/types';
import { HostError } from '../host/types';
import { LocalHost } from '../host/local';
import { SshHost, TrustRequiredError } from '../host/ssh';
import { WslHost } from '../host/wsl';
import { buildRuntimeArgv, presetById, runtimeName } from '../shared/runtimes';
import { effectivePreset, effectivePresets } from './runtime-config';
import type { SecretCodec } from './crypto';
import type { EventBus } from './events';

export interface ProbeStep {
  key: string;
  ok: boolean;
  detail: string;
}

export interface ProbeResult {
  ok: boolean;
  steps: ProbeStep[];
  capabilities?: MachineCapabilities;
  status: Machine['status'];
  statusDetail?: string | null;
  trustRequired?: { fingerprint: string };
}

/** Owns the live Host objects (local + SSH) and keeps machine status fresh. */
export class HostRegistry {
  private hosts = new Map<string, Host>();

  constructor(
    private readonly repo: Repo,
    private readonly codec: SecretCodec,
    private readonly bus: EventBus,
    private readonly dataDir: string,
  ) {}

  async get(machineId: string): Promise<Host> {
    const cached = this.hosts.get(machineId);
    if (cached) return cached;
    const machine = this.repo.getMachine(machineId);
    if (!machine) throw new HostError('机器不存在', machineId);
    const host = await this.create(machine);
    this.hosts.set(machineId, host);
    return host;
  }

  private async create(machine: Machine): Promise<Host> {
    if (machine.kind === 'local') return new LocalHost(machine.id);
    if (machine.kind === 'wsl') return new WslHost(machine.id, machine.host || 'Ubuntu');
    if (!machine.host || !machine.user) throw new HostError('SSH 机器缺少地址或用户名');
    const secrets = this.repo.getMachineSecrets(machine.id);
    const password = secrets.secret ? await this.codec.decrypt(secrets.secret) : undefined;
    const passphrase = secrets.passphrase ? await this.codec.decrypt(secrets.passphrase) : undefined;
    let privateKey: string | undefined;
    if (machine.keyPath) {
      try {
        privateKey = await fs.readFile(machine.keyPath, 'utf8');
      } catch (error) {
        throw new HostError('无法读取私钥文件', `${machine.keyPath}: ${String(error)}`);
      }
    }
    if (!password && !privateKey) throw new HostError('缺少 SSH 凭据', '请填写密码或选择私钥文件');
    return new SshHost(machine.id, {
      host: machine.host,
      port: machine.port ?? 22,
      user: machine.user,
      password,
      privateKey,
      passphrase,
      trustedFingerprint: machine.fingerprint,
    });
  }

  /** Full connection check with per-step diagnostics; used by the UI wizard. */
  async probe(machineId: string): Promise<ProbeResult> {
    const machine = this.repo.getMachine(machineId);
    if (!machine) throw new HostError('机器不存在');
    const steps: ProbeStep[] = [];
    this.setStatus(machineId, 'checking', null);
    let host: Host;
    try {
      host = await this.get(machineId);
      steps.push({ key: 'connect', ok: true, detail: machine.kind === 'local' ? '本地主机可用' : machine.kind === 'wsl' ? `WSL ${machine.host ?? ''} 已连接` : `${machine.user}@${machine.host}:${machine.port ?? 22} 已连接` });
    } catch (error) {
      if (error instanceof TrustRequiredError) {
        steps.push({ key: 'fingerprint', ok: false, detail: `需要确认指纹 SHA256:${error.fingerprint}` });
        this.setStatus(machineId, 'error', '需要确认服务器指纹');
        return { ok: false, steps, status: 'error', statusDetail: '需要确认服务器指纹', trustRequired: { fingerprint: error.fingerprint } };
      }
      const detail = error instanceof HostError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error);
      steps.push({ key: 'connect', ok: false, detail });
      this.setStatus(machineId, 'error', detail);
      return { ok: false, steps, status: 'error', statusDetail: detail };
    }

    let capabilities: MachineCapabilities = {};
    try {
      capabilities = await host.probe();
      steps.push({ key: 'probe', ok: true, detail: `${capabilities.os ?? '未知系统'} · ${capabilities.arch ?? ''}`.trim() });
    } catch (error) {
      if (error instanceof TrustRequiredError) {
        steps.push({ key: 'fingerprint', ok: false, detail: `需要确认指纹 SHA256:${error.fingerprint}` });
        this.setStatus(machineId, 'error', '需要确认服务器指纹');
        return { ok: false, steps, status: 'error', statusDetail: '需要确认服务器指纹', trustRequired: { fingerprint: error.fingerprint } };
      }
      steps.push({ key: 'probe', ok: false, detail: String(error) });
    }

    steps.push({
      key: 'git',
      ok: Boolean(capabilities.git),
      detail: capabilities.git ? `git 可用：${capabilities.gitVersion ?? capabilities.git}` : '未找到 git，远端构建需要先安装 git',
    });

    try {
      const detected = await detectCliRuntimes(host, this.repo);
      capabilities = {
        ...capabilities,
        runtimes: detected,
        claude: detected['cli:claude'],
        codex: detected['cli:codex'],
      };
    } catch {
      capabilities.runtimes = {};
    }

    try {
      const dir = machine.workRoot;
      await host.mkdirp(dir);
      const probeFile = host.join(dir, '.yfy-probe');
      await host.writeFile(probeFile, `yfy ${Date.now()}`);
      const echo = await host.readFile(probeFile);
      await host.rmrf(probeFile);
      steps.push({ key: 'write', ok: echo.length > 0, detail: `工作目录可写：${dir}` });
      capabilities.workRootWritable = true;
    } catch (error) {
      if (error instanceof TrustRequiredError) {
        steps.push({ key: 'fingerprint', ok: false, detail: `需要确认指纹 SHA256:${error.fingerprint}` });
        this.setStatus(machineId, 'error', '需要确认服务器指纹');
        return { ok: false, steps, status: 'error', statusDetail: '需要确认服务器指纹', trustRequired: { fingerprint: error.fingerprint } };
      }
      capabilities.workRootWritable = false;
      steps.push({ key: 'write', ok: false, detail: `工作目录不可写：${String(error)}` });
    }

    const runtimeIds = Object.keys(capabilities.runtimes ?? {});
    steps.push({
      key: 'cli',
      ok: runtimeIds.length > 0,
      detail: runtimeIds.length
        ? `检测到 ${runtimeIds.length} 个 CLI：${runtimeIds.map((id) => runtimeName(id)).join('、')}`
        : '未检测到 CLI Agent（仍可用 API 或模拟执行器）',
    });

    const ok = steps.every((step) => step.ok || step.key === 'cli');
    const detail = ok ? '连接正常' : '部分检查未通过';
    const verifiedRuntimes = machine.capabilities.verifiedRuntimes ?? [];
    const merged: MachineCapabilities = {
      ...capabilities,
      verifiedRuntimes,
      claudeVerified: verifiedRuntimes.includes('cli:claude'),
      codexVerified: verifiedRuntimes.includes('cli:codex'),
    };
    const updated = this.repo.updateMachine(machineId, {
      capabilities: merged,
      status: ok ? 'online' : 'error',
      statusDetail: detail,
      fingerprint: machine.fingerprint ?? undefined,
    });
    this.bus.publish({ type: 'machine.status', payload: { machineId, status: updated.status, detail, capabilities: merged } });
    return { ok, steps, capabilities: merged, status: updated.status, statusDetail: detail };
  }

  /** Verifies a CLI agent by asking it a one-word question. */
  async verifyCli(machineId: string, runtime: string): Promise<{ ok: boolean; detail: string }> {
    const machine = this.repo.getMachine(machineId);
    if (!machine) throw new HostError('机器不存在');
    const preset = effectivePreset(this.repo, runtime);
    if (!preset) throw new HostError(`未知的 CLI 执行器：${runtime}`);
    const host = await this.get(machineId);
    const prompt = 'Reply with the single word: OK';
    const argv = buildRuntimeArgv(preset, prompt, null);
    const result = await (async () => {
      try {
        const handle = await host.spawn(argv, {});
        let stdout = '';
        let stderr = '';
        handle.onData(({ stream, chunk }) => {
          if (stream === 'stdout') stdout += chunk;
          else stderr += chunk;
        });
        if (preset.promptMode === 'stdin') handle.write(prompt);
        handle.end();
        const timeout = new Promise<{ code: number }>((resolve) => {
          setTimeout(() => {
            void handle.kill();
            resolve({ code: -1 });
          }, 120_000);
        });
        const exit = await Promise.race([handle.wait(), timeout]);
        return { code: exit.code, stdout, stderr };
      } catch (error) {
        const message = error instanceof HostError ? `${error.message}${error.detail ? `：${error.detail}` : ''}` : String(error);
        return { code: -1, stdout: '', stderr: message };
      }
    })();
    const ok = result.code === 0 && /ok/i.test(result.stdout);
    const verified = new Set(machine.capabilities.verifiedRuntimes ?? []);
    if (ok) verified.add(runtime);
    else verified.delete(runtime);
    const verifiedRuntimes = [...verified];
    const capabilities: MachineCapabilities = {
      ...machine.capabilities,
      verifiedRuntimes,
      claudeVerified: verifiedRuntimes.includes('cli:claude'),
      codexVerified: verifiedRuntimes.includes('cli:codex'),
    };
    const label = runtimeName(runtime);
    this.repo.updateMachine(machineId, {
      capabilities,
      status: ok ? 'online' : machine.status,
      statusDetail: ok ? `${label} 已验证` : `${label} 验证失败`,
    });
    this.bus.publish({
      type: 'machine.status',
      payload: { machineId, status: ok ? 'online' : machine.status, detail: ok ? `${label} 已验证` : `${label} 验证失败`, capabilities },
    });
    return {
      ok,
      detail: ok ? `${label} 可用` : (result.stderr || result.stdout || '验证失败').trim().slice(0, 500),
    };
  }

  async refreshQuiet(machineId: string): Promise<Machine | null> {
    const machine = this.repo.getMachine(machineId);
    if (!machine) return null;
    if (machine.kind === 'local') {
      const host = await this.get(machineId);
      const capabilities = await host.probe().catch(() => machine.capabilities);
      return this.repo.updateMachine(machineId, { capabilities, status: 'online', statusDetail: '本地主机', lastSeen: Date.now() });
    }
    return machine;
  }

  trust(machineId: string, fingerprint: string): Machine {
    const machine = this.repo.getMachine(machineId);
    if (!machine) throw new HostError('机器不存在');
    this.repo.trustFingerprint(machineId, fingerprint, 'ssh-ed25519');
    const updated = this.repo.updateMachine(machineId, { fingerprint });
    this.hosts.delete(machineId);
    return updated;
  }

  invalidate(machineId: string): void {
    const host = this.hosts.get(machineId);
    if (host) void host.dispose();
    this.hosts.delete(machineId);
  }

  setStatus(machineId: string, status: Machine['status'], detail: string | null): void {
    this.repo.updateMachine(machineId, { status, statusDetail: detail, lastSeen: status === 'online' ? Date.now() : undefined });
    this.bus.publish({ type: 'machine.status', payload: { machineId, status, detail } });
  }

  async disposeAll(): Promise<void> {
    for (const host of this.hosts.values()) {
      await host.dispose().catch(() => undefined);
    }
    this.hosts.clear();
  }
}

/** Finds every supported CLI agent on the machine (one shell call per binary). */
async function detectCliRuntimes(host: Host, repo: Repo): Promise<Record<string, string>> {
  const presets = effectivePresets(repo);
  if (host.kind === 'local') {
    const isWindows = process.platform === 'win32';
    if (isWindows) {
      // One `where` call instead of one per binary keeps startup fast.
      const result = await host.execShell(`where ${presets.map((preset) => preset.binary).join(' ')}`).catch(() => null);
      const found: Record<string, string> = {};
      for (const line of (result?.stdout ?? '').split(/\r?\n/)) {
        const path = line.trim();
        if (!path) continue;
        const base = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1).replace(/\.(exe|cmd|bat)$/i, '');
        const preset = presets.find((item) => item.binary.toLowerCase() === base.toLowerCase());
        if (preset && !found[preset.id]) found[preset.id] = path;
      }
      return found;
    }
    const results = await Promise.all(
      presets.map(async (preset) => {
        const result = await host.execShell(`command -v ${preset.binary}`).catch(() => null);
        if (!result || result.code !== 0) return null;
        const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
        return first ? ([preset.id, first] as [string, string]) : null;
      }),
    );
    return Object.fromEntries(results.filter((item): item is [string, string] => Boolean(item)));
  }
  const script = presets.map(
    (preset) => `p=$(command -v ${preset.binary} 2>/dev/null) && echo "${preset.id}=$p"`,
  ).join('; ');
  const result = await host.execShell(script).catch(() => null);
  const detected: Record<string, string> = {};
  if (!result) return detected;
  for (const line of result.stdout.split(/\r?\n/)) {
    const index = line.indexOf('=');
    if (index > 0) detected[line.slice(0, index)] = line.slice(index + 1);
  }
  return detected;
}
