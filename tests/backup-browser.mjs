import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Move progress between two isolated browsers through the real download and file input. */
export async function testBackup(browser) {
  const contexts = [];
  const errors = [];
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 320, height: 720 }, acceptDownloads: true, ...options });
    contexts.push(context);
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve("dist/index.html")).href);
    return page;
  };
  const read = page => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  const status = page => page.locator(".backup-status");
  const load = async (page, buffer, name = "matiz.json") => {
    await page.locator('.backup input[type="file"]').setInputFiles({ name, mimeType: "application/json", buffer });
  };
  try {
    const phone = await open();
    await phone.locator('[data-action="daily"]').click();
    for (let i = 0; i < 4; i++) {
      await phone.locator(".choice").first().click();
      await phone.locator('[data-action="next"]').click();
    }
    await phone.locator('.unsure[data-action="home"]').click();
    await phone.locator(".hero .primary").click();
    const word = await phone.locator("h1").innerText();
    await phone.locator(".unsure").click();
    await phone.locator('[data-action="next"]').click();
    await phone.locator(".back").click();
    await phone.locator(".backup summary").click();
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    for (const button of await phone.locator(".backup button").all())
      assert.ok((await button.boundingBox()).height >= 44);
    const [download] = await Promise.all([
      phone.waitForEvent("download"),
      phone.getByRole("button", { name: "Exportar progresso", exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /^matiz-\d{4}-\d\d-\d\d\.json$/);
    assert.equal(await status(phone).innerText(), "Progresso exportado.");
    const file = await readFile(await download.path());
    const source = JSON.parse(file);
    assert.equal(Object.keys(source.saves["pt-PT"].progress).length, 5);
    assert.equal(source.days.length, 1);

    const computer = await open();
    await computer.locator(".backup summary").click();
    // Damaged files must be refused before a good one is accepted from the same panel.
    const empty = await read(computer);
    await load(computer, Buffer.from("not a backup"));
    await computer.getByText("Este ficheiro não é uma cópia do Matiz ou está danificado. O teu progresso não mudou.").waitFor();
    await load(computer, Buffer.from(JSON.stringify({ app: "matiz", format: 99 })));
    await computer.getByText("Atualiza o Matiz para importar este ficheiro.").waitFor();
    assert.deepEqual(await read(computer), empty);

    const [chooser] = await Promise.all([
      computer.waitForEvent("filechooser"),
      computer.getByRole("button", { name: "Importar progresso", exact: true }).click(),
    ]);
    await chooser.setFiles({ name: "matiz.json", mimeType: "application/json", buffer: file });
    await computer.getByText("Progresso importado.", { exact: true }).waitFor();
    const message = await status(computer).boundingBox();
    assert.ok(message.y >= 0 && message.y + message.height <= 720, "the result must be on screen after the page redraws");
    assert.equal(await computer.evaluate(() => document.activeElement.dataset.action), "import-progress");
    assert.match(await computer.locator(".daily-streak summary").getAttribute("aria-label"), /1 dia seguido/);
    assert.equal(await computer.locator('[data-action="daily"]').getAttribute("data-status"), "dailyCompleted");
    assert.equal(await computer.locator(".hero .primary").textContent(), "Continuar a ronda→");
    const imported = await read(computer);
    await load(computer, file);
    await computer.getByText("Já tinhas todo o progresso deste ficheiro.").waitFor();
    // Saving again may reorder fields, so compare the progress itself.
    const contents = saved => {
      const { progress, session, answerBest, answerRun, daily } = JSON.parse(saved["matiz.pt-PT.v1"]);
      return { keys: Object.keys(saved).sort(), progress, session, answerBest, answerRun, answers: daily.answers };
    };
    assert.deepEqual(contents(await read(computer)), contents(imported));
    await computer.reload();
    await computer.locator(".hero .primary").click();
    assert.notEqual(await computer.locator("h1").innerText(), word);
    assert.match(await computer.locator(".position").innerText(), /2/);

    // Blocked storage can still export this page's progress, but must not claim an import worked.
    const blocked = await open();
    await blocked.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("blocked"); }; });
    await blocked.locator(".backup summary").click();
    await load(blocked, file);
    await blocked.getByText("Não foi possível importar. O teu progresso não mudou.").waitFor();
    assert.deepEqual(errors, []);
    console.log("Backup: export, damaged and newer files, import, repeat import, resume and blocked storage passed.");
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
}
