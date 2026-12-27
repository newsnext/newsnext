import { css, html, WidgetElement } from "/widgets/lit.js"

export default class extends WidgetElement {
  static properties = { now: { state: true } }
  static styles = css`
    time { display: block; font-size: 2rem; font-variant-numeric: tabular-nums; }
  `

  willUpdate(changed) {
    if (changed.has("active")) this.now = new Date()
  }

  updated(changed) {
    if (!changed.has("active")) return
    clearInterval(this.timer)
    if (this.active) this.timer = setInterval(() => {
      this.now = new Date()
    }, 1000)
  }

  disconnectedCallback() {
    clearInterval(this.timer)
    super.disconnectedCallback()
  }

  render() {
    const { now } = this
    return html`<time datetime=${now.toISOString()}>${now.toLocaleTimeString()}</time>`
  }
}
