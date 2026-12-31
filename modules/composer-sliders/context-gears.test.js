import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveContextGears, idealContextGears, maxFeasibleOutput, pairedGearOutput, shouldCommitGear,
  UNAVAILABLE_REASONS, contextUnavailableReason,
} from './context-gears.js';
import { fitsBudget } from './compaction-threshold.js';

const editable = (overrides = {}) => ({
  canEdit: true, max: 1_000_000, current: 1_000_000, ...overrides,
});
const values = result => result.gears.map(gear => gear.value);
const keys = result => result.gears.map(gear => gear.key);
const policy = Object.freeze({
  auto: true, ratio: 0.9, headroom: 32_768, retainTail: false, retainRatio: 0.16,
  maxTokens: 65_536, minSummaryTokens: 16_384, externalSummary: false,
});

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

test('the feasible output boundary follows native 0.4 summary feasibility instead of deducting output from pressure', () => {
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: policy }), 249_000);
  assert.equal(maxFeasibleOutput(300_000, { active: policy, next: policy }), 299_000);
  assert.equal(maxFeasibleOutput(150_000, { active: policy, next: policy }), 149_000);
  assert.equal(maxFeasibleOutput(500_000, { active: policy, next: policy }), 499_000);
  assert.equal(fitsBudget(250_000, 249_000, policy), true);
  assert.equal(fitsBudget(250_000, 250_000, policy), false);
  assert.equal(fitsBudget(250_000, 300_000, policy), false);
  assert.equal(maxFeasibleOutput(60_000, { active: policy, next: policy }), 59_000);
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: { ...policy, auto: false } }), 249_000);
  const off = { ...policy, auto: false };
  assert.equal(maxFeasibleOutput(250_000, { active: off, next: off }), 249_000);
  // Pressure no longer deducts any reservation in default quote mode, but an
  // explicit reservation larger than the window is still not a usable budget.
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: policy, explicit: 172_000 }), 249_000);
  assert.equal(maxFeasibleOutput(250_000, { active: policy, next: policy, explicit: 300_000 }), null);
  // A native policy that cannot make room for its summary rejects every candidate.
  assert.equal(maxFeasibleOutput(250_000, { active: { ...policy, minSummaryTokens: 65_536 }, next: policy }), null);
  // Unknown native shape is fail-closed rather than treated as no compaction.
  assert.equal(maxFeasibleOutput(250_000, { active: { auto: true, invalid: true }, next: policy }), null);
});

test('unavailable reasons distinguish proven remedies from fixed reservations and generic budget limits', () => {
  const window = 1_048_576;
  const base = { context: { current: window, canEdit: true }, output: { current: 128_000, canEdit: true }, gears: [{ reachable: true }] };
  assert.equal(contextUnavailableReason({ ...base, compaction: { active: policy, next: policy } }), null);
  assert.equal(contextUnavailableReason({
    ...base, output: { current: window, canEdit: true }, explicit: window,
    compaction: { active: policy, next: policy },
  }), 'sessionReservationFillsWindow', 'a fixed session reservation is never offered a configured-output remedy');
  assert.equal(contextUnavailableReason({
    ...base, context: { current: window, canEdit: false }, explicit: window,
    compaction: { active: policy, next: policy },
  }), 'sessionReservationFillsWindow');
  assert.equal(contextUnavailableReason({
    ...base, context: { current: window, canEdit: false }, output: { current: window, canEdit: true },
    compaction: { active: policy, next: policy },
  }), 'outputFillsWindow');
  assert.equal(contextUnavailableReason({
    ...base, output: { current: window + 1000, canEdit: true }, compaction: { active: policy, next: policy },
  }), 'outputFillsWindow');
  assert.equal(contextUnavailableReason({
    ...base, output: { current: window, canEdit: false }, compaction: { active: policy, next: policy },
  }), 'outputFillsWindowReadonly');
  assert.equal(contextUnavailableReason({
    ...base, output: { current: window, canEdit: true }, explicit: 900_000, compaction: { active: policy, next: policy },
  }), null, 'a smaller explicit reservation is effective even when configured output exceeds the window');
  const off = { ...policy, auto: false };
  assert.equal(contextUnavailableReason({
    ...base, context: { current: window, canEdit: false }, output: { current: window, canEdit: true },
    compaction: { active: off, next: off },
  }), 'outputFillsWindow', 'explicitly disabled auto-compaction is not a broken policy');
});

