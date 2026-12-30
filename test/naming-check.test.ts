// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `Naming` check: the policy over the scan's findings and the registry, package.json's naming settings, and the
// entry script run end to end on a fixture repository.
import { execFileSync, spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { validateExceptionRegistry } from "../checks/exception-record.js"
import {
  NAMING_EXCEPTION_SCHEMA,
  deriveNamingId,
  createNamingCheck,
  summarizeByKind,
} from "../checks/naming.js"
import type { NamingFinding } from "../scripts/naming/scan.mjs"
import { DICTIONARY_FILE, readNamingConfig, readVerbs } from "../scripts/naming/scan.mjs"
import { COMPLETE_V2, getEmptyHooksPath, makeContext, makeJsonResult } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const SCRIPT = path.join(REPO_ROOT, "scripts", "check-naming.mjs")
const DICTIONARY = readVerbs(readFileSync(DICTIONARY_FILE, "utf8"))

const makeFinding = (over: Partial<NamingFinding> = {}): NamingFinding => {
  const base = { kind: "verb" as const, file: "src/a.ts", line: 3, name: "pathFor", ...over }
  return {
    message: `${base.name}: a function name starts with a verb.`,
    id: deriveNamingId(base),
    ...base,
  }
}

let cwd: string
beforeEach(() => {
  cwd = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-naming-check-")))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

const runPolicy = (value: unknown) => createNamingCheck().policy(makeContext(makeJsonResult(value)))
const writeRegistry = (records: readonly unknown[]) => {
  mkdirSync(path.join(cwd, ".repo-contract/exceptions"), { recursive: true })
  writeFileSync(
    path.join(cwd, ".repo-contract/exceptions/naming.json"),
    JSON.stringify({ exceptions: records }),
  )
}
const makeRecord = (finding: NamingFinding, over: Record<string, unknown> = {}) => ({
  id: finding.id,
  version: 2,
  justification: "The driver calls it by this name.",
  kind: finding.kind,
  file: finding.file,
  name: finding.name,
  ...COMPLETE_V2,
  ...over,
})

describe("the record id and the registry", () => {
  it("derives naming:<kind>:<file>:<name>", () => {
    expect(deriveNamingId({ kind: "const", file: "src/a.ts", name: "root" })).toBe(
      "naming:const:src/a.ts:root",
    )
  })

  it("accepts a record whose id matches its fields, and rejects a wrong id or kind", () => {
    const finding = makeFinding()
    expect(validateExceptionRegistry([makeRecord(finding)], NAMING_EXCEPTION_SCHEMA).ok).toBe(true)
    const wrongId = validateExceptionRegistry(
      [makeRecord(finding, { id: "naming:verb:src/a.ts:other" })],
      NAMING_EXCEPTION_SCHEMA,
    )
    expect(wrongId.ok ? [] : wrongId.errors).toEqual([
      'exceptions[0].id "naming:verb:src/a.ts:other" does not match the id derived from its own kind/file/name ("naming:verb:src/a.ts:pathFor"). Set the id to the derived one.',
    ])
    const wrongKind = validateExceptionRegistry(
      [makeRecord(finding, { id: "naming:noun:src/a.ts:pathFor", kind: "noun" })],
      NAMING_EXCEPTION_SCHEMA,
    )
    expect(wrongKind.ok ? [] : wrongKind.errors).toEqual([
      'exceptions[0].kind "noun" is not one of verb, pascal, const, params. Set the finding\'s kind.',
    ])
  })
})

describe("a record with a field missing", () => {
  it.each(["kind", "file", "name"])("names %s once and says nothing more", (field) => {
    const result = validateExceptionRegistry(
      [makeRecord(makeFinding(), { [field]: "" })],
      NAMING_EXCEPTION_SCHEMA,
    )
    const errors = result.ok ? [] : result.errors
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(`exceptions[0].${field}`)
  })
})

describe("summarizeByKind()", () => {
  it("counts findings per rule, most first, then by name", () => {
    expect(
      summarizeByKind([
        makeFinding(),
        makeFinding({ kind: "const" }),
        makeFinding({ kind: "const" }),
        makeFinding({ kind: "params" }),
      ]),
    ).toBe("const 2, params 1, verb 1")
    expect(summarizeByKind([])).toBe("")
  })
})

describe("createNamingCheck() policy", () => {
  it("runs the bundled scanner", () => {
    const run = createNamingCheck().run as readonly string[]
    expect(run[0]).toBe("node")
    expect(path.basename(run[1] as string)).toBe("check-naming.mjs")
    expect(createNamingCheck().output).toEqual({ format: "json" })
  })

  it("fails when the scanner printed no JSON or was stopped, naming the check or the program", async () => {
    const getResult = (over: Parameters<typeof makeJsonResult>[1]) =>
      createNamingCheck().policy(makeContext(makeJsonResult(undefined, over)))
    const unreadable = await getResult({ stdout: "not json" })
    expect(unreadable.outcome).toBe("fail")
    expect(unreadable.rationale).toMatch(/^Naming: output could not be parsed as JSON\./u)
    const stopped = await getResult({ status: "timed_out" })
    expect(stopped.outcome).toBe("fail")
    expect(stopped.rationale).toMatch(/^node /u)
  })

  it("passes when no name breaks a rule", async () => {
    expect(await runPolicy({ ok: true, files: 7, findings: [] })).toEqual({
      outcome: "pass",
      rationale: "Naming: every name in 7 file(s) follows the rules.",
    })
  })

  it("fails, listing file, line, the message and the id to record", async () => {
    const result = await runPolicy({
      ok: true,
      files: 7,
      findings: [makeFinding(), makeFinding({ kind: "const", name: "root", line: 9 })],
    })
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Naming: 2 problem(s) (const 1, verb 1). Rename each one as its line says, or, for a name another party fixes, record it in .repo-contract/exceptions/naming.json:",
        "- src/a.ts:3 pathFor: a function name starts with a verb. (id naming:verb:src/a.ts:pathFor)",
        "- src/a.ts:9 root: a function name starts with a verb. (id naming:const:src/a.ts:root)",
      ].join("\n"),
    })
  })

  it("lists every finding, however many there are", async () => {
    const names = Array.from({ length: 300 }, (_, index) => `name${String(index)}`)
    const findings = names.map((name) => makeFinding({ name }))
    const result = await runPolicy({ ok: true, files: 1, findings })
    expect(result.rationale.split("\n")).toHaveLength(301)
    const unlisted = names.filter((name) => !result.rationale.includes(` ${name}: `))
    expect(unlisted, "each finding has its own line").toEqual([])
    expect(result.rationale).not.toMatch(/\bmore\.$/mu)
  })

  it("passes a finding a complete record covers, saying how many are recorded", async () => {
    const finding = makeFinding()
    writeRegistry([makeRecord(finding)])
    expect(await runPolicy({ ok: true, files: 7, findings: [finding] })).toEqual({
      outcome: "pass",
      rationale:
        "Naming: every name in 7 file(s) follows the rules; 1 recorded in .repo-contract/exceptions/naming.json.",
    })
  })

  it("fails a record with no revisitWhen, and a version 1 record", async () => {
    const finding = makeFinding()
    writeRegistry([makeRecord(finding, { revisitWhen: "" })])
    const incomplete = await runPolicy({ ok: true, files: 7, findings: [finding] })
    expect(incomplete.rationale).toContain("Its record is incomplete (missing: revisitWhen).")
    writeRegistry([
      {
        id: finding.id,
        version: 1,
        justification: "x",
        kind: "verb",
        file: "src/a.ts",
        name: "pathFor",
      },
    ])
    const legacy = await runPolicy({ ok: true, files: 7, findings: [finding] })
    expect(legacy.outcome).toBe("fail")
    expect(legacy.rationale).toContain(
      "missing: ruleBroken, attempted, constraint, whyPreferable, residualRisk, revisitWhen",
    )
  })

  it("fails a stale record, saying to delete it", async () => {
    writeRegistry([makeRecord(makeFinding())])
    const result = await runPolicy({ ok: true, files: 7, findings: [] })
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Naming: 1 problem(s). Rename each one as its line says, or, for a name another party fixes, record it in .repo-contract/exceptions/naming.json:",
        '- Stale record in .repo-contract/exceptions/naming.json: "naming:verb:src/a.ts:pathFor"; that name is gone or now follows the rules; delete this entry.',
      ].join("\n"),
    })
  })

  it("fails when the registry does not load, listing each error", async () => {
    writeRegistry([{ id: "naming:verb:src/a.ts:x", version: 2 }])
    const result = await runPolicy({ ok: true, files: 7, findings: [] })
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n")[0]).toBe(
      "Naming: .repo-contract/exceptions/naming.json failed to load. Fix each error:",
    )
    expect(result.rationale).toContain("\n- exceptions[0].justification")
  })

  it("fails when it read 0 files, and when the scan could not run", async () => {
    expect(await runPolicy({ ok: true, files: 0, findings: [] })).toEqual({
      outcome: "fail",
      rationale:
        "Naming: read 0 files, so no name was checked. It reads the TypeScript and JavaScript files git tracks or would track; check that .gitignore does not hide the package's files, then run the check again.",
    })
    expect(await runPolicy({ ok: false, error: "boom." })).toEqual({
      outcome: "fail",
      rationale: "Naming: could not scan the repository: boom. Fix that, then run the check again.",
    })
  })
})

