import type { Color } from "@newsnext/sdk/models"
import { isThemeColor } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"
import iconColors from "./icon-colors.json"

export class ToolbarAppearance {
  #requested?: Color
  #revision = 0
  #pending = Promise.resolve()

  update(color: unknown): Promise<void> {
    if (!isThemeColor(color))
      return Promise.reject(new Error("Invalid App icon color"))
    if (this.#requested === color)
      return this.#pending
    this.#requested = color
    const revision = ++this.#revision
    // A pending browser call must not block later color changes.
    this.#pending = Promise.all([
      this.#apply(color, revision, async (color) => {
        await browser.action.setIcon({ path: { 32: `icon/colors/${color}.png` } })
      }),
      this.#apply(color, revision, color => browser.action.setBadgeBackgroundColor({ color: iconColors[color] })),
      this.#apply(color, revision, () => browser.action.setBadgeTextColor({ color: "#ffffff" })),
    ]).then(() => {})
    return this.#pending
  }

  async #apply(color: Color, revision: number, apply: (color: Color) => Promise<void>): Promise<void> {
    try {
      await apply(color)
      // Late calls must not overwrite the latest icon or badge color.
      if (revision !== this.#revision && this.#requested)
        await this.#apply(this.#requested, this.#revision, apply)
    } catch (error) {
      if (revision === this.#revision)
        this.#requested = undefined
      throw error
    }
  }
}
