// HUD layout gate: loads the built game in headless Chromium
// (SwiftShader) and checks HUD geometry at 1920x1080.
// Loads at a small viewport, then freezes the game loop (rAF wrapper
// via addInitScript, canvas hidden) so measuring is pure DOM layout.
// Usage: npm run build && node scripts/check-hud.mjs [--report-only] [--shots <dir>]
// Env: CHROMIUM overrides the browser executable (default /usr/bin/chromium).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const REPORT_ONLY = process.argv.includes("--report-only");
let shotsDir = null;
for (let i = 0; i < process.argv.length; i++) {
  if (process.argv[i] === "--shots") shotsDir = process.argv[i + 1] || null;
  if (process.argv[i].startsWith("--shots=")) shotsDir = process.argv[i].slice("--shots=".length);
}
const DIST = path.resolve("dist");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml" };
const VIEWPORTS = [[1920, 1080]];
const LOAD_VP = [400, 300];
const TASKS = [
  { name: "free-eastfield", query: "s=0.32", play: "#playFree" },
  { name: "free-mountain", query: "s=0.10", play: "#playFree" },
  { name: "free-seaside", query: "s=0.86", play: "#playFree" },
  { name: "free-city", query: "s=0.27", play: "#playFree" },
  { name: "free-depot", query: "s=spur:0.55", play: "#playFree" },
  { name: "timetable", query: "s=0.02", play: "#playTime", overlays: true },
];
const TRANSIENTS = ["toast", "arrive", "coach", "banner", "job"];

const grouped = new Map();
function fail(scenario, vp, rule, details) {
  const core = details.replace(/^\[[a-z]+\] /, "");
  const key = `${vp}|${rule}|${core}`;
  let g = grouped.get(key);
  if (!g) { g = { vp, rule, details: core, scenarios: [] }; grouped.set(key, g); }
  if (!g.scenarios.includes(scenario)) g.scenarios.push(scenario);
}
function warn(scenario, details) {
  console.log(`WARN ${scenario} all ${details}`);
}

function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    if (p === "/") p = "/index.html";
    const file = path.join(DIST, p);
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end("nf"); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

