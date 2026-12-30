import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import Ajv2020 from "ajv/dist/2020.js"
import { afterAll, describe, expect, it } from "vitest"
import { BENCHMARK_COMPLEXITY_SCHEMA } from "../checks/benchmark-complexity.js"
import { CODE_SCANNING_SCHEMA } from "../checks/code-scanning.js"
import { DIST_URL_SCHEMA } from "../checks/dist-no-urls.js"
import { ENVIRONMENT_EXCEPTION_SCHEMA } from "../checks/environment-exceptions.js"
import { validateExceptionRegistry } from "../checks/exception-record.js"
import type { ExceptionRegistrySchema } from "../checks/exception-record.js"
import { MANAGED_FILE_SCHEMA } from "../checks/managed-files.js"
import { MUTATION_EXCEPTION_SCHEMA } from "../checks/mutation.js"
import { NAMING_EXCEPTION_SCHEMA } from "../checks/naming.js"
import { SECURITY_DEPS_EXCEPTION_SCHEMA } from "../checks/security-deps.js"
import { readDetected } from "../checks/security-dev-deps.js"
import { SOCKET_EXCEPTION_SCHEMA } from "../checks/security-socket.js"
import { SUPPRESSION_EXCEPTION_SCHEMA } from "../checks/suppressions.js"
import { SKIPPED_TESTS_SCHEMA } from "../checks/tests.js"
import { readAdoption } from "../scripts/adoption/mode.mjs"
import { CODERABBIT_EXCEPTION_SCHEMA } from "../scripts/coderabbitai/registry.js"
import { readDeclined } from "../scripts/update-frames.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const SCHEMA_DIR = path.join(ROOT, "schemas")
const EXAMPLE_DIR = path.join(import.meta.dirname, "fixtures/schemas")
const getJson = (file: string) => JSON.parse(readFileSync(file, "utf8"))

/** Every exception registry the standard reads, with the validator that reads it. */
const REGISTRIES: Record<string, ExceptionRegistrySchema<{ readonly id: string }>> = {
  "benchmark-complexity": BENCHMARK_COMPLEXITY_SCHEMA,
  "code-scanning": CODE_SCANNING_SCHEMA,
  coderabbit: CODERABBIT_EXCEPTION_SCHEMA,
  "dist-urls": DIST_URL_SCHEMA,
  environment: ENVIRONMENT_EXCEPTION_SCHEMA,
  "managed-files": MANAGED_FILE_SCHEMA,
  mutation: MUTATION_EXCEPTION_SCHEMA,
  naming: NAMING_EXCEPTION_SCHEMA,
  "security-deps": SECURITY_DEPS_EXCEPTION_SCHEMA,
  "skipped-tests": SKIPPED_TESTS_SCHEMA,
  socket: SOCKET_EXCEPTION_SCHEMA,
  suppressions: SUPPRESSION_EXCEPTION_SCHEMA,
}
const V2_KEYS = [
  "ruleBroken",
  "attempted",
  "constraint",
  "whyPreferable",
  "residualRisk",
  "revisitWhen",
  "expires",
]
const OTHER = [
  "adoption",
  "built-chunks",
  "declined-updates",
  "dev-advisories",
  "surface-contract-baseline",
]

const AJV = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
const FILES = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".schema.json"))
const VALIDATORS = new Map(
  FILES.map((file) => [file, AJV.compile(getJson(path.join(SCHEMA_DIR, file)))] as const),
)
const getSchemaFor = (name: string) =>
  VALIDATORS.get(
    name in REGISTRIES ? `exceptions-${name}.schema.json` : `${name}.schema.json`,
  ) as NonNullable<ReturnType<typeof VALIDATORS.get>>
const getExample = (name: string) =>
  getJson(path.join(EXAMPLE_DIR, `${name in REGISTRIES ? "exceptions-" : ""}${name}.example.json`))
const recordSchema = (name: string) =>
  getJson(path.join(SCHEMA_DIR, `exceptions-${name}.schema.json`)).$defs.record

