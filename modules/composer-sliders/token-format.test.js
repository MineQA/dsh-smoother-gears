import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTokenCount } from './token-format.js';

test('the composer badge uses the same direct K/M format as the budget readings', () => {
  assert.equal(formatTokenCount(250_000), '250K');
  assert.equal(formatTokenCount(384_000), '384K');
  assert.equal(formatTokenCount(600_000), '600K');
  assert.equal(formatTokenCount(1_000_000), '1M');
  assert.equal(formatTokenCount(1_048_000), '1048K');
  assert.equal(formatTokenCount(1_000), '1K');
});

test('non-round readings stay exact and missing values become a dash', () => {
  assert.equal(formatTokenCount(1_048_576), new Intl.NumberFormat().format(1_048_576));
  assert.equal(formatTokenCount(546_321), new Intl.NumberFormat().format(546_321));
  for (const invalid of [null, undefined, -1, 1.5, NaN]) assert.equal(formatTokenCount(invalid), '—');
});
