import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "wxt"
import identity from "../../extension-identity.json"

export default defineConfig({
  imports: false,
  vite: () => ({ plugins: [tailwindcss()] }),
  srcDir: "src",
  outDir: "dist",
  dev: { server: { port: 3013 } },
  webExt: { disabled: true },
  manifest: ({ mode }) => ({
    name: "NewsNext App Browser Worker",
    version: "1.0.0",
    key: identity.key,
    permissions: ["declarativeNetRequestWithHostAccess", "nativeMessaging", "storage", "activeTab", "scripting", "alarms"],
    host_permissions: ["*://*/*"],
    optional_permissions: ["cookies"],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'; frame-src http://127.0.0.1:*" },
    action: { default_popup: "popup.html", default_title: "NewsNext Radar" },
    browser_specific_settings: { gecko: { id: mode === "development" ? "app-dev@newsnext.app" : "app@newsnext.app" } },
  }),
})
