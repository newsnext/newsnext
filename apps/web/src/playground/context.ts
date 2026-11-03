import type { Color } from "@newsnext/shared/types"
import { createContext } from "solid-js"

export const PreviewThemeContext = createContext<{ readonly color: Color }>({ color: "red" })
