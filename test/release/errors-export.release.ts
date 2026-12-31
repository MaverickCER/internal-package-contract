// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `@maverickcer/internal-package-contract/errors`, met the way a package meets it: the packed tarball installed in a
// new project outside this repository, imported at run time, and type-checked. The type check uses `types: []`, a
// typeRoots pinned to the consumer, and a compiler host whose working directory is the consumer, then asserts that
// every file the program loaded is the consumer's or TypeScript's own lib. Without those, TypeScript reads typeRoots
// from the process's working directory (this repository under Vitest), and a consumer inside the repository reaches
// its node_modules by the parent-directory walk; either way a broken export would type-check here and fail for users.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const TARBALL = process.env["IPC_RELEASE_TGZ"] ?? ""
// The packed tarball is a build output: checked here, at collection, so a missing one fails the file. In a beforeAll it
// would report the tests as skipped (class Q).
if (TARBALL === "")
  throw new Error("Set IPC_RELEASE_TGZ to the packed tarball, then run `npm run test:release`.")
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..")
const TS_LIB_DIR = path.dirname(createRequire(import.meta.url).resolve("typescript/lib/lib.d.ts"))
const CONSUMER_SOURCE = [
  'import { IPC_ERRORS } from "@maverickcer/internal-package-contract/errors"',
  'import type { IpcErrorCode } from "@maverickcer/internal-package-contract/errors"',
  'const CODE: IpcErrorCode = "CONFIG_INVALID"',
  "const NAMESPACE: string = IPC_ERRORS.namespace",
  "const FIX: string = IPC_ERRORS.errors[CODE].developerFix",
  "console.log(JSON.stringify({ namespace: NAMESPACE, code: `${NAMESPACE}.${CODE}`, fix: FIX.length > 0 }))",
  "",
].join("\n")

let work: string
/** How npm installed the tarball in beforeAll; the first test asserts on it, since installing is part of the product. */
let install: { status: number | null; output: string } = { status: null, output: "" }

/**
 * @param consumer - the project root.
 * @param hardened - whether to pin types, typeRoots and the working directory to the consumer.
 * @param types - for an unpinned program, the `types` a consumer's config names; left out, TypeScript's default.
 * @returns the program over the consumer's entry file.
 */
function createConsumerProgram(consumer: string, hardened: boolean, types?: string[]): ts.Program {
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    ...(hardened ? { types: [], typeRoots: [path.join(consumer, "node_modules", "@types")] } : {}),
    ...(!hardened && types !== undefined ? { types } : {}),
  }
  const host = ts.createCompilerHost(options)
  if (hardened) host.getCurrentDirectory = () => consumer
  return ts.createProgram([path.join(consumer, "index.mts")], options, host)
}

/**
 * @param program - a program.
 * @param consumer - the project root.
 * @returns each loaded file that is neither the consumer's nor TypeScript's own lib.
 */
function findOutsideFiles(program: ts.Program, consumer: string): string[] {
  return program
    .getSourceFiles()
    .map((file) => path.resolve(file.fileName))
    .filter(
      (file) =>
        !file.startsWith(`${consumer}${path.sep}`) && !file.startsWith(`${TS_LIB_DIR}${path.sep}`),
    )
}

/**
 * @param dir - where to write the project.
 */
function writeConsumer(dir: string): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "ipc-errors-consumer", version: "0.0.0", private: true, type: "module" }, null, 2)}\n`,
  )
  writeFileSync(path.join(dir, "index.mts"), CONSUMER_SOURCE)
}

beforeAll(() => {
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-errors-consumer-")))
  writeConsumer(work)
  const result = spawnSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      "--omit=dev",
      `@maverickcer/internal-package-contract@file:${TARBALL}`,
    ],
    { cwd: work, encoding: "utf8", shell: process.platform === "win32" },
  )
  install = { status: result.status, output: `${result.stdout}${result.stderr}` }
})

afterAll(() => {
  if (work !== undefined) rmSync(work, { recursive: true, force: true })
})

describe("the ./errors subpath of the packed tarball", () => {
  it("installs from the packed tarball with npm", () => {
    expect(install.status, install.output).toBe(0)
  })

  it("installs in a project outside this repository", () => {
    expect(work.startsWith(`${REPO_ROOT}${path.sep}`)).toBe(false)
  })

  it("type-checks with only the consumer's files and TypeScript's lib loaded", () => {
    const program = createConsumerProgram(work, true)
    const diagnostics = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
    expect(diagnostics).toEqual([])
    expect(findOutsideFiles(program, work)).toEqual([])
    expect(
      program
        .getSourceFiles()
        .some((file) =>
          file.fileName.includes("internal-package-contract/scripts/errors/catalog.d.mts"),
        ),
    ).toBe(true)
  })

  it("would catch a file loaded from outside the consumer (the guard can fail)", () => {
    // A consumer inside this repository, with no install, compiled without the pins, meets both leaks the pins close.
    // The parent-directory walk: an import of a package this repository installs resolves in its node_modules. The
    // working directory's typeRoots: TypeScript 6 includes no @types package unless `types` names one, so the leak
    // shows once a config names `node`, and then reads this repository's @types/node.
    const inside = path.join(REPO_ROOT, "node_modules", ".cache", "ipc-errors-guard")
    rmSync(inside, { recursive: true, force: true })
    writeConsumer(inside)
    try {
      writeFileSync(
        path.join(inside, "index.mts"),
        'import { describe } from "vitest"\nvoid describe\n',
      )
      expect(findOutsideFiles(createConsumerProgram(inside, false), inside).length).toBeGreaterThan(
        0,
      )
      writeFileSync(
        path.join(inside, "index.mts"),
        'import { readFileSync } from "node:fs"\nreadFileSync("x")\n',
      )
      expect(
        findOutsideFiles(createConsumerProgram(inside, false, ["node"]), inside).length,
      ).toBeGreaterThan(0)
    } finally {
      rmSync(inside, { recursive: true, force: true })
    }
  })

  it("imports at run time", () => {
    const run = spawnSync(process.execPath, ["--experimental-strip-types", "index.mts"], {
      cwd: work,
      encoding: "utf8",
    })
    expect(run.status, run.stderr).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual({
      namespace: "INTERNAL_PACKAGE_CONTRACT",
      code: "INTERNAL_PACKAGE_CONTRACT.CONFIG_INVALID",
      fix: true,
    })
  })
})
