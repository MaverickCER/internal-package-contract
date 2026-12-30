// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { formatAge, createSiblingRangesCheck } from "../checks/sibling-ranges.js"
import type { SiblingRangesOptions } from "../checks/sibling-ranges.js"
import { NOT_VERIFIED, classifyResult } from "../scripts/contract-report.mjs"
import { createGuard } from "../scripts/network-guard.mjs"
import { getDistTagsUrl, getIsRegistryUrl, getLatestVersions } from "../scripts/sibling-latest.mjs"
import { getIsSibling, getSiblingNames } from "../scripts/sibling-ranges.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const T0 = Date.UTC(2026, 11, 24, 1, 0, 0)
const HOUR = 3_600_000

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-sibling-ranges-"))
  mkdirSync(path.join(cwd, "node_modules"))
})
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

/** A registry that answers from a table of latest versions; a name it does not know is a 404. */
function getRegistry(latest: Record<string, string | "down">) {
  const calls: { url: string; accept: string | undefined }[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, accept: new Headers(init?.headers).get("accept") ?? undefined })
    const name = decodeURIComponent(/\/-\/package\/(.+)\/dist-tags$/u.exec(url)?.[1] ?? "")
    const version = latest[name]
    if (version === "down") throw new TypeError("fetch failed")
    if (version === undefined) return new Response("{}", { status: 404 })
    return new Response(JSON.stringify({ latest: version }), { status: 200 })
  }) as typeof fetch
  return { calls, fetchImpl }
}

const getManifest = (dependencies: Record<string, string>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name: "consumer", version: "1.0.0", dependencies, ...extra })

async function judge(
  packageJson: string | undefined,
  env: Record<string, string | undefined>,
  options: SiblingRangesOptions,
) {
  const read =
    packageJson === undefined
      ? { ok: true, state: "none" }
      : { ok: true, state: "read", packageJson }
  return createSiblingRangesCheck(env, {
    cwd,
    getNow: () => T0,
    guard: createGuard({ sleep: async () => {}, maxRetries: 0 }),
    ...options,
  }).policy(makeContext(makeJsonResult(read)))
}

