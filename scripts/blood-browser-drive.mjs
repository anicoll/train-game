// Blood Browser drive harness: serves dist/, drives the game in Blood
// Browser over CDP via playwright-core — waits for the title screen to
// become playable, clicks Timetable, presses ArrowUp, and asserts the
// HUD lever/speed move with zero page errors. Prints a clear
// SUPPORTED / UNSUPPORTED verdict and exits non-zero unless supported.
// Usage: npm run build && npm run test:blood-browser
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

// Loopback must bypass any sandbox proxy or CDP discovery breaks.
for (const k of ["NO_PROXY", "no_proxy"]) {
  const cur = (process.env[k] || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const h of ["127.0.0.1", "localhost"]) if (!cur.includes(h)) cur.push(h);
  process.env[k] = cur.join(",");
}

const DIST = path.resolve("dist");
const BIN = path.resolve(".blood-browser/bin/blood-browser");
const CDP_PORT = 9223;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".gltf": "application/json", ".bin": "application/octet-stream", ".svg": "image/svg+xml" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(verdict, reasons) {
  console.log(`BLOOD-BROWSER: ${verdict}`);
  for (const r of reasons) console.log(`  - ${r}`);
  process.exit(1);
}
// Inside the try below, throw instead so the finally cleanup runs.
class Unsupported extends Error {
  constructor(reasons) { super("unsupported"); this.reasons = reasons; }
}

if (!fs.existsSync(BIN)) {
  fail("UNSUPPORTED", [`blood-browser binary not found at ${BIN}; run scripts/install-blood-browser.sh`]);
}
if (!fs.existsSync(path.join(DIST, "index.html"))) {
  fail("UNSUPPORTED", [`dist/ not built (missing ${path.join(DIST, "index.html")}); run npm run build first`]);
}

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch (e) {
  fail("UNSUPPORTED", [`playwright-core not installed (npm install): ${String(e).slice(0, 200)}`]);
}

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/favicon.ico") { res.writeHead(204); return res.end(); }
  if (p === "/") p = "/index.html";
  const file = path.join(DIST, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("nf"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;
const url = `http://127.0.0.1:${PORT}/?perf=off`;

const bb = spawn(BIN, ["serve", "--cdp", "--host=127.0.0.1", `--port=${CDP_PORT}`, "--window-size=1280,800", "--no-proxy-server"], { stdio: ["ignore", "pipe", "pipe"] });
bb.stderr.on("data", (d) => process.stderr.write("[bb] " + d));

const reasons = [];
const shotDir = fs.mkdtempSync(path.join(os.tmpdir(), "tg-blood-"));
const shotPath = path.join(shotDir, "blood-drive.png");
let browser = null;
try {
  let cdpReady = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) { cdpReady = true; break; }
    } catch { /* retry */ }
    await sleep(500);
  }
  if (!cdpReady) throw new Unsupported([`Blood Browser CDP did not come up on port ${CDP_PORT}`]);

  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push("pageerror: " + String(e).slice(0, 300)));
  page.on("console", (m) => { if (m.type() === "error") pageErrors.push("console: " + m.text().slice(0, 300)); });

  await page.goto(url, { timeout: 60000 }).catch((e) => reasons.push("goto: " + String(e).slice(0, 300)));

  const ready = await page.waitForFunction(
    () => !!window.__trainGame && !document.querySelector("#playTime")?.disabled,
    { timeout: 90000 },
  ).then(() => true).catch(() => false);
  if (!ready) {
    reasons.push("game did not become ready (__trainGame + enabled Play) within 90s");
    await page.screenshot({ path: shotPath }).catch(() => {});
    console.log(`screenshot: ${shotPath}`);
    if (pageErrors.length) reasons.push(`first page error: ${pageErrors[0]}`);
    throw new Unsupported(reasons);
  }

  const hudState = () => page.evaluate(() => ({
    leverBottom: document.querySelector("#powerWrap .handle")?.style.bottom || "",
    speed: document.querySelector("#speedNum")?.textContent || "",
    titleShown: document.querySelector("#titleScreen")?.classList.contains("show"),
  })).catch(() => null);

  const before = await hudState();
  await page.click("#playTime", { timeout: 30000 }).catch((e) => reasons.push("click #playTime: " + String(e).slice(0, 200)));
  await sleep(1000);
  await page.keyboard.press("ArrowUp").catch((e) => reasons.push("ArrowUp: " + String(e).slice(0, 200)));
  await sleep(300);
  await page.keyboard.press("ArrowUp").catch((e) => reasons.push("ArrowUp: " + String(e).slice(0, 200)));

  let after = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    after = await hudState();
    if (after && Number(after.speed) > 0) break;
  }
  await page.screenshot({ path: shotPath }).catch(() => {});
  console.log(`screenshot: ${shotPath}`);
  console.log(`hud before: ${JSON.stringify(before)}`);
  console.log(`hud after:  ${JSON.stringify(after)}`);

  const leverMoved = !!before && !!after && before.leverBottom !== after.leverBottom && after.leverBottom !== "";
  const speedMoved = !!after && Number(after.speed) > 0;
  if (!leverMoved) reasons.push(`lever did not move (bottom ${before?.leverBottom} -> ${after?.leverBottom})`);
  if (!speedMoved) reasons.push(`speed stayed 0 (speedNum=${after?.speed})`);
  if (after?.titleShown) reasons.push("title screen still shown after Play");
  if (pageErrors.length) reasons.push(`${pageErrors.length} page error(s); first: ${pageErrors[0]}`);

  if (reasons.length) throw new Unsupported(reasons);
  console.log("BLOOD-BROWSER: SUPPORTED");
} catch (e) {
  const all = e instanceof Unsupported ? e.reasons : [...reasons, "fatal: " + String(e).slice(0, 400)];
  console.log("BLOOD-BROWSER: UNSUPPORTED");
  for (const r of all) console.log(`  - ${r}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  bb.kill("SIGKILL");
  server.close();
}
