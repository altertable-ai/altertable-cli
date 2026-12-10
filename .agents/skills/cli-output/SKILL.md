---
name: cli-output
description: Rules for Altertable CLI output that people and agents read. Use when adding or changing help text, examples, human or `--json` output, stderr messages, warnings, or error wording. For the steps to change exit codes or deprecate something, cli-mode picks the playbook.
---

# CLI output

People read the CLI in a terminal. Scripts and agents parse it. Every change serves both.

## Streams and modes

- Stdout carries the result. Stderr carries errors, warnings, progress, and metadata (`sink.writeMetadata`). A pipeline must get only the result on stdout.
- `--json` makes stdout one JSON document and stderr one JSON object per line: warning objects (`{"warning":true,"code":…,"message":…}`), then at most one error envelope. `sink.writeMetadata` lines are left out in JSON mode. `--debug` adds plain-text lines, so scripts leave it off. `--agent` turns on the same structured output and help. It is on by default when an agent environment variable such as `CLAUDECODE` or `CODEX_THREAD_ID` is set (`AGENT_ENV_VARIABLES` in `cli/src/lib/global-flags.ts`); `--no-agent` turns it off.
- Check `sink.json`, never the flags. It covers `--json` and agent mode.
- Every human result has a `--json` twin with the same facts. Prefer the API's own field names and shapes in JSON; render tables and labels only for people.
- Explicit formats win: `query --format csv` stays CSV in agent mode.
- Show progress and colors only on an interactive stderr. `lib/progress.ts` and `ui/terminal/styles.ts` already check.

## Warnings and deprecations

- Warn only with `writeCliWarning` from `cli/src/lib/warnings.ts`. It prints `[WARN] …` for people and a one-line JSON object in JSON mode.
- Give every warning a `code` from the closed `CliWarningCode` type. A new code adds a member there and to the warning code list in `README.md`; scripts match on codes, so never rename one.
- Deprecations warn through the parser; never write a deprecation warning by hand. The steps are in the [`deprecate`](../cli-mode/playbooks/deprecate.md) playbook.

## Help text

- Command `description`: a short imperative phrase, such as `Rename a profile`. Match the punctuation of sibling commands.
- Argument `description`: a noun phrase for what the value is, such as `Current profile name`.
- Add `examples` on command `metadata` for anything with a non-obvious flag combination. They appear in help, `COMMANDS.md`, and structured agent help.
- Never hand-write help, completion, or reference docs. They all come from command `metadata` and `args`; run `bun run --cwd cli generate:commands` after a change.

## Errors

- Say what failed, then what to do: `Pass --yes to delete a profile.` Write full sentences that end with a period.
- Name the value: `Profile not found: ${name}`. Give an example when the format is not obvious: `Provide a data app slug, e.g. APP-1.`
- Put long or secondary context in `details`. It prints under the message and goes into the JSON envelope.
- Throw `CliError` for usage and validation, and `ConfigurationError` for missing or broken profiles and setup. HTTP errors map to exit codes in `cli/src/lib/errors.ts`; do not choose codes in commands. Changing a code follows the [`error-contract`](../cli-mode/playbooks/error-contract.md) playbook.
- Never print a secret, token, or password, even in `--debug` output.

## Words

- Use the product's terms: profile, data plane or lakehouse, management API, data app, catalog.
- Use `pluralizeLabel` for counts: `3 rows`, `1 row`.
- Spell out flags with their dashes, in backticks in Markdown and bare in the terminal.
- In docs and examples, pass secrets with `--password-stdin` or `--api-key-stdin`, and use Brightfold names from `cli/src/test-utils/world.ts`.

## Check it

Run the command in a terminal, piped (`| cat`), and with `--json`. Confirm that stdout parses as JSON, that stderr holds only metadata, and that the exit code matches `cli/src/lib/errors.ts`. Cover a new output in a test that asserts stdout, stderr, and exit code.
