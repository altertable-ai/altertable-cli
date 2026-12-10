---
name: cli-mode
description: Start every Altertable CLI task here. Picks the task's playbook, the principles that shape its design, and the domain skills its files need.
---

# CLI mode

Repository skills add local constraints to any personal or tool-specific workflow the user names. That workflow keeps its general sequence. When two instructions cannot both hold, say so instead of choosing silently.

## 1. Pick one playbook

Match the user's intent, not keywords. Follow-ups such as "continue" or "do it" keep the active playbook. Open the playbook and copy its steps into your plan.

| Intent                                                       | Playbook                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------- |
| New command, subcommand, or flag                             | [`new-command`](playbooks/new-command.md)                   |
| New or changed management REST operation in the OpenAPI spec | [`management-operation`](playbooks/management-operation.md) |
| Something behaves wrongly                                    | [`bug-fix`](playbooks/bug-fix.md)                           |
| Change exit codes or the JSON error envelope                 | [`error-contract`](playbooks/error-contract.md)             |
| Deprecate or remove a flag or command                        | [`deprecate`](playbooks/deprecate.md)                       |
| Restructure, deduplicate, or extract without new behavior    | [`refactor`](playbooks/refactor.md)                         |
| Explain, locate, or diagnose without editing                 | [`investigation`](playbooks/investigation.md)               |

Data app starter, distribution, and SDK upgrades follow [`data-app/AGENTS.md`](../../../data-app/AGENTS.md).

## 2. Apply the principles

| Principle               | Apply when                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| One command descriptor  | Adding help, completion, docs, or agent output. Declare it on command `metadata` and `args`; never build a parallel command list.         |
| Declarative requests    | Sending HTTP. Build a plain request value, then send it; keep it free of side effects so it can back a dry run.                           |
| Output through the sink | Writing anything. Commands write through the injected `sink` or `writeCommandOutput`, so `--json`, pagers, and tests see the same output. |
| Stable contracts        | Touching exit codes, `--json` shapes, flag names, or env vars. Scripts and agents depend on them; add, never rename or renumber.          |
| Test the contract       | Adding a test. Run the command as a user would and assert stdout, stderr, exit code, and the HTTP log, not internals.                     |

Your final report and PR description name each principle that changed a decision, and the decision it changed.

## 3. Fixed triggers

- Code that crosses a module boundary gets a sketch first: types and call sites, written from the caller's side.
- A new cross-cutting concern, such as output, HTTP, config, or errors, starts from the [platform catalog](platform.md). Extend the listed API instead of building a local variant.
- Any code change ends with [`verify-cli`](../verify-cli/SKILL.md).
- Code shared by two command families moves to `cli/src/lib/`; code used by one family stays in its `lib/`.

## 4. Add domain skills

Choose from the paths, imports, and APIs the diff actually touches. Prefer reading nearby types, implementations, and tests over loading a skill for facts they already show.

| Signal                                                                           | Skill                                          |
| -------------------------------------------------------------------------------- | ---------------------------------------------- |
| Help text, examples, human or `--json` output, stderr, error wording, exit codes | [`cli-output`](../cli-output/SKILL.md)         |
| A PR that changes what the CLI prints                                            | [`terminal-media`](../terminal-media/SKILL.md) |
