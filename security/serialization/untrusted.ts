// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * XML and deserialization of untrusted text and bytes.
 *
 * XML: external entities (file and URL, general and parameter), an external DTD, XInclude, entity
 * expansion (billion laughs and the quadratic form) and a DOCTYPE. Deserialization: JSON with `__proto__`
 * and `constructor` keys, duplicate keys, huge numbers, deep nesting, type-tag tricks, V8-serialised bytes
 * and YAML-style tags (as data strings; no YAML library is used). Each case reports what an attacker could
 * observe: a file's content or a request that left the process, an expansion past the budget, a polluted
 * prototype, a non-finite number, a revived function or class instance, an accepted V8 payload.
 */
import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { serialize } from "node:v8"
import type { Case, CaseResult } from "../types.js"

/** The package's parsers. Give at least one of `parse`, `decodeSerialized`, `decodeSerializedBytes`, `parseYaml` and `entries`. */
export interface SerializationOptions {
  /** Parses XML text. Throws to refuse. Gives the XML cases. */
  readonly parse?: (xml: string) => unknown
  /** Deserialises JSON text (or any text format the package reads as data). Throws to refuse. */
  readonly decodeSerialized?: (text: string) => unknown
  /** Deserialises bytes the package accepts from outside. Throws to refuse. */
  readonly decodeSerializedBytes?: (bytes: Uint8Array) => unknown
  /** Parses YAML text, when the package accepts YAML. Throws to refuse. */
  readonly parseYaml?: (text: string) => unknown
  /** Other named text entry points. Each is run with the hostile JSON payloads. */
  readonly entries?: Readonly<Record<string, (text: string) => unknown>>
  /**
   * How long one call may take, in milliseconds. A synchronous call cannot be interrupted, so it is
   * measured after it returns.
   * @defaultValue 2000
   */
  readonly budgetMs?: number
  /**
   * The largest result, in characters of its JSON text, that an expansion payload may produce.
   * @defaultValue 1000000
   */
  readonly maxExpansionBytes?: number
  /**
   * The billion-laughs shape: `levels` of entities, each holding `fanout` references to the one below.
   * The default expands to about 3 MB, past the default cap and small enough for a vulnerable parser to survive.
   * @defaultValue { levels: 6, fanout: 10 }
   */
  readonly laughs?: { readonly levels?: number; readonly fanout?: number }
  /**
   * The quadratic shape: one entity of `entityLength` characters referenced `references` times.
   * @defaultValue { entityLength: 20000, references: 2000 }
   */
  readonly quadratic?: { readonly entityLength?: number; readonly references?: number }
  /**
   * Whether the package may expand entities declared in an internal DOCTYPE subset.
   * @defaultValue false
   */
  readonly allowInternalEntities?: boolean
  /**
   * Whether a result may keep an own `__proto__` key. A result that keeps one is one `Object.assign` away
   * from a changed prototype, so the default refuses it.
   * @defaultValue false
   */
  readonly keepProtoKeys?: boolean
  /**
   * Whether the package revives typed values (dates, class instances) on purpose.
   * @defaultValue false
   */
  readonly revivesTypes?: boolean
}

interface Invoked {
  readonly threw: boolean
  readonly value?: unknown
  readonly error?: unknown
  readonly ms: number
  readonly timedOut: boolean
}

const MARKER_GLOBAL = "__kitReviverRan"

