// Include this file in jsconfig.json or reference it from a Widget with a triple-slash path.
declare module "*/widgets/lit.js" {
  export interface WidgetFrame<Data = unknown, Params = Record<string, unknown>> {
    widgetId: string
    /** Omitted in unsaved previews. */
    liveWidgetId?: string
    /** Grid units. The top-level dimensions are measured in pixels. */
    layout: { width: number, height: number }
    width: number
    height: number
    active: boolean
    status: "ready" | "loading" | "error"
    stale: boolean
    data?: Data
    params: Params
    refreshedAt?: number
    error?: string
    refreshed?: boolean
    refreshError?: "WIDGET_REFRESH_FAILED"
    blockedCount?: number
    on?: Record<string, unknown>
  }

  export interface ReactiveController {
    hostConnected?: () => void
    hostDisconnected?: () => void
    hostUpdate?: () => void
    hostUpdated?: () => void
  }

  export class LitElement extends HTMLElement {
    readonly updateComplete: Promise<boolean>
    readonly renderRoot: HTMLElement | ShadowRoot
    readonly hasUpdated: boolean
    requestUpdate(): void
    addController(controller: ReactiveController): void
    removeController(controller: ReactiveController): void
    connectedCallback(): void
    disconnectedCallback(): void
    willUpdate(changed: Map<PropertyKey, unknown>): void
    firstUpdated(changed: Map<PropertyKey, unknown>): void
    updated(changed: Map<PropertyKey, unknown>): void
    render(): unknown
  }

  export class WidgetElement<Data = any, Params = Record<string, unknown>> extends LitElement {
    static fill: boolean
    readonly frame: WidgetFrame<Data, Params>
    readonly data: Data | undefined
    readonly params: Params
    readonly theme: string
    readonly active: boolean
    reportStatus(message: string | null): void
    /** Pass a NewsItem or its original history entry from this.data. */
    previewLink(item: PreviewItem | { value: PreviewItem }, label?: string | TemplateResult): TemplateResult
  }

  export interface PreviewItem {
    url: string
    title: string | readonly (string | { name: string })[]
  }

  export interface TemplateResult {
    readonly strings: TemplateStringsArray
    readonly values: readonly unknown[]
  }

  export function html(strings: TemplateStringsArray, ...values: unknown[]): TemplateResult
  export const svg: typeof html
  export function css(strings: TemplateStringsArray, ...values: unknown[]): { readonly cssText: string }
  export const nothing: unique symbol
  export function repeat<T>(items: Iterable<T>, key: (item: T, index: number) => unknown, template: (item: T, index: number) => unknown): unknown
  export function guard(dependencies: unknown, render: () => unknown): unknown

  export const widget: {
    refresh: () => Promise<void>
    actions: { execute: <T = unknown>(name: string, input?: unknown) => Promise<T> }
    storage: {
      get: <T = unknown>(key: string) => Promise<T | null>
      set: (key: string, value: unknown) => Promise<void>
      delete: (key: string) => Promise<void>
    }
  }
}

declare module "*/widgets/state.js" {
  /** Per-placement preference. Changes are local in previews. */
  export function persisted<T>(host: import("/widgets/lit.js").WidgetElement, key: string, initial: T, accept?: (value: unknown) => boolean): { value: T }
}

declare module "*/widgets/ui.js" {}

declare module "*/widgets/word-cloud.js" {
  import { LitElement } from "*/widgets/lit.js"

  export class WordCloud extends LitElement {
    /** Replace the array to update the cloud. Values must be finite and non-negative. */
    rows: ReadonlyArray<{ label: string | number, value: number }>
    caption: string
    labelHeader: string
    valueHeader: string
  }
}

declare module "*/widgets/line-chart.js" {
  import { LitElement } from "*/widgets/lit.js"

  export interface LinePoint {
    x: number
    y: number | null
  }
  export class LineChart extends LitElement {
    /** Points in ascending x order. A null y creates a gap. */
    points: readonly LinePoint[]
    curve: "linear" | "step"
    reverseY: boolean
    formatX: (value: number) => string
    formatY: (value: number) => string
    endLabel?: string
    label?: string
  }
}

interface HTMLElementEventMap {
  /** Storage keys changed on this Widget placement. */
  storagechange: CustomEvent<string[]>
}

interface HTMLElementTagNameMap {
  "nn-line-chart": import("/widgets/line-chart.js").LineChart
  "nn-word-cloud": import("/widgets/word-cloud.js").WordCloud
  "nn-button": HTMLElement & { label: string, disabled: boolean }
  "nn-input": HTMLElementTagNameMap["nn-button"] & { value: string, placeholder: string }
  "nn-slider": HTMLElementTagNameMap["nn-button"] & { value: number, min: number, max: number, step: number }
  "nn-stepper": HTMLElementTagNameMap["nn-button"] & { value: number, min: number, max: number, prefix: string, decrease: string, increase: string }
  "nn-segmented": HTMLElementTagNameMap["nn-button"] & { value: string | number, options: Array<string | number | { label: string, value: string | number }> }
  "nn-metric": HTMLElement & { label: string, value: string | number }
}
