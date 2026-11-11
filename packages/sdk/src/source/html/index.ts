import { processingHost } from "../processing"

/** Go DOM requests use handles owned by one parsed document. */
export interface HtmlRequest {
  op: string
  nodes: number[]
  selector?: string
  name?: string
  value?: string
  targets?: number[]
}

export interface HtmlNodeInfo {
  type: "root" | "tag" | "script" | "style" | "text" | "comment" | "directive" | "cdata"
  name?: string
  data?: string
  attribs?: Record<string, string>
  parent: number | null
  children: number[]
  next: number | null
  prev: number | null
}

export interface HtmlNode {
  readonly type: HtmlNodeInfo["type"]
  readonly name: string | undefined
  readonly data: string | undefined
  readonly attribs: Readonly<Record<string, string>> | undefined
  readonly parent: HtmlNode | null
  readonly children: HtmlNode[]
  readonly next: HtmlNode | null
  readonly prev: HtmlNode | null
}

export type HtmlInput = string | HtmlNode | HtmlSelection | readonly HtmlNode[] | null | undefined
export type HtmlFilter = string | ((this: HtmlNode, index: number, node: HtmlNode) => boolean)
export type HtmlReplacement = HtmlInput | ((this: HtmlNode, index: number, html: string) => HtmlInput)

export class HtmlValues<T> implements Iterable<T> {
  protected readonly values: T[]
  constructor(values: T[]) {
    this.values = values
  }

  get length(): number {
    return this.values.length
  }

  get(): T[]
  get(index: number): T | undefined
  get(index?: number): T[] | T | undefined {
    return index === undefined ? [...this.values] : this.values.at(index)
  }

  toArray(): T[] {
    return this.get()
  }

  [Symbol.iterator](): ArrayIterator<T> {
    return this.values[Symbol.iterator]()
  }
}

interface HtmlDocumentState {
  node: (id: number) => HtmlNode
  id: (node: HtmlNode) => number
  input: (input: HtmlInput) => number[]
}

/** Chain operations and callbacks stay in JavaScript; DOM work runs in Go. */
export class HtmlSelection extends HtmlValues<HtmlNode> {
  [index: number]: HtmlNode
  private readonly state: HtmlDocumentState
  private readonly handles: number[]
  private readonly previous?: HtmlSelection
  constructor(state: HtmlDocumentState, handles: number[], previous?: HtmlSelection) {
    super(handles.map(state.node))
    this.state = state
    this.handles = handles
    this.previous = previous
    this.values.forEach((node, index) => {
      this[index] = node
    })
  }

  private request(op: string, extra: Partial<HtmlRequest> = {}): unknown {
    return processingHost().htmlDom({ op, nodes: this.handles, ...extra })
  }

  private select(op: string, selector?: string): HtmlSelection {
    return new HtmlSelection(this.state, this.request(op, { selector }) as number[], this)
  }

  private subset(handles: number[]): HtmlSelection {
    return new HtmlSelection(this.state, handles, this)
  }

  find(selector: string): HtmlSelection {
    return this.select("find", selector)
  }

  filter(filter: HtmlFilter): HtmlSelection {
    return typeof filter === "string" ? this.select("filter", filter) : this.subset(this.handles.filter((id, index) => filter.call(this.state.node(id), index, this.state.node(id))))
  }

  not(filter: HtmlFilter): HtmlSelection {
    const excluded = new Set(this.filter(filter).handles)
    return this.subset(this.handles.filter(id => !excluded.has(id)))
  }

  is(filter: HtmlFilter): boolean {
    const selected = this.filter(filter)
    return selected.length !== 0
  }

  has(selector: string): HtmlSelection {
    return this.filter((_, node) => new HtmlSelection(this.state, [this.state.id(node)]).find(selector).length > 0)
  }

  parent(selector?: string): HtmlSelection {
    return this.select("parent", selector)
  }

  parents(selector?: string): HtmlSelection {
    return this.select("parents", selector)
  }

  closest(selector: string): HtmlSelection {
    return this.select("closest", selector)
  }

  children(selector?: string): HtmlSelection {
    return this.select("children", selector)
  }

  contents(): HtmlSelection {
    return this.select("contents")
  }

  next(selector?: string): HtmlSelection {
    return this.select("next", selector)
  }

  prev(selector?: string): HtmlSelection {
    return this.select("prev", selector)
  }

  siblings(selector?: string): HtmlSelection {
    return this.select("siblings", selector)
  }

  first(): HtmlSelection {
    return this.eq(0)
  }

  last(): HtmlSelection {
    return this.eq(-1)
  }

  eq(index: number): HtmlSelection {
    const id = this.handles.at(index)
    return this.subset(id === undefined ? [] : [id])
  }

  slice(start?: number, end?: number): HtmlSelection {
    return this.subset(this.handles.slice(start, end))
  }

  end(): HtmlSelection {
    return this.previous ?? this.subset([])
  }

  add(input: HtmlInput): HtmlSelection {
    return this.subset(this.request("unique", { targets: this.state.input(input) }) as number[])
  }

  addBack(selector?: string): HtmlSelection {
    return this.add(selector ? this.previous?.filter(selector) : this.previous)
  }

  each(callback: (this: HtmlNode, index: number, node: HtmlNode) => unknown): this {
    for (const [index, node] of this.values.entries()) {
      if (callback.call(node, index, node) === false) break
    }
    return this
  }

