# Investigation

Change no code unless the user asks.

1. Restate the question as something you can check: a command, an input, and the result in question.
2. Start from the command tree in `cli/src/commands/index.ts` and follow the handler into `cli/src/lib/`.
3. Prefer evidence over reading alone. Run the command through `bin/altertable` with `--debug`, or set `ALTERTABLE_HTTP_LOG` to see the requests.
4. For server behavior, check the specs in `specs/` and `cli/openapi/openapi.yaml` before guessing.
5. Answer first, then cite `file:line` for each claim, and say what you could not check.
