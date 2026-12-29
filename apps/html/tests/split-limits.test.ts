import { expect, it } from 'vitest'
import { splitLimits } from '../src/renderer/components/split-limits'

it('leaves room for both panes and the default position', () => {
  for (const width of [360, 540, 720, 850, 1000, 1440]) {
    const { min, max } = splitLimits(width)
    expect(min).toBeLessThan(42)
    expect(max).toBeGreaterThan(42)
    expect(width * (100 - max) / 100 - 9).toBeGreaterThanOrEqual(Math.min(320, width * 0.42 - 9))
  }
  expect(splitLimits(720)).toEqual({ min: 32, max: 58 })
  expect(splitLimits(1440)).toEqual({ min: 26, max: 72 })
})
