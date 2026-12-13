import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';
import { MIGRATIONS } from './migrations';

export type SqlValue = string | number | null | Uint8Array;

/**
 * Thin synchronous wrapper around sql.js. The whole file is kept in memory
 * and flushed atomically (tmp file + rename) on a short debounce, which is
 * plenty for a single-user desktop app and keeps packaging free of native
 * modules.
 */
export class Db {
  private db: SqlJsDatabase;
  private dirty = false;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  private constructor(
    db: SqlJsDatabase,
    private readonly file: string,
  ) {
    this.db = db;
  }

  static async open(file: string): Promise<Db> {
    const SQL: SqlJsStatic = await initSqlJs({
      wasmBinary: loadWasm(),
    });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let database: SqlJsDatabase;
    if (fs.existsSync(file)) {
      database = new SQL.Database(new Uint8Array(fs.readFileSync(file)));
    } else {
      database = new SQL.Database();
    }
    const db = new Db(database, file);
    db.migrate();
    return db;
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY);');
    const applied = new Set<number>();
    for (const row of this.all<{ version: number }>('SELECT version FROM schema_migrations')) {
      applied.add(row.version);
    }
    MIGRATIONS.forEach((sql, index) => {
      const version = index + 1;
      if (applied.has(version)) return;
      this.db.exec('BEGIN');
      try {
        this.db.exec(sql);
        this.run('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        const message = error instanceof Error ? error.message : String(error);
        if (/duplicate column name/i.test(message)) {
          this.run('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
          return;
        }
        throw error;
      }
    });
    this.persistNow();
  }

  all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      if (params.length) stmt.bind(params as never);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  run(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params as never);
    this.markDirty();
  }

  exec(sql: string): void {
    this.db.exec(sql);
    this.markDirty();
  }

  scalar<T = number>(sql: string, params: SqlValue[] = []): T | undefined {
    const row = this.get<Record<string, T>>(sql, params);
    if (!row) return undefined;
    const values = Object.values(row);
    return values[0];
  }

  private markDirty(): void {
    if (this.closed) return;
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.persistNow();
    }, 120);
  }

  persistNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.closed || !this.dirty) return;
    const data = Buffer.from(this.db.export());
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }

  close(): void {
    if (this.closed) return;
    this.persistNow();
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // already closed by the engine
    }
  }
}

function loadWasm(): ArrayBuffer {
  // Works both from node_modules and from an asar-unpacked resources dir.
  const candidates = [
    'sql.js/dist/sql-wasm.wasm',
    path.join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm'),
  ];
  for (const candidate of candidates) {
    try {
      const resolved = candidate.startsWith('sql.js') ? require.resolve(candidate) : candidate;
      if (fs.existsSync(resolved)) {
        const buffer = fs.readFileSync(resolved);
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
      }
    } catch {
      // try next candidate
    }
  }
  throw new Error('无法找到 sql.js 的 wasm 文件（sql-wasm.wasm）');
}
