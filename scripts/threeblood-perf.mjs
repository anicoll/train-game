// ThreeBlood vs three.js frame-cost probe (report-only unless --strict).
//
// Serves a built dir headlessly in full Chrome with WebGPU flags,
// waits for first frames, then measures rAF frame-time median/p90
// over 8 s at 1280x800 from the start viewpoint (cab, s=0.02).
// With --baseline <dist> it runs 3 counterbalanced ABBA pairs and
// reports medians. The TS baseline also reports renderer.info
// calls/tris; ThreeBlood exposes no page-side renderer.info, so its
// side reports frame times + a screenshot only.
//
// Usage:
//   node scripts/threeblood-perf.mjs --threeblood dist-threeblood [--baseline dist] [--strict]
// Env: CHROMIUM_PATH overrides the Chrome executable (default:
// system chromium, else puppeteer-browser cache).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const STRICT = args.includes("--strict");
const TB_DIR = path.resolve(get("--threeblood") || "dist-threeblood");
const BASE_DIR = get("--baseline") ? path.resolve(get("--baseline")) : null;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

function findChrome() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const n of ["google-chrome", "chromium"]) {
    const r = spawnSync("which", [n], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  const root = path.join(os.homedir(), ".cache", "puppeteer");
  let found = null;
  const walk = (d, depth) => {
    if (depth > 7 || !fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name === "chrome" && p.includes("chrome-linux")) found = p;
    }
  };
  walk(root, 0);
  return found;
}
const exe = findChrome();
if (!exe) { console.error("threeblood-perf: no chrome found (set CHROMIUM_PATH)"); process.exit(STRICT ? 2 : 0); }

function serve(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (p === "/favicon.ico") { res.writeHead(204); res.end(); return; }
      if (p === "/") p = "/index.html";
      fs.readFile(path.join(dir, p), (err, data) => {
        if (err) { res.writeHead(404); res.end("nf"); return; }
        res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const MEASURE = `new Promise((resolve) => {
  const deltas = [];
  let last = performance.now();
  const t0 = last;
  function tick(now) {
    deltas.push(now - last);
    last = now;
    if (now - t0 < 8000) requestAnimationFrame(tick);
    else {
      deltas.sort((a, b) => a - b);
      const mid = (arr) => arr[Math.floor(arr.length / 2)];
      resolve({ frames: deltas.length, medianMs: +mid(deltas).toFixed(2), p90Ms: +deltas[Math.floor(deltas.length * 0.9)].toFixed(2) });
    }
  }
  requestAnimationFrame(tick);
})`;

async function sampleThreeblood(browser, port) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForTimeout(5000);
  const state = await page.evaluate(() => ({
    hasGpu: !!navigator.gpu,
    err: document.querySelector("p")?.textContent || "",
    canvas: !!document.querySelector("canvas"),
  }));
  const readyMs = Date.now() - t0;
  if (!state.hasGpu || state.err) {
    console.log(`threeblood: NO-WEBGPU hasGpu=${state.hasGpu} readyMs=${readyMs} err="${state.err}"`);
    await page.screenshot({ path: "/tmp/threeblood-shot.png" }).catch(() => {});
    await page.close();
    return null;
  }
  const perf = await page.evaluate(MEASURE);
  await page.screenshot({ path: "/tmp/threeblood-shot.png" });
  console.log(`threeblood: readyMs=${readyMs} frames=${perf.frames} medianMs=${perf.medianMs} p90Ms=${perf.p90Ms} fps~${(1000 / perf.medianMs).toFixed(1)} errors=${errors.length}`);
  await page.close();
  return { ...perf, errors: errors.length };
}

async function sampleBaseline(browser, port) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/?s=0.02&perf=off`);
  await page.waitForFunction(() => !!window.__trainGame, null, { timeout: 60000 });
  const readyMs = Date.now() - t0;
  await page.click("#playTime").catch(() => {});
  await page.waitForTimeout(1200);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(200);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(800);
  const perf = await page.evaluate(MEASURE);
  const info = await page.evaluate(() => {
    const i = window.__trainGame.renderer.info;
    return { calls: i.render.calls, tris: i.render.triangles };
  });
  await page.screenshot({ path: "/tmp/three-baseline-shot.png" });
  console.log(`baseline: readyMs=${readyMs} frames=${perf.frames} medianMs=${perf.medianMs} p90Ms=${perf.p90Ms} calls=${info.calls} tris=${info.tris} errors=${errors.length}`);
  await page.close();
  return { ...perf, ...info, errors: errors.length };
}

const browser = await chromium.launch({
  executablePath: exe,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server", "--enable-unsafe-webgpu", "--use-angle=vulkan", "--enable-features=Vulkan", "--enable-unsafe-swiftshader"],
});
const tb = await serve(TB_DIR);
const runs = BASE_DIR ? 3 : 1;
const base = BASE_DIR ? await serve(BASE_DIR) : null;
const tbRuns = [], baseRuns = [], tbP90Runs = [], baseP90Runs = [];
let tbErrors = 0, baseErrors = 0;
for (let i = 0; i < runs; i++) {
  const doTb = async () => {
    const b = await sampleThreeblood(browser, tb.port);
    if (b) { tbRuns.push(b.medianMs); tbP90Runs.push(b.p90Ms); tbErrors += b.errors || 0; }
  };
  const doBase = async () => {
    if (!base) return;
    const r = await sampleBaseline(browser, base.port);
    if (r) { baseRuns.push(r.medianMs); baseP90Runs.push(r.p90Ms); baseErrors += r.errors || 0; }
  };
  if (i % 2 === 0) { await doTb(); await doBase(); } else { await doBase(); await doTb(); }
}
await browser.close();
tb.server.close();
if (base) base.server.close();
const med = (a) => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null;
console.log(JSON.stringify({ threebloodMedianMs: med(tbRuns), baselineMedianMs: med(baseRuns), threebloodP90Ms: med(tbP90Runs), baselineP90Ms: med(baseP90Runs), threebloodRuns: tbRuns, baselineRuns: baseRuns, threebloodP90Runs: tbP90Runs, baselineP90Runs: baseP90Runs, threebloodErrors: tbErrors, baselineErrors: baseErrors }));
if (STRICT && (!tbRuns.length || (BASE_DIR && !baseRuns.length) || tbErrors > 0 || baseErrors > 0)) process.exit(1);
console.log("threeblood-perf: done (screenshots /tmp/threeblood-shot.png, /tmp/three-baseline-shot.png)");
