// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The one ESLint rule the baseline (`eslint.config.mjs`) carries itself: a library's source opens no
// network connection. Every capability a package needs is supplied by its caller, never taken from the
// environment, and the network is the capability a reviewer most wants to see absent. This rule is the
// gate that promise stands on, next to the tarball scan. A hit fails the `Lint` check.
//
// A rule of its own rather than a `no-restricted-imports` entry, because flat config keeps one options
// object per rule per file: a consumer's own `no-restricted-imports` block would replace the baseline's
// entry, and the ban would be gone with no error anywhere. A rule under its own name cannot be displaced
// that way; a consumer can only turn it off, which is visible.
//
// What it reports, in a file it applies to:
// - loading a module whose purpose is a connection: Node's `http`, `https`, `http2`, `net`, `tls`, `dns`, `dgram` and
//   `inspector` (with or without `node:`, any subpath), a module at an `http(s)://` address, or one of the HTTP and
//   socket packages in NETWORK_PACKAGES. `scripts/eslint/specifiers.mjs` says which ways of loading are read. A
//   type-only import or export brings no capability and is allowed.
// - a reference to a network global (`fetch`, `WebSocket` and the others in NETWORK_GLOBALS), bare or through
//   `globalThis`, `window`, `self` or `global`: as a member (`globalThis["fetch"]` too), through a cast, taken out by
//   destructuring, or by way of a variable that holds the global object. A local binding of the same name is not the
//   global and is not reported, nor is a type (`typeof fetch`). `navigator` is reported unless every use of it, there
//   or through a variable, reads a member in QUIET_NAVIGATOR_MEMBERS, such as `navigator.clipboard`.
//
// What it cannot see: a connection a dependency opens, a child process that opens one, `eval`, and a name worked out
// at run time. `BundledDependencies`, `SecuritySocket` and `AmbientCapabilities` cover part of that.
//
// Where it applies is the baseline's decision (`src/**`), so a package's executable boundary (`bin/`, a
// CLI) is outside it unless the package adds that path. A feature test such as `typeof fetch ===
// "function"` is a reference too; a package that needs one says why in an `eslint-disable` comment,
// which `Suppressions` then keeps visible.

import { createReader, createSpecifierListeners } from "./specifiers.mjs"

