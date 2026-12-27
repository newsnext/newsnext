import { css, html, WidgetElement } from "/widgets/lit.js"

export default class extends WidgetElement {
  static styles = css`
    ul { list-style: none; }
    li { padding: 6px 8px; }
    a { color: inherit; text-decoration: none; }
    a:hover { text-decoration: underline; }
  `

  updated(changed) {
    if (!changed.has("frame")) return
    const empty = this.frame.status === "ready" && !this.data?.news?.items?.length
    this.reportStatus(empty ? "No matching items." : null)
  }

  render() {
    const items = this.data?.news?.items ?? []
    return html`<ul>${items.map((_, index) => html`<li>${this.previewLink("news", index)}</li>`)}</ul>`
  }
}
