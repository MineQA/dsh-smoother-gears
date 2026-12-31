import { fitsBudget } from './compaction-threshold.js';

export const CONTEXT_GEAR_STEP = 1000;
export const OUTPUT_PRESETS = Object.freeze([32000, 64000, 128000, 256000]);
export const OUTPUT_PAIRING_MODES = Object.freeze(['proportional', 'legacy']);
export const DEFAULT_OUTPUT_PAIRING = 'proportional';

const LABELS = Object.freeze({
  light: 0.25,
  balanced: 0.5,
  max: 1,
});

const unavailable = Object.freeze({
  status: 'unavailable', modelMax: null, gears: Object.freeze([]), selectedKey: null, custom: false,
});

const positive = value => Number.isSafeInteger(value) && value > 0;
const wholeK = value => Math.floor(value / CONTEXT_GEAR_STEP) * CONTEXT_GEAR_STEP;

/** The model's own percentage targets, independent of any current output reserve. */
export function idealContextGears(max) {
  if (!positive(max)) return Object.freeze([]);
  const seen = new Set();
  const gears = [];
  for (const key of ['light', 'balanced', 'max']) {
    const value = wholeK(max * LABELS[key]);
    if (value < CONTEXT_GEAR_STEP || seen.has(value)) continue;
    seen.add(value);
    gears.push(Object.freeze({ key, value, ratio: LABELS[key] }));
  }
  return Object.freeze(gears);
}

/**
 * Derive the quick context choices from the model's own maximum. The host can
 * supply the subset it has proven reachable through `state.availableKeys`.
 */
export function deriveContextGears(state) {
  if (!state?.canEdit || !positive(state.max)) return unavailable;
  const available = Array.isArray(state.availableKeys) ? new Set(state.availableKeys) : null;
  const gears = idealContextGears(state.max).filter(gear => available === null || available.has(gear.key));
  if (!gears.length) return { ...unavailable, modelMax: state.max };
  const current = positive(state.current) ? state.current : null;
  let selectedKey = gears.find(gear => gear.value === current)?.key ?? null;
  if (selectedKey === null && current === state.max && gears.at(-1)?.key === 'max') {
    // A catalog maximum need not be a multiple of 1K. The untouched native
    // value still represents the full-window gear; a later write uses the
    // largest aligned value.
    selectedKey = 'max';
  }
  return {
    status: 'ready', modelMax: state.max, gears: Object.freeze(gears), selectedKey,
    custom: current !== null && selectedKey === null,
  };
}

/**
 * Highest positive whole-1K output reserve that fits this exact window under
 * the live policies. `explicit` is a session-level reservation the model
 * setting cannot change. Returns null when no positive whole-1K value fits.
 */
export function maxFeasibleOutput(window, { active, next, explicit } = {}) {
  if (!positive(window)) return null;
  const fits = output => fitsBudget(window, explicit ?? output, active) && fitsBudget(window, output, next);
  let low = 1;
  let high = Math.floor((window - 1) / CONTEXT_GEAR_STEP);
  let best = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle * CONTEXT_GEAR_STEP)) { best = middle; low = middle + 1; }
    else high = middle - 1;
  }
  return best > 0 ? best * CONTEXT_GEAR_STEP : null;
}

/**
 * Pair a gear with its maximum-output reservation. `ceiling` is the user's
 * own output cap (restored at the largest gear). The legacy rule caps the
 * largest usable preset by min(ceiling, feasible). The proportional rule
 * scales the cap by the gear's window share before selecting a common preset;
 * caps already below the smallest preset are left alone. The largest gear
 * restores the exact cap, including an unaligned original through the native
 * restore path when `nativeRestore` is true.
 */
