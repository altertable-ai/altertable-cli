# Deprecate

Removing a flag or command breaks scripts, because the parser rejects unknown input. Deprecate it first.

1. Set `deprecated: '<what to do instead>.'` on the flag in `args`, or on the command's `metadata`.
2. Write no warning yourself; the parser prints it.
3. Note the deprecation in `CHANGELOG.md`.
4. Remove the item in the next major version. Find candidates with `grep -rn 'deprecated:' cli/src`.
5. Verify through [`verify-cli`](../../verify-cli/SKILL.md).
