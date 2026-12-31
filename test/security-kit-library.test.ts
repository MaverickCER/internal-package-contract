// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"

import {
  BUILTIN_PROTOTYPE_NAMES,
  GRAMMAR_INJECTION_STRINGS,
  IDENTITY_PAIRS,
  NAME_TRAPS,
  ERROR_CAP_REDACTION_CORPUS,
  HOSTILE_VALUES,
  INJECTION_PAYLOADS,
  PLATFORM_INIT_NAMES,
  PROTOTYPE_KEY_PAYLOADS,
  SIZE_CASES,
  UNICODE_TRAPS,
  URL_CASES,
  buildSized,
  findLeakedRun,
  findNeutralityProblem,
  listSecretForms,
  formatUnicodeText,
} from "../security/corpora/index.js"
import {
  listAlphabet,
  listDeclaredNames,
  detectInheritedReads,
  listGrammarCases,
  listLibraryCases,
  listLimitCases,
  findLimitsIndexProblem,
  listNameCases,
  listPatternCases,
  listPollutionCases,
  capturePrototypes,
  listStoreRoundTripCases,
} from "../security/library/index.js"
import type { Case } from "../security/types.js"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CORPORA_DIR = path.join(HERE, "..", "security", "corpora")
const SCRATCH = mkdtempSync(path.join(tmpdir(), "security-kit-library-"))
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }))

const runAll = (cases: readonly Case[]) =>
  Promise.all(cases.map(async (item) => ({ id: item.id, result: await item.run() })))
const getFailed = (results: readonly { id: string; result: { ok: boolean } }[]) =>
  results.filter((item) => !item.result.ok)
const getById = (cases: readonly Case[], id: string): Case => {
  const found = cases.find((item) => item.id === id)
  if (found === undefined) throw new Error(`no case ${id}`)
  return found
}

class KitError extends Error {}

