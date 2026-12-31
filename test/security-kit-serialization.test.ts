// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import { deserialize as v8Deserialize } from "node:v8"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  listXmlDeserializationCases,
  type SerializationOptions,
} from "../security/serialization/index.js"
import type { Case } from "../security/types.js"

// ---- a toy XML reader, secure and flawed ----

/** The text outside every tag: what follows the first `>` after each `<`. */
const strip = (s: string): string =>
  s
    .split("<")
    .map((piece, index) => (index === 0 ? piece : piece.slice(piece.indexOf(">") + 1)))
    .join("")

function secureXml(xml: string): { text: string } {
  if (/<!DOCTYPE/iu.test(xml)) throw new Error("DOCTYPE refused")
  return { text: strip(xml.replace(/<\?xml[^>]*\?>/u, "")) }
}

async function load(location: string): Promise<string> {
  if (location.startsWith("http")) return (await fetch(location)).text()
  return readFileSync(location.startsWith("file:") ? fileURLToPath(location) : location, "utf8")
}

/** Resolves external entities, external DTDs and XInclude, expands entities, and reports the DOCTYPE. */
async function getFlawedXml(xml: string): Promise<Record<string, string>> {
  const entities: Record<string, string> = {}
  const declared =
    /<!ENTITY\s+(%\s+)?(\w+)\s+(?:(SYSTEM|PUBLIC)\s+(?:"[^"]*"\s+)?"([^"]*)"|"([^"]*)")\s*>/gu
  let source = xml
  const dtd = /<!DOCTYPE\s+\w+\s+(?:SYSTEM|PUBLIC)\s+(?:"[^"]*"\s+)?"([^"]*)"\s*>/u.exec(xml)
  if (dtd?.[1] !== undefined) source += await load(dtd[1])
  for (const m of source.matchAll(declared)) {
    const name = m[2]!
    entities[name] = m[3] !== undefined ? await load(m[4]!) : (m[5] ?? "")
  }
  let body = xml.replace(/<\?xml[^>]*\?>/u, "").replace(/<!DOCTYPE[^[>]*(\[[\s\S]*?\])?\s*>/u, "")
  for (const inc of [...body.matchAll(/<xi:include[^>]*href="([^"]*)"[^>]*\/>/gu)])
    body = body.replace(inc[0], await load(inc[1]!))
  for (let i = 0; i < 20; i += 1)
    body = body.replace(/&(\w+);/gu, (m, n: string) => entities[n] ?? m)
  const out: Record<string, string> = { text: strip(body) }
  const doctype = /<!DOCTYPE\s+(\w+)/u.exec(xml)
  if (doctype?.[1] !== undefined) out["doctype"] = doctype[1]
  return out
}

// ---- toy JSON readers ----

const secureJson = (text: string): unknown =>
  JSON.parse(text, (k, v: unknown) => {
    if (k === "__proto__") return undefined
    if (typeof v === "number" && !Number.isFinite(v)) throw new Error("number out of range")
    return v
  })

const getBare = (text: string): unknown => JSON.parse(text)

const merge = (t: Record<string, unknown>, s: Record<string, unknown>): Record<string, unknown> => {
  if (typeof s !== "object" || s === null) return t
  for (const k in s) {
    const v = s[k]
    if (typeof v === "object" && v !== null) {
      t[k] ??= {}
      merge(t[k] as Record<string, unknown>, v as Record<string, unknown>)
    } else t[k] = v
  }
  return t
}
const getMerging = (text: string): unknown => merge({}, JSON.parse(text) as Record<string, unknown>)
const getDupToList = (text: string): unknown =>
  JSON.parse(text.replace(/"role":("[^"]*"),"role":("[^"]*")/u, '"role":[$1,$2]'))
const getSlowOnDeep = (text: string): unknown => {
  if (text.startsWith("[[[") || text.startsWith('{"a":{"a":')) {
    const end = Date.now() + 400
    while (Date.now() < end) {
      /* a parser that is quadratic in depth */
    }
  }
  return JSON.parse(text)
}
const getReviving = (text: string): unknown =>
  JSON.parse(text, (_k, v: unknown) => {
    if (typeof v === "object" && v !== null && (v as { __type?: unknown }).__type === "Function") {
      const f = new Function((v as { body: string }).body)
      f()
      return f
    }
    if (typeof v === "string" && v.startsWith("_$$ND_FUNC$$_"))
      return new Function(`return ${v.slice(13)}`)
    return v
  })

/** Revives tagged objects into class instances on purpose, and never runs anything the input names. */
class Tagged {
  constructor(readonly tag: string) {}
}
const getRevivingTypes = (text: string): unknown =>
  JSON.parse(text, (_k, v: unknown) =>
    typeof v === "object" && v !== null && typeof (v as { __type?: unknown }).__type === "string"
      ? new Tagged((v as { __type: string }).__type)
      : v,
  )

// ---- toy bytes and YAML readers ----

const secureBytes = (bytes: Uint8Array): unknown =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
const getFlawedBytes = (bytes: Uint8Array): unknown => v8Deserialize(Buffer.from(bytes))

const secureYaml = (text: string): unknown => {
  if (/!|&\w|\*\w|<<|__proto__|constructor/u.test(text)) throw new Error("YAML feature refused")
  return { text }
}
const getFlawedYaml = (text: string): unknown => {
  const fn = /!!js\/function\s+"([^"]*)"/u.exec(text)
  if (fn?.[1] !== undefined) {
    const f = new Function(fn[1])
    f()
    return { a: f }
  }
  if (/__proto__:|constructor:/u.test(text))
    return merge({}, JSON.parse('{"__proto__":{"kitPolluted":"x"}}') as Record<string, unknown>)
  if (text.includes("&a0")) {
    let list: unknown = Array.from({ length: 9 }, () => "x")
    for (let i = 1; i <= 5; i += 1) list = Array.from({ length: 9 }, () => list)
    return { l: list }
  }
  if (text.includes("!ruby") || text.includes("!!python")) return { a: new Map([["tag", text]]) }
  return { text }
}

const run = async (cases: Case[]): Promise<Map<string, string | true>> => {
  const out = new Map<string, string | true>()
  for (const c of cases) {
    const r = await c.run()
    out.set(c.id, r.ok ? true : `${r.observed} || ${r.fix}`)
  }
  return out
}

const SMALL: Partial<SerializationOptions> = {
  budgetMs: 150,
  maxExpansionBytes: 10_000,
  laughs: { levels: 4, fanout: 10 },
  quadratic: { entityLength: 1000, references: 50 },
}

const SECURE_OPTIONS: SerializationOptions = {
  ...SMALL,
  budgetMs: 5000,
  parse: secureXml,
  decodeSerialized: secureJson,
  decodeSerializedBytes: secureBytes,
  parseYaml: secureYaml,
  entries: { read: secureJson },
}

const XML_IDS = [
  "xxe-file",
  "xxe-url",
  "external-dtd",
  "xinclude",
  "billion-laughs",
  "quadratic-blowup",
  "doctype-present",
]
const JSON_IDS = [
  "json-proto-keys",
  "json-proto-keys-dropped",
  "json-duplicate-keys",
  "json-huge-numbers",
  "json-deep-nesting",
  "json-type-tags",
]
const ALL = [...XML_IDS, ...JSON_IDS, "v8-bytes", "yaml-tags", "entries-hostile-text"].map(
  (n) => `xml-deserialization/${n}`,
)

describe("listXmlDeserializationCases", () => {
  it("builds the cases for the entry points given, each with a source", () => {
    const list = listXmlDeserializationCases(SECURE_OPTIONS)
    expect(list.map((c) => c.id)).toEqual(ALL)
    for (const c of list) {
      expect(c.category).toBe("xml-deserialization")
      expect(c.sources.length).toBeGreaterThan(0)
    }
    expect(listXmlDeserializationCases({}).length).toBe(0)
    expect(listXmlDeserializationCases({ parse: secureXml }).map((c) => c.id)).toEqual(
      XML_IDS.map((n) => `xml-deserialization/${n}`),
    )
  })

  it("passes every case on secure readers, and leaves prototypes and globals as they were", async () => {
    const keys = Reflect.ownKeys(Object.prototype).length
    const r = await run(listXmlDeserializationCases(SECURE_OPTIONS))
    expect([...r].filter(([, v]) => v !== true)).toEqual([])
    expect(Reflect.ownKeys(Object.prototype).length).toBe(keys)
    expect(Object.hasOwn(globalThis, "__kitReviverRan")).toBe(false)
  }, 120_000)

  it("fails every XML case on a reader that resolves entities, DTDs and XInclude", async () => {
    const r = await run(listXmlDeserializationCases({ ...SMALL, parse: getFlawedXml }))
    for (const id of XML_IDS) {
      const v = r.get(`xml-deserialization/${id}`)
      expect(v, id).not.toBe(true)
      expect(String(v), id).toContain(" || ")
    }
  }, 180_000)

  const flawed: [string, SerializationOptions, string[]][] = [
    [
      "merging an untrusted object into a new one",
      { ...SMALL, decodeSerialized: getMerging },
      ["json-proto-keys"],
    ],
    [
      "a bare JSON.parse",
      { ...SMALL, decodeSerialized: getBare },
      ["json-proto-keys-dropped", "json-huge-numbers"],
    ],
    [
      "a reader that joins repeated keys into a list",
      { ...SMALL, decodeSerialized: getDupToList },
      ["json-duplicate-keys"],
    ],
    [
      "a reader that is slow on deep input",
      { ...SMALL, decodeSerialized: getSlowOnDeep },
      ["json-deep-nesting"],
    ],
    [
      "a reader that revives type tags",
      { ...SMALL, decodeSerialized: getReviving },
      ["json-type-tags"],
    ],
    [
      "V8 deserialization of untrusted bytes",
      { ...SMALL, decodeSerializedBytes: getFlawedBytes },
      ["v8-bytes"],
    ],
    [
      "a YAML reader that honours tags, merges and aliases",
      { ...SMALL, parseYaml: getFlawedYaml },
      ["yaml-tags"],
    ],
    [
      "an extra entry point that merges objects",
      { ...SMALL, entries: { loose: getMerging } },
      ["entries-hostile-text"],
    ],
  ]
  for (const [name, options, failing] of flawed)
    it(`catches ${name}`, async () => {
      const r = await run(listXmlDeserializationCases(options))
      for (const id of failing) {
        const v = r.get(`xml-deserialization/${id}`)
        expect(v, id).not.toBe(true)
        expect(String(v), id).toContain(" || ")
      }
      expect(Reflect.ownKeys(Object.prototype).filter((k) => String(k).startsWith("kit"))).toEqual(
        [],
      )
    }, 180_000)

  it("can accept own __proto__ keys and typed values when the package says so", async () => {
    const ids = listXmlDeserializationCases({
      ...SMALL,
      decodeSerialized: getBare,
      keepProtoKeys: true,
    }).map((c) => c.id)
    expect(ids).not.toContain("xml-deserialization/json-proto-keys-dropped")
    const r = await run(
      listXmlDeserializationCases({
        ...SMALL,
        decodeSerialized: getRevivingTypes,
        revivesTypes: true,
      }),
    )
    expect(r.get("xml-deserialization/json-type-tags")).toBe(true)
  })

  it("reports a parser that throws on plain XML as a failure, never a throw", async () => {
    const r = await run(
      listXmlDeserializationCases({
        ...SMALL,
        parse: () => {
          throw new Error("always")
        },
      }),
    )
    expect(r.get("xml-deserialization/doctype-present")).not.toBe(true)
  })
})
