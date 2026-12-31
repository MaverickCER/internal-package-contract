// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The rule behind the `BehaviorChanges` check (checks/behavior-changes.ts): a branch that changes what an existing test
// expects says so in a changeset. A type or an export that changes is seen by `ApiContract` and `SurfaceContract`; a
// function that starts to return something else behind the same type is seen by nothing but its tests, and the branch
// that changes the function edits them in the same commit.
//
// An expectation is a whole `expect(…)` or `assert…(…)` chain, the table of an `.each`, or an entry of a snapshot file.
// It is compared token by token, so a new line break or comment is no change. It belongs to the test it is in; a test
// under a new title with the same expectations is the same test. A test that is now skipped expects nothing.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"

const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|\.snap)$/u
/** The functions that name a group or a test. */
const NAMED = new Set(["describe", "it", "suite", "test"])
const ASSERTION = /^(?:expect|assert)/u
const SKIPPED = new Set(["skip", "todo"])
const SNAPSHOT_ENTRY = /^exports\[`(.*?)`\] = `([\s\S]*?)`;$/gmu
const CHANGESET = /^\.changeset\/[^/]+\.md$/u
/** The line of a changeset that says what the changed expectations mean. */
const STATEMENT = /^Behaviou?r (change|unchanged): \S/gimu

/**
 * @param {ts.Node} node - part of a parsed file.
 * @param {ts.SourceFile} source - the file.
 * @returns {string} its tokens, one space apart, without comments and without a comma that ends a list.
 */
function getTokens(node, source) {
  const tokens = []
  /** @param {ts.Node} at */
  const visit = (at) => {
    const children = at.getChildren(source)
    if (children.length === 0) tokens.push(at.getText(source))
    for (const child of children) visit(child)
  }
  visit(node)
  return tokens
    .filter(Boolean)
    .join(" ")
    .replace(/ ,(?= [)\]}])/gu, "")
}

/**
 * Reads a call chain such as `it.skip.each(table)("name", …)` down to the function it starts with. A tagged template
 * (`it.each`…``) keeps its function under `tag` and its table under `template`.
 * @param {any} at - what is called.
 * @returns {{ root: string | undefined, isSkipped: boolean, tables: ts.Node[] }} the first name, whether a member on the
 *   way skips the test, and the arguments of the calls on the way.
 */
function readChain(at) {
  const inner = at.expression ?? at.tag
  if (inner === undefined) return { root: at.text, isSkipped: false, tables: [] }
  const { root, isSkipped, tables } = readChain(inner)
  const own = at.template === undefined ? (at.arguments ?? []) : [at.template]
  return {
    root,
    isSkipped: isSkipped || SKIPPED.has(at.name?.text),
    tables: [...own, ...tables],
  }
}

/**
 * @param {string} file - the file's name, for its extension.
 * @param {string} text - its content.
 * @returns {{ test: string, expectation: string }[]} every expectation, with the titles around it.
 */
export function listExpectations(file, text) {
  if (file.endsWith(".snap"))
    return [...text.matchAll(SNAPSHOT_ENTRY)].map(([, test, expectation]) => ({
      test: String(test),
      expectation: String(expectation),
    }))
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  const found = []
  const getText = (node) => getTokens(node, source)
  /** @param {ts.Node} node @param {string[]} titles */
  const visit = (node, titles) => {
    if (!ts.isCallExpression(node)) {
      ts.forEachChild(node, (child) => visit(child, titles))
      return
    }
    const { root, isSkipped, tables } = readChain(node.expression)
    if (ASSERTION.test(root)) {
      found.push({ test: titles.join(" > "), expectation: getText(node) })
      return
    }
    const [title] = node.arguments
    if (!NAMED.has(root) || title === undefined) {
      ts.forEachChild(node, (child) => visit(child, titles))
      return
    }
    if (isSkipped) return
    const inside = [...titles, ts.isStringLiteralLike(title) ? title.text : getText(title)]
    for (const table of tables)
      found.push({ test: inside.join(" > "), expectation: getText(table) })
    for (const argument of node.arguments) visit(argument, inside)
  }
  visit(source, [])
  return found
}