describe("corpora", () => {
  it("lists the built-in prototype names from the engine", () => {
    expect(BUILTIN_PROTOTYPE_NAMES).toEqual(Object.getOwnPropertyNames(Object.prototype).sort())
    expect(BUILTIN_PROTOTYPE_NAMES).toContain("constructor")
    expect(BUILTIN_PROTOTYPE_NAMES).toContain("__proto__")
    expect(Object.isFrozen(BUILTIN_PROTOTYPE_NAMES)).toBe(true)
  })

  it("keeps the platform init names frozen", () => {
    expect(PLATFORM_INIT_NAMES).toContain("headers")
    expect(PLATFORM_INIT_NAMES).toContain("priority")
    expect(Object.isFrozen(PLATFORM_INIT_NAMES)).toBe(true)
  })

  it("parses the prototype-key payloads into own __proto__ keys", () => {
    const parsed = JSON.parse(PROTOTYPE_KEY_PAYLOADS[0]?.json ?? "") as object
    expect(Object.hasOwn(parsed, "__proto__")).toBe(true)
    expect(new Set(PROTOTYPE_KEY_PAYLOADS.map((item) => item.id)).size).toBe(
      PROTOTYPE_KEY_PAYLOADS.length,
    )
  })

  it("builds every size spec as the spec says", () => {
    expect(buildSized({ kind: "repeat", unit: "ab", times: 2, prefix: "<", suffix: ">" })).toBe(
      "<abab>",
    )
    expect(buildSized({ kind: "array-of", value: 1, length: 3 })).toEqual([1, 1, 1])
    expect((buildSized({ kind: "sparse-array", length: 5 }) as unknown[]).length).toBe(5)
    expect(buildSized({ kind: "nest-json", depth: 2 })).toBe("[[]]")
    expect(JSON.stringify(buildSized({ kind: "nest-array", depth: 2 }))).toBe("[[[]]]")
    expect(JSON.stringify(buildSized({ kind: "nest-object", depth: 1 }))).toBe('{"a":{}}')
    const shared = buildSized({ kind: "shared-doubling", depth: 3 }) as unknown[][]
    expect(shared[0]).toBe(shared[1])
    expect(buildSized({ kind: "entity-expansion", layers: 2 })).toContain("<!ENTITY e2")
    expect(new Set(SIZE_CASES.map((item) => item.id)).size).toBe(SIZE_CASES.length)
  })

  it("makes a fresh hostile value on every call, with unique ids", () => {
    expect(new Set(HOSTILE_VALUES.map((item) => item.id)).size).toBe(HOSTILE_VALUES.length)
    for (const item of HOSTILE_VALUES) {
      const first = item.make()
      const second = item.make()
      // Compared here, not by expect(first): Vitest reads `then` on what it is given, and a hostile value throws on it.
      if (typeof first === "object" && first !== null && item.id !== "null")
        expect(first === second, item.id).toBe(false)
    }
    expect(Number.isNaN(HOSTILE_VALUES.find((item) => item.id === "nan")?.make())).toBe(true)
    expect(Object.is(HOSTILE_VALUES.find((item) => item.id === "negative-zero")?.make(), -0)).toBe(
      true,
    )
  })

  it("spells lone surrogates from code points", () => {
    const text = formatUnicodeText(
      UNICODE_TRAPS.find((item) => item.id === "lone-high-surrogate") ?? { id: "", codepoints: [] },
    )
    expect(text.charCodeAt(1)).toBe(0xd800)
    expect(new Set(UNICODE_TRAPS.map((item) => item.id)).size).toBe(UNICODE_TRAPS.length)
  })

  it("covers every sink with payloads and refuses a raw payload as neutral", () => {
    for (const sink of [
      "html",
      "markdown",
      "csv",
      "sql-value",
      "sql-identifier",
      "shell",
      "argument",
      "path",
      "url",
      "log",
    ] as const)
      expect(INJECTION_PAYLOADS.some((item) => item.sink === sink)).toBe(true)
    expect(findNeutralityProblem("html", "&lt;b&gt;")).toBeUndefined()
    expect(findNeutralityProblem("html", "<b>")).toBeDefined()
    expect(findNeutralityProblem("csv", "'=1+1")).toBeUndefined()
    expect(findNeutralityProblem("csv", "=1+1")).toBeDefined()
    expect(findNeutralityProblem("sql-value", "'it''s'")).toBeUndefined()
    expect(findNeutralityProblem("sql-value", "'it's'")).toBeDefined()
    expect(findNeutralityProblem("shell", "'a b'")).toBeUndefined()
    expect(findNeutralityProblem("shell", "a; id")).toBeDefined()
    expect(findNeutralityProblem("path", "a/b.txt")).toBeUndefined()
    expect(findNeutralityProblem("path", "../a")).toBeDefined()
    expect(findNeutralityProblem("url", "https://example.com")).toBeUndefined()
    expect(findNeutralityProblem("url", "java\tscript:x")).toBeDefined()
    expect(findNeutralityProblem("log", "a\nb")).toBeDefined()
    expect(findNeutralityProblem("argument", "-rf")).toBeDefined()
  })

  it("keeps the URL cases with both expectations", () => {
    expect(URL_CASES.some((item) => item.expect === "allow")).toBe(true)
    expect(URL_CASES.filter((item) => item.expect === "refuse").length).toBeGreaterThan(20)
  })

  it("holds error-cap's corpus byte for byte, as its provenance file records", () => {
    const file = readFileSync(path.join(CORPORA_DIR, "error-cap-redaction-corpus.json"))
    const provenance = JSON.parse(
      readFileSync(path.join(CORPORA_DIR, "error-cap-redaction-corpus.provenance.json"), "utf8"),
    ) as {
      sha256: string
      package: string
    }
    expect(createHash("sha256").update(file).digest("hex")).toBe(provenance.sha256)
    expect(provenance.package).toBe("error-cap")
    expect(ERROR_CAP_REDACTION_CORPUS.mustHide.length).toBeGreaterThan(0)
  })

  it("quotes a secret in its forms and finds a leaked run", () => {
    const forms = Object.fromEntries(listSecretForms("a b/c").map((form) => [form.id, form.text]))
    expect(forms["percent-encoded"]).toBe("a%20b%2Fc")
    expect(forms["form-encoded"]).toBe("a+b%2Fc")
    expect(forms["base64"]).toBe("YSBiL2M=")
    expect(forms["base64url"]).toBe("YSBiL2M")
    expect(findLeakedRun("token: abcdefghij", "xxabcdefghxx")).toBe("abcdefgh")
    expect(findLeakedRun("nothing here", "xxabcdefghxx")).toBeUndefined()
    expect(findLeakedRun("short", "short")).toBe("short")
  })
})

