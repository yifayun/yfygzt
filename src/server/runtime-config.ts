import type { RuntimePreset } from '../shared/runtimes';
import { RUNTIME_PRESETS } from '../shared/runtimes';
import type { Repo } from '../db/repo';

export interface RuntimeOverride {
  args?: string[];
  binary?: string;
  promptMode?: 'stdin' | 'arg';
}

const META_KEY = 'runtime.overrides';

export function getRuntimeOverrides(repo: Repo): Record<string, RuntimeOverride> {
  const raw = repo.getMeta(META_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, RuntimeOverride>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveRuntimeOverride(repo: Repo, id: string, patch: RuntimeOverride | null): void {
  const overrides = getRuntimeOverrides(repo);
  if (patch === null) {
    delete overrides[id];
  } else {
    overrides[id] = patch;
  }
  repo.setMeta(META_KEY, JSON.stringify(overrides));
}

export function effectivePreset(repo: Repo, id: string): RuntimePreset | null {
  const base = RUNTIME_PRESETS.find((preset) => preset.id === id);
  if (!base) return null;
  const override = getRuntimeOverrides(repo)[id];
  if (!override) return base;
  return {
    ...base,
    binary: override.binary ?? base.binary,
    args: override.args ?? base.args,
    promptMode: override.promptMode ?? base.promptMode,
  };
}

export function effectivePresets(repo: Repo): RuntimePreset[] {
  const overrides = getRuntimeOverrides(repo);
  return RUNTIME_PRESETS.map((preset) => {
    const override = overrides[preset.id];
    if (!override) return preset;
    return {
      ...preset,
      binary: override.binary ?? preset.binary,
      args: override.args ?? preset.args,
      promptMode: override.promptMode ?? preset.promptMode,
    };
  });
}
