/**
 * Dynamic memory regulation & background tab policy.
 * Pure: the tab manager feeds it process/system memory snapshots and tab
 * metadata, and acts on the decisions it returns.
 *
 * Architecture (v0.19.0):
 * - Same-origin tabs share one renderer process per module (`--process-per-site`),
 *   so opening N tabs of the same format never multiplies OS processes.
 * - Untouched blank drafts (`!filePath && !dirty`) collapse to ~1 KB placeholders
 *   shortly after leaving foreground (or immediately on consecutive New), keeping
 *   memory flat O(1) even when creating dozens of blank tabs.
 * - Content tabs are regulated by live Green / Yellow / Red memory watermarks
 *   rather than aggressive fixed-time destruction:
 *     * Green  (< 1.2 GiB WS, >= 30% OS free RAM): L1 light cache trim only, all live.
 *     * Yellow (1.2-2.5 GiB WS or < 30% OS free RAM): L2 non-destructive deep trim
 *       (clear rebuildable caches + compact hidden V8 heaps), all live.
 *     * Red    (> 2.5 GiB WS or > 30% total RAM, or < 15% free RAM while app > 900 MiB):
 *       L3 emergency guard sleeps the single oldest clean saved background tab per sweep
 *       while strictly protecting active, pinned, audible, and unsaved/dirty tabs.
 */

export interface SleepCandidate {
  id: string
  /** when the tab was last the active one (ms epoch) */
  lastActiveAt: number
}

export interface SleepPolicy {
  /** live tabs kept regardless of idleness; beyond this, idle tabs sleep */
  maxLiveTabs: number
  /** a tab must have been in the background at least this long */
  idleMs: number
  /** Optional second tier for long-idle clean files below the normal cap. */
  deepIdleMs?: number | undefined
}

export type MemoryZone = 'green' | 'yellow' | 'red'
export type DynamicPressureLevel = 'normal' | 'moderate' | 'critical'

export interface MemorySnapshot {
  /** Sum of working sets across all Lerche processes (bytes) */
  readonly appWorkingSetBytes: number
  /** Currently available physical memory on the host (bytes) */
  readonly freeSystemBytes: number
  /** Total physical memory on the host (bytes) */
  readonly totalSystemBytes: number
}

const MIB = 1024 * 1024
const GIB = 1024 * MIB

export const DEFAULT_IDLE_MS = 3 * 60_000
export const SLEEP_SWEEP_INTERVAL_MS = 60_000
/** Dynamic regulator cadence: lightweight check; skips metrics when <= 1 tab */
export const REGULATOR_SWEEP_INTERVAL_MS = 15_000
/** Grace period before an untouched background blank draft collapses to a ~1 KB placeholder */
export const BLANK_DRAFT_COLLAPSE_MS = 2_500
/** share of physical memory the app's processes may use before Red emergency reclaim */
export const MEMORY_BUDGET_SHARE = 0.3
/** Green -> Yellow threshold on app working set (1.2 GiB) */
export const YELLOW_APP_WS_BYTES = Math.round(1.2 * GIB)
/** Red threshold ceiling on app working set (2.5 GiB, capped by 30% physical RAM) */
export const RED_APP_WS_BYTES = Math.round(2.5 * GIB)
/** Free host RAM ratio below which Yellow L2 trim engages */
export const YELLOW_FREE_RAM_SHARE = 0.3
/** Free host RAM ratio below which Red L3 guard engages (if app is non-trivial) */
export const RED_FREE_RAM_SHARE = 0.15
/** App working set floor before system-wide low RAM triggers Red L3 on Lerche */
export const RED_MIN_APP_WS_FOR_SYSTEM_PRESSURE = 900 * MIB

/** Classify live host + app memory into Green / Yellow / Red dynamic regulation zones. */
export function classifyMemoryZone(snapshot: MemorySnapshot): MemoryZone {
  const { appWorkingSetBytes, freeSystemBytes, totalSystemBytes } = snapshot
  const total = Math.max(1, totalSystemBytes)
  const redCap = Math.min(RED_APP_WS_BYTES, total * MEMORY_BUDGET_SHARE)
  const freeShare = freeSystemBytes / total

  if (
    appWorkingSetBytes > redCap ||
    (freeShare < RED_FREE_RAM_SHARE && appWorkingSetBytes > RED_MIN_APP_WS_FOR_SYSTEM_PRESSURE)
  ) {
    return 'red'
  }
  if (appWorkingSetBytes > YELLOW_APP_WS_BYTES || freeShare < YELLOW_FREE_RAM_SHARE) {
    return 'yellow'
  }
  return 'green'
}

/** Map a dynamic memory zone to the IPC pressure level delivered to hidden renderers. */
export function pressureLevelForZone(zone: MemoryZone): DynamicPressureLevel {
  if (zone === 'red') return 'critical'
  if (zone === 'yellow') return 'moderate'
  return 'normal'
}

/** Reserve space for other applications even on high-memory machines. */
export function defaultMaxLiveTabs(totalMemoryBytes: number): number {
  const gb = totalMemoryBytes / 2 ** 30
  if (gb <= 8) return 4
  if (gb <= 16) return 5
  return 6
}

/**
 * Oldest-first ids to sleep: candidates beyond `maxLiveTabs` that have been
 * idle long enough. `liveCount` is every live tab (including the active one
 * and non-candidates such as pinned or dirty tabs) — the cap is about process
 * count, not about who is eligible. Over the memory budget neither the cap
 * nor idleness matters: the single oldest candidate sleeps per sweep, so a
 * few large documents are reclaimed gradually rather than all at once.
 */
export function pickTabsToSleep(
  candidates: readonly SleepCandidate[],
  liveCount: number,
  policy: SleepPolicy,
  now: number,
  overBudget = false,
): string[] {
  const count = overBudget ? 1 : Math.max(0, liveCount - policy.maxLiveTabs)
  return sleepOrder(candidates, policy, now, overBudget).slice(0, count).map((c) => c.id)
}

export function sleepOrder<T extends SleepCandidate>(
  candidates: readonly T[], policy: SleepPolicy, now: number, overBudget: boolean,
): T[] {
  return candidates
    .filter((c) => overBudget || now - c.lastActiveAt >= policy.idleMs)
    .sort((a, b) => a.lastActiveAt - b.lastActiveAt)
}
