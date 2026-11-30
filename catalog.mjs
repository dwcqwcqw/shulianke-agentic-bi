import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export function findDataPlugin() {
  const cache = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'plugins', 'cache');
  const roots = ['openai-curated-remote', 'openai-curated'].map(name => join(cache, name, 'data-analytics'));
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const versions = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory()).map(entry => entry.name)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const version of versions) {
      const path = join(root, version);
      if (!existsSync(join(path, '.codex-plugin', 'plugin.json'))) continue;
      const manifest = JSON.parse(readFileSync(join(path, '.codex-plugin', 'plugin.json'), 'utf8'));
      return { path, id: 'data-analytics@' + dirname(root).split('/').pop(), version: manifest.version };
    }
  }
  return { path: null, version: null };
}

export function readDemo(plugin) {
  if (!plugin.path) return null;
  const path = join(plugin.path, 'assets', 'demo-product-growth.csv');
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}
