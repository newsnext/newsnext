import { State } from "./section"

export function StateFrame(props: { state: string, title: string, height?: number }) {
  return <State title={props.title} flush><iframe title={props.title} src={`/playground.html?state=${encodeURIComponent(props.state)}`} class="block w-full border-0 bg-transparent" style={{ height: `${props.height ?? 360}px` }} /></State>
}
