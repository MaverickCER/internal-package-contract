# Exceptions

For a maintainer whose package has a good reason to break a rule and needs to record it.

A package with a good reason to break a rule records that reason in `.repo-contract/exceptions/`, never in a
comment or a flag. The owning check reads the committed record back every run.
[EXCEPTIONS.md](../EXCEPTIONS.md) documents the record, every registry, how a check that could not run is handled,
and `internal-package-contract exceptions`, which lists what is in force.

**Next:** [Customizing](customizing.md).
