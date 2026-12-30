// Installs the git write guard (test/git-write-guard.ts) in this process. vitest loads this file before every test
// file. Node processes a test starts load test/setup-git-write-guard-child.mjs through NODE_OPTIONS instead.
import { installGitWriteGuard } from "./git-write-guard.ts"

installGitWriteGuard()
