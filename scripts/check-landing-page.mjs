// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `LandingPage` check (see checks/landing-page.ts). Without docs/site.json the
// state is `absent`. Otherwise `site --check` runs in this process (scripts/site/render-site.mjs)
// with its errors captured, and the state is `current`, or `problem` with what it said. Prints one
// JSON envelope; the policy decides the verdict.

import { existsSync } from "node:fs"
import path from "node:path"
import { run } from "./site/render-site.mjs"

const CWD = process.cwd()
if (!existsSync(path.join(CWD, "docs", "site.json"))) {
  process.stdout.write(JSON.stringify({ ok: true, state: "absent" }))
} else {
  const messages = []
  const code = await run(["--check"], CWD, {
    writeOut: () => {},
    writeError: (text) => messages.push(text.trim()),
  })
  process.stdout.write(
    JSON.stringify(
      code === 0
        ? { ok: true, state: "current" }
        : { ok: true, state: "problem", message: messages.join("\n") },
    ),
  )
}
