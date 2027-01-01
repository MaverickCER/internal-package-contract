import path from "node:path"
import { ESLint, type Linter } from "eslint"
import { describe, expect, it } from "vitest"
import baseline from "../eslint.config.mjs"
import {
  NETWORK_GLOBALS,
  NETWORK_MODULES,
  NETWORK_PACKAGES,
  getModuleOf,
} from "../scripts/eslint/no-network.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const ESLINT = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: baseline as Linter.Config[],
})

/** The `ipc/no-network` findings for `code` linted as `file`, each as `"<line>:<message>"`. */
async function getFindings(code: string, file = "src/a.ts"): Promise<string[]> {
  const [result] = await ESLINT.lintText(code, { filePath: path.join(ROOT, file) })
  const fatal = result?.messages.filter((m) => m.fatal) ?? []
  expect(fatal, JSON.stringify(fatal)).toEqual([])
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === "ipc/no-network")
    .map((m) => `${String(m.line)}:${m.message}`)
}

describe("getModuleOf()", () => {
  it("strips the node: scheme and any subpath, and leaves a bare name alone", () => {
    expect(getModuleOf("node:dns/promises")).toBe("dns")
    expect(getModuleOf("node:http")).toBe("http")
    expect(getModuleOf("ws")).toBe("ws")
    expect(getModuleOf("undici/types")).toBe("undici")
    expect(getModuleOf("./http")).toBe(".")
  })
})

