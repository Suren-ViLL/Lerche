import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appBinaryForResources } from '../src/resources'

describe('appBinaryForResources', () => {
  it('finds the app in a custom Windows install directory', () => {
    expect(appBinaryForResources(join('D:\\Apps\\Lerche', 'resources'), 'win32')).toBe(
      join('D:\\Apps\\Lerche', 'Lerche.exe'),
    )
  })

  it('resolves the same binary for the default Windows install directory', () => {
    const localAppData = 'C:\\Users\\test\\AppData\\Local'
    const resources = join(localAppData, 'Programs', 'Lerche', 'resources')
    expect(appBinaryForResources(resources, 'win32')).toBe(
      join(localAppData, 'Programs', 'Lerche', 'Lerche.exe'),
    )
  })

  it('finds the app in a custom macOS bundle location', () => {
    expect(
      appBinaryForResources(join('/Volumes/Work/Lerche.app/Contents/Resources'), 'darwin'),
    ).toBe(join('/Volumes/Work/Lerche.app/Contents/MacOS/Lerche'))
  })

  it('finds the app in a custom Linux prefix', () => {
    expect(appBinaryForResources(join('/opt/lerche-custom/resources'), 'linux')).toBe(
      join('/opt/lerche-custom/lerche'),
    )
  })
})
