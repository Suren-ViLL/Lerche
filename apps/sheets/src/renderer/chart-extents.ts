// Scan in place. Using a spread here exceeds V8's argument limit on large ranges.
export function chartExtents(series: readonly { readonly values: readonly number[] }[]) {
  let min = Infinity
  let max = -Infinity
  for (const { values } of series) {
    for (const v of values) {
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
  }
  return { min, max }
}