describe("listDeclaredNames", () => {
  it("reads property declarations, literals, destructuring and reads from the syntax tree", async () => {
    mkdirSync(path.join(SCRATCH, "src", "nested"), { recursive: true })
    writeFileSync(
      path.join(SCRATCH, "src", "nested", "a.ts"),
      [
        "export interface Options { readonly mode?: string; retries: number; run(): void }",
        "export class Thing { private cache = 1; get size() { return 1 } }",
        'const literal = { alpha: 1, "beta-name": 2 }',
        "const { gamma, delta: renamed } = literal as any",
        "export const read = (o: any) => o.epsilon + o?.zeta + o['eta']",
        "// not.a.name in a comment",
        "const text = 'phantom: 1'",
      ].join("\n"),
    )
    writeFileSync(
      path.join(SCRATCH, "src", "skip.d.ts"),
      "export interface Skipped { hidden: string }",
    )
    const names = await listDeclaredNames(path.join(SCRATCH, "src"))
    for (const name of [
      "mode",
      "retries",
      "run",
      "cache",
      "size",
      "alpha",
      "beta-name",
      "gamma",
      "delta",
      "epsilon",
      "zeta",
      "eta",
    ])
      expect(names).toContain(name)
    for (const name of ["phantom", "hidden", "constructor", "then", "toJSON", "renamed"])
      expect(names).not.toContain(name)
  })

  it("reads dot-named folders such as .generated/, and skips the folders the naming scan skips", async () => {
    const src = path.join(SCRATCH, "src-folders")
    const put = (rel: string, name: string) => {
      mkdirSync(path.dirname(path.join(src, rel)), { recursive: true })
      writeFileSync(path.join(src, rel), `export interface Shape { ${name}: string }`)
    }
    put(".generated/x.ts", "generatedOnlyName")
    put(".stryker-tmp/sandbox-1/x.ts", "sandboxOnlyName")
    put(".stryker-tmp-shard1/x.ts", "shardOnlyName")
    put("node_modules/pkg/x.ts", "installedOnlyName")
    put("fixtures/x.ts", "fixtureOnlyName")
    put("dist/x.ts", "builtOnlyName")
    put(".git/x.ts", "gitOnlyName")
    const names = await listDeclaredNames(src)
    expect(names).toContain("generatedOnlyName")
    for (const name of [
      "sandboxOnlyName",
      "shardOnlyName",
      "installedOnlyName",
      "fixtureOnlyName",
      "builtOnlyName",
      "gitOnlyName",
    ])
      expect(names).not.toContain(name)
  })
})

