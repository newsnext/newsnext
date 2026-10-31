import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { defineConfig } from "mygo-cli"
import { generatedDirectory } from "./scripts/build-environment.ts"

const identity = appEnvironment(process.env.NEWSNEXT_DESKTOP_VERIFY !== "1")

export default defineConfig({
  name: identity.desktopName,
  slug: process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? "newsnext-dev" : "newsnext",
  identifier: identity.desktopIdentifier,
  version: "1.0.0-alpha.2",
  icon: ".generated/icon.png",
  devUrl: "http://127.0.0.1:3012",
  bindings: "../web/src/lib/mygo.gen.ts",
  buildCommand: "bun scripts/pre-build.ts",
  out: process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? "build/verification" : "build",
  resources: [`${generatedDirectory}/resources/app`, `${generatedDirectory}/resources/bin`, `${generatedDirectory}/resources/build.json`, ".generated/tray.png", ".generated/menu-icon.png", ".generated/native"],
  i18n: { dir: "locales", source: "en" },
  macos: {
    minimumSystemVersion: "14.0",
    helperEntitlements: { "bin/bun": "bun.entitlements.plist" },
  },
})
