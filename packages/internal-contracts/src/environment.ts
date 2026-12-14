import extensionIdentity from "../../../extension-identity.json" with { type: "json" }

/** Runtime identity is shared by the daemon, desktop shell and browser clients. */
export function appEnvironment(production = false) {
  return {
    desktopName: production ? "NewsNext" : "NewsNext Dev",
    desktopIdentifier: production ? "app.newsnext.desktop" : "app.newsnext.desktop.dev",
    deepLinkScheme: production ? "newsnext" : "newsnext-dev",
    configDirectory: production ? "newsnext" : "newsnext.dev",
    ipcPrefix: production ? "app.newsnext.daemon" : "app.newsnext.daemon.dev",
    nativeHost: production ? "app.newsnext.host" : "app.newsnext.host.dev",
    webPort: production ? 7331 : 7332,
    extensionName: production ? "NewsNext" : "NewsNext Dev",
    firefoxExtensionId: production ? "app@newsnext.app" : "app-dev@newsnext.app",
    extension: extensionIdentity[production ? "production" : "development"],
  }
}
