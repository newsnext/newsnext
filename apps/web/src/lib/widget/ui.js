import { css, html, LitElement, nothing } from "./lit.js"

const base = css`
  :host { display: inline-flex; align-items: center; font-size: 12px; color: var(--foreground); }
  button, input { color: inherit; font: inherit; border: 0; background: transparent; min-width: 0; }
  button { padding: 3px 9px; border-radius: 999px; white-space: nowrap; }
  button:enabled:hover { background: var(--hover); }
  button:disabled, input:disabled { opacity: .45; }
  :focus-visible { outline: 2px solid var(--line); outline-offset: 2px; }
`
const track = css`
  :host { background: var(--track); border-radius: 999px; padding: 2px; gap: 2px; }
`

class Control extends LitElement {
  static properties = { disabled: { type: Boolean }, label: {} }
  static styles = [base, track]

  change(value) {
    if (this.disabled || Object.is(value, this.value)) return
    this.value = value
    this.dispatchEvent(new Event("change", { bubbles: true, composed: true }))
  }
}

class Segmented extends Control {
  static properties = { options: { attribute: false }, value: {} }
  static styles = [super.styles, css`
    [role=group] { display: flex; gap: 2px; }
    button[aria-pressed=true] { background: var(--muted); font-weight: 600; }
    button[aria-pressed=false] { color: var(--muted-foreground); }
  `]

  render() {
    return html`<div role="group" aria-label=${this.label}>
      ${this.options?.map((option) => {
        const { value, label } = typeof option === "object" ? option : { value: option, label: option }
        return html`<button type="button" title=${value} ?disabled=${this.disabled}
          aria-pressed=${String(value === this.value)} @click=${() => this.change(value)}>${label}</button>`
      })}
    </div>`
  }
}

class Stepper extends Control {
  static properties = {
    min: { type: Number },
    max: { type: Number },
    value: { type: Number },
    prefix: {},
    decrease: {},
    increase: {},
  }

  constructor() {
    super()
    this.min = 0
    this.max = 100
    this.value = 0
  }

  static styles = [super.styles, css`
    button { width: 24px; height: 22px; padding: 0; font-size: 14px; }
    output { text-align: center; min-width: 3em; font-variant-numeric: tabular-nums; }
  `]

  render() {
    return html`
      <button type="button" aria-label=${this.decrease ?? `− ${this.label}`}
        ?disabled=${this.disabled || this.value <= this.min} @click=${() => this.change(Math.max(this.min, this.value - 1))}>−</button>
      <output aria-label=${this.label}>${this.prefix}${this.value}</output>
      <button type="button" aria-label=${this.increase ?? `+ ${this.label}`}
        ?disabled=${this.disabled || this.value >= this.max} @click=${() => this.change(Math.min(this.max, this.value + 1))}>+</button>
    `
  }
}

class Field extends Control {
  static properties = { value: {}, placeholder: {} }
  static styles = [base, css`
    :host { min-width: 0; }
    input { width: 100%; margin: 0; box-sizing: border-box; accent-color: var(--accent); }
    input[type=text] { padding: 6px 8px; border-radius: var(--radius-popup); background: var(--track); }
  `]

  input(event) {
    const field = event.currentTarget
    this.value = field.type === "range" ? field.valueAsNumber : field.value
  }

  commit() {
    this.dispatchEvent(new Event("change", { bubbles: true, composed: true }))
  }

  render() {
    return html`<input type="text" .value=${this.value ?? ""} aria-label=${this.label}
      placeholder=${this.placeholder ?? ""} ?disabled=${this.disabled} @input=${this.input} @change=${this.commit}>`
  }
}

class Slider extends Field {
  static properties = { min: { type: Number }, max: { type: Number }, step: { type: Number }, value: { type: Number } }

  render() {
    return html`<input type="range" min=${this.min ?? 0} max=${this.max ?? 100} step=${this.step ?? 1}
      .value=${String(this.value ?? this.min ?? 0)} aria-label=${this.label} ?disabled=${this.disabled}
      @input=${this.input} @change=${this.commit}>`
  }
}

class Button extends Control {
  render() {
    return html`<button type="button" aria-label=${this.label ?? nothing} ?disabled=${this.disabled}><slot></slot></button>`
  }
}

class Metric extends LitElement {
  static properties = { label: {}, value: {} }
  static styles = css`
    :host { display: grid; gap: var(--spacing); color: var(--muted-foreground); font-size: 12px; }
    strong { color: var(--foreground); font-size: 1.5rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  `

  render() {
    return html`<span>${this.label}</span><strong>${this.value}</strong>`
  }
}

customElements.define("nn-button", Button)
customElements.define("nn-input", Field)
customElements.define("nn-slider", Slider)
customElements.define("nn-stepper", Stepper)
customElements.define("nn-segmented", Segmented)
customElements.define("nn-metric", Metric)
