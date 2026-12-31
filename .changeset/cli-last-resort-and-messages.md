---
"@maverickcer/internal-package-contract": patch
---

- The `internal-package-contract` executable and `npm run contract` end any error no command handled with exit
  code 1. The executable prints the error and where to report it, and no later step can set a passing exit code. A
  usage mistake is told in one line, with no stack.
- `Accessibility` scans every page on its list, 4 at a time, so it runs at most 4 Chromes at once and leaves no
  page out.
- The `badges` command names an entry label that `size-summary.json` does not hold, and lists the labels it does.
  It reports an entry with no `gzipBytes` number with the command to run.
- A check whose tool printed something other than the JSON it reads, or stopped with an error, says to fix what the
  tool printed and run the check again.
- `SecuritySocket` refuses a `package.json` name or version that is not an npm name and semantic version before it
  starts `npm` or `socket`.

Nothing to move.