describe("the schema files", () => {
  it("are one per file the standard reads, and nothing else", () => {
    expect(FILES.sort()).toEqual(
      [
        ...Object.keys(REGISTRIES).map((name) => `exceptions-${name}.schema.json`),
        ...OTHER.map((name) => `${name}.schema.json`),
      ].sort(),
    )
  })

  it("are JSON Schema 2020-12, each with a relative id equal to its file name and a title", () => {
    for (const file of FILES) {
      const schema = getJson(path.join(SCHEMA_DIR, file))
      expect(schema.$schema, file).toBe("https://json-schema.org/draft/2020-12/schema")
      expect(schema.$id, file).toBe(file)
      expect(schema.title, file).toMatch(/^\.repo-contract\//)
      expect(schema.description, file).toEqual(expect.any(String))
    }
  })

  it("are shipped, and reachable as @maverickcer/internal-package-contract/schemas/<file>", () => {
    const manifest = getJson(path.join(ROOT, "package.json"))
    expect(manifest.files).toContain("schemas")
    expect(manifest.exports["./schemas/*"]).toBe("./schemas/*")
  })
})

describe("the committed examples", () => {
  it("has one example for every schema", () => {
    const names = readdirSync(EXAMPLE_DIR)
      .filter((f) => f.endsWith(".example.json"))
      .sort()
    expect(names).toEqual(FILES.map((f) => f.replace(".schema.json", ".example.json")).sort())
  })

  for (const name of [...Object.keys(REGISTRIES), ...OTHER]) {
    it(`${name}: the example is valid against its schema`, () => {
      const validate = getSchemaFor(name)
      expect(validate(getExample(name)), JSON.stringify(validate.errors)).toBe(true)
    })
  }

  for (const [name, schema] of Object.entries(REGISTRIES)) {
    it(`${name}: the example is also accepted by the code that reads it`, () => {
      const result = validateExceptionRegistry(getExample(name).exceptions, schema)
      expect(result).toMatchObject({ ok: true })
    })
  }

  it("covers every .repo-contract file this repository commits", () => {
    const base = path.join(ROOT, ".repo-contract")
    const found: [string, string][] = []
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        found.push([path.join(base, entry.name), entry.name.replace(/\.json$/, "")])
      }
    }
    for (const file of readdirSync(path.join(base, "exceptions"))) {
      found.push([path.join(base, "exceptions", file), file.replace(/\.json$/, "")])
    }
    found.push([path.join(base, "surface-contract/baseline.json"), "surface-contract-baseline"])
    expect(found.length).toBeGreaterThan(3)
    for (const [file, name] of found) {
      const validate = getSchemaFor(name)
      expect(validate, file).toBeDefined()
      expect(validate(getJson(file)), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true)
    }
  })
})

