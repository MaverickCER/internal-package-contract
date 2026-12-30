// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { DocumentationManifest } from "./manifest.mjs"
export const OBJECT_EXPORT: string
export function getEntryKey(specifier: string, name: string): string
export function renderDocumentationObject(manifest: DocumentationManifest): {
  js: string
  dts: string
}
export function getObjectTargets(pkg: unknown): { js: string; dts: string } | undefined