// --- in-page collectors (serialized into the page; no closures) ---
const MEASURE_FN = (arg) => {
  const collect = () => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
  };
  const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const label = (el) => {
    if (el.id) return "#" + el.id;
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : "";
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return el.tagName.toLowerCase() + cls + (txt ? ` "${txt}"` : "");
  };
  const singles = ["#stationCard", "#coach", "#toast", "#speedo", "#routePanel", "#liveryPanel", "#jobPanel", "#minimap", "#junctionBanner"];
  const roots = [];
  const present = {};
  for (const sel of singles) {
    const el = document.querySelector(sel);
    present[sel] = !!el;
    if (el) roots.push({ sel, el });
  }
  const groups = [["#topRight > *", "#topRight>*"], [".leverWrap", ".leverWrap"], [".verb", ".verb"]];
  for (const [q, name] of groups) {
    const els = document.querySelectorAll(q);
    present[name] = els.length > 0;
    els.forEach((el) => roots.push({ sel: name, el }));
  }
  const visRoots = roots.filter((x) => vis(x.el));
  const elements = visRoots.map((x, i) => ({
    uid: i, sel: x.sel, label: x.sel === "#topRight>*" ? `#topRight>${label(x.el)}` : label(x.el), rect: rect(x.el),
    sw: x.el.scrollWidth || 0, sh: x.el.scrollHeight || 0, cw: x.el.clientWidth || 0, ch: x.el.clientHeight || 0,
  }));
  const contains = visRoots.map((x, i) => visRoots.map((y, j) => (i !== j && x.el.contains(y.el) ? j : -1)).filter((v) => v >= 0));
  const buttons = [];
  document.querySelectorAll("button").forEach((el) => {
    if (el.disabled || !vis(el)) return;
    if (!roots.some((x) => x.el === el || x.el.contains(el))) return;
    const r = rect(el);
    const cx = (r.l + r.r) / 2, cy = (r.t + r.b) / 2;
    const inView = cx >= 0 && cy >= 0 && cx <= vw && cy <= vh;
    let hit = false;
    if (inView) { const top = document.elementFromPoint(cx, cy); hit = !!top && (top === el || el.contains(top)); }
    buttons.push({ label: label(el), rect: r, hit, inView, sw: el.scrollWidth || 0, sh: el.scrollHeight || 0, cw: el.clientWidth || 0, ch: el.clientHeight || 0 });
  });
  const svg = document.querySelector("#mapSvg");
  const labels = [...document.querySelectorAll("#mapSvg .mapLabel")]
    .map((el) => ({ text: el.textContent || "", rect: rect(el) }))
    .filter((x) => x.rect.w > 0 && x.rect.h > 0);
  const centreVisible = ["#toast", "#coach", "#junctionBanner", "#jobPanel"].filter((sel) => vis(document.querySelector(sel)));
  let world = [];
  try {
    const g = window.__trainGame;
    if (g && g.route && g.camera) {
      const V = g.camera.position.constructor;
      const v = new V();
      world = g.route.stations.map((st) => {
        g.route.posAt({ edge: st.at.edge, s: st.at.s, dir: 1 }, v);
        return { name: st.name, short: st.name === "Sunnybrook" ? "Sunny" : st.name, x: v.x, z: v.z };
      });
    }
  } catch { world = []; }
  return { vw, vh, elements, contains, buttons, labels, svgRect: svg ? rect(svg) : null, present, centreVisible, world };
  };
  const force = ([mode, freeMode]) => {
    const hideTransients = () => {
      const t = document.querySelector("#toast"); if (t) t.classList.remove("show", "arrive");
      const c = document.querySelector("#coach"); if (c) { c.classList.remove("show"); c.innerHTML = ""; }
      const b = document.querySelector("#junctionBanner"); if (b) b.classList.remove("show");
      const j = document.querySelector("#jobPanel"); if (j) j.style.display = "none";
    };
    hideTransients();
    if (freeMode) {
      const rp = document.querySelector("#routePanel");
      if (rp && getComputedStyle(rp).display === "none") {
        const title = rp.querySelector("#routeTitle"); if (title) title.textContent = "City junction";
        const dv = rp.querySelector("#btnRouteDiverge"); if (dv) dv.textContent = "◀ Eastfield";
        const th = rp.querySelector("#btnRouteThrough"); if (th) th.textContent = "City Central ▶";
        rp.style.display = "";
      }
    }
    if (mode === "toast") {
      const t = document.querySelector("#toast");
      if (t) { t.textContent = "Free roam! Visit any station you like."; t.classList.add("show"); }
    } else if (mode === "arrive") {
      // The tallest arrival card hud.arrive() can draw: a four-line note.
      const t = document.querySelector("#toast");
      const star = document.querySelector(".starIc").innerHTML;
      if (t) {
        t.innerHTML = '<div class="arrTitle">Perfect stop!</div><div class="arrStars">'
          + ["Stopped", "Gentle", "Horn or lights"].map((l) => `<span class="on" style="animation:none">${star}<i>${l}</i></span>`).join("")
          + '</div><div class="arrNote">7 passengers are hopping aboard!<br>Ease off the brake for a gentle star!<br>Delivered: milk crates!<br>New stamp: City Central! (3/8)</div>';
        t.classList.add("show", "arrive");
      }
    } else if (mode === "coach") {
      const c = document.querySelector("#coach");
      if (c) { c.innerHTML = '<span class="dot"></span><span>Crossing ahead — sound the HORN!</span>'; c.classList.add("show"); }
    } else if (mode === "banner") {
      const b = document.querySelector("#junctionBanner");
      if (b) { b.textContent = "Junction ahead — City Central set ◀ ▶ to change"; b.classList.add("show"); }
    } else if (mode === "job") {
      const j = document.querySelector("#jobPanel");
      if (j) {
        const t = j.querySelector("#jobText");
        if (t) t.textContent = "milk crates for Eastfield — accept this job?";
        j.style.display = "";
      }
    }
  };
  const out = { baseline: collect() };
  for (const m of ["toast", "arrive", "coach", "banner", "job"]) { force([m, arg.free]); out[m] = collect(); }
  force(["__none__", arg.free]);
  return out;
};

