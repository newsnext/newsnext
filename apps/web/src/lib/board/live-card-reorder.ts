export interface LiveCardLayoutItem {
  bottom: number
  id: string
  left: number
  right: number
  top: number
}
interface CardRow {
  anchor: LiveCardLayoutItem
  top: number
  bottom: number
  start: number
  centers: number[]
}
function isSameVisualRow(first: LiveCardLayoutItem, second: LiveCardLayoutItem): boolean {
  const overlap = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
  const shortestHeight = Math.min(first.bottom - first.top, second.bottom - second.top)
  return overlap > shortestHeight / 2
}
// Measure once per drag. The source still defines its row, but occupies no
// position in the list of insertion anchors.
export function createLiveCardHitTest(items: LiveCardLayoutItem[], itemId: string) {
  const rows: CardRow[] = []
  let index = 0
  for (const item of items) {
    let row = rows.at(-1)
    if (!row || !isSameVisualRow(row.anchor, item)) {
      row = { anchor: item, top: item.top, bottom: item.bottom, start: index, centers: [] }
      rows.push(row)
    }
    row.top = Math.min(row.top, item.top)
    row.bottom = Math.max(row.bottom, item.bottom)
    if (item.id !== itemId) {
      row.centers.push((item.left + item.right) / 2)
      index++
    }
  }
  return ({ x, y }: { x: number, y: number }) => {
    let nearest: CardRow | undefined
    let distance = Infinity
    for (const row of rows) {
      const gap = Math.max(0, row.top - y, y - row.bottom)
      if (gap < distance) {
        distance = gap
        nearest = row
      }
    }
    if (!nearest) return
    const offset = nearest.centers.findIndex(center => x < center)
    return nearest.start + (offset < 0 ? nearest.centers.length : offset)
  }
}
