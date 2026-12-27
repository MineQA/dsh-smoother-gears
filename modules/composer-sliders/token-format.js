const grouped = new Intl.NumberFormat();

/** The single display format shared by the menu readings and composer badge. */
export function formatTokenCount(count) {
  if (!Number.isSafeInteger(count) || count < 0) return '—';
  return count % 1000000 === 0 ? `${count / 1000000}M`
    : count % 1000 === 0 ? `${count / 1000}K` : grouped.format(count);
}
