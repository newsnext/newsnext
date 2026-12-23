import type { Plugin } from "vite"

function modulePreload(name: string) {
  return { tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${name}` } }
}

export function preloadApp(mode: string): Plugin {
  return {
    name: "newsnext-preload-app",
    apply: "build",
    transformIndexHtml(_, { bundle, path }) {
      if (!bundle || path === "/radar.html") return
      const main = Object.values(bundle).find(chunk => chunk.type === "chunk" && chunk.facadeModuleId?.endsWith("/src/entrypoints/app/main.tsx"))
      if (!main) throw new Error("Missing Web application entry")
      // Bootstrap activates this link only when it starts a connection.
      if (mode === "hosted") return [{ tag: "link", attrs: { id: "newsnext-app", crossorigin: true, href: `/${main.fileName}` } }]
      const modules = new Set([main.fileName])
      const styles = new Set<string>()
      for (const name of modules) {
        const chunk = bundle[name]
        if (chunk?.type !== "chunk") continue
        for (const css of chunk.viteMetadata?.importedCss ?? []) styles.add(css)
        for (const dependency of chunk.imports) {
          const target = bundle[dependency]
          if (target?.type === "chunk" && !target.isEntry) modules.add(dependency)
        }
      }
      return [
        ...Array.from(modules, modulePreload),
        ...Array.from(styles, name => ({ tag: "link", attrs: { rel: "preload", as: "style", crossorigin: true, href: `/${name}` } })),
      ]
    },
  }
}
