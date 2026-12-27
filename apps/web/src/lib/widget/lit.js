import { adoptStyles, LitElement } from "lit"
import { FrameController } from "./frame-controller.js"
import { previewLink } from "./link-previews.js"

export { css, html, LitElement, nothing, svg } from "lit"
export { guard } from "lit/directives/guard.js"
export { repeat } from "lit/directives/repeat.js"
export { widget } from "./instance.js"

/** One root per sandbox. The iframe already isolates its document and theme. */
export class WidgetElement extends LitElement {
  static properties = {
    frame: { state: true },
    active: { state: true },
    theme: { state: true },
  }

  static fill = false

  #controller = new FrameController(this)

  createRenderRoot() {
    const styles = this.constructor.elementStyles
    if (styles.length) adoptStyles(this.ownerDocument, [...this.ownerDocument.adoptedStyleSheets, ...styles])
    return this
  }

  shouldUpdate(changed) {
    // Deliver the hidden transition once so timers can pause.
    return !!this.frame && (this.active || changed.has("active"))
  }

  // Lit controllers have no error hook. Catch the full synchronous update,
  // including renders triggered by local state, timers and theme changes.
  performUpdate() {
    try {
      super.performUpdate()
    } catch (error) {
      this.#controller.reportError(error)
    }
  }

  reportStatus(message) {
    this.#controller.reportStatus(message)
  }

  get data() {
    return this.frame?.data
  }

  get params() {
    return this.frame?.params
  }

  previewLink(query, index, label) {
    return previewLink(query, index, this.data?.[query]?.items?.[index], label)
  }
}
