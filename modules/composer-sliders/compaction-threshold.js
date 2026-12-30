// One owner for the native DSH 0.4 compaction budget rules shared by host and client.
export const isRatio = value => Number.isFinite(value) && value > 0 && value <= 1
export const isTokens = value => Number.isInteger(value) && value >= 0

const isPositiveTokens = value => Number.isInteger(value) && value > 0
const SUMMARY_MARGIN_TOKENS = 32768

/** Output cap available to a summary request under native DSH 0.4. */
export function fittedOutputCap(maxTokens, window, inputTokens) {
  const room = window - inputTokens
  return Math.min(maxTokens, Math.floor(room - Math.min(SUMMARY_MARGIN_TOKENS, room / 4)))
}

/**
 * Mirrors `resolveCompactSpec` in @deepseek-ai/dsh-compaction-basic 0.4.
 * The trigger no longer deducts the routed request's output reservation.
 * The reservation is read only when retainTail sizes a verbatim tail by ratio.
 */
export function pressureThreshold(window, output, policy) {
  if (!isPositiveTokens(window) || !isTokens(output) || policy?.auto !== true || !isRatio(policy.ratio)
    || !isTokens(policy.headroom) || typeof policy.retainTail !== 'boolean'
    || (policy.retainRatio === undefined) === (policy.retainTokens === undefined)
    || (policy.retainRatio !== undefined && !isRatio(policy.retainRatio))
    || (policy.retainTokens !== undefined && !isTokens(policy.retainTokens))
    || !isPositiveTokens(policy.maxTokens) || !isPositiveTokens(policy.minSummaryTokens)
    || policy.minSummaryTokens > policy.maxTokens
    || typeof policy.externalSummary !== 'boolean') return null
  const pressureBudget = window - policy.headroom
  if (pressureBudget <= 0) return null
  const threshold = Math.floor(Math.min(window * policy.ratio, pressureBudget))
  if (!policy.externalSummary
    && fittedOutputCap(policy.maxTokens, window, threshold) < policy.minSummaryTokens) return null
  if (policy.retainTail) {
    let retained
    if (policy.retainTokens !== undefined) retained = policy.retainTokens
    else {
      const messageBudget = window - output
      if (messageBudget <= 0) return null
      retained = Math.floor(messageBudget * policy.retainRatio)
    }
    if (retained >= threshold) return null
  }
  return threshold
}

export const fitsBudget = (window, output, policy) => isPositiveTokens(window)
  && window > output && isTokens(output)
  && (!policy || policy.auto === false || pressureThreshold(window, output, policy) !== null)
