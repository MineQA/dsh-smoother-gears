import { isRatio, isTokens } from './compaction-threshold.js'

// Read-only interpretation of the native compaction policy. The plugin never
// edits this configuration; it only needs the effective rules for its own
// context/output budget checks and read-only trigger estimate.
const PRESET = '@deepseek-ai/dsh-agent-preset'
const BASIC = '@deepseek-ai/dsh-compaction-basic'
const ORIGINAL = Symbol.for('cordis.original')
const DEFAULT_RATIO = 0.9
const DEFAULT_HEADROOM = 32768
const DEFAULT_SUMMARY_TOKENS = 65536
const DEFAULT_MIN_SUMMARY_TOKENS = 16384
const PRUNE_MARKER_CHARS = 39
const INVALID_NATIVE_POLICY = Object.freeze({ auto: true, invalid: true })

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && !Object.hasOwn(value, '__jsExpr')
const nonempty = value => typeof value === 'string' && value.length > 0
const enabled = row => row.disabled == null || row.disabled === false
const positive = value => Number.isInteger(value) && value > 0
const boolean = value => typeof value === 'boolean'
const toolLimitDefaults = Object.freeze({ thresholdChars: 2048, headChars: 1536, tailChars: 448 })

function toolLimits(value, fallback = toolLimitDefaults) {
  if (!record(value)) return null
  const { thresholdChars, headChars, tailChars } = value
  if (thresholdChars !== undefined && !positive(thresholdChars)) return null
  if (headChars !== undefined && !isTokens(headChars)) return null
  if (tailChars !== undefined && !isTokens(tailChars)) return null
  const limits = {
    thresholdChars: thresholdChars ?? fallback.thresholdChars,
    headChars: headChars ?? fallback.headChars,
    tailChars: tailChars ?? fallback.tailChars,
  }
  return limits.headChars + PRUNE_MARKER_CHARS + limits.tailChars <= limits.thresholdChars ? limits : null
}

// Every key accepted by BasicCompactionConfig 0.4. Fields that do not affect
// budgeting are checked too, so raw input that native load rejects never looks
// like a usable declared policy here.
const fields = new Map(Object.entries({
  thresholdRatio: isRatio,
  headroomTokens: isTokens,
  retainTail: boolean,
  retainRatio: isRatio,
  retainTokens: isTokens,
  quoteRatio: isRatio,
  quoteTokens: isTokens,
  quoteBeforeSummary: boolean,
  includeFailedToolCalls: boolean,
  summarizationProvider: value => typeof value === 'string',
  summarizationModel: value => typeof value === 'string',
  maxTokens: positive,
  minSummaryTokens: positive,
  maxSummaryOmissions: isTokens,
  summaryToolResultLimits: value => toolLimits(value) !== null,
  maxPressureFailures: positive,
  maxOverflowRetries: isTokens,
}))

function validFields(config, extra) {
  if (!record(config) || !Object.keys(config).every(key => extra.includes(key) || (
    fields.has(key) && (config[key] === undefined || fields.get(key)(config[key]))
  ))) return false
  if (config.retainRatio !== undefined && config.retainTokens !== undefined) return false
  const { summarizationProvider: provider, summarizationModel: model } = config
  return (provider === undefined && model === undefined)
    || (provider !== undefined && model !== undefined && (provider === '') === (model === ''))
}

function minimumSummary(configured, maxTokens) {
  if (configured === undefined) return Math.min(DEFAULT_MIN_SUMMARY_TOKENS, maxTokens)
  return configured <= maxTokens ? configured : null
}

function retention(config, fallback) {
  if (config.retainTokens !== undefined) return { retainTokens: config.retainTokens }
  if (config.retainRatio !== undefined) return { retainRatio: config.retainRatio }
  return fallback
}

function replaceRetention(policy, kept) {
  const { retainRatio, retainTokens, ...rest } = policy
  return { ...rest, ...kept }
}

function normalized(policy, maxTokens, minSummaryTokens, externalSummary) {
  const { ratio, headroom, auto, retainTail, ...kept } = policy
  return { ratio, headroom, auto, retainTail, ...kept, maxTokens, minSummaryTokens, externalSummary }
}