describe("package.json naming settings", () => {
  const readConfig = (naming: unknown) =>
    readNamingConfig({ "internal-package-contract": { naming } }, DICTIONARY)

  it("adds WordNet verbs and platform names with an https source", () => {
    expect(
      readConfig({
        verbs: [
          { name: "issue", reason: "tokens are issued" },
          { name: "grant", reason: "access is granted" },
        ],
        platformNames: [{ name: "pragma", source: "https://sqlite.org/pragma.html" }],
      }),
    ).toEqual({
      verbs: ["issue", "grant"],
      platformNames: ["pragma"],
      componentTypes: [],
      platformMembers: [],
      errors: [],
    })
    expect(readNamingConfig({}, DICTIONARY)).toEqual({
      verbs: [],
      platformNames: [],
      componentTypes: [],
      platformMembers: [],
      errors: [],
    })
  })

  it("rejects a word that is not a WordNet verb, a name with no source, and an unknown setting", () => {
    expect(
      readConfig({
        verbs: [{ name: "git", reason: "x" }, "issue"],
        platformNames: [{ name: "stat" }],
        verb: [],
      }).errors,
    ).toEqual([
      'package.json "internal-package-contract"."naming".verb is not a setting. Use verbs, platformNames, componentTypes or platformMembers, or remove it.',
      'package.json "internal-package-contract"."naming".verbs: "git" is not the base form of a verb in WordNet 3.1 (scripts/naming/wordnet-verbs.txt), so no function name may start with it. Fix the entry or remove it.',
      'package.json "internal-package-contract"."naming".verbs: "issue" needs a "name" (the verb) and a "reason" (why the package\'s names start with it). Fix the entry or remove it.',
      'package.json "internal-package-contract"."naming".platformNames: {"name":"stat"} needs a "name" (an identifier) and a "source" (the https link to the platform\'s docs that name it). Fix the entry or remove it.',
    ])
  })

  it("reads componentTypes, each with a reason, and rejects one without", () => {
    expect(
      readConfig({
        componentTypes: [
          { name: "UiElement", reason: "React comes from the app; components return this." },
        ],
      }).componentTypes,
    ).toEqual(["UiElement"])
    expect(readConfig({ componentTypes: [{ name: "UiElement" }, "Node"] }).errors).toEqual([
      'package.json "internal-package-contract"."naming".componentTypes: {"name":"UiElement"} needs a "name" (a type the package declares) and a "reason" (why its functions are components). Fix the entry or remove it.',
      'package.json "internal-package-contract"."naming".componentTypes: "Node" needs a "name" (a type the package declares) and a "reason" (why its functions are components). Fix the entry or remove it.',
    ])
  })

  it("reads platformMembers, each with an owner, a member and an https source, and rejects one without", () => {
    const source = "https://nodejs.org/api/process.html#processthreadcpuusageprevious"
    expect(
      readConfig({
        platformMembers: [
          { owner: "ProcessLike", member: "threadCpuUsage", source },
          { owner: "Port", member: "stat", source, file: "src/port.ts" },
        ],
      }).platformMembers,
    ).toEqual([
      { owner: "ProcessLike", member: "threadCpuUsage", source },
      { owner: "Port", member: "stat", source, file: "src/port.ts" },
    ])
    expect(
      readConfig({
        platformMembers: [
          { owner: "ProcessLike", member: "threadCpuUsage" },
          {
            owner: "ProcessLike",
            member: "threadCpuUsage",
            source: "http://nodejs.org/api/process.html",
          },
          { owner: "ProcessLike", member: "thread-cpu", source },
          { owner: "ProcessLike", member: "threadCpuUsage", source, file: "" },
          "threadCpuUsage",
        ],
      }).errors,
    ).toEqual([
      'package.json "internal-package-contract"."naming".platformMembers: {"owner":"ProcessLike","member":"threadCpuUsage"} needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.',
      'package.json "internal-package-contract"."naming".platformMembers: {"owner":"ProcessLike","member":"threadCpuUsage","source":"http://nodejs.org/api/process.html"} needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.',
      `package.json "internal-package-contract"."naming".platformMembers: {"owner":"ProcessLike","member":"thread-cpu","source":"${source}"} needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.`,
      `package.json "internal-package-contract"."naming".platformMembers: {"owner":"ProcessLike","member":"threadCpuUsage","source":"${source}","file":""} needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.`,
      'package.json "internal-package-contract"."naming".platformMembers: "threadCpuUsage" needs an "owner" and a "member" (identifiers: the type that declares the member, and its name), a "source" (the https link to the docs that name it) and, if given, a non-empty "file". Fix the entry or remove it.',
    ])
    expect(readConfig({ platformMembers: {} }).errors).toEqual([
      'package.json "internal-package-contract"."naming".platformMembers is not a list. Write a list of { "owner", "member", "source", "file"? } entries.',
    ])
  })

  it("rejects settings of the wrong shape", () => {
    expect(readConfig([]).errors).toEqual([
      'package.json "internal-package-contract"."naming" is not an object. Write { "verbs": [...], "platformNames": [...] }.',
    ])
    expect(readConfig({ verbs: "issue", platformNames: {} }).errors).toEqual([
      'package.json "internal-package-contract"."naming".verbs is not a list. Write a list of { "name", "reason" } entries.',
      'package.json "internal-package-contract"."naming".platformNames is not a list. Write a list of { "name", "source" } entries.',
    ])
  })

  it("lists only lowercase single-word verbs, under WordNet's license notice", () => {
    const text = readFileSync(DICTIONARY_FILE, "utf8")
    expect(text).toContain(
      "# WordNet 3.1 Copyright 2011 by Princeton University.  All rights reserved.",
    )
    expect(DICTIONARY.size).toBe(8431)
    for (const word of DICTIONARY) expect(word).toMatch(/^[a-z]+$/u)
  })
})

