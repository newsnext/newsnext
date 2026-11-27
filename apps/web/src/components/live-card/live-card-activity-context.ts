import type { Accessor } from "solid-js"
import { createContext } from "solid-js"

export const LiveCardActivityContext = createContext<Accessor<boolean>>(() => true)
