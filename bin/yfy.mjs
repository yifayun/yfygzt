#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flags = {};
const positional = [];
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg.startsWith('--')) {
    const key = arg.slice(2);
    const next = args[index + 1];
    if (!next || next.startsWith('--')) flags[key] = true;
    else {
      flags[key] = next;
      index += 1;
    }
  } else {
    positional.push(arg);
  }
}

function defaultDataDir() {
  if (process.env.YFY_DATA_DIR) return process.env.YFY_DATA_DIR;
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? os.homedir(), 'yifuyun-workspace', 'data');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'yifuyun-workspace', 'data');
  return path.join(os.homedir(), '.config', 'yifuyun-workspace', 'data');
}

const dataDir = flags['data-dir'] ?? defaultDataDir();
let server = { url: process.env.YFY_URL ?? 'http://127.0.0.1:8787', token: process.env.YFY_TOKEN ?? null };
try {
  const info = JSON.parse(fs.readFileSync(path.join(dataDir, 'cli.json'), 'utf8'));
  server = { url: flags.url ?? info.url ?? server.url, token: flags.token ?? info.token ?? server.token };
} catch {
  // no running desktop app; flags/env decide
}
if (flags.url) server.url = flags.url;
if (flags.token) server.token = flags.token;

async function api(method, route, body) {
  const response = await fetch(server.url.replace(/\/+$/, '') + route, {
    method,
    headers: { 'content-type': 'application/json', ...(server.token ? { 'x-yfy-token': server.token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const detail = data && data.error ? data.error : text.slice(0, 300);
    throw new Error(`${method} ${route} → ${response.status}: ${detail}`);
  }
  return data;
}

function table(rows, columns) {
  if (!rows.length) return '(none)';
  const widths = columns.map((column) => Math.max(column.label.length, ...rows.map((row) => String(row[column.key] ?? '').length)));
  const line = (values) => values.map((value, index) => String(value ?? '').padEnd(widths[index])).join('  ');
  return [line(columns.map((column) => column.label)), line(widths.map((width) => '-'.repeat(width))), ...rows.map((row) => line(columns.map((column) => row[column.key] ?? '')))].join('\n');
}

const command = positional[0] ?? 'status';

try {
  if (command === 'status') {
    const data = await api('GET', '/api/bootstrap');
    console.log(`team: ${data.team?.name ?? '-'}`);
    console.log(`projects: ${data.projects?.length ?? 0}  agents: ${data.agents?.length ?? 0}  machines: ${data.machines?.length ?? 0}`);
    const tasks = await api('GET', '/api/tasks');
    const list = Array.isArray(tasks) ? tasks : tasks.tasks ?? [];
    const waiting = list.filter((task) => task.phase === 'confirm' || task.phase === 'review').length;
    console.log(`tasks: ${list.length}  waiting: ${waiting}`);
  } else if (command === 'projects') {
    const data = await api('GET', '/api/bootstrap');
    console.log(table(data.projects ?? [], [{ key: 'id', label: 'ID' }, { key: 'name', label: 'NAME' }, { key: 'baseBranch', label: 'BASE' }]));
  } else if (command === 'agents') {
    const data = await api('GET', '/api/agents');
    console.log(table(data ?? [], [{ key: 'id', label: 'ID' }, { key: 'name', label: 'NAME' }, { key: 'runtime', label: 'RUNTIME' }]));
  } else if (command === 'tasks') {
    const data = await api('GET', '/api/tasks');
    const list = Array.isArray(data) ? data : data.tasks ?? [];
    const filtered = list.filter((task) => !task.parentId && (!flags.project || task.projectId === flags.project));
    console.log(table(filtered.slice(0, 40), [{ key: 'seq', label: '#' }, { key: 'phase', label: 'PHASE' }, { key: 'title', label: 'TITLE' }, { key: 'id', label: 'ID' }]));
  } else if (command === 'new') {
    const projectId = flags.project;
    const title = flags.title;
    if (!projectId || !title) throw new Error('用法: yfy new --project <id> --title "..." [--spec "..."] [--start]');
    const task = await api('POST', '/api/tasks', { projectId, title, spec: flags.spec ?? '' });
    console.log(`created #${task.seq} ${task.id} ${task.title}`);
    if (flags.start) {
      await api('POST', `/api/tasks/${task.id}/start`, { mode: 'plan' });
      console.log('started (plan)');
    }
  } else if (command === 'start') {
    const id = positional[1];
    if (!id) throw new Error('用法: yfy start <taskId> [--mode plan|run]');
    await api('POST', `/api/tasks/${id}/start`, { mode: flags.mode === 'run' ? 'run' : 'plan' });
    console.log(`started ${id}`);
  } else if (command === 'confirm') {
    const id = positional[1];
    if (!id) throw new Error('用法: yfy confirm <taskId>');
    await api('POST', `/api/tasks/${id}/confirm`, {});
    console.log(`confirmed ${id}`);
  } else if (command === 'done') {
    const id = positional[1];
    if (!id) throw new Error('用法: yfy done <taskId>');
    await api('POST', `/api/tasks/${id}/done`, { merge: true });
    console.log(`done ${id}`);
  } else if (command === 'usage') {
    const data = await api('GET', '/api/usage');
    console.log(`today: ${data.today?.tokens ?? 0} tokens / ${data.today?.runs ?? 0} runs`);
    console.log(`month: ${data.month?.tokens ?? 0} tokens / ${data.month?.runs ?? 0} runs`);
    console.log(`quota: ${data.quota?.enabled ? `${data.quota.daily || '∞'}/${data.quota.monthly || '∞'}` : 'off'}`);
  } else {
    console.log(`unknown command: ${command}`);
    console.log('commands: status | projects | agents | tasks [--project id] | new --project id --title ... [--spec ...] [--start] | start <id> [--mode run] | confirm <id> | done <id> | usage');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
