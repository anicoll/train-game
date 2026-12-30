// Perf regression gate: loads the built game headlessly at fixed
// viewpoints (cab view, ladder frozen at tier 0 via ?perf=off) and
// checks submitted draw calls / triangles / geometries / textures
// against per-viewpoint budgets. Any console/page error also fails.
// Also guards dist/ sizes (JS raw+gzip, total) and reports (never
// fails on) per-viewpoint time-to-ready plus a CPU-throttled,
// ladder-on sample at the start viewpoint.
// Usage: npm run perf:check [-- --report-only]
// Env: PERF_SCALE multiplies all budgets (used to prove the gate bites).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";

const REPORT_ONLY = process.argv.includes("--report-only");
// --only=a,b measures just those viewpoints (for quick local checks).
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const SCALE = Number(process.env.PERF_SCALE || 1);
const DIST = path.resolve("dist");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml" };

// Budgets are measured on the shipped scene (SwiftShader, tier 0) and
// set with ~12% headroom. Raising a budget needs a matching density
// change that is itself the point of the work; never raise to pass.
const BUDGETS = {
  start:           { calls: 357, tris: 203800, geoms: 281, texs: 80 },
  oakhamApproach:  { calls: 329, tris: 190100, geoms: 321, texs: 95 },
  crossingApproach:{ calls: 380, tris: 218700, geoms: 331, texs: 96 },
  villageApproach: { calls: 347, tris: 198100, geoms: 399, texs: 109 },
  tunnelApproach:  { calls: 376, tris: 226100, geoms: 401, texs: 111 },
  tunnelInterior:  { calls: 349, tris: 206200, geoms: 324, texs: 100 },
  startChase:      { calls: 407, tris: 239800, geoms: 249, texs: 81 },
  startTrackside:  { calls: 389, tris: 202900, geoms: 297, texs: 89 },
  // Phase 2b1 branch viewpoints (report-only): budgets are
  // measured x1.12 from the 2b1 landing run, never gate failures.
  eastfield:       { calls: 239, tris: 118070, geoms: 363, texs: 100 },
  junctionEast:    { calls: 293, tris: 160474, geoms: 306, texs: 83 },
  depotSpur:       { calls: 166, tris: 101131, geoms: 256, texs: 62 },
  // Phase 3a city viewpoints (report-only): budgets = measured
  // x1.12 from the 3a landing run (147/45862/186/50, 92/27958/184/49,
  // 372/218499/322/82 before the start-view tuft trim + city gate).
  cityApproach:    { calls: 164, tris: 51365, geoms: 208, texs: 56 },
  cityCentral:     { calls: 103, tris: 31313, geoms: 206, texs: 54 },
  junctionCity:    { calls: 416, tris: 244718, geoms: 360, texs: 91 },
  // Phase 3b seaside viewpoints (report-only): budgets = measured
  // x1.12 from the 3b landing run (154/41698/276/61, 166/52726/195/42,
  // 195/117124/228/71 before the off-loop station gate trim).
  seasideApproach: { calls: 173, tris: 46702, geoms: 310, texs: 69 },
  pierHead:        { calls: 186, tris: 59053, geoms: 219, texs: 48 },
  junctionSea:     { calls: 219, tris: 131179, geoms: 256, texs: 80 },
  // Phase 3c mountain viewpoints (report-only): budgets =
  // measured x1.12 from the 3c landing run (174/54112/189/58,
  // 147/48386/188/57, 83/21132/178/38, 304/144025/248/86).
  mountainApproach:{ calls: 194, tris: 60605, geoms: 211, texs: 64 },
  tunnel2Interior: { calls: 164, tris: 54192, geoms: 210, texs: 63 },
  fallsHalt:       { calls: 92, tris: 23667, geoms: 199, texs: 42 },
  junctionMtn:     { calls: 340, tris: 161308, geoms: 277, texs: 96 },
};

// Dist size budgets (bytes, decimal kB/MB as quoted for the current
// build: ~725kB raw / ~198kB gzip JS, ~21MB total). Never raised to pass.
const DIST_LIMITS = { jsRaw: 800000, jsGzip: 220000, total: 24000000 };

const VIEWPOINTS = [
  { name: "start", frac: "0.02" },
  { name: "oakhamApproach", frac: "0.21" },
  { name: "crossingApproach", frac: "0.155" },
  { name: "villageApproach", frac: "0.625" },
  { name: "tunnelApproach", frac: "0.545" },
  { name: "tunnelInterior", frac: "0.59" },
  { name: "startChase", frac: "0.02", cam: "chase" },
  { name: "startTrackside", frac: "0.02", cam: "trackside" },
  { name: "eastfield", frac: "branch:0.30", reportOnly: true },
  { name: "junctionEast", frac: "0.34", reportOnly: true },
  { name: "depotSpur", frac: "spur:0.55", reportOnly: true },
  { name: "cityApproach", frac: "city:0.20", reportOnly: true },
  { name: "cityCentral", frac: "city:0.72", reportOnly: true },
  { name: "junctionCity", frac: "0.25", reportOnly: true },
  { name: "seasideApproach", frac: "seaside:0.18", reportOnly: true },
  { name: "pierHead", frac: "seaside:0.50", reportOnly: true },
  { name: "junctionSea", frac: "0.735", reportOnly: true },
  { name: "mountainApproach", frac: "mtn:0.14", reportOnly: true },
  { name: "tunnel2Interior", frac: "mtn:0.30", reportOnly: true },
  { name: "fallsHalt", frac: "mtn:0.76", reportOnly: true },
  { name: "junctionMtn", frac: "0.03", reportOnly: true },
].filter((v) => !ONLY || ONLY.includes(v.name));