describe("SiblingRanges: stale ranges", () => {
  it.each([
    ["outside a release run", {}],
    ["in a release run", { IPC_RELEASE: "1" }],
  ])(
    "fails a range that excludes the latest version %s, naming the range to write",
    async (_mode, env) => {
      const { fetchImpl } = getRegistry({ "repo-contract": "0.17.0", "data-cap": "0.10.2" })
      const result = await judge(
        getManifest({ "repo-contract": "~0.16.0", "data-cap": "^0.10.0" }),
        env,
        {
          fetch: fetchImpl,
        },
      )
      expect(result.outcome).toBe("fail")
      expect(result.rationale).toContain('"repo-contract" is "~0.16.0", which excludes 0.17.0')
      expect(result.rationale).toContain('Change it to "~0.17.0"')
      expect(result.rationale).not.toContain("data-cap")
    },
  )

  it("fails a stale range even when the registry did not answer for another sibling, and names that one", async () => {
    const { fetchImpl } = getRegistry({ "repo-contract": "0.17.0", "data-cap": "down" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0", "data-cap": "^0.10.0" }),
      {},
      {
        fetch: fetchImpl,
      },
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("excludes 0.17.0")
    expect(result.rationale).toContain(
      "Not checked, since https://registry.npmjs.org did not answer: data-cap (fetch failed).",
    )
  })

  it("passes ranges that admit every latest version, in every dependency section", async () => {
    const { fetchImpl, calls } = getRegistry({
      "repo-contract": "0.16.3",
      "@maverickcer/env-cap": "0.8.1",
    })
    const result = await judge(
      getManifest(
        { "repo-contract": "~0.16.0" },
        { devDependencies: { "@maverickcer/env-cap": "^0.8.0" } },
      ),
      {},
      { fetch: fetchImpl },
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        "SiblingRanges: all 2 sibling range(s) admit the latest published version (asked the registry in this run).",
    })
    expect(calls.map((call) => call.url).sort()).toEqual([
      "https://registry.npmjs.org/-/package/@maverickcer%2Fenv-cap/dist-tags",
      "https://registry.npmjs.org/-/package/repo-contract/dist-tags",
    ])
    expect(calls.every((call) => call.accept === "application/json")).toBe(true)
  })

  it("fails a range in a form it cannot judge, and a sibling the registry does not know", async () => {
    const { fetchImpl } = getRegistry({ "repo-contract": "0.16.3" })
    const result = await judge(
      getManifest({ "repo-contract": ">=0.16.0", "data-cap": "^0.10.0" }),
      {},
      {
        fetch: fetchImpl,
      },
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      '"repo-contract" is ">=0.16.0", a form this check cannot judge',
    )
    expect(result.rationale).toContain(
      'https://registry.npmjs.org has no latest version of "data-cap" (HTTP 404). Check the name in package.json',
    )
  })
})

describe("SiblingRanges: a registry that does not answer", () => {
  it("is not verified outside a release run: its own class, the sibling named, and the next step", async () => {
    const { fetchImpl } = getRegistry({ "repo-contract": "0.16.3", "data-cap": "down" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0", "data-cap": "^0.10.0" }),
      {},
      {
        fetch: fetchImpl,
      },
    )
    expect(classifyResult(result)).toBe("unverified")
    expect(result.rationale).toBe(
      `${NOT_VERIFIED}registry-unreachable): SiblingRanges: https://registry.npmjs.org did not answer for data-cap (fetch failed), so that range was not checked; 1 other range(s) admit their latest version. Run the check again once the service answers; a release run fails on this.`,
    )
  })

  it("fails in a release run, with the code and the fix", async () => {
    const { fetchImpl } = getRegistry({ "data-cap": "down" })
    const result = await judge(
      getManifest({ "data-cap": "^0.10.0" }),
      { IPC_RELEASE: "1" },
      { fetch: fetchImpl },
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "SiblingRanges: registry-unreachable. A release run (IPC_RELEASE=1)",
    )
    expect(result.rationale).toContain("Run the release again once the service answers.")
  })

  it("treats a rate limit the guard gives up on, and a server error, as no answer", async () => {
    const fetchImpl = (async (input: string | URL | Request) =>
      String(input).includes("data-cap")
        ? new Response("", { status: 429, headers: { "retry-after": "1" } })
        : new Response("", { status: 503 })) as typeof fetch
    const result = await judge(
      getManifest({ "data-cap": "^0.10.0", "repo-contract": "~0.16.0" }),
      {},
      {
        fetch: fetchImpl,
      },
    )
    expect(classifyResult(result)).toBe("unverified")
    expect(result.rationale).toContain("data-cap (registry.npmjs.org is rate limiting")
    expect(result.rationale).toContain("repo-contract (HTTP 503)")
  })

  it("judges the mode by the passed env only: IPC_RELEASE in process.env changes nothing", async () => {
    vi.stubEnv("IPC_RELEASE", "1")
    const { fetchImpl } = getRegistry({ "data-cap": "down" })
    const result = await judge(getManifest({ "data-cap": "^0.10.0" }), {}, { fetch: fetchImpl })
    expect(classifyResult(result)).toBe("unverified")
  })
})

describe("SiblingRanges: the day cache", () => {
  it("answers a second run from the cache and says how old the answer is", async () => {
    const first = getRegistry({ "repo-contract": "0.16.3" })
    await judge(getManifest({ "repo-contract": "~0.16.0" }), {}, { fetch: first.fetchImpl })
    const second = getRegistry({ "repo-contract": "down" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      {},
      {
        fetch: second.fetchImpl,
        getNow: () => T0 + 3 * HOUR,
      },
    )
    expect(second.calls).toHaveLength(0)
    expect(result.rationale).toBe(
      "SiblingRanges: all 1 sibling range(s) admit the latest published version (1 from the cache, the oldest fetched 3 h ago).",
    )
  })

  it("is not read in a release run", async () => {
    await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      {},
      { fetch: getRegistry({ "repo-contract": "0.16.3" }).fetchImpl },
    )
    const down = getRegistry({ "repo-contract": "down" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      { IPC_RELEASE: "1" },
      {
        fetch: down.fetchImpl,
      },
    )
    expect(down.calls).toHaveLength(1)
    expect(result.outcome).toBe("fail")
  })

  it("is not written by a release run", async () => {
    await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      { IPC_RELEASE: "1" },
      {
        fetch: getRegistry({ "repo-contract": "0.16.3" }).fetchImpl,
      },
    )
    const down = getRegistry({ "repo-contract": "down" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      {},
      { fetch: down.fetchImpl },
    )
    expect(down.calls).toHaveLength(1)
    expect(classifyResult(result)).toBe("unverified")
  })

  it("keeps no failure: a run after an unanswered one asks again", async () => {
    await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      {},
      { fetch: getRegistry({ "repo-contract": "down" }).fetchImpl },
    )
    const up = getRegistry({ "repo-contract": "0.16.3" })
    const result = await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      {},
      { fetch: up.fetchImpl },
    )
    expect(up.calls).toHaveLength(1)
    expect(result.outcome).toBe("pass")
  })

  it("is off in CI, from the passed env", async () => {
    await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      { CI: "true" },
      {
        fetch: getRegistry({ "repo-contract": "0.16.3" }).fetchImpl,
      },
    )
    const down = getRegistry({ "repo-contract": "down" })
    await judge(
      getManifest({ "repo-contract": "~0.16.0" }),
      { CI: "true" },
      { fetch: down.fetchImpl },
    )
    expect(down.calls).toHaveLength(1)
  })
})