describe("exception registries: the schema says what the parser requires", () => {
  for (const [name, parser] of Object.entries(REGISTRIES)) {
    describe(name, () => {
      const defs = recordSchema(name)
      const base = getExample(name).exceptions.find((r: { version: number }) => r.version === 2)

      it("names the same keys, namespace and required fields as the parser", () => {
        const identity = ["id", "version", "justification", ...parser.metadataKeys]
        expect(Object.keys(defs.properties).sort()).toEqual([...identity, ...V2_KEYS].sort())
        expect([...defs.required].map(String).sort()).toEqual([...identity].sort())
        expect(defs.properties.id.pattern.startsWith(`^${parser.namespace}`)).toBe(true)
        expect(defs.additionalProperties).toBe(false)
      })

      it("rejects, as the parser does, a record without any key it requires", () => {
        const validate = getSchemaFor(name)
        for (const key of [...defs.required, ...V2_KEYS]) {
          const record = { ...base }
          delete record[key]
          expect(validate({ exceptions: [record] }), `${name} without ${key}`).toBe(false)
          const parsed = validateExceptionRegistry([record], parser)
          expect(parsed.ok, `${name} without ${key}`).toBe(false)
          expect(JSON.stringify(parsed), `${name} without ${key}`).toContain(`.${key}`)
        }
      })

      it("rejects an unknown key, an id outside the namespace and a wrong version", () => {
        const validate = getSchemaFor(name)
        for (const bad of [
          { ...base, surprise: "x" },
          { ...base, id: "other:thing" },
          { ...base, id: parser.namespace },
          { ...base, version: 3 },
          { ...base, justification: 7 },
        ]) {
          expect(validate({ exceptions: [bad] }), JSON.stringify(bad)).toBe(false)
          expect(validateExceptionRegistry([bad], parser).ok, JSON.stringify(bad)).toBe(false)
        }
      })

      it("takes the structured fields only on a version 2 record", () => {
        const validate = getSchemaFor(name)
        const legacy = { ...base, version: 1 }
        expect(validate({ exceptions: [legacy] })).toBe(false)
        expect(validateExceptionRegistry([legacy], parser).ok).toBe(false)
        const bare = Object.fromEntries(
          Object.entries(base).filter(([key]) => !V2_KEYS.includes(key)),
        )
        expect(validate({ exceptions: [{ ...bare, version: 1 }] })).toBe(true)
        expect(validateExceptionRegistry([{ ...bare, version: 1 }], parser)).toMatchObject({
          ok: true,
        })
      })

      it("takes an expiry that is empty or a day, as the parser does", () => {
        const validate = getSchemaFor(name)
        for (const [expires, ok] of [
          ["", true],
          ["2099-12-31", true],
          ["soon", false],
          ["2099-1-1", false],
        ] as const) {
          const record = { ...base, expires }
          expect(validate({ exceptions: [record] }), expires).toBe(ok)
          expect(validateExceptionRegistry([record], parser).ok, expires).toBe(ok)
        }
      })
    })
  }

  it("takes the closed words of the security registries as the parsers do", () => {
    for (const name of ["code-scanning", "coderabbit", "security-deps", "socket", "dist-urls"]) {
      const validate = getSchemaFor(name)
      const parser = REGISTRIES[name] as ExceptionRegistrySchema<{ readonly id: string }>
      const base = getExample(name).exceptions[0]
      for (const [key, value] of [
        ["exceptionType", "made-up"],
        ["method", "made-up"],
        ["method", "mechanical-reverification"],
        ["exceptionType", "validated-false-positive"],
      ] as const) {
        const record = { ...base, [key]: value }
        expect(validate({ exceptions: [record] }), `${name} ${key}=${value}`).toBe(
          validateExceptionRegistry([record], parser).ok,
        )
      }
    }
  })

  it("takes a closed severity where the parser does", () => {
    for (const name of ["coderabbit", "security-deps", "socket"]) {
      const validate = getSchemaFor(name)
      const parser = REGISTRIES[name] as ExceptionRegistrySchema<{ readonly id: string }>
      const base = getExample(name).exceptions[0]
      const record = { ...base, severity: "nonsense" }
      expect(validate({ exceptions: [record] }), name).toBe(false)
      expect(validateExceptionRegistry([record], parser).ok, name).toBe(false)
    }
  })

  it("takes an empty registry and refuses a registry without its list", () => {
    const validate = getSchemaFor("environment")
    expect(validate({ exceptions: [] })).toBe(true)
    expect(validate({})).toBe(false)
    expect(validate({ exceptions: {} })).toBe(false)
  })
})

