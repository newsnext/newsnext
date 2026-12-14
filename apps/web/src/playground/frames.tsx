import type { Color } from "@newsnext/shared/theme"
import type { JSX } from "@solidjs/web"
import { COLORS } from "@newsnext/shared/theme"
import { createSignal, onSettled, untrack } from "solid-js"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { I18nRuntimeContext } from "@/lib/i18n"
import { PreviewThemeContext } from "./context"
import { OpenSelect } from "./controls"
import { IslandPillFrame } from "./island-pills"
import { ArticleDialogExample } from "./live-cards"
import { DialogExample, HoverExample, MenuExample } from "./overlays"

const states: Record<string, () => JSX.Element> = {
  "dialog-empty": () => <DialogExample state="empty" />,
  "dialog-filled": () => <DialogExample state="filled" />,
  "dialog-invalid": () => <DialogExample state="invalid" />,
  "dialog-saving": () => <DialogExample state="saving" />,
  "menu-checked": () => <MenuExample state="checked" />,
  "menu-unchecked": () => <MenuExample state="unchecked" />,
  "menu-submenu": () => <MenuExample state="submenu" />,
  "hover-top": () => <HoverExample placement="top" />,
  "hover-right": () => <HoverExample placement="right" />,
  "hover-bottom": () => <HoverExample placement="bottom" />,
  "hover-left": () => <HoverExample placement="left" />,
  "select-default": () => <OpenSelect />,
  "select-inline": () => <OpenSelect inline />,
  "article-text": () => <ArticleDialogExample media={false} />,
  "article-media": () => <ArticleDialogExample media />,
  "pill-board-menu": () => <IslandPillFrame state="board" />,
  "pill-settings-menu": () => <IslandPillFrame state="settings" />,
  "pill-search": () => <IslandPillFrame state="search" />,
  "pill-header": () => <IslandPillFrame state="header" />,
  "pill-header-expanded": () => <IslandPillFrame state="header-expanded" />,
}
export function FramePage(props: { state: string }) {
  const Example = untrack(() => states[props.state])
  const [color, setColor] = createSignal<Color>("red")
  onSettled(() => {
    if (parent === window)
      return
    const source = parent.document.documentElement
    const syncTheme = () => {
      document.documentElement.className = source.className
      document.documentElement.style.colorScheme = source.style.colorScheme
      setColor(COLORS.find(color => source.classList.contains(color)) ?? "red")
    }
    syncTheme()
    const observer = new MutationObserver(syncTheme)
    observer.observe(source, { attributes: true, attributeFilter: ["class", "style"] })
    return () => observer.disconnect()
  })
  return (
    <I18nRuntimeContext value={{ locale: "en", preference: "en" }}>
      <ItemPreviewProvider>
        <PreviewThemeContext value={{ get color() {
          return color()
        } }}
        >
          {Example ? <Example /> : <p>Unknown preview state.</p>}
        </PreviewThemeContext>
      </ItemPreviewProvider>
    </I18nRuntimeContext>
  )
}
