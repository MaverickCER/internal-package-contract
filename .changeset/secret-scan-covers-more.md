---
"@maverickcer/internal-package-contract": minor
---

Breaking: `SecuritySecrets` scans more, and a package's own config can no longer make it scan less.

- A committed file that `.gitignore` also names, such as a `.env` added with `git add -f`, is scanned. secretlint skipped
  it and the check passed.
- The files `npm publish` would send are scanned, `dist/` among them.
- Token formats the preset does not know are found: Azure, DigitalOcean, Discord, Google, PyPI, Resend, Square, Stripe
  webhooks, Supabase, Telegram, Twilio and others, and a private key as short as an Ed25519 one.
- A package's own config adds to the bundled rules. One that leaves out the preset or turns a rule off fails; list the
  exact value to allow in the rule's `allows` option.
- The check creates `reports/` itself, so it passes on a fresh clone.
- `commit-stage` scans with the same rules.

`config/secretlintignore` is gone: only lockfiles are left out.
