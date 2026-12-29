import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractAnalyticsKeys } from '../src/main/analytics'

describe('PRIVACY.md offline privacy policy', () => {
  it('declares zero telemetry and ships no analytics credentials', () => {
    const privacy = readFileSync(join(__dirname, '../../../PRIVACY.md'), 'utf8')
    const pkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8'))

    expect(privacy).toMatch(/No Telemetry or Analytics/i)
    expect(extractAnalyticsKeys(pkg)).toBeNull()
  })
})
