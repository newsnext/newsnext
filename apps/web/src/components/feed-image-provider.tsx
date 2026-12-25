import type { ParentProps } from "solid-js"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { useContext } from "solid-js"

export function FeedImageProvider(props: ParentProps<{ feedId?: string, browserConnectionId?: string, active?: boolean }>) {
  const parent = useContext(ImageRequestContext)
  return (
    <ImageRequestContext value={{ get feedId() {
      return props.feedId ?? parent.feedId
    }, get browserConnectionId() {
      return props.browserConnectionId ?? parent.browserConnectionId
    }, get revision() {
      return parent.revision
    }, get active() {
      return props.active !== false && parent.active !== false
    } }}
    >
      {props.children}
    </ImageRequestContext>
  )
}
