import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../reports/worker.js";
import { isOffensive } from "../reports/language.js";
import { fakeGitHub, reportEnv } from "./github-helper.mjs";

const site = "https://example.test";
const report = {
  locale: "pt-PT", id: "partilhar", word: "partilhar", key: "dividir com outros",
  options: ["dividir com outros", "esconder", "recusar", "repetir"], answer: "esconder", reason: "choice", note: "", name: "Ana",
};
const send = (body, { env = reportEnv(site), origin = site, method = "POST" } = {}) => worker.fetch(
  new Request("https://reports.example.test/", { method, headers: { Origin: origin, "CF-Connecting-IP": "192.0.2.1" },
    ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }) }), env);
function withGitHub(t, issues) {
  t.mock.method(console, "log", () => {});
  const github = fakeGitHub(issues);
  t.after(github.restore);
  return github;
}

test("a report opens one issue and repeats become comments", async t => {
  const github = withGitHub(t);
  assert.equal((await send(report)).status, 204);
  assert.equal((await send({ ...report, answer: null, note: "Também serve" })).status, 204);
  assert.equal((await send({ ...report, locale: "en-GB" })).status, 204);
  assert.deepEqual(github.issues.map(issue => issue.title),
    ["Question report: partilhar (en-GB)", "Question report: partilhar (pt-PT)"]);
  assert.match(github.issues[1].body, /Another choice also fits[\s\S]+dividir com outros \/ esconder[\s\S]+Chosen: +esconder/);
  assert.equal(github.comments.length, 1);
  assert.match(github.comments[0].body, /\(I don't know\)\n +Comment: +Também serve/);
});

test("players' text cannot leave the literal block", async t => {
  const github = withGitHub(t);
  await send({ ...report, note: "one\n\n@someone [link](https://example.test)\r\n# title" });
  const lines = github.issues[0].body.split("\n");
  assert.ok(lines.some(line => line.startsWith("    Comment:  one @someone [link]")));
  assert.equal(lines.filter(line => line.includes("@")).length, 1);
});

test("invalid reports never reach GitHub", async t => {
  const github = withGitHub(t);
  github.failing = true;
  const invalid = [
    "not json", "null", "[]", "x".repeat(4001), { ...report, id: "a b" }, { ...report, id: undefined }, { ...report, locale: "../x" },
    { ...report, reason: "constructor" }, { ...report, options: ["one"] }, { ...report, options: [1, 2, 3, 4] },
    { ...report, word: "x".repeat(81) }, { ...report, note: "x".repeat(501) }, { ...report, note: {} },
    { ...report, name: " " }, { ...report, name: undefined }, { ...report, name: "x".repeat(41) },
  ];
  for (const body of invalid) assert.equal((await send(body)).status, 400, JSON.stringify(body)?.slice(0, 80));
});

test("only the website may send, within the rate limit", async t => {
  const github = withGitHub(t);
  assert.equal((await send(report, { origin: "https://other.test" })).status, 403);
  assert.equal((await send(null, { method: "GET" })).status, 405);
  const limited = { ...reportEnv(site), LIMIT: { limit: async ({ key }) => ({ success: key !== "192.0.2.1" }) } };
  assert.equal((await send(report, { env: limited })).status, 429);
  assert.equal(github.issues.length, 0);
  const preflight = await send(null, { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), site);
  assert.equal(preflight.headers.get("Access-Control-Allow-Headers"), "Content-Type");
});

test("the private log ties an address to each outcome without copying the text", async t => {
  const github = withGitHub(t), lines = [];
  t.mock.method(console, "log", line => lines.push(line));
  const ip = "192.0.2.1";
  await send(report);
  const issue = github.published;
  await send({ ...report, note: "outra" });
  await send({ ...report, note: "merda" });
  await send("{}");
  assert.deepEqual(lines, [
    { outcome: "published", ip, published: issue }, { outcome: "published", ip, published: github.published },
    { outcome: "offensive", ip, published: null }, { outcome: "invalid", ip, published: null },
  ]);
  assert.ok(!github.issues[0].body.includes(ip));
});

test("a flood stops at the daily and comment limits, which clear by themselves", async t => {
  const issues = Array.from({ length: 100 }, (_, i) => ({ number: 100 - i, state: "open", comments: 5,
    title: "Question report: word" + i + " (pt-PT)", created_at: new Date(Date.now() - i * 60_000).toISOString() }));
  const github = withGitHub(t, issues);
  assert.equal((await send(report)).status, 429);
  assert.equal((await send({ ...report, id: "word3" })).status, 204);
  assert.equal(github.issues.length, 100);
  assert.equal(github.comments.length, 0);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 86_400_000 });
  assert.equal((await send(report)).status, 204);
  assert.equal(github.issues.length, 101);
});

test("a report about a closed issue opens a new one", async t => {
  const github = withGitHub(t);
  await send(report);
  github.issues[0].state = "closed";
  await send(report);
  assert.equal(github.issues.length, 2);
});

test("offensive text is refused in every field", async t => {
  const github = withGitHub(t);
  for (const field of ["id", "word", "key", "answer", "note", "name"])
    assert.equal((await send({ ...report, [field]: "merda" })).status, 422, field);
  assert.equal((await send({ ...report, options: ["a", "b", "c", "fuck"] })).status, 422);
  assert.equal(github.issues.length, 0);
  for (const text of ["Que MERDAAA!", "m3rd@", "f u c k", "f.o.d.a", "cabrão", "vai-te foder", "sh1t", "shitty", "assholes"])
    assert.ok(isOffensive(text), text);
  for (const text of ["O puto foi à bicha do pão", "computador", "assess a class", "a b c d", "Scunthorpe", "shiitake", "Também pode ser «recusar»"])
    assert.equal(isOffensive(text), false, text);
});

test("no question in the game is mistaken for offensive text", async () => {
  for (const locale of ["pt-PT", "en-GB"]) {
    const { levels } = JSON.parse(await readFile(new URL("../packs/" + locale + ".json", import.meta.url), "utf8"));
    const flagged = levels.flatMap(level => level.words).flatMap(word =>
      [word.id, word.word, word.phrase ?? "", word.answer, word.example, ...word.alternatives].filter(isOffensive));
    assert.deepEqual(flagged, [], locale);
  }
});

test("GitHub and setup failures are logged and reported to the player", async t => {
  const github = withGitHub(t), log = t.mock.method(console, "error", () => {});
  github.failing = true;
  assert.equal((await send(report)).status, 502);
  const pkcs1 = { ...reportEnv(site), GITHUB_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----" };
  assert.equal((await send(report, { env: pkcs1 })).status, 502);
  assert.equal((await send(report, { env: { ...reportEnv(site), GITHUB_PRIVATE_KEY: undefined } })).status, 502);
  assert.equal((await send(report, { env: { ...reportEnv(site), GITHUB_CLIENT_ID: undefined } })).status, 502);
  for (const call of log.mock.calls.slice(1)) assert.match(call.arguments.join(" "), /PKCS#8/);
});
