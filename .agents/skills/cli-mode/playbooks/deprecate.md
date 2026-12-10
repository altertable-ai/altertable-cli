# Deprecate

Removing a flag or command breaks scripts, because the parser rejects unknown input. Deprecate it first.

1. Set `deprecated: '<what to do instead>.'` on the flag in `args`, or on the command's `metadata`. Only optional flags without a default can be deprecated.
2. Leave the warning to the parser. It prints `[WARN] --<flag> is deprecated. <guidance>` on stderr, or a `deprecated` JSON warning in JSON mode, then runs the command as usual. Help, completion, and generated docs omit deprecated items.
3. Run `bun run --cwd cli generate:commands` and note the deprecation in `CHANGELOG.md`.
4. Remove the item in the next major version. Find candidates with `grep -rn 'deprecated:' cli/src`.
5. Verify through [`verify-cli`](../../verify-cli/SKILL.md).
