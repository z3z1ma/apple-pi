// npm may hoist node-pty outside this package's node_modules.
import { createRequire } from 'node:module';
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const root = dirname(require.resolve('node-pty/package.json'));
const prebuilds = join(root, 'prebuilds');
if (existsSync(prebuilds)) for (const platform of readdirSync(prebuilds)) {
  const helper = join(prebuilds, platform, 'spawn-helper');
  if (existsSync(helper)) chmodSync(helper, 0o755);
}
