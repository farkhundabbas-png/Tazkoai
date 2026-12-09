import EmbeddedPostgres from 'embedded-postgres';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, '.tazko-pgdata');
const port = Number(process.env.POSTGRES_PORT || 5432);
const dbName = process.env.POSTGRES_DB || 'tazko';

async function start() {
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: process.env.POSTGRES_USER || 'postgres',
    password: process.env.POSTGRES_PASSWORD || 'postgres',
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });

  try {
    await pg.initialise();
  } catch (err) {
    if (!String(err).includes('already exists') && !String(err).includes('not empty')) {
      console.log('Using existing PostgreSQL data directory:', dataDir);
    }
  }

  await pg.start();
  console.log(`TAZKO local UTF-8 PostgreSQL started on 127.0.0.1:${port} (dataDir: ${dataDir})`);

  try {
    await pg.createDatabase(dbName);
    console.log(`Created UTF-8 database "${dbName}"`);
  } catch {
    console.log(`Database "${dbName}" already exists`);
  }

  const shutdown = async () => {
    console.log('Stopping TAZKO local PostgreSQL...');
    await pg.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start local PostgreSQL:', err);
  process.exit(1);
});