test('invalid compaction takes priority and generic failure never prescribes lowering output', () => {
  const invalid = { auto: true, invalid: true };
  const base = { context: { current: 1_048_576, canEdit: false }, output: { current: 1_048_576, canEdit: true } };
  assert.equal(contextUnavailableReason({
    ...base, explicit: 1_048_576, compaction: { active: invalid, next: policy }, gears: [],
  }), 'compactionUnsupported');
  assert.equal(contextUnavailableReason({
    ...base, compaction: { active: policy, next: invalid }, gears: [],
  }), 'compactionUnsupported');
  assert.equal(contextUnavailableReason({
    context: { current: 1_000_000, canEdit: false }, output: { current: 384_000, canEdit: true },
    compaction: { active: policy, next: policy }, gears: [],
  }), 'noFeasibleBudget');
  assert.equal(contextUnavailableReason({
    context: { current: 1_000_000, canEdit: true }, output: { current: 128_000, canEdit: true },
    compaction: { active: policy, next: policy }, gears: [{ reachable: false }],
  }), 'noFeasibleBudget');
  assert.deepEqual(UNAVAILABLE_REASONS, [
    'compactionUnsupported', 'sessionReservationFillsWindow', 'outputFillsWindow',
    'outputFillsWindowReadonly', 'noFeasibleBudget',
  ]);
});

test('legacy mode keeps the largest usable preset under the original cap', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible, mode: 'legacy' });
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

test('legacy mode respects a lower preferred cap and never raises it', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible, mode: 'legacy' });
  assert.equal(choose('max', 128_000, 128_000, 921_000).value, 128_000);
  assert.equal(choose('balanced', 128_000, 128_000, 421_000).value, 128_000);
  assert.equal(choose('light', 128_000, 128_000, 171_000).value, 128_000);
  assert.equal(choose('light', 128_000, 128_000, 71_000).value, 64_000);
  assert.equal(choose('balanced', 300_000, 300_000, 421_000).value, 256_000);
  assert.equal(choose('max', 300_000, 256_000, 921_000).value, 300_000);
  assert.equal(choose('light', 256_000, 256_000, 171_000).value, 128_000);
  assert.equal(choose('light', 71_000, 71_000, 71_000).value, 64_000);
});

test('legacy sub-32K ceilings keep or recover the exact cap, and impossible pairings are unavailable', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible, mode: 'legacy' });
  assert.deepEqual(choose('balanced', 24_000, 24_000, 421_000), { status: 'ready', value: 24_000, action: 'keep' });
  assert.deepEqual(choose('balanced', 24_000, 16_000, 20_000), { status: 'ready', value: 20_000, action: 'raise' });
  assert.deepEqual(choose('light', 40_000, 40_000, 20_000), { status: 'ready', value: 20_000, action: 'lower' });
  for (const invalid of [
    { key: 'light', ceiling: 384_000, current: 384_000, maxFeasible: null },
    { key: 'balanced', ceiling: 0, current: 384_000, maxFeasible: 421_000 },
    { key: 'max', ceiling: 384_500, current: 128_000, maxFeasible: 921_000 },
  ]) assert.equal(choose(invalid.key, invalid.ceiling, invalid.current, invalid.maxFeasible).status, 'unavailable');
});

