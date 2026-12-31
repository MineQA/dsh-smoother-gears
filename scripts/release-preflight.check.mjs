// Fast, offline regression checks for the release guard's rejection rules.
import assert from 'node:assert/strict';
import {
  EXPECTED_FILE_COUNT, EXPECTED_NAME, REQUIRED_FILES,
  validateArchiveFiles, validateManifest, validateNpmCliVersion, validateReleaseRef,
  checkRegistryAbsent,
} from './release-preflight.mjs';

const goodManifest = {
  name: EXPECTED_NAME,
  version: '1.8.4',
  license: 'GPL-3.0-only',
  publishConfig: { access: 'public' },
  repository: { type: 'git', url: 'git+https://github.com/MineQA/dsh-smoother-gears.git' },
};
assert.deepEqual(validateManifest(goodManifest), []);
assert.match(validateManifest({ ...goodManifest, name: '@local/dsh-smoother-gears' })[0], /package name/);
assert.match(validateManifest({ ...goodManifest, license: 'MIT' })[0], /license/);
assert.match(validateManifest({ ...goodManifest, private: true })[0], /private/);
assert.match(validateManifest({ ...goodManifest, publishConfig: { access: 'restricted' } })[0], /publishConfig/);
assert.match(validateManifest({ ...goodManifest, repository: { type: 'git', url: 'https://example.invalid/pkg.git' } })[0], /repository/);
assert.match(validateManifest({ ...goodManifest, version: '1.8.4-rc.1' })[0], /stable/);
assert.deepEqual(validateReleaseRef('1.8.4', 'v1.8.4'), []);
assert.match(validateReleaseRef('1.8.4', 'v1.8.3')[0], /does not equal/);
assert.match(validateReleaseRef('1.8.4', 'main')[0], /does not equal/);
assert.deepEqual(validateNpmCliVersion('11.5.1\n'), []);
assert.match(validateNpmCliVersion('11.5.0')[0], /too old/);
assert.match(validateNpmCliVersion('10.9.4')[0], /too old/);

// Build a valid dry-run inventory from the real contract, then remove/contaminate it.
const valid = [...REQUIRED_FILES];
const add = (p) => { if (!valid.includes(p)) valid.push(p); };
for (let i = 0; i < 15; i++) add(`docs/assets/evidence-${i}.png`);
for (let i = 0; i < 31; i++) add(`modules/example/source-${i}.js`);
assert.equal(valid.length, EXPECTED_FILE_COUNT);
assert.deepEqual(validateArchiveFiles(valid), []);
assert.match(validateArchiveFiles(valid.filter((p) => p !== 'dist/host.js'))[0], /missing dist\/host\.js/);
assert.match(validateArchiveFiles([...valid, '.github/workflows/publish.yml'])[0], /entries|forbidden/);
assert.match(validateArchiveFiles(valid.map((p) => p === 'bundle.mjs' ? '.npmrc' : p))[0], /missing bundle\.mjs|forbidden/);

const ok = (body, status = 200) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
assert.deepEqual(await checkRegistryAbsent('@scope/pkg', '1.2.3', ok({ versions: { '0.0.0-stage': {}, '1.2.2': {} } })), []);
assert.match((await checkRegistryAbsent('@scope/pkg', '1.2.3', ok({ versions: { '1.2.3': {} } })))[0], /already exists/);
assert.deepEqual(await checkRegistryAbsent('@scope/pkg', '1.2.3', ok('', 404)), []);
assert.equal((await checkRegistryAbsent('@scope/pkg', '1.2.3', async () => { throw new Error('offline'); })).length, 3);
console.log('Release preflight rule checks passed');
