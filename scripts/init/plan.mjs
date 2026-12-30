// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What `init` would write and change, worked out without writing anything: the content of `init --dry-run`.
//
// The lists come from the same tables the run uses (`SCAFFOLD_FILES`, the managed files, the template folder,
// the manifest fields of the template), so a dry run and a run name the same files. A file the package has is
// not listed, because `init` never overwrites one; `--docs` is the one exception, and the plan
// says "replace" for them.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { listTemplateFiles, SCAFFOLD_FILES } from "../init-lib.mjs"
import { COPIES, inspectManaged } from "../managed-files/inspect.mjs"
import { getScriptFor } from "./package-manager.mjs"
import { COMMAND, CONFIG_KEY, LEGACY_PACKAGE_NAME, PACKAGE_NAME } from "../package-name.mjs"

/**
 * The template files `init` never adds to an existing package: its own source, tests, benchmarks and releases, and the
 * node-floor smoke script, which calls the template's own source. The rest it adds only when the package has none.
 */
export const SKIPPED_TEMPLATE =
  /^(src|test|benchmarks|docs\/api-report|\.github\/workflows|\.changeset)\/|^(package\.json|AGENTS\.md|CODEOWNERS|docs\/surface\.json|CODE_OF_CONDUCT\.md|SUPPORT\.md|RELEASING\.md|scripts\/smoke-floor\.mjs)$/

/** Written by `bin/scaffold.mjs` outside the table. */
const SCAFFOLD_EXTRA = [".nvmrc", ".repo-contract/exceptions/environment.json"]

/**
 * @typedef {object} PlannedFile
 * @property {string} path - relative to the package root.
 * @property {"create" | "replace" | "modify"} action
 * @property {string} [note] - why it is written later or how.
 *
 * @typedef {object} PlannedSetting
 * @property {string} target - what changes: a file's field, a git setting, a repository setting.
 * @property {string} change - what it becomes.
 */

/**
 * The fields the template's `package.json` adds to a manifest that lacks them.
 * @param {Record<string, any>} manifest
 * @param {Record<string, any>} template - the template's manifest.
 * @param {string} manager - the package manager the scripts are written for.
 * @returns {{ scripts: Record<string, string>, devDependencies: Record<string, string>, overrides: Record<string, string> }}
 */
export function getManifestAdditions(manifest, template, manager) {
  const added = { scripts: {}, devDependencies: {}, overrides: {} }
  for (const field of Object.keys(added)) {
    for (const [key, value] of Object.entries(template[field] ?? {})) {
      if (key === PACKAGE_NAME || key === LEGACY_PACKAGE_NAME || key in (manifest[field] ?? {}))
        continue
      added[field][key] = field === "scripts" ? getScriptFor(manager, value) : value
    }
  }
  return added
}

/**
 * @param {object} input
 * @param {string} input.cwd
 * @param {string} input.packageRoot
 * @param {Record<string, any>} input.manifest - the package's own package.json.
 * @param {boolean} input.alreadyAdopted
 * @param {string} input.pin - the dependency spec `init` would write.
 * @param {string} input.manager
 * @param {{ docs: boolean, strict: boolean, github: boolean }} input.flags
 * @returns {{ files: PlannedFile[], settings: PlannedSetting[] }}
 */