test('proportional mode scales a 384K cap to 384K, 128K and 64K by window share', () => {
  const choose = (key, ceiling, current, maxFeasible = 921_000) => pairedGearOutput({ key, ceiling, current, maxFeasible });
  assert.deepEqual(choose('balanced', 384_000, 384_000, 421_000), { status: 'ready', value: 128_000, action: 'lower' });
  assert.deepEqual(choose('light', 384_000, 384_000, 171_000), { status: 'ready', value: 64_000, action: 'lower' });
  assert.deepEqual(choose('max', 384_000, 128_000, 421_000), { status: 'ready', value: 384_000, action: 'raise' });
  assert.equal(choose('max', 384_000, 384_000).action, 'keep');
  for (const [cap, balanced, light] of [
    [384_000, 128_000, 64_000], [256_000, 128_000, 64_000], [300_000, 128_000, 64_000],
    [512_000, 256_000, 128_000], [128_000, 64_000, 32_000], [64_000, 32_000, 32_000],
    [40_000, 32_000, 32_000], [32_000, 32_000, 32_000],
  ]) {
    assert.equal(choose('max', cap, cap).value, cap, `max restores ${cap}`);
    assert.equal(choose('balanced', cap, cap).value, balanced, `balanced preset from ${cap}`);
    assert.equal(choose('light', cap, cap).value, light, `light preset from ${cap}`);
  }
});

test('proportional mode keeps lowering presets when the budget is tighter, and protects tiny caps', () => {
  const choose = (key, ceiling, current, maxFeasible) => pairedGearOutput({ key, ceiling, current, maxFeasible });
  assert.equal(choose('balanced', 384_000, 384_000, 191_000).value, 128_000);
  assert.equal(choose('balanced', 384_000, 384_000, 96_000).value, 64_000);
  assert.equal(choose('balanced', 384_000, 384_000, 63_000).value, 32_000);
  assert.equal(choose('balanced', 384_000, 384_000, 31_000).status, 'unavailable');
  assert.equal(choose('light', 384_000, 384_000, 71_000).value, 64_000);
  assert.equal(choose('balanced', 64_000, 64_000, 20_000).status, 'unavailable');
  assert.equal(choose('light', 64_000, 64_000, 20_000).status, 'unavailable');
  for (const tiny of [31_000, 24_000, 20_000, 20_480]) {
    for (const key of ['balanced', 'light']) assert.deepEqual(choose(key, tiny, tiny, 921_000), { status: 'ready', value: tiny, action: 'keep' });
  }
  assert.equal(choose('balanced', 384_000, 128_000, 421_000).action, 'keep', 'already at target is a keep');
  assert.equal(choose('balanced', 384_000, 32_000, 421_000).action, 'raise');
  assert.equal(choose('light', 384_000, 32_000, 171_000).action, 'raise');
  assert.equal(pairedGearOutput({ key: 'balanced', ceiling: 384_000, current: 384_000, maxFeasible: 421_000, mode: 'unknown' }).status, 'unavailable');
});

test('an automatic unaligned output restore is allowed only through the native path', () => {
  const base = { key: 'max', ceiling: 384_500, current: 128_000, maxFeasible: 921_000 };
  assert.equal(pairedGearOutput(base).status, 'unavailable');
  assert.equal(pairedGearOutput({ ...base, mode: 'legacy' }).status, 'unavailable');
  assert.deepEqual(pairedGearOutput({ ...base, nativeRestore: true }), { status: 'ready', value: 384_500, action: 'raise' });
  assert.equal(pairedGearOutput({ ...base, ceiling: 128_000, current: 128_000 }).action, 'keep');
});

test('a selected gear stays actionable while the active rule changes its paired output', () => {
  const selected = shouldCommitGear('balanced', { key: 'balanced', action: 'lower' });
  assert.equal(selected, true);
  assert.equal(shouldCommitGear('balanced', { key: 'balanced', action: 'raise' }), true);
  assert.equal(shouldCommitGear('balanced', { key: 'balanced', action: 'keep' }), false);
  assert.equal(shouldCommitGear('balanced', { key: 'light', action: 'keep' }), true);
  assert.equal(shouldCommitGear(null, { key: 'balanced', action: 'keep' }), true);
  assert.equal(shouldCommitGear(null, undefined), false);
});
