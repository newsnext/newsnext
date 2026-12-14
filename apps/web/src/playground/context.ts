import type { Color } from "@newsnext/shared/theme"
import { createContext } from "solid-js"

export const PreviewThemeContext = createContext<{ readonly color: Color }>({ color: "red" })
