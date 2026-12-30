// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Which files in a consumer repository this package owns, and whether they still say what it says. The
// `ManagedFiles` check and `internal-package-contract sync` both read the answer here.
//
// `init` scaffolds a starter and then steps back. Everything it writes belongs to the consumer
// afterwards, and most of it should change (a README, the sources, the docs). A few files are
// different. They exist only to call this package's shared workflows or to configure the release it
// drives. A consumer copy that drifts is a release that stops behaving like the standard. Those
// files are MANAGED; everything else stays consumer-owned and is never reported.
//
// A consumer may also carry COPIES of shared code and documents. It enrols each by name in
// package.json under "internal-package-contract"."copies" (see `sync --add`). Only the enrolled
// ones are written and compared.
//
// Drift is judged on what a file means, not on its bytes. A workflow's comments, blank lines and
// action pins are ignored, because the pin-sync workflow moves the pins. So a wording change in the
// template does not read as drift in every consumer. JSON is compared after parsing. A copy, a
// document or a plain file is code or canon, and is compared byte for byte.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { getRepositoryOwner } from "../repository-owner.mjs"
import { render } from "../init-lib.mjs"

/** The files this package owns, as template path, destination in the consumer, and how to compare them. */
export const MANAGED = Object.freeze([
  {
    from: "template/release.yml",
    to: ".github/workflows/release.yml",
    kind: "workflow",
  },
  {
    from: "template/package/.github/workflows/sync-internal-package-contract.yml",
    to: ".github/workflows/sync-internal-package-contract.yml",
    kind: "workflow",
  },
  {
    from: "template/package/.github/workflows/env-rotation.yml",
    to: ".github/workflows/env-rotation.yml",
    kind: "workflow",
  },
  {
    from: "template/package/.github/workflows/scorecard.yml",
    to: ".github/workflows/scorecard.yml",
    kind: "workflow",
  },
  {
    from: "template/package/.github/workflows/dependency-advisories.yml",
    to: ".github/workflows/dependency-advisories.yml",
    kind: "workflow",
  },
  {
    from: "template/package/.changeset/config.json",
    to: ".changeset/config.json",
    kind: "json",
  },
])

/**
 * Code this package owns and a consumer carries as a managed copy, so a published package needs no
 * runtime dependency on this repository. A copy is opt-in: a consumer lists the ones it uses in
 * `package.json` under `"internal-package-contract": { "copies": [...] }` (see `sync --add`), and
 * only those are written and checked. A copy is compared byte for byte, because it is code, not
 * configuration. A `file` is a configuration or documentation file that is the same in every
 * package. It is carried as is and compared byte for byte. It has no header, because a header would
 * not fit JSON.
 */