describe("SiblingRanges: what it passes and refuses before asking", () => {
  it("passes a directory with no package.json, and a package with no sibling", async () => {
    const { fetchImpl, calls } = getRegistry({})
    expect((await judge(undefined, {}, { fetch: fetchImpl })).outcome).toBe("pass")
    const none = await judge(
      getManifest({ zod: "^4.0.0", "data-cap": "file:../data-cap" }),
      {},
      { fetch: fetchImpl },
    )
    expect(none.outcome).toBe("pass")
    expect(none.rationale).toContain("depends on no sibling package")
    expect(calls).toHaveLength(0)
  })

  it("fails a package.json that is not JSON, and says to fix it", async () => {
    const result = await judge("{ nope", {}, { fetch: getRegistry({}).fetchImpl })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toMatch(
      /^SiblingRanges: package.json is not JSON \(.+\)\. Fix it, then run the check again\.$/u,
    )
  })

  it.each([
    "http://registry.npmjs.org",
    "https://user:pw@registry.example",
    "https://r.example/?x=1",
    "not a url",
  ])("fails the registry option %s", async (bad) => {
    const result = await judge(
      getManifest({ "data-cap": "^0.10.0" }),
      {},
      { registry: bad, fetch: getRegistry({}).fetchImpl },
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "which is not an https URL without credentials, query or fragment",
    )
  })

  it("asks the registry the option names, and counts the siblings the option names", async () => {
    const { fetchImpl, calls } = getRegistry({ "@acme/kit": "2.1.0" })
    const result = await judge(
      getManifest({ "@acme/kit": "^2.0.0", "repo-contract": "~0.1.0" }),
      {},
      {
        fetch: fetchImpl,
        registry: "https://npm.acme.example/",
        siblings: ["@acme/*"],
      },
    )
    expect(result.outcome).toBe("pass")
    expect(calls.map((call) => call.url)).toEqual([
      "https://npm.acme.example/-/package/@acme%2Fkit/dist-tags",
    ])
  })
})

