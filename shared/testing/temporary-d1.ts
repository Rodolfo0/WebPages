import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';

/**
 * Creates an isolated local D1 (Miniflare/workerd) with the repository migrations applied by
 * Wrangler, so integration suites never touch the developer's local data.
 */
export async function createTemporaryD1() {
  const stateDirectory = mkdtempSync(join(tmpdir(), 'site-creator-d1-'));
  try {
    const configPath = join(stateDirectory, 'wrangler.json');
    writeFileSync(configPath, JSON.stringify({
      name: 'site-creator-integration',
      compatibility_date: '2026-10-13',
      d1_databases: [{
        binding: 'DB',
        database_name: 'site-creator-d1',
        database_id: '00000000-0000-4000-8000-000000000000',
        migrations_dir: resolve('database/d1/migrations'),
      }],
    }));
    const persistTo = join(stateDirectory, 'state');
    execFileSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'),
      'd1', 'migrations', 'apply', 'site-creator-d1', '--local', '--config', configPath, '--persist-to', persistTo,
    ], { stdio: 'pipe', env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' } });

    const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath, persist: { path: join(persistTo, 'v3') } });
    return {
      database: proxy.env.DB,
      async dispose() {
        await proxy.dispose();
        rmSync(stateDirectory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(stateDirectory, { recursive: true, force: true });
    throw error;
  }
}
