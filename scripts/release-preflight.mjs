// Release guard used by CI and by publish.yml before npm receives OIDC authority.
// No third-party dependencies: this file is repository tooling, not npm payload.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const EXPECTED_NAME = '@onesnowmen/dsh-smoother-gears';
export const EXPECTED_REPO = 'https://github.com/MineQA/dsh-smoother-gears';
export const EXPECTED_LICENSE = 'GPL-3.0-only';
export const EXPECTED_FILE_COUNT = 65;
export const EXPECTED_ASSET_COUNT = 15;
export const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const REQUIRED_FILES = [
  'package.json', 'README.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'build.lock.json',
  'bundle.mjs', 'host-entry.js', 'client-entry.js', 'dist/host.js', 'dist/client.js',
  'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json',
  'modules/composer-sliders/index.js', 'modules/composer-sliders/host.js',
  'modules/composer-sliders/client.js', 'modules/chat-image-editor/NOTICE',
];

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') return ['package.json is not an object'];
  if (manifest.name !== EXPECTED_NAME) errors.push(`package name must be ${EXPECTED_NAME}`);
  if (!STABLE_SEMVER.test(String(manifest.version || ''))) errors.push('version must be a stable MAJOR.MINOR.PATCH SemVer');
  if (manifest.license !== EXPECTED_LICENSE) errors.push(`license must be ${EXPECTED_LICENSE}`);
  if (manifest.private === true) errors.push('private must not be true for a public release');
  if (manifest.publishConfig?.access !== 'public') errors.push('publishConfig.access must be public');
  const repo = String(manifest.repository?.url || '').replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (manifest.repository?.type !== 'git' || repo !== EXPECTED_REPO) errors.push(`repository.url must identify ${EXPECTED_REPO}`);
  return errors;
}

export function validateReleaseRef(version, refName) {
  if (typeof refName !== 'string' || refName.length === 0) return ['GITHUB_REF_NAME is required for a release'];
  const expected = `v${version}`;
  return refName === expected ? [] : [`tag ${refName} does not equal expected release tag ${expected}`];
}

export function validateArchiveFiles(input) {
  const errors = [];
  const files = input.map((entry) => String(entry).replaceAll('\\', '/'));
  const unique = new Set(files);
  if (unique.size !== files.length) errors.push('archive contains duplicate paths');
  for (const required of REQUIRED_FILES) if (!unique.has(required)) errors.push(`archive is missing ${required}`);
  if (files.length !== EXPECTED_FILE_COUNT) errors.push(`archive must contain ${EXPECTED_FILE_COUNT} entries, found ${files.length}`);
  const assets = files.filter((file) => file.startsWith('docs/assets/'));
  if (assets.length !== EXPECTED_ASSET_COUNT) errors.push(`archive must contain ${EXPECTED_ASSET_COUNT} docs/assets files, found ${assets.length}`);
  const modules = files.filter((file) => file.startsWith('modules/'));
  if (modules.length !== 35) errors.push(`archive must contain 35 modules source files, found ${modules.length}`);

  const forbidden = [
    /^(?:\.github|\.git|scripts|test|tools|legacy|node_modules)(?:\/|$)/,
    /^(?:AGENTS\.md|MAINTENANCE\.md|\.npmrc|\.env|package-lock\.json)$/,
    /(?:^|\/)(?:debug|npm-debug|pnpm-debug)\.log$/,
    /(?:^|\/)(?:id_rsa|id_ed25519|github-deploy)(?:\/|$)/,
    /\.(?:pem|key)$/,
  ];
  for (const file of files) {
    if (path.posix.isAbsolute(file) || file.split('/').includes('..')) errors.push(`archive path is not a safe relative path: ${file}`);
    if (forbidden.some((pattern) => pattern.test(file))) errors.push(`archive contains forbidden path: ${file}`);
  }
  return errors;
}

function npmSpawn(args, cwd) {
  const options = { cwd, encoding: 'utf8', timeout: 60_000 };
  // GitHub-hosted Linux runners invoke npm directly. For local Windows testing
  // without a system npm, RELEASE_NPM_CLI may name an npm-cli.js to run with
  // this Node executable. It is a tool path, never a credential or network input.
  if (process.env.RELEASE_NPM_CLI) return spawnSync(process.execPath, [process.env.RELEASE_NPM_CLI, ...args], options);
  return spawnSync('npm', args, options);
}

