import { it, expect, describe } from 'vitest'
import {
  picturePlane,
  outputPlan,
  dragFrame,
  fitRatio,
  width,
  height,
  type Handle,
} from '../src/renderer/editor/page-crop'
import { patchRunPictureXml } from '@lerche/docx-engine'
import { picTransformOf } from '../../../packages/docx-engine/src/parse'
const all = { l: 0, t: 0, r: 1, b: 1 }
const frame = { l: -200, t: -120, r: 200, b: 120 }
describe('page aligned crop', () => {
  it.each([0, 9.3, 90, 180, 270, 351.7])(
    'maps a source point to the same screen and output location at %s°',
    (angle) => {
      for (const h of [false, true])
        for (const v of [false, true]) {
          const p = picturePlane(400, 240, all, angle, h, v)
          const out = outputPlan(p, frame, 1200, 720)
          expect(out.cols).toBe(1200)
          expect(out.rows).toBe(720)
          const [a, b, c, d, e, f] = out.matrix
          const rad = (angle * Math.PI) / 180
          const x = h ? -42 : 42,
            y = v ? 21 : -21
          expect((a * 242 + c * 99 + e) / 3 - 200).toBeCloseTo(
            x * Math.cos(rad) - y * Math.sin(rad),
            7,
          )
          expect((b * 242 + d * 99 + f) / 3 - 120).toBeCloseTo(
            x * Math.sin(rad) + y * Math.cos(rad),
            7,
          )
        }
    },
  )
  it('retains the offset and scale of an existing source crop', () => {
    const p = picturePlane(200, 150, { l: 0.1, t: 0.25, r: 0.6, b: 1 }, 0, false, false)
    expect(p.full).toEqual({ l: -140, t: -125, r: 260, b: 75 })
    expect(outputPlan(p, p.shown, 800, 400).matrix).toEqual([2, 0, -0, 2, -80, -100])
  })
  it('quarter turns swap the available extent without changing the frame', () => {
    const p = picturePlane(400, 240, all, 90, false, false)
    expect(p.full).toEqual({ l: -120, t: -200, r: 120, b: 200 })
    expect(outputPlan(p, frame, 400, 240)).toMatchObject({ cols: 400, rows: 240 })
  })
  it.each(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Handle[])(
    'preserves a locked ratio on %s even at the boundary',
    (side) => {
      const box = fitRatio(frame, 16 / 9)
      for (const d of [-2000, -40, 0, 40, 2000]) {
        const n = dragFrame(box, frame, side, d, -d, 18, 16 / 9)
        expect(width(n) / height(n)).toBeCloseTo(16 / 9, 8)
        expect(n.l >= -200.001 && n.t >= -120.001 && n.r <= 200.001 && n.b <= 120.001).toBe(true)
      }
    },
  )
  it('limits oversized bitmaps', () => {
    const out = outputPlan(picturePlane(400, 240, all, 0, false, false), frame, 50000, 30000)
    expect(out.cols * out.rows).toBeLessThan(32010000)
  })
  it('preserves fractional DrawingML turns and clears a baked transform', () => {
    const xml =
      '<w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><pic:pic><pic:spPr><a:xfrm flipH="1"><a:off x="0" y="0"/><a:ext cx="1905000" cy="952500"/></a:xfrm></pic:spPr></pic:pic></wp:inline></w:drawing>'
    const turned = patchRunPictureXml(xml, { rotDeg: -9.3 })
    expect(picTransformOf(turned)).toEqual({ rotDeg: 350.7, flipH: true })
    expect(
      picTransformOf(patchRunPictureXml(turned, { rotDeg: 0, flipH: false, flipV: false })),
    ).toEqual({})
  })
})
