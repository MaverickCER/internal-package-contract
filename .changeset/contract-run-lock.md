---
"@maverickcer/internal-package-contract": minor
---

Two contract runs in one checkout take turns. The second waits for the first, naming its process, command and start
time once, then runs. A lock whose process has died is taken over. The lock file appears whole or not at all, so a run never mistakes another's half-written lock for a damaged one. SIGINT, SIGTERM and SIGHUP release the lock before they end the run. The wait ends after 30 minutes with the next step;
`--lock-wait <minutes>` or `IPC_LOCK_WAIT_MINUTES` sets it. Every file the standard writes goes through a temporary
file and a rename, so a crash or a second run never leaves one half-written.
