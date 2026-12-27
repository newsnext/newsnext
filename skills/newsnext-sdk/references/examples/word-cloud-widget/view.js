import { html, WidgetElement } from "/widgets/lit.js"
import "/widgets/word-cloud.js"

export default class extends WidgetElement {
  static fill = true

  render() {
    return html`<nn-word-cloud .rows=${this.data?.cloud?.rows ?? []}
      caption="Topics" label-header="Topic" value-header="Mentions"></nn-word-cloud>`
  }

  updated() {
    const empty = this.frame.status === "ready" && !this.data?.cloud?.rows?.length
    this.reportStatus(empty ? "No topics in the selected cards." : null)
  }
}
