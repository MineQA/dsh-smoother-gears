const grouped = new Intl.NumberFormat();

/**
 * Compact K/M readings shared by the menu, sliders and composer badge.
 * Values are rounded for display only; storage and arithmetic keep the raw integer.
 */
export function formatTokenCount(count) {
  if (!Number.isSafeInteger(count) || count < 0) return '—';
  if (count === 0) return '0K';
  if (count < 1000) return '<1K';
  if (count >= 1000000) {
    const tenths = Math.round(count / 100000);
    const whole = Math.floor(tenths / 10);
    const fraction = tenths % 10;
    return fraction === 0 ? `${whole}M` : `${whole}.${fraction}M`;
  }
  const thousands = Math.round(count / 1000);
  return thousands >= 1000 ? '1M' : `${thousands}K`;
}

/** Exact integers for formulas, error explanations and accessible descriptions. */
export function formatExactTokenCount(count) {
  return Number.isSafeInteger(count) && count >= 0 ? grouped.format(count) : '—';
}
