/** Run against a local server with the fixture loader: node tests/unit/ui/visual-check.mjs http://localhost:3417 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
const base = process.argv[2] ?? "http://localhost:3417", out = "results";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const bad = [], say = (ok, what) => { if (!ok) bad.push(what); };
const pages = { home: "/", karthik: "/karthik", family: "/family/demo", anand: "/anand" };
for (const width of [1366, 390]) for (const fx of ["busy", "empty", "stale", "outage", "broker-down"]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  await ctx.route(`${base}/**`, (r) => r.continue({ headers: { ...r.request().headers(), "x-anchorline-fixture": fx } }));
  const totals = new Set(), times = new Set();
  for (const [name, path] of Object.entries(pages)) {
    const p = await ctx.newPage(), id = `${fx}-${name}-${width}`;
    p.on("console", (m) => m.type() === "error" && bad.push(`${id}: console ${m.text().slice(0, 200)}`));
    p.on("pageerror", (e) => bad.push(`${id}: ${e.message.slice(0, 200)}`));
    const res = await p.goto(base + path, { waitUntil: "networkidle" });
    say(res.status() === 200, `${id}: status ${res.status()}`);
    const html = await res.text(), n = (t) => p.getByTestId(t).count();
    const overflow = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    say((await overflow()) <= 0, `${id}: overflow ${await overflow()}`);
    say((await n("stale-banner")) === (fx === "stale" || fx === "broker-down" ? 1 : 0), `${id}: stale banner`);
    say((await p.locator("button, form, input").filter({ visible: true }).count()) === 0 || process.env.DEV, `${id}: has a control`);
    if (fx === "outage") { say((await n("outage")) === 1 && !(await n("empty-state")) && !(await n("portfolio-total")) && !/\$0/.test(await p.locator("main").innerText()), `${id}: outage`); }
    else {
      times.add(await p.getByTestId("as-of").innerText());
      if (name !== "home") totals.add(await p.getByTestId("portfolio-total").innerText());
      if (name !== "karthik") say(!/-buy-\d|-sell-\d|trade-row|Fixture Family|fixture-token|karthik@/.test(html), `${id}: leaked private data`);
      if (name === "karthik") {
        const rows = await n("trade-row");
        say(fx === "empty" ? rows === 0 && (await n("empty-state")) === 1 : rows === 36 && !(await n("empty-state")), `${id}: ${rows} rows`);
        for (const t of ["trade-reason", "trade-link", "trade-result"]) say((await n(t)) === rows, `${id}: ${t}`);
        say((await p.locator('a[href^="javascript"]').count()) === 0, `${id}: script link`);
        if (fx === "busy") {
          say(await p.getByText('<script>alert("x")</script>').first().isVisible(), `${id}: headline text`);
          await p.locator("details").evaluateAll((all) => all.forEach((d) => (d.open = true)));
          say((await overflow()) <= 0, `${id}: overflow with details open`);
          await p.getByTestId("trade-row").nth(4).screenshot({ path: `${out}/trade-open-${width}.png` });
          await p.reload({ waitUntil: "networkidle" }); await p.evaluate(() => scrollTo(0, 0));
          await p.screenshot({ path: `${out}/${id}-top.png` });
        }
      }
    }
    // Contrast of every visible text node against the nearest painted background.
    const low = await p.evaluate(() => {
      const rgb = (s) => s.match(/[\d.]+/g).map(Number), lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const out = new Set();
      for (const el of document.querySelectorAll("body *")) {
        if (![...el.childNodes].some((c) => c.nodeType === 3 && c.data.trim()) || !el.checkVisibility() || el.closest("svg,script,style,nextjs-portal")) continue;
        let b = el, bg; do { bg = rgb(getComputedStyle(b).backgroundColor); b = b.parentElement; } while (b && bg[3] === 0);
        if (bg[3] === 0) bg = rgb(getComputedStyle(document.documentElement).backgroundColor);
        const [x, y] = [lum(rgb(getComputedStyle(el).color)), lum(bg)].sort((m, k) => k - m), ratio = (x + 0.05) / (y + 0.05);
        if (ratio < 4.5) out.add(`${el.className || el.tagName} ${ratio.toFixed(2)}`);
      }
      return [...out];
    });
    say(!low.length, `${id}: contrast ${low.join(", ")}`);
    await p.keyboard.press("Tab");
    say(await p.evaluate(() => document.activeElement?.className === "skip"), `${id}: first tab stop`);
    await p.evaluate(() => document.activeElement.blur());
    await p.screenshot({ path: `${out}/${id}.png`, fullPage: true });
    await p.close();
  }
  if (fx !== "outage") say(totals.size === 1 && times.size === 1, `${fx}-${width}: views disagree ${[...totals]} ${[...times]}`);
  await ctx.close();
}
const q = await browser.newPage();
const nf = await q.goto(`${base}/family/8`); say(nf.status() === 404, `unknown family: ${nf.status()}`);
await q.setViewportSize({ width: 390, height: 800 }); await q.screenshot({ path: `${out}/family-unknown-390.png` });
await q.goto(`${base}/karthik?show=held`); say((await q.getByTestId("trade-row").count()) === 4, "held filter");
await browser.close();
console.log(bad.length ? "PROBLEMS\n" + bad.join("\n") : "All visual checks passed"); process.exitCode = bad.length ? 1 : 0;
