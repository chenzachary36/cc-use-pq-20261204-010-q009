import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

for (const directory of ['commands', 'storage', 'reviewers', 'intake', 'panels', 'results', 'tests', 'samples']) {
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.mjs')).sort()) {
    const result = spawnSync(process.execPath, ['--check', join(directory, file)], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