/** Modules whose purpose is a network connection, by the name a specifier starts with. */
export const NETWORK_MODULES = Object.freeze([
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

/** Packages whose purpose is a network connection. */
export const NETWORK_PACKAGES = Object.freeze([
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

/** Globals that open a connection, or (`navigator`) carry the ones that do. */
export const NETWORK_GLOBALS = Object.freeze([
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "WebTransport",
  "RTCPeerConnection",
  "importScripts",
  "navigator",
])

/** What `navigator` holds that opens no connection. Any other member counts as one that may. */
export const QUIET_NAVIGATOR_MEMBERS = Object.freeze([
  "clipboard",
  "cookieEnabled",
  "deviceMemory",
  "doNotTrack",
  "globalPrivacyControl",
  "hardwareConcurrency",
  "language",
  "languages",
  "maxTouchPoints",
  "onLine",
  "platform",
  "userAgent",
  "userAgentData",
  "vendor",
  "webdriver",
])

/** The objects a global can be reached through without naming it bare. */
const GLOBAL_OBJECTS = ["globalThis", "window", "self", "global"]

/** What can stand around an expression and leave its value as it is. */
const WRAPPERS = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
])

/**
 * @param {string} specifier - an import specifier.
 * @returns {string} the module it names, without the `node:` scheme or a subpath: `node:dns/promises` is `dns`.
 */
export function getModuleOf(specifier) {
  const bare = specifier.startsWith("node:") ? specifier.slice("node:".length) : specifier
  return bare.slice(0, bare.indexOf("/") === -1 ? bare.length : bare.indexOf("/"))
}

/** @type {import("eslint").Rule.RuleModule} */
export const NO_NETWORK = {
  meta: {
    type: "problem",
    docs: {
      description:
        "library source opens no network connection: no network module is imported and no network global is used",
    },
    schema: [],
    messages: {
      module:
        "`{{name}}` opens a network connection, and library source never does: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
      global:
        "`{{name}}` is a network global, and library source never uses one: accept the capability from the caller, or keep this in the executable boundary this rule does not cover.",
    },
  },
  create(context) {
    /**
     * @param {import("eslint").Rule.Node} node - what to report.
     * @param {"module" | "global"} messageId - which message.
     * @param {string} name - what was named.
     */
    const report = (node, messageId, name) => {
      context.report({ node, messageId, data: { name } })
    }
    const { getKey } = createReader(context)
    const { scopeManager } = context.sourceCode
    /**
     * The expressions that hold a global object, each with how it was reached, for the message. The walk below visits
     * one added on the way too, and each one once: `var g = g` names itself.
     * @type {Map<any, string>}
     */
    const holders = new Map()
    /**
     * @param {any} node - an expression that holds `navigator`, or the destructured property that takes it.
     * @returns {boolean} whether all it is used for is reading members that open no connection. Never for a property.
     */
    const getIsQuiet = (node) => {
      // The walk visits an expression added on the way too, and each one once, so a variable that names itself ends it.
      const held = new Set([node])
      for (const expression of held) {
        const { parent } = expression
        if (WRAPPERS.has(parent.type)) held.add(parent)
        else if (parent.object === expression) {
          if (!QUIET_NAVIGATOR_MEMBERS.includes(getKey(parent))) return false
        } else if (parent.type !== "VariableDeclarator") return false
        else if (parent.id.type === "ObjectPattern") {
          for (const property of parent.id.properties)
            if (!QUIET_NAVIGATOR_MEMBERS.includes(getKey(property))) return false
        } else if (parent.parent.parent.type === "ExportNamedDeclaration") return false
        else
          for (const variable of scopeManager.getDeclaredVariables(parent))
            for (const { identifier } of variable.references) held.add(identifier)
      }
      return true
    }
    /**
     * Judges one name taken from a global object.
     * @param {any} node - where it is taken.
     * @param {string} from - how the global object was reached.
     */
    const judge = (node, from) => {
      // A rest element has no key, and takes every global without naming one.
      const key = getKey(node)
      const name = `${from}.${key}`
      if (key === "navigator" && getIsQuiet(node)) return
      if (NETWORK_GLOBALS.includes(key)) report(node, "global", name)
      else if (GLOBAL_OBJECTS.includes(key)) holders.set(node, name)
    }
    /**
     * Follows an expression that holds a global object to each name taken from it.
     * @param {any} node - the expression.
     * @param {string} from - how the global object was reached.
     */
    const follow = (node, from) => {
      const { parent } = node
      if (WRAPPERS.has(parent.type)) holders.set(parent, from)
      else if (parent.object === node) judge(parent, from)
      else if (parent.type === "VariableDeclarator") {
        if (parent.id.type === "ObjectPattern")
          for (const property of parent.id.properties) judge(property, from)
        for (const variable of scopeManager.getDeclaredVariables(parent))
          for (const { identifier, init } of variable.references)
            if (parent.id.type === "Identifier" && !init) holders.set(identifier, identifier.name)
      }
    }
    return {
      ...createSpecifierListeners(context, (node, specifier) => {
        const name = getModuleOf(specifier)
        if (
          NETWORK_MODULES.includes(name) ||
          NETWORK_PACKAGES.includes(name) ||
          /^https?:/u.test(specifier)
        )
          report(node, "module", specifier)
      }),
      "Program:exit"() {
        // A global declared to ESLint (`languageOptions.globals`) resolves to a variable of the
        // global scope. An undeclared one is left unresolved, in `through`. A library reaching for
        // either is the finding.
        const scope = /** @type {import("eslint").Scope.Scope} */ (scopeManager.globalScope)
        for (const name of [...NETWORK_GLOBALS, ...GLOBAL_OBJECTS]) {
          const declared = scope.set.get(name)?.references ?? []
          const undeclared = scope.through.filter((reference) => reference.identifier.name === name)
          for (const { identifier } of [...declared, ...undeclared]) {
            if (GLOBAL_OBJECTS.includes(name)) holders.set(identifier, name)
            else if (identifier.parent.type === "TSTypeQuery") continue
            else if (name !== "navigator" || !getIsQuiet(identifier))
              report(identifier, "global", name)
          }
        }
        for (const [node, from] of holders) follow(node, from)
      },
    }
  },
}
