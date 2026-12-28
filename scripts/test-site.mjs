// Builds the static site and opens it as a visitor would, both at the top of a host and in a folder.
// Usage: bun scripts/test-site.mjs [part of a test's name]   (RIVLET_BROWSER=firefox or webkit)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { browserName, launch, runAll, startServer, watch } from "./browser.mjs";
import { root } from "./site.mjs";

const dir = `${root}target/site-test-${browserName}`;
rmSync(dir, { recursive: true, force: true });
for (const to of ["top", "top/some/folder"]) execFileSync("bun", [`${root}scripts/build-site.mjs`, `${dir}/${to}`]);
const server = await startServer(`${dir}/top`);
const browser = await launch();

async function open(path, options) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options })).newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  watch(page, errors);
  const asked = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto(server.address + path);
  return {
    page,
    until: (test, arg) => page.waitForFunction(test, arg, { timeout: 5000 }),
    async close(base) {
      assert.deepEqual(errors, [], "no errors in the console, and nothing missing");
      assert.deepEqual(asked.filter((url) => !url.startsWith(server.address + base) && !/^(data|blob):/.test(url)), [], "only its own files");
      await page.context().close();
    },
  };
}

const tests = {};
for (const base of ["/", "/some/folder/"]) {
  tests[`the demo at ${base}`] = async () => {
    const { page, until, close } = await open(base);
    await until(() => document.querySelectorAll("#sizes tr").length === 4);
    const live = (name, state) => until(([n, s]) => document.querySelector(`rivlet-player[src*="${n}"]`).info.state === s, [name, state]);
    assert.equal(await page.locator("rivlet-player").count(), 8);
    await page.locator(".card").first().hover();
    await live("compass", "hover");
    for (const [name, state] of [["paper-plane", "launch"], ["bell", "strike"], ["bookmark", "save"], ["spark", "turbo"]]) {
      await page.locator(`#${name} .button`).first().click();
      await live(name, state);
    }
    // The drawing and its button turn the same input on and off, and the button always shows it.
    for (const [name, on, off] of [["bookmark", "saved-hover", "idle"], ["theme-orb", "night-hover", "day"], ["vinyl", "playing", "stopped"]]) {
      const button = page.locator(`#${name} [data-toggle]`);
      const pressed = (wanted) => until(([n, w]) => document.querySelector(`#${n} [data-toggle]`).getAttribute("aria-pressed") === w, [name, wanted]);
      if (name === "bookmark") await page.locator(`#${name} rivlet-player`).hover();
      else await page.locator(`#${name} rivlet-player`).click();
      await live(name, on);
      await pressed("true");
      await button.click();
      await pressed("false");
      // The card around the bookmark counts too. The others must stay in view, or they rest.
      if (name === "bookmark") await page.locator(".intro h1").hover();
      await live(name, off);
    }
    await page.locator("#rocket rivlet-player").scrollIntoViewIfNeeded();
    await live("rocket", "orbit");
    await page.locator("#rocket rivlet-player").click();
    await live("rocket", "boost");
    await page.locator("#replay").click();
    await live("rocket", "hidden");
    await live("rocket", "enter");
    assert.deepEqual(await page.locator('a[href*="?open="]').evaluateAll((all) => all.map((a) => new URL(a.href).searchParams.get("open")).sort()),
      ["bell", "bookmark", "compass", "paper-plane", "rocket", "spark", "theme-orb", "vinyl"]);
    await page.locator(".card a").first().click();
    await until(() => document.querySelector("#title")?.value === "Compass");
    await close(base);
  };

  tests[`the Studio at ${base}studio/`] = async () => {
    const { page, until, close } = await open(`${base}editor/?open=spark`);
    await until(() => location.pathname.endsWith("/studio/") && document.querySelector("#title")?.value === "Spark");
    await page.click("#mode >> text=Preview");
    await page.hover("#viewport");
    await until(() => document.querySelector("#live-state").textContent === "hovered");
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#copy-code").then(() => page.click("#tab-standalone")).then(() => page.click('[data-download="html"]')),
    ]);
    assert.equal(file.suggestedFilename(), "spark.html");
    await page.click("[data-close] >> visible=true");
    await page.click("text=Demo");
    await until(() => document.querySelectorAll("rivlet-player").length === 8);
    await close(base);
  };
}

tests["the demo fits a phone"] = async () => {
  const { page, until, close } = await open("/", { viewport: { width: 390, height: 844 } });
  await until(() => document.querySelectorAll("#sizes tr").length === 4);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, "nothing sticks out");
  await close("/");
};

tests["a file in a tab has an icon"] = async () => {
  for (const path of ["/animations/compass.rivlet.json", "/favicon.ico", "/studio/manifest.webmanifest"]) assert.equal((await fetch(server.address + path)).status, 200, path);
  for (const path of ["/nothing.json", "/../package.json", "/%2e%2e/%2e%2e/package.json"]) assert.equal((await fetch(server.address + path)).status, 404, path);
};

try {
  await runAll(tests, process.argv[2]);
} finally {
  await browser.close();
  server.stop();
}
