# Management operation

Management REST operations reach users through `altertable api`, not dedicated subcommands. Add a dedicated command only when the user asks for one; then follow [`new-command`](new-command.md).

1. Refresh the spec with `bun run --cwd cli spec:refresh`, or copy the server's `openapi.yaml` into `cli/openapi/`. This also runs `bun run generate`.
2. Review the diff in `cli/src/generated/`. Never edit generated files by hand.
3. If the operation adds path parameters, extend the placeholder mapping in `cli/src/commands/api/lib/http-conformance.test.ts`.
4. Check discovery and invocation:

   ```sh
   bin/altertable api route
   bin/altertable api /new_resource -f key=value
   ```

5. Verify through [`verify-cli`](../../verify-cli/SKILL.md).
