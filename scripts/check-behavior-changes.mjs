// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Prints, as JSON, what the branch's tests stopped expecting (scripts/behavior-changes.mjs). The `BehaviorChanges` check
// reads it.
import { scanBehavior } from "./behavior-changes.mjs"

process.stdout.write(
  JSON.stringify({
    ok: true,
    ...scanBehavior(process.cwd(), process.env["GITHUB_BASE_REF"] || "main"),
  }),
)
