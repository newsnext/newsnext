import { DEFAULT_FONT_SIZE } from "@newsnext/application/settings/persisted-settings"
import { createEffect } from "solid-js"
import { fontFamilyStyle } from "@/lib/appearance/typography"
import { fontFamily, fontSize } from "@/store/settings"

export function useTypography() {
  createEffect(() => [fontFamily(), fontSize()] as const, ([family, size]) => {
    const style = document.documentElement.style
    if (family)
      style.setProperty("--font-sans", fontFamilyStyle(family))
    else
      style.removeProperty("--font-sans")
    style.setProperty("--app-font-scale", String(size / DEFAULT_FONT_SIZE))
    return () => {
      style.removeProperty("--font-sans")
      style.removeProperty("--app-font-scale")
    }
  })
}
