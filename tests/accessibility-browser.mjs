import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";

/** Check the built site and both editions at phone width with axe's default rules. */
export async function testAccessibility(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  try {
    const page = await context.newPage();
    const failures = [];
    async function scan(screen, selector) {
      await page.locator(selector).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const { violations } = await new AxeBuilder({ page }).analyze();
      for (const { id, helpUrl, nodes } of violations) {
        for (const { target, failureSummary } of nodes) {
          failures.push(`${screen} · ${id} · ${target.join(" ")}\n${failureSummary}\n${helpUrl}`);
        }
      }
    }

    await page.goto(url);
    await scan("Homepage", "main h1");
    for (const [locale, route, skip] of [
      ["pt-PT", "jogar/", "Não sei"],
      ["en-GB", "jogar/en-GB/", "I don't know"],
    ]) {
      await page.goto(url + "editions/" + locale + "/");
      await scan(locale + " edition", "main h1");
      await page.goto(url + route);
      await scan(locale + " game", ".hero");
      await page.goto(url + "daily/" + locale + "/");
      await scan(locale + " daily", ".question h1");
      await page.getByRole("button", { name: skip, exact: true }).click();
      await scan(locale + " feedback", ".feedback");
    }
    assert.equal(failures.length, 0, failures.join("\n\n"));
    console.log("axe passed on the homepage and Portuguese and English edition, game, daily and feedback screens.");
  } finally {
    await context.close();
  }
}
