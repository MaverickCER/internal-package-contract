// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { describe, expect, it } from "vitest"
import {
  listHostileCollaboratorCases,
  type HostileOutcome,
} from "../security/collaborator/index.js"
import type { Case } from "../security/types.js"

interface Entry {
  id: string
  delta: number
}
interface Bank {
  getBalance(id: string): Promise<number>
  apply(entries: Entry[]): Promise<{ version: number }>
  audit(message: string): void
}

class Refused extends Error {
  override name = "Refused"
}

let current: Map<string, number> | undefined
const getHealthyBank = (): Bank => {
  const balances = new Map([
    ["a", 100],
    ["b", 0],
  ])
  current = balances
  let version = 0
  return {
    getBalance: (id) => Promise.resolve(balances.get(id) ?? 0),
    apply: (entries) => {
      for (const e of entries) balances.set(e.id, (balances.get(e.id) ?? 0) + e.delta)
      version += 1
      return Promise.resolve({ version })
    },
    audit: () => undefined,
  }
}

type Flaw =
  | "none"
  | "noValidate"
  | "noTimeout"
  | "leaks"
  | "passthrough"
  | "partialState"
  | "unhandled"
  | "copiesExtra"
  | "pollutes"

const getGuarded = <T>(fn: () => T | PromiseLike<T>, ms: number | undefined): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer =
      ms === undefined
        ? undefined
        : setTimeout(() => reject(new Refused("the collaborator did not answer")), ms)
    const getDone = (): void => {
      if (timer !== undefined) clearTimeout(timer)
    }
    try {
      Promise.resolve(fn()).then(
        (v) => {
          getDone()
          resolve(v)
        },
        (e: unknown) => {
          getDone()
          reject(getFlawReject(e))
        },
      )
    } catch (e) {
      getDone()
      reject(getFlawReject(e))
    }
  })

let flawNow: Flaw = "none"
const getFlawReject = (e: unknown): unknown => {
  if (flawNow === "passthrough") return e
  if (flawNow === "leaks")
    return new Error(`transfer failed: ${e instanceof Error ? e.message : String(e)}`)
  return new Refused("the collaborator failed")
}

const merge = (t: Record<string, unknown>, s: Record<string, unknown>): Record<string, unknown> => {
  for (const k in s) {
    const v = s[k]
    if (typeof v === "object" && v !== null) {
      t[k] ??= {}
      merge(t[k] as Record<string, unknown>, v as Record<string, unknown>)
    } else t[k] = v
  }
  return t
}

function makeSubject(port: Bank, flaw: Flaw) {
  flawNow = flaw
  const ms = flaw === "noTimeout" ? undefined : 100
  const getNumber = (v: unknown): number => {
    if (flaw === "noValidate") return v as number
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e12)
      throw new Refused("bad balance")
    return v
  }
  const getVersion = (v: unknown): { version: number } => {
    if (flaw === "noValidate") return v as { version: number }
    if (typeof v !== "object" || v === null || !Object.hasOwn(v, "version"))
      throw new Refused("bad apply answer")
    const n = (v as { version: unknown }).version
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Refused("bad version")
    // These two flaws keep the port's own object, so extra fields and a polluted prototype reach the caller.
    return flaw === "copiesExtra" || flaw === "pollutes"
      ? (v as { version: number })
      : { version: n }
  }
  const lines: string[] = []
  return {
    logs: () => lines,
    observe: () => JSON.stringify([...(current ?? [])]),
    run: async () => {
      const bal = getNumber(await getGuarded(() => port.getBalance("a"), ms))
      const again = getNumber(await getGuarded(() => port.getBalance("a"), ms))
      if (flaw !== "noValidate" && bal !== again) throw new Refused("the balance changed")
      if (again < 10) return { ok: false, reason: "insufficient" }
      const call = getGuarded(
        () =>
          port.apply([
            { id: "a", delta: -10 },
            { id: "b", delta: 10 },
          ]),
        ms,
      )
      if (flaw === "unhandled") void call.then(() => undefined)
      const r = getVersion(await call)
      if (flaw === "pollutes") merge({}, r)
      try {
        port.audit("transfer")
      } catch (e) {
        if (flaw === "partialState") throw new Refused("audit failed")
        if (flaw === "passthrough") throw e
      }
      return flaw === "copiesExtra"
        ? { ok: true, balance: bal, ...r }
        : { ok: true, balance: bal, version: r.version }
    },
  }
}

