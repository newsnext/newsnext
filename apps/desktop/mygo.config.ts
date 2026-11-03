import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { defineConfig } from "mygo-cli"
import packageJson from "./package.json" with { type: "json" }
import { generatedDirectory, production } from "./scripts/build-environment.ts"
import { desktopUpdates } from "./scripts/updates.ts"

const identity = appEnvironment(process.env.NEWSNEXT_DESKTOP_VERIFY !== "1")

export default defineConfig({
  main: "./src",
  name: identity.desktopName,
  slug: process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? "newsnext-dev" : "newsnext",
  identifier: identity.desktopIdentifier,
  version: packageJson.version,
  urlSchemes: [appEnvironment(production).deepLinkScheme],
  updates: desktopUpdates(production && process.env.NEWSNEXT_DESKTOP_VERIFY !== "1", process.env.NEWSNEXT_UPDATE_PUBLIC_KEY),
  icon: ".generated/icon.png",
  devUrl: "http://127.0.0.1:3012",
  bindings: "../web/src/lib/mygo.gen.ts",
  buildCommand: "bun scripts/pre-build.ts",
  out: process.env.NEWSNEXT_DESKTOP_VERIFY === "1" ? "build/verification" : "build",
  resources: [`${generatedDirectory}/resources/app`, `${generatedDirectory}/resources/bin`, `${generatedDirectory}/resources/build.json`, ".generated/tray.png", ".generated/native"],
  i18n: { dir: "src/locales", source: "en" },
  macos: {
    minimumSystemVersion: "14.0",
    signingIdentity: process.env.NEWSNEXT_MACOS_SIGNING_IDENTITY,
    notarize: process.env.NEWSNEXT_MACOS_NOTARY_PROFILE ? { keychainProfile: process.env.NEWSNEXT_MACOS_NOTARY_PROFILE } : undefined,
    helperEntitlements: { "bin/bun": "bun.entitlements.plist" },
  },
})
