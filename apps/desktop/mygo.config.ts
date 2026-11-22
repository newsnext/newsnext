import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { defineConfig } from "mygo-cli"
import packageJson from "./package.json" with { type: "json" }
import { generatedDirectory, packaged, production, verification } from "./scripts/build/build-context.ts"
import { desktopUpdates } from "./scripts/build/updates.ts"

// MyGo appends its own development suffix for `mygo dev`. Packaged builds
// select their complete runtime identity explicitly.
const identity = appEnvironment(production || !packaged)

export default defineConfig({
  main: "./cmd/newsnext-desktop",
  name: identity.desktopName,
  slug: production || !packaged ? "newsnext" : "newsnext-dev",
  identifier: identity.desktopIdentifier + (verification ? ".verification" : ""),
  version: packageJson.version,
  urlSchemes: [appEnvironment(production).deepLinkScheme],
  updates: desktopUpdates(production, process.env.NEWSNEXT_UPDATE_PUBLIC_KEY),
  icon: `${generatedDirectory}/icon.png`,
  bindings: packaged ? `${generatedDirectory}/mygo.gen.ts` : "../web/src/lib/mygo.gen.ts",
  out: verification ? "build/verification" : production ? "build" : "build/development",
  resources: [`${generatedDirectory}/resources/app`, `${generatedDirectory}/resources/bin`, `${generatedDirectory}/resources/build.json`, `${generatedDirectory}/tray.png`, packaged ? `${generatedDirectory}/resources/native` : `${generatedDirectory}/native`],
  i18n: { dir: "internal/app/locales", source: "en" },
  macos: {
    minimumSystemVersion: "14.0",
    signingIdentity: process.env.NEWSNEXT_MACOS_SIGNING_IDENTITY,
    notarize: process.env.NEWSNEXT_MACOS_NOTARY_PROFILE ? { keychainProfile: process.env.NEWSNEXT_MACOS_NOTARY_PROFILE } : undefined,
  },
})
