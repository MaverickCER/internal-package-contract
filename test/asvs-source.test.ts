// Scans of what IPC ships that back OWASP ASVS rows about what the package does not do. Each title is cited by a row
// of specs/asvs.json, so a rename here fails test/asvs-map.test.ts until the row follows.
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"
import { parse as parseYaml } from "yaml"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")

/** Every source file under a folder, typings left out. */
function getFilesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : getFilesUnder(full)
    return /\.(?:ts|mts|mjs|cjs|js)$/u.test(entry.name) && !/\.d\.m?ts$/u.test(entry.name)
      ? [full]
      : []
  })
}

/**
 * The code IPC ships and runs: package.json `files`, less `template/`. A template's files are written into a
 * consumer's repository and run there as the consumer's own code.
 */
const SOURCES = [
  ...["bin", "checks", "config", "hooks", "runtime", "reexports", "scripts"].flatMap((dir) =>
    getFilesUnder(path.join(ROOT, dir)),
  ),
  ...["contract.ts", "logs.ts", "ci/env.schema.ts", "eslint.config.mjs", "prettier.config.mjs"].map(
    (file) => path.join(ROOT, file),
  ),
]

/**
 * Any call into node:crypto or Web Crypto: hashes, MACs, signatures, key derivation and random values. Case is ignored,
 * so a `SUBTLE` alias of `webcrypto.subtle` is seen too.
 */