  map<T>(callback: (this: HtmlNode, index: number, node: HtmlNode) => T | T[] | null | undefined): HtmlValues<T> {
    return new HtmlValues(this.values.flatMap((node, index) => {
      const value = callback.call(node, index, node)
      return value == null ? [] : Array.isArray(value) ? value : [value]
    }))
  }

  clone(): HtmlSelection {
    return this.select("clone")
  }

  remove(): this {
    this.request("remove")
    return this
  }

  empty(): this {
    this.request("empty")
    return this
  }

  text(): string
  text(value: string): this
  text(value?: string): string | this {
    if (value === undefined) return this.request("text") as string
    this.request("setText", { value: String(value) })
    return this
  }

  html(): string | null
  html(value: string): this
  html(value?: string): string | null | this {
    if (value === undefined) return this.request("html") as string | null
    this.request("setHtml", { value })
    return this
  }

  attr(name: string): string | undefined
  attr(name: string, value: string | null): this
  attr(values: Record<string, string | null>): this
  attr(name: string | Record<string, string | null>, value?: string | null): string | undefined | this {
    if (typeof name !== "string") {
      for (const [key, entry] of Object.entries(name)) this.attr(key, entry)
      return this
    }
    if (value === undefined) return this.request("attr", { name }) as string | undefined ?? undefined
    this.request(value === null ? "removeAttr" : "setAttr", { name, value: value ?? undefined })
    return this
  }

  removeAttr(name: string): this {
    for (const key of name.split(/\s+/).filter(Boolean)) this.request("removeAttr", { name: key })
    return this
  }

  private insert(op: string, input: HtmlReplacement): this {
    if (typeof input === "function") {
      this.each((index, node) => {
        new HtmlSelection(this.state, [this.state.id(node)]).insert(op, input.call(node, index, this.eq(index).html() ?? ""))
      })
    } else {
      this.request(op, { targets: typeof input === "string" ? undefined : this.state.input(input), value: typeof input === "string" ? input : undefined })
    }
    return this
  }

  append(input: HtmlReplacement): this {
    return this.insert("append", input)
  }

  prepend(input: HtmlReplacement): this {
    return this.insert("prepend", input)
  }

  before(input: HtmlReplacement): this {
    return this.insert("before", input)
  }

  after(input: HtmlReplacement): this {
    return this.insert("after", input)
  }

  replaceWith(input: HtmlInput | ((this: HtmlNode, index: number, node: HtmlNode) => HtmlInput)): this {
    if (typeof input === "function") {
      return this.each((index, node) => {
        new HtmlSelection(this.state, [this.state.id(node)]).insert("replaceWith", input.call(node, index, node))
      })
    }
    return this.insert("replaceWith", input)
  }
}

export interface HtmlDocument {
  (input?: HtmlInput, context?: HtmlInput): HtmlSelection
  root: () => HtmlSelection
  html: (input?: HtmlInput) => string
  text: (input?: HtmlInput) => string
  contains: (container: HtmlNode, contained: HtmlNode) => boolean
}

/** Parses HTML through the execution-local Go host. */
export function parseHtml(html: string): HtmlDocument {
  const root = processingHost().htmlDom({ op: "parse", nodes: [], value: html }) as number
  const nodes = new Map<number, HtmlNode>()
  const ids = new WeakMap<HtmlNode, number>()
  const state: HtmlDocumentState = { node, id, input }
  function id(value: HtmlNode): number {
    const handle = ids.get(value)
    if (handle === undefined) throw new TypeError("HTML node belongs to a different document")
    return handle
  }
  function node(handle: number): HtmlNode {
    const cached = nodes.get(handle)
    if (cached) return cached
    const result = {} as HtmlNode
    for (const key of ["type", "name", "data", "attribs", "parent", "children", "next", "prev"] as const) {
      Object.defineProperty(result, key, { enumerable: true, get() {
        const info = processingHost().htmlDom({ op: "inspect", nodes: [handle] }) as HtmlNodeInfo
        if (key === "children") return info.children.map(node)
        if (key === "parent" || key === "next" || key === "prev") return info[key] == null ? null : node(info[key])
        return info[key]
      } })
    }
    nodes.set(handle, result)
    ids.set(result, handle)
    return result
  }
  function input(value: HtmlInput): number[] {
    if (value == null) return []
    if (typeof value === "string") return value.trimStart().startsWith("<") ? processingHost().htmlDom({ op: "create", nodes: [], value }) as number[] : processingHost().htmlDom({ op: "find", nodes: [root], selector: value }) as number[]
    if (value instanceof HtmlSelection) return value.toArray().map(id)
    return Array.isArray(value) ? value.map(id) : [id(value as HtmlNode)]
  }
  const document: HtmlDocument = Object.assign((value?: HtmlInput, context?: HtmlInput) => context === undefined || typeof value !== "string" ? new HtmlSelection(state, input(value)) : new HtmlSelection(state, input(context)).find(value), {
    root: () => new HtmlSelection(state, [root]),
    html: (value?: HtmlInput) => processingHost().htmlDom({ op: value === undefined ? "html" : "outerHtml", nodes: value === undefined ? [root] : input(value) }) as string,
    text: (value?: HtmlInput) => processingHost().htmlDom({ op: "text", nodes: value === undefined ? [root] : input(value) }) as string,
    contains: (container: HtmlNode, contained: HtmlNode) => processingHost().htmlDom({ op: "contains", nodes: [id(container)], targets: [id(contained)] }) as boolean,
  })
  return document
}