const OVERLAY_FN = (sel) => {
  const ov = document.querySelector(sel);
  const out = { shown: false };
  if (!ov) return out;
  const vis = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
  };
  const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const label = (el) => {
    if (el.id) return "#" + el.id;
    const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).join(".") : "";
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return el.tagName.toLowerCase() + cls + (txt ? ` "${txt}"` : "");
  };
  if (!vis(ov)) return out;
  out.shown = true;
  const card = ov.querySelector(".card");
  out.cardRect = card ? rect(card) : null;
  let u = null;
  [...ov.children].forEach((ch) => {
    const r = rect(ch);
    if (r.w === 0 && r.h === 0) return;
    u = u ? { l: Math.min(u.l, r.l), t: Math.min(u.t, r.t), r: Math.max(u.r, r.r), b: Math.max(u.b, r.b), w: 0, h: 0 } : { ...r };
  });
  out.contentRect = u;
  const cont = ov.scrollHeight > ov.clientHeight + 1 ? ov : (card && card.scrollHeight > card.clientHeight + 1 ? card : null);
  out.scrollable = !!cont;
  const vw = window.innerWidth, vh = window.innerHeight;
  const contRect = cont ? rect(cont) : null;
  out.buttons = [...ov.querySelectorAll("button")]
    .filter((el) => !el.disabled && vis(el))
    .map((el) => {
      const r = rect(el);
      const cx = (r.l + r.r) / 2, cy = (r.t + r.b) / 2;
      const inView = cx >= 0 && cy >= 0 && cx <= vw && cy <= vh;
      let hit = false;
      if (inView) { const top = document.elementFromPoint(cx, cy); hit = !!top && (top === el || el.contains(top)); }
      const inside = r.l >= -1 && r.t >= -1 && r.r <= vw + 1 && r.b <= vh + 1;
      let reachable = inside;
      if (!reachable && cont) {
        const top = r.t - contRect.t + cont.scrollTop;
        reachable = top >= -1 && top + r.h <= cont.scrollHeight + 1;
      }
      return { label: label(el), rect: r, hit, inView, reachable, sw: el.scrollWidth || 0, sh: el.scrollHeight || 0, cw: el.clientWidth || 0, ch: el.clientHeight || 0 };
    });
  return out;
};

// --- rule checks on collected geometry ---
const ovlp = (a, b) => ({ w: Math.min(a.r, b.r) - Math.max(a.l, b.l), h: Math.min(a.b, b.b) - Math.max(a.t, b.t) });
const offscreen = (r, vw, vh) => r.l < -1 || r.t < -1 || r.r > vw + 1 || r.b > vh + 1;
const fmtR = (r) => `${Math.round(r.l)},${Math.round(r.t)} ${Math.round(r.w)}x${Math.round(r.h)}`;
const centre = (r) => ({ x: (r.l + r.r) / 2, y: (r.t + r.b) / 2 });

function checkClip(items, scenario, vp, rule, prefix) {
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.label)) continue;
    seen.add(it.label);
    if (it.sw > it.cw + 1 || it.sh > it.ch + 1) {
      fail(scenario, vp, rule, `${prefix}text clipped in ${it.label}: scroll ${it.sw}x${it.sh} > client ${it.cw}x${it.ch}`);
    }
  }
}

function checkButtons(buttons, scenario, vp, prefix) {
  for (const b of buttons) {
    if (b.rect.w < 44 || b.rect.h < 44) {
      fail(scenario, vp, "R3", `${prefix}button ${b.label} is ${b.rect.w.toFixed(1)}x${b.rect.h.toFixed(1)}px (< 44x44)`);
    }
    if (b.inView && !b.hit) {
      fail(scenario, vp, "R3", `${prefix}button ${b.label} centre is covered (elementFromPoint miss)`);
    }
  }
}