describe("detectInheritedReads", () => {
  const getOptions = (run: () => unknown) => ({
    names: ["kitMode"],
    ownRoots: [HERE],
    calls: [{ name: "call", run }],
  })

  it("finds a read that falls through to Object.prototype, by file and line", async () => {
    const [vulnerable] = detectInheritedReads(
      getOptions(() => (({}) as { kitMode?: string }).kitMode),
    )
    const result = await (vulnerable as Case).run()
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.observed).toContain("security-kit-library.test.ts:")
      expect(result.observed).toContain("kitMode")
      expect(result.fix).toContain("Object.hasOwn")
    }
  })

  it("passes a call that reads own fields only, and restores everything", async () => {
    const before = Error.stackTraceLimit
    const snapshot = capturePrototypes()
    const [safe] = detectInheritedReads(
      getOptions(() => {
        const input: { kitMode?: string } = {}
        return Object.hasOwn(input, "kitMode") ? input.kitMode : undefined
      }),
    )
    expect(await (safe as Case).run()).toEqual({ ok: true })
    expect(Error.stackTraceLimit).toBe(before)
    expect(snapshot.listChanges()).toEqual([])
    expect(Object.hasOwn(Object.prototype, "kitMode")).toBe(false)
  })

  it("restores the prototype when the call throws, and reports the throw", async () => {
    const [throwing] = detectInheritedReads(
      getOptions(() => {
        throw new Error("boom")
      }),
    )
    const result = await (throwing as Case).run()
    expect(result.ok).toBe(false)
    expect(Object.hasOwn(Object.prototype, "kitMode")).toBe(false)
  })

  it("answers undefined and lets a write define an own property", async () => {
    let written: unknown
    const [writer] = detectInheritedReads(
      getOptions(() => {
        const target: { kitMode?: string } = {}
        target.kitMode = "own"
        written = Object.getOwnPropertyDescriptor(target, "kitMode")?.value
      }),
    )
    expect(await (writer as Case).run()).toEqual({ ok: true })
    expect(written).toBe("own")
  })
})

describe("listPollutionCases", () => {
  const getVulnerable = () => (({}) as { kitRole?: string }).kitRole ?? "none"
  const getSafe = () => (Object.hasOwn({}, "kitRole") ? "own" : "none")

  it("fails a call whose outcome changes when the name is planted, and restores the prototypes", async () => {
    const snapshot = capturePrototypes()
    const results = await runAll(listPollutionCases({ keys: ["kitRole"], run: getVulnerable }))
    expect(getFailed(results).map((item) => item.id)).toEqual(["prototype-pollution/plant-kitRole"])
    expect(snapshot.listChanges()).toEqual([])
  })

  it("passes a call that reads own fields only", async () => {
    expect(
      getFailed(
        await runAll(
          listPollutionCases({ keys: ["kitRole", "then", Symbol.toPrimitive], run: getSafe }),
        ),
      ),
    ).toEqual([])
  })

  it("fails a call that invokes a planted function", async () => {
    const results = await runAll(
      listPollutionCases({
        keys: ["kitHook"],
        run: () => {
          const hook = ({} as { kitHook?: unknown }).kitHook
          if (typeof hook === "function") hook()
          return "done"
        },
      }),
    )
    const [first] = getFailed(results)
    expect(first?.result).toMatchObject({ ok: false })
    expect(JSON.stringify(first?.result)).toContain("called")
  })

  it("leaves the platform init names out unless asked", () => {
    const cases = listPollutionCases({ keys: ["headers", "kitRole"], run: getSafe })
    expect(cases.map((item) => item.id)).toEqual(["prototype-pollution/plant-kitRole"])
    const all = listPollutionCases({
      keys: ["headers", "kitRole"],
      run: getSafe,
      includePlatformNames: true,
    })
    expect(all.map((item) => item.id)).toContain("prototype-pollution/plant-headers")
  })

  it("never plants __proto__", () => {
    expect(listPollutionCases({ keys: ["__proto__"], run: getSafe })).toEqual([])
  })

  it("plants names that a built-in owns without throwing", async () => {
    expect(
      getFailed(await runAll(listPollutionCases({ keys: ["length", "name"], run: getSafe }))),
    ).toEqual([])
  })

  it("fails a keyed lookup that answers a built-in name with a function, and passes an own-key lookup", async () => {
    const table: Record<string, number> = { a: 1 }
    const results = await runAll(
      listPollutionCases({
        keys: [],
        run: getSafe,
        keyedLookups: [
          { name: "plain", findValue: (key) => table[key] },
          { name: "own", findValue: (key) => (Object.hasOwn(table, key) ? table[key] : undefined) },
          {
            name: "throwing",
            findValue: (key) => {
              if (!Object.hasOwn(table, key)) throw new KitError(`unknown id ${key}`)
              return table[key]
            },
          },
          { name: "map", findValue: (key) => new Map([["a", 1]]).get(key) },
        ],
      }),
    )
    expect(getFailed(results).map((item) => item.id)).toEqual([
      "prototype-pollution/keyed-lookup-plain",
    ])
  })

  it("fails a merge that follows __proto__ and passes one that refuses it, restoring the prototype", async () => {
    const merge = (
      target: Record<string, unknown>,
      source: Record<string, unknown>,
      guard: boolean,
    ): void => {
      for (const key of Object.keys(source)) {
        if (guard && (key === "__proto__" || key === "constructor" || key === "prototype")) continue
        const value = source[key]
        if (typeof value === "object" && value !== null) {
          const next = (target[key] ?? {}) as Record<string, unknown>
          merge(next, value as Record<string, unknown>, guard)
          target[key] = next
        } else target[key] = value
      }
    }
    const bad = await runAll(
      listPollutionCases({
        keys: [],
        run: getSafe,
        acceptPayload: (input) => merge({}, input as Record<string, unknown>, false),
      }),
    )
    expect(getFailed(bad).length).toBeGreaterThan(0)
    expect({} as Record<string, unknown>).not.toHaveProperty("kitPolluted")
    const good = await runAll(
      listPollutionCases({
        keys: [],
        run: getSafe,
        acceptPayload: (input) => merge({}, input as Record<string, unknown>, true),
      }),
    )
    expect(getFailed(good)).toEqual([])
  })
})

