import { css, html, WidgetElement } from "/widgets/lit.js"

export default class extends WidgetElement {
  static fill = true
  static styles = css`
    ol { display: grid; gap: var(--spacing); padding: var(--inset-panel); list-style: none; }
    li { display: flex; gap: var(--inset-panel); align-items: baseline; padding: 6px 8px; border-radius: var(--radius-popup); }
    li:hover { background: var(--muted); }
    span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    strong { font-variant-numeric: tabular-nums; font-weight: 600; }
  `

  render() {
    const rows = this.data?.observations?.rows ?? []
    return html`<ol>${rows.map(row => html`
      <li><span>${row.label}</span><strong>${row.value}</strong></li>
    `)}</ol>`
  }

  updated() {
    const empty = this.frame.status === "ready" && !this.data?.observations?.rows?.length
    this.reportStatus(empty ? "No data to display." : null)
  }
}
