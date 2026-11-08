import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const root = new URL("../", import.meta.url)
const manifest = JSON.parse(await readFile(new URL("dist/package.json", root), "utf8"))
const workspace = JSON.parse(await readFile(new URL("../../package.json", root), "utf8"))
const temporary = await mkdtemp(join(tmpdir(), "newsnext-sdk-package-"))

async function run(args: string[], cwd: string): Promise<void> {
  const child = Bun.spawn([process.execPath, ...args], { cwd, stdout: "inherit", stderr: "inherit" })
  const code = await child.exited
  if (code !== 0) throw new Error(`${args.join(" ")} exited with ${code}`)
}

try {
  await run(["pm", "pack", "--destination", temporary], fileURLToPath(new URL("dist/", root)))
  const tarball = join(temporary, `${manifest.name.replace(/^@/, "").replace("/", "-")}-${manifest.version}.tgz`)
  await writeFile(join(temporary, "package.json"), JSON.stringify({
    type: "module",
    dependencies: { "@newsnext/sdk": `file:${tarball}` },
    devDependencies: { "@types/bun": workspace.devDependencies["@types/bun"] },
  }))
  await copyFile(new URL("test/package-consumer.ts", root), join(temporary, "consumer.ts"))
  await writeFile(join(temporary, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      types: ["bun"],
      lib: ["ES2022", "DOM"],
    },
    include: ["consumer.ts"],
  }))
  await run(["install", "--ignore-scripts"], temporary)
  await run(["check"], temporary)
  await writeFile(join(temporary, "browser-consumer.ts"), `
    export { feedText, isThemeColor } from '@newsnext/sdk/models';
    export { sourceSchema, compileFeedRegex } from '@newsnext/sdk/schemas';
    export { fieldTransforms } from '@newsnext/sdk/source/transforms';
  `)
  const browserBuild = await Bun.build({
    entrypoints: [join(temporary, "browser-consumer.ts")],
    target: "browser",
    plugins: [{
      name: "portable-sdk-boundaries",
      setup(build) {
        build.onResolve({ filter: /^(?:node:|@newsnext\/(?!sdk(?:\/|$)))/ }, ({ path }) => {
          throw new Error(`Portable SDK entry depends on ${path}`)
        })
      },
    }],
  })
  if (!browserBuild.success) throw new AggregateError(browserBuild.logs, "Packed browser SDK verification failed")
  const node = Bun.which("node")
  if (node) {
    await writeFile(join(temporary, "node-consumer.mjs"), `
      import assert from 'node:assert/strict';
      import { createServer } from 'node:http';
      import { createClient } from '@newsnext/sdk';
      import { hash } from '@newsnext/sdk/source';
      import { fieldTransforms } from '@newsnext/sdk/source/transforms';
      assert.equal(hash('新闻🌍','MD5'),'f8ce68c204d8580a74b3faf811cd35cb');
      assert.equal(fieldTransforms.lowercase('NEWS'),'news');
      const reply = \`let input='';for await(const chunk of process.stdin)input+=chunk;console.log(JSON.stringify({version:1,type:'data',data:{method:JSON.parse(input).method,runtime:'node'}}));console.log(JSON.stringify({version:1,type:'end'}));\`;
      const client=createClient({command:[process.execPath,'--input-type=module','-e',reply]});
      assert.deepEqual(await client.status(),{method:'status',runtime:'node'});
      const server=createServer(async(request,response)=>{
        assert.equal(request.headers.authorization,'Bearer scoped');
        let body='';for await(const chunk of request)body+=chunk;
        const data=JSON.parse(body);
        response.setHeader('x-newsnext-response','1');
        response.setHeader('x-newsnext-url',encodeURIComponent('https://example.test/items'));
        response.setHeader('content-type','application/json');
        response.end(JSON.stringify({title:data.title,method:'POST'}));
      });
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      try {
        const connection={url:'http://127.0.0.1:'+server.address().port+'/api/fetch',token:'scoped'};
        const httpReply=\`let input='';for await(const chunk of process.stdin)input+=chunk;const request=JSON.parse(input);if(request.name!=='developer.connectFetch'||'body' in request.input)throw Error('Invalid binary bootstrap');console.log(JSON.stringify({version:1,type:'data',data:CONNECTION}));console.log(JSON.stringify({version:1,type:'end'}));\`.replace('CONNECTION',JSON.stringify(connection));
        const httpClient=createClient({command:[process.execPath,'--input-type=module','-e',httpReply]});
        assert.deepEqual(await httpClient.fetch.post('https://example.test/items',{json:{title:'新闻'}}).json(),{title:'新闻',method:'POST'});
      } finally {await new Promise(resolve=>server.close(resolve));}
      const idle=\`console.log(JSON.stringify({version:1,type:'data',data:42}));setInterval(()=>{},1000);\`;
      const frames=createClient({command:[process.execPath,'--input-type=module','-e',idle],timeoutMs:1}).history.export({datasetId:'test'});
      assert.equal((await frames.next()).value,42);
      await assert.rejects(()=>frames.next(),error=>error.code==='TIMEOUT');
    `)
    const child = Bun.spawn([node, "node-consumer.mjs"], { cwd: temporary, stdout: "inherit", stderr: "inherit" })
    if (await child.exited !== 0) throw new Error("Packed Node SDK transport verification failed")
  }
  console.log("Packed SDK declarations, browser entries and Node APIs verified outside the workspace")
} finally {
  await rm(temporary, { recursive: true, force: true })
}