export function planExisting({ cwd, packageRoot, manifest, alreadyAdopted, pin, manager, flags }) {
  /** @type {PlannedFile[]} */
  const files = []
  const getHas = (relative) => existsSync(path.join(cwd, relative))
  const add = (file) => {
    if (!files.some((item) => item.path === file.path)) files.push(file)
  }

  const templateRoot = path.join(packageRoot, "template", "package")
  const template = JSON.parse(readFileSync(path.join(templateRoot, "package.json")).toString())
  const added = getManifestAdditions(manifest, template, manager)

  for (const file of SCAFFOLD_FILES) {
    if (getHas(file.to)) continue
    add({
      path: file.to,
      action: "create",
      ...(file.pinned === true ? { note: "written once the lockfile pins a commit" } : {}),
    })
  }
  for (const relative of SCAFFOLD_EXTRA)
    if (!getHas(relative)) add({ path: relative, action: "create" })

  // Stryker disable next-line ObjectLiteral,StringLiteral: equivalent -- the pins fill in a file's text, and only whether a file is missing is read here.
  const pins = { ipcRef: "", ipcSha: "" }
  for (const entry of inspectManaged({ cwd, packageRoot, pins })) {
    if (entry.state === "missing") add({ path: entry.to, action: "create" })
  }
  for (const copy of COPIES.filter((item) => item.kind === "doc")) {
    if (!getHas(copy.to)) add({ path: copy.to, action: "create" })
    else if (flags.docs) add({ path: copy.to, action: "replace", note: "--docs" })
  }
  if (!getHas("docs/surface.json")) add({ path: "docs/surface.json", action: "create" })
  if (!getHas("AGENTS.md")) add({ path: "AGENTS.md", action: "create" })
  else if (
    !readFileSync(path.join(cwd, "AGENTS.md"))
      .toString()
      .includes("<!-- ipc:begin entry-points -->")
  ) {
    add({ path: "AGENTS.md", action: "modify", note: "adds the generated API map" })
  }
  for (const relative of listTemplateFiles(templateRoot)) {
    if (!SKIPPED_TEMPLATE.test(relative) && !getHas(relative))
      add({ path: relative, action: "create" })
  }
  if (!alreadyAdopted && !flags.strict && !getHas(".repo-contract/adoption.json")) {
    add({ path: ".repo-contract/adoption.json", action: "create", note: "adoption mode" })
  }
  add({
    path: "package-lock.json",
    action: getHas("package-lock.json") ? "modify" : "create",
    note: "written by install",
  })

  /** @type {PlannedSetting[]} */
  const settings = []
  const getSetting = (target, change) => settings.push({ target, change })
  if (!alreadyAdopted) getSetting("package.json devDependencies", `${PACKAGE_NAME} = ${pin}`)
  if (manifest.scripts?.contract !== COMMAND) {
    getSetting("package.json scripts", `contract = "${COMMAND}"`)
  }
  if (manifest.repository === undefined)
    getSetting("package.json repository", "added from the owner and name")
  for (const field of ["scripts", "devDependencies", "overrides"]) {
    // The `contract` script has its own line above.
    const keys = Object.keys(added[field]).filter((key) => key !== "contract")
    if (keys.length > 0) getSetting(`package.json ${field}`, `adds ${keys.join(", ")}`)
  }
  getSetting(
    `package.json ${CONFIG_KEY}.copies`,
    "lists the shared documents and files the package carries",
  )
  getSetting("git core.hooksPath", `node_modules/${PACKAGE_NAME}/hooks`)
  getSetting("git commit.template", ".gitmessage")
  if (!alreadyAdopted && !flags.strict) {
    getSetting("adoption mode", "on for ninety days, nothing promoted")
  }
  if (flags.github)
    getSetting("GitHub branch protection", "a ruleset on the default branch, through the gh CLI")
  return { files, settings }
}

/**
 * @param {object} input
 * @param {string} input.packageRoot
 * @param {string} input.name - the new package's name.
 * @param {string} input.manager
 * @param {boolean} input.github
 * @param {string | undefined} input.spec - an explicit dependency spec.
 * @returns {{ files: PlannedFile[], settings: PlannedSetting[] }} what `init --name` would write in an empty directory.
 */
export function planNew({ packageRoot, name, manager, github, spec }) {
  /** @type {PlannedFile[]} */
  const files = []
  const add = (file) => {
    if (!files.some((item) => item.path === file.path)) files.push(file)
  }
  for (const relative of listTemplateFiles(path.join(packageRoot, "template", "package"))) {
    add({ path: relative, action: "create" })
  }
  for (const file of SCAFFOLD_FILES) {
    add({
      path: file.to,
      action: "create",
      ...(file.pinned === true
        ? { note: "written after install, once the lockfile pins a commit" }
        : {}),
    })
  }
  for (const relative of SCAFFOLD_EXTRA) add({ path: relative, action: "create" })
  add({ path: "package-lock.json", action: "create", note: "written by install" })
  /** @type {PlannedSetting[]} */
  const settings = [
    { target: "git", change: "starts a repository when the folder has none" },
    { target: "package.json", change: `name = ${name}, scripts for ${manager}` },
    ...(spec === undefined
      ? []
      : [{ target: "package.json devDependencies", change: `${PACKAGE_NAME} = ${spec}` }]),
    { target: "git core.hooksPath", change: `node_modules/${PACKAGE_NAME}/hooks` },
    { target: "git commit.template", change: ".gitmessage" },
    ...(github
      ? [
          {
            target: "GitHub branch protection",
            change: "a ruleset on the default branch, through the gh CLI",
          },
        ]
      : []),
  ]
  return { files, settings }
}

/**
 * @param {{ files: readonly PlannedFile[], settings: readonly PlannedSetting[] }} plan
 * @returns {string} the plan as lines of text.
 */
export function renderPlan({ files, settings }) {
  const mark = { create: "+", replace: "!", modify: "~" }
  return [
    `[init] would write ${String(files.length)} file(s):`,
    ...files.map(
      (file) =>
        `  ${mark[file.action]} ${file.path}${file.note === undefined ? "" : ` (${file.note})`}`,
    ),
    `[init] would change ${String(settings.length)} setting(s):`,
    ...settings.map((item) => `  ~ ${item.target}: ${item.change}`),
    "",
  ].join("\n")
}

/** Where the adoption steps are written down. */
export const ADOPT_LINK = "https://github.com/MaverickCER/internal-package-contract#adopt-it"

/**
 * @param {string} manager - the package manager the scripts are written for.
 * @returns {string} what `init` prints last: three steps at most, each a command or a link.
 */
export function getNextSteps(manager) {
  return [
    "[init] done. Next:",
    `  1. ${getScriptFor(manager, "npm run")} contract`,
    "  2. git status",
    `  3. ${ADOPT_LINK}`,
    "",
  ].join("\n")
}
