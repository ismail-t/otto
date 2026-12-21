import { createDb } from '../client';
import { loadEnv, migrationUrl, requireUrl } from '../env';
import { seed } from '../seed';

export async function runSeed(url: string): Promise<void> {
  const { db, close } = createDb(url, { max: 1 });
  try {
    await seed(db);
  } finally {
    await close();
  }
}

if (import.meta.main) {
  loadEnv();
  await runSeed(requireUrl(migrationUrl()));
  console.log('Seed data loaded.');
}