export const COPIES = Object.freeze([
  {
    name: "generated-banner",
    from: "runtime/generated-banner.ts",
    to: "src/_ipc/generated-banner.ts",
  },
  {
    name: "display-path",
    from: "runtime/display-path.ts",
    to: "src/_ipc/display-path.ts",
  },
  {
    name: "glob",
    from: "runtime/glob.ts",
    to: "src/_ipc/glob.ts",
  },
  {
    name: "typescript",
    from: "runtime/typescript.ts",
    to: "src/_ipc/typescript.ts",
  },
  {
    name: "compiler-api",
    from: "runtime/compiler-api.ts",
    to: "src/_ipc/compiler-api.ts",
  },
  {
    name: "build-fs",
    from: "runtime/build-fs.ts",
    to: "src/_ipc/build-fs.ts",
  },
  {
    name: "resolve-tsconfig-paths",
    from: "runtime/resolve-tsconfig-paths.ts",
    to: "src/_ipc/resolve-tsconfig-paths.ts",
    requires: ["build-fs", "compiler-api", "typescript"],
  },
  {
    name: "ci-jobs",
    from: "runtime/ci-jobs.ts",
    to: "test/_ipc/ci-jobs.ts",
  },
  {
    name: "ci-jobs-test",
    from: "template/test/ci-jobs.test.ts",
    to: "test/ci-jobs.test.ts",
    requires: ["ci-jobs"],
  },
  {
    name: "vm-bundle",
    from: "runtime/vm-bundle.ts",
    to: "test/_ipc/vm-bundle.ts",
  },
  {
    name: "code-of-conduct",
    from: "template/package/CODE_OF_CONDUCT.md",
    to: "CODE_OF_CONDUCT.md",
    kind: "doc",
  },
  {
    name: "support",
    from: "template/package/SUPPORT.md",
    to: "SUPPORT.md",
    kind: "doc",
  },
  {
    name: "releasing",
    from: "template/package/RELEASING.md",
    to: "RELEASING.md",
    kind: "doc",
  },
  {
    name: "editorconfig",
    from: "template/editorconfig",
    to: ".editorconfig",
    kind: "file",
  },
  {
    name: "benchmark-budgets",
    from: "template/package/benchmarks/budgets.mjs",
    to: "benchmarks/budgets.mjs",
    kind: "file",
  },
  {
    name: "writing-benchmarks",
    from: "template/benchmarks/WRITING-BENCHMARKS.md",
    to: "benchmarks/WRITING-BENCHMARKS.md",
    kind: "doc",
  },
  {
    name: "reading-benchmarks",
    from: "template/benchmarks/READING-BENCHMARKS.md",
    to: "benchmarks/READING-BENCHMARKS.md",
    kind: "doc",
  },
  {
    name: "typedoc-markdown",
    from: "template/package/typedoc.markdown.json",
    to: "typedoc.markdown.json",
    kind: "file",
  },
  {
    name: "no-node-fs",
    from: "runtime/no-node-fs.ts",
    to: "src/_ipc/no-node-fs.ts",
    requires: ["glob"],
  }, // The official schemas a package's tests validate its standard-format output against.
  // One canonical, hash-pinned copy lives here (template/standards/README.md). Each package that
  // enrols it gets it byte for byte.
  {
    name: "standards-readme",
    from: "template/standards/README.md",
    to: "test/fixtures/standards/README.md",
    kind: "file",
  },
  {
    name: "schema-sarif-2.1.0",
    from: "template/standards/sarif-schema-2.1.0.json",
    to: "test/fixtures/standards/sarif-schema-2.1.0.json",
    kind: "file",
    requires: ["standards-readme"],
  },
  {
    name: "schema-oscal-assessment-results-1.1.2",
    from: "template/standards/oscal_assessment-results_schema-1.1.2.json",
    to: "test/fixtures/standards/oscal_assessment-results_schema-1.1.2.json",
    kind: "file",
    requires: ["standards-readme"],
  },
  {
    name: "schema-cyclonedx-1.6",
    from: "template/standards/bom-1.6.schema.json",
    to: "test/fixtures/standards/bom-1.6.schema.json",
    kind: "file",
    requires: ["schema-cyclonedx-spdx", "schema-cyclonedx-jsf-0.82", "standards-readme"],
  },
  {
    name: "schema-cyclonedx-spdx",
    from: "template/standards/spdx.schema.json",
    to: "test/fixtures/standards/spdx.schema.json",
    kind: "file",
    requires: ["standards-readme"],
  },
  {
    name: "schema-cyclonedx-jsf-0.82",
    from: "template/standards/jsf-0.82.schema.json",
    to: "test/fixtures/standards/jsf-0.82.schema.json",
    kind: "file",
    requires: ["standards-readme"],
  },
])

/**
 * @param {string} name - a managed copy.
 * @param {readonly { name: string, requires?: readonly string[] }[]} [copies] - the copies on offer.
 * @returns {string[]} the copy and, one level of imports at a time, every copy it imports.
 */
export function wrapWithRequired(name, copies = COPIES) {
  const wanted = new Set([name])
  for (const item of wanted) {
    for (const needed of copies.find((copy) => copy.name === item)?.requires ?? []) {
      wanted.add(needed)
    }
  }
  return [...wanted]
}

/**
 * @param {string} from - the canonical document's path in this package.
 * @returns {string} the line every managed document starts with, as a Markdown comment.
 */
export function getDocHeader(from) {
  return `<!-- Managed by internal-package-contract. Do not edit this file: change ${from} in the standard and run \`internal-package-contract sync\`. -->\n\n`
}

/**
 * @param {string} cwd - the consumer's root.
 * @returns {{ name: string, repo: string, owner: string, ownerLower: string }} what a managed document is
 *   rendered with: the package's own name, and the owner of the repository `package.json` points at.
 */
