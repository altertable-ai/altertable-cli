# Error contract

Scripts and agents branch on exit codes and the `--json` error envelope. Add codes; never renumber or reuse one.

1. Edit `cli/src/lib/errors.ts` only. Every exit code and the envelope shape live there.
2. Keep the stream rules and wording in [`cli-output`](../../cli-output/SKILL.md).
3. Update the exit code table in `README.md` (`### Exit codes`).
4. Verify through [`verify-cli`](../../verify-cli/SKILL.md).
