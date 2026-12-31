// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { Linter } from "eslint"

export declare const TYPED_FILES: readonly string[]
export declare const TYPED_RULES: Readonly<Record<string, "error">>
export declare function createTypedConfig(options: {
  tsconfigRootDir: string
  files?: readonly string[]
  ignores?: readonly string[]
}): Linter.Config[]