function checkMinimap(data, scenario, vp, prefix) {
  if (!data.svgRect || !data.labels.length) return;
  const s = data.svgRect;
  for (const lb of data.labels) {
    const r = lb.rect;
    if (r.l < s.l - 0.5 || r.t < s.t - 0.5 || r.r > s.r + 0.5 || r.b > s.b + 0.5) {
      fail(scenario, vp, "R5", `${prefix}minimap label "${lb.text}" clipped by svg box: ${fmtR(r)} vs svg ${fmtR(s)}`);
    }
  }
  for (let i = 0; i < data.labels.length; i++) {
    for (let j = i + 1; j < data.labels.length; j++) {
      const o = ovlp(data.labels[i].rect, data.labels[j].rect);
      if (o.w > 1 && o.h > 1) {
        fail(scenario, vp, "R5", `${prefix}minimap labels "${data.labels[i].text}" and "${data.labels[j].text}" overlap by ${o.w.toFixed(1)}x${o.h.toFixed(1)}px`);
      }
    }
  }
  const byText = new Map(data.labels.map((lb) => [lb.text, centre(lb.rect)]));
  let r6 = null;
  if (data.world && data.world.length) {
    const pts = data.world.filter((w) => byText.has(w.short)).map((w) => ({ ...w, c: byText.get(w.short) }));
    if (pts.length >= 2) {
      const loZ = pts.reduce((a, b) => (a.z <= b.z ? a : b));
      const hiZ = pts.reduce((a, b) => (a.z >= b.z ? a : b));
      const loX = pts.reduce((a, b) => (a.x <= b.x ? a : b));
      const hiX = pts.reduce((a, b) => (a.x >= b.x ? a : b));
      if (loZ !== hiZ && loZ.c.y > hiZ.c.y + 2) {
        r6 = `minimap mirrored vertically: ${loZ.name} (z=${loZ.z.toFixed(0)}) drawn below ${hiZ.name} (z=${hiZ.z.toFixed(0)})`;
      } else if (loX !== hiX && loX.c.x > hiX.c.x - 2) {
        r6 = `minimap mirrored horizontally: ${loX.name} (x=${loX.x.toFixed(0)}) drawn right of ${hiX.name} (x=${hiX.x.toFixed(0)})`;
      }
    }
  }
  if (!r6) {
    const low = ["Oakham", "City Central"].filter((n) => byText.has(n)).map((n) => byText.get(n).y);
    const high = ["Hillcrest", "Riverton"].filter((n) => byText.has(n)).map((n) => byText.get(n).y);
    if (low.length && high.length) {
      const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      if (avg(low) > avg(high) + 2) {
        r6 = "minimap mirrored: Oakham/City Central drawn below Hillcrest/Riverton (small z must be up)";
      }
    }
  }
  if (r6) fail(scenario, vp, "R6", `${prefix}${r6}`);
}

function checkGameplay(data, scenario, vp, prefix, withMinimap) {
  const els = data.elements;
  for (let i = 0; i < els.length; i++) {
    for (let j = i + 1; j < els.length; j++) {
      if (data.contains[i]?.includes(els[j].uid) || data.contains[j]?.includes(els[i].uid)) continue;
      const o = ovlp(els[i].rect, els[j].rect);
      if (o.w > 2 && o.h > 2) {
        fail(scenario, vp, "R1", `${prefix}${els[i].label} overlaps ${els[j].label} by ${o.w.toFixed(1)}x${o.h.toFixed(1)}px`);
      }
    }
  }
  for (const el of els) {
    if (offscreen(el.rect, data.vw, data.vh)) {
      fail(scenario, vp, "R2", `${prefix}${el.label} off-screen at ${fmtR(el.rect)} in ${data.vw}x${data.vh}`);
    }
  }
  checkButtons(data.buttons, scenario, vp, prefix);
  checkClip([...els, ...data.buttons], scenario, vp, "R4", prefix);
  if (withMinimap) checkMinimap(data, scenario, vp, prefix);
}

function checkOverlay(data, scenario, vp, selName) {
  if (!data.shown) {
    fail(scenario, vp, "R7", `${selName} overlay not shown`);
    return;
  }
  const vpW = Number(vp.split("x")[0]), vpH = Number(vp.split("x")[1]);
  if (!data.scrollable) {
    const target = data.cardRect || data.contentRect;
    if (target && offscreen(target, vpW, vpH)) {
      fail(scenario, vp, "R7", `${selName} card off-screen at ${fmtR(target)} in ${vp} and overlay does not scroll`);
    }
  }
  for (const b of data.buttons) {
    if (!b.reachable) {
      fail(scenario, vp, "R7", `${selName} button ${b.label} off-screen at ${fmtR(b.rect)} in ${vp} and not reachable by scrolling`);
    }
  }
  checkButtons(data.buttons, scenario, vp, "");
  checkClip(data.buttons, scenario, vp, "R4", "");
}

