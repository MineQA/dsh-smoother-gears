import assert from 'node:assert/strict'
import test from 'node:test'
import * as compactionPolicy from './compaction-policy.js'
import { readCompaction } from './compaction-policy.js'

const PRESET = '@deepseek-ai/dsh-agent-preset'
const BASIC = '@deepseek-ai/dsh-compaction-basic'
const defaults = {
  ratio: 0.9, headroom: 32768, auto: true, retainTail: false, retainRatio: 0.16,
  maxTokens: 65536, minSummaryTokens: 16384, externalSummary: false,
}
const { retainRatio: _ratio, ...withoutRetainRatio } = defaults
const invalid = { auto: true, invalid: true }

function declaration(id, config) {
  return { id, name: 'Local preset', plugins: [
    { id: 'shell', name: '@local/shell', disabled: { __jsExpr: 'process.platform !== "win32"' } },
    { id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true }, config: [
      { id: 'compaction-basic', name: BASIC, ...(config === undefined ? {} : { config }) },
      { id: 'compact', name: '@deepseek-ai/dsh-command-compact' },
    ] },
  ] }
}

// Shape emitted by BasicCompactionEngine.config in DSH 0.4.0-rc.1.
const mountConfig = (config = {}) => ({
  thresholdRatio: config.thresholdRatio ?? 0.9, headroomTokens: config.headroomTokens ?? 32768,
  retainTail: config.retainTail ?? false,
  ...config.retainTokens === undefined ? { retainRatio: config.retainRatio ?? 0.16 } : { retainTokens: config.retainTokens },
  quoteRatio: config.quoteRatio ?? 0.16, quoteTokens: config.quoteTokens ?? 32768,
  quoteBeforeSummary: config.quoteBeforeSummary ?? false, includeFailedToolCalls: config.includeFailedToolCalls ?? false,
  summarizationProvider: config.summarizationProvider ?? '', summarizationModel: config.summarizationModel ?? '',
  maxTokens: config.maxTokens ?? 65536, minSummaryTokens: config.minSummaryTokens ?? 16384,
  maxSummaryOmissions: config.maxSummaryOmissions ?? 3,
  summaryToolResultLimits: config.summaryToolResultLimits ?? { thresholdChars: 2048, headChars: 1536, tailChars: 448 },
  maxPressureFailures: config.maxPressureFailures ?? 3, maxOverflowRetries: config.maxOverflowRetries ?? 1,
  modelPolicies: config.modelPolicies ?? [], auto: config.auto ?? true,
})

const engine = (config, name = BASIC) => Object.freeze({
  ctx: { fiber: { entry: { options: { name } } } }, config: Object.freeze(mountConfig(config)),
})

function fixture(config, active) {
  const root = { tree: {} }
  root.tree.root = root
  const entry = (id, opts) => ({ parent: root, fiber: { state: 2 }, options: {
    name: PRESET, id: `row-${id}`, config: declaration(id, opts),
  } })
  const chosen = entry('standard', config)
  const sibling = entry('alternate', { thresholdRatio: 0.95 })
  const bound = { preset: 'standard', engine: engine(active) }
  const unscoped = engine({ thresholdRatio: 0.55 })
  const entries = [sibling, chosen]
  const agent = { ctx: {} }
  const registry = {
    composedPreset(ctx) { assert.equal(ctx, agent.ctx); return bound.preset },
    serviceFor(requested, name) { assert.equal(requested, agent); assert.equal(name, 'compaction'); return bound.engine },
  }
  const ctx = { configEditor: { entries: () => entries }, get: name => name === 'agentPresets' ? registry : unscoped }
  const read = (provider = 'BearLab', model = 'nova') => readCompaction(ctx, agent, provider, model)
  return { ctx, agent, chosen, sibling, entries, bound, unscoped, read }
}

test('the compression adapter is read-only', () => {
  assert.deepEqual(Object.keys(compactionPolicy), ['readCompaction'])
})

test('separates the mounted resolved engine from the editable preset and uses exact provider/model overrides', () => {
  const { read, bound } = fixture({
    thresholdRatio: 0.83, headroomTokens: 50000, retainRatio: 0.6,
    modelPolicies: [{ provider: 'BearLab', model: 'nova', retainTokens: 512, thresholdRatio: 1 }],
  }, { thresholdRatio: 0.74, headroomTokens: 0 })
  assert.deepEqual(read(), {
    active: { ...defaults, ratio: 0.74, headroom: 0 },
    next: {
      ...withoutRetainRatio, ratio: 1, headroom: 50000, retainTokens: 512, maxTokens: 50000,
    },
  })
  const other = read('bearlab', 'nova')
  assert.deepEqual(other.active, { ...defaults, ratio: 0.74, headroom: 0 })
  assert.deepEqual(other.next, { ...defaults, ratio: 0.83, headroom: 50000, retainRatio: 0.6, maxTokens: 50000 })
  bound.engine = undefined
  assert.deepEqual(read(), {
    active: { auto: false },
    next: { ...withoutRetainRatio, ratio: 1, headroom: 50000, retainTokens: 512, maxTokens: 50000 },
  }, 'a preset without a mounted engine keeps its declared policy')
  bound.preset = undefined
  assert.deepEqual(read(), { active: { ...defaults, ratio: 0.55 }, next: null })
  assert.deepEqual(readCompaction({}, { ctx: {} }, 'BearLab', 'nova'), { active: null, next: null })
  assert.deepEqual(readCompaction({ get() { throw new Error('inspection failed') } }, { ctx: {} }, 'BearLab', 'nova'),
    { active: invalid, next: null })
})