function distSizes() {
  let jsRaw = 0, jsGzip = 0, total = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const buf = fs.readFileSync(p);
        total += buf.length;
        if (p.endsWith(".js")) { jsRaw += buf.length; jsGzip += zlib.gzipSync(buf).length; }
      }
    }
  };
  walk(DIST);
  return { jsRaw, jsGzip, total };
}

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const name of ["chromium", "google-chrome", "google-chrome-stable"]) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  const root = path.join(os.homedir(), ".cache", "puppeteer");
  const walk = (dir, depth) => {
    if (depth > 6 || !fs.existsSync(dir)) return null;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { const hit = walk(p, depth + 1); if (hit) return hit; }
      else if (e.name === "chrome-headless-shell" || e.name === "chrome") return p;
    }
    return null;
  };
  return walk(root, 0);
}

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/favicon.ico") { res.writeHead(204); res.end(); return; }
  if (p === "/") p = "/index.html";
  const file = path.join(DIST, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("nf"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;

const exe = findChromium();
if (!exe) { console.error("perf-regression: no chromium found (set CHROMIUM_PATH)"); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

// One Chromium+CDP session. A long gate run can lose its GPU/renderer
// process mid-run (every later viewpoint then fails to load in the same
// session), so the viewpoint loop relaunches on a failed load and every
// CDP call is time-bounded instead of hanging the gate forever.
let launchSeq = 0;
async function launch() {
  const DBG = 10000 + (process.pid * 8 + launchSeq) % 20000; // unique, so runs can overlap
  const profile = `/tmp/perf-regression-profile-${process.pid}-${launchSeq++}`;
  const chrome = spawn(exe, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server",
    `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`,
    "--window-size=1280,800", "--enable-unsafe-swiftshader", "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${DBG}/json`);
      targets = await res.json();
      if (targets?.[0]) break;
    } catch { /* retry */ }
    await sleep(500);
  }
  if (!targets?.[0]) { chrome.kill("SIGKILL"); throw new Error("no CDP targets"); }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.exceptionThrown") errors.push("EXC: " + msg.params.exceptionDetails?.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push("CONSOLE: " + msg.params.args.map((a) => a.value || a.description || "").join(" "));
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push("LOG: " + msg.params.entry.text + " " + (msg.params.entry.url || ""));
  });
  const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); resolve(null); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
    try { ws.send(JSON.stringify({ id, method, params })); }
    catch { clearTimeout(timer); pending.delete(id); resolve(null); }
  });
  const evalJs = async (expr, timeoutMs = 15000) => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, timeoutMs);
    return r?.result?.result?.value;
  };
  async function key(code, vk) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: code.replace("Arrow", ""), windowsVirtualKeyCode: vk });
    await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: code.replace("Arrow", ""), windowsVirtualKeyCode: vk });
  }
  async function clickSel(sel) {
    const rect = await evalJs(`(()=>{const e=document.querySelector('${sel}'); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`, 5000);
    if (!rect) return false;
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    return true;
  }
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  return {
    chrome, ws, send, evalJs, key, clickSel,
    close() { try { ws.close(); } catch {} try { chrome.kill("SIGKILL"); } catch {} },
  };
}
let cur;
try { cur = await launch(); }
catch (e) { console.error("perf-regression: no CDP targets"); process.exit(2); }
const send = (m, p, t) => cur.send(m, p, t);
const evalJs = (e2, t) => cur.evalJs(e2, t);
const key = (...a) => cur.key(...a);
const clickSel = (...a) => cur.clickSel(...a);
async function relaunch() {
  cur.close();
  cur = await launch();
}

const MEASURE = `new Promise((resolve)=>{
  const g = window.__trainGame;
  let frames = 0; const t0 = performance.now();
  function tick(){
    frames++;
    if (performance.now() - t0 < 2500) requestAnimationFrame(tick);
    else {
      const info = g.renderer.info;
      resolve({ fps: +(frames/2.5).toFixed(1), calls: info.render.calls, tris: info.render.triangles, geoms: info.memory.geometries, texs: info.memory.textures, programs: info.programs?.length });
    }
  }
  requestAnimationFrame(tick);
})`;

