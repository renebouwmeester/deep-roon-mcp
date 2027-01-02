import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
mkdirSync('dist/tests', { recursive: true });
const names = ['playlist-edit', 'locations', 'album-flags', 'library-check', 'lyrics', 'tags', 'rescan', 'zone-settings', 'tool-filter', 'favorite-artists', 'extension-name', 'renew', 'settled', 'history', 'playable', 'slow-questions', 'queue-count', 'queue-position', 'zone-list', 'playlist-filter', 'image-urls', 'http-key'];
// http-key starts the real server
await build({ entryPoints: ['src/index.ts'], outfile: 'dist/tests/server.cjs', bundle: true, platform: 'node', target: 'node18', format: 'cjs', keepNames: true, logLevel: 'warning' });
for (const name of names) await build({ entryPoints: [`tests/${name}.test.ts`], outfile: `dist/tests/${name}.test.cjs`, bundle: true, platform: 'node', target: 'node18', format: 'cjs', logLevel: 'warning' });
const result = spawnSync(process.execPath, ['--test', ...names.map((n) => `dist/tests/${n}.test.cjs`)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
