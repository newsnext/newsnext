import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { defineConfig } from "wxt"
import packageJson from "./package.json"

export default defineConfig({
  imports: false,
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
      permissions: ["declarativeNetRequestWithHostAccess", "nativeMessaging", "storage", "cookies", "activeTab", "scripting", "alarms", browser === "firefox" ? "menus" : "contextMenus"],
      host_permissions: ["*://*/*"],
      content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'; frame-src 'none'" },
      action: { default_title: environment.extensionName, default_icon: "icon/32.png" },
      browser_specific_settings: browser === "firefox"
        ? { gecko: { id: environment.firefoxExtensionId } }
        : undefined,
    }
  },
})