export function validateNpmCliVersion(output) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(output || '').trim());
  if (!match) return ['cannot determine npm CLI version'];
  const [major, minor, patch] = match.slice(1).map(Number);
  const supported = major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1)));
  return supported ? [] : [`npm ${match[0]} is too old for Trusted Publishing; need >=11.5.1`];
}

function inspectPackedArchive(root) {
  const result = npmSpawn(['pack', '--json', '--dry-run', '--ignore-scripts'], root);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm pack --dry-run failed: ${result.stderr || result.stdout}`);
  const start = result.stdout.indexOf('[');
  if (start < 0) throw new Error('npm pack --json did not return a JSON array');
  const parsed = JSON.parse(result.stdout.slice(start));
  if (!Array.isArray(parsed) || parsed.length !== 1 || !Array.isArray(parsed[0].files)) {
    throw new Error('npm pack --json did not describe exactly one archive');
  }
  return parsed[0];
}

export async function checkRegistryAbsent(name, version, fetchImpl = fetch) {
  const errors = [];
  let response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      response = await fetchImpl(`https://registry.npmjs.org/${encodeURIComponent(name)}?release-check=${Date.now()}`, {
        headers: { accept: 'application/json', 'cache-control': 'no-cache' },
        cache: 'no-store', signal: AbortSignal.timeout(20_000),
      });
      if (response.status === 404) return [];
      if (response.ok) break;
      errors.push(`registry returned HTTP ${response.status} while checking ${name}@${version}`);
      response = undefined;
    } catch (error) {
      errors.push(`registry check failed: ${error.message}`);
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
  }
  if (!response?.ok) return errors;
  let metadata;
  try {
    metadata = await response.json();
  } catch {
    return ['registry returned unreadable JSON while checking the target version'];
  }
  if (metadata?.versions && Object.prototype.hasOwnProperty.call(metadata.versions, version)) {
    return [`${name}@${version} already exists in the public registry; publish a new version instead`];
  }
  return [];
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const structural = process.argv.includes('--structural') || process.env.RELEASE_PREFLIGHT_MODE === 'structural';
  const errors = validateManifest(manifest);

  const versionResult = npmSpawn(['--version'], root);
  if (versionResult.error) errors.push(`cannot invoke npm: ${versionResult.error.message}`);
  else if (versionResult.status !== 0) errors.push(`npm --version failed: ${versionResult.stderr || versionResult.stdout}`);
  else errors.push(...validateNpmCliVersion(versionResult.stdout));

  let packed;
  try {
    packed = inspectPackedArchive(root);
    errors.push(...validateArchiveFiles(packed.files.map((file) => file.path)));
    if (packed.name !== EXPECTED_NAME || packed.version !== manifest.version) {
      errors.push('npm pack result does not match package.json name/version');
    }
  } catch (error) {
    errors.push(`cannot inspect archive: ${error.message}`);
  }

  if (!structural) {
    errors.push(...validateReleaseRef(manifest.version, process.env.GITHUB_REF_NAME));
    if (!process.env.GITHUB_SHA) errors.push('GITHUB_SHA is required for a release');
    else {
      const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', process.env.GITHUB_SHA, 'origin/main'], { cwd: root, encoding: 'utf8' });
      if (ancestor.error) errors.push(`cannot check tag ancestry: ${ancestor.error.message}`);
      else if (ancestor.status !== 0) errors.push('release commit must be an ancestor of public origin/main');
    }
    if (errors.length === 0) errors.push(...await checkRegistryAbsent(EXPECTED_NAME, manifest.version));
  }

  if (errors.length > 0) {
    console.error(`Release preflight failed for ${manifest.name || 'unknown package'}@${manifest.version || 'unknown version'}:`);
    for (const error of errors) console.error(` - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Release preflight OK (${structural ? 'structural' : `tag v${manifest.version}`}): ${EXPECTED_NAME}@${manifest.version}, ${packed.files.length} archive entries`);
}

const invokedDirectly = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main().catch((error) => { console.error(`Release preflight failed: ${error.message}`); process.exitCode = 1; });
