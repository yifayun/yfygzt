import { useCallback } from 'react';
import { useAppStore } from '../store/app';
import { en } from './en';
import { zh } from './zh';

export type Language = 'zh-CN' | 'en-US';

const DICTS: Record<Language, unknown> = { 'zh-CN': zh, 'en-US': en };

function lookup(dict: unknown, key: string): string | undefined {
  const parts = key.split('.');
  let node: unknown = dict;
  for (const part of parts) {
    if (node && typeof node === 'object' && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === 'string' ? node : undefined;
}

export function translate(language: Language, key: string, vars?: Record<string, string | number>): string {
  const primary = lookup(DICTS[language], key);
  const fallback = lookup(DICTS['zh-CN'], key);
  let text = primary ?? fallback ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{{${name}}}`, String(value));
    }
  }
  return text;
}

export function useT() {
  const language = useAppStore((state) => state.language);
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language],
  );
}

export function allKeys(): string[] {
  const collect = (dict: unknown, prefix = ''): string[] => {
    if (!dict || typeof dict !== 'object') return [];
    return Object.entries(dict as Record<string, unknown>).flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return typeof value === 'string' ? [path] : collect(value, path);
    });
  };
  return collect(zh);
}

export function missingEnglishKeys(): string[] {
  return allKeys().filter((key) => !lookup(en, key));
}
