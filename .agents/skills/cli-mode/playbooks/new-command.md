# New command

1. Find the closest existing command with the same shape: data plane (`query`, `append`, `upload`) or management (`catalog`, `profile`). Read its command file, its `lib/`, and its tests.
2. Sketch the arguments, the request value, and the output from the caller's side: the shell invocation, its human output, and its `--json` output.
3. Create `cli/src/commands/<family>/index.ts` exporting `<family>Command` from `defineCommand`. Put each subcommand in `<family>/<name>.ts` and private helpers in `<family>/lib/`.
4. Declare every flag on the command's `args` with `defineArguments`. Help, completion, `COMMANDS.md`, and `cli-reference.json` all read from it. Reuse shared argument fragments instead of repeating flags.
5. Register a new top-level command in `cli/src/commands/index.ts`.
6. Build the request as a plain value, send it with `sendHttp` or `sendHttpStream`, and write the result with `writeCommandOutput` or the injected `sink`.
7. Throw `CliError` or `ConfigurationError` with the right exit code for anything the user can fix.
8. Add `<name>.test.ts` beside the command. Add a case in `tests/` only for behavior a user sees end to end.
9. Run `bun run --cwd cli generate:commands` to refresh `COMMANDS.md` and `cli-reference.json`.
10. Verify with `bun run check --quick`, then run the new command through `bin/altertable`.
