import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startServer, type RunningServer } from '../src/server/index';
import { parseFrontmatter, parseKnowledgeDocument, parseSkillDocument, parseTags } from '../src/shared/markdown-import';

/**
 * The skills and knowledge pages can import a whole folder of Markdown files.
 * These tests cover the pure parser and the two API endpoints that back the
 * import dialog (scan → preview, import → create/update).
 */

describe('markdown-import parser', () => {
  test('reads flat frontmatter and strips the block from the body', () => {
    const parsed = parseFrontmatter('---\nname: "release-notes"\ndescription: Turn commits into notes\n---\n# Steps\n\n1. do it');
    expect(parsed.fields.name).toBe('release-notes');
    expect(parsed.fields.description).toBe('Turn commits into notes');
    expect(parsed.body).toBe('# Steps\n\n1. do it');
  });

  test('treats a document without frontmatter as pure body', () => {
    const parsed = parseFrontmatter('# Just a note\n\nbody');
    expect(parsed.fields).toEqual({});
    expect(parsed.body).toBe('# Just a note\n\nbody');
  });

  test('normalises CRLF documents so Windows files import cleanly', () => {
    const parsed = parseFrontmatter('---\r\nname: crlf\r\n---\r\nbody line');
    expect(parsed.fields.name).toBe('crlf');
    expect(parsed.body).toBe('body line');
  });

  test('derives a skill name from the file and a description from the first line', () => {
    const skill = parseSkillDocument('C:\\skills\\deploy\\SKILL.md', '# Deploy runbook\n\nAlways run tests first.');
    expect(skill.name).toBe('SKILL');
    expect(skill.description).toBe('Always run tests first.');
    expect(skill.content).toContain('Deploy runbook');
  });

  test('prefers frontmatter metadata over the fallbacks', () => {
    const skill = parseSkillDocument('/tmp/x/SKILL.md', '---\nname: Review PRs\ndescription: How we review\n---\n# Body');
    expect(skill).toMatchObject({ name: 'Review PRs', description: 'How we review', content: '# Body' });
  });

  test('derives a knowledge title from the first heading and parses tags', () => {
    const entry = parseKnowledgeDocument('/notes/payments.md', '# 支付约定\n\n正文');
    expect(entry.title).toBe('支付约定');
    expect(entry.content).toBe('# 支付约定\n\n正文');
    expect(entry.tags).toEqual([]);
  });

  test('accepts comma, semicolon and bracketed tag lists', () => {
    expect(parseTags('a, b;c')).toEqual(['a', 'b', 'c']);
    expect(parseTags('[docs, release]')).toEqual(['docs', 'release']);
    expect(parseTags('')).toEqual([]);
  });

  test('uses the frontmatter title when present', () => {
    const entry = parseKnowledgeDocument('/notes/a.md', '---\ntitle: Release process\ntags: release, docs\n---\n# Ignored heading');
    expect(entry.title).toBe('Release process');
    expect(entry.tags).toEqual(['release', 'docs']);
  });
});

describe('markdown import endpoints', () => {
  let server: RunningServer;
  let base = '';
  let root = '';

  const call = async (method: string, url: string, body?: unknown): Promise<Response> =>
    fetch(base + url, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  beforeAll(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-import-'));
    server = await startServer({ dataDir, port: 0, staticDir: null, seed: true, token: null });
    base = `http://127.0.0.1:${server.port}`;

    root = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-import-docs-'));
    fs.mkdirSync(path.join(root, 'nested'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'SKILL.md'),
      '---\nname: Release notes\ndescription: Turn commits into notes\n---\n# Steps\n\n1. collect\n',
      'utf8',
    );
    fs.writeFileSync(path.join(root, 'nested', 'other.md'), '# Second skill\n\nBody text.', 'utf8');
    fs.writeFileSync(path.join(root, 'notes.md'), '---\ntitle: Payments\ntags: billing, docs\n---\n# Background\n', 'utf8');
    fs.writeFileSync(path.join(root, 'ignore.json'), '{}', 'utf8');
  }, 120_000);

  afterAll(async () => {
    await server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('scans a folder and previews skills with their metadata', async () => {
    const response = await call('POST', '/api/skills/scan', { dir: root });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      truncated: boolean;
      items: { file: string; name: string; description: string; exists: boolean }[];
    };
    // Only Markdown files are picked up, including the nested one.
    expect(payload.items.length).toBe(3);
    expect(payload.truncated).toBe(false);
    const release = payload.items.find((item) => item.name === 'Release notes');
    expect(release?.description).toBe('Turn commits into notes');
    expect(release?.exists).toBe(false);
    expect(payload.items.map((item) => item.name)).toContain('other');
  });

  test('imports skills, then skips duplicates and updates on overwrite', async () => {
    const first = await call('POST', '/api/skills/import', { dir: root });
    expect(first.status).toBe(200);
    const created = (await first.json()) as { imported: number; updated: number; skipped: number };
    expect(created).toMatchObject({ imported: 3, updated: 0, skipped: 0 });

    const skills = (await (await call('GET', '/api/skills')).json()) as { skills: { name: string; description: string }[] };
    expect(skills.skills.some((skill) => skill.name === 'Release notes')).toBe(true);

    const again = (await (await call('POST', '/api/skills/import', { dir: root })).json()) as { imported: number; skipped: number };
    expect(again).toMatchObject({ imported: 0, skipped: 3 });

    const overwritten = (await (await call('POST', '/api/skills/import', { dir: root, overwrite: true })).json()) as { updated: number };
    expect(overwritten.updated).toBe(3);
  });

  test('scans and imports knowledge entries with tags', async () => {
    const scan = await call('POST', '/api/knowledge/scan', { dir: root });
    expect(scan.status).toBe(200);
    const preview = (await scan.json()) as { items: { title: string; tags: string[] }[] };
    expect(preview.items.map((item) => item.title)).toContain('Payments');

    const imported = await call('POST', '/api/knowledge/import', { dir: root });
    expect(imported.status).toBe(200);
    const result = (await imported.json()) as { imported: number };
    expect(result.imported).toBe(3);

    const entries = (await (await call('GET', '/api/knowledge')).json()) as { entries: { title: string; tags: string[] }[] };
    expect(entries.entries.find((entry) => entry.title === 'Payments')?.tags).toEqual(['billing', 'docs']);
  });

  test('rejects a missing or unknown folder', async () => {
    const missing = await call('POST', '/api/skills/scan', {});
    expect(missing.status).toBe(400);

    const unknown = await call('POST', '/api/skills/scan', { dir: path.join(root, 'does-not-exist') });
    expect(unknown.status).toBe(409);
    expect((await unknown.json()) as { error: string }).toHaveProperty('error');
  });
});