import { mkdtempSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import {
  createAliasResolutionCache,
  loadTsconfigPaths,
  readPathMappingOptions,
  resolveAliasImport,
  formatTypescriptPath,
} from "../runtime/resolve-tsconfig-paths.js"
import type { BuildFileSystem } from "../runtime/build-fs.js"

const FIXTURE_ROOT = mkdtempSync(path.join(os.tmpdir(), "ipc-resolve-tsconfig-paths-"))
const NODE_BUILD_FS: BuildFileSystem = {
  readFile: (p, encoding) => fs.readFile(p, encoding),
  writeFile: (p, data, encoding) => fs.writeFile(p, data, encoding),
  mkdir: async (p, options) => {
    await fs.mkdir(p, options)
  },
  readdir: (p, options) => fs.readdir(p, options),
  stat: (p) => fs.stat(p),
  realpath: (p) => fs.realpath(p),
}

async function writeJson(relativePath: string, value: unknown): Promise<string> {
  const filePath = path.join(FIXTURE_ROOT, relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8")
  return filePath
}

async function writeFile(relativePath: string, content: string): Promise<string> {
  const filePath = path.join(FIXTURE_ROOT, relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, content, "utf8")
  return filePath
}

beforeAll(async () => {
  await fs.rm(FIXTURE_ROOT, { recursive: true, force: true })

  // Scenario: default auto-detection finds `root/tsconfig.json`.
  await writeJson("default-autodetect/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
  })
  await writeFile("default-autodetect/src/env.schema.ts", "export const a = 1;\n")

  // Scenario: no tsconfig.json at all; default auto-detection must be silent.
  await fs.mkdir(path.join(FIXTURE_ROOT, "no-tsconfig"), { recursive: true })

  // Scenario: explicit override path.
  await writeJson("explicit-override/custom.tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
  })

  // Scenario: malformed JSON. NOTE: a truncated-but-tolerated fixture like
  // `{ "compilerOptions": ` is silently accepted by `ts.readConfigFile()`
  // (parsed as if the dangling key were absent) and hits the "no paths"
  // path instead of `readResult.error`; the same gotcha data-cap's
  // identical file already documented. This needs to be genuinely
  // unparseable JSON.
  await writeFile("malformed/tsconfig.json", "}}}} not json {{{{")

  // Scenario: tsconfig.json with neither `paths` nor `baseUrl`.
  await writeJson("no-paths/tsconfig.json", { compilerOptions: { target: "ES2020" } })
  await writeJson("diagnostics/tsconfig.json", {
    compilerOptions: { target: "ES2099", module: "ES2099", paths: { "@/*": ["./src/*"] } },
  })
  await writeJson("injected/tsconfig.json", { compilerOptions: { target: "ES2020" } })

  // Scenario: `paths` is present but declares zero entries (distinct from
  // `paths` being entirely absent; `paths !== undefined` alone doesn't
  // short-circuit here, `Object.keys(paths).length > 0` genuinely has to run).
  await writeJson("empty-paths/tsconfig.json", { compilerOptions: { paths: {} } })

  // Scenario: `paths` is genuinely non-empty, with NO `baseUrl` at all;
  // distinguishes `hasPaths` actually being computed `true` from a
  // (wrongly) hardcoded `false`: with no `baseUrl` to fall back on, only a
  // correctly-computed `hasPaths` makes `loadTsconfigPaths()` build a
  // resolution at all.
  await writeJson("paths-only-no-baseurl/tsconfig.json", {
    compilerOptions: { paths: { "@/*": ["src/*"] } },
  })

  // Scenario: `baseUrl` set with no `paths` at all.
  await writeJson("baseurl-only/tsconfig.json", { compilerOptions: { baseUrl: "." } })
  await writeFile("baseurl-only/src/env/schema.ts", "export const b = 1;\n")

  // Scenario: `extends` chain; `paths` declared only in the base config.
  await writeJson("extends-chain/base.tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
  })
  await writeJson("extends-chain/tsconfig.json", { extends: "./base.tsconfig.json" })
  await writeFile("extends-chain/src/env.schema.ts", "export const c = 1;\n")

  // Scenario: multiple fallback targets for one alias; only the second exists.
  await writeJson("multi-fallback/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@env/*": ["generated/*", "src/*"] } },
  })
  await writeFile("multi-fallback/src/foo.ts", "export const d = 1;\n")

  // Scenario: a contrived alias resolving into node_modules; must be discarded.
  await writeJson("node-modules-boundary/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@pkg/*": ["node_modules/@pkg/*"] } },
  })
  await writeFile("node-modules-boundary/node_modules/@pkg/foo.ts", "export const e = 1;\n")

  // Scenario: resolution caching.
  await writeJson("caching/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
  })
  await writeFile("caching/src/foo.ts", "export const f = 1;\n")

  // Scenario: a cached resolution must survive the underlying file being
  // deleted after the first (real) resolution.
  await writeJson("cache-survives-deletion/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
  })
  await writeFile("cache-survives-deletion/src/foo.ts", "export const h = 1;\n")

  // Scenario: the resolved file's normalized path contains ".tsx" as a
  // DIRECTORY segment (`src.tsx/`), but its own real extension is ".js";
  // distinguishes the anchored `/\.tsx?$/` from an anchor-less `/\.tsx?/`,
  // which would wrongly match the mid-path substring.
  await writeJson("tsx-anchor/tsconfig.json", {
    compilerOptions: { baseUrl: ".", paths: { "@/*": ["src.tsx/*"] }, allowJs: true },
  })
  await writeFile("tsx-anchor/src.tsx/foo.js", "export const i = 1;\n")
})

afterAll(async () => {
  await fs.rm(FIXTURE_ROOT, { recursive: true, force: true })
})

function getRoot(name: string): string {
  return path.join(FIXTURE_ROOT, name)
}

describe("formatTypescriptPath", () => {
  it("writes a path with / for the compiler, whatever separator the platform uses", () => {
    expect(formatTypescriptPath("C:\\Users\\me\\app\\tsconfig.json", "\\")).toBe(
      "C:/Users/me/app/tsconfig.json",
    )
    expect(formatTypescriptPath("/home/me/app/tsconfig.json", "/")).toBe(
      "/home/me/app/tsconfig.json",
    )
    // Only the platform's own separator is one; a backslash in a name on another platform is part of the name.
    expect(formatTypescriptPath("/home/a\\b/tsconfig.json", "/")).toBe("/home/a\\b/tsconfig.json")
  })
})

describe("loadTsconfigPaths", () => {
  it("refuses the positional call form and names the options object", async () => {
    const root = getRoot("default-autodetect")
    // @ts-expect-error -- the call form before 0.22.0, as a JavaScript caller still writes it
    const call = () => loadTsconfigPaths("demo-pkg", root, undefined, NODE_BUILD_FS)
    const error: unknown = await call().then(
      () => undefined,
      (reason: unknown) => reason,
    )
    expect(error).toBeInstanceOf(TypeError)
    expect(error).toHaveProperty(
      "message",
      "loadTsconfigPaths takes one options object: loadTsconfigPaths({ product, root, tsconfig, fs }).",
    )
  })

  it("refuses null, a list and a plain value the same way", async () => {
    for (const input of [null, [], "demo-pkg"])
      // @ts-expect-error: what a JavaScript caller can still pass
      await expect(loadTsconfigPaths(input)).rejects.toThrow(
        /^loadTsconfigPaths takes one options object: /u,
      )
  })

  it("reads a folder named tsconfig.json as no tsconfig", async () => {
    const root = getRoot("folder-tsconfig")
    await fs.mkdir(path.join(root, "tsconfig.json"), { recursive: true })
    expect(await loadTsconfigPaths({ product: "demo-pkg", root, fs: NODE_BUILD_FS })).toEqual({
      resolution: undefined,
      warning: undefined,
    })
  })

  it("warns, instead of rejecting, whatever value the filesystem rejects with", async () => {
    const root = getRoot("injected")
    const configFile = path.join(root, "tsconfig.json")
    for (const [reason, text] of [
      ["disk gone", "disk gone"],
      [null, "null"],
      [undefined, "undefined"],
      [Object.assign(new Error("odd code"), { code: 42 }), "odd code"],
    ] as const) {
      const odd: BuildFileSystem = {
        ...NODE_BUILD_FS,
        stat: () => Promise.reject(reason),
      }
      expect(await loadTsconfigPaths({ product: "demo-pkg", root, fs: odd })).toEqual({
        resolution: undefined,
        warning: {
          file: configFile,
          message: `Could not check whether "${configFile}" exists (no error code): ${text}. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
        },
      })
    }
  })

  it("auto-detects root/tsconfig.json by default", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("default-autodetect"),
      fs: NODE_BUILD_FS,
    })
    expect(warning).toBeUndefined()
    expect(resolution).toBeDefined()
    expect(resolution?.configFile).toBe(path.join(getRoot("default-autodetect"), "tsconfig.json"))
  })

  it("is silent when no tsconfig.json exists and no explicit path was given", async () => {
    const result = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("no-tsconfig"),
      fs: NODE_BUILD_FS,
    })
    expect(result).toStrictEqual({ resolution: undefined, warning: undefined })
  })

  it("resolves an explicit override path relative to root", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("explicit-override"),
      tsconfig: "custom.tsconfig.json",
      fs: NODE_BUILD_FS,
    })
    expect(warning).toBeUndefined()
    expect(resolution).toBeDefined()
    expect(resolution?.configFile).toBe(
      path.join(getRoot("explicit-override"), "custom.tsconfig.json"),
    )
  })

  it("warns when an explicit override path doesn't exist", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("no-tsconfig"),
      tsconfig: "missing.json",
      fs: NODE_BUILD_FS,
    })
    expect(resolution).toBeUndefined()
    expect(warning).toBeDefined()
    expect(warning?.message).toContain("missing.json")
  })

  it("disables alias resolution entirely when tsconfig: false", async () => {
    const result = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("default-autodetect"),
      tsconfig: false,
      fs: NODE_BUILD_FS,
    })
    expect(result).toStrictEqual({ resolution: undefined, warning: undefined })
  })

  it("warns on malformed JSON, with the exact configFile path and a real parse-error detail in the message", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("malformed"),
      fs: NODE_BUILD_FS,
    })
    expect(resolution).toBeUndefined()
    expect(warning?.message).toContain("Could not parse")
    expect(warning?.message).toContain(path.join(getRoot("malformed"), "tsconfig.json"))
  })

  it("is a no-op, without warning, when the tsconfig declares neither paths nor baseUrl", async () => {
    const result = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("no-paths"),
      fs: NODE_BUILD_FS,
    })
    expect(result).toStrictEqual({ resolution: undefined, warning: undefined })
  })

  it("is a no-op when paths is present but declares no entries at all, and no baseUrl either", async () => {
    const result = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("empty-paths"),
      fs: NODE_BUILD_FS,
    })
    expect(result).toStrictEqual({ resolution: undefined, warning: undefined })
  })

  it("builds a resolution for a genuinely non-empty paths, even with no baseUrl at all", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("paths-only-no-baseurl"),
      fs: NODE_BUILD_FS,
    })
    expect(warning).toBeUndefined()
    expect(resolution).toBeDefined()
    expect(resolution?.compilerOptions.paths).toBeDefined()
  })

  it("builds a resolution for a baseUrl-only tsconfig with no paths at all", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("baseurl-only"),
      fs: NODE_BUILD_FS,
    })
    expect(warning).toBeUndefined()
    expect(resolution).toBeDefined()
    const options = resolution?.compilerOptions
    expect(options && readPathMappingOptions(options).baseUrl).toBeDefined()
  })

  it("reports what the compiler rejects in the config, and still uses the paths that parsed", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("diagnostics"),
      fs: NODE_BUILD_FS,
    })
    expect(warning?.file).toBe(path.join(getRoot("diagnostics"), "tsconfig.json"))
    expect(warning?.message).toContain("has problems the compiler reported: ")
    expect(warning?.message).toContain("--target")
    expect(warning?.message).toMatch(/--target.*; .*--module|--module.*; .*--target/)
    expect(resolution?.compilerOptions.paths).toStrictEqual({ "@/*": ["./src/*"] })
  })

  it("reads the config through the filesystem it is handed, not the disk directly", async () => {
    const injected: BuildFileSystem = {
      ...NODE_BUILD_FS,
      readFile: async () => JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
    }
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("injected"),
      fs: injected,
    })
    expect(warning).toBeUndefined()
    expect(resolution?.compilerOptions.paths).toStrictEqual({ "@/*": ["./src/*"] })
  })

  it("warns, instead of rejecting, when the config exists but cannot be read", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    const unreadable: BuildFileSystem = {
      ...NODE_BUILD_FS,
      readFile: () => Promise.reject(new Error("EACCES: permission denied")),
    }
    expect(
      await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: unreadable }),
    ).toEqual({
      resolution: undefined,
      warning: {
        file: configFile,
        message: `Could not read "${configFile}": EACCES: permission denied`,
      },
    })
  })

  /** An error as Node.js's fs gives it: `code` is the error's own property. */
  const makeCodedError = (code: string, message: string) =>
    Object.assign(new Error(message), { code })

  it("warns with the code, never reading as no tsconfig, when the stat of the config fails for another reason", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    const denied: BuildFileSystem = {
      ...NODE_BUILD_FS,
      stat: () => Promise.reject(makeCodedError("EACCES", "EACCES: permission denied, stat")),
    }
    const expected = {
      resolution: undefined,
      warning: {
        file: configFile,
        message: `Could not check whether "${configFile}" exists (EACCES): EACCES: permission denied, stat. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
      },
    }
    expect(
      await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: denied }),
    ).toEqual(expected)
    expect(
      await loadTsconfigPaths({
        product: "demo-pkg",
        root: getRoot("injected"),
        tsconfig: "tsconfig.json",
        fs: denied,
      }),
    ).toEqual(expected)
  })

  it("reads only an own ENOENT or ENOTDIR code as no tsconfig", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    for (const code of ["ENOENT", "ENOTDIR"]) {
      const missing: BuildFileSystem = {
        ...NODE_BUILD_FS,
        stat: () => Promise.reject(makeCodedError(code, `${code}: no such file, stat`)),
      }
      expect(
        await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: missing }),
      ).toEqual({
        resolution: undefined,
        warning: undefined,
      })
    }
    // A code only on the prototype is not the error's own, so it is not taken as "missing".
    const inherited = Object.create(makeCodedError("ENOENT", "inherited")) as Error
    const odd: BuildFileSystem = { ...NODE_BUILD_FS, stat: () => Promise.reject(inherited) }
    expect(
      (await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: odd })).warning
        ?.message,
    ).toBe(
      `Could not check whether "${configFile}" exists (no error code): inherited. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
    )
  })

  it("reads an own code the same way after Object.prototype.hasOwnProperty is replaced, since it never calls it", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    const inherited = Object.create(makeCodedError("ENOENT", "inherited")) as Error
    const odd: BuildFileSystem = { ...NODE_BUILD_FS, stat: () => Promise.reject(inherited) }
    const original = Object.prototype.hasOwnProperty
    // A replacement that lies about this one error only, so nothing else in the process reads a wrong answer.
    Object.prototype.hasOwnProperty = function (this: unknown, key: PropertyKey) {
      return this === inherited ? true : original.call(this, key)
    }
    try {
      expect(
        (await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: odd }))
          .warning?.message,
      ).toBe(
        `Could not check whether "${configFile}" exists (no error code): inherited. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
      )
    } finally {
      Object.prototype.hasOwnProperty = original
    }
  })

  it("reads an own code the same way after Reflect.getOwnPropertyDescriptor is replaced, since it read it at load", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    const inherited = Object.create(makeCodedError("ENOENT", "inherited")) as Error
    const odd: BuildFileSystem = { ...NODE_BUILD_FS, stat: () => Promise.reject(inherited) }
    const original: (target: object, key: PropertyKey) => PropertyDescriptor | undefined =
      Reflect.getOwnPropertyDescriptor
    // A replacement that lies about this one error only, so nothing else in the process reads a wrong answer.
    const replace = (value: typeof original) => {
      Object.defineProperty(Reflect, "getOwnPropertyDescriptor", {
        value,
        writable: true,
        configurable: true,
      })
    }
    replace((target, key) => (target === inherited ? { value: "ENOENT" } : original(target, key)))
    try {
      expect(
        (await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: odd }))
          .warning?.message,
      ).toBe(
        `Could not check whether "${configFile}" exists (no error code): inherited. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
      )
    } finally {
      replace(original)
    }
  })

  it("names the code in the warning when the config cannot be read", async () => {
    const configFile = path.join(getRoot("injected"), "tsconfig.json")
    const unreadable: BuildFileSystem = {
      ...NODE_BUILD_FS,
      readFile: () => Promise.reject(makeCodedError("EIO", "EIO: i/o error, read")),
    }
    expect(
      (await loadTsconfigPaths({ product: "demo-pkg", root: getRoot("injected"), fs: unreadable }))
        .warning,
    ).toEqual({
      file: configFile,
      message: `Could not read "${configFile}" (EIO): EIO: i/o error, read`,
    })
  })

  it("resolves paths declared only through an extends chain", async () => {
    const { resolution, warning } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("extends-chain"),
      fs: NODE_BUILD_FS,
    })
    expect(warning).toBeUndefined()
    expect(resolution).toBeDefined()
    expect(resolution?.compilerOptions.paths).toBeDefined()
  })
})

describe("resolveAliasImport", () => {
  it("refuses the positional call form and names the options object", () => {
    const cache = createAliasResolutionCache()
    const root = getRoot("paths-only-no-baseurl")
    const resolution = { compilerOptions: {}, configFile: path.join(root, "tsconfig.json") }
    const file = path.join(root, "src", "a.ts")
    // @ts-expect-error -- the call form before 0.22.0, as a JavaScript caller still writes it
    const call = () => resolveAliasImport("@/foo.js", file, resolution, cache)
    expect(call).toThrow(TypeError)
    expect(call).toThrow(
      /^resolveAliasImport takes one options object: resolveAliasImport\(\{ specifier, importingFile, resolution, cache \}\)\.$/u,
    )
    expect(cache.resolutions.size).toBe(0)
  })

  it("refuses null, a list and a plain value the same way", () => {
    for (const input of [null, [], "@/foo.js"])
      // @ts-expect-error: what a JavaScript caller can still pass
      expect(() => resolveAliasImport(input)).toThrow(
        /^resolveAliasImport takes one options object: /u,
      )
  })

  it("resolves a bare specifier via `paths`", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("default-autodetect"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("default-autodetect"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "@/env.schema.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(resolved).toBe(path.join(getRoot("default-autodetect"), "src/env.schema.ts"))
  })

  it("resolves a bare specifier via `baseUrl` alone, with no `paths` configured", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("baseurl-only"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("baseurl-only"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "src/env/schema.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(resolved).toBe(path.join(getRoot("baseurl-only"), "src/env/schema.ts"))
  })

  it("resolves the first existing target among multiple fallback paths for one alias", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("multi-fallback"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("multi-fallback"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "@env/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    // "generated/foo.ts" doesn't exist; "src/foo.ts" does: ts.resolveModuleName()
    // must fall through to the second target, exactly like tsc itself would.
    expect(resolved).toBe(path.join(getRoot("multi-fallback"), "src/foo.ts"))
  })

  it("discards a resolution that lands inside node_modules -- that's ADR 0014's mechanism, not this one's", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("node-modules-boundary"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("node-modules-boundary"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "@pkg/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(resolved).toBeUndefined()
  })

  it("returns undefined for a specifier that doesn't resolve to any real file", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("default-autodetect"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("default-autodetect"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "@/does-not-exist.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(resolved).toBeUndefined()
  })

  it("memoizes repeated resolution of the same (importingFile, specifier) pair", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("caching"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("caching"), "consumer.ts")

    const first = resolveAliasImport({
      specifier: "@/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(cache.resolutions.size).toBe(1)

    const second = resolveAliasImport({
      specifier: "@/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    // Same (importingFile, specifier) pair: served from cache, no new entry.
    expect(cache.resolutions.size).toBe(1)
    expect(first).toBe(second)

    resolveAliasImport({
      specifier: "@/does-not-exist.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    // A distinct specifier is a distinct cache key, including the `undefined` miss.
    expect(cache.resolutions.size).toBe(2)
  })

  it("a cached resolution survives the underlying file being deleted afterward", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("cache-survives-deletion"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("cache-survives-deletion"), "consumer.ts")

    const first = resolveAliasImport({
      specifier: "@/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(first).toBe(path.join(getRoot("cache-survives-deletion"), "src/foo.ts"))

    await fs.rm(path.join(getRoot("cache-survives-deletion"), "src/foo.ts"))

    const second = resolveAliasImport({
      specifier: "@/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(second).toBe(first)
  })

  it("rejects a resolved file whose real extension is .js, even though its directory is literally named 'src.tsx'", async () => {
    const { resolution } = await loadTsconfigPaths({
      product: "demo-pkg",
      root: getRoot("tsx-anchor"),
      fs: NODE_BUILD_FS,
    })
    const cache = createAliasResolutionCache()
    const importingFile = path.join(getRoot("tsx-anchor"), "consumer.ts")
    const resolved = resolveAliasImport({
      specifier: "@/foo.js",
      importingFile,
      resolution: resolution!,
      cache,
    })
    expect(resolved).toBeUndefined()
  })
})

describe("when no usable compiler resolved", () => {
  it("names the consuming package, and only once a tsconfig exists to read", async () => {
    vi.resetModules()
    vi.doMock("../runtime/typescript.js", () => ({ TYPESCRIPT_COMPILER: {} }))
    try {
      const unusable = await import("../runtime/resolve-tsconfig-paths.js")
      await expect(
        unusable.loadTsconfigPaths({
          product: "demo-pkg",
          root: getRoot("default-autodetect"),
          fs: NODE_BUILD_FS,
        }),
      ).rejects.toThrow(/^demo-pkg's build-time scanner/)
      await expect(
        unusable.loadTsconfigPaths({
          product: "demo-pkg",
          root: getRoot("no-tsconfig"),
          fs: NODE_BUILD_FS,
        }),
      ).resolves.toEqual({ resolution: undefined, warning: undefined })
    } finally {
      vi.doUnmock("../runtime/typescript.js")
      vi.resetModules()
    }
  })
})
