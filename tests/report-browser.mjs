import assert from "node:assert/strict";
import worker from "../reports/worker.js";
import { fakeGitHub, reportEnv } from "./github-helper.mjs";

/** Report a question from the built game and follow it through the real worker to a fake GitHub. */
export async function testReports(browser, url) {
  const { SITE_URL, REPORT_URL } = process.env;
  if (!SITE_URL || !REPORT_URL) return;
  const site = new URL(SITE_URL.replace(/\/+$/, "") + "/"), github = fakeGitHub(), env = reportEnv(site.origin);
  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  try {
    // The game links to its public address, so serve this build there.
    await context.route(site.href + "**", async route =>
      route.fulfill({ response: await route.fetch({ url: url + route.request().url().split("#")[0].slice(site.href.length) }) }));
    await context.route(REPORT_URL, async route => {
      const request = route.request();
      const response = await worker.fetch(new Request(request.url(), {
        method: request.method(), headers: await request.allHeaders(), body: request.postData(),
      }), env);
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers) });
    });
    for (const [route, locale, link, reason, name, send, sent, failed] of [
      ["jogar/", "pt-PT", "Comunicar um problema", "Há outra opção que também serve", "Nome ou alcunha", "Enviar", /^Obrigado!/, /^Não foi possível/],
      ["jogar/en-GB/", "en-GB", "Report a problem", "Another choice also fits", "Name or nickname", "Send", /^Thank you!/, /^Couldn’t send/],
    ]) {
      const page = await context.newPage();
      await page.goto(site.href + route);
      await page.locator('.hero [data-action="daily"]').click();
      assert.equal(await page.getByRole("link", { name: link }).count(), 0, "unanswered questions must not reveal the answer");
      const options = (await page.locator(".choice").allInnerTexts()).map(text => text.replace(/^\d\s*/, ""));
      await page.locator('[data-action="answer-1"]').click();
      const word = await page.locator("h1").innerText(), key = await page.locator(".meaning").innerText();
      const popup = page.waitForEvent("popup");
      await page.getByRole("link", { name: link }).click();
      const form = await popup;
      await form.locator("form").waitFor();
      assert.equal(await form.locator("#key").innerText(), key);
      assert.equal(await form.locator("#options").innerText(), options.join(" · "));
      assert.equal(await form.locator("#missing").isVisible(), false);
      assert.ok(await form.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await form.getByRole("button", { name: send }).click();
      assert.equal(await form.locator("#sent").innerText(), "", "a reason is required");
      await form.getByLabel(reason).check();
      await form.locator("textarea").fill("que m3rda");
      await form.getByRole("button", { name: send }).click();
      assert.equal(await form.locator("#failed").innerText(), "", "a name is required");
      await form.getByLabel(name).fill("Ana");
      await form.getByRole("button", { name: send }).click();
      await form.locator("#failed:not(:empty)").waitFor();
      assert.match(await form.locator("#failed").innerText(), /ofensivas|offensive/);
      await form.locator("textarea").fill("<b>nota</b>");
      github.failing = true;
      const log = console.error;
      console.error = () => {};
      await form.getByRole("button", { name: send }).click();
      await form.locator("#failed").filter({ hasText: failed }).waitFor();
      console.error = log;
      assert.equal(await form.locator("textarea").inputValue(), "<b>nota</b>", "a failure must keep the comment");
      github.failing = false;
      await form.getByRole("button", { name: send }).click();
      await form.locator("#sent:not(:empty)").waitFor();
      assert.match(await form.locator("#sent").innerText(), sent);
      assert.equal(await form.locator("form").isVisible(), false);
      const issue = github.issues[0];
      assert.ok(issue.title.endsWith("(" + locale + ")"));
      for (const text of [word, key, options.join(" / "), "Chosen:   " + options[1], "<b>nota</b>", "From:     Ana"]) assert.ok(issue.body.includes(text), text);
      await form.goto("about:blank");
      await form.goto(site.href + "report/" + locale + "/");
      assert.ok(await form.locator("#missing").isVisible());
      assert.equal(await form.locator("form").isVisible(), false);
    }
    assert.equal(github.issues.length, 2);
  } finally {
    github.restore();
    await context.close();
  }
  console.log("Reports: game link, form, failure, retry and the resulting issue passed in both languages.");
}