const CENTRE_FN = () => ["#toast", "#coach", "#junctionBanner", "#jobPanel"].filter((sel) => {
  const el = document.querySelector(sel);
  if (!el) return false;
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
});

async function runTask(browser, port, task) {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.__hudFrozen = false;
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => {
      if (window.__hudFrozen) setTimeout(() => window.requestAnimationFrame(cb), 50);
      else cb(t);
    });
    window.cancelAnimationFrame = (id) => caf(id);
  });
  const errs = [];
  let errCursor = 0;
  const onErr = (m) => { if (!String(m).includes("favicon")) errs.push(String(m).slice(0, 200)); };
  page.on("pageerror", (e) => onErr(e.message || e));
  page.on("console", (m) => { if (m.type() === "error") onErr(m.text()); });
  const drain = (scenario, vp) => {
    for (const e of errs.slice(errCursor)) fail(scenario, vp, "R8", `page/console error: ${e}`);
    errCursor = errs.length;
  };
  const shot = async (scenario, w, h) => {
    if (!shotsDir) return;
    try { await page.screenshot({ path: path.join(shotsDir, `${scenario}-${w}x${h}.png`) }); } catch { /* ignore */ }
  };
  const eachViewport = async (fn) => {
    for (const [w, h] of VIEWPORTS) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(100);
      await fn(w, h);
    }
  };
  const freezeNow = async () => {
    await page.evaluate(() => {
      window.__hudFrozen = true;
      const c = document.querySelector("#app canvas");
      if (c) c.style.display = "none";
      if (!document.querySelector("#hudGateNoAnim")) {
        const st = document.createElement("style");
        st.id = "hudGateNoAnim";
        st.textContent = "*{transition:none!important;animation:none!important}";
        document.head.appendChild(st);
      }
    });
  };
  const thawNow = async () => {
    await page.evaluate(() => {
      window.__hudFrozen = false;
      const c = document.querySelector("#app canvas");
      if (c) c.style.display = "";
    });
  };
  const overlayPhase = async (scenario, sel, selName) => {
    await eachViewport(async (w, h) => {
      const vp = `${w}x${h}`;
      drain(scenario, vp);
      const data = await page.evaluate(OVERLAY_FN, sel);
      checkOverlay(data, scenario, vp, selName);
      await shot(scenario, w, h);
    });
  };
  try {
    await page.setViewportSize({ width: LOAD_VP[0], height: LOAD_VP[1] });
    await page.goto(`http://127.0.0.1:${port}/?${task.query}`, { waitUntil: "load", timeout: 120000 });
    await page.waitForFunction(
      () => window.__trainGame && !document.querySelector("#playFree")?.disabled,
      null, { timeout: 120000, polling: 250 },
    );
  } catch {
    for (const [w, h] of VIEWPORTS) fail(task.name, `${w}x${h}`, "R8", "game did not load");
    drain(task.name, "1920x1080");
    await page.close().catch(() => {});
    return;
  }
  try {
    if (task.overlays) {
      await freezeNow();
      await overlayPhase("title", "#titleScreen", "title");
      await thawNow();
    }
    await page.setViewportSize({ width: LOAD_VP[0], height: LOAD_VP[1] });
    await page.waitForTimeout(150);
    const playPt = await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, task.play);
    if (playPt && playPt.x >= 0 && playPt.y >= 0 && playPt.x <= LOAD_VP[0] && playPt.y <= LOAD_VP[1]) await page.mouse.click(playPt.x, playPt.y);
    await page.waitForTimeout(250);
    const started = await page.evaluate(() => !document.querySelector("#titleScreen")?.classList.contains("show")).catch(() => false);
    if (!started) await page.evaluate((s) => document.querySelector(s)?.click(), task.play);
    await page.waitForTimeout(700);
    const centreNow = await page.evaluate(CENTRE_FN).catch(() => []);
    await freezeNow();
    const warnedMissing = new Set();
    const freeMode = task.play === "#playFree";
    await eachViewport(async (w, h) => {
      const vp = `${w}x${h}`;
      drain(task.name, vp);
      await shot(task.name, w, h);
      const all = await page.evaluate(MEASURE_FN, { free: freeMode });
      const data = all.baseline;
      for (const [sel, present] of Object.entries(data.present)) {
        if (!present && !warnedMissing.has(sel)) { warnedMissing.add(sel); warn(task.name, `missing selector ${sel}`); }
      }
      checkGameplay(data, task.name, vp, "", true);
      const centreShown = centreNow.length > 1 ? centreNow : data.centreVisible;
      if (centreShown.length > 1) {
        fail(task.name, vp, "R1", `centre messages shown at once: ${centreShown.join(" + ")}`);
      }
      for (const tr of TRANSIENTS) checkGameplay(all[tr], task.name, vp, `[${tr}] `, false);
    });
    if (task.overlays) {
      await page.keyboard.press("KeyP");
      try {
        await page.waitForFunction(() => document.querySelector("#pauseScreen")?.classList.contains("show"), null, { timeout: 4000, polling: 100 });
      } catch {
        await page.evaluate(() => document.querySelector('#topRight button[title^="Pause"]')?.click()).catch(() => {});
        await page.waitForFunction(() => document.querySelector("#pauseScreen")?.classList.contains("show"), null, { timeout: 4000, polling: 100 }).catch(() => {});
      }
      await page.waitForTimeout(250);
      await overlayPhase("pause", "#pauseScreen", "pause");
      await page.keyboard.press("KeyP");
      await page.waitForTimeout(150);
      await page.evaluate(() => {
        const w = document.querySelector("#winScreen");
        if (w) {
          const s = w.querySelector("#winStats");
          if (s) s.innerHTML = 'You visited every station, earned ★ <span class="winStarCount">3</span> stars and carried <span class="winPaxCount">0</span> passengers. Great driving, conductor!';
          w.classList.add("show");
        }
      });
      await page.waitForTimeout(150);
      await overlayPhase("win", "#winScreen", "win");
      await page.evaluate(() => document.querySelector("#winScreen")?.classList.remove("show"));
    }
    drain(task.name, "1920x1080");
  } catch (e) {
    fail(task.name, "1920x1080", "R8", `check aborted: ${String(e && e.message || e).slice(0, 200)}`);
  } finally {
    await page.close().catch(() => {});
  }
}

