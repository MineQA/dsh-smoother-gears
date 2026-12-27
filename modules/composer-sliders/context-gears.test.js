import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveContextGears, idealContextGears, maxFeasibleOutput, pairedGearOutput } from './context-gears.js';
import { fitsBudget } from './compaction-threshold.js';

const editable = (overrides = {}) => ({
  canEdit: true, max: 1_000_000, current: 1_000_000, ...overrides,
});
const values = result => result.gears.map(gear => gear.value);
const keys = result => result.gears.map(gear => gear.key);
const policy = Object.freeze({ auto: true, ratio: 0.8, headroom: 65_536, retainRatio: 0.16 });

test('gears are fixed percentages of the model maximum, independent of output reserve', () => {
  assert.deepEqual(idealContextGears(1_000_000).map(gear => [gear.key, gear.value, gear.ratio]), [
    ['light', 250_000, 0.25], ['balanced', 500_000, 0.5], ['max', 1_000_000, 1],
  ]);
  const result = deriveContextGears(editable({ current: 600_000 }));
  assert.deepEqual(values(result), [250_000, 500_000, 1_000_000]);
  assert.equal(result.selectedKey, null);
  assert.equal(result.custom, true);
  assert.deepEqual(values(deriveContextGears(editable({ max: 600_000, current: 600_000 }))), [150_000, 300_000, 600_000]);
});

test('unround maxima align each target down to 1K and keep the native maximum selected', () => {
  const result = deriveContextGears(editable({ max: 1_048_576, current: 1_048_576 }));
  assert.deepEqual(values(result), [262_000, 524_000, 1_048_000]);
  assert.equal(result.selectedKey, 'max');
  assert.equal(result.custom, false);
  assert.equal(deriveContextGears(editable({ max: 1_048_576, current: 1_047_000 })).custom, true);
  assert.deepEqual(values(deriveContextGears(editable({ max: 533_000, current: 533_000 }))), [133_000, 266_000, 533_000]);
});

test('selection is exact and an old constrained value is simply custom', () => {
  for (const gear of idealContextGears(1_000_000)) {
    const result = deriveContextGears(editable({ current: gear.value }));
    assert.equal(result.selectedKey, gear.key);
    assert.equal(result.custom, false);
  }
  for (const current of [0, 463_000, 546_000, 999_000]) {
    const result = deriveContextGears(editable({ current }));
    assert.equal(result.selectedKey, null);
    assert.equal(result.custom, current !== 0);
  }
});

test('the host can remove only ideal targets that are not reachable', () => {
  const base = editable({ availableKeys: ['balanced', 'max'], current: 500_000 });
  const result = deriveContextGears(base);
  assert.deepEqual(keys(result), ['balanced', 'max']);
  assert.equal(result.selectedKey, 'balanced');
  assert.equal(deriveContextGears({ ...base, availableKeys: ['max'], current: 500_000 }).custom, true);
  const none = deriveContextGears({ ...base, availableKeys: [] });
  assert.equal(none.status, 'unavailable');
  assert.deepEqual(none.gears, []);
});

test('tiny maxima omit targets that collapse to zero or duplicate', () => {
  assert.deepEqual(idealContextGears(3_000).map(gear => [gear.key, gear.value]), [['balanced', 1_000], ['max', 3_000]]);
  assert.deepEqual(idealContextGears(4_000).map(gear => [gear.key, gear.value]), [['light', 1_000], ['balanced', 2_000], ['max', 4_000]]);
  for (const max of [500, 0, -1, null, undefined, 1.5]) assert.deepEqual(idealContextGears(max), []);
});

test('unavailable or non-editable models never invent gears', () => {
  for (const state of [undefined, {}, editable({ canEdit: false }), editable({ max: null }), editable({ max: 500 })]) {
    const result = deriveContextGears(state);
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(result.gears, []);
    assert.equal(result.custom, false);
  }
});

test('the feasible output boundary follows the real budget policies', () => {
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: policy }), 171_000);
  assert.equal(maxFeasibleOutput(300_000, { active: policy, next: policy }), 221_000);
  assert.equal(maxFeasibleOutput(150_000, { active: policy, next: policy }), 71_000);
  assert.equal(maxFeasibleOutput(500_000, { active: policy, next: policy }), 421_000);
  assert.equal(fitsBudget(250_000, 171_000, policy), true);
  assert.equal(fitsBudget(250_000, 172_000, policy), false);
  assert.equal(maxFeasibleOutput(60_000, { active: policy, next: policy }), null);
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: { ...policy, auto: false } }), 171_000);
  const off = { ...policy, auto: false };
  assert.equal(maxFeasibleOutput(250_000, { active: off, next: off }), 249_000);
  // A session-level explicit reservation cannot be lowered by changing the model setting.
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: policy, explicit: 172_000 }), null);
});

test('the largest gear restores the preferred cap and a lower gear uses the largest usable preset', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible });
  assert.deepEqual(choose('max', 384_000, 128_000, 921_000), { status: 'ready', value: 384_000, action: 'raise' });
  assert.equal(choose('max', 384_000, 384_000, 921_000).action, 'keep');
  // 1M with preferred cap 384K: balanced 500K → 256K, light 250K → 128K.
  assert.equal(choose('balanced', 384_000, 384_000, 421_000).value, 256_000);
  assert.equal(choose('balanced', 384_000, 128_000, 421_000).action, 'raise');
  assert.equal(choose('light', 384_000, 384_000, 171_000).value, 128_000);
  assert.equal(choose('light', 384_000, 256_000, 171_000).action, 'lower');
  // 600K with the same cap: balanced 300K → 128K, light 150K → 64K.
  assert.equal(choose('balanced', 384_000, 384_000, 221_000).value, 128_000);
  assert.equal(choose('light', 384_000, 384_000, 71_000).value, 64_000);
});

test('a lower preferred cap is respected and never raised by a lower gear', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible });
  assert.equal(choose('max', 128_000, 128_000, 921_000).value, 128_000);
  assert.equal(choose('balanced', 128_000, 128_000, 421_000).value, 128_000);
  assert.equal(choose('light', 128_000, 128_000, 171_000).value, 128_000);
  assert.equal(choose('light', 128_000, 128_000, 71_000).value, 64_000);
  assert.equal(choose('balanced', 300_000, 300_000, 421_000).value, 256_000);
  assert.equal(choose('max', 300_000, 256_000, 921_000).value, 300_000);
  assert.equal(choose('light', 256_000, 256_000, 171_000).value, 128_000);
  assert.equal(choose('light', 71_000, 71_000, 71_000).value, 64_000);
});

test('sub-32K ceilings keep or recover the exact cap, and impossible pairings are unavailable', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible });
  assert.deepEqual(choose('balanced', 24_000, 24_000, 421_000), { status: 'ready', value: 24_000, action: 'keep' });
  assert.deepEqual(choose('balanced', 24_000, 16_000, 20_000), { status: 'ready', value: 20_000, action: 'raise' });
  assert.deepEqual(choose('light', 40_000, 40_000, 20_000), { status: 'ready', value: 20_000, action: 'lower' });
  for (const invalid of [
    { key: 'light', ceiling: 384_000, current: 384_000, maxFeasible: null },
    { key: 'balanced', ceiling: 0, current: 384_000, maxFeasible: 421_000 },
    { key: 'max', ceiling: 384_500, current: 128_000, maxFeasible: 921_000 },
  ]) assert.equal(choose(invalid.key, invalid.ceiling, invalid.current, invalid.maxFeasible).status, 'unavailable');
});
