import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "wxt"
import identity from "../../extension-identity.json"
import packageJson from "./package.json"

export default defineConfig({
  imports: false,
  vite: () => ({ plugins: [tailwindcss()] }),
  srcDir: "src",
  outDir: "dist",
  dev: { server: { port: 3013 } },
  webExt: { disabled: true },
  manifest: ({ browser, mode }) => ({
    name: mode === "development" ? "NewsNext Dev" : "__MSG_extensionName__",
    description: "__MSG_extensionDescription__",
    default_locale: "en",
    version: packageJson.version.split("-", 1)[0],
    version_name: packageJson.version,
    key: browser === "firefox" ? undefined : identity[mode === "development" ? "development" : "production"].key,
    permissions: ["declarativeNetRequestWithHostAccess", "nativeMessaging", "storage", "activeTab", "scripting", "alarms"],
    host_permissions: ["*://*/*"],
    optional_permissions: ["cookies"],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'; frame-src http://127.0.0.1:*" },
    action: { default_popup: "popup.html", default_title: mode === "development" ? "NewsNext Dev" : "NewsNext" },
    browser_specific_settings: browser === "firefox"
      ? { gecko: { id: mode === "development" ? "app-dev@newsnext.app" : "app@newsnext.app" } }
      : undefined,
  }),
})
