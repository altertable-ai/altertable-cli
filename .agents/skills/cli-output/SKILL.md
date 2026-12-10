---
name: cli-output
description: Rules for Altertable CLI output that people and agents read. Use when adding or changing help text, examples, human or `--json` output, warnings, or error wording. For the steps to change exit codes or deprecate something, cli-mode picks the playbook.
---

# CLI output

People read the CLI in a terminal. Scripts and agents parse it. Every change serves both.

## Streams and modes

- Stdout carries the result. Everything else goes to stderr. A pipeline must get only the result on stdout.
- In `--json` and agent mode, stdout is one JSON document and stderr one JSON object per line. The sink, `writeCliWarning`, and the error handler already produce that; write nothing else to stderr.
- Branch on `sink.json`, never on the flags; it covers `--json` and agent mode.
- Every human result has a `--json` twin with the same facts. Prefer the API's own field names and shapes in JSON; render tables and labels only for people.

## Warnings

- A new warning code also goes in the warning code list in `README.md`. Scripts match on codes, so never rename one.

## Help text

- Command `description`: a short imperative phrase, such as `Rename a profile`. Match the punctuation of sibling commands.
- Argument `description`: a noun phrase for what the value is, such as `Current profile name`.
- Add `examples` on command `metadata` for anything with a non-obvious flag combination.

## Errors

- Say what failed, then what to do: `Pass --yes to delete a profile.` Write full sentences that end with a period.
- Name the value: `Profile not found: ${name}`. Give an example when the format is not obvious: `Provide a data app slug, e.g. APP-1.`
- Put long or secondary context in `details`.
- Throw `CliError` for usage and validation, and `ConfigurationError` for missing or broken profiles and setup. Leave exit codes to `cli/src/lib/errors.ts`; changing one follows the [`error-contract`](../cli-mode/playbooks/error-contract.md) playbook.
- Never print a secret, token, or password, even in `--debug` output.

## Words

- Use the product's terms: profile, data plane or lakehouse, management API, data app, catalog.
- Spell out flags with their dashes, in backticks in Markdown and bare in the terminal.
- In docs and examples, pass secrets with `--password-stdin` or `--api-key-stdin`.
