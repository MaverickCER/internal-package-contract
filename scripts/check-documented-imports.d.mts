// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { getDocumentedImportProblems } from "./documented-imports.mjs"
export function scanDocumentedImports(
  cwd: string,
): ({ ok: true } & ReturnType<typeof getDocumentedImportProblems>) | { ok: false; error: string }
