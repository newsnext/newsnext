import { lstat, mkdir, readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { production, verification } from "../build/build-context"
import { webPaletteToken } from "./palette"

const root = resolve(import.meta.dirname, "../..")
export async function packageWidgets(sourceApp: string, output: string): Promise<string> {
  if (process.platform !== "darwin") throw new Error("WidgetKit packaging requires macOS and Xcode")
  const resources = join(output, "resources")
  const project = join(output, "NewsNextWidgets.xcodeproj")
  const source = join(root, "widgetkit")
  const environment = appEnvironment(production)
  const applicationId = environment.desktopIdentifier + (verification ? ".verification" : "")
  const catalogEnvironment = verification ? "verification" : production ? "production" : "development"
  const kind = verification ? "NewsNextVerificationLiveCard" : production ? "NewsNextLiveCard" : "NewsNextDevLiveCard"
  const identities = Bun.spawnSync(["security", "find-identity", "-v", "-p", "codesigning"]).stdout.toString()
  const candidates = [...identities.matchAll(/([A-F0-9]{40}) "((?:Apple Development|Developer ID Application):[^"]+)"/g)]
  const requestedIdentity = process.env.NEWSNEXT_MACOS_SIGNING_IDENTITY
  const signing = requestedIdentity ? candidates.find(match => match[1] === requestedIdentity || match[2] === requestedIdentity) : candidates.length === 1 ? candidates[0] : undefined
  if (requestedIdentity && !signing) throw new Error("The requested Apple signing identity is not available")
  if (candidates.length > 1 && !requestedIdentity) throw new Error("Set NEWSNEXT_MACOS_SIGNING_IDENTITY to select the WidgetKit development identity")
  if (!signing) throw new Error("WidgetKit requires an available Apple signing identity; configure NEWSNEXT_MACOS_SIGNING_IDENTITY")
  const certificate = Bun.spawnSync(["security", "find-certificate", "-c", signing[2]!, "-p"]).stdout
  const subject = Bun.spawnSync(["openssl", "x509", "-noout", "-subject", "-nameopt", "RFC2253"], { stdin: certificate }).stdout.toString()
  const team = subject.match(/(?:^|,)OU=([A-Z0-9]{10})(?:,|$)/)?.[1]
  if (!team) throw new Error("The signing identity has no Apple development team")
  const developmentSigning = signing[2]!.startsWith("Apple Development:")
  const appGroup = `${team}.app.newsnext.widgets${verification ? ".verification" : production ? "" : ".dev"}`
  // Xcode signs the containing bundles; match the resource code's team first.
  for await (const relative of new Bun.Glob("**/*").scan({ cwd: join(sourceApp, "Contents/Resources"), onlyFiles: true })) {
    const path = join(sourceApp, "Contents/Resources", relative)
    if (!(await lstat(path)).isFile()) continue
    const magic = new Uint8Array(await Bun.file(path).slice(0, 4).arrayBuffer())
    if (magic.length !== 4 || !["207,250,237,254", "206,250,237,254", "202,254,186,190", "190,186,254,202"].includes(String(magic))) continue
    const signed = Bun.spawnSync(["codesign", "--force", "--sign", signing[1]!, "--options", "runtime", developmentSigning ? "--timestamp=none" : "--timestamp", path])
    if (signed.exitCode !== 0) throw new Error(`Native resource signing failed: ${relative}\n${signed.stderr.toString()}`)
  }

  await mkdir(resources, { recursive: true })
  await mkdir(project, { recursive: true })

  // Use the installed Web palette instead of maintaining a second set of colors.
  const tailwind = await readFile(Bun.resolveSync("tailwindcss/theme.css", resolve(root, "../web")), "utf8")
  const styles = await readFile(resolve(root, "../../packages/ui/src/styles/app.css"), "utf8")
  const token = (name: string) => webPaletteToken(tailwind, name)
  const background = styles.match(/--background: #([\da-f]{6});/i)?.[1]
  if (!background) throw new Error("Missing Web light background token")
  const lightBackground = Object.fromEntries(["red", "green", "blue"].map((channel, index) => [channel, Number.parseInt(background.slice(index * 2, index * 2 + 2), 16) / 255]))
  await writeFile(join(resources, "livecard-palette.json"), JSON.stringify({
    lightBackground,
    darkBackground: token("neutral-900"),
    lightForeground: token("neutral-700"),
    darkForeground: token("neutral-300"),
    muted: token("neutral-400"),
    themes: Object.fromEntries(["red", "pink", "fuchsia", "purple", "indigo", "blue", "cyan", "teal", "green", "amber", "orange", "slate"].flatMap(color => [
      [color, token(`${color}-400`)],
      ...[200, 300, 500, 700, 900].map(shade => [`${color}-${shade}`, token(`${color}-${shade}`)]),
    ])),
  }))

  await writeFile(join(resources, "LICENSE.boring-avatars.txt"), await readFile(resolve(root, "../../packages/ui/LICENSE.boring-avatars")))

  const plist = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${body}</dict></plist>\n`
  const widgetInfo = `<key>NewsNextWidgetAppGroup</key><string>${appGroup}</string><key>NewsNextWidgetEnvironment</key><string>${catalogEnvironment}</string><key>NewsNextWidgetKind</key><string>${kind}</string>`
  const metadata = Bun.spawnSync(["plutil", "-convert", "json", "-o", "-", join(sourceApp, "Contents/Info.plist")])
  if (metadata.exitCode !== 0) throw new Error("Missing intermediate MyGo App metadata")
  const hostInfo = JSON.parse(metadata.stdout.toString())
  Object.assign(hostInfo, { NewsNextWidgetAppGroup: appGroup, NewsNextWidgetEnvironment: catalogEnvironment, NewsNextWidgetKind: kind })
  await writeFile(join(output, "Host-Info.plist"), JSON.stringify(hostInfo))
  const converted = Bun.spawnSync(["plutil", "-convert", "xml1", join(output, "Host-Info.plist")])
  if (converted.exitCode !== 0) throw new Error("Could not prepare the host metadata")
  await writeFile(join(output, "NewsNextLiveCard-Info.plist"), plist(`<key>CFBundleExecutable</key><string>NewsNextLiveCard</string><key>CFBundleIdentifier</key><string>${applicationId}.livecard</string><key>CFBundleName</key><string>NewsNextLiveCard</string><key>CFBundleDisplayName</key><string>${environment.desktopName}</string><key>CFBundlePackageType</key><string>XPC!</string><key>CFBundleShortVersionString</key><string>${hostInfo.CFBundleShortVersionString}</string><key>CFBundleVersion</key><string>${hostInfo.CFBundleVersion}</string><key>LSMinimumSystemVersion</key><string>14.0</string>${widgetInfo}<key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string></dict>`))
  const groupEntitlements = `<key>com.apple.security.application-groups</key><array><string>${appGroup}</string></array><key>com.apple.developer.team-identifier</key><string>${team}</string>`
  await writeFile(join(output, "Widget.entitlements"), plist(`<key>com.apple.security.app-sandbox</key><true/>${groupEntitlements}`))
  await writeFile(join(output, "Host.entitlements"), plist(groupEntitlements))

  // Generate a normal Xcode project so App Intents metadata extraction, extension
  // embedding and inside-out signing follow Apple's build pipeline.
  let sequence = 0
  const objects: string[] = []
  const id = () => (++sequence).toString(16).toUpperCase().padStart(24, "0")
  const quoted = (value: string) => JSON.stringify(value)
  const object = (key: string, value: string) => objects.push(`${key} = { ${value} };`)
  const file = (path: string, type: string) => {
    const key = id()
    object(key, `isa = PBXFileReference; lastKnownFileType = ${type}; path = ${quoted(path)}; sourceTree = "<absolute>";`)
    return key
  }
  const sharedSources = ["WidgetRuntime.swift", "LiveCardSnapshot.swift", "LiveCardAppearance.swift", "LiveCardView.swift", "WidgetLinks.swift", "WidgetJSON.swift", "WidgetProjection.swift", "WidgetStore.swift"].map(name => file(join(source, name), "sourcecode.swift"))
  const widgetSource = file(join(source, "LiveCardWidget.swift"), "sourcecode.swift")
  const sharedResources = ["livecard-palette.json", "LICENSE.boring-avatars.txt"].map(name => file(join(resources, name), "text"))
  function phase(isa: string, files: string[]): string {
    const buildFiles = files.map((reference) => {
      const key = id()
      object(key, `isa = PBXBuildFile; fileRef = ${reference};`)
      return key
    })
    const key = id()
    object(key, `isa = ${isa}; buildActionMask = 2147483647; files = (${buildFiles.join(",")}); runOnlyForDeploymentPostprocessing = 0;`)
    return key
  }
  function configurations(settings: Record<string, string>): string {
    const key = id()
    const configuration = id()
    object(configuration, `isa = XCBuildConfiguration; name = Debug; buildSettings = { ${Object.entries(settings).map(([name, value]) => `${name} = ${quoted(value)};`).join(" ")} };`)
    object(key, `isa = XCConfigurationList; buildConfigurations = (${configuration}); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug;`)
    return key
  }
  const projectId = id()
  const appTarget = id()
  const widgetTarget = id()
  const appProduct = id()
  const widgetProduct = id()
  object(appProduct, `isa = PBXFileReference; explicitFileType = wrapper.application; path = ${quoted(`${environment.desktopName}.app`)}; sourceTree = BUILT_PRODUCTS_DIR;`)
  object(widgetProduct, "isa = PBXFileReference; explicitFileType = wrapper.app-extension; path = NewsNextLiveCard.appex; sourceTree = BUILT_PRODUCTS_DIR;")
  // MyGo compiles the shell in a private intermediate directory. Xcode assembles
  // the final bundle, embeds the extension, provisions and signs it inside out.
  const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
  const copyHost = id()
  const copyScript = `set -eu\n/usr/bin/ditto ${shellQuote(join(sourceApp, "Contents/MacOS"))} "$TARGET_BUILD_DIR/$EXECUTABLE_FOLDER_PATH"\n/usr/bin/ditto ${shellQuote(join(sourceApp, "Contents/Resources"))} "$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"\n`
  object(copyHost, `isa = PBXShellScriptBuildPhase; buildActionMask = 2147483647; files = (); inputPaths = (); outputPaths = (); alwaysOutOfDate = 1; shellPath = /bin/sh; shellScript = ${quoted(copyScript)}; name = "Copy MyGo shell"; runOnlyForDeploymentPostprocessing = 0;`)
  const widgetPhases = [phase("PBXSourcesBuildPhase", [...sharedSources, widgetSource]), phase("PBXResourcesBuildPhase", sharedResources)]
  const embedFile = id()
  object(embedFile, `isa = PBXBuildFile; fileRef = ${widgetProduct}; settings = { ATTRIBUTES = (CodeSignOnCopy, RemoveHeadersOnCopy); };`)
  const embed = id()
  object(embed, `isa = PBXCopyFilesBuildPhase; buildActionMask = 2147483647; dstPath = ""; dstSubfolderSpec = 13; files = (${embedFile}); name = "Embed App Extensions"; runOnlyForDeploymentPostprocessing = 0;`)
  const proxy = id()
  object(proxy, `isa = PBXContainerItemProxy; containerPortal = ${projectId}; proxyType = 1; remoteGlobalIDString = ${widgetTarget}; remoteInfo = NewsNextLiveCard;`)
  const dependency = id()
  object(dependency, `isa = PBXTargetDependency; target = ${widgetTarget}; targetProxy = ${proxy};`)
  const common = { SDKROOT: "macosx", MACOSX_DEPLOYMENT_TARGET: "14.0", SWIFT_VERSION: "6.0", CODE_SIGN_STYLE: developmentSigning ? "Automatic" : "Manual", CODE_SIGN_IDENTITY: developmentSigning ? "Apple Development" : signing[1]!, DEVELOPMENT_TEAM: team, ENABLE_HARDENED_RUNTIME: "YES", SWIFT_OPTIMIZATION_LEVEL: "-O", COPY_PHASE_STRIP: "NO", GENERATE_INFOPLIST_FILE: "NO", ENABLE_USER_SCRIPT_SANDBOXING: "NO", LD_RUNPATH_SEARCH_PATHS: "$(inherited) @executable_path/../Frameworks @executable_path/../../../../Frameworks" }
  const appConfigurations = configurations({ ...common, PRODUCT_NAME: environment.desktopName, PRODUCT_BUNDLE_IDENTIFIER: applicationId, INFOPLIST_FILE: join(output, "Host-Info.plist"), CODE_SIGN_ENTITLEMENTS: join(output, "Host.entitlements"), ENABLE_APP_SANDBOX: "NO" })
  const widgetConfigurations = configurations({ ...common, PRODUCT_NAME: "NewsNextLiveCard", PRODUCT_BUNDLE_IDENTIFIER: `${applicationId}.livecard`, INFOPLIST_FILE: join(output, "NewsNextLiveCard-Info.plist"), CODE_SIGN_ENTITLEMENTS: join(output, "Widget.entitlements"), ENABLE_APP_SANDBOX: "YES", APPLICATION_EXTENSION_API_ONLY: "YES", SKIP_INSTALL: "YES", SWIFT_EMIT_LOC_STRINGS: "YES" })
  object(appTarget, `isa = PBXNativeTarget; buildConfigurationList = ${appConfigurations}; buildPhases = (${copyHost},${embed}); buildRules = (); dependencies = (${dependency}); name = NewsNextHost; productName = ${quoted(environment.desktopName)}; productReference = ${appProduct}; productType = "com.apple.product-type.application";`)
  object(widgetTarget, `isa = PBXNativeTarget; buildConfigurationList = ${widgetConfigurations}; buildPhases = (${widgetPhases.join(",")}); buildRules = (); dependencies = (); name = NewsNextLiveCard; productName = NewsNextLiveCard; productReference = ${widgetProduct}; productType = "com.apple.product-type.app-extension";`)
  const productsGroup = id()
  object(productsGroup, `isa = PBXGroup; children = (${appProduct},${widgetProduct}); name = Products; sourceTree = "<group>";`)
  const mainGroup = id()
  object(mainGroup, `isa = PBXGroup; children = (${[...sharedSources, widgetSource, ...sharedResources, productsGroup].join(",")}); sourceTree = "<group>";`)
  const projectConfigurations = configurations({ CLANG_ENABLE_MODULES: "YES" })
  object(projectId, `isa = PBXProject; attributes = { LastUpgradeCheck = 2630; }; buildConfigurationList = ${projectConfigurations}; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = (en, Base); mainGroup = ${mainGroup}; productRefGroup = ${productsGroup}; projectDirPath = ""; projectRoot = ""; targets = (${appTarget},${widgetTarget});`)
  await writeFile(join(project, "project.pbxproj"), `// !$*UTF8*$!\n{ archiveVersion = 1; classes = {}; objectVersion = 56; objects = { ${objects.join("\n")} }; rootObject = ${projectId}; }\n`)
  const schemes = join(project, "xcshareddata/xcschemes")
  await mkdir(schemes, { recursive: true })
  await writeFile(join(schemes, "NewsNextHost.xcscheme"), `<?xml version="1.0" encoding="UTF-8"?><Scheme LastUpgradeVersion="2630" version="1.3"><BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES"><BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${appTarget}" BuildableName="${environment.desktopName}.app" BlueprintName="NewsNextHost" ReferencedContainer="container:NewsNextWidgets.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction></Scheme>`)

  const child = Bun.spawn(["xcodebuild", "-project", project, "-scheme", "NewsNextHost", "-configuration", "Debug", "-destination", "platform=macOS", `SYMROOT=${join(output, "products")}`, `OBJROOT=${join(output, "intermediates")}`, "ONLY_ACTIVE_ARCH=YES", ...(developmentSigning ? ["-allowProvisioningUpdates", "-allowProvisioningDeviceRegistration"] : []), "build"], { cwd: root, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  // Xcode registers build products automatically. Never leave Launch Services
  // pointing at the private packaging directory that is about to be removed.
  const app = join(output, `products/Debug/${environment.desktopName}.app`)
  const registration = Bun.spawnSync(["/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", "-u", app])
  if (status !== 0) throw new Error(`WidgetKit build failed:\n${(stdout + stderr).slice(-16000)}`)
  if (registration.exitCode !== 0) throw new Error("Could not unregister the intermediate WidgetKit build product")
  return app
}
