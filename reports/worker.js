// Turns a question report from the Matiz website into a GitHub issue. Setup: docs/reports.md
import { isOffensive } from "./language.js";

const MAX_BODY = 4000, MAX_DAILY_ISSUES = 30, MAX_COMMENTS = 5, DAY = 86_400_000;
const REASONS = {
  answer: "The right answer is wrong",
  choice: "Another choice also fits",
  wording: "The word or example sounds odd",
  other: "Something else",
};

class InvalidReport extends Error {}
class OffensiveReport extends Error {}
class DailyLimit extends Error {}

/** Check an untrusted report and return only the fields an issue needs. */
export function readReport(text) {
  if (text.length > MAX_BODY) throw new InvalidReport("The report is too long.");
  let data;
  try { data = JSON.parse(text); } catch { throw new InvalidReport("The report is not JSON."); }
  const field = (name, value, limit) => {
    if (typeof value !== "string" || !value.trim() || value.length > limit) throw new InvalidReport("Invalid " + name + ".");
    return value.replace(/\s+/g, " ").trim();
  };
  const optional = (name, value, limit) => value == null || value === "" ? "" : field(name, value, limit);
  const id = field("id", data?.id, 60), locale = field("locale", data.locale, 20);
  if (!/^[\p{L}\p{N}_-]+$/u.test(id)) throw new InvalidReport("Invalid id.");
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(locale)) throw new InvalidReport("Invalid locale.");
  if (typeof data.reason !== "string" || !Object.hasOwn(REASONS, data.reason)) throw new InvalidReport("Invalid reason.");
  if (!Array.isArray(data.options) || data.options.length !== 4) throw new InvalidReport("Invalid options.");
  const report = {
    id, locale, reason: data.reason, name: field("name", data.name, 40),
    word: field("word", data.word, 80), key: field("key", data.key, 80),
    options: data.options.map(option => field("option", option, 80)),
    answer: optional("answer", data.answer, 80), note: optional("note", data.note, 500),
  };
  // Every field reaches a public issue, and anyone can call this address without the form.
  if ([id, report.name, report.word, report.key, report.answer, report.note, ...report.options].some(isOffensive)) throw new OffensiveReport();
  return report;
}

/** Describe a report. Indenting makes GitHub show players' text literally, without links or mentions. */
export function issueText(report) {
  const lines = [
    "Word:     " + report.word,
    "Answer:   " + report.key,
    "Choices:  " + report.options.join(" / "),
    "Chosen:   " + (report.answer || "(I don't know)"),
    ...(report.note ? ["Comment:  " + report.note] : []),
    "From:     " + report.name,
  ];
  return {
    title: "Question report: " + report.id + " (" + report.locale + ")",
    body: "**" + REASONS[report.reason] + "**\n\n" + lines.map(line => "    " + line).join("\n") + "\n\nSent by a player from the game.",
  };
}

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function appToken(env) {
  const [, pem] = (env.GITHUB_CLIENT_ID && env.GITHUB_PRIVATE_KEY)?.match(/-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/) ?? [];
  if (!pem) throw new Error("Set GITHUB_CLIENT_ID and a PKCS#8 GITHUB_PRIVATE_KEY. See docs/reports.md.");
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem.replace(/\s/g, "")), c => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000), encode = value => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iat: now - 60, exp: now + 300, iss: env.GITHUB_CLIENT_ID });
  return unsigned + "." + base64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
}

async function github(path, token, body) {
  const response = await fetch("https://api.github.com" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Accept: "application/vnd.github+json", Authorization: "Bearer " + token,
      "User-Agent": "matiz-reports", "X-GitHub-Api-Version": "2022-11-28",
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error("GitHub answered " + response.status + " to " + path);
  return response.json();
}

/** Open one issue per question and add repeat reports to it as comments. Returns the address of what was published. */
async function fileReport(report, env) {
  const repo = "/repos/" + env.GITHUB_REPO, jwt = await appToken(env);
  const { id, app_slug } = await github(repo + "/installation", jwt);
  const { token } = await github("/app/installations/" + id + "/access_tokens", jwt,
    { repositories: [env.GITHUB_REPO.split("/")[1]], permissions: { issues: "write" } });
  const recent = await github(repo + "/issues?state=all&sort=created&direction=desc&per_page=100&creator=" +
    encodeURIComponent(app_slug + "[bot]"), token);
  const { title, body } = issueText(report);
  const existing = recent.find(issue => issue.state === "open" && issue.title === title);
  // Bound what a flood can publish. The daily limit clears itself, so reports keep working unattended.
  if (existing?.comments >= MAX_COMMENTS) return null;
  if (!existing && recent.filter(issue => Date.parse(issue.created_at) > Date.now() - DAY).length >= MAX_DAILY_ISSUES) throw new DailyLimit();
  const published = existing
    ? await github(repo + "/issues/" + existing.number + "/comments", token, { body })
    : await github(repo + "/issues", token, { title, body });
  return published.html_url;
}

export default {
  async fetch(request, env) {
    const headers = { "Access-Control-Allow-Origin": env.SITE_ORIGIN, Vary: "Origin" };
    const reply = status => new Response(null, { status, headers });
    if (request.headers.get("Origin") !== env.SITE_ORIGIN) return reply(403);
    if (request.method === "OPTIONS") {
      headers["Access-Control-Allow-Methods"] = "POST";
      headers["Access-Control-Allow-Headers"] = "Content-Type";
      return reply(204);
    }
    if (request.method !== "POST") return reply(405);
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
    // The private log is the only place that ties an address to a report, so abuse can be traced.
    const finish = (status, outcome, published = null) => {
      console.log({ outcome, ip, published });
      return reply(status);
    };
    const { success } = await env.LIMIT.limit({ key: ip });
    if (!success) return finish(429, "too many from this address");
    try {
      const published = await fileReport(readReport(await request.text()), env);
      return finish(204, published ? "published" : "repeat limit reached", published);
    } catch (error) {
      if (error instanceof InvalidReport) return finish(400, "invalid");
      if (error instanceof OffensiveReport) return finish(422, "offensive");
      if (error instanceof DailyLimit) return finish(429, "daily limit reached");
      console.error("Could not file a report:", error.message);
      return finish(502, "failed");
    }
  },
};
