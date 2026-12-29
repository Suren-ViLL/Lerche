type Box = { left: number; top: number; width: number; height: number }

export function editorBounds(
  box: Box,
  page: { width: number; height: number },
  neighbours: Box[],
  desiredWidth: number,
  leading: number,
  font: number,
) {
  let top = Math.max(0, box.top - Math.max(0, leading - font) / 2)
  let right = Math.min(page.width, box.left + desiredWidth)
  for (const b of neighbours) {
    if (
      b.left >= box.left + box.width - 0.5 &&
      b.left > box.left &&
      b.top < box.top + box.height &&
      b.top + b.height > box.top
    ) {
      right = Math.min(right, b.left - 1)
    }
  }
  // Leading can push the editor up into the preceding line.
  for (const b of neighbours) {
    const edge = b.top + b.height
    if (edge > top && edge <= box.top && b.left < right && b.left + b.width > box.left) top = edge
  }
  // Check the final width, including any newly typed text.
  let bottom = page.height
  for (const b of neighbours) {
    if (
      b.top >= box.top + box.height - 0.5 &&
      b.top > box.top &&
      b.left < right &&
      b.left + b.width > box.left
    ) {
      bottom = Math.min(bottom, b.top - 1)
    }
  }
  const space = Math.max(1, bottom - top)
  // Avoid showing a clipped half-line when the caret scrolls to the bottom.
  const fullRows = leading > 0 ? Math.floor(space / leading) : 0
  return {
    top,
    width: Math.max(1, right - box.left),
    maxHeight: fullRows ? fullRows * leading : space,
  }
}
