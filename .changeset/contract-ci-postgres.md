---
"@maverickcer/internal-package-contract": minor
---

The scaffolded `contract.yml` can start a Postgres 16 service for a package's tests. Opt in from `package.json`:

```json
"@maverickcer/internal-package-contract": { "ci": { "services": ["postgres16"] } }
```

The `contract` job then starts `docker.io/library/postgres` pinned by digest, waits for `pg_isready`, installs
`postgresql-client`, and sets `CONTRACT_TEST_PG_URL` (a `postgresql://` URI, read the same way by libpq and the pg client) and `CONTRACT_TEST_PSQL` (the psql
path). Without the key, no container starts and both variables are empty, so a suite that skips on an empty value
passes everywhere else. A service name the workflow does not offer fails the job and names the ones it does.

`init` writes `contract.yml` once. To adopt this in an existing package, copy the `ci-options` job, the `contract`
job's `needs`, `services`, `env` and first step, and `ci-options` in the `required` job's `needs`, from
`template/contract.yml`.

The same block takes `"codeScanning": true`. A `code-scanning` job then uploads the contract's SARIF report to GitHub
code scanning, so findings show on the pull request's lines. It is the only job with `security-events: write`. Copy
that job, and `code-scanning` in `required`'s `needs`, from the template as well.