describe("the other files: the schema says what the code requires", () => {
  const temp: string[] = []
  const getScratch = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-schemas-"))
    temp.push(dir)
    return dir
  }
  afterAll(() => {
    for (const dir of temp) rmSync(dir, { recursive: true, force: true })
  })

  it("dev-advisories.json: every key of an entry, and the list, is required by readDetected", () => {
    const validate = getSchemaFor("dev-advisories")
    const base = getExample("dev-advisories")
    const read = (value: unknown) => readDetected(JSON.stringify(value), "2099-01-01").ok
    expect(read(base)).toBe(true)
    expect(validate(base)).toBe(true)
    for (const key of Object.keys(base.advisories[0])) {
      const entry = { ...base.advisories[0] }
      delete entry[key]
      expect(read({ advisories: [entry] }), key).toBe(false)
      expect(validate({ advisories: [entry] }), key).toBe(false)
    }
    expect(read({ advisories: [{ ...base.advisories[0], extra: 1 }] })).toBe(false)
    expect(validate({ advisories: [{ ...base.advisories[0], extra: 1 }] })).toBe(false)
    expect(read({})).toBe(false)
    expect(validate({})).toBe(false)
    expect(read({ advisories: [{ ...base.advisories[0], detected: "2026-02-30" }] })).toBe(false)
    const reviewed = {
      via: ["GHSA-0000-0000-0000"],
      nodes: ["node_modules/left-pad"],
      reason: "dev only",
      recheck: "a fix ships",
    }
    expect(read({ advisories: [{ ...base.advisories[0], reviewed }] })).toBe(true)
    expect(validate({ advisories: [{ ...base.advisories[0], reviewed }] })).toBe(true)
    for (const bad of [
      { ...reviewed, via: [] },
      { ...reviewed, reason: "" },
      { ...reviewed, extra: 1 },
    ]) {
      expect(read({ advisories: [{ ...base.advisories[0], reviewed: bad }] })).toBe(false)
      expect(validate({ advisories: [{ ...base.advisories[0], reviewed: bad }] })).toBe(false)
    }
  })

  it("declined-updates.json: every key of an entry is required by readDeclined", () => {
    const validate = getSchemaFor("declined-updates")
    const base = getExample("declined-updates")
    const read = (value: unknown) => readDeclined(JSON.stringify(value)).problems.length === 0
    expect(read(base)).toBe(true)
    expect(validate(base)).toBe(true)
    for (const key of Object.keys(base[0])) {
      const entry = { ...base[0] }
      delete entry[key]
      expect(read([entry]), key).toBe(false)
      expect(validate([entry]), key).toBe(false)
    }
    for (const bad of [
      { ...base[0], extra: 1 },
      { ...base[0], major: -1 },
      { ...base[0], major: 1.5 },
      { ...base[0], name: "" },
      { ...base[0], reason: "too short" },
    ]) {
      expect(read([bad]), JSON.stringify(bad)).toBe(false)
      expect(validate([bad]), JSON.stringify(bad)).toBe(false)
    }
    expect(read({})).toBe(false)
    expect(validate({})).toBe(false)
  })

  it("adoption.json: every key is required by readAdoption", () => {
    const validate = getSchemaFor("adoption")
    const base = getExample("adoption")
    const read = (value: unknown) => {
      const dir = getScratch()
      mkdirSync(path.join(dir, ".repo-contract"))
      writeFileSync(path.join(dir, ".repo-contract/adoption.json"), JSON.stringify(value))
      return readAdoption(dir, new Date("2026-02-01T00:00:00Z")).state
    }
    expect(read(base)).toBe("active")
    expect(validate(base)).toBe(true)
    for (const key of Object.keys(base)) {
      const value = { ...base }
      delete value[key]
      expect(read(value), key).toBe("invalid")
      expect(validate(value), key).toBe(false)
    }
    expect(read({ ...base, version: 2 })).toBe("invalid")
    expect(validate({ ...base, version: 2 })).toBe(false)
  })

  it("built-chunks.json: the keys and record fields match what the check reads", () => {
    const validate = getSchemaFor("built-chunks")
    const base = getExample("built-chunks")
    const getErrorsFor = (value: unknown) => {
      const dir = getScratch()
      mkdirSync(path.join(dir, ".repo-contract"))
      writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ exports: { "./cli": "./dist/cli.js", "./cli/run": "./dist/run.js" } }),
      )
      writeFileSync(path.join(dir, ".repo-contract/built-chunks.json"), JSON.stringify(value))
      const run = spawnSync(process.execPath, [path.join(ROOT, "scripts/check-built-chunks.mjs")], {
        cwd: dir,
        encoding: "utf8",
      })
      return (JSON.parse(run.stdout) as { errors: string[] }).errors
    }
    expect(getErrorsFor(base)).toEqual([])
    expect(validate(base)).toBe(true)
    expect(getErrorsFor({})).toEqual([])
    expect(validate({})).toBe(true)
    const record = base.upstream[0]
    for (const key of Object.keys(record)) {
      const upstream = { ...record }
      delete upstream[key]
      const optional = key === "link"
      expect(getErrorsFor({ upstream: [upstream] }).length === 0, key).toBe(optional)
      expect(validate({ upstream: [upstream] }), key).toBe(optional)
    }
    for (const bad of [
      { surprise: 1 },
      { apart: [[]] },
      { apart: [["cli"]] },
      { apart: "./cli" },
      { upstream: [{ ...record, extra: 1 }] },
      { upstream: [{ ...record, review: "soon" }] },
      { upstream: [{ ...record, name: " " }] },
    ]) {
      expect(getErrorsFor(bad).length > 0, JSON.stringify(bad)).toBe(true)
      expect(validate(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  it("surface-contract/baseline.json: the keys the check compares are required", () => {
    const validate = getSchemaFor("surface-contract-baseline")
    const base = getExample("surface-contract-baseline")
    for (const key of Object.keys(base)) {
      const value = { ...base }
      delete value[key]
      expect(validate(value), key).toBe(false)
    }
    expect(validate({ ...base, packageVersion: "next" })).toBe(false)
  })
})
