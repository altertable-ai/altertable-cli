---
name: terminal-media
description: Capture before/after terminal transcripts, or a recording of an interactive flow, for an Altertable CLI change and put them in its pull request. Use when opening or updating a PR that changes help, output, errors, prompts, or progress. Data app UI in a browser needs browser screenshots instead; this skill covers terminal output only.
---

# Terminal media

Every PR that changes what the CLI prints shows it. Pick the media from what changed:

| Change                                                        | Media                                     |
| ------------------------------------------------------------- | ----------------------------------------- |
| Output, help, or error text                                   | Before and after transcripts (`--before`) |
| A new command or output, with nothing to compare              | One transcript                            |
| `--json` or agent output                                      | A transcript with `--json`                |
| Prompts, progress, or a live view such as `query top --watch` | A recording with `vhs`                    |

Text transcripts come first: reviewers can read, search, and copy them, and they need no upload.

## Data

PR bodies are public to everyone with repository access, and attachments to anyone with the URL. Capture only against a throwaway config home, the local mock on port 15000, or `ALTERTABLE_MOCK_HTTP_FILE`. Never capture a real profile, token, password, organization, or customer data. Review every file before it goes into the PR.

## Transcripts

Run once per command from the repository root, naming each file after what it shows:

```sh
bun .agents/skills/terminal-media/scripts/capture.ts --name profile-list --before -- profile list
```

- The script runs `bin/altertable` with a temporary config home, no color, and 100 columns, with stdout and stderr interleaved, and prints the file it wrote. Its header lists every option.
- Agent mode is off so the transcript shows human output. Pass `--json` or `--agent` in the command to capture structured output.
- `--before` also runs the command on the merge base with `--base` (default `origin/main`) in a temporary worktree, and removes it afterwards.
- `ALTERTABLE_*` variables pass through. Set the mock variables from [`verify-cli`](../verify-cli/SKILL.md) for lakehouse commands.
- Output goes to the Git dir's `terminal-media/` folder, outside the worktree. Never commit it.

Paste each file's Markdown into the PR body, following `.github/pull_request_template.md`. Keep it short: cut long tables to the rows that show the change.

## Recordings

Use a recording only when the change moves over time. If `vhs` is missing, ask the user before installing it with `brew install vhs`.

1. Write a tape in the capture folder. Set `Set Width 1200`, `Set Height 640`, and `Env ALTERTABLE_CONFIG_HOME` to a temporary directory, plus the mock variables from [`verify-cli`](../verify-cli/SKILL.md). Set `Env PROMPT "$ "` so the prompt shows no path.
2. Put setup, such as `alias altertable='<repo>/bin/altertable --no-agent'`, between `Hide` and `Show`. Seed data the flow needs, such as Brightfold accounts uploaded to `memory.main.accounts`.
3. Type at a person's pace and `Sleep` after each result so a reviewer can follow. Add `Screenshot NAME.png` at the frame that best shows the change, for a still to go with the video.
4. Give `Output` and `Screenshot` file names relative to the capture folder; vhs rejects bare absolute paths. Run `vhs NAME.tape` from that folder.
5. Watch it. Retake it if it shows a real path, profile, or token.
6. Reference it as `![what it shows](./NAME.mp4)` in a body file, then run `gh pr edit --body-file BODY --attach NAME.mp4`. Read the body back with `gh pr view --json body --jq .body`: the reference must be a `user-attachments` URL. `--attach` needs `gh` 2.105 or later.

## Clean up

Once the media is in the PR, delete the folder that `git rev-parse --path-format=absolute --git-path terminal-media` prints. Pass that literal path to `rm -rf`, never a command substitution.
