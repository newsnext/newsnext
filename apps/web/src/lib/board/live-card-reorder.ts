export interface LiveCardLayoutItem {
  bottom: number
  id: string
  left: number
  right: number
  top: number
}
interface LiveCardReorderInput {
  items: LiveCardLayoutItem[]
  pointer: {
    x: number
    y: number
  }
  feedId: string
}
function isSameVisualRow(first: LiveCardLayoutItem, second: LiveCardLayoutItem): boolean {
  const overlap = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
  const shortestHeight = Math.min(first.bottom - first.top, second.bottom - second.top)
  return overlap > shortestHeight / 2
}
function groupVisualRows(items: LiveCardLayoutItem[]): LiveCardLayoutItem[][] {
  return items.reduce<LiveCardLayoutItem[][]>((rows, item) => {
    const currentRow = rows.at(-1)
    const rowAnchor = currentRow?.[0]
    if (!currentRow || !rowAnchor || !isSameVisualRow(rowAnchor, item)) {
      rows.push([item])
    } else {
      currentRow.push(item)
    }
    return rows
  }, [])
}
function getDistanceToRow(pointerY: number, row: LiveCardLayoutItem[]): number {
  const top = Math.min(...row.map(item => item.top))
  const bottom = Math.max(...row.map(item => item.bottom))
  if (pointerY < top)
    return top - pointerY
  if (pointerY > bottom)
    return pointerY - bottom
  return 0
}
export function getLiveCardReorderDestinationIndex(input: LiveCardReorderInput): number {
  const feedIndex = input.items.findIndex(item => item.id === input.feedId)
  if (feedIndex === -1)
    return 0
  const rows = groupVisualRows(input.items)
  const targetRow = rows.reduce<LiveCardLayoutItem[] | null>((closestRow, row) => {
    if (!closestRow)
      return row
    return getDistanceToRow(input.pointer.y, row) < getDistanceToRow(input.pointer.y, closestRow)
      ? row
      : closestRow
  }, null)
  if (!targetRow)
    return 0
  const remainingItems = input.items.filter(item => item.id !== input.feedId)
  const rowTargets = targetRow.filter(item => item.id !== input.feedId)
  if (rowTargets.length === 0) {
    return feedIndex
  }
  const itemBeforePointer = rowTargets.find(item => input.pointer.x < (item.left + item.right) / 2)
  if (itemBeforePointer) {
    return remainingItems.findIndex(item => item.id === itemBeforePointer.id)
  }
  const lastRowItem = rowTargets.at(-1)
  if (!lastRowItem)
    return feedIndex
  return remainingItems.findIndex(item => item.id === lastRowItem.id) + 1
}
export function reorderLiveCard(cardIds: string[], feedId: string, destinationIndex: number): string[] {
  if (!cardIds.includes(feedId))
    return cardIds
  const remainingCardIds = cardIds.filter(id => id !== feedId)
  remainingCardIds.splice(destinationIndex, 0, feedId)
  return remainingCardIds
}
