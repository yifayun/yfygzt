import path from 'node:path';
import { startServer } from './index';

// Development entry: `npm run dev:server`.
//
// It starts only the API/server half. The web half is served by Vite
// (`npm run dev:web`) and proxies `/api` to this process, so no static
// directory is mounted here.
async function main(): Promise<void> {
  const arg = (name: string) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1];
  const port = Number(process.env.YFY_PORT ?? arg('port') ?? 8787);
  const host = process.env.YFY_HOST ?? arg('host') ?? '127.0.0.1';
  const dataDir = process.env.YFY_DATA_DIR ?? arg('data') ?? path.resolve(process.cwd(), 'data', 'dev');

  const server = await startServer({
    dataDir,
    port,
    host,
    staticDir: null,
    token: process.env.YFY_TOKEN ?? arg('token') ?? null,
  });

  console.log(`[yfy:dev] api  http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${server.port}  (data: ${dataDir})`);
  console.log('[yfy:dev] web  http://localhost:5173  (start it with `npm run dev:web`)');

  const shutdown = () => {
    void server.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

void main().catch((error) => {
  console.error('启动失败', error);
  process.exit(1);
});