describe("SiblingRanges: the exact verdicts", () => {
  const REGISTRY = "https://registry.npmjs.org"
  const getStale = (name: string) =>
    `${REGISTRY} has no latest version of "${name}" (HTTP 404). Check the name in package.json, or leave it out of the siblings option, then run the check again.`

  it("runs its reader under node, reads JSON, and names the reader when it did not finish", async () => {
    const check = createSiblingRangesCheck({}, { cwd })
    expect(check.run).toEqual([
      "node",
      expect.stringMatching(/scripts[\\/]sibling-ranges-read\.mjs$/u),
    ])
    expect(check.output).toEqual({ format: "json" })
    const stopped = await check.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(stopped.outcome).toBe("fail")
    expect(stopped.rationale).toMatch(/^sibling-ranges-read did not run/u)
    const unread = await check.policy(makeContext(makeResult({})))
    expect(unread.outcome).toBe("fail")
    expect(unread.rationale).toMatch(/^SiblingRanges:/u)
  })

  it("says there is no package.json, and which siblings a package depends on none of", async () => {
    const { fetchImpl } = getRegistry({})
    expect(await judge(undefined, {}, { fetch: fetchImpl })).toEqual({
      outcome: "pass",
      rationale: "SiblingRanges: no package.json here, so no range to check.",
    })
    expect(
      (await judge(getManifest({}), {}, { fetch: fetchImpl, siblings: ["a", "@acme/*"] }))
        .rationale,
    ).toBe("SiblingRanges: package.json depends on no sibling package (a, @acme/*).")
  })

  it("lists each problem on its own line, and nothing about answers it has", async () => {
    const { fetchImpl } = getRegistry({})
    const siblings = ["a", "b"]
    const manifest = getManifest({ a: "^1.0.0", b: "^1.0.0" })
    expect(await judge(manifest, {}, { fetch: fetchImpl, siblings })).toEqual({
      outcome: "fail",
      rationale: `SiblingRanges: 2 sibling range problem(s). Fix each:\n- ${getStale("a")}\n- ${getStale("b")}`,
    })
  })

  it("names every sibling the registry did not answer for, with a problem and without one", async () => {
    const siblings = ["a", "b", "c"]
    const manifest = getManifest({ a: "^1.0.0", b: "^1.0.0", c: "^1.0.0" })
    const failed = await judge(
      manifest,
      {},
      { fetch: getRegistry({ a: "down", b: "down" }).fetchImpl, siblings },
    )
    expect(failed.rationale).toBe(
      `SiblingRanges: 1 sibling range problem(s). Fix each:\n- ${getStale("c")}\nNot checked, since ${REGISTRY} did not answer: a (fetch failed), b (fetch failed).`,
    )
    const unverified = await judge(
      manifest,
      {},
      { fetch: getRegistry({ a: "down", b: "down", c: "1.0.0" }).fetchImpl, siblings },
    )
    expect(unverified.rationale).toContain(
      `${REGISTRY} did not answer for a (fetch failed), b (fetch failed), so those ranges were not checked; 1 other range(s) admit their latest version.`,
    )
  })

  it("says a release run asked for every answer now", async () => {
    const { fetchImpl } = getRegistry({ "data-cap": "0.10.2" })
    expect(
      await judge(
        getManifest({ "data-cap": "^0.10.0" }),
        { IPC_RELEASE: "1" },
        { fetch: fetchImpl },
      ),
    ).toEqual({
      outcome: "pass",
      rationale:
        "SiblingRanges: all 1 sibling range(s) admit the latest published version (a release run, so every answer was asked for now).",
    })
  })
})

