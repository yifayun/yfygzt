import { describe, expect, it } from 'vitest';
import { en } from '../src/web/i18n/en';
import { zh } from '../src/web/i18n/zh';

function flatten(dict: unknown, prefix = ''): string[] {
  if (!dict || typeof dict !== 'object') return [];
  return Object.entries(dict as Record<string, unknown>).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'string' ? [path] : flatten(value, path);
  });
}

describe('i18n dictionaries', () => {
  it('has identical keys in Chinese and English', () => {
    const zhKeys = flatten(zh).sort();
    const enKeys = flatten(en).sort();
    expect(enKeys.filter((key) => !zhKeys.includes(key))).toEqual([]);
    expect(zhKeys.filter((key) => !enKeys.includes(key))).toEqual([]);
  });

  it('keeps placeholder names consistent per key', () => {
    const collect = (dict: unknown, prefix = ''): Map<string, string> => {
      const map = new Map<string, string>();
      if (!dict || typeof dict !== 'object') return map;
      for (const [key, value] of Object.entries(dict as Record<string, unknown>)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') {
          map.set(path, value);
        } else {
          for (const [child, childValue] of collect(value, path)) map.set(child, childValue);
        }
      }
      return map;
    };
    const zhMap = collect(zh);
    const enMap = collect(en);
    for (const [key, value] of zhMap) {
      const english = enMap.get(key) ?? '';
      const zhVars = [...value.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
      const enVars = [...english.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
      expect(enVars, `placeholder mismatch in ${key}`).toEqual(zhVars);
    }
  });
});
