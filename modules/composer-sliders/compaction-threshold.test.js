import assert from 'node:assert/strict'
import test from 'node:test'
import { fittedOutputCap, fitsBudget, isRatio, isTokens, pressureThreshold } from './compaction-threshold.js'

// Internal read-only policy shape resolved from native BasicCompactionConfig 0.4 defaults.
const defaults = {
  ratio: 0.9, headroom: 32768, auto: true, retainTail: false, retainRatio: 0.16,
  maxTokens: 65536, minSummaryTokens: 16384, externalSummary: false,
}
const { retainRatio: _ratio, ...withoutRetainRatio } = defaults

test('mirrors the native 0.4 trigger without deducting the output reservation', () => {
  assert.equal(pressureThreshold(1_000_000, 0, defaults), 900000)
  assert.equal(pressureThreshold(1_000_000, 80000, defaults), 900000)
  assert.equal(pressureThreshold(1_000_000, 384000, defaults), 900000)
  assert.equal(pressureThreshold(250_000, 64000, defaults), 217232)
  assert.equal(pressureThreshold(65536, 0, defaults), 32768)
  assert.equal(pressureThreshold(11, 0, { ...defaults, ratio: 0.75, headroom: 0, maxTokens: 8192, minSummaryTokens: 1 }), 8)
})

test('summary output fit and external-summary bypass follow native 0.4', () => {
  assert.equal(fittedOutputCap(65536, 1_000_000, 900_000), 65536)
  assert.equal(fittedOutputCap(65536, 65536, 32768), 24576)
  assert.equal(pressureThreshold(65536, 0, { ...defaults, minSummaryTokens: 24576 }), 32768)
  assert.equal(pressureThreshold(65536, 0, { ...defaults, minSummaryTokens: 24577 }), null)
  assert.equal(pressureThreshold(65536, 0, { ...defaults, minSummaryTokens: 30000 }), null)
  assert.equal(pressureThreshold(65536, 0, { ...defaults, minSummaryTokens: 30000, externalSummary: true }), 32768)
  assert.equal(pressureThreshold(1_000_000, 384000, { ...defaults, minSummaryTokens: 65537 }), null)
  assert.equal(pressureThreshold(10000, 0, { ...defaults, headroom: 4096, maxTokens: 4096, minSummaryTokens: 3072 }), 5904)
  assert.equal(pressureThreshold(10000, 0, { ...defaults, headroom: 4096, maxTokens: 4096, minSummaryTokens: 3073 }), null)
})

test('retention and quote modes are distinguished like native 0.4', () => {
  const tail = { ...defaults, retainTail: true }
  assert.equal(pressureThreshold(20, 10, { ...withoutRetainRatio, ratio: 0.8, headroom: 5, retainTail: true, retainTokens: 4, maxTokens: 8192, minSummaryTokens: 1 }), 15)
  assert.equal(pressureThreshold(1_000_000, 384000, tail), 900000)
  assert.equal(pressureThreshold(1_000_000, 1_000_000, tail), null)
  assert.equal(pressureThreshold(1_000_000, 0, { ...tail, retainRatio: 0.99 }), null)
  // Default quote mode keeps retainRatio in the resolved policy but does not impose it on the trigger.
  assert.equal(pressureThreshold(1_000_000, 80000, { ...defaults, retainRatio: 0.99 }), 900000)
})

test('invalid guards return unavailable instead of guessing a policy', () => {
  for (const [window, output, policy] of [
    [null, 0, defaults], [0, 0, defaults], [300000, null, defaults], [300000, -1, defaults],
    [300000, 0.5, defaults], [300000, 0, null], [300000, 0, { ...defaults, auto: false }],
    [32768, 0, defaults], [300000, 0, { ...defaults, headroom: -1 }],
    [300000, 0, { ...defaults, ratio: NaN }], [300000, 0, { ...defaults, retainRatio: undefined }],
    [300000, 0, { ...defaults, retainTokens: 0 }], [300000, 0, { ...defaults, retainTail: undefined }],
    [300000, 0, { ...defaults, maxTokens: 0 }], [300000, 0, { ...defaults, externalSummary: undefined }],
    [300000, 0, { auto: true, invalid: true }],
  ]) assert.equal(pressureThreshold(window, output, policy), null)
})

test('a budget fits only when it leaves a valid native 0.4 compaction specification', () => {
  assert.equal(fitsBudget(1_000_000, 384000, defaults), true)
  assert.equal(fitsBudget(65536, 0, defaults), true)
  assert.equal(fitsBudget(1_000_000, 80000, null), true)
  assert.equal(fitsBudget(300000, 0, { auto: false }), true)
  assert.equal(fitsBudget(300000, 300000, defaults), false)
  assert.equal(fitsBudget(300000, 300001, defaults), false)
  assert.equal(fitsBudget(32768, 0, defaults), false)
  assert.equal(fitsBudget(1_000_000, 384000, { ...defaults, ratio: NaN }), false)
  assert.equal(fitsBudget(65536, 0, { ...defaults, minSummaryTokens: 30000 }), false)
  assert.equal(fitsBudget(1_000_000, 384000, { auto: true, invalid: true }), false)
})

test('token and ratio guards stay narrow', () => {
  assert.equal(isTokens(0), true)
  assert.equal(isTokens(1.5), false)
  assert.equal(isRatio(1), true)
  assert.equal(isRatio(0), false)
  assert.equal(isRatio(NaN), false)
})
