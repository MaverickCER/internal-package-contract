// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type ts from "typescript"

export interface NamingFinding {
  readonly id: string
  readonly kind: "verb" | "pascal" | "const" | "params"
  readonly file: string
  readonly line: number
  readonly name: string
  readonly message: string
}
export const VERBS_FILE: string
export const DICTIONARY_FILE: string
export const PLATFORM_NAMES: Set<string>
export const MAX_PARAMETERS: number
export const MANAGED_FS_NAMES: Set<string>
export const MANAGED_FS_FILES: Set<string>
export function readVerbs(text: string): Set<string>
export function readNamingConfig(
  manifest: Record<string, unknown>,
  dictionary: ReadonlySet<string>,
): {
  verbs: string[]
  platformNames: string[]
  componentTypes: string[]
  platformMembers: PlatformMember[]
  errors: string[]
}
/** A member an outside shape names, so the rules skip it on that owner's member signatures. */
export interface PlatformMember {
  /** The interface, type alias or class (a declaration or a named class expression) that declares the member. */
  readonly owner: string
  /** The member's name. */
  readonly member: string
  /** The https link to the docs that name the member. */
  readonly source: string
  /** When given, the entry matches the owner in this repository-relative file only. */
  readonly file?: string
}
export function scanNamingSource(input: {
  file: string
  /** The source, for a scan given no `getTypedSource`. */
  text?: string
  ts: typeof ts
  verbs: ReadonlySet<string>
  platformNames: ReadonlySet<string>
  componentTypes?: ReadonlySet<string>
  typeFacts?: TypeFacts
  platformMembers?: readonly PlatformMember[]
  matchedPlatformMembers?: Set<PlatformMember>
  getTypedSource?: () => { source: ts.SourceFile; checker: ts.TypeChecker }
}): NamingFinding[]
export interface TypeFacts {
  readonly declared: Map<string, "resolved" | "opaque" | { readonly alias: string }>
  readonly imported: Map<string, string>
}
export function resolveComponentType(
  name: string,
  facts: TypeFacts,
  dependencies: ReadonlySet<string>,
): "resolved" | "undeclared" | "opaque"
export function listNamingFiles(cwd: string): string[]
export function scanNamingRepository(input: {
  cwd: string
  ts: typeof ts
  verbs: ReadonlySet<string>
  platformNames: ReadonlySet<string>
  componentTypes?: ReadonlySet<string>
  dependencies?: ReadonlySet<string>
  platformMembers?: readonly PlatformMember[]
}): {
  files: number
  findings: NamingFinding[]
  undeclaredComponentTypes: string[]
  opaqueComponentTypes: string[]
  stalePlatformMembers: PlatformMember[]
}