export function pairedGearOutput({ key, ceiling, current, maxFeasible, mode = DEFAULT_OUTPUT_PAIRING, nativeRestore = false }) {
  if (!positive(ceiling) || !positive(current)) {
    return { status: 'unavailable', value: null, action: null };
  }
  if (key === 'max') {
    if (ceiling % CONTEXT_GEAR_STEP !== 0 && ceiling !== current && nativeRestore !== true) {
      return { status: 'unavailable', value: null, action: null };
    }
    return { status: 'ready', value: ceiling, action: ceiling < current ? 'lower' : ceiling > current ? 'raise' : 'keep' };
  }
  if (!positive(maxFeasible) || maxFeasible % CONTEXT_GEAR_STEP !== 0) {
    return { status: 'unavailable', value: null, action: null };
  }
  let value = null;
  if (mode === 'legacy') {
    const fit = Math.min(ceiling, maxFeasible);
    for (let index = OUTPUT_PRESETS.length - 1; index >= 0; index -= 1) {
      if (OUTPUT_PRESETS[index] <= fit) { value = OUTPUT_PRESETS[index]; break; }
    }
    if (value === null) value = ceiling <= maxFeasible ? ceiling : maxFeasible;
  } else if (mode === 'proportional') {
    const ratio = LABELS[key];
    if (!positive(ratio * 4)) return { status: 'unavailable', value: null, action: null };
    const smallest = OUTPUT_PRESETS[0];
    if (ceiling < smallest) {
      // Already below the common range: never raise and never invent a tiny
      // automatic decrease. Read planning still verifies that it fits.
      value = ceiling;
    } else {
      const target = Math.floor(ceiling * ratio);
      if (target < smallest) {
        value = smallest;
        if (value > maxFeasible) return { status: 'unavailable', value: null, action: null };
      } else {
        const fit = Math.min(target, maxFeasible);
        for (let index = OUTPUT_PRESETS.length - 1; index >= 0; index -= 1) {
          if (OUTPUT_PRESETS[index] <= fit) { value = OUTPUT_PRESETS[index]; break; }
        }
        if (value === null) return { status: 'unavailable', value: null, action: null };
      }
    }
  } else {
    return { status: 'unavailable', value: null, action: null };
  }
  if (!positive(value) || value !== current && value % CONTEXT_GEAR_STEP !== 0) {
    return { status: 'unavailable', value: null, action: null };
  }
  return { status: 'ready', value, action: value < current ? 'lower' : value > current ? 'raise' : 'keep' };
}

/**
 * Complete host-side plan for one gear. Reachability also checks that each
 * intermediate native write is legal in the order it would be applied.
 */
export function planGearChoice({ key, window, currentWindow, currentOutput, outputEditable, compaction, explicit, ceiling,
  mode = DEFAULT_OUTPUT_PAIRING, nativeRestore = false }) {
  const native = positive(currentOutput) ? currentOutput : null;
  const policy = compaction ?? {};
  const fits = (width, output) => positive(width) && fitsBudget(width, explicit ?? output, policy.active)
    && fitsBudget(width, output, policy.next);
  if (!positive(window) || native === null || !positive(ceiling)) {
    return { reachable: false, desiredOutput: null, action: null, reason: 'budget-unavailable' };
  }
  const maxFeasible = key === 'max' ? null : maxFeasibleOutput(window, { active: policy.active, next: policy.next, explicit });
  const target = pairedGearOutput({ key, ceiling, current: native, maxFeasible, mode, nativeRestore });
  if (target.status !== 'ready') return { reachable: false, desiredOutput: null, action: null, reason: 'budget-unavailable' };
  const desiredOutput = target.value;
  if (desiredOutput !== native && !outputEditable) {
    return { reachable: false, desiredOutput, action: target.action, reason: 'output-readonly' };
  }
  let reachable;
  if (desiredOutput === native) reachable = fits(window, native);
  else if (desiredOutput < native) reachable = fits(currentWindow, desiredOutput) && fits(window, desiredOutput);
  else reachable = fits(window, native) && fits(window, desiredOutput);
  return { reachable, desiredOutput, action: target.action, reason: reachable ? null : 'budget-unavailable' };
}

/**
 * A gear can be committed when it is a different choice, or when the current
 * gear's paired output still differs from what the selected rule would apply.
 * This makes the already-selected gear actionable after switching rules.
 */
export function shouldCommitGear(selectedKey, gear) {
  return Boolean(gear?.key) && (selectedKey !== gear.key || gear.action !== 'keep');
}

export const UNAVAILABLE_REASONS = Object.freeze([
  'compactionUnsupported', 'sessionReservationFillsWindow', 'outputFillsWindow',
  'outputFillsWindowReadonly', 'noFeasibleBudget',
]);

/**
 * Explain why no context gear can be offered. Reasons with a concrete remedy
 * require proof from host state; the fallback never promises lowering output helps.
 */
export function contextUnavailableReason({ context, output, explicit, compaction, gears } = {}) {
  if (compaction?.active?.invalid || compaction?.next?.invalid) return 'compactionUnsupported';
  const window = positive(context?.current) ? context.current : null;
  if (window !== null && Number.isSafeInteger(explicit) && explicit >= window) return 'sessionReservationFillsWindow';
  if (window !== null && explicit == null && Number.isSafeInteger(output?.current) && output.current >= window) {
    return output.canEdit === true ? 'outputFillsWindow' : 'outputFillsWindowReadonly';
  }
  if (context?.canEdit === true && Array.isArray(gears) && gears.some(gear => gear?.reachable === true)) return null;
  return 'noFeasibleBudget';
}