// The mounted native engine exposes resolveConfig()'s resolved shape. The
// returned object is a small internal shape shared only by host, client and
// the pure threshold functions in this plugin.
function mountedPolicy(config, provider, model) {
  if (!record(config) || !isRatio(config.thresholdRatio) || !isTokens(config.headroomTokens)
    || typeof config.auto !== 'boolean' || typeof config.retainTail !== 'boolean'
    || !positive(config.maxTokens) || !positive(config.minSummaryTokens)
    || (config.retainRatio === undefined) === (config.retainTokens === undefined)
    || (config.retainRatio !== undefined && !isRatio(config.retainRatio))
    || (config.retainTokens !== undefined && !isTokens(config.retainTokens))
    || !Array.isArray(config.modelPolicies)) return null
  const base = {
    ratio: config.thresholdRatio, headroom: config.headroomTokens, auto: config.auto,
    retainTail: config.retainTail, ...retention(config, {}),
    maxTokens: config.maxTokens, minSummaryTokens: config.minSummaryTokens,
    externalSummary: nonempty(config.summarizationProvider),
  }
  const override = config.modelPolicies.find(row => record(row) && row.provider === provider && row.model === model)
  if (!override) return normalized(base, base.maxTokens, base.minSummaryTokens, base.externalSummary)
  const kept = override.retainTokens !== undefined || override.retainRatio !== undefined
    ? retention(override, {}) : retention(base, {})
  const maxTokens = override.maxTokens ?? base.maxTokens
  const minSummary = override.minSummaryTokens ?? minimumSummary(undefined, maxTokens)
  const externalSummary = nonempty(override.summarizationProvider ?? config.summarizationProvider)
  return normalized({
    ...replaceRetention(base, kept),
    ratio: override.thresholdRatio ?? base.ratio,
    headroom: override.headroomTokens ?? base.headroom,
    retainTail: override.retainTail ?? base.retainTail,
    externalSummary,
  }, maxTokens, minSummary, externalSummary)
}

// Interpret the raw declaration that would run for new Sessions. This mirrors
// the capacity-independent 0.4 load checks and exact-target inheritance.
function declaredPolicy(config, provider, model) {
  if (!validFields(config, ['auto', 'modelPolicies'])) return null
  const auto = config.auto ?? true
  const modelPolicies = config.modelPolicies ?? []
  if (!boolean(auto) || !Array.isArray(modelPolicies)) return null
  const ratio = config.thresholdRatio ?? DEFAULT_RATIO
  const headroom = config.headroomTokens ?? DEFAULT_HEADROOM
  const maxTokens = config.maxTokens ?? config.headroomTokens ?? DEFAULT_SUMMARY_TOKENS
  const topMinSummary = minimumSummary(config.minSummaryTokens, maxTokens)
  if (!positive(maxTokens) || topMinSummary === null) return null
  const retainTail = config.retainTail ?? false
  const kept = retention(config, { retainRatio: 0.16 })
  if (retainTail && kept.retainRatio !== undefined && kept.retainRatio >= ratio) return null
  const parentLimits = toolLimits(config.summaryToolResultLimits ?? {})
  if (parentLimits === null) return null
  const top = {
    ratio, headroom, auto, retainTail, ...kept, externalSummary: nonempty(config.summarizationProvider),
  }
  let exact = null
  const seen = new Set()
  for (const row of modelPolicies) {
    if (!validFields(row, ['provider', 'model']) || !nonempty(row.provider) || !nonempty(row.model)) return null
    const key = `${row.provider}\u0000${row.model}`
    if (seen.has(key)) return null
    seen.add(key)
    const rowRatio = row.thresholdRatio ?? ratio
    const rowTail = row.retainTail ?? retainTail
    const rowKept = retention(row, kept)
    if (rowTail && rowKept.retainRatio !== undefined && rowKept.retainRatio >= rowRatio) return null
    const rowHeadroom = row.headroomTokens ?? headroom
    let rowMaxTokens = row.maxTokens ?? maxTokens
    if (row.maxTokens === undefined && config.maxTokens === undefined && row.headroomTokens !== undefined) {
      rowMaxTokens = row.headroomTokens
    }
    const rowMinSummary = minimumSummary(row.minSummaryTokens ?? config.minSummaryTokens, rowMaxTokens)
    if (!positive(rowMaxTokens) || rowMinSummary === null
      || toolLimits(row.summaryToolResultLimits ?? {}, parentLimits) === null) return null
    if (row.provider === provider && row.model === model) {
      const externalSummary = nonempty(row.summarizationProvider ?? config.summarizationProvider)
      exact = normalized({
        ...replaceRetention(top, rowKept),
        ratio: rowRatio, headroom: rowHeadroom, retainTail: rowTail, externalSummary,
      }, rowMaxTokens, rowMinSummary, externalSummary)
    }
  }
  return exact ?? normalized(top, maxTokens, topMinSummary, nonempty(config.summarizationProvider))
}