let server = null;
let browser = null;
let infraFail = false;
let signalClosing = false;
const closeAll = async () => {
  try { if (browser) await browser.close(); } catch { /* ignore */ }
  try { if (server) server.close(); } catch { /* ignore */ }
};
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, async () => {
    if (signalClosing) return;
    signalClosing = true;
    await closeAll();
    process.exit(130);
  });
}
try {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    console.error("check-hud: dist/index.html missing — run npm run build first");
    process.exitCode = 2;
    infraFail = true;
  } else {
    if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
    const started = await startServer();
    server = started.server;
    const port = started.port;
    const exe = process.env.CHROMIUM || "/usr/bin/chromium";
    browser = await chromium.launch({
      executablePath: exe,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server", "--enable-unsafe-swiftshader"],
    });
    let next = 0;
    const workers = Array.from({ length: Math.min(4, TASKS.length) }, async () => {
      while (next < TASKS.length) {
        const task = TASKS[next++];
        await runTask(browser, port, task);
      }
    });
    await Promise.all(workers);
  }
} catch (e) {
  console.error(`check-hud: ${e && e.message ? e.message : e}`);
  infraFail = true;
} finally {
  await closeAll();
}
if (infraFail) process.exit(2);
for (const g of grouped.values()) {
  const list = g.scenarios.length <= 2 ? g.scenarios.join(", ") : `${g.scenarios.slice(0, 2).join(", ")} +${g.scenarios.length - 2}`;
  console.log(`FAIL ${g.vp} ${g.rule} ${g.details} [${list}]`);
}
const perRule = {};
for (const g of grouped.values()) perRule[g.rule] = (perRule[g.rule] || 0) + 1;
const parts = Object.keys(perRule).sort().map((r) => `${r}: ${perRule[r]}`).join(", ");
console.log(`check-hud: ${grouped.size} violation(s)${parts ? ` — ${parts}` : ""}`);
if (grouped.size > 0) process.exit(REPORT_ONLY ? 0 : 1);
console.log("PASS");
process.exit(0);