/** @returns {Map<string, string[]>} the expectations of each test, sorted. */
function getByTest(expectations) {
  const byTest = new Map()
  for (const { test, expectation } of expectations)
    byTest.set(test, [...(byTest.get(test) ?? []), expectation].sort())
  return byTest
}

/**
 * @param {{ test: string, expectation: string }[]} before - what the tests expected.
 * @param {{ test: string, expectation: string }[]} after - what they expect now.
 * @returns {{ test: string, expectation: string }[]} each expectation that is gone or reads differently.
 */
export function getLostExpectations(before, after) {
  const was = getByTest(before)
  const is = getByTest(after)
  const added = [...is].filter(([test]) => !was.has(test)).map(([, all]) => all.join("\n"))
  return [...was].flatMap(([test, expectations]) => {
    const now = is.get(test)
    if (now === undefined) {
      // Each new title stands for one old one.
      const renamed = added.indexOf(expectations.join("\n"))
      if (renamed === -1) return expectations.map((expectation) => ({ test, expectation }))
      added.splice(renamed, 1)
      return []
    }
    return expectations.flatMap((expectation) => {
      const at = now.indexOf(expectation)
      if (at === -1) return [{ test, expectation }]
      now.splice(at, 1)
      return []
    })
  })
}

/**
 * @param {string} text - a changeset.
 * @returns {string[]} what it says of the behavior: `change`, `unchanged`, both or neither.
 */
export function getStatements(text) {
  return [...text.matchAll(STATEMENT)].map(([, word]) => String(word).toLowerCase())
}

/**
 * Compares the working tree with the commit the branch left the base branch at.
 * @param {string} cwd - the package root.
 * @param {string} baseBranch - the base branch's name on `origin`.
 * @param {typeof spawnSync} [spawn] - a test seam for git.
 * @returns {{ state: "no-base", base: string } | { state: "compared", files: number, lost: { file: string, test: string, expectation: string }[], statements: string[] }}
 *   `no-base` when the clone does not hold the base branch. `files`: how many test files the branch changed.
 *   `statements`: what the branch's own changesets say.
 */
export function scanBehavior(cwd, baseBranch, spawn = spawnSync) {
  /** @param {string[]} args */
  const runGit = (args) => spawn("git", args, { cwd, encoding: "utf8", maxBuffer: Infinity })
  /** @param {string[]} args @returns {string} what git printed: a list cut short would hide a changed test. */
  const getOutput = (args) => {
    const { status, stdout, stderr } = runGit(args)
    if (status !== 0)
      throw new Error(
        `\`git ${args[0]}\` failed (exit ${String(status)}), so the tests were not compared. Run it in the package folder and fix what it prints.\n${String(stderr)}`,
      )
    return stdout
  }
  const listNames = (args) => getOutput(args).split("\0")
  const found = runGit(["merge-base", "HEAD", `origin/${baseBranch}`])
  if (found.status !== 0) return { state: "no-base", base: `origin/${baseBranch}` }
  const base = found.stdout.trim()
  const diff = ["diff", "--name-only", "--no-renames", "--relative", "-z"]
  const isTest = (file) => TEST_FILE.test(file)
  const read = (file) => readFileSync(path.join(cwd, file)).toString()

  const changed = [
    ...new Set([
      ...listNames([...diff, base]),
      ...listNames(["ls-files", "-z", "--others", "--exclude-standard"]),
    ]),
  ]
  const present = changed.filter((file) => existsSync(path.join(cwd, file)))
  // `a`: all but the added files, so each one is in the base commit.
  const before = listNames([...diff, "--diff-filter=a", base])
    .filter(isTest)
    .flatMap((file) =>
      listExpectations(file, getOutput(["show", `${base}:./${file}`])).map((each) => ({
        file,
        ...each,
      })),
    )
  const after = present.filter(isTest).flatMap((file) => listExpectations(file, read(file)))
  const fileOf = new Map(before.map(({ file, test }) => [test, file]))
  return {
    state: "compared",
    files: changed.filter(isTest).length,
    lost: getLostExpectations(before, after).map((each) => ({
      file: String(fileOf.get(each.test)),
      ...each,
    })),
    statements: present
      .filter((file) => CHANGESET.test(file))
      .flatMap((file) => getStatements(read(file))),
  }
}
