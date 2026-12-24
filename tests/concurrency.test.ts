import { beforeAll, describe, expect, test } from "bun:test";
import { createTestWorkspace, type TestWorkspace } from "./helpers.ts";

describe("commands running at the same time", () => {
  let workspace: TestWorkspace;

  beforeAll(async () => {
    workspace = await createTestWorkspace();
  });

  test("share one refresh of a session whose refresh token rotates", async () => {
    let refreshToken = "refresh_0";
    let refreshes = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (new URL(request.url).pathname !== "/oauth/token") {
          return Response.json({ authorization: request.headers.get("authorization") });
        }
        const form = new URLSearchParams(await request.text());
        if (form.get("refresh_token") !== refreshToken) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        refreshes += 1;
        refreshToken = `refresh_${refreshes}`;
        await Bun.sleep(500);
        return Response.json({
          access_token: `access_${refreshes}`,
          token_type: "Bearer",
          refresh_token: refreshToken,
          expires_in: 3600,
        });
      },
    });
    try {
      await workspace.appendFile(
        workspace.defaultProfileConfig,
        `management_api_base=${server.url.origin}\noauth_expiry=1\n`,
      );
      await workspace.appendFile(
        workspace.credentialsFile,
        "profile/default/oauth/access-token=expired\nprofile/default/oauth/refresh-token=refresh_0\n",
      );
      await workspace.chmodFile(workspace.credentialsFile, 0o600);

      const results = await Promise.all(
        Array.from({ length: 6 }, () => workspace.runCommand("altertable api /whoami --json")),
      );

      expect(results.map(({ stderr }) => stderr).join("")).not.toContain("expired or was revoked");
      expect(results.map(({ stdout }) => JSON.parse(stdout))).toEqual(
        results.map(() => ({ authorization: "Bearer access_1" })),
      );
      expect(refreshes).toBe(1);
      expect(await workspace.readFile(workspace.credentialsFile)).toContain("=refresh_1");
    } finally {
      await server.stop(true);
    }
  });
});
