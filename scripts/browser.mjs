// What the tests that need a browser share.
import { spawn } from "node:child_process";
import { chromium, firefox, webkit } from "playwright-core";
import { root } from "./site.mjs";

/** Serves the repository, or a built folder, on a free port. Answers its address and how to stop it. */
export async function startServer(...args) {
  const child = spawn(process.execPath, [`${root}scripts/serve.mjs`, ...args], { env: { ...process.env, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  // Also when the test stops early, such as when the browser is not installed.
  process.on("exit", () => child.kill());
  const address = await new Promise((done, failed) => {
    child.stdout.on("data", (text) => {
      const found = /http:\/\/localhost:\d+/.exec(String(text));
      if (found) done(found[0]);
    });
    child.on("exit", () => failed(new Error("the server did not start")));
  });
  return { address, stop: () => child.kill() };
}

const KINDS = ["chrome", "firefox", "webkit"];

/**
 * Which browser to test in: `chrome`, `firefox` or `webkit`, from RIVLET_BROWSER or BROWSER. Many
 * systems set BROWSER to a command that opens links, so other values there count as not set.
 */
export const browserName = pickBrowser(process.env);

function pickBrowser({ RIVLET_BROWSER: ours, BROWSER: shared }) {
  if (ours && !KINDS.includes(ours)) throw new Error(`RIVLET_BROWSER must be one of ${KINDS.join(", ")}, not "${ours}"`);
  return ours || (KINDS.includes(shared) ? shared : "chrome");
}

/**
 * Starts that browser. For `chrome`, a Chromium from Playwright will also do. BROWSER_PATH says where
 * it is when it is not the one that Playwright expects.
 */
export async function launch() {
  const executablePath = process.env.BROWSER_PATH;
  const kind = { firefox, webkit }[browserName];
  if (kind) return kind.launch({ executablePath });
  return chromium.launch(executablePath ? { executablePath } : { channel: "chrome" }).catch(() => chromium.launch());
}

/** Collects what goes wrong in a page. */
export function watch(page, errors) {
  page.on("pageerror", (e) => errors.push(e.stack ?? String(e)));
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
}

/** Runs the tests whose names contain `part`, a few at a time, and sets the exit code. */
export async function runAll(tests, part = "", together = 6) {
  const wanted = Object.entries(tests).filter(([name]) => name.includes(part));
  const queue = [...wanted];
  const began = performance.now();
  const seconds = (from) => ((performance.now() - from) / 1000).toFixed(1);
  let failed = 0;
  await Promise.all(Array.from({ length: together }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next;
      const start = performance.now();
      try {
        await run();
        console.log(`ok    ${name}  (${seconds(start)} s)`);
      } catch (error) {
        failed++;
        console.log(`FAIL  ${name}\n${error.stack}\n`);
      }
    }
  }));
  console.log(`${wanted.length - failed} of ${wanted.length} passed in ${seconds(began)} s`);
  process.exitCode = failed || !wanted.length ? 1 : 0;
}
