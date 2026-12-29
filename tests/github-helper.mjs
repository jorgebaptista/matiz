import { generateKeyPairSync, verify } from "node:crypto";
import assert from "node:assert/strict";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

/** Worker settings for tests, with a key made for this run and a limit that always allows. */
export const reportEnv = origin => ({
  SITE_ORIGIN: origin, GITHUB_REPO: "owner/game", GITHUB_CLIENT_ID: "client",
  GITHUB_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }),
  LIMIT: { limit: async () => ({ success: true }) },
});

/** Replace global fetch with an in-memory GitHub that stores issues and checks each credential. */
export function fakeGitHub(issues = []) {
  const original = globalThis.fetch;
  const github = { issues, comments: [], failing: false, restore: () => { globalThis.fetch = original; } };
  globalThis.fetch = async (address, { method, headers, body }) => {
    const url = new URL(address), sent = body && JSON.parse(body), token = headers.Authorization.slice("Bearer ".length);
    assert.equal(url.origin, "https://api.github.com");
    if (github.failing) return new Response("{}", { status: 500 });
    if (url.pathname.endsWith("/installation") || url.pathname.endsWith("/access_tokens")) {
      const [header, claims, signature] = token.split(".");
      assert.ok(verify("sha256", Buffer.from(header + "." + claims), publicKey, Buffer.from(signature, "base64url")), "the app must sign its token");
      if (method === "GET") return Response.json({ id: 7, app_slug: "matiz-reports" });
      assert.deepEqual(sent, { repositories: ["game"], permissions: { issues: "write" } });
      return Response.json({ token: "short-lived" });
    }
    assert.equal(token, "short-lived");
    if (method === "GET") {
      assert.equal(url.searchParams.get("creator"), "matiz-reports[bot]");
      assert.equal(url.searchParams.get("state"), "all");
      return Response.json(issues.slice(0, 100));
    }
    const [, number] = url.pathname.match(/^\/repos\/owner\/game\/issues\/(\d+)\/comments$/) ?? [];
    if (number) {
      github.comments.push({ number: Number(number), ...sent });
      github.published = "https://github.test/issues/" + number + "#comment-" + github.comments.length;
      issues.find(issue => issue.number === Number(number)).comments++;
    } else {
      assert.equal(url.pathname, "/repos/owner/game/issues");
      issues.unshift({ number: issues.length + 1, state: "open", comments: 0, created_at: new Date().toISOString(), ...sent });
      github.published = "https://github.test/issues/" + issues[0].number;
    }
    return Response.json({ html_url: github.published }, { status: 201 });
  };
  return github;
}
