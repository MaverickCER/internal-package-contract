---
"@maverickcer/internal-package-contract": minor
---

The scaffolded `contract.yml` can start MongoDB 8.0 for a package's tests. Opt in from `package.json`, alone or next
to `postgres16`:

```json
"@maverickcer/internal-package-contract": { "ci": { "services": ["mongodb8"] } }
```

The `contract` job then starts `docker.io/library/mongo` pinned by digest as a one-member replica set, so
transactions work, listening on the runner alone. It sets `CONTRACT_TEST_MONGODB_URL` to
`mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`. Without the key it starts nothing and the variable
is empty. If the server is not a writable primary within 120 seconds, the step fails, prints the container log and
says to rerun.

To adopt this in an existing package, copy the `ci-options` job's `mongodb-image` output and service entry, the
`contract` job's `CONTRACT_TEST_MONGODB_URL` and its "Start MongoDB as a one-member replica set" step, from
`template/contract.yml`.
