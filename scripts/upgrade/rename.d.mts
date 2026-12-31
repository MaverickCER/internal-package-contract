// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare function renameReferences(text: string): string
export declare function renameManifest(text: string): string
export declare function renameLegacyPackage(cwd: string): { changed: string[] } | { error: string }
