// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `Naming` check (see checks/naming.ts). Parses every TypeScript and JavaScript file with the
// package's own TypeScript (scripts/naming/scan.mjs) and prints one JSON envelope: `{ ok: true, files, findings }`, or
// `{ ok: false, error }` when the scan could not run or package.json's naming settings are wrong. The policy decides
// the verdict.

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import {
  DICTIONARY_FILE,
  PLATFORM_NAMES,
  VERBS_FILE,
  readNamingConfig,
  readVerbs,
  scanNamingRepository,
} from "./naming/scan.mjs"

try {
  const cwd = process.cwd()
  const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"))
  const config = readNamingConfig(manifest, readVerbs(readFileSync(DICTIONARY_FILE, "utf8")))
  if (config.errors.length > 0)
    throw new Error(
      `${config.errors.join(" ")} Fix package.json "internal-package-contract"."naming", then run the check again.`,
    )
  let ts
  try {
    ts = createRequire(path.join(cwd, "package.json"))("typescript")
  } catch {
    throw new Error(
      "could not load the package's typescript. Run `npm install --save-dev typescript`, then run the check again.",
    )
  }
  const dependencies = new Set(
    ["dependencies", "peerDependencies"].flatMap((key) =>
      manifest[key] !== null && typeof manifest[key] === "object" ? Object.keys(manifest[key]) : [],
    ),
  )
  const { files, findings, undeclaredComponentTypes, opaqueComponentTypes, stalePlatformMembers } =
    scanNamingRepository({
      cwd,
      ts,
      verbs: new Set([...readVerbs(readFileSync(VERBS_FILE, "utf8")), ...config.verbs]),
      platformNames: new Set([...PLATFORM_NAMES, ...config.platformNames]),
      componentTypes: new Set(config.componentTypes),
      dependencies,
      platformMembers: config.platformMembers,
    })
  if (undeclaredComponentTypes.length > 0)
    throw new Error(
      `package.json "internal-package-contract"."naming".componentTypes lists ${undeclaredComponentTypes.join(", ")}, which no file in the package declares or imports from a dependency. Name an interface, type or class the package declares, or one it imports from a package in "dependencies" or "peerDependencies".`,
    )
  if (opaqueComponentTypes.length > 0)
    throw new Error(
      `package.json "internal-package-contract"."naming".componentTypes lists ${opaqueComponentTypes.join(", ")}, which is unknown or any, so any function would count as a component. Name a type that describes what the components return.`,
    )
  if (stalePlatformMembers.length > 0)
    throw new Error(
      `package.json "internal-package-contract"."naming".platformMembers lists ${stalePlatformMembers.map((entry) => `${entry.owner}.${entry.member}${entry.file === undefined ? "" : ` in ${entry.file}`}`).join(", ")}, which no member of that interface, type alias or class matches. Delete the entry, or correct its owner, member or file.`,
    )
  process.stdout.write(JSON.stringify({ ok: true, files, findings }))
} catch (error) {
  process.stdout.write(
    JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
}