const rows = [];
let failed = false;
{
  const sz = distSizes();
  const breaches = [];
  if (sz.jsRaw > DIST_LIMITS.jsRaw) breaches.push(`jsRaw ${sz.jsRaw} > ${DIST_LIMITS.jsRaw}`);
  if (sz.jsGzip > DIST_LIMITS.jsGzip) breaches.push(`jsGzip ${sz.jsGzip} > ${DIST_LIMITS.jsGzip}`);
  if (sz.total > DIST_LIMITS.total) breaches.push(`distTotal ${sz.total} > ${DIST_LIMITS.total}`);
  if (breaches.length && !REPORT_ONLY) failed = true;
  console.log(`dist sizes: jsRaw=${sz.jsRaw} jsGzip=${sz.jsGzip} total=${sz.total} (limits ${DIST_LIMITS.jsRaw}/${DIST_LIMITS.jsGzip}/${DIST_LIMITS.total}) loadavg=${os.loadavg().map((x) => x.toFixed(2)).join(",")}${breaches.length ? "  << " + breaches.join("; ") : ""}`);
}
for (const vp of VIEWPOINTS) {
  const errBefore = errors.length;
  const camQ = vp.cam ? `&cam=${vp.cam}` : "";
  let ready = false;
  let readyMs = null;
  for (let attempt = 0; attempt < 2 && !ready; attempt++) {
    if (attempt > 0) await relaunch();
    const navT0 = Date.now();
    await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/?s=${vp.frac}&perf=off${camQ}` });
    while (Date.now() - navT0 < 30000) {
      const v = await evalJs(`!!window.__trainGame`, 3000);
      if (v) { ready = true; readyMs = Date.now() - navT0; break; }
      await sleep(100);
    }
  }
  if (!ready) {
    console.log(`FAIL ${vp.name}: game did not load`);
    failed = true;
    continue;
  }
  await sleep(3000);
  await clickSel("#playTime");
  await sleep(1500);
  for (let i = 0; i < 2; i++) { await key("ArrowUp", 38); await sleep(200); }
  await sleep(1000);
  const perf = await evalJs(MEASURE, 60000);
  const budget = BUDGETS[vp.name];
  const breaches = [];
  if (perf) {
    for (const k of ["calls", "tris", "geoms", "texs"]) {
      const limit = Math.floor(budget[k] * SCALE);
      if (perf[k] > limit) breaches.push(`${k} ${perf[k]} > ${limit}`);
    }
  } else {
    breaches.push("no perf sample");
  }
  const newErrors = errors.slice(errBefore);
  if (newErrors.length) breaches.push(`errors: ${newErrors[0]}`);
  const ok = breaches.length === 0;
  if (!ok && !REPORT_ONLY && !vp.reportOnly) failed = true;
  rows.push({ name: vp.name, frac: vp.frac, perf, budget: REPORT_ONLY ? null : budget, breaches, readyMs });
  console.log(`${ok || REPORT_ONLY ? "OK  " : "FAIL"} ${vp.name.padEnd(18)} calls=${perf?.calls} tris=${perf?.tris} geoms=${perf?.geoms} texs=${perf?.texs} programs=${perf?.programs} fps=${perf?.fps} readyMs=${readyMs}${breaches.length ? "  << " + breaches.join("; ") : ""}`);
}

// Report-only ladder sample: start viewpoint, CPU throttled 4x, ladder ON
// (no ?perf=off, so the adaptive tiers can engage). Never fails the gate.
if (!ONLY) {
  const errBefore = errors.length;
  await send("Emulation.enable");
  await send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const navT0 = Date.now();
  await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/?s=0.02&fps=1` });
  let readyMs = null;
  while (Date.now() - navT0 < 120000) {
    const v = await evalJs(`!!window.__trainGame`, 3000);
    if (v) { readyMs = Date.now() - navT0; break; }
    await sleep(100);
  }
  if (readyMs === null) {
    await relaunch();
    await send("Emulation.enable");
    await send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const navT2 = Date.now();
    await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/?s=0.02&fps=1` });
    while (Date.now() - navT2 < 120000) {
      const v = await evalJs(`!!window.__trainGame`, 3000);
      if (v) { readyMs = Date.now() - navT2; break; }
      await sleep(100);
    }
  }
  if (readyMs !== null) {
    await sleep(3000);
    await clickSel("#playTime");
    await sleep(1500);
    for (let i = 0; i < 2; i++) { await key("ArrowUp", 38); await sleep(200); }
    await sleep(12000);
    const perf = await evalJs(MEASURE, 60000);
    const tierTxt = await evalJs(`document.querySelector("#fpsHud")?.textContent?.split("\\n")[0] || ""`);
    console.log(`LADDER (report-only, CPU 4x, ladder on) start: readyMs=${readyMs} calls=${perf?.calls} tris=${perf?.tris} geoms=${perf?.geoms} texs=${perf?.texs} fps=${perf?.fps} hud="${tierTxt}"`);
  } else {
    console.log("LADDER (report-only, CPU 4x, ladder on) start: game did not become ready within 120s");
  }
  const newErrors = errors.slice(errBefore);
  if (newErrors.length) console.log(`LADDER errors (report-only): ${newErrors[0]}`);
  await send("Emulation.setCPUThrottlingRate", { rate: 0 });
}

cur.close();
server.close();
if (REPORT_ONLY) { console.log("report-only: budgets not enforced"); process.exit(0); }
console.log(failed ? "perf-regression: FAILED" : "perf-regression: all viewpoints within budget");
process.exit(failed ? 1 : 0);
