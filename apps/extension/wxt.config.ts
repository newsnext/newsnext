import { appEnvironment } from "@newsnext/internal-contracts/environment"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "wxt"
import packageJson from "./package.json"

export default defineConfig({
  imports: false,
  vite: () => ({ plugins: [tailwindcss()] }),
  srcDir: "src",
  outDir: "dist",
  dev: { server: { port: 3013 } },
  webExt: { disabled: true },
  manifest: ({ browser, mode }) => {
    const production = mode !== "development"
    const environment = appEnvironment(production)
    return {
      name: production ? "__MSG_extensionName__" : environment.extensionName,
      description: "__MSG_extensionDescription__",
      default_locale: "en",
      version: packageJson.version.split("-", 1)[0],
      version_name: packageJson.version,
      key: browser === "firefox" ? undefined : environment.extension.key,
      permissions: ["declarativeNetRequestWithHostAccess", "nativeMessaging", "storage", "cookies", "activeTab", "scripting", "alarms"],
      host_permissions: ["*://*/*"],
      content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'; frame-src http://127.0.0.1:*" },
      action: { default_popup: "popup.html", default_title: environment.extensionName },
      browser_specific_settings: browser === "firefox"
        ? { gecko: { id: environment.firefoxExtensionId } }
        : undefined,
    }
  },
})
