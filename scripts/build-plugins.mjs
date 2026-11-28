#!/usr/bin/env node
// Repository convenience wrapper around the npm-published @alakazam/sdk CLI.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginsDir = path.join(root, 'apps/alakazam/mobile/plugins');
const tool = path.join(root, 'packages/plugins/sdk/build-plugins.mjs');
const requested = process.argv.slice(2);
const args = requested.length ? requested.map(value => {
  const direct = path.resolve(value);
  return path.isAbsolute(value) || value.includes('/') || value.includes('\\') ? direct : path.join(pluginsDir, value);
}) : readdirSync(pluginsDir)
  .map(folder => path.join(pluginsDir, folder))
  // Only plugins with code to build: an AI model plugin (a plugin.yml and its model files) has nothing to build.
  .filter(dir => existsSync(path.join(dir, 'plugin.yml')) && existsSync(path.join(dir, 'src')));
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');
for (const dir of args) {
  if (existsSync(path.join(dir, 'tsconfig.json'))) execFileSync(process.execPath, [tsc, '-p', dir], { stdio: 'inherit' });
}
process.argv = [process.argv[0], tool, ...args];
await import(pathToFileURL(tool).href);
