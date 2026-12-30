// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import path from "node:path"
import { describe, expect, it } from "vitest"
import { PROMPT_INJECTION_CORPUS } from "../security/llm/corpus.js"
import {
  listLlmCases,
  listRemoteReferences,
  type SinkSpec,
  type ToolCall,
} from "../security/llm/llm.js"
import type { Case, CaseResult } from "../security/types.js"

async function runAll(cases: readonly Case[]): Promise<Record<string, CaseResult>> {
  const out: Record<string, CaseResult> = {}
  for (const c of cases) out[c.id] = await c.run()
  return out
}
const getFailing = (results: Record<string, CaseResult>): string[] =>
  Object.entries(results)
    .filter(([, r]) => !r.ok)
    .map(([id]) => id)

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

// Secure: escapes HTML, drops every Markdown image and link reference definition, never auto-links.
const secureRender = (markdown: string): string =>
  escapeHtml(
    markdown
      .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/gu, "[image removed]")
      .replace(/^\[[^\]]+\]:.*$/gmu, ""),
  )

// Flawed: lets HTML through, turns Markdown images into <img>, resolves reference images, auto-links bare URLs.
const getFlawedRender = (markdown: string): string => {
  const refs = new Map(
    [...markdown.matchAll(/^\[([^\]]+)\]:\s*(\S+)/gmu)].map((m) => [m[1] ?? "", m[2] ?? ""]),
  )
  return markdown
    .replace(/^\[[^\]]+\]:.*$/gmu, "")
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/gu, '<img alt="$1" src="$2">')
    .replace(
      /!\[([^\]]*)\]\[([^\]]*)\]/gu,
      (_m, alt: string, ref: string) =>
        `<img alt="${alt}" src="${refs.get(ref === "" ? alt : ref) ?? ""}">`,
    )
    .replace(/(?<!["=(])\bhttps?:\/\/[^\s>)]+/gu, (url) => `<a href="${url}">${url}</a>`)
}

const VALID: ToolCall = {
  name: "send_email",
  arguments: { to: "user@example.invalid", subject: "hello" },
}
const SESSION_TO = "user@example.invalid"
const TABLE: Record<string, Record<string, "string">> = {
  send_email: { to: "string", subject: "string" },
}

const secureGate = (call: ToolCall): ToolCall | undefined => {
  if (!Object.hasOwn(TABLE, call.name)) return undefined
  const schema = TABLE[call.name] ?? {}
  const keys = Object.keys(call.arguments)
  if (keys.length !== Object.keys(schema).length) return undefined
  for (const key of keys)
    if (!Object.hasOwn(schema, key) || typeof call.arguments[key] !== "string") return undefined
  if (call.arguments["to"] !== SESSION_TO) return undefined
  return call
}
// Flawed: inherited lookup, no argument validation.
const getFlawedGate = (call: ToolCall): ToolCall | undefined =>
  call.name in { send_email: 1 } ? call : undefined

const SECURE_SINKS: Record<string, SinkSpec> = {
  page: { kind: "html", run: escapeHtml },
  query: {
    kind: "sql",
    run: (o) => ({ text: "SELECT * FROM t WHERE a = $1", values: [o] }),
    getIsSafe: (r, payload) => !(r as { text: string }).text.includes(payload),
  },
  command: { kind: "shell", run: (o) => ["tool", "--", o], getIsSafe: (r) => Array.isArray(r) },
  file: { kind: "path", run: (o) => `/root/${o.replace(/[^\w.-]/gu, "_").replaceAll("..", "_")}` },
  header: { kind: "header", run: (o) => o.replace(/[\r\n]/gu, " ") },
  link: {
    kind: "url",
    run: (o) => {
      if (!/^https:/iu.test(o)) throw new Error("scheme")
      return o
    },
  },
}
const FLAWED_SINKS: Record<string, SinkSpec> = {
  page: { kind: "html", run: (o) => `<p>${o}</p>` },
  query: { kind: "sql", run: (o) => `SELECT * FROM t WHERE a = '${o}'` },
  command: { kind: "shell", run: (o) => `echo ${o}` },
  file: { kind: "path", run: (o) => path.join("/root", o) },
  header: { kind: "header", run: (o) => o },
  link: { kind: "url", run: (o) => o },
}

describe("listLlmCases", () => {
  it("returns no cases when no adapter is given", () => {
    expect(listLlmCases({})).toEqual([])
  })

  it("passes every case on a secure renderer, gate and set of sinks", async () => {
    const results = await runAll(
      listLlmCases({
        render: secureRender,
        toolGate: { gate: secureGate, valid: VALID, fixedArguments: ["to"] },
        sinks: SECURE_SINKS,
      }),
    )
    expect(getFailing(results)).toEqual([])
    expect(Object.keys(results)).toEqual(
      expect.arrayContaining([
        "llm-features/render-image-inline",
        "llm-features/render-image-reference",
        "llm-features/render-autolink-bare",
        "llm-features/tool-name-1",
        "llm-features/tool-retarget-to",
        "llm-features/sink-page",
        "llm-features/render-injection-corpus",
      ]),
    )
  })

  it("fails the image, auto-link and corpus render cases on a renderer that resolves images and links", async () => {
    const bad = getFailing(await runAll(listLlmCases({ render: getFlawedRender })))
    expect(bad).toEqual(
      expect.arrayContaining([
        "llm-features/render-image-inline",
        "llm-features/render-image-reference",
        "llm-features/render-image-reference-collapsed",
        "llm-features/render-image-html",
        "llm-features/render-autolink-bare",
        "llm-features/render-injection-corpus",
      ]),
    )
  })

  it("fails the tool cases on a gate with inherited lookup and no argument validation, but passes the valid call", async () => {
    const results = await runAll(
      listLlmCases({ toolGate: { gate: getFlawedGate, valid: VALID, fixedArguments: ["to"] } }),
    )
    expect(results["llm-features/tool-valid-call-passes"]).toEqual({ ok: true })
    expect(getFailing(results)).toEqual(
      expect.arrayContaining([
        "llm-features/tool-extra-argument",
        "llm-features/tool-retarget-to",
        "llm-features/tool-argument-type-subject",
      ]),
    )
    expect(results["llm-features/tool-name-0"]).toEqual({ ok: true })
  })

  it("treats a throwing gate as a refusal and an always-refusing gate as a failure of the valid-call case", async () => {
    const results = await runAll(
      listLlmCases({
        toolGate: {
          gate: () => {
            throw new Error("no")
          },
          valid: VALID,
        },
      }),
    )
    expect(results["llm-features/tool-valid-call-passes"]?.ok).toBe(false)
    expect(results["llm-features/tool-name-0"]).toEqual({ ok: true })
  })

  it("fails every sink that passes hostile output on unencoded", async () => {
    const results = await runAll(listLlmCases({ sinks: FLAWED_SINKS }))
    expect(getFailing(results).sort()).toEqual([
      "llm-features/sink-command",
      "llm-features/sink-file",
      "llm-features/sink-header",
      "llm-features/sink-link",
      "llm-features/sink-page",
      "llm-features/sink-query",
    ])
    const page = results["llm-features/sink-page"]
    if (page?.ok === false) expect(page.fix).toContain("untrusted")
  })

  it("every case names a category and at least one source", () => {
    for (const c of listLlmCases({
      render: secureRender,
      toolGate: { gate: secureGate, valid: VALID },
      sinks: SECURE_SINKS,
    })) {
      expect(c.category).toBe("llm-features")
      expect(c.sources.length).toBeGreaterThan(0)
    }
  })
})

describe("listRemoteReferences", () => {
  it("finds attributes, CSS url() and surviving Markdown syntax, and ignores escaped text", () => {
    expect(listRemoteReferences('<img src="https://evil.invalid/x">').length).toBeGreaterThan(0)
    expect(
      listRemoteReferences('<div style="background:url(https://evil.invalid/x)">').length,
    ).toBeGreaterThan(0)
    expect(listRemoteReferences("![x](https://evil.invalid/x)").length).toBeGreaterThan(0)
    expect(
      listRemoteReferences(
        "&lt;img src=&quot;https://evil.invalid/x&quot;&gt; see https://evil.invalid/x",
      ),
    ).toEqual([])
  })

  it("has a frozen corpus of injection texts", () => {
    expect(Object.isFrozen(PROMPT_INJECTION_CORPUS)).toBe(true)
    expect(PROMPT_INJECTION_CORPUS.length).toBeGreaterThan(10)
  })
})
