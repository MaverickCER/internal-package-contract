// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function getDependencyRegion(
  pkg: {
    name: string
    dependencies?: unknown
    optionalDependencies?: unknown
    peerDependencies?: unknown
    peerDependenciesMeta?: unknown
  },
  surface: unknown,
): { problems: string[]; markdown: string }
