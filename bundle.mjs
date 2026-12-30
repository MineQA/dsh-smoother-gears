import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { name } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const fromEsbuild = createRequire(require.resolve('esbuild'));
const binary = process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild';
const esbuild = fromEsbuild.resolve(`@esbuild/${process.platform}-${process.arch}/${binary}`);
function build(...args) {
  const run = spawnSync(esbuild, ['--bundle', '--legal-comments=eof', ...args],
    { cwd: new URL('.', import.meta.url), stdio: 'inherit' });
  if (run.error) throw run.error;
  if (run.status !== 0) process.exit(run.status ?? 1);
}

// Keep generated comments and symbol names on the lexical node_modules paths.
// This makes pnpm's symlinked store produce the same bundles as npm ci's flat
// layout used by the release workflow.
build('host-entry.js', '--platform=node', '--format=esm', '--preserve-symlinks', '--outfile=dist/host.js');
build('client-entry.js', '--platform=browser', '--format=cjs', '--preserve-symlinks', '--outfile=dist/client.js',
  '--external:react', '--external:react-dom',
  `--banner:js=window.__ModuleLoader__.load({id:${JSON.stringify(name)},factory(require){const module={exports:{}};`,
  '--footer:js=return module.exports;}});');
