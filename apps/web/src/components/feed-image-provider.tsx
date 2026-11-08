import type { ParentProps } from "solid-js"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { useContext } from "solid-js"

export function FeedImageProvider(props: ParentProps<{ feedId: string }>) {
  const parent = useContext(ImageRequestContext)
  return (
    <ImageRequestContext value={{ get feedId() {
      return props.feedId
    }, get revision() {
      return parent.revision
    } }}
    >
      {props.children}
    </ImageRequestContext>
  )
}
