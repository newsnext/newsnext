import type { JSX } from "@solidjs/web"
import type { VirtualItem, VirtualizerOptions } from "@tanstack/virtual-core"
import type { Accessor } from "solid-js"
import { elementScroll, measureElement, observeElementOffset, observeElementRect, Virtualizer } from "@tanstack/virtual-core"
import { createEffect, createMemo, createSignal, For, onSettled, untrack } from "solid-js"
import { cn } from "../lib/utils"

export interface VirtualListProps<T> {
  items: T[]
  scrollElement: HTMLElement | null
  estimateSize?: number
  flowRows?: boolean
  getItemKey?: (item: T, index: number) => VirtualItem["key"]
  preserveScrollPosition?: boolean
  class?: string
  itemClassName?: string
  renderItem: (item: Accessor<T>, index: Accessor<number>) => JSX.Element
}
interface Entry<T> {
  item: T
  index: number
}

function VirtualRow<T>(props: {
  row: VirtualItem
  list: VirtualListProps<T>
  virtualizer: Virtualizer<HTMLElement, Element>
  entries: Accessor<Map<VirtualItem["key"], Entry<T>>>
}) {
  let element: HTMLDivElement | undefined
  const virtualizer = untrack(() => props.virtualizer)
  const entry = createMemo<Entry<T> | undefined>(previous => props.entries().get(props.row.key) ?? previous)
  const item = createMemo(() => entry()!.item)
  const index = createMemo(() => entry()!.index)
  onSettled(() => {
    if (element)
      virtualizer.measureElement(element)
    return () => virtualizer.measureElement(null)
  })
  return (
    <div
      ref={(node) => {
        element = node
      }}
      data-index={index()}
      class={cn(props.list.flowRows ? "relative flow-root w-full" : "absolute top-0 left-0 w-full", props.list.itemClassName)}
      style={{ transform: props.list.flowRows ? undefined : `translateY(${props.row.start}px)` }}
    >
      {props.list.renderItem(item, index)}
    </div>
  )
}
export function VirtualList<T>(props: VirtualListProps<T>) {
  const [rows, setRows] = createSignal<VirtualItem[]>([])
  const [height, setHeight] = createSignal(0)
  const options = (): VirtualizerOptions<HTMLElement, Element> => {
    const element = props.scrollElement
    const estimateSize = props.estimateSize ?? 50
    const keys = props.items.map((item, index) => props.getItemKey?.(item, index) ?? index)
    return {
      count: keys.length,
      getScrollElement: () => element,
      estimateSize: () => estimateSize,
      getItemKey: index => keys[index] ?? index,
      anchorTo: props.preserveScrollPosition ? "end" : "start",
      overscan: 5,
      scrollToFn: elementScroll,
      observeElementRect,
      observeElementOffset,
      measureElement: props.flowRows
        ? (element, entry, instance) => {
            if (entry || !instance.targetWindow?.ResizeObserver)
              return measureElement(element, entry, instance)
            // Register rows immediately and let ResizeObserver supply their measured sizes.
            const index = instance.indexFromElement(element)
            return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? instance.options.estimateSize(index)
          }
        : measureElement,
      // Resize notifications can update row positions and the list height.
      // Apply them on a frame boundary instead of feeding WebKit's resize loop.
      useAnimationFrameWithResizeObserver: true,
      onChange: (instance) => {
        setRows(instance.getVirtualItems())
        setHeight(instance.getTotalSize())
      },
    }
  }
  const entries = createMemo(() => new Map<VirtualItem["key"], Entry<T>>(props.items.map((item, index) => [props.getItemKey?.(item, index) ?? index, { item, index }])))
  const visibleRows = createMemo(() => rows().filter(row => entries().has(row.key)))
  const virtualizer = new Virtualizer<HTMLElement, Element>(untrack(options))
  createEffect(options, (next) => {
    virtualizer.setOptions(next)
    virtualizer._willUpdate()
    setRows(virtualizer.getVirtualItems())
    setHeight(virtualizer.getTotalSize())
  })
  onSettled(() => virtualizer._didMount())
  const renderRows = () => (
    <For each={visibleRows()} keyed={row => row.key}>
      {row => <VirtualRow row={row()} list={props} entries={entries} virtualizer={virtualizer} />}
    </For>
  )
  return (
    <div class={cn("relative w-full", props.class)} style={{ height: `${height()}px` }}>
      {props.flowRows
        ? (
            // The default virtual range is contiguous. Its rows can use their
            // natural heights before the observer corrects the virtual offsets.
            <div class="absolute top-0 left-0 w-full" style={{ transform: `translateY(${visibleRows()[0]?.start ?? 0}px)` }}>
              {renderRows()}
            </div>
          )
        : renderRows()}
    </div>
  )
}
