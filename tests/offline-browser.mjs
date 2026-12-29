import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { serveSite } from "./site-server.mjs";

/** Prove the site installs, opens without its server and never keeps an outdated game. */
export async function testOffline(browser) {
  let respond = async (rel, data) => ({ data });
  const start = port => serveSite({ port, respond: (...args) => respond(...args) });
  let server = await start();
  const { port, url } = server;
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const errors = [];
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on("pageerror", error => errors.push(error.message));

    for (const [info, route, lang] of [["editions/pt-PT/", "jogar/", "pt-PT"], ["editions/en-GB/", "jogar/en-GB/", "en-GB"]]) {
      await page.goto(url + info);
      const link = await page.locator('link[rel="manifest"]').evaluate(el => el.href);
      const manifest = await (await page.request.get(link)).json();
      const at = value => new URL(value, link).href;
      assert.equal(manifest.lang, lang);
      assert.equal(manifest.short_name, "Matiz");
      assert.equal(at(manifest.start_url), url + route);
      assert.equal(at(manifest.scope), url);
      for (const icon of manifest.icons) {
        const png = PNG.sync.read(await (await page.request.get(at(icon.src))).body());
        assert.equal(png.width + "x" + png.height, icon.sizes);
      }
    }
    const touch = await page.locator('link[rel="apple-touch-icon"]').evaluate(el => el.href);
    assert.equal(PNG.sync.read(await (await page.request.get(touch)).body()).width, 180);

    // Start on a daily page: the game itself has never been opened when the connection goes.
    await page.goto(url + "daily/pt-PT/");
    const word = await page.locator(".question h1").innerText();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise(resolve => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    });
    const cdp = await context.newCDPSession(page);
    assert.deepEqual((await cdp.send("Page.getInstallabilityErrors")).installabilityErrors
      .filter(({ errorId }) => errorId !== "in-incognito"), []);
    await page.locator(".unsure").click();

    // The browser's own ten-minute cache would hide whether the saved game is used at all.
    await cdp.send("Network.enable");
    const forget = () => cdp.send("Network.clearBrowserCache");

    await server.close();
    await assert.rejects(page.request.get(url));
    await forget();
    await page.goto(url + "daily/pt-PT/");
    assert.equal(page.url(), url + "jogar/");
    assert.equal(await page.locator(".feedback h1").innerText(), word);
    await page.getByRole("button", { name: "Início", exact: true }).click();
    await page.getByRole("combobox").selectOption({ label: "British English" });
    await page.waitForURL(url + "jogar/en-GB/");
    await page.getByRole("button", { name: "Free practice", exact: true }).click();
    assert.equal(await page.locator(".choice").count(), 4);
    await page.goto(url + "jogar/?mode=survival");
    assert.ok(await page.locator(".survival-rules, .summary").first().isVisible());

    // Failing and very slow servers fall back to the saved game too.
    const asked = [];
    respond = async rel => {
      asked.push(rel);
      return { status: 503, data: "Down" };
    };
    server = await start(port);
    await forget();
    await page.goto(url + "jogar/en-GB/");
    assert.equal(await page.locator(".choice").count(), 4);
    assert.ok(asked.includes("jogar/en-GB/index.html"));
    respond = async (rel, data) => {
      if (rel.endsWith("index.html")) await new Promise(resolve => setTimeout(resolve, 8000));
      return { data };
    };
    await forget();
    await page.addInitScript(() => {
      // Playwright cannot see worker requests finish, so watch the saved copy being replaced.
      const saved = async () => (await (await caches.open("matiz-game")).match("/matiz/jogar/")).headers.get("date");
      saved().then(async before => {
        while (await saved() === before) await new Promise(resolve => setTimeout(resolve, 200));
        window.lateCopySaved = true;
      });
    });
    const started = Date.now();
    await page.goto(url + "jogar/");
    await page.locator(".hero, .question, .summary").first().waitFor();
    const waited = Date.now() - started;
    assert.ok(waited >= 2900 && waited < 6000, "a slow connection must open the saved game, not wait or skip the network: " + waited);

    // A new version is saved for both languages, even inside the browser's ten-minute cache.
    // Let the slow answer finish first, or its older page would be the last one saved.
    await page.waitForFunction(() => window.lateCopySaved);
    const publish = title => async (rel, data) => ({ data: rel.endsWith("index.html") ? data.toString().replace(/<title>[^<]*/, "<title>" + title)
      : rel === "sw.js" ? data + "\n// " + title : data });
    respond = publish("New version");
    const updated = await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
      const cache = await caches.open("matiz-game");
      const isNew = async path => (await (await cache.match(path)).text()).includes("<title>New version");
      for (let tries = 0; tries < 50; tries++) {
        if (await isNew("/matiz/jogar/") && await isNew("/matiz/jogar/en-GB/")) return true;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    });
    assert.ok(updated, "publishing must replace both saved languages");
    await server.close();
    await forget();
    for (const route of ["jogar/", "jogar/en-GB/"]) {
      await page.goto(url + route);
      assert.equal(await page.title(), "New version");
    }
    assert.deepEqual(await page.evaluate(() => caches.keys()), ["matiz-game"]);
    assert.deepEqual(errors, []);
    console.log("Offline: manifests, icons, installability, both languages, outages, slow networks and updates passed.");
  } finally {
    await context.close();
    await server.close().catch(() => {});
  }
}
