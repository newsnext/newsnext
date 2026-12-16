import type { Plugin, ResolvedConfig } from "vite"
import { resolve } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"

export function precompressAssets(): Plugin {
  let config: ResolvedConfig
  return {
    name: "newsnext-precompress",
    apply: "build",
    configResolved(value) {
      config = value
    },
    async closeBundle() {
      const directory = resolve(config.root, config.build.outDir)
      for await (const name of new Bun.Glob("**/*.{html,js,mjs,css,json,svg}").scan({ cwd: directory, onlyFiles: true })) {
        const path = resolve(directory, name)
        const bytes = new Uint8Array(await Bun.file(path).arrayBuffer())
        if (bytes.byteLength < 1024) continue
        const variants = { gz: Bun.gzipSync(bytes, { level: 9 }), br: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }) }
        for (const [extension, compressed] of Object.entries(variants)) {
          if (compressed.byteLength < bytes.byteLength) await Bun.write(`${path}.${extension}`, compressed)
        }
      }
    },
  }
}