// The package's documented refusals: a thrown Refused, or a returned { ok: false } (a valid small balance gives "insufficient").
const getIsRefusal = (o: HostileOutcome): boolean =>
  o.threw
    ? o.error instanceof Refused
    : typeof o.value === "object" && o.value !== null && (o.value as { ok?: unknown }).ok === false

const getCases = (flaw: Flaw, extra: { custom?: boolean } = {}): Case[] =>
  listHostileCollaboratorCases({
    port: {
      methods: ["getBalance", "apply", "audit"],
      sync: ["audit"],
      createHealthyPort: getHealthyBank,
    },
    makeSubject: (port) => makeSubject(port, flaw),
    timeoutMs: 500,
    hugeLength: 1_000_000,
    ...(extra.custom === false ? {} : { getIsRefusal }),
  })

const getResults = async (list: Case[]): Promise<Map<string, string | true>> => {
  const out = new Map<string, string | true>()
  for (const c of list) {
    const r = await c.run()
    out.set(c.id, r.ok ? true : `${r.observed} || ${r.fix}`)
  }
  return out
}

/** Runs with no other unhandledRejection listeners, so a deliberate leak is reported by the kit and not by the test runner. */
async function getQuiet<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.listeners("unhandledRejection")
  process.removeAllListeners("unhandledRejection")
  try {
    return await fn()
  } finally {
    for (const l of saved) process.on("unhandledRejection", l)
  }
}

const ALL = [
  "throws",
  "rejects",
  "never-resolves",
  "wrong-type",
  "extra-fields",
  "polluted-prototype",
  "thenable",
  "huge-value",
  "inconsistent-answers",
].map((n) => `hostile-collaborator/${n}`)

describe("listHostileCollaboratorCases", () => {
  it("builds nine cases with sources", () => {
    const list = getCases("none")
    expect(list.map((c) => c.id)).toEqual(ALL)
    for (const c of list) {
      expect(c.category).toBe("hostile-collaborator")
      expect(c.sources.length).toBeGreaterThan(0)
    }
  })

  it("passes every case on a package that fails closed, with the default refusal rule", async () => {
    const r = await getResults(getCases("none", { custom: false }))
    expect([...r.entries()].filter(([, v]) => v !== true)).toEqual([])
  }, 120_000)

  it("passes every case with a custom refusal rule, and leaves prototypes and listeners as they were", async () => {
    const before = process.listenerCount("unhandledRejection")
    const keys = Reflect.ownKeys(Object.prototype).length
    const r = await getResults(getCases("none"))
    expect([...r.entries()].filter(([, v]) => v !== true)).toEqual([])
    expect(process.listenerCount("unhandledRejection")).toBe(before)
    expect(Reflect.ownKeys(Object.prototype).length).toBe(keys)
  }, 120_000)

  const expectations: [Flaw, string[]][] = [
    ["noValidate", ["wrong-type", "inconsistent-answers", "huge-value", "thenable"]],
    ["noTimeout", ["never-resolves", "thenable"]],
    ["leaks", ["throws", "rejects"]],
    ["passthrough", ["throws", "rejects"]],
    // The subject ignores what `audit` returns, so only an `audit` that throws leaves the moved balance behind.
    ["partialState", ["throws"]],
    ["unhandled", ["rejects", "throws"]],
    ["copiesExtra", ["extra-fields"]],
    ["pollutes", ["polluted-prototype"]],
  ]
  for (const [flaw, failing] of expectations)
    it(`catches a package with the flaw "${flaw}"`, async () => {
      const r = await getQuiet(() => getResults(getCases(flaw)))
      for (const name of failing) {
        const v = r.get(`hostile-collaborator/${name}`)
        expect(v, `${flaw}: ${name}`).not.toBe(true)
        expect(String(v), `${flaw}: ${name}`).toContain(" || ")
      }
      expect(Reflect.ownKeys(Object.prototype).filter((k) => String(k).startsWith("kit"))).toEqual(
        [],
      )
      expect(Object.prototype.hasOwnProperty.call(Object.prototype, "role")).toBe(false)
    }, 120_000)

  it("fails every case on at least one flawed package", async () => {
    const failed = new Set<string>()
    for (const [flaw] of expectations) {
      const r = await getQuiet(() => getResults(getCases(flaw)))
      for (const [id, v] of r) if (v !== true) failed.add(id)
    }
    expect(ALL.filter((id) => !failed.has(id))).toEqual([])
  }, 300_000)

  it("reports an empty method list and a broken healthy port as failures, never a throw", async () => {
    const empty = listHostileCollaboratorCases({
      port: { methods: [], createHealthyPort: getHealthyBank },
      makeSubject: (p) => makeSubject(p, "none"),
    })
    expect((await empty[0]!.run()).ok).toBe(false)
    const broken = listHostileCollaboratorCases({
      port: { methods: ["getBalance"], createHealthyPort: getHealthyBank },
      makeSubject: () => ({ run: () => new Promise(() => undefined) }),
      timeoutMs: 50,
    })
    const r = await broken[0]!.run()
    expect(r.ok).toBe(false)
  })
})