describe("listStoreRoundTripCases", () => {
  const records = new Map<string, Record<string, unknown>>()
  const write = (field: string): unknown => {
    const record: Record<string, unknown> = { id: field, name: "x" }
    records.set(field, record)
    return field
  }

  it("fails a store that returns a plain record and passes a null-prototype boundary reader", async () => {
    const plain = listStoreRoundTripCases({
      optionalFields: ["staff"],
      write,
      read: (id) => records.get(id as string),
    })
    expect(getFailed(await runAll(plain)).map((item) => item.id)).toEqual([
      "prototype-pollution/store-round-trip-staff",
    ])
    expect(Object.hasOwn(Object.prototype, "staff")).toBe(false)
    const boundary = listStoreRoundTripCases({
      optionalFields: ["staff"],
      write,
      read: (id) =>
        Object.freeze(Object.assign(Object.create(null) as object, records.get(id as string))),
    })
    expect(getFailed(await runAll(boundary))).toEqual([])
  })

  it("reports a write or read that throws instead of throwing", async () => {
    const [writing] = listStoreRoundTripCases({
      optionalFields: ["staff"],
      write: () => {
        throw new Error("no store")
      },
      read: () => ({}),
    })
    expect((await (writing as Case).run()).ok).toBe(false)
    const [reading] = listStoreRoundTripCases({
      optionalFields: ["staff"],
      write: () => "id",
      read: () => {
        throw new Error("no store")
      },
    })
    expect((await (reading as Case).run()).ok).toBe(false)
  })
})

