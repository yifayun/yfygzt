/**
 * Minimal parser for Markdown documents that carry a YAML-ish frontmatter block,
 * as used by SKILL.md playbooks and knowledge notes:
 *
 *   ---
 *   name: release-notes
 *   description: Turn commits into release notes
 *   tags: release, docs
 *   ---
 *   # body...
 *
 * Only flat `key: value` pairs are supported on purpose — skills and knowledge
 * entries have simple metadata, and a full YAML parser would be a new dependency.
 */

export interface SkillDocument {
  name: string;
  description: string;
  content: string;
}

export interface KnowledgeDocument {
  title: string;
  content: string;
  tags: string[];
}

export interface ParsedFrontmatter {
  fields: Record<string, string>;
  body: string;
}

const FRONTMATTER = /^\uFEFF?---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/;

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Splits a leading `---` block from the Markdown body. */
export function parseFrontmatter(text: string): ParsedFrontmatter {
  const normalized = text.replace(/\r\n/g, '\n');
  const match = FRONTMATTER.exec(normalized);
  if (!match) return { fields: {}, body: normalized.trim() };

  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? '').split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const index = line.indexOf(':');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim().toLowerCase();
    if (!key) continue;
    fields[key] = stripQuotes(line.slice(index + 1));
  }
  return { fields, body: normalized.slice(match[0].length).trim() };
}

/** Last path segment of a Windows or POSIX path, without its extension. */
export function baseName(file: string): string {
  const normalized = file.replace(/\\/g, '/');
  const last = normalized.split('/').filter(Boolean).pop() ?? normalized;
  return last.replace(/\.(md|markdown|txt)$/i, '');
}

/** Splits `a, b` / `[a, b]` / `a b` style tag lists into clean values. */
export function parseTags(value: string): string[] {
  const inner = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  return inner
    .split(/[,;]/)
    .map((item) => stripQuotes(item).trim())
    .filter(Boolean);
}

/** First Markdown heading of a body, used as a fallback title. */
export function firstHeading(body: string): string | null {
  const match = /^#{1,6}\s+(.+)$/m.exec(body);
  return match ? match[1]!.trim() : null;
}

/**
 * Parses one SKILL.md document. `name` falls back to the file name, and the
 * description falls back to the first non-empty body line so imports never
 * produce a nameless skill.
 */
export function parseSkillDocument(file: string, text: string): SkillDocument {
  const { fields, body } = parseFrontmatter(text);
  const name = (fields.name ?? fields.title ?? '').trim() || baseName(file) || 'skill';
  const description =
    (fields.description ?? '').trim() ||
    body
      .split('\n')
      .map((line) => line.trim())
      .find((line) => Boolean(line) && !line.startsWith('#')) ||
    '';
  return { name, description, content: body || text.trim() };
}

/**
 * Parses one knowledge note. The title comes from the frontmatter, then the first
 * heading, then the file name; tags come from `tags:` in any list shape.
 */
export function parseKnowledgeDocument(file: string, text: string): KnowledgeDocument {
  const { fields, body } = parseFrontmatter(text);
  const title = (fields.title ?? fields.name ?? '').trim() || firstHeading(body) || baseName(file) || 'note';
  const tags = parseTags(fields.tags ?? fields.tag ?? '');
  return { title, content: body || text.trim(), tags };
}