// Builds the example viewer and checks it in a real browser: axe at WCAG 2.2 AAA
// (plus best practices) for every view, in light and dark, at desktop and phone
// width; no script errors; no sideways scrolling; and the interactions that matter.
// Needs Chrome or Chromium: set CHROME_PATH, or it tries the usual install paths.
// Usage: node test/viewer-a11y.mjs [--screenshots <dir>]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { ROOT, tmp } from "./helpers.mjs";

const shotsAt = process.argv.indexOf("--screenshots");
const shots = shotsAt > -1 ? path.resolve(process.argv[shotsAt + 1]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

const out = tmp();
execFileSync(process.execPath, [path.join(ROOT, "skills/code-graph/scripts/cli.mjs"), "build",
  "--config", path.join(ROOT, "examples/notes-app/code-graph.config.json"), "--out", out], { stdio: "ignore" });
const url = "file://" + path.join(out, "code-graph.html");

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && fs.existsSync(p));
if (!chrome) { console.error("No Chrome found; set CHROME_PATH."); process.exit(2); }
const axe = fs.readFileSync(path.join(ROOT, "node_modules/axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag2aaa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

const failures = [];
const fail = (where, msg) => failures.push(`${where}: ${msg}`);
const browser = await chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });

const CONTEXTS = [
  ["desktop-light", { width: 1440, height: 1000 }, "light"],
  ["desktop-dark", { width: 1440, height: 1000 }, "dark"],
  ["phone-light", { width: 390, height: 844 }, "light"],
  ["phone-dark", { width: 390, height: 844 }, "dark"],
];
const VIEWS = [
  ["map", "", async (p) => p.click('button.node[data-id="src/features/sharing/links.ts"]')],
  ["soc2", "#soc2", async (p) => p.click('button.critbtn[data-crit="CC6.1"]')],
  ["risks", "#risks", async (p) => p.click("#cg-risks button[data-file]")],
];

for (const [name, viewport, scheme] of CONTEXTS) {
  for (const [view, hash, act] of VIEWS) {
    const where = `${name} ${view}`;
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url + hash);
    await page.waitForTimeout(300);
    await act(page);
    await page.waitForTimeout(300);
    await page.addScriptTag({ content: axe });
    const violations = await page.evaluate(async (tags) =>
      (await window.axe.run(document, { runOnly: { type: "tag", values: tags } })).violations
        .map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(" ")}`), TAGS);
    for (const v of violations) fail(where, v);
    for (const e of errors) fail(where, `script error: ${e}`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) fail(where, "scrolls sideways");
    if (shots) await page.screenshot({ path: path.join(shots, `${name}-${view}.png`), fullPage: false });
    await page.close();
  }
}

// Interactions, once, on desktop.
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.goto(url);
await page.waitForTimeout(300);
const tipHidden = () => page.evaluate(() => document.getElementById("cg-tip").hidden);
await page.hover('button.node[data-id="src/lib/db.ts"]');
await page.waitForTimeout(200);
if (!(await tipHidden())) fail("tooltip", "appeared before the delay");
await page.waitForTimeout(700);
if (await tipHidden()) fail("tooltip", "didn't appear after hovering");
await page.keyboard.press("Escape");
if (!(await tipHidden())) fail("tooltip", "Escape didn't close it");
await page.focus('button.node[data-id="src/lib/log.ts"]');
await page.waitForTimeout(900);
if (await tipHidden()) fail("tooltip", "didn't appear on keyboard focus");

const testsLane = () => page.evaluate(() => !document.querySelector('.lane[data-layer="3"]').hidden);
if (await testsLane()) fail("tests lane", "shown before it was switched on");
await page.click('#cg-lanechips .btn[data-layer="3"]');
if (!(await testsLane())) fail("tests lane", "didn't appear when switched on");

await page.click('button.node[data-id="src/features/sharing/links.ts"]');
const panel = await page.evaluate(() => document.getElementById("cg-panel").innerText);
for (const want of ["Makes and checks the share links", "Deliberate exceptions", "in the code"])
  if (!panel.includes(want)) fail("panel", `missing "${want}"`);

await page.click('#cg-views .btn[data-view="risks"]');
const order = await page.evaluate(() => [...document.querySelectorAll("#cg-risks .risklist > li .tag")].map((t) => t.textContent));
const rank = { High: 3, Medium: 2, Low: 1 };
if (order.join() !== [...order].sort((a, b) => (rank[b] ?? 0) - (rank[a] ?? 0)).join()) fail("risks view", `not ordered by severity: ${order}`);
if (!(await page.evaluate(() => location.hash === "#risks"))) fail("risks view", "address doesn't end in #risks");

// On a phone, closing a file opened from the Risks list returns to that list item.
const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
await phone.goto(url + "#risks");
await phone.waitForTimeout(300);
await phone.click("#cg-risks button[data-file]");
const backLabel = await phone.evaluate(() => document.querySelector("#cg-panel .back").textContent);
if (backLabel !== "Back to the list") fail("risks view", `panel's back button reads "${backLabel}"`);
await phone.click("#cg-panel .back");
if (!(await phone.evaluate(() => document.activeElement?.closest("#cg-risks"))))
  fail("risks view", "focus didn't return to the list");
await phone.close();

await page.goto(url.replace(/$/, "?lang=es#soc2"));
await page.waitForTimeout(300);
const es = await page.evaluate(() => document.querySelector("#cg-views .btn").textContent);
if (es !== "Arquitectura") fail("localization", `Spanish view switch reads "${es}"`);

await browser.close();
if (failures.length) {
  console.error(failures.join("\n"));
  console.error(`\n${failures.length} failure(s).`);
  process.exit(1);
}
console.log(`Viewer: ${CONTEXTS.length * VIEWS.length} view checks at WCAG AAA, interactions and localization pass.`);
