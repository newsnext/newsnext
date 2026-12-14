import type { ComponentProps } from "@solidjs/web"
import { omit } from "solid-js"

export function LucideChevronDown(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m6 9l6 6l6-6" /></svg>
}
export function LucideChevronLeft(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m15 18l-6-6l6-6" /></svg>
}
export function LucideChevronRight(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m9 18l6-6l-6-6" /></svg>
}
export function LucideChevronUp(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="m18 15l-6-6l-6 6" /></svg>
}
export function LucideExternalLink(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 3h6v6m-11 5L21 3m-3 10v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
}
export function PhMagnifyingGlassIcon(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="currentColor" d="m229.66 218.34l-50.07-50.06a88.11 88.11 0 1 0-11.31 11.31l50.06 50.07a8 8 0 0 0 11.32-11.32M40 112a72 72 0 1 1 72 72a72.08 72.08 0 0 1-72-72" /></svg>
}
export function PhCheckIcon(props: ComponentProps<"svg"> & {
  size?: number | string
  weight?: string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" {...omit(props, "size", "weight")}><path fill="currentColor" d="m229.66 77.66l-128 128a8 8 0 0 1-11.32 0l-56-56a8 8 0 0 1 11.32-11.32L96 188.69L218.34 66.34a8 8 0 0 1 11.32 11.32" /></svg>
}
export function PhGithubLogo(props: ComponentProps<"svg"> & {
  size?: number | string
}) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={props.size ?? "1em"} height={props.size ?? "1em"} viewBox="0 0 256 256" fill="currentColor" {...omit(props, "size")}><path fill="currentColor" d="M208.31 75.68A59.78 59.78 0 0 0 202.93 28a8 8 0 0 0-6.93-4a59.75 59.75 0 0 0-48 24h-24a59.75 59.75 0 0 0-48-24a8 8 0 0 0-6.93 4a59.78 59.78 0 0 0-5.38 47.68A58.14 58.14 0 0 0 56 104v8a56.06 56.06 0 0 0 48.44 55.47A39.8 39.8 0 0 0 96 192v8H72a24 24 0 0 1-24-24a40 40 0 0 0-40-40a8 8 0 0 0 0 16a24 24 0 0 1 24 24a40 40 0 0 0 40 40h24v16a8 8 0 0 0 16 0v-40a24 24 0 0 1 48 0v40a8 8 0 0 0 16 0v-40a39.8 39.8 0 0 0-8.44-24.53A56.06 56.06 0 0 0 216 112v-8a58.14 58.14 0 0 0-7.69-28.32M200 112a40 40 0 0 1-40 40h-48a40 40 0 0 1-40-40v-8a41.74 41.74 0 0 1 6.9-22.48a8 8 0 0 0 1.1-7.69a43.8 43.8 0 0 1 .79-33.58a43.88 43.88 0 0 1 32.32 20.06a8 8 0 0 0 6.71 3.69h32.35a8 8 0 0 0 6.74-3.69a43.87 43.87 0 0 1 32.32-20.06a43.8 43.8 0 0 1 .77 33.58a8.09 8.09 0 0 0 1 7.65a41.7 41.7 0 0 1 7 22.52Z" /></svg>
}