test('accepts the full native 0.4 resolved shape and all new read-only policy fields', () => {
  const { read } = fixture({
    thresholdRatio: 0.75, headroomTokens: 4096, retainTail: false, retainRatio: 0.65,
    quoteRatio: 0.2, quoteTokens: 1000, quoteBeforeSummary: true, includeFailedToolCalls: true,
    maxTokens: 8192, minSummaryTokens: 2048, maxSummaryOmissions: 2,
    summaryToolResultLimits: { thresholdChars: 4096, headChars: 2048, tailChars: 1024 },
    maxPressureFailures: 5, maxOverflowRetries: 0, summarizationProvider: '', summarizationModel: '',
  })
  assert.deepEqual(read().next, {
    ratio: 0.75, headroom: 4096, auto: true, retainTail: false, retainRatio: 0.65,
    maxTokens: 8192, minSummaryTokens: 2048, externalSummary: false,
  })
  assert.deepEqual(fixture({}, {}).read(), { active: defaults, next: defaults })
})

test('inherits target overrides, external summaries, and retention modes', () => {
  const external = fixture({
    summarizationProvider: 'summarizer', summarizationModel: 'summary',
    thresholdRatio: 0.8, minSummaryTokens: 30000,
    modelPolicies: [
      { provider: 'BearLab', model: 'nova', thresholdRatio: 0.7, summarizationProvider: '', summarizationModel: '' },
      { provider: 'Other', model: 'nova', retainTail: true, retainTokens: 512, headroomTokens: 0, maxTokens: 65536 },
    ],
  })
  assert.equal(external.read('Unknown', 'nova').next.externalSummary, true)
  assert.equal(external.read('Unknown', 'nova').next.ratio, 0.8)
  const local = external.read('BearLab', 'nova').next
  assert.equal(local.externalSummary, false)
  assert.equal(local.ratio, 0.7)
  const tail = external.read('Other', 'nova').next
  assert.equal(tail.retainTail, true)
  assert.equal(tail.retainTokens, 512)
  assert.equal(tail.headroom, 0)
  assert.equal(tail.maxTokens, 65536)

  assert.equal(fixture({ thresholdRatio: 0.7, retainRatio: 0.8 }).read().next.ratio, 0.7,
    'quote mode does not constrain thresholdRatio with retainRatio')
  assert.equal(fixture({ retainTail: true, retainRatio: 0.8, thresholdRatio: 0.7 }).read().next, null)
  assert.equal(fixture({ retainTail: true, retainTokens: 512, thresholdRatio: 0.7 }).read().next.retainTokens, 512)
  assert.equal(fixture({ thresholdRatio: 0.9, retainRatio: 0.1, modelPolicies: [
    { provider: 'BearLab', model: 'nova', retainTail: true, retainRatio: 0.9 },
  ] }).read().next, null)
})

test('rejects removed or malformed declarations instead of presenting them as usable', () => {
  for (const config of [
    { compactionRetries: 3 }, { thresholdRatio: 0 }, { thresholdRatio: 1.01 }, { thresholdRatio: '0.8' },
    { headroomTokens: -1 }, { headroomTokens: '32768' }, { retainTail: 'yes' },
    { retainRatio: 0.4, retainTokens: 42 }, { quoteRatio: 0 }, { quoteTokens: -1 },
    { maxTokens: 0 }, { minSummaryTokens: 70000 }, { maxSummaryOmissions: -1 },
    { summaryToolResultLimits: { thresholdChars: 100, headChars: 80, tailChars: 0 } },
    { maxPressureFailures: 0 }, { maxOverflowRetries: -1 },
    { summarizationProvider: 'only-provider' }, { summarizationProvider: 'p', summarizationModel: '' },
    { modelPolicies: 'not-an-array' }, { modelPolicies: [{ provider: 'BearLab', model: 'nova' }, { provider: 'BearLab', model: 'nova' }] },
    { modelPolicies: [{ provider: '', model: 'nova' }] }, { modelPolicies: [{ provider: 'BearLab', model: 'nova', thresholdRatio: 2 }] },
    null, { __jsExpr: 'expression' }, { thresholdRatio: { __jsExpr: '0.8' } },
  ]) {
    const { read } = fixture(config)
    assert.equal(read().active.auto, true)
    assert.equal(read().next, null, JSON.stringify(config))
  }
})

test('unknown native policy shapes and non-native engines are never mistaken for enabled compaction', () => {
  const unknown = fixture({})
  unknown.bound.engine = Object.freeze({ ctx: { fiber: { entry: { options: { name: BASIC } } } }, config: { thresholdRatio: 0.9 } })
  assert.deepEqual(unknown.read(), { active: invalid, next: defaults })
  unknown.bound.engine = engine({}, '@local/other-compactor')
  assert.deepEqual(unknown.read(), { active: null, next: null })
})