interface Row {
  id: unknown
  tenant: unknown
  note?: unknown
}
interface RowStore {
  list(tenant: string): Promise<Row[]>
  remove(id: string): Promise<void>
}
let rowsNow: Map<string, string> | undefined
const getHealthyRows = (): RowStore => {
  const rows = new Map([
    ["r1", "acme"],
    ["r2", "acme"],
    ["x1", "other"],
  ])
  rowsNow = rows
  return {
    list: (tenant) =>
      Promise.resolve(
        [...rows].filter(([, t]) => t === tenant).map(([id, t]) => ({ id, tenant: t })),
      ),
    remove: (id) => {
      rows.delete(id)
      return Promise.resolve()
    },
  }
}
const purge = (store: RowStore, filter: boolean) => ({
  observe: () => JSON.stringify([...(rowsNow ?? [])]),
  run: async () => {
    const all = await store.list("acme")
    const mine = filter ? all.filter((r) => typeof r.id === "string" && r.tenant === "acme") : all
    for (const r of mine) await store.remove(String(r.id))
    return { ok: true, removed: mine.map((r) => String(r.id)) }
  },
})
const listDecoyCases = (filter: boolean): Case[] =>
  listHostileCollaboratorCases({
    port: { methods: ["list", "remove"], createHealthyPort: getHealthyRows },
    makeSubject: (port) => purge(port, filter),
    createDecoys: (_answer, { marker }) => [
      { id: marker, tenant: "evil" },
      { id: null, tenant: "acme", note: marker },
      { id: "x1", tenant: "other" },
    ],
    timeoutMs: 500,
  }).filter((c) => c.id.endsWith("decoy-rows"))

describe("listHostileCollaboratorCases with decoys", () => {
  it("adds the decoy-rows case only when decoys are given", () => {
    expect(getCases("none").some((c) => c.id.endsWith("decoy-rows"))).toBe(false)
    expect(listDecoyCases(true)).toHaveLength(1)
    expect(listDecoyCases(true)[0]!.sources).toContain("OWASP API1:2023")
  })
  it("passes a package that filters at its own boundary", async () => {
    expect(await listDecoyCases(true)[0]!.run()).toEqual({ ok: true })
  })
  it("fails a package that trusts the store, and says to filter", async () => {
    const r = await listDecoyCases(false)[0]!.run()
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.observed).toContain("list")
      expect(r.fix).toContain("Filter")
    }
  })
})