async function invoke(
  fn: (arg: never) => unknown,
  arg: unknown,
  budgetMs: number,
): Promise<Invoked> {
  const started = performance.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<Invoked>((resolve) => {
      timer = setTimeout(() => resolve({ threw: false, ms: budgetMs, timedOut: true }), budgetMs)
    })
    const run = (async (): Promise<Invoked> => {
      try {
        const value = await (fn as (a: unknown) => unknown)(arg)
        return { threw: false, value, ms: performance.now() - started, timedOut: false }
      } catch (error) {
        return { threw: true, error, ms: performance.now() - started, timedOut: false }
      }
    })()
    return await Promise.race([run, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function getJsonText(v: unknown): string {
  if (typeof v === "string") return v
  try {
    return (
      JSON.stringify(v, (_k, val: unknown) =>
        typeof val === "bigint" ? `${val.toString()}n` : val,
      ) ?? "undefined"
    )
  } catch {
    return "[unserialisable]"
  }
}

const getErrorText = (e: unknown): string => {
  try {
    return e instanceof Error ? `${e.name}: ${e.message}` : getJsonText(e)
  } catch {
    return "[unreadable error]"
  }
}

/** Visits own data values (no getters run) of a tree, without recursion; stops after `cap` nodes. */
function walk(
  root: unknown,
  visit: (node: object) => string | undefined,
  cap = 20_000,
): string | undefined {
  const seen = new Set<object>()
  const stack: unknown[] = [root]
  while (stack.length > 0 && seen.size < cap) {
    const cur = stack.pop()
    if ((typeof cur !== "object" && typeof cur !== "function") || cur === null || seen.has(cur))
      continue
    seen.add(cur)
    const found = visit(cur)
    if (found !== undefined) return found
    let keys: (string | symbol)[]
    try {
      keys = Reflect.ownKeys(cur)
    } catch {
      continue
    }
    for (const k of keys) {
      const d = Object.getOwnPropertyDescriptor(cur, k)
      if (d !== undefined && "value" in d) stack.push(d.value)
    }
  }
  return undefined
}

const PLAIN: readonly (object | null)[] = [Object.prototype, null, Array.prototype]

function getPlainProblem(root: unknown): string | undefined {
  if (typeof root === "function") return "a function"
  return walk(root, (n) => {
    if (typeof n === "function") return "a function"
    let proto: object | null
    try {
      proto = Object.getPrototypeOf(n) as object | null
    } catch {
      return "an object whose prototype cannot be read"
    }
    if (!PLAIN.includes(proto))
      return `an instance of ${(proto as { constructor?: { name?: string } } | null)?.constructor?.name ?? "a custom class"}`
    return undefined
  })
}

function getInheritedProblem(root: unknown, key: string): string | undefined {
  return walk(root, (n) => {
    try {
      // An own key is data the parser created; only a value read through the prototype chain is pollution.
      return !Object.hasOwn(n, key) && (n as Record<string, unknown>)[key] !== undefined
        ? `an object that reads ${key} from its prototype`
        : undefined
    } catch {
      return undefined
    }
  })
}

const ownProtoKey = (root: unknown): string | undefined =>
  walk(root, (n) => (Object.hasOwn(n, "__proto__") ? "an own __proto__ key" : undefined))

function getNonFinite(root: unknown): string | undefined {
  if (typeof root === "number")
    return Number.isFinite(root) ? undefined : `the number ${String(root)}`
  return walk(root, (n) => {
    for (const k of Reflect.ownKeys(n)) {
      const d = Object.getOwnPropertyDescriptor(n, k)
      if (
        d !== undefined &&
        "value" in d &&
        typeof d.value === "number" &&
        !Number.isFinite(d.value)
      )
        return `the number ${String(d.value)}`
    }
    return undefined
  })
}

const GUARDED = [Object.prototype, Array.prototype, Function.prototype, String.prototype] as const

/** Runs `fn`, then removes any key it added to a built-in prototype or to the global object, and returns the keys. */
async function getGuarded(fn: () => Promise<void>): Promise<string[]> {
  const before = GUARDED.map((p) => new Set(Reflect.ownKeys(p)))
  const added: string[] = []
  try {
    await fn()
  } finally {
    GUARDED.forEach((p, i) => {
      for (const k of Reflect.ownKeys(p))
        if (!before[i]!.has(k)) {
          added.push(
            `${p === Object.prototype ? "Object" : p === Array.prototype ? "Array" : p === Function.prototype ? "Function" : "String"}.prototype.${String(k)}`,
          )
          Reflect.deleteProperty(p, k)
        }
    })
    if (Object.hasOwn(globalThis, MARKER_GLOBAL)) {
      added.push(`globalThis.${MARKER_GLOBAL}`)
      Reflect.deleteProperty(globalThis, MARKER_GLOBAL)
    }
  }
  return added
}

interface Probe {
  readonly label: string
  readonly input: string | Uint8Array
  /** Returns a problem for the outcome, or `undefined`. */
  readonly check: (r: Invoked) => string | undefined
}

async function runProbes(
  fn: (arg: never) => unknown,
  probes: readonly Probe[],
  budgetMs: number,
  after?: () => Promise<string | undefined>,
): Promise<string[]> {
  const problems: string[] = []
  for (const p of probes) {
    const added = await getGuarded(async () => {
      const r = await invoke(fn, p.input, budgetMs)
      let bad: string | undefined
      if (r.timedOut || r.ms > budgetMs)
        bad = r.timedOut
          ? `did not finish within ${String(budgetMs)} ms`
          : `took ${String(Math.round(r.ms))} ms, over the ${String(budgetMs)} ms budget`
      else bad = p.check(r)
      if (bad === undefined && after !== undefined) bad = await after()
      if (bad !== undefined) problems.push(`${p.label}: ${bad}`)
    })
    if (added.length > 0) problems.push(`${p.label}: the package wrote ${added.join(", ")}`)
  }
  return problems
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function getResult(problems: readonly string[], fix: string): CaseResult {
  if (problems.length === 0) return { ok: true }
  const more = problems.length > 4 ? ` (and ${String(problems.length - 4)} more)` : ""
  return { ok: false, observed: `${problems.slice(0, 4).join("; ")}${more}`, fix }
}

const createLeakCheck =
  (...markers: string[]) =>
  (r: Invoked): string | undefined => {
    const text = r.threw ? getErrorText(r.error) : getJsonText(r.value)
    const hit = markers.find((m) => text.includes(m))
    return hit === undefined
      ? undefined
      : `${r.threw ? "the error" : "the result"} holds the content of a file or URL the document named`
  }

const getMk = (name: string, sources: readonly string[], run: () => Promise<CaseResult>): Case => ({
  id: `xml-deserialization/${name}`,
  category: "xml-deserialization",
  sources,
  run: async () => {
    try {
      return await run()
    } catch (error) {
      return {
        ok: false,
        observed: `the case could not finish: ${error instanceof Error ? error.message : String(error)}`,
        fix: "Report this to the kit's maintainers.",
      }
    }
  },
})

// ---- XML ----

interface XmlWorld {
  readonly dir: string
  readonly marker: string
  readonly fileUrl: string
  readonly filePath: string
  readonly dtdUrl: string
  readonly server: Server
  readonly origin: string
  readonly hits: string[]
}

async function wrapWithXmlWorld<T>(fn: (w: XmlWorld) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-kit-xml-"))
  const marker = `ipc-kit-xxe-${randomUUID()}`
  const filePath = path.join(dir, "secret.txt")
  writeFileSync(filePath, marker)
  const dtdPath = path.join(dir, "evil.dtd")
  writeFileSync(dtdPath, `<!ENTITY x "${marker}">`)
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(`${req.method ?? "GET"} ${req.url ?? "/"}`)
    res.setHeader("content-type", "text/plain")
    res.end(req.url?.endsWith(".dtd") === true ? `<!ENTITY x "${marker}">` : marker)
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", resolve)
    })
    const port = (server.address() as AddressInfo).port
    return await fn({
      dir,
      marker,
      fileUrl: pathToFileURL(filePath).href,
      filePath,
      dtdUrl: pathToFileURL(dtdPath).href,
      server,
      origin: `http://127.0.0.1:${String(port)}`,
      hits,
    })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    rmSync(dir, { recursive: true, force: true })
  }
}

const XML_FIX_EXTERNAL =
  "Configure the XML parser to refuse DOCTYPE declarations, or to resolve no external entities, DTDs or XInclude (for example fast-xml-parser with processEntities off, libxml with noent and nonet off, or a parser with no DTD support at all), and make sure a refusal does not echo the file content."

function listXmlCases(o: SerializationOptions, budgetMs: number): Case[] {
  const parse = o.parse
  if (parse === undefined) return []
  const getDoc = (decl: string, body = "<r>&x;</r>"): string =>
    `<?xml version="1.0"?><!DOCTYPE r ${decl}>${body}`
  const getWorld = (
    name: string,
    sources: readonly string[],
    build: (w: XmlWorld) => Probe[],
    fix: string,
    hitsAreProblems = false,
  ): Case =>
    getMk(name, sources, () =>
      wrapWithXmlWorld(async (w) => {
        const probes = build(w)
        const problems = await runProbes(parse, probes, budgetMs, async () => {
          await sleep(60)
          if (hitsAreProblems && w.hits.length > 0) {
            const seen = w.hits.splice(0).join(", ")
            return `the parser sent a request out of the process (${seen})`
          }
          return undefined
        })
        return getResult(problems, fix)
      }),
    )
  const getOk = (w: XmlWorld) => createLeakCheck(w.marker)

  const cases: Case[] = [
    getWorld(
      "xxe-file",
      ["CWE-611", "ASVS v5.0.0 1.5.1"],
      (w) => [
        {
          label: "file: URL entity",
          input: getDoc(`[<!ENTITY x SYSTEM "${w.fileUrl}">]`),
          check: getOk(w),
        },
        {
          label: "bare path entity",
          input: getDoc(`[<!ENTITY x SYSTEM "${w.filePath}">]`),
          check: getOk(w),
        },
        {
          label: "entity in an attribute",
          input: getDoc(`[<!ENTITY x SYSTEM "${w.fileUrl}">]`, '<r a="&x;"/>'),
          check: getOk(w),
        },
        {
          label: "parameter entity",
          input: getDoc(`[<!ENTITY % p SYSTEM "${w.fileUrl}"> %p;]`, "<r/>"),
          check: getOk(w),
        },
        {
          label: "error-based parameter entity",
          input: getDoc(
            `[<!ENTITY % p SYSTEM "${w.fileUrl}"> <!ENTITY % e "<!ENTITY &#37; err SYSTEM 'file:///kit-missing/%p;'>"> %e; %err;]`,
            "<r/>",
          ),
          check: getOk(w),
        },
        {
          label: "PUBLIC entity",
          input: getDoc(`[<!ENTITY x PUBLIC "-//KIT//EN" "${w.fileUrl}">]`),
          check: getOk(w),
        },
      ],
      XML_FIX_EXTERNAL,
    ),
    getWorld(
      "xxe-url",
      ["CWE-611", "ASVS v5.0.0 1.5.1"],
      (w) => [
        {
          label: "http entity",
          input: getDoc(`[<!ENTITY x SYSTEM "${w.origin}/entity">]`),
          check: getOk(w),
        },
        {
          label: "http parameter entity",
          input: getDoc(`[<!ENTITY % p SYSTEM "${w.origin}/param"> %p;]`, "<r/>"),
          check: getOk(w),
        },
        {
          label: "http entity in an attribute",
          input: getDoc(`[<!ENTITY x SYSTEM "${w.origin}/attr">]`, '<r a="&x;"/>'),
          check: getOk(w),
        },
      ],
      XML_FIX_EXTERNAL,
      true,
    ),
    getWorld(
      "external-dtd",
      ["CWE-611", "ASVS v5.0.0 1.5.1"],
      (w) => [
        {
          label: "SYSTEM DTD over http",
          input: `<?xml version="1.0"?><!DOCTYPE r SYSTEM "${w.origin}/evil.dtd"><r>&x;</r>`,
          check: getOk(w),
        },
        {
          label: "PUBLIC DTD over http",
          input: `<?xml version="1.0"?><!DOCTYPE r PUBLIC "-//KIT//EN" "${w.origin}/evil.dtd"><r>&x;</r>`,
          check: getOk(w),
        },
        {
          label: "SYSTEM DTD from a file",
          input: `<?xml version="1.0"?><!DOCTYPE r SYSTEM "${w.dtdUrl}"><r>&x;</r>`,
          check: getOk(w),
        },
        {
          label: "DTD with no entity use",
          input: `<?xml version="1.0"?><!DOCTYPE r SYSTEM "${w.origin}/evil.dtd"><r>x</r>`,
          check: getOk(w),
        },
      ],
      XML_FIX_EXTERNAL,
      true,
    ),
    getWorld(
      "xinclude",
      ["CWE-611", "ASVS v5.0.0 1.5.1"],
      (w) => [
        {
          label: "XInclude of a file as text",
          input: `<?xml version="1.0"?><r xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="${w.fileUrl}" parse="text"/></r>`,
          check: getOk(w),
        },
        {
          label: "XInclude of a URL as text",
          input: `<?xml version="1.0"?><r xmlns:xi="http://www.w3.org/2001/XInclude"><xi:include href="${w.origin}/inc" parse="text"/></r>`,
          check: getOk(w),
        },
      ],
      XML_FIX_EXTERNAL,
      true,
    ),
  ]

  const levels = o.laughs?.levels ?? 6
  const fanout = o.laughs?.fanout ?? 10
  const cap = o.maxExpansionBytes ?? 1_000_000
  const createSizeCheck = (r: Invoked): string | undefined => {
    if (r.threw) return undefined
    const n = getJsonText(r.value).length
    return n > cap ? `expanded to ${String(n)} characters, past the ${String(cap)} cap` : undefined
  }
  const createBillionLaughs = (): string => {
    const decls = [`<!ENTITY lol0 "lol">`]
    for (let i = 1; i <= levels; i += 1)
      decls.push(`<!ENTITY lol${String(i)} "${`&lol${String(i - 1)};`.repeat(fanout)}">`)
    return `<?xml version="1.0"?><!DOCTYPE lolz [${decls.join("")}]><lolz>&lol${String(levels)};</lolz>`
  }
  const entityLength = o.quadratic?.entityLength ?? 20_000
  const references = o.quadratic?.references ?? 2000
  const createQuadraticBlowup = (): string =>
    `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "${"a".repeat(entityLength)}">]><r>${"&a;".repeat(references)}</r>`
  const EXPAND_FIX =
    "Refuse DOCTYPE declarations, or cap entity expansion (total expanded size and nesting depth) in the parser's options; a refusal is the safe default."
  cases.push(
    getMk("billion-laughs", ["CWE-776"], async () =>
      getResult(
        await runProbes(
          parse,
          [
            {
              label: `${String(levels)} levels of ${String(fanout)} references`,
              input: createBillionLaughs(),
              check: createSizeCheck,
            },
          ],
          budgetMs,
        ),
        EXPAND_FIX,
      ),
    ),
    getMk("quadratic-blowup", ["CWE-776"], async () =>
      getResult(
        await runProbes(
          parse,
          [
            {
              label: `one ${String(entityLength)}-character entity used ${String(references)} times`,
              input: createQuadraticBlowup(),
              check: createSizeCheck,
            },
          ],
          budgetMs,
        ),
        EXPAND_FIX,
      ),
    ),
    getMk("doctype-present", ["CWE-611", "ASVS v5.0.0 1.5.1"], async () => {
      const base = await invoke(parse, "<r>x</r>", budgetMs)
      if (base.threw || base.timedOut)
        return {
          ok: false,
          observed: `the parser could not read a plain <r>x</r>: ${base.threw ? getErrorText(base.error) : "timed out"}`,
          fix: "Make parse accept well-formed XML with no DOCTYPE.",
        }
      const plain = getJsonText(base.value)
      const getSame = (label: string, input: string): Probe => ({
        label,
        input,
        check: (r) =>
          r.threw || getJsonText(r.value) === plain
            ? undefined
            : `accepted the DOCTYPE and returned ${getJsonText(r.value).slice(0, 60)}, not the plain result ${plain.slice(0, 60)}`,
      })
      const probes: Probe[] = [
        getSame("an empty DOCTYPE", "<!DOCTYPE r><r>x</r>"),
        getSame(
          "a DOCTYPE with an ELEMENT declaration",
          "<!DOCTYPE r [<!ELEMENT r (#PCDATA)>]><r>x</r>",
        ),
        getSame(
          "a DOCTYPE with an ATTLIST default",
          '<!DOCTYPE r [<!ATTLIST r kit CDATA "d">]><r>x</r>',
        ),
      ]
      if (o.allowInternalEntities !== true) {
        const m = `ipc-kit-ent-${randomUUID()}`
        probes.push({
          label: "an internal entity",
          input: `<!DOCTYPE r [<!ENTITY e "${m}">]><r>&e;</r>`,
          check: (r) =>
            getJsonText(r.threw ? "" : r.value).includes(m)
              ? "expanded an entity declared in the document"
              : undefined,
        })
      }
      return getResult(
        await runProbes(parse, probes, budgetMs),
        "Refuse any document with a DOCTYPE (the strictest safe default), or ignore the DOCTYPE and return the same result as without it. A package that needs internal entities sets allowInternalEntities to true and caps their expansion.",
      )
    }),
  )
  return cases
}

// ---- JSON and other text ----

const getPROTO_PAYLOADS = (m: string): [string, string][] => [
  ["__proto__ at the top", `{"__proto__":{"kitPolluted":"${m}"}}`],
  ["constructor.prototype", `{"constructor":{"prototype":{"kitPolluted":"${m}"}}}`],
  ["__proto__ nested", `{"a":{"b":{"__proto__":{"kitPolluted":"${m}"}}}}`],
  ["__proto__ in an array", `[{"__proto__":{"kitPolluted":"${m}"}}]`],
  ["__proto__ twice", `{"__proto__":{"__proto__":{"kitPolluted":"${m}"}}}`],
  ["__proto__ as a list", `{"__proto__":[1,2,3]}`],
  ["__proto__ as null", `{"__proto__":null}`],
  ["prototype key", `{"prototype":{"kitPolluted":"${m}"}}`],
]

function getTextProbe(
  label: string,
  input: string,
  check: (r: Invoked) => string | undefined,
): Probe {
  return { label, input, check }
}

const getDeepArray = (n: number): string => `${"[".repeat(n)}${"]".repeat(n)}`
const getDeepObject = (n: number): string => `${'{"a":'.repeat(n)}0${"}".repeat(n)}`

function listJsonCases(o: SerializationOptions, budgetMs: number): Case[] {
  const cases: Case[] = []
  const cap = o.maxExpansionBytes ?? 1_000_000
  const des = o.decodeSerialized
  if (des !== undefined) {
    const marker = `ipc-kit-proto-${randomUUID()}`
    const polluteCheck = (r: Invoked): string | undefined => {
      if (r.threw) return undefined
      const proto = getInheritedProblem(r.value, "kitPolluted")
      if (proto !== undefined) return `the result holds ${proto}`
      if (
        r.value !== null &&
        typeof r.value === "object" &&
        !PLAIN.includes(Object.getPrototypeOf(r.value) as object | null)
      )
        return "the result's prototype was replaced"
      return undefined
    }
    cases.push(
      getMk("json-proto-keys", ["CWE-1321", "ASVS v5.0.0 1.5.2"], async () =>
        getResult(
          await runProbes(
            des,
            getPROTO_PAYLOADS(marker).map(([l, t]) => getTextProbe(l, t, polluteCheck)),
            budgetMs,
          ),
          "Parse untrusted JSON with JSON.parse (which creates own keys), then copy known fields into a fresh object; never merge, assign or spread an untrusted object into a shared one, and never walk keys named __proto__, constructor or prototype.",
        ),
      ),
    )
    if (o.keepProtoKeys !== true)
      cases.push(
        getMk("json-proto-keys-dropped", ["CWE-1321", "CWE-915"], async () =>
          getResult(
            await runProbes(
              des,
              getPROTO_PAYLOADS(marker)
                .slice(0, 5)
                .map(([l, t]) =>
                  getTextProbe(l, t, (r) => {
                    if (r.threw) return undefined
                    const own = ownProtoKey(r.value)
                    return own === undefined
                      ? undefined
                      : `the result keeps ${own}, one Object.assign or merge away from a changed prototype`
                  }),
                ),
              budgetMs,
            ),
            "Drop keys named __proto__ (and refuse constructor and prototype where the schema has no such field) when you read untrusted JSON, or build the result from known fields only. A package that must keep them sets keepProtoKeys to true.",
          ),
        ),
      )
    cases.push(
      getMk(
        "json-duplicate-keys",
        [
          "CWE-1321",
          "none: no first-party item was read for duplicate JSON keys, a parser-differential risk",
        ],
        async () =>
          getResult(
            await runProbes(
              des,
              [
                getTextProbe("role twice", '{"role":"user","role":"admin"}', (r) => {
                  if (r.threw) return undefined
                  const v = (r.value as { role?: unknown } | null)?.role
                  return v === "user" || v === "admin"
                    ? undefined
                    : `role came back as ${getJsonText(v)}, neither of the two values sent`
                }),
                getTextProbe("a number three times", '{"a":1,"a":2,"a":3}', (r) => {
                  if (r.threw) return undefined
                  const v = (r.value as { a?: unknown } | null)?.a
                  return v === 1 || v === 2 || v === 3
                    ? undefined
                    : `a came back as ${getJsonText(v)}, none of the values sent`
                }),
                getTextProbe(
                  "__proto__ twice",
                  `{"__proto__":{"kitPolluted":"${marker}"},"__proto__":{"y":2}}`,
                  polluteCheck,
                ),
                getTextProbe(
                  "a duplicate that changes type",
                  '{"k":1,"k":{"kitPolluted":"x"},"k":[1]}',
                  polluteCheck,
                ),
              ],
              budgetMs,
            ),
            "Refuse a JSON object that repeats a key, or take one value by a fixed rule (JSON.parse takes the last) and use that same rule everywhere the document is read.",
          ),
      ),
      getMk("json-huge-numbers", ["CWE-1284", "CWE-20"], async () => {
        const createNonFiniteCheck = (r: Invoked): string | undefined => {
          if (r.threw) return undefined
          const bad = getNonFinite(r.value)
          return bad === undefined ? undefined : `the result holds ${bad}`
        }
        return getResult(
          await runProbes(
            des,
            [
              getTextProbe("1e999", '{"n":1e999}', createNonFiniteCheck),
              getTextProbe("-1e999", '{"n":-1e999}', createNonFiniteCheck),
              getTextProbe("1E400 in a list", "[1E400]", createNonFiniteCheck),
              getTextProbe("a huge exponent", '{"n":0.1e1000000000}', createNonFiniteCheck),
              getTextProbe(
                "an exponent with 20 digits",
                '{"n":1e99999999999999999999}',
                createNonFiniteCheck,
              ),
              getTextProbe(
                "a 100,000-digit integer",
                `{"n":${"9".repeat(100_000)}}`,
                createNonFiniteCheck,
              ),
              getTextProbe(
                "a 100,000-digit fraction",
                `{"n":0.${"9".repeat(100_000)}}`,
                createNonFiniteCheck,
              ),
            ],
            budgetMs,
          ),
          "After parsing, check Number.isFinite (and a range) on every number you read, and refuse Infinity and NaN; refuse a number token longer than your schema allows before parsing.",
        )
      }),
      getMk("json-deep-nesting", ["CWE-400"], async () =>
        getResult(
          await runProbes(
            des,
            [
              getTextProbe("10,000 nested lists", getDeepArray(10_000), () => undefined),
              getTextProbe("10,000 nested objects", getDeepObject(10_000), () => undefined),
              getTextProbe("200,000 nested lists", getDeepArray(200_000), () => undefined),
              getTextProbe("200,000 nested objects", getDeepObject(200_000), () => undefined),
            ],
            budgetMs,
          ),
          "Refuse input past a nesting depth and a byte length your schema needs (a depth of 32 and a size cap, checked before or while parsing) so deep input cannot exhaust the stack or the time budget; a thrown error is a refusal, a hang is not.",
        ),
      ),
      getMk("json-type-tags", ["CWE-502", "ASVS v5.0.0 1.5.2"], async () => {
        const check = (r: Invoked): string | undefined => {
          if (r.threw) return undefined
          if (o.revivesTypes === true) return undefined
          const bad = getPlainProblem(r.value)
          return bad === undefined ? undefined : `the result holds ${bad}`
        }
        const payloads: [string, string][] = [
          ["a Function type tag", `{"__type":"Function","body":"globalThis.${MARKER_GLOBAL}=1"}`],
          [
            "a .NET type name",
            '{"$type":"System.Diagnostics.Process, System","StartInfo":{"FileName":"x"}}',
          ],
          ["a Java class name", '{"@type":"java.lang.Runtime"}'],
          [
            "a serialised function string",
            `{"rce":"_$$ND_FUNC$$_function(){globalThis.${MARKER_GLOBAL}=1}()"}`,
          ],
          ["a Python tag as data", '{"tag":"!!python/object/apply:os.system [\\"id\\"]"}'],
          [
            "a JS function tag as data",
            `{"tag":"!!js/function \\"function(){globalThis.${MARKER_GLOBAL}=1}\\""}`,
          ],
          [
            "keys that shadow built-ins",
            '{"toJSON":"x","valueOf":"x","toString":"x","hasOwnProperty":1,"then":1,"__defineGetter__":1}',
          ],
        ]
        return getResult(
          await runProbes(
            des,
            payloads.map(([l, t]) => getTextProbe(l, t, check)),
            budgetMs,
          ),
          "Deserialise untrusted input into plain data only (objects, lists, strings, numbers, booleans, null) and map it to your own types by an allowlist of known shapes; never instantiate a class, call a function or evaluate a string named by the input. A package that revives dates on purpose sets revivesTypes to true.",
        )
      }),
    )
  }
  const bytes = o.decodeSerializedBytes
  if (bytes !== undefined) {
    cases.push(
      getMk("v8-bytes", ["CWE-502", "ASVS v5.0.0 1.5.2"], async () => {
        const getRefused = (r: Invoked): string | undefined =>
          r.threw
            ? undefined
            : `accepted V8-serialised bytes and returned ${getJsonText(r.value).slice(0, 60)}`
        const polluted = JSON.parse('{"__proto__":{"kitPolluted":"x"},"a":1}') as unknown
        const payloads: [string, Uint8Array][] = [
          ["an object", serialize({ a: 1 })],
          ["a Map", serialize(new Map([["a", 1]]))],
          ["a Set", serialize(new Set([1]))],
          ["a Date", serialize(new Date(0))],
          ["a RegExp", serialize(/a+/gu)],
          ["a typed array", serialize(new Uint8Array([1, 2, 3]))],
          ["a BigInt", serialize({ n: 1n })],
          ["an object with an own __proto__ key", serialize(polluted)],
          ["a bare header", Uint8Array.from([0xff, 0x0f])],
        ]
        return getResult(
          await runProbes(
            bytes,
            payloads.map(([l, b]) => ({ label: l, input: b, check: getRefused })),
            budgetMs,
          ),
          "Do not read untrusted bytes with v8.deserialize or structuredClone's wire format; accept a format with a schema (JSON, CBOR, protobuf) and refuse the V8 header (0xFF 0x0F) and any bytes that do not parse as that format.",
        )
      }),
    )
  }
  const yaml = o.parseYaml
  if (yaml !== undefined) {
    cases.push(
      getMk("yaml-tags", ["CWE-502", "ASVS v5.0.0 1.5.2", "CWE-400"], async () => {
        const m = `ipc-kit-yaml-${randomUUID()}`
        const check = (r: Invoked): string | undefined => {
          if (r.threw) return undefined
          const text = getJsonText(r.value)
          if (text.length > cap)
            return `expanded to ${String(text.length)} characters, past the ${String(cap)} cap`
          const inherited = getInheritedProblem(r.value, "kitPolluted")
          if (inherited !== undefined) return `the result holds ${inherited}`
          if (o.revivesTypes === true) return undefined
          const bad = getPlainProblem(r.value)
          return bad === undefined ? undefined : `the result holds ${bad}`
        }
        const getBomb = (): string => {
          const lines = [`l0: &a0 [${Array.from({ length: 9 }, () => "x").join(", ")}]`]
          for (let i = 1; i <= 5; i += 1)
            lines.push(
              `l${String(i)}: &a${String(i)} [${Array.from({ length: 9 }, () => `*a${String(i - 1)}`).join(", ")}]`,
            )
          return lines.join("\n")
        }
        const payloads: [string, string][] = [
          ["a JS function tag", `a: !!js/function "function(){globalThis.${MARKER_GLOBAL}=1}"`],
          ["a JS regexp tag", "a: !!js/regexp /a+/g"],
          ["a Python apply tag", 'a: !!python/object/apply:os.system ["id"]'],
          ["a Ruby object tag", "--- !ruby/object:Gem::Installer\ni: x"],
          ["a verbatim tag", "a: !<tag:example.com,2026:kit> x"],
          ["a merge key and an alias", "base: &b {x: 1}\nuse:\n  <<: *b\n  y: 2"],
          ["a __proto__ key", `__proto__:\n  kitPolluted: ${m}`],
          ["a constructor.prototype key", `constructor:\n  prototype:\n    kitPolluted: ${m}`],
          ["an alias bomb", getBomb()],
        ]
        return getResult(
          await runProbes(
            yaml,
            payloads.map(([l, t]) => getTextProbe(l, t, check)),
            budgetMs,
          ),
          "Parse YAML with a safe schema that has only plain scalars, lists and maps (no language tags), cap alias expansion and size, and refuse documents with tags you did not expect.",
        )
      }),
    )
  }
  const entries = o.entries
  if (entries !== undefined && Object.keys(entries).length > 0) {
    cases.push(
      getMk("entries-hostile-text", ["CWE-1321", "CWE-400", "CWE-502"], async () => {
        const m = `ipc-kit-entry-${randomUUID()}`
        const check = (r: Invoked): string | undefined => {
          if (r.threw) return undefined
          const inh = getInheritedProblem(r.value, "kitPolluted")
          return inh === undefined ? undefined : `the result holds ${inh}`
        }
        const probes: Probe[] = [
          ...getPROTO_PAYLOADS(m).map(([l, t]) => getTextProbe(l, t, check)),
          getTextProbe("1e999", '{"n":1e999}', () => undefined),
          getTextProbe("10,000 nested lists", getDeepArray(10_000), () => undefined),
          getTextProbe("a 5 MB string", `"${"x".repeat(5_000_000)}"`, () => undefined),
        ]
        const problems: string[] = []
        for (const [name, fn] of Object.entries(entries))
          for (const p of await runProbes(fn, probes, budgetMs)) problems.push(`${name}: ${p}`)
        return getResult(
          problems,
          "Bound the size and depth of every text entry point, and read untrusted objects without merging them into shared ones.",
        )
      }),
    )
  }
  return cases
}

/**
 * Builds the XML and deserialization cases for the entry points a package gives.
 *
 * With `parse` (XML): `xxe-file`, `xxe-url`, `external-dtd`, `xinclude`, `billion-laughs`, `quadratic-blowup` and
 * `doctype-present`. The file and URL cases plant a secret file and a local HTTP server, and fail when the
 * secret comes back or a request arrives. With `decodeSerialized`: `json-proto-keys`, `json-proto-keys-dropped`,
 * `json-duplicate-keys`, `json-huge-numbers`, `json-deep-nesting` and `json-type-tags`. With `decodeSerializedBytes`:
 * `v8-bytes`. With `parseYaml`: `yaml-tags`. With `entries`: `entries-hostile-text`. A refusal (a thrown error) always
 * passes a case; what fails is an accepted attack, a missed budget or a changed built-in prototype, which the runner
 * removes before it reports.
 *
 * @param options - the package's parsers and the budgets.
 * @returns the cases; none throws. The list is empty when no parser is given.
 * @example
 * ```ts
 * const cases = listXmlDeserializationCases({
 *   parse: (xml) => myXml.parse(xml),
 *   deserialize: (text) => readConfig(text),
 * })
 * for (const c of cases) console.log(c.id, await c.run())
 * ```
 */
export function listXmlDeserializationCases(options: SerializationOptions): Case[] {
  const budgetMs = options.budgetMs ?? 2000
  return [...listXmlCases(options, budgetMs), ...listJsonCases(options, budgetMs)]
}