function presetEntry(editor, preset) {
  const declarations = editor?.entries().filter(entry => entry.options.name === PRESET
    && entry.parent && entry.parent === entry.parent.tree.root) ?? []
  if (declarations.some(({ options }) => !record(options.config) || !nonempty(options.config.id))) return null
  const matches = declarations.filter(({ options }) => options.config.id === preset)
  const entry = matches.length === 1 ? matches[0] : null
  return entry?.fiber && nonempty(entry.options.id) && enabled(entry.options) && !entry.disabled ? entry : null
}

function compactionRow(raw, preset) {
  if (!record(raw) || raw.id !== preset || !Array.isArray(raw.plugins)) return null
  const groups = raw.plugins.filter(row => row?.id === 'compaction')
  if (groups.length !== 1) return null
  const [group] = groups
  if (!record(group) || group.name !== 'cordis:group' || group.group !== true || !enabled(group)
    || !record(group.isolate) || group.isolate.compaction !== true || !Array.isArray(group.config)) return null

  const candidates = []
  function scan(rows) {
    return Array.isArray(rows) && rows.every(row => {
      if (!record(row) || !nonempty(row.name) || (row.group != null && typeof row.group !== 'boolean')) return false
      if (row.id === 'compaction-basic' || row.name === BASIC) candidates.push(row)
      return row.group !== true || scan(row.config)
    })
  }
  if (!scan(raw.plugins) || candidates.length !== 1) return null
  const [row] = candidates
  const literalDisabled = row.disabled === undefined || typeof row.disabled === 'boolean'
  return group.config.includes(row) && row.id === 'compaction-basic' && row.name === BASIC
    && !row.group && literalDisabled ? { group, row } : null
}

function inspect(ctx, agent, provider, model) {
  const state = { active: null, next: null }
  if (!agent || !nonempty(provider) || !nonempty(model)) return { state }
  const presets = ctx.get?.('agentPresets')
  const preset = presets?.composedPreset(agent.ctx)
  const service = preset === undefined ? ctx.get?.('compaction') : presets.serviceFor(agent, 'compaction')
  const engine = service?.[ORIGINAL] ?? service
  const backend = engine?.ctx?.fiber?.entry?.options?.name
  const native = engine === undefined || backend === BASIC
    || (backend === undefined && engine?.constructor?.name === 'BasicCompactionEngine')
  if (!native) return { state }
  if (engine === undefined) {
    state.active = preset === undefined ? null : { auto: false }
  } else {
    // A native engine with an unrecognised shape is not "disabled". Keep it
    // fail-closed so budget checks cannot overcommit around the plugin.
    state.active = mountedPolicy(engine.config, provider, model) ?? INVALID_NATIVE_POLICY
  }
  if (!state.active || preset === undefined) return { state }
  const entry = presetEntry(ctx.configEditor, preset)
  const location = compactionRow(entry?.options.config, preset)
  const target = location && declaredPolicy(location.row.config === undefined ? {} : location.row.config, provider, model)
  state.next = target ?? null
  return { state }
}

export function readCompaction(ctx, agent, provider, model) {
  try { return inspect(ctx, agent, provider, model).state } catch {
    return { active: INVALID_NATIVE_POLICY, next: null }
  }
}
