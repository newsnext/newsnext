import process from "node:process"
import { desktopDevelopmentUrl } from "../src/bun/navigation.ts"

export const production = process.env.NEWSNEXT_DESKTOP_PRODUCTION === "1"
export const developmentUrl = desktopDevelopmentUrl(process.env.NEWSNEXT_DEV_WEB_URL, production)

// Packaged builds must not replace the resources watched by a running development App.
export const generatedDirectory = production
  ? ".generated/production"
  : process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? ".generated/verification" : ".generated"
