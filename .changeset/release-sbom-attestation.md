---
"@maverickcer/internal-package-contract": minor
---

The reusable release workflow writes a CycloneDX 1.6 JSON SBOM and signs a build-provenance attestation. The `build`
job runs Syft with `cyclonedx-json@1.6` on the unpacked tarball and the lockfile, and fails unless the file says
`CycloneDX` and `1.6`. The `publish` job attaches `sbom.cdx.json` to the GitHub Release. It also runs
`actions/attest-build-provenance` on the tarball, which stores a Sigstore-signed provenance attestation in the
repository. Check a downloaded tarball with `gh attestation verify <package>.tgz --repo <owner>/<repo>`.

To move: the caller `release.yml` needs `attestations: write` next to `id-token: write`. `init` writes it; in an
existing package, add it to the `release` job's `permissions` or the run does not start. `ManagedFiles` shows the
difference.