export function getDocVars(cwd) {
  const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  const owner = getRepositoryOwner(manifest.repository) ?? ""
  const name = manifest.name
  return { name, repo: name.slice(name.indexOf("/") + 1), owner, ownerLower: owner.toLowerCase() }
}

/**
 * @param {string} from - the canonical file's path in this package.
 * @returns {string} the header every managed copy starts with.
 */
export function copyHeader(from) {
  return `// Managed by internal-package-contract. Do not edit this file: change ${from} in the standard and run \`internal-package-contract sync\`.\n\n`
}

/**
 * @param {string} cwd - the consumer's root.
 * @returns {string[]} the names of the managed copies its `package.json` lists.
 */
export function getEnrolledCopies(cwd) {
  const file = path.join(cwd, "package.json")
  if (!existsSync(file)) return []
  const copies = JSON.parse(readFileSync(file).toString())["internal-package-contract"]?.copies
  return Array.isArray(copies) ? copies.filter((name) => typeof name === "string") : []
}

const PIN = /@(?:\{\{ipcSha\}\}|[0-9a-f]{40})[^\n]*/g
const CONSUMER_PIN = /@([0-9a-f]{40}) # (v\d+\.\d+\.\d+\S*)/

/**
 * What a file means, with everything that is only wording or a moving pin removed.
 * @param {"workflow" | "json" | "copy" | "doc" | "file"} kind
 * @param {string} text
 * @returns {string}
 */
export function getMeaning(kind, text) {
  if (kind === "copy" || kind === "doc" || kind === "file") return text
  if (kind === "json") return JSON.stringify(JSON.parse(text))
  return text
    .replace(PIN, "@PIN")
    .split("\n")
    .map((line) => line.replace(/(^|\s)#.*/, "").trimEnd())
    .filter((line) => line !== "")
    .join("\n")
}

/**
 * @param {string} text - a consumer's workflow.
 * @returns {{ ipcRef: string, ipcSha: string } | undefined} the pin it currently carries.
 */
export function pinOf(text) {
  const match = CONSUMER_PIN.exec(text)
  return match === null ? undefined : { ipcRef: match[2], ipcSha: match[1] }
}

/**
 * @param {string} templateText
 * @param {{ ipcRef: string, ipcSha: string }} pins
 * @returns {string} the template with this package's pin placeholders filled in.
 */
export function renderManaged(templateText, pins) {
  return render(templateText, pins)
}

/**
 * @typedef {object} ManagedState
 * @property {string} to - the file's path in the consumer.
 * @property {"current" | "missing" | "drifted"} state
 * @property {string} wanted - the template's text, for the consumer's own pin when it has one.
 * @property {string | undefined} have - the consumer's text, when the file exists.
 */

/**
 * @param {{ cwd: string, packageRoot: string, pins: { ipcRef: string, ipcSha: string } }} input
 * @returns {ManagedState[]} every managed file, in manifest order.
 */
export function inspectManaged({ cwd, packageRoot, pins }) {
  const enrolled = new Set(getEnrolledCopies(cwd))
  const copies = COPIES.filter(({ name }) => enrolled.has(name)).map((copy) => ({
    ...copy,
    kind: copy.kind ?? "copy",
  }))
  return [...MANAGED, ...copies].map(({ from, to, kind }) => {
    const destination = path.join(cwd, to)
    const have = existsSync(destination) ? readFileSync(destination).toString() : undefined
    const template = readFileSync(path.join(packageRoot, from)).toString()
    // Stryker disable next-line ConditionalExpression: equivalent -- a missing file has no text to read a pin from, and reading one from `undefined` finds none, so the supplied pins are used either way.
    const own = have === undefined ? undefined : pinOf(have)
    let wanted
    if (kind === "copy") wanted = `${copyHeader(from)}${template}`
    else if (kind === "file") wanted = template
    else if (kind === "doc") wanted = `${getDocHeader(from)}${render(template, getDocVars(cwd))}`
    else wanted = renderManaged(template, own ?? pins)
    if (have === undefined) return { to, state: "missing", wanted, have }
    return {
      to,
      state: getMeaning(kind, wanted) === getMeaning(kind, have) ? "current" : "drifted",
      wanted,
      have,
    }
  })
}
