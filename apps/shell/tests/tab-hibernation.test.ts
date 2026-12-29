import { describe, expect, it } from 'vitest'
import {
  classifyMemoryZone,
  defaultMaxLiveTabs,
  pickTabsToSleep,
  pressureLevelForZone,
} from '../src/main/tab-hibernation'

const GB = 2 ** 30
const MB = 2 ** 20
const policy = { maxLiveTabs: 2, idleMs: 10_000 }

describe('defaultMaxLiveTabs', () => {
  it('scales the live-tab cap with physical memory', () => {
    expect(defaultMaxLiveTabs(8 * GB)).toBe(4)
    expect(defaultMaxLiveTabs(16 * GB)).toBe(5)
    expect(defaultMaxLiveTabs(32 * GB)).toBe(6)
    expect(defaultMaxLiveTabs(64 * GB)).toBe(6)
  })
})

describe('pickTabsToSleep', () => {
  const now = 100_000
  const idle = (id: string, ago: number) => ({ id, lastActiveAt: now - ago })

  it('returns nothing while the live count is within the cap', () => {
    expect(pickTabsToSleep([idle('a', 60_000)], 2, policy, now)).toEqual([])
  })

  it('sleeps only as many idle tabs as exceed the cap, oldest first', () => {
    const picked = pickTabsToSleep(
      [idle('fresh', 1_000), idle('old', 60_000), idle('older', 90_000)],
      4,
      policy,
      now,
    )
    expect(picked).toEqual(['older', 'old'])
  })

  it('a tab idle for less than idleMs is never picked even when the cap is exceeded', () => {
    expect(pickTabsToSleep([idle('a', 5_000), idle('b', 2_000)], 5, policy, now)).toEqual([])
  })

  it('over budget the single oldest candidate goes regardless of cap and idleness', () => {
    expect(pickTabsToSleep([idle('a', 1_000), idle('b', 3_000)], 1, policy, now, true)).toEqual([
      'b',
    ])
    expect(pickTabsToSleep([], 1, policy, now, true)).toEqual([])
  })
})

describe('classifyMemoryZone (Green / Yellow / Red dynamic memory regulator)', () => {
  it('stays green under 1.2 GiB WS with plenty of free host RAM', () => {
    const zone = classifyMemoryZone({
      appWorkingSetBytes: 800 * MB,
      freeSystemBytes: 8 * GB,
      totalSystemBytes: 16 * GB,
    })
    expect(zone).toBe('green')
    expect(pressureLevelForZone(zone)).toBe('normal')
  })

  it('enters yellow above 1.2 GiB WS or when host free RAM drops below 30%', () => {
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 1.5 * GB,
        freeSystemBytes: 8 * GB,
        totalSystemBytes: 16 * GB,
      }),
    ).toBe('yellow')
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 600 * MB,
        freeSystemBytes: 4 * GB,
        totalSystemBytes: 16 * GB,
      }),
    ).toBe('yellow')
    expect(pressureLevelForZone('yellow')).toBe('moderate')
  })

  it('enters red above 2.5 GiB WS (or 30% of RAM on 8 GiB hosts)', () => {
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 2.6 * GB,
        freeSystemBytes: 8 * GB,
        totalSystemBytes: 16 * GB,
      }),
    ).toBe('red')
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 2.45 * GB,
        freeSystemBytes: 4 * GB,
        totalSystemBytes: 8 * GB,
      }),
    ).toBe('red')
    expect(pressureLevelForZone('red')).toBe('critical')
  })

  it('enters red on critical host RAM (< 15% free) only when app itself exceeds 900 MiB', () => {
    // Another process ate host RAM while Lerche is tiny -> stay yellow, do not kill user's tab
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 500 * MB,
        freeSystemBytes: 1 * GB,
        totalSystemBytes: 16 * GB,
      }),
    ).toBe('yellow')
    // Lerche itself is large under critical host RAM -> enter red guard
    expect(
      classifyMemoryZone({
        appWorkingSetBytes: 1.1 * GB,
        freeSystemBytes: 1 * GB,
        totalSystemBytes: 16 * GB,
      }),
    ).toBe('red')
  })
})
