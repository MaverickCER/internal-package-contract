---
"@maverickcer/internal-package-contract": patch
---

`Accessibility` downloads the Chrome for Testing build puppeteer-core pins when no Chrome or Chromium is on the
machine, checks it against the SHA-256 this package recorded (and its code signature on macOS), and keeps it in
`node_modules/.cache/internal-package-contract/chrome`. `IPC_CHROME_FETCH=0` turns the download off.
