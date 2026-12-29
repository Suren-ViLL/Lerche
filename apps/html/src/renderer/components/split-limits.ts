export function splitLimits(width: number) {
  // Keep both panes usable at small sizes without discarding the wide-window preference.
  if (width <= 0) return { min: 26, max: 72 }
  return {
    min: Math.max(26, Math.min(35, Math.ceil(23000 / width))),
    max: Math.min(72, Math.max(58, Math.floor(100 - 32900 / width))),
  }
}