describe("getLatestVersions()", () => {
  const ask = (
    answer: () => Response,
    over: Partial<Parameters<typeof getLatestVersions>[0]> = {},
  ) =>
    getLatestVersions({
      names: ["a"],
      registry: "https://registry.example",
      env: {},
      release: true,
      cwd,
      getNow: () => T0,
      fetch: async () => answer(),
      ...over,
    })
  const getTags = (latest: unknown) => new Response(JSON.stringify({ latest }))

  it("needs no guard from the caller, and counts no answer of a release run as cached", async () => {
    expect(await ask(() => getTags("1.0.0"))).toEqual({
      latest: { a: "1.0.0" },
      missing: [],
      unanswered: [],
      cached: 0,
      oldestFetchedAt: undefined,
    })
  })

  it("asks through the guard the caller gives", async () => {
    const asked: string[] = []
    const real = createGuard({ sleep: async () => {}, maxRetries: 0 })
    const guard: typeof real = {
      ...real,
      request: (host, send) => {
        asked.push(host)
        return real.request(host, send)
      },
    }
    await ask(() => getTags("1.0.0"), { guard })
    expect(asked).toEqual(["registry.example"])
  })

  it("says what is wrong with an answer that names no latest version", async () => {
    const getMissing = async (answer: () => Response) => (await ask(answer)).missing
    expect(await getMissing(() => new Response("<html>"))).toEqual([
      { name: "a", reason: "an answer that is not JSON" },
    ])
    const none = [{ name: "a", reason: "no latest version in its dist-tags" }]
    expect(await getMissing(() => new Response("null"))).toEqual(none)
    for (const latest of [undefined, "latest", ["1.0.0"]])
      expect(await getMissing(() => getTags(latest)), JSON.stringify(latest)).toEqual(none)
  })

  it("gives the first line of an error and of its cause", async () => {
    const guard = createGuard({ sleep: async () => {}, maxRetries: 0 })
    const { unanswered } = await ask(
      () => {
        throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED\nmore") })
      },
      { guard },
    )
    expect(unanswered).toEqual([{ name: "a", reason: "fetch failed: ECONNREFUSED" }])
  })

  it("gives the time of the oldest cached answer it used", async () => {
    const runAt = (name: string, now: number) =>
      ask(() => getTags("1.0.0"), { names: [name], release: false, getNow: () => now })
    await runAt("late", T0 + HOUR)
    await runAt("early", T0)
    const both = await ask(() => getTags("2.0.0"), {
      names: ["early", "late"],
      release: false,
      getNow: () => T0 + 2 * HOUR,
    })
    expect(both).toMatchObject({ cached: 2, oldestFetchedAt: T0 })
  })
})

describe("SiblingRanges helpers", () => {
  it("takes no registry URL with a user, a password, a query or a fragment", () => {
    for (const url of [
      "https://user@r.example",
      "https://:pw@r.example",
      "https://r.example/?x=1",
      "https://r.example/#x",
      "ftp://r.example",
    ])
      expect(getIsRegistryUrl(url), url).toBe(false)
  })

  it("matches a scope pattern and exact names only", () => {
    expect(getIsSibling("@maverickcer/env-cap")).toBe(true)
    expect(getIsSibling("repo-contract")).toBe(true)
    expect(getIsSibling("repo-contract-x")).toBe(false)
    expect(getIsSibling("@maverickcerx/env-cap")).toBe(false)
    expect(getIsSibling("@acme/kit", ["@acme/*"])).toBe(true)
    expect(getIsSibling("data-cap", ["@acme/*"])).toBe(false)
    expect(
      getSiblingNames(getManifest({ "@acme/b": "1.0.0", "@acme/a": "1.0.0" }), ["@acme/*"]),
    ).toEqual(["@acme/a", "@acme/b"])
  })

  it("builds the dist-tags URL npm reads, with the scope's slash encoded", () => {
    expect(getDistTagsUrl("https://registry.npmjs.org", "data-cap")).toBe(
      "https://registry.npmjs.org/-/package/data-cap/dist-tags",
    )
    expect(getDistTagsUrl("https://registry.npmjs.org//", "@maverickcer/env-cap")).toBe(
      "https://registry.npmjs.org/-/package/@maverickcer%2Fenv-cap/dist-tags",
    )
    expect(getIsRegistryUrl("https://registry.npmjs.org")).toBe(true)
  })

  it("words an age to the minute below an hour and to the hour above", () => {
    expect(formatAge(59_999)).toBe("under a minute")
    expect(formatAge(60_000)).toBe("1 min")
    expect(formatAge(59 * 60_000)).toBe("59 min")
    expect(formatAge(HOUR)).toBe("1 h")
    expect(formatAge(23.9 * HOUR)).toBe("23 h")
  })
})
