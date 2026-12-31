// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { createGuard } from "../network-guard.mjs"
import type { ActionlintAsset } from "./assets.mjs"

export type ActionlintErrorCode =
  | "unsupported-platform"
  | "download-failed"
  | "archive-mismatch"
  | "missing-entry"
  | "binary-mismatch"
export class ActionlintError extends Error {
  constructor(message: string, code: ActionlintErrorCode)
  readonly code: ActionlintErrorCode
}
export function getSha256(bytes: Uint8Array): string
export function ensureActionlint(input: {
  cacheDir: string
  platform: string
  arch: string
  assets?: Readonly<Record<string, ActionlintAsset>>
  fetch?: typeof fetch
  guard?: ReturnType<typeof createGuard>
}): Promise<string>