describe("the baseline's ipc/no-network rule", () => {
  it("names the network modules and globals it watches for", () => {
    expect([...NETWORK_MODULES]).toEqual([
      "http",
      "https",
      "http2",
      "net",
      "tls",
      "dns",
      "dgram",
      "inspector",
      "_http_client",
      "_tls_wrap",
    ])
    expect([...NETWORK_PACKAGES]).toEqual([
      "axios",
      "cross-fetch",
      "follow-redirects",
      "got",
      "isomorphic-fetch",
      "ky",
      "needle",
      "node-fetch",
      "request",
      "socket.io-client",
      "superagent",
      "undici",
      "websocket",
      "ws",
    ])
    expect([...NETWORK_GLOBALS]).toEqual([
      "fetch",
      "XMLHttpRequest",
      "WebSocket",
      "EventSource",
      "WebTransport",
      "RTCPeerConnection",
      "importScripts",
      "navigator",
    ])
  })

  it("reports every way of loading a network module, with the specifier as written", async () => {
    const code = [
      'import http from "node:http"',
      'import { Agent } from "https"',
      'export { x } from "node:dns/promises"',
      'export * from "undici"',
      'const ws = await import("ws")',
      'const net = require("node:net")',
      'export * as dgram from "dgram"',
      "export const u = { http, Agent, ws, net }",
    ].join("\n")
    expect(await getFindings(code)).toEqual([
      "1:`node:http` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "2:`https` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "3:`node:dns/promises` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "4:`undici` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "5:`ws` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "6:`node:net` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      "7:`dgram` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
    ])
  })

  it("allows type-only imports and exports, relative paths that merely look alike, and other modules", async () => {
    const code = [
      'import type { Agent } from "node:http"',
      'export type { Server } from "https"',
      'export type * from "node:net"',
      'import { helper } from "./http"',
      'import fs from "node:fs"',
      'import { x } from "@scope/ws"',
      "const dyn = await import(someVariable)",
      "const tpl = await import(`ws${someVariable}`)",
      "const none = require()",
      "const num = require(1)",
      'const named = helper("ws")',
      'const member = fs.require("ws")',
      "export const u = { helper, fs, x, dyn, tpl, none, num, named, member }",
      "declare const someVariable: string",
      "export type A = Agent",
    ].join("\n")
    expect(await getFindings(code)).toEqual([])
  })

  it("reports a network global, bare or through globalThis, window, self or global", async () => {
    const code = [
      "export const a = fetch",
      "export const b = typeof XMLHttpRequest",
      "export const c = globalThis.WebSocket",
      "export const d = window.EventSource",
      "export const e = self.navigator",
      "export const f = global.fetch",
      "export const g = navigator.sendBeacon",
    ].join("\n")
    const found = await getFindings(code)
    expect(found.map((f) => f.split(":")[0])).toEqual(["1", "2", "3", "4", "5", "6", "7"])
    expect(found[0]).toBe(
      "1:`fetch` is a network global, and library source never uses one: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
    )
    expect(found[2]).toContain("`globalThis.WebSocket` is a network global")
    expect(found[6]).toContain("`navigator` is a network global")
  })

  it("does not report a local binding that shadows a global, a property of some other object, or a name it cannot read", async () => {
    const code = [
      "export function run(fetch: () => void) { fetch() }",
      "const WebSocket = 1",
      "export const w = WebSocket",
      "export const p = (client: { fetch: () => void }) => client.fetch()",
      "const fetch = 1",
      "export const r = globalThis[fetch]",
      "export const s = { fetch: 1 }.fetch",
    ].join("\n")
    expect(await getFindings(code)).toEqual([])
  })

  it.each([
    ["a package", 'import x from "axios"'],
    ["an address", 'import("https://example.com/x.js")'],
    ["an address without slashes", 'import("https:example.com")'],
    ["an unencrypted address", 'import("http://example.com/x.js")'],
    ["an import for its effect", 'import "node:https"'],
    ["a template with no unknown part", "import(`node:http`)"],
    ["a joined name", 'import("node:" + "http")'],
    ["a constant", 'const name = "node:http"; import(name)'],
    ["module.require", 'module.require("http")'],
    ["process.getBuiltinModule", 'process.getBuiltinModule("node:http")'],
    ["a quoted getBuiltinModule", 'process["getBuiltinModule"]("node:http")'],
    ["createRequire", 'const load = createRequire(import.meta.url); load("node:http")'],
    ["module.createRequire", 'const load = nodeModule.createRequire("/"); load("node:http")'],
  ])("reports a network module loaded through %s", async (_name, code) => {
    const found = await getFindings(code)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain("opens a network connection")
  })

  it.each([
    'const load = makeLoader("/"); load("node:http")',
    'const load = other.makeLoader("/"); load("node:http")',
    'module.load("http")',
    'other.getBuiltinModule("http")',
    'load("http")',
    'let load; load("http")',
    'import("httpsx:name")',
    'import("xhttp:name")',
  ])("reports nothing for a call that loads no network module: %s", async (code) => {
    expect(await getFindings(code)).toEqual([])
  })

  it.each([
    ["a quoted name", 'globalThis["fetch"]("x")', "globalThis.fetch"],
    ["an optional chain", 'globalThis?.fetch("x")', "globalThis.fetch"],
    ["another global object", 'globalThis.window.fetch("x")', "globalThis.window.fetch"],
    ["a cast", "(globalThis as Any).fetch()", "globalThis.fetch"],
    ["a non-null mark", "globalThis!.fetch()", "globalThis.fetch"],
    ["satisfies", "(globalThis satisfies Any).fetch()", "globalThis.fetch"],
    ["an angle-bracket cast", "(<Any>globalThis).fetch()", "globalThis.fetch"],
    ["destructuring", 'const { fetch: f } = globalThis; f("x")', "globalThis.fetch"],
    ["a variable", 'const g = globalThis; g.fetch("x")', "g.fetch"],
    ["two variables", 'const g = globalThis; const h = g; h.fetch("x")', "h.fetch"],
    ["a destructured global object", "const { self: { fetch } } = window", undefined],
  ])("follows the global object through %s", async (_name, code, name) => {
    const found = await getFindings(code)
    if (name === undefined) expect(found).toEqual([])
    else {
      expect(found).toHaveLength(1)
      expect(found[0]).toContain(`\`${name}\` is a network global`)
    }
  })

  it.each([
    ["a rest element", "const { ...rest } = globalThis; use(rest)"],
    ["a computed key it cannot read", "const { [name]: value } = globalThis; use(value)"],
    ["another name", "const { setTimeout: wait } = globalThis; wait.fetch()"],
    ["a variable that names itself", "var g = globalThis; var g = g; use(g)"],
    ["the global object as a member's key", "table[globalThis].fetch()"],
    ["a type", "export type Fetch = typeof fetch"],
    ["the global object given away", "use(globalThis)"],
    ["a method of the package's own object on it", 'globalThis.app.fetch("x")'],
  ])("reports nothing for %s", async (_name, code) => {
    expect(await getFindings(code)).toEqual([])
  })

  it.each([
    "navigator.clipboard.writeText(text)",
    "use(navigator.userAgent, navigator.language, navigator.onLine)",
    "use(globalThis.navigator?.globalPrivacyControl === true)",
    'use((globalThis as Any).navigator!["clipboard"])',
    "const { clipboard, userAgent: agent } = navigator; use(clipboard, agent)",
    "const nav = navigator; use(nav.language, nav.clipboard)",
    "const scope = window as Any; use(scope.navigator?.userAgent)",
    "const a = navigator; const b = a; use(b.platform)",
    "var a = navigator; var b = a; var a = b; use(b.platform)",
  ])("allows reading what navigator holds that sends nothing: %s", async (code) => {
    expect(await getFindings(code)).toEqual([])
  })

  it.each([
    ["a beacon", "navigator.sendBeacon(url)"],
    ["a service worker", 'navigator.serviceWorker.register("/sw.js")'],
    ["a member the rule does not know", "navigator.somethingNew()"],
    ["a member it cannot read", "use(navigator[name])"],
    ["navigator given away", "use(navigator)"],
    ["navigator given away through a cast", "use(navigator as Any)"],
    ["a beacon through a cast", "(navigator as Any).sendBeacon(url)"],
    ["navigator on the global object given away", "use(globalThis.navigator)"],
    ["a destructured beacon", "const { sendBeacon } = navigator; sendBeacon(url)"],
    ["a rest element", "const { userAgent, ...rest } = navigator; use(userAgent, rest)"],
    ["a variable", "const nav = navigator; use(nav.userAgent); nav.sendBeacon(url)"],
    ["a second variable", "const a = navigator; const b = a; b.sendBeacon(url)"],
    ["a variable that names itself", "var a = navigator; var b = a; var a = b; b.sendBeacon(url)"],
    ["a variable set again", "let nav = navigator; nav = other; use(nav.language)"],
    ["an exported variable", "export const nav = navigator"],
    ["a variable exported later", "const nav = navigator; export { nav }"],
    ["a key it stands in for", "use(table[navigator])"],
    ["navigator taken out of the global object", "const { navigator: nav } = window; use(nav)"],
    ["one loud name of two", "const [a, b] = navigator; use(a.language); b.sendBeacon(url)"],
  ])("reports %s", async (_name, code) => {
    const found = await getFindings(code)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain("navigator` is a network global")
  })

  it.each(["use(WebSocket.platform)", "use(globalThis.WebSocket.platform)"])(
    "allows the quiet members on navigator alone: %s",
    async (code) => {
      const found = await getFindings(code)
      expect(found).toHaveLength(1)
      expect(found[0]).toContain("WebSocket` is a network global")
    },
  )

  it("applies to src/ only: the same code elsewhere is the package's own business", async () => {
    const code = 'import http from "node:http"\nexport const x = { http, f: fetch }\n'
    expect(await getFindings(code, "src/deep/b.mjs")).toHaveLength(2)
    expect(await getFindings(code, "scripts/b.ts")).toEqual([])
    expect(await getFindings(code, "bin/b.mjs")).toEqual([])
  })
})
