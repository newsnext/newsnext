import type { Plugin } from "vite"
import { createHash } from "node:crypto"
import { cp } from "node:fs/promises"
import { resolve } from "node:path"

export function hostedPwa(): Plugin {
  return {
    name: "newsnext-hosted-pwa",
    apply: "build",
    async writeBundle(options, bundle) {
      const directory = options.dir!
      await cp(new URL("../hosted/", import.meta.url), directory, { recursive: true })
      const entry = Bun.file(resolve(directory, "index.html"))
      const worker = await Bun.file(new URL("./service-worker.js", import.meta.url)).text()
      const assets = Object.keys(bundle).filter(name => /^assets\/.+\.(js|css|woff2?|ttf|otf)$/.test(name))
      const icons = (await Array.fromAsync(new Bun.Glob("icon/*.{png,svg}").scan({ cwd: directory }))).sort()
      const files = [...assets, ...icons, "theme-init.js"].sort()
      const main = Object.values(bundle).find(chunk => chunk.type === "chunk" && chunk.facadeModuleId?.endsWith("/entrypoints/app/main.tsx"))
      const html = await entry.text()
      const links = `  <link rel="apple-touch-icon" sizes="180x180" href="/icon/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    ${main ? `<link rel="modulepreload" crossorigin href="/${main.fileName}" />` : ""}`
      const hash = createHash("sha256").update(html).update(links).update(worker).update(JSON.stringify(files))
      for (const file of [...icons, "theme-init.js", "manifest.webmanifest"])
        hash.update(await Bun.file(resolve(directory, file)).bytes())
      const version = hash.digest("hex").slice(0, 16)
      const config = { version, paths: files.map(name => `/${name}`) }
      await Bun.write(entry, html.replace("</head>", `${links}\n    <meta name="newsnext-version" content="${version}" />\n  </head>`))
      await Bun.write(resolve(directory, "sw.js"), `const precache = ${JSON.stringify(config)}\n${worker}`)
    },
  }
}
