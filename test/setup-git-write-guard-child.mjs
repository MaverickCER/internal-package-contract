// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Installs the git write guard (test/git-write-guard.ts) in a Node process a test starts: NODE_OPTIONS imports this
// file. It is JavaScript, not TypeScript, because Node.js 26 warns (DEP0205) when a TypeScript `--import` is followed
// by tsx's `register()`, and that warning would land on the stderr a test reads. test/setup-git-write-guard.ts does
// the same for the test files themselves.
import { installGitWriteGuard } from "./git-write-guard.ts"

installGitWriteGuard()
