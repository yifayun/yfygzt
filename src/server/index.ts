import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { Db } from '../db';
import { Repo } from '../db/repo';
import { createApp } from './app';
import { createFileSecretCodec, createSafeStorageCodec, type SafeStorageLike, type SecretCodec } from './crypto';
import { EventBus } from './events';
import { HostRegistry } from './hosts';
import { Orchestrator } from './orchestrator';
import { seedDefaults } from './seed';
import { APP_VERSION } from '../shared/version';

export interface ServerOptions {
  dataDir: string;
  port?: number;
  host?: string;
  staticDir?: string | null;
  token?: string | null;
  seed?: boolean;
  safeStorage?: SafeStorageLike | null;
  version?: string;
}

export interface RunningServer {
  port: number;
  app: FastifyInstance;
  repo: Repo;
  db: Db;
  close: () => Promise<void>;
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const dataDir = path.resolve(options.dataDir);
  fs.mkdirSync(dataDir, { recursive: true });

  const db = await Db.open(path.join(dataDir, 'yfy.db'));
  const repo = new Repo(db);
  const fileCodec = createFileSecretCodec(dataDir);
  const secrets: SecretCodec = options.safeStorage ? createSafeStorageCodec(fileCodec, options.safeStorage) : fileCodec;
  const bus = new EventBus(repo);
  const hosts = new HostRegistry(repo, secrets, bus, dataDir);
  const orchestrator = new Orchestrator({ repo, bus, hosts, secrets, dataDir });

  if (options.seed !== false) {
    await seedDefaults({ repo, hosts, dataDir }).catch((error: unknown) => {
      console.error('[yfy] seed failed', error);
    });
  }

  const app = createApp({
    dataDir,
    db,
    repo,
    bus,
    hosts,
    orchestrator,
    secrets,
    token: options.token ?? null,
    staticDir: options.staticDir ?? null,
    version: options.version ?? APP_VERSION,
  });

  const port = options.port ?? 8787;
  const host = options.host ?? '127.0.0.1';
  await app.listen({ port, host });
  const address = app.server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  // Probe after listening: machine detection must not delay the window.
  void (async () => {
    for (const machine of repo.listMachines()) {
      if (machine.kind === 'local') await hosts.probe(machine.id).catch(() => undefined);
    }
  })();

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await orchestrator.dispose().catch(() => undefined);
    await hosts.disposeAll().catch(() => undefined);
    await app.close().catch(() => undefined);
    db.close();
  };

  return { port: actualPort, app, repo, db, close };
}

const isMain = require.main === module;
if (isMain) {
  const arg = (name: string) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1];
  const port = Number(process.env.YFY_PORT ?? arg('port') ?? 8787);
  const dataDir = process.env.YFY_DATA_DIR ?? arg('data') ?? path.resolve(process.cwd(), 'data');
  const host = process.env.YFY_HOST ?? arg('host') ?? '127.0.0.1';
  const token = process.env.YFY_TOKEN ?? arg('token') ?? null;
  const rootDir = path.resolve(__dirname, '..', '..');
  startServer({ dataDir, port, host, token, staticDir: path.join(rootDir, 'dist', 'web') })
    .then((server) => {
      console.log(`易付云工作台已启动：http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${server.port}${token ? `/?t=${token}` : ''}  (data: ${dataDir})`);
      const shutdown = () => {
        void server.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((error) => {
      console.error('启动失败', error);
      process.exit(1);
    });
}
