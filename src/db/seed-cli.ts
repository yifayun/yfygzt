import path from 'node:path';
import { Db } from './index';
import { Repo } from './repo';
import { EventBus } from '../server/events';
import { HostRegistry } from '../server/hosts';
import { createFileSecretCodec } from '../server/crypto';
import { seedDefaults } from '../server/seed';

// CLI entry for `npm run seed`.
//
// Re-runs the idempotent demo seed against an existing data directory. It is
// safe to run repeatedly: `seedDefaults` only fills what is missing, so an
// existing team / project / agents are left untouched.
async function main(): Promise<void> {
  const arg = (name: string) => process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1];
  const dataDir = path.resolve(process.env.YFY_DATA_DIR ?? arg('data') ?? path.join(process.cwd(), 'data'));

  const db = await Db.open(path.join(dataDir, 'yfy.db'));
  try {
    const repo = new Repo(db);
    const secrets = createFileSecretCodec(dataDir);
    const bus = new EventBus(repo);
    const hosts = new HostRegistry(repo, secrets, bus, dataDir);

    const seeded = await seedDefaults({ repo, hosts, dataDir });
    console.log(seeded ? `已写入演示数据：${dataDir}` : `已有团队数据，未重复写入：${dataDir}`);
  } finally {
    db.close();
  }
}

void main().catch((error) => {
  console.error('seed 失败', error);
  process.exit(1);
});