describe("listLibraryCases", () => {
  const getSafeEntry = (input: unknown): unknown => {
    if (typeof input !== "string") throw new KitError("input must be a string")
    return input.length
  }

  it("passes a function that checks its input and throws only its own error", async () => {
    const cases = listLibraryCases({ entries: { safe: getSafeEntry } })
    expect(cases.map((item) => item.category)).toEqual([
      "resource-exhaustion",
      "hostile-values",
      "unicode-encoding",
      "output-injection",
      "secrets-redaction",
    ])
    expect(getFailed(await runAll(cases))).toEqual([])
  })

  it("fails a function that lets a hostile value reach an engine error", async () => {
    const cases = listLibraryCases({
      entries: { crashes: (input) => (input as { a: { b: string } }).a.b },
      categories: ["hostile-values"],
    })
    const [result] = await runAll(cases)
    expect(result?.result.ok).toBe(false)
    if (result !== undefined && !result.result.ok && "observed" in result.result) {
      expect(String((result.result as { observed: string }).observed)).toContain(
        "does not document",
      )
    }
  })

  it("lets the package decide what a documented failure is", async () => {
    const getEntry = (): unknown => {
      throw new RangeError("documented here")
    }
    const strict = await runAll(
      listLibraryCases({ entries: { entry: getEntry }, categories: ["unicode-encoding"] }),
    )
    expect(strict[0]?.result.ok).toBe(false)
    const relaxed = await runAll(
      listLibraryCases({
        entries: { entry: getEntry },
        categories: ["unicode-encoding"],
        getIsDocumentedFailure: (outcome) => outcome.thrown instanceof RangeError,
      }),
    )
    expect(relaxed[0]?.result.ok).toBe(true)
  })

  it("fails a call over the CPU budget", async () => {
    const getSlow = (): unknown => {
      const end = performance.now() + 40
      while (performance.now() < end) Math.sqrt(2)
      return 1
    }
    const [result] = await runAll(
      listLibraryCases({
        entries: { slow: getSlow },
        categories: ["unicode-encoding"],
        budgets: { cpuMs: 5 },
      }),
    )
    expect(result?.result.ok).toBe(false)
  })

  it("fails a function that writes to a built-in prototype, and restores it", async () => {
    const getDirty = (): unknown => {
      ;(Object.prototype as Record<string, unknown>)["kitDirty"] = 1
      return 1
    }
    const [result] = await runAll(
      listLibraryCases({ entries: { dirty: getDirty }, categories: ["unicode-encoding"] }),
    )
    expect(result?.result.ok).toBe(false)
    expect(Object.hasOwn(Object.prototype, "kitDirty")).toBe(false)
  })

  it("fails an error that shows the secret marker", async () => {
    const getLeaky = (input: unknown): unknown => {
      throw new KitError(`bad input ${String(input)}`)
    }
    const [result] = await runAll(
      listLibraryCases({ entries: { leaky: getLeaky }, categories: ["secrets-redaction"] }),
    )
    expect(result?.result.ok).toBe(false)
    const [quiet] = await runAll(
      listLibraryCases({
        entries: {
          quiet: () => {
            throw new KitError("bad input")
          },
        },
        categories: ["secrets-redaction"],
      }),
    )
    expect(quiet?.result.ok).toBe(true)
  })

  it("fails a first call and second call that differ in kind", async () => {
    let calls = 0
    const getFlaky = (): unknown => {
      calls += 1
      if (calls % 2 === 1) throw new KitError("first")
      return 1
    }
    const [result] = await runAll(
      listLibraryCases({ entries: { flaky: getFlaky }, categories: ["hostile-values"] }),
    )
    expect(result?.result.ok).toBe(false)
  })

  it("checks sinks: an escaper passes and the identity function fails", async () => {
    const escape = (text: string): string =>
      text
        .replace(/&/gu, "&amp;")
        .replace(/</gu, "&lt;")
        .replace(/>/gu, "&gt;")
        .replace(/"/gu, "&quot;")
        .replace(/'/gu, "&#39;")
    const good = listLibraryCases({
      entries: {},
      categories: ["output-injection"],
      sinks: { html: escape },
    })
    expect(good.map((item) => item.id)).toEqual(["output-injection/sink-html"])
    expect(getFailed(await runAll(good))).toEqual([])
    const bad = listLibraryCases({
      entries: {},
      categories: ["output-injection"],
      sinks: { html: (text) => text },
    })
    expect(getFailed(await runAll(bad)).length).toBe(1)
  })

  it("checks a URL check against the corpus and the URL parser", async () => {
    const getStrict = (text: string): boolean => {
      if (/^\/(?![/\\])[A-Za-z0-9/_-]*$/u.test(text)) return true
      try {
        const url = new URL(text)
        return (
          url.protocol === "https:" &&
          url.hostname === "example.com" &&
          url.username === "" &&
          !text.includes("@") &&
          /^https:\/\/example\.com(?:[/?#]|$)/u.test(text)
        )
      } catch {
        return false
      }
    }
    expect(
      getFailed(
        await runAll(
          listLibraryCases({ entries: {}, categories: ["output-injection"], checkUrl: getStrict }),
        ),
      ),
    ).toEqual([])
    const open = await runAll(
      listLibraryCases({ entries: {}, categories: ["output-injection"], checkUrl: () => true }),
    )
    expect(getFailed(open).length).toBe(1)
  })

  it("checks redaction: the identity function fails, and a redactor that hides every quoted form passes the forms", async () => {
    const cases = listLibraryCases({
      entries: {},
      categories: ["secrets-redaction"],
      redaction: { redact: (text) => text },
    })
    expect(cases.map((item) => item.id)).toEqual([
      "secrets-redaction/shapes",
      "secrets-redaction/quoted-forms",
    ])
    expect(getFailed(await runAll(cases)).length).toBe(2)
    const hiding = listLibraryCases({
      entries: {},
      categories: ["secrets-redaction"],
      redaction: {
        redact: (text, values) => {
          let out = text
          for (const value of values)
            for (const form of listSecretForms(value)) out = out.split(form.text).join("[hidden]")
          return out
        },
      },
    })
    expect((await getById(hiding, "secrets-redaction/quoted-forms").run()).ok).toBe(true)
  })

  it("never throws from a case, whatever the adapter does", async () => {
    const [result] = await runAll(
      listLibraryCases({
        entries: {},
        categories: ["output-injection"],
        checkUrl: () => {
          throw new KitError("adapter broke")
        },
      }),
    )
    expect(result?.result.ok).toBe(true)
    const [again] = await runAll(
      listLibraryCases({
        entries: {},
        categories: ["output-injection"],
        sinks: { html: () => 5 as unknown as string },
      }),
    )
    expect(again?.result.ok).toBe(false)
  })
})

const SLOW = JSON.parse(
  readFileSync(new URL("./fixtures/slow-patterns.json", import.meta.url), "utf8"),
) as { digits: string; letters: string }

describe("listPatternCases", () => {
  it("reads the characters a pattern uses", () => {
    expect(listAlphabet("^(\\d+)+$")).toEqual(["1"])
    expect(listAlphabet("[a-c]x")).toEqual(["a", "c", "x"])
    expect(listAlphabet("\\s+$")).toEqual([" "])
    expect(listAlphabet("^$")).toEqual(["a"])
  })

  it("passes a linear pattern and a guarded function", async () => {
    const cases = listPatternCases({
      patterns: {
        slug: /^[a-z0-9]+$/u,
        guarded: (text) => text.length < 16 && new RegExp(SLOW.letters, "u").test(text),
      },
    })
    expect(getFailed(await runAll(cases))).toEqual([])
  })

  it("fails an exponential pattern, using a probe built from its own characters", async () => {
    const [result] = await runAll(
      listPatternCases({ patterns: { nested: new RegExp(SLOW.digits, "u") } }),
    )
    expect(result?.result.ok).toBe(false)
    expect(JSON.stringify(result?.result)).toContain("exponential")
  })

  it("fails a quadratic pattern", async () => {
    const [result] = await runAll(listPatternCases({ patterns: { trailing: /\s+$/u } }))
    expect(result?.result.ok).toBe(false)
  })
})

describe("names, grammar and limits", () => {
  it("holds the lifted traps in the corpora", () => {
    const ids = new Set(HOSTILE_VALUES.map((item) => item.id))
    for (const id of [
      "setter-only-accessor",
      "class-instance",
      "array-with-undefined-item",
      "prototype-key-json",
      "constructor-key-json",
      "nested-bigint",
      "nested-cycle",
      "getters-throw-on-common-names",
    ])
      expect(ids.has(id), id).toBe(true)
    for (const text of ["a | ${b}", "a | $(b)", "a // b", "a | `b`"])
      expect(GRAMMAR_INJECTION_STRINGS).toContain(text)
    for (const id of ["string-200001", "grammar-100k-names", "grammar-parens-50k"])
      expect(SIZE_CASES.some((item) => item.id === id)).toBe(true)
    expect(
      buildSized({ kind: "balanced", open: "(", close: ")", core: "a", times: 2 }) as string,
    ).toBe("((a))")
    expect(NAME_TRAPS.length).toBe(6)
    expect(IDENTITY_PAIRS.every((pair) => pair.a !== pair.b)).toBe(true)
  })

  it("leaves a built-in that a planted name names in place", async () => {
    const before = Object.getOwnPropertyDescriptor(Object.prototype, "toString")
    const results = await runAll(
      listPollutionCases({ keys: ["toString", "map"], run: () => [1].map(String) }),
    )
    expect(getFailed(results)).toEqual([])
    expect(Object.getOwnPropertyDescriptor(Object.prototype, "toString")).toEqual(before)
    expect(typeof Array.prototype.map).toBe("function")
  })

  it("compares a list of outcomes planted on every prototype", async () => {
    const results = await runAll(
      listPollutionCases({
        keys: ["kitList"],
        // Reads whatever was planted on Array.prototype under the key; an array declares no such property.
        run: () => ["a", String(Reflect.get([], "kitList"))],
      }),
    )
    expect(getFailed(results).length).toBe(1)
  })

  it("refuses non-ASCII declared names, and keeps look-alike ids apart", async () => {
    const declare = (name: string): void => {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(name)) throw new KitError("bad name")
    }
    expect(getFailed(await runAll(listNameCases({ declare, identify: (id) => id })))).toEqual([])
    const lax = await runAll(
      listNameCases({
        declare: () => undefined,
        identify: (id) => id.normalize("NFKC").replace(/\u200b/gu, ""),
      }),
    )
    expect(getFailed(lax).map((item) => item.id)).toEqual([
      "unicode-encoding/names-declare",
      "unicode-encoding/names-identify",
    ])
    expect(listNameCases({})).toEqual([])
  })

  it("refuses grammar injections with the input error, and flags an engine error or an invented operator", async () => {
    const parse = (text: string): string[] => {
      if (!/^[a-z]+(?: \| [a-z]+)*$/u.test(text)) throw new KitError("syntax")
      return text.split(" | ")
    }
    const good = await runAll(
      listGrammarCases({ parse, listNames: (result) => result as string[] }),
    )
    expect(good.map((item) => item.id)).toEqual([
      "output-injection/grammar-injection",
      "resource-exhaustion/grammar-size",
    ])
    expect(getFailed(good)).toEqual([])
    const crash = await runAll(
      listGrammarCases({
        parse: () => {
          throw new RangeError("Maximum call stack size exceeded")
        },
      }),
    )
    expect(getFailed(crash).length).toBe(2)
    const invents = await runAll(listGrammarCases({ parse: () => "$(id)" }))
    expect(getFailed(invents).length).toBeGreaterThan(0)
  })

  it("accepts the input at a limit and refuses one past it, and finds an off-by-one", async () => {
    const getRefusal = (outcome: { threw: boolean; thrown: unknown }) =>
      outcome.threw && outcome.thrown instanceof KitError
    const limits = [
      { name: "maxLength", at: "x".repeat(8), past: "x".repeat(9), getIsRefusal: getRefusal },
    ]
    const getExact = (input: unknown): number => {
      if ((input as string).length > 8) throw new KitError("too long")
      return 1
    }
    expect(getFailed(await runAll(listLimitCases({ limits, run: getExact })))).toEqual([])
    const getOffByOne = (input: unknown): number => {
      if ((input as string).length >= 8) throw new KitError("too long")
      return 1
    }
    expect(getFailed(await runAll(listLimitCases({ limits, run: getOffByOne }))).length).toBe(1)
    expect(getFailed(await runAll(listLimitCases({ limits, run: () => 1 }))).length).toBe(1)
  })

  it("lists the limits that have no boundary test", () => {
    expect(findLimitsIndexProblem({ maxFields: 3, maxDepth: 4 }, ["maxFields"])).toEqual([
      'Limit "maxDepth" has no boundary test. Add a limitCases entry with an input at the limit and one past it, or name the test file that covers it.',
    ])
    expect(findLimitsIndexProblem({ a: 1 }, ["a", "ghost"])[0]).toContain('"ghost"')
    expect(findLimitsIndexProblem({ a: 1 }, ["a"])).toEqual([])
  })
})
