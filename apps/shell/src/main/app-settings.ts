import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'

/**
 * Helpers for userData/app-settings.json — a flat JSON object holding
 * cross-module app preferences (UI language, first-run onboarding flag).
 * Editor modules read the same file, so the shape must stay a plain object.
 */

interface SettingsCacheEntry {
  mtimeNs: bigint
  size: bigint
  ino: bigint
  value: Record<string, unknown>
}

const settingsCache = new Map<string, SettingsCacheEntry>()

export function readAppSettings(path: string): Record<string, unknown> {
  try {
    const st = statSync(path, { bigint: true })
    const cached = settingsCache.get(path)
    if (
      cached &&
      cached.mtimeNs === st.mtimeNs &&
      cached.size === st.size &&
      cached.ino === st.ino
    ) {
      return { ...cached.value }
    }
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const value = raw as Record<string, unknown>
      settingsCache.set(path, { mtimeNs: st.mtimeNs, size: st.size, ino: st.ino, value })
      return { ...value }
    }
  } catch {
    settingsCache.delete(path)
    // missing or corrupt file: treat as empty settings
  }
  return {}
}

/**
 * Persist several related settings as one atomic replacement. The temporary
 * file lives beside the destination so rename never crosses filesystems.
 */
export function writeAppSettings(path: string, updates: Record<string, unknown>): void {
  const settings = { ...readAppSettings(path), ...updates }
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(tempPath, JSON.stringify(settings, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      flush: true,
    })
    renameSync(tempPath, path)
    try {
      const st = statSync(path, { bigint: true })
      settingsCache.set(path, {
        mtimeNs: st.mtimeNs,
        size: st.size,
        ino: st.ino,
        value: settings,
      })
    } catch {
      settingsCache.delete(path)
    }
  } catch (error) {
    try {
      unlinkSync(tempPath)
    } catch {
      // The write may have failed before the temporary file was created.
    }
    throw error
  }
}

export function writeAppSetting(path: string, key: string, value: unknown): void {
  writeAppSettings(path, { [key]: value })
}

/**
 * Persist `key` and run `apply` only once the bytes are on disk. writeAppSetting
 * rethrows when userData/app-settings.json is unwritable, so a caller that
 * updates its cached value first keeps showing a preference that was never
 * stored and silently reverts on the next launch.
 */
export function writeAppSettingThen<T>(
  path: string,
  key: string,
  value: T,
  apply: (value: T) => void,
): void {
  writeAppSetting(path, key, value)
  apply(value)
}
