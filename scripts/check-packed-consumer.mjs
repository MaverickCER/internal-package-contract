#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `PackedConsumer` check (see checks/packed-consumer.ts). Takes the packed
// tarball and installs it into an empty project under the temporary directory. Then it imports
// every entry point the way a consumer would, `require`-ing the ones whose export map promises
// CommonJS. It also lists every file package.json promises that the tarball lacks
// (scripts/packed-consumer/plan.mjs). Prints one JSON envelope; the policy decides the verdict.
//
//   node check-packed-consumer.mjs [--tarball <file.tgz>] [--strict]
//
// Without `--tarball` it packs the package in the working directory with install scripts off. A private
// package is `exempt`, and a package with no entry point is `none`. An entry that fails only because a
// declared peer dependency is absent is listed as skipped, not as a problem. An install that fails is
// `install-failed`, which the policy records as the `PackedConsumer:install` degradation.
//
// With `--strict`, a `problem` or `install-failed` state is also a non-zero exit. The shared release
// workflow runs it that way on the tarball it is about to publish, so a broken package stops there.

import { sync as spawnSync } from "cross-spawn"
import { getIsTarballName } from "./spawn-guards.mjs"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  classifyFailure,
  getEntryPoints,
  getMissingFromTarball,
  getPromisedFiles,
  getTarballFiles,
} from "./packed-consumer/plan.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"

const ARGV = process.argv.slice(2)
const STRICT = ARGV.includes("--strict")
const TARBALL_FLAG = ARGV.indexOf("--tarball")
const GIVEN = TARBALL_FLAG === -1 ? undefined : ARGV[TARBALL_FLAG + 1]

const CWD = process.cwd()
const MANIFEST = JSON.parse(readFileSync(path.join(CWD, "package.json")).toString())
const WORK = mkdtempSync(path.join(tmpdir(), "ipc-packed-consumer-"))

function finish(report) {
  rmSync(WORK, { recursive: true, force: true })
  process.stdout.write(JSON.stringify({ ok: true, ...report }))
  // Under --strict (the release build job), a tarball that cannot be installed fails like one whose
  // entry points break. Only `exempt`, `none` and a clean `ok` exit 0.
  process.exitCode =
    STRICT && (report.state === "problem" || report.state === "install-failed") ? 1 : 0
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options })
}

if (MANIFEST.private === true) {
  finish({ state: "exempt" })
} else if (getEntryPoints(MANIFEST).length === 0) {
  finish({ state: "none" })
} else {
  let tarball = GIVEN === undefined ? undefined : path.resolve(CWD, GIVEN)
  /** @type {string | undefined} */
  let refused
  if (tarball === undefined) {
    const packed = run("npm", ["pack", "--ignore-scripts", "--pack-destination", WORK], {
      cwd: CWD,
    })
    const name = packed.stdout.trim().split("\n").at(-1) ?? ""
    // The file name is built from package.json's name and version; only a plain `.tgz` name is installed.
    refused = name === "" || getIsTarballName(name) ? undefined : name
    tarball = path.join(WORK, getIsTarballName(name) ? name : "no-such-tarball.tgz")
  }
  if (refused !== undefined) {
    finish({
      state: "problem",
      problems: [
        `npm pack printed ${JSON.stringify(refused.slice(0, 80))}, which is not a plain .tgz file name, so it was not installed. Give package.json a name and version made of letters, digits and \`._-\`.`,
      ],
      skipped: [],
    })
  } else if (!existsSync(tarball)) {
    finish({ state: "problem", problems: [`no tarball to check at ${tarball}.`], skipped: [] })
  } else {
    const packedFiles = getTarballFiles(readFileSync(tarball))
    const problems = getMissingFromTarball(getPromisedFiles(MANIFEST), packedFiles).map(
      (file) => `${file} is promised by package.json but is not in the tarball.`,
    )

    const consumer = path.join(WORK, "consumer")
    mkdirSync(consumer)
    writeFileAtomic(
      path.join(consumer, "package.json"),
      JSON.stringify({ name: "consumer", private: true, type: "module" }),
    )
    const install = run(
      "npm",
      ["install", tarball, "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock"],
      { cwd: consumer },
    )
    if (install.status !== 0) {
      finish({
        state: "install-failed",
        message: install.stderr.trim().split("\n").slice(-4).join("\n"),
        problems,
        skipped: [],
      })
    } else {
      const skipped = []
      const attempt = (specifier, mode, code) => {
        const result = run(process.execPath, code, { cwd: consumer })
        if (result.status === 0) return
        const verdict = classifyFailure(`${result.stderr}\n${result.stdout}`, MANIFEST)
        if (verdict.kind === "peer") {
          skipped.push(`${specifier} (${mode}) needs the peer dependency ${verdict.peer}.`)
        } else {
          problems.push(
            `${specifier} (${mode}) failed: ${verdict.reason}. Fix the entry point or its export condition, then pack again.`,
          )
        }
      }
      for (const { specifier, require, json } of getEntryPoints(MANIFEST)) {
        const load = json
          ? 'await import(process.argv.at(-1), { with: { type: "json" } })'
          : "await import(process.argv.at(-1))"
        attempt(specifier, "import", ["--input-type=module", "-e", load, specifier])
        if (require) {
          attempt(specifier, "require", ["-e", "require(process.argv.at(-1))", specifier])
        }
      }
      finish({
        state: problems.length === 0 ? "verified" : "problem",
        checked: getEntryPoints(MANIFEST).length,
        problems,
        skipped,
      })
    }
  }
}
