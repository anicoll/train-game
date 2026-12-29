// Headless-Chromium CDP probe for the Blood-only spike (adapted from /tmp/train-probe/probe.mjs).
// Usage: node probe.mjs   (serves this directory on :4782, drives system chromium via CDP :9224)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".png": "image/png" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  const file = path.join(HERE, p);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("nf"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
await new Promise((r) => server.listen(4782, "127.0.0.1", r));

const PROFILE = "/tmp/blood-train-probe/profile";
fs.mkdirSync(PROFILE, { recursive: true });
const chrome = spawn("chromium", [
  "--headless=new", "--no-sandbox", "--disable-dev-shm-usage",
  "--remote-debugging-port=9224", `--user-data-dir=${PROFILE}`, "--window-size=1100,900",
  "--enable-unsafe-swiftshader", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets = null;
for (let i = 0; i < 40; i++) {
  try {
    const res = await fetch("http://127.0.0.1:9224/json");
    targets = await res.json();
    if (targets && targets[0]) break;
  } catch { /* retry */ }
  await sleep(500);
}
if (!targets) { console.log(JSON.stringify({ error: "no cdp targets" })); process.exit(1); }

const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 1;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown") errors.push("EXC: " + msg.params.exceptionDetails?.text + " " + (msg.params.exceptionDetails?.exception?.description || ""));
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") errors.push("CONSOLE: " + msg.params.args.map((a) => a.value || a.description || "").join(" "));
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push("LOG: " + msg.params.entry.text);
});
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve) => { pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  return r.result?.result?.value;
}
async function shot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  const b64 = r.result?.data;
  if (b64) fs.writeFileSync(path.join(HERE, name), Buffer.from(b64, "base64"));
  return !!b64;
}
async function keyDownUp(code, text, vk) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", code, key: text || code, text: text || "", windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code, key: text || code, windowsVirtualKeyCode: vk });
}
async function clickAt(x, y) {
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(120);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function buttons() {
  return evalJs(`[...document.querySelectorAll('#access button')].map(b => b.getAttribute('aria-label') || b.textContent)`);
}
async function clickButtonByLabel(substr) {
  const rect = await evalJs(`(()=>{const b=[...document.querySelectorAll('#access button')].find(x=>(x.getAttribute('aria-label')||'').includes('${substr}')); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2, label:b.getAttribute('aria-label')};})()`);
  if (!rect) return null;
  await clickAt(rect.x, rect.y);
  return rect.label;
}

await send("Page.enable");
await send("Runtime.enable");
await send("Log.enable");
await send("Page.navigate", { url: "http://127.0.0.1:4782/" });
await send("Page.bringToFront");
await sleep(6000);
const out = {};
out.status = await evalJs("document.querySelector('#status')?.textContent");
out.renderer = await evalJs("document.querySelector('#renderer')?.textContent");
out.counter1 = await evalJs("document.querySelector('#counter')?.textContent");
out.stats1 = await evalJs("document.querySelector('#stats')?.textContent");
out.errorEl = await evalJs("document.querySelector('#error')?.textContent");
out.buttons1 = await buttons();
await shot("shot-load.png");
await sleep(2000);
out.counter2 = await evalJs("document.querySelector('#counter')?.textContent");
// Click the scene canvas so the surface owns keyboard focus, then lever up with W x8.
// NOTE: headless Chromium flips visibilityState to "hidden" after ~5s, which pauses
// requestAnimationFrame (observed; counter freezes). Each CDP key still steps the app
// once with wall-clock dt (clamped 0.1s in Blood), so extra H presses below act as
// step triggers to accumulate driving time for the screenshot.
const surf = await evalJs(`(()=>{const e=document.querySelector('#surface'); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+80};})()`);
await clickAt(surf.x, surf.y);
await sleep(300);
for (let i = 0; i < 8; i++) { await keyDownUp("KeyW", "w", 87); await sleep(200); }
for (let i = 0; i < 30; i++) { await keyDownUp("KeyH", "h", 72); await sleep(150); }
await sleep(500);
out.buttonsAfterW = await buttons();
out.counter3 = await evalJs("document.querySelector('#counter')?.textContent");
await shot("shot-browser.png");
// Pointer path: tap the Lever - button.
out.clickedLeverMinus = await clickButtonByLabel("Lever -");
await sleep(1500);
out.buttonsAfterClick = await buttons();
// Arrow-key focus navigation + Enter activation attempt.
await keyDownUp("ArrowDown", "ArrowDown", 40);
await sleep(400);
out.focusAfterArrow = await evalJs("document.activeElement?.getAttribute?.('aria-label') || document.activeElement?.tagName");
await keyDownUp("Enter", "Enter", 13);
await sleep(1200);
out.buttonsAfterEnter = await buttons();
await keyDownUp("KeyH", "h", 72);
await sleep(250);
out.buttonsAfterHorn = await buttons();
await keyDownUp("KeyL", "l", 76);
await sleep(600);
out.buttonsAfterLights = await buttons();
await keyDownUp("KeyD", "d", 68);
await sleep(600);
out.buttonsAfterDoorsWhileMoving = await buttons();
out.errors = errors.slice(0, 10);
console.log(JSON.stringify(out, null, 1));
ws.close();
chrome.kill("SIGKILL");
server.close();
process.exit(0);
