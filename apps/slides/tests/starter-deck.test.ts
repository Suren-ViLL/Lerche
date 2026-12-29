import { expect, it } from 'vitest'
import { openPptx, starterDeck, starterGallery } from '@lerche/pptx-engine'
it('opens all four native starter decks with a full set of editable pages', async () => {
  expect(starterGallery()).toHaveLength(4)
  expect(await starterDeck('../file.pptx')).toBeNull()
  for (const item of starterGallery()) {
    expect(item.thumbnail).toMatch(/^data:image/)
    const bytes = await starterDeck(item.name)
    const { deck } = await openPptx(bytes!)
    expect(deck.slides).toHaveLength(7)
    expect(deck.slides[2]!.originalXml).toContain('<c:chart')
    for (const slide of deck.slides) expect(slide.elements.length).toBeGreaterThan(5)
  }
})