const CRYPTO_CALL =
  /\b(?:createHash|createHmac|createSign|createVerify|createCipheriv|createDecipheriv|pbkdf2(?:Sync)?|scrypt(?:Sync)?|randomBytes|randomUUID|randomInt|getRandomValues|generateKeyPair(?:Sync)?)\s*\(|\bcrypto\.hash\s*\(|\bsubtle\.\w+\s*\(/iu

/** The code lines of a file: comment lines and blank lines left out. */
function getCodeLines(file: string): string[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line) && line.trim() !== "")
}

/** The files and lines that match a pattern, as `file: line`. */
function getHits(pattern: RegExp, files: readonly string[] = SOURCES): string[] {
  return files.flatMap((file) =>
    getCodeLines(file)
      .filter((line) => pattern.test(line))
      .map((line) => `${path.relative(ROOT, file).split(path.sep).join("/")}: ${line.trim()}`),
  )
}

describe("what the shipped source does not do", () => {
  it("has files to scan", () => {
    expect(SOURCES.length).toBeGreaterThan(250)
    expect(SOURCES.every((file) => existsSync(file))).toBe(true)
  })

  it("calls no eval and builds no function from text in shipped source", () => {
    expect(
      getHits(/(?<![\w.$])eval\s*\(|\bnew\s+Function\s*\(|(?<![\w.$])Function\s*\(\s*["'`]/u),
    ).toEqual([])
  })

  it("starts every process with an argument list: no shell option, no exec or execSync", () => {
    expect(getHits(/\bshell\s*:/u)).toEqual([])
    // `exec` and `execSync` run their command in a shell; no shipped file imports them.
    expect(getHits(/\b(?:exec|execSync)\b[^\n]*from\s+["'](?:node:)?child_process["']/u)).toEqual(
      [],
    )
    expect(
      getHits(/require\(\s*["'](?:node:)?child_process["']\s*\)\.(?:exec|execSync)\b/u),
    ).toEqual([])
    // A control: the scan sees the imports it judges.
    expect(
      getHits(/\bexecFileSync\b[^\n]*from\s+["']node:child_process["']/u).length,
    ).toBeGreaterThan(0)
  })

  it("hashes only with SHA-256 in shipped source", () => {
    const hashing = getHits(
      /createHash\s*\(|createHmac\s*\(|\bcrypto\.hash\s*\(|subtle\.digest\s*\(/u,
    )
    expect(hashing.length).toBeGreaterThan(0)
    expect(hashing.filter((line) => !line.includes('createHash("sha256")'))).toEqual([])
  })

  it("calls cryptography only in the files SECURITY.md's inventory lists, and the inventory lists only those", () => {
    const calling = [...new Set(getHits(CRYPTO_CALL).map((line) => line.split(": ")[0]!))].sort()
    const section = read("SECURITY.md").split("## Cryptography")[1]?.split("\n## ")[0] ?? ""
    const listed = [...section.matchAll(/^\| `([^`]+\.(?:mjs|ts))`/gmu)]
      .map((match) => match[1]!)
      .sort()
    expect(calling.length).toBeGreaterThan(4)
    expect(listed).toEqual(calling)
  })

  it("calls cryptography in the security test kit only in the files SECURITY.md's kit inventory lists, and the inventory lists only those", () => {
    const kit = getFilesUnder(path.join(ROOT, "security"))
    const calling = [
      ...new Set(getHits(CRYPTO_CALL, kit).map((line) => line.split(": ")[0]!)),
    ].sort()
    const section =
      read("SECURITY.md").split("## Cryptography in the security test kit")[1]?.split("\n## ")[0] ??
      ""
    const listed = [...section.matchAll(/^\| `([^`]+\.(?:mjs|ts))`/gmu)]
      .map((match) => match[1]!)
      .sort()
    expect(kit.length).toBeGreaterThan(10)
    expect(calling.length).toBeGreaterThan(0)
    expect(listed).toEqual(calling)
  })

  it("encrypts nothing and sets no TLS option in shipped source", () => {
    expect(
      getHits(
        /createCipheriv|createDecipheriv|subtle\.(?:encrypt|decrypt)|rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|secureProtocol/u,
      ),
    ).toEqual([])
  })

  it("sends no request itself and builds no URL from a credential", () => {
    expect(
      getHits(/(?<![\w.$])fetch\s*\(|\bhttps?\.(?:request|get)\s*\(|new\s+XMLHttpRequest/u),
    ).toEqual([])
    // The two requests shipped code makes itself, both through the network guard: SiblingRanges' dist-tags lookup,
    // and GithubActions' download of the pinned actionlint archive, which reads bytes rather than text.
    expect(
      getHits(/\bgetGuardedFetch\s*\(/u).filter(
        (hit) => !hit.startsWith("scripts/network-guard.mjs:"),
      ),
    ).toEqual(["scripts/sibling-latest.mjs: response = await getGuardedFetch("])
    expect(
      getHits(/\bfetchImpl\s*\(/u).filter((hit) => !hit.startsWith("scripts/network-guard.mjs:")),
    ).toEqual([
      'scripts/actionlint/fetch.mjs: const answer = await fetchImpl(url, { signal, redirect: "follow" })',
    ])
    expect(getHits(/https?:\/\/[^"'`\s]*\$\{[^}]*(?:token|key|secret|password)/iu)).toEqual([])
    expect(getHits(/[?&](?:access_token|token|api_key|apikey|key)=/iu)).toEqual([])
  })

  it("writes page text with textContent and uses innerHTML only to clear a list", () => {
    const script = [path.join(ROOT, "scripts/site/assets/script.js")]
    expect(getHits(/\.innerHTML\s*=(?!\s*""\s*$)/u, script)).toEqual([])
    expect(getHits(/outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(/u, script)).toEqual([])
    expect(getHits(/\.textContent\s*=/u, script).length).toBeGreaterThan(0)
  })

  it("keeps the page script's names inside one function and reads elements by explicit query", () => {
    const script = read("scripts/site/assets/script.js")
    // Everything after the licence header comment lines is the one function.
    const body = script.replace(/^(?:\/\/[^\n]*\n)+/u, "")
    expect(body.trimStart().startsWith(";(function () {")).toBe(true)
    expect(script.trimEnd().endsWith("})()")).toBe(true)
    expect(script).toContain('"use strict"')
    const file = [path.join(ROOT, "scripts/site/assets/script.js")]
    expect(getHits(/\b(?:window|globalThis|self)\.[\w$]+\s*=(?!=)/u, file)).toEqual([])
    // An element is found by id or selector, never through the named-element properties of window or document.
    expect(
      getHits(
        /\bdocument\.(?!getElementById|querySelector|querySelectorAll|documentElement|addEventListener|removeEventListener|createElement|activeElement)[a-z][\w$]*\b/u,
        file,
      ),
    ).toEqual([])
  })

  it("publishes no tests, fixtures or source control metadata, and deploys only the built docs folder", () => {
    const pkg = JSON.parse(read("package.json")) as { files: string[] }
    expect(
      pkg.files.filter((entry) =>
        /(?:^|\/)(?:\.git|\.svn|\.hg|test|tests|fixtures|node_modules)(?:\/|$)/u.test(entry),
      ),
    ).toEqual([])
    // Inside the folders it publishes, the only test files are templates written into a consumer's repository.
    const published: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules") walk(rel)
        } else published.push(rel)
      }
    }
    for (const entry of pkg.files) {
      if (statSync(path.join(ROOT, entry), { throwIfNoEntry: false })?.isDirectory() === true)
        walk(entry)
    }
    expect(published.length).toBeGreaterThan(200)
    expect(
      published.filter((file) =>
        /(?:^|\/)(?:tests?|__tests__|fixtures?|__fixtures__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(
          file,
        ),
      ),
    ).toEqual([
      // `scaffold --name` writes every file of template/package into a new package.
      "template/package/test/docs-pack-links.test.ts",
      "template/package/test/index.test.ts",
      // The managed file `ci-jobs-test` (scripts/managed-files/inspect.mjs) copies it to a consumer's test/.
      "template/test/ci-jobs.test.ts",
    ])
    const upload = /upload-pages-artifact@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+path: (\S+)/u.exec(
      read(".github/workflows/deploy-pages-typedoc.yml"),
    )
    expect(upload?.[1]).toBe("docs")
  })

  it("resolves every locked dependency from the npm registry or a pinned MaverickCER commit", () => {
    const lock = JSON.parse(read("package-lock.json")) as {
      packages: Record<string, { resolved?: string; link?: boolean }>
    }
    const allowed =
      /^(?:https:\/\/registry\.npmjs\.org\/|git\+ssh:\/\/git@github\.com\/MaverickCER\/[\w.-]+\.git#[0-9a-f]{40}$)/u
    const outside = Object.entries(lock.packages)
      .filter(([, entry]) => entry.resolved !== undefined && entry.link !== true)
      .filter(([, entry]) => !allowed.test(entry.resolved ?? ""))
      .map(([name, entry]) => `${name}: ${entry.resolved ?? ""}`)
    expect(outside).toEqual([])
  })
})

describe("what the shipped source deserializes", () => {
  it("reads data only as JSON or plain YAML, never a format that names a type to build", () => {
    // node:v8 and node:serialize-style deserializers and js-yaml's loaders can build typed objects; none is used.
    expect(
      getHits(
        /\bfrom\s+["'](?:node:)?v8["']|\bdeserialize\s*\(|\bfrom\s+["']js-yaml["']|\bunserialize\s*\(/u,
      ),
    ).toEqual([])
    // Every YAML read is the yaml package's parse with its default core schema: no custom tags, no other schema.
    expect(getHits(/\bcustomTags\b|\bschema\s*:\s*["'](?!core)/u)).toEqual([])
    const yamlImports = getHits(/\bfrom\s+["']yaml["']/u).map((hit) => hit.split(":")[0])
    expect(yamlImports.map(String).sort()).toEqual([
      "scripts/check-branch-protection.mjs",
      "scripts/generate/action-inputs.mjs",
      "scripts/surface-contract/collect.ts",
      "scripts/workspaces.mjs",
    ])
    for (const hit of getHits(/\bfrom\s+["']yaml["']/u))
      expect(hit).toMatch(/import \{ parse \} from "yaml"/u)
  })

  it("builds only plain data from a hostile document, keeping a __proto__ key as data", () => {
    const yaml = parseYaml(
      "fn: !!js/function 'function () { return 1 }'\nre: !!js/regexp /x/\n__proto__: { polluted: true }\n",
      { logLevel: "silent" },
    ) as Record<string, unknown>
    expect(typeof yaml["fn"]).toBe("string")
    expect(typeof yaml["re"]).toBe("string")
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined()
    const json = JSON.parse('{"__proto__": {"polluted": true}}') as Record<string, unknown>
    expect(Object.hasOwn(json, "__proto__")).toBe(true)
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined()
  })

  it("expands YAML aliases only up to the yaml package's limit, so an alias bomb is refused", () => {
    const bomb = ["a: &a [x, x, x, x, x, x, x, x, x, x]"]
    for (let level = 1; level < 9; level++) {
      const previous = String.fromCharCode(96 + level)
      const name = String.fromCharCode(97 + level)
      bomb.push(
        `${name}: &${name} [${Array.from({ length: 10 }, () => `*${previous}`).join(", ")}]`,
      )
    }
    expect(() => parseYaml(bomb.join("\n"))).toThrow(/alias/iu)
  })
})

describe("objects keyed by data", () => {
  /** `const NAME = {}` that the same file later writes with a computed key that is not a literal. */
  function getPollutable(files: readonly string[]): string[] {
    return files.flatMap((file) => {
      const text = readFileSync(file, "utf8")
      return [...text.matchAll(/\b(?:const|let)\s+(\w+)(?:\s*:\s*[^=]+?)?\s*=\s*\{\}/gu)]
        .map((match) => match[1]!)
        .filter((name) =>
          new RegExp(
            String.raw`\b${name}\[(?!\s*["'` + "`" + String.raw`\d])[^\]]+\]\s*[-+*?|&]{0,3}=(?!=)`,
            "u",
          ).test(text),
        )
        .map((name) => `${path.relative(ROOT, file).split(path.sep).join("/")}: ${name}`)
    })
  }

  it("creates every object written by a computed key without a prototype, so __proto__ stays a key", () => {
    expect(getPollutable(SOURCES)).toEqual([])
  })

  it("names an object literal written by a computed key, so a clean result means something", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-pollutable-"))
    try {
      const file = path.join(dir, "a.mjs")
      writeFileSync(
        file,
        'const counts = {}\nfor (const k of keys) counts[k] = 1\nconst fixed = {}\nfixed["a"] = 1\nconst safe = Object.create(null)\nsafe[k] = 1\n',
      )
      expect(getPollutable([file])).toEqual([
        `${path.relative(ROOT, file).split(path.sep).join("/")}: counts`,
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