describe("the entry script", () => {
  const runScript = () => {
    const out = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8" })
    return JSON.parse(out.stdout) as {
      ok: boolean
      files?: number
      findings?: NamingFinding[]
      error?: string
    }
  }

  it("scans the repository with the package's own TypeScript and the package's verbs", () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      JSON.stringify({
        name: "fixture",
        "internal-package-contract": {
          naming: { verbs: [{ name: "issue", reason: "tokens are issued" }] },
        },
      }),
    )
    mkdirSync(path.join(cwd, "node_modules"))
    symlinkSync(
      path.join(REPO_ROOT, "node_modules", "typescript"),
      path.join(cwd, "node_modules", "typescript"),
    )
    mkdirSync(path.join(cwd, "src"))
    writeFileSync(
      path.join(cwd, "src", "a.ts"),
      "export function issueToken() {}\nexport function tokenFor() {}\n",
    )
    execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd })
    const report = runScript()
    expect(report.ok).toBe(true)
    expect(report.files).toBe(1)
    expect(
      report.findings?.map((finding) => `${finding.file}:${String(finding.line)} ${finding.name}`),
    ).toEqual(["src/a.ts:2 tokenFor"])
  })

  it("fails a platformMembers entry that no member matches, and passes one that matches", () => {
    const source = "https://sqlite.org/pragma.html"
    const write = (naming: unknown) =>
      writeFileSync(
        path.join(cwd, "package.json"),
        JSON.stringify({ "internal-package-contract": { naming } }),
      )
    write({ platformMembers: [{ owner: "Db", member: "pragma", source }] })
    mkdirSync(path.join(cwd, "node_modules"))
    symlinkSync(
      path.join(REPO_ROOT, "node_modules", "typescript"),
      path.join(cwd, "node_modules", "typescript"),
    )
    mkdirSync(path.join(cwd, "src"))
    writeFileSync(path.join(cwd, "src", "a.ts"), "export interface Db {\n  pragma(): void\n}\n")
    execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd })
    expect(runScript()).toEqual({ ok: true, files: 1, findings: [] })
    write({
      platformMembers: [
        { owner: "Db", member: "pragma", source },
        { owner: "Db", member: "vacuum", source, file: "src/a.ts" },
      ],
    })
    expect(runScript()).toEqual({
      ok: false,
      error:
        'package.json "internal-package-contract"."naming".platformMembers lists Db.vacuum in src/a.ts, which no member of that interface, type alias or class matches. Delete the entry, or correct its owner, member or file.',
    })
  })

  it("fails a listed component type the package does not declare", () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      JSON.stringify({
        "internal-package-contract": {
          naming: { componentTypes: [{ name: "Anything", reason: "dodging" }] },
        },
      }),
    )
    mkdirSync(path.join(cwd, "node_modules"))
    symlinkSync(
      path.join(REPO_ROOT, "node_modules", "typescript"),
      path.join(cwd, "node_modules", "typescript"),
    )
    mkdirSync(path.join(cwd, "src"))
    writeFileSync(path.join(cwd, "src", "a.ts"), "export const Foo = (): Anything => 1\n")
    execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd })
    expect(runScript()).toEqual({
      ok: false,
      error:
        'package.json "internal-package-contract"."naming".componentTypes lists Anything, which no file in the package declares or imports from a dependency. Name an interface, type or class the package declares, or one it imports from a package in "dependencies" or "peerDependencies".',
    })
  })

  it("accepts a component type imported from a dependency, and fails one that is unknown or any", () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      JSON.stringify({
        dependencies: { "@acme/shared": "^0.1.0" },
        "internal-package-contract": {
          naming: {
            componentTypes: [
              { name: "UiElement", reason: "shared declares it" },
              { name: "Opaque", reason: "dodging" },
            ],
          },
        },
      }),
    )
    mkdirSync(path.join(cwd, "node_modules"))
    symlinkSync(
      path.join(REPO_ROOT, "node_modules", "typescript"),
      path.join(cwd, "node_modules", "typescript"),
    )
    mkdirSync(path.join(cwd, "src"))
    writeFileSync(
      path.join(cwd, "src", "a.ts"),
      'import type { UiElement } from "@acme/shared"\nexport type Opaque = unknown\nexport const Foo = (): UiElement => ({ type: "div" })\n',
    )
    execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd })
    expect(runScript()).toEqual({
      ok: false,
      error:
        'package.json "internal-package-contract"."naming".componentTypes lists Opaque, which is unknown or any, so any function would count as a component. Name a type that describes what the components return.',
    })
  })

  it("reports wrong settings, and a package without TypeScript, as a scan that could not run", () => {
    writeFileSync(
      path.join(cwd, "package.json"),
      JSON.stringify({
        "internal-package-contract": { naming: { verbs: [{ name: "git", reason: "x" }] } },
      }),
    )
    expect(runScript().error).toContain('"git" is not the base form of a verb in WordNet 3.1')
    writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ name: "fixture" }))
    expect(runScript()).toEqual({
      ok: false,
      error:
        "could not load the package's typescript. Run `npm install --save-dev typescript`, then run the check again.",
    })
  })
})
