import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatExactTokenCount, formatTokenCount } from './token-format.js';

test('compact readings use K or M only and normalize rounded values to M', () => {
  for (const [count, expected] of [
    [0, '0K'], [1, '<1K'], [999, '<1K'], [1_000, '1K'], [1_500, '2K'],
    [32_768, '33K'], [65_536, '66K'], [217_232, '217K'], [250_000, '250K'],
    [262_000, '262K'], [384_000, '384K'], [524_000, '524K'], [600_000, '600K'],
    [900_000, '900K'], [999_400, '999K'], [999_500, '1M'],
    [1_000_000, '1M'], [1_048_000, '1M'], [1_048_576, '1M'],
    [1_500_000, '1.5M'], [2_000_000, '2M'],
  ]) assert.equal(formatTokenCount(count), expected, String(count));
});

test('exact values remain available for formulas, errors and accessible descriptions', () => {
  assert.equal(formatExactTokenCount(1_048_576), new Intl.NumberFormat().format(1_048_576));
  assert.equal(formatExactTokenCount(65_536), new Intl.NumberFormat().format(65_536));
  assert.equal(formatExactTokenCount(384_000), new Intl.NumberFormat().format(384_000));
  for (const invalid of [null, undefined, -1, 1.5, NaN]) {
    assert.equal(formatTokenCount(invalid), '—');
    assert.equal(formatExactTokenCount(invalid), '—');
  }
});
