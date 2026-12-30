#!/usr/bin/env node
// Geometry gate for the track graph in src/track.ts (export `route`).
// Bundles src/track.ts with esbuild to a temp file, imports it, and
// checks rules 1-11 from positions taken from route.posAtEdgeS.
// Usage: node scripts/check-track.mjs [--report-only] [--self-test]
import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---- Constants (all limits and measurement parameters) ----
const KINK_LIMIT_DEG = 1;
const HEIGHT_LIMIT_M = 0.05;
const GRADE_CONTINUITY_LIMIT = 0.01;
const RADIUS_LIMIT_MAIN_M = 120;
const RADIUS_LIMIT_OTHER_M = 80; // "branch" and "spur" edges
const GRADE_LIMIT = 0.035;
const CLEARANCE_LIMIT_M = 12;
const TURNOUT_ZONE_M = 180;
const SELF_CLEARANCE_IGNORE_M = 150;
const BOUND_LIMIT_M = 800;
const DIVERGE_CHECK_M = 90;
const DIVERGE_MIN_SIDE_M = 4;
const STATION_BEHIND_M = 100;
const STATION_RADIUS_LIMIT_M = 150;
const EXPECTED_SWITCH_COUNT = 5;
const EXPECTED_STATIONS = [
  "Sunnybrook", "Oakham", "City Central", "Riverton",
  "Hillcrest", "Eastfield", "Pier Head", "Falls Halt",
];
const SAMPLE_FINE_M = 0.25; // endpoint sampling for kinks/grades
const RADIUS_WINDOW_M = 10;
const SAMPLE_STEP_M = 1; // radius/grade sampling along an edge
const SEGMENT_STEP_M = 2; // polyline step for crossing/clearance
const TURNOUT_STEP_M = 5;
const TURNOUT_DIP_TOL_M = 0.05;
const NODE_MATCH_TOL_M = 0.25;

// ---- Pure helpers (plain {x,y,z,s} points; no route access) ----
function wrapDeg180(d) {
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

function headingDeg(a, b) {
  return (Math.atan2(b.z - a.z, b.x - a.x) * 180) / Math.PI;
}

function headingChangeDeg(fromDeg, toDeg) {
  return wrapDeg180(toDeg - fromDeg);
}

// RIGHT component of a delta, per the +x/+z frame convention:
// RIGHT = dot(delta, (-sin h, cos h)) with h in degrees.
function rightComponent(dx, dz, headingDegVal) {
  const h = (headingDegVal * Math.PI) / 180;
  return dx * -Math.sin(h) + dz * Math.cos(h);
}

// Heading exactly at a path boundary (sBoundary is 0 for a start,
// sEnd for an end), extrapolated from the two finest segments
// nearest the boundary so curvature is not mistaken for a kink.
// posAt(s) returns {x,z} for this edge/path at arc position s.
function endpointHeadingDeg(posAt, sBoundary, atEnd, step = SAMPLE_FINE_M) {
  if (atEnd) {
    const p0 = posAt(sBoundary - 2 * step);
    const p1 = posAt(sBoundary - step);
    const p2 = posAt(sBoundary);
    const h1 = headingDeg(p0, p1);
    const h2 = headingDeg(p1, p2);
    return wrapDeg180(h2 + 0.5 * wrapDeg180(h2 - h1));
  }
  const p0 = posAt(sBoundary);
  const p1 = posAt(sBoundary + step);
  const p2 = posAt(sBoundary + 2 * step);
  const h1 = headingDeg(p0, p1);
  const h2 = headingDeg(p1, p2);
  return wrapDeg180(h1 - 0.5 * wrapDeg180(h2 - h1));
}

// dy/ds exactly at a boundary, from a quadratic through three
// equally spaced points nearest the boundary.
function endpointGrade(posAt, sBoundary, atEnd, step = SAMPLE_FINE_M) {
  if (atEnd) {
    const y0 = posAt(sBoundary - 2 * step).y;
    const y1 = posAt(sBoundary - step).y;
    const y2 = posAt(sBoundary).y;
    return (3 * y2 - 4 * y1 + y0) / (2 * step);
  }
  const y0 = posAt(sBoundary).y;
  const y1 = posAt(sBoundary + step).y;
  const y2 = posAt(sBoundary + 2 * step).y;
  return (-3 * y0 + 4 * y1 - y2) / (2 * step);
}

function radiusFromHeadingChange(hStartDeg, hEndDeg, windowLen) {
  const dh = (Math.abs(wrapDeg180(hEndDeg - hStartDeg)) * Math.PI) / 180;
  return dh < 1e-12 ? Infinity : windowLen / dh;
}

// All windows of `windowLen` along a sampled path. pts carry an
// arc-position field `s`. Heading at a sample is the central chord
// heading, extrapolated at the two path ends from the nearest
// segment headings. A window's radius is windowLen divided by the
// heading change across it (radians).
function radiusWindowsOnPath(pts, windowLen = RADIUS_WINDOW_M) {
  if (pts.length < 2) return [];
  const heads = pts.map((p, i) => {
    if (pts.length === 2) return headingDeg(pts[0], pts[1]);
    if (i === 0) {
      const h0 = headingDeg(pts[0], pts[1]);
      const h1 = headingDeg(pts[1], pts[2]);
      const c0 = (pts[0].s + pts[1].s) / 2;
      const c1 = (pts[1].s + pts[2].s) / 2;
      const span = c1 - c0 || 1;
      return wrapDeg180(h0 + (wrapDeg180(h1 - h0) * (p.s - c0)) / span);
    }
    if (i === pts.length - 1) {
      const n = pts.length;
      const h0 = headingDeg(pts[n - 3], pts[n - 2]);
      const h1 = headingDeg(pts[n - 2], pts[n - 1]);
      const c0 = (pts[n - 3].s + pts[n - 2].s) / 2;
      const c1 = (pts[n - 2].s + pts[n - 1].s) / 2;
      const span = c1 - c0 || 1;
      return wrapDeg180(h1 + (wrapDeg180(h1 - h0) * (p.s - c1)) / span);
    }
    return headingDeg(pts[i - 1], pts[i + 1]);
  });
  const windows = [];
  let j = 0;
  for (let i = 0; i < pts.length; i++) {
    if (j < i) j = i;
    while (j < pts.length && pts[j].s - pts[i].s < windowLen - 1e-9) j++;
    if (j >= pts.length) break;
    if (Math.abs(pts[j].s - pts[i].s - windowLen) > 1e-6) continue;
    windows.push({
      radius: radiusFromHeadingChange(heads[i], heads[j], windowLen),
      startS: pts[i].s,
      centreS: (pts[i].s + pts[j].s) / 2,
      endS: pts[j].s,
    });
  }
  return windows;
}

function minRadiusOnPath(pts, windowLen = RADIUS_WINDOW_M) {
  let best = Infinity;
  for (const w of radiusWindowsOnPath(pts, windowLen)) {
    if (w.radius < best) best = w.radius;
  }
  return best;
}

// Intersection of segments a-b and c-d in the XZ plane, or null.
// Returns {x,z,t,u} with t on a-b and u on c-d. Collinear overlaps
// return the overlap midpoint.
function segmentsIntersectXZ(a, b, c, d) {
  const rx = b.x - a.x, rz = b.z - a.z;
  const sx = d.x - c.x, sz = d.z - c.z;
  const qpX = c.x - a.x, qpZ = c.z - a.z;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-12) {
    if (Math.abs(qpX * rz - qpZ * rx) > 1e-9) return null;
    const len2 = rx * rx + rz * rz;
    if (len2 < 1e-18) return null;
    const tc = (qpX * rx + qpZ * rz) / len2;
    const td = ((d.x - a.x) * rx + (d.z - a.z) * rz) / len2;
    const lo = Math.max(0, Math.min(tc, td));
    const hi = Math.min(1, Math.max(tc, td));
    if (lo > hi) return null;
    const t = (lo + hi) / 2;
    const x = a.x + rx * t, z = a.z + rz * t;
    const sLen2 = sx * sx + sz * sz;
    const u = sLen2 > 0
      ? Math.min(1, Math.max(0, ((x - c.x) * sx + (z - c.z) * sz) / sLen2))
      : 0;
    return { x, z, t, u };
  }
  const t = (qpX * sz - qpZ * sx) / denom;
  const u = (qpX * rz - qpZ * rx) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + rx * t, z: a.z + rz * t, t, u };
}

function closestPointOnSegment(p, a, b) {
  const abx = b.x - a.x, abz = b.z - a.z;
  const len2 = abx * abx + abz * abz;
  let t = 0;
  if (len2 > 0) {
    t = ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2;
    t = Math.min(1, Math.max(0, t));
  }
  const x = a.x + abx * t, z = a.z + abz * t;
  return { x, z, t, dist: Math.hypot(p.x - x, p.z - z) };
}

// Closest pair between segments a-b and c-d in XZ:
// {dist, t (on a-b), u (on c-d)}.
function segmentSegmentClosest(a, b, c, d) {
  const hit = segmentsIntersectXZ(a, b, c, d);
  if (hit) return { dist: 0, t: hit.t, u: hit.u };
  const cands = [
    { pa: closestPointOnSegment(a, c, d), pb: { t: 0 }, onA: false },
    { pa: closestPointOnSegment(b, c, d), pb: { t: 1 }, onA: false },
  ];
  const ac = closestPointOnSegment(c, a, b);
  const ad = closestPointOnSegment(d, a, b);
  const list = [
    { dist: cands[0].pa.dist, t: 0, u: cands[0].pa.t },
    { dist: cands[1].pa.dist, t: 1, u: cands[1].pa.t },
    { dist: ac.dist, t: ac.t, u: 0 },
    { dist: ad.dist, t: ad.t, u: 1 },
  ];
  let best = list[0];
  for (const cand of list) if (cand.dist < best.dist) best = cand;
  return best;
}

function segmentSegmentDistanceXZ(a, b, c, d) {
  return segmentSegmentClosest(a, b, c, d).dist;
}

// Synthetic-data checks for the pure helpers above. Returns a
// process exit code: 0 when every helper gives the known answer.
function runSelfTest() {
  const failures = [];
  const check = (name, cond, detail = "") => {
    if (!cond) failures.push(`${name} ${detail}`.trim());
  };
  const approx = (a, b, tol) => Math.abs(a - b) <= tol;
  const pt = (x, z, s = 0) => ({ x, y: 0, z, s });

  // Straight line: infinite radius, heading east.
  const straight = Array.from({ length: 101 }, (_, i) => pt(i, 0, i));
  check("straight-radius", !Number.isFinite(minRadiusOnPath(straight, 10)),
    `got ${minRadiusOnPath(straight, 10)}`);
  check("straight-heading", approx(headingDeg(pt(0, 0), pt(9, 0)), 0, 1e-9));

  // Known-radius arc (R=120, heading starts east and turns left).
  const arcR = 120;
  const arcPts = Array.from({ length: 201 }, (_, i) => {
    const th = i / arcR;
    return pt(arcR * Math.sin(th), arcR * (1 - Math.cos(th)), i);
  });
  const arcMin = minRadiusOnPath(arcPts, 10);
  check("arc-radius", approx(arcMin, 120, 0.5), `got ${arcMin}`);

  // Endpoint heading/grade on synthetic samplers.
  const arcPos = (s) => {
    const th = s / 50;
    return { x: 50 * Math.sin(th), y: 0, z: 50 * (1 - Math.cos(th)) };
  };
  check("endpoint-heading-start",
    approx(endpointHeadingDeg(arcPos, 0, false), 0, 1e-6),
    `got ${endpointHeadingDeg(arcPos, 0, false)}`);
  check("endpoint-heading-end",
    approx(endpointHeadingDeg(arcPos, 25, true), (0.5 * 180) / Math.PI, 0.01),
    `got ${endpointHeadingDeg(arcPos, 25, true)}`);
  const slopePos = (s) => ({ x: s, y: 0.03 * s, z: 0 });
  check("endpoint-grade-start",
    approx(endpointGrade(slopePos, 0, false), 0.03, 1e-9));
  check("endpoint-grade-end",
    approx(endpointGrade(slopePos, 40, true), 0.03, 1e-9));

  // Crossing lines, and a parallel pair that must not intersect.
  const hit = segmentsIntersectXZ(pt(0, 0), pt(10, 0), pt(5, -5), pt(5, 5));
  check("crossing-hit", !!hit && approx(hit.x, 5, 1e-9) && approx(hit.z, 0, 1e-9),
    `got ${JSON.stringify(hit)}`);
  check("crossing-parallel-null",
    segmentsIntersectXZ(pt(0, 0), pt(10, 0), pt(0, 5), pt(10, 5)) === null);
  check("segment-distance",
    approx(segmentSegmentDistanceXZ(pt(0, 0), pt(10, 0), pt(0, 5), pt(10, 5)), 5, 1e-9));

  // Kink: eastbound heading meets a heading 40 degrees left of east.
  const hIn = headingDeg(pt(-10, 0), pt(0, 0));
  const hOut = headingDeg(pt(0, 0),
    pt(10 * Math.cos((40 * Math.PI) / 180), 10 * Math.sin((40 * Math.PI) / 180)));
  check("kink", approx(headingChangeDeg(hIn, hOut), 40, 1e-9),
    `got ${headingChangeDeg(hIn, hOut)}`);

  // Wrap and RIGHT-component conventions.
  check("wrap", wrapDeg180(190) === -170 && wrapDeg180(-190) === 170);
  // Heading 90 deg points along +z; west (-x) is to its right.
  check("right-component", approx(rightComponent(-3, 0, 90), 3, 1e-9),
    `got ${rightComponent(-3, 0, 90)}`);

  if (failures.length) {
    for (const f of failures) console.error(`FAIL self-test ${f}`);
    return 1;
  }
  console.log("self-test PASS");
  return 0;
}

// ---- Loading the track graph ----
async function loadRoute() {
  const root = path.dirname(
    path.dirname(fileURLToPath(import.meta.url)),
  );
  const entry = path.join(root, "src", "track.ts");
  const tmpFile = path.join(
    os.tmpdir(),
    `check-track-${process.pid}-${Date.now()}.mjs`,
  );
  try {
    const result = await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "esm",
      write: false,
      logLevel: "error",
    });
    const out = result.outputFiles && result.outputFiles[0];
    if (!out) throw new Error("esbuild produced no output for src/track.ts");
    fs.writeFileSync(tmpFile, out.contents);
    const mod = await import(pathToFileURL(tmpFile).href);
    if (!mod.route) throw new Error("src/track.ts did not export `route`");
    return mod.route;
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

function plainPt(route, edgeId, s) {
  const p = route.posAtEdgeS(edgeId, s);
  return { x: p.x, y: p.y, z: p.z, s };
}

// Sample a path at 1 m arc steps (plus its exact end, the start of
// its final radius window, and any caller-supplied positions).
function samplePath(length, posAt, extraS = []) {
  const byKey = new Map();
  const add = (s) => {
    if (!Number.isFinite(s) || s < -1e-9 || s > length + 1e-9) return;
    const sc = Math.min(Math.max(s, 0), length);
    byKey.set(Math.round(sc * 1e6), sc);
  };
  for (let k = 0; k <= Math.floor(length + 1e-9); k++) add(k);
  add(length);
  if (length > RADIUS_WINDOW_M) add(length - RADIUS_WINDOW_M);
  for (const s of extraS) add(s);
  const ss = [...byKey.values()].sort((a, b) => a - b);
  return ss.map((s) => {
    const p = posAt(s);
    return { x: p.x, y: p.y, z: p.z, s };
  });
}

// A forward path made of edge segments [{edgeId,s0,s1,pathStart,
// pathEnd}] (each traversed a->b in edge-local s). Provides arc
// positions along the whole path and the segment holding a position.
function makePathSampler(route, segments) {
  const length = segments.length
    ? segments[segments.length - 1].pathEnd
    : 0;
  const segmentAt = (s) => {
    for (const seg of segments) {
      if (s <= seg.pathEnd + 1e-9) return seg;
    }
    return segments[segments.length - 1];
  };
  return {
    length,
    segments,
    segmentAt,
    posAt(s) {
      const seg = segmentAt(s);
      const local = seg.s0 + (s - seg.pathStart);
      return plainPt(route, seg.edgeId, local);
    },
  };
}

// The edge a train is on immediately before `edgeId` in canonical
// forward travel: a switch arm's predecessor is the switch
// incoming edge; otherwise the main incoming edge at its a-node.
function choosePredecessor(route, edgeId) {
  const edge = route.edges[edgeId];
  const sw = route.switches.find(
    (x) => x.through === edgeId || x.diverge === edgeId,
  );
  if (sw) return sw.incoming;
  const cands = route.edges.filter((e) => e.b === edge.a);
  if (!cands.length) return null;
  const main = cands.find((e) => e.kind === "main");
  return (main || cands[0]).id;
}

// Forward path ending at a station anchor, reaching
// STATION_BEHIND_M + 15 m behind it where the graph allows.
function buildBehindPath(route, station) {
  let need = STATION_BEHIND_M + 15;
  let edgeId = station.at.edge;
  let endS = station.at.s;
  const backSegs = [];
  let deadEnd = false;
  while (need > 1e-9) {
    const take = Math.min(endS, need);
    if (take > 1e-9) backSegs.push({ edgeId, s0: endS - take, s1: endS });
    need -= take;
    endS -= take;
    if (need <= 1e-9) break;
    const pred = choosePredecessor(route, edgeId);
    if (pred == null) {
      deadEnd = true;
      break;
    }
    edgeId = pred;
    endS = route.edges[pred].length;
  }
  const segments = [];
  let cum = 0;
  for (const seg of [...backSegs].reverse()) {
    const len = seg.s1 - seg.s0;
    segments.push({
      edgeId: seg.edgeId, s0: seg.s0, s1: seg.s1,
      pathStart: cum, pathEnd: cum + len,
    });
    cum += len;
  }
  return {
    segments,
    length: cum,
    deadEnd,
    sampler: makePathSampler(route, segments),
  };
}

const fmt2 = (v) => {
  const r = Math.round(v * 100) / 100;
  return (r === 0 ? 0 : r).toFixed(2);
};
const slug = (name) => name.replace(/[^A-Za-z0-9]+/g, "");

async function runChecks(reportOnly) {
  const route = await loadRoute();
  const violations = [];
  const fail = (rule, subject, measured, limit) =>
    violations.push(`FAIL ${rule} ${subject} ${measured} ${limit}`);

  // Per-edge 1 m samples and endpoint heading/grade/height caches.
  const edgeSamples = route.edges.map((e) =>
    samplePath(e.length, (s) => plainPt(route, e.id, s)),
  );
  const startHead = new Map(), endHead = new Map();
  const startGrade = new Map(), endGrade = new Map();
  const startPos = new Map(), endPos = new Map();
  for (const e of route.edges) {
    const posAt = (s) => plainPt(route, e.id, s);
    const step = Math.min(SAMPLE_FINE_M, e.length / 4 || SAMPLE_FINE_M);
    startHead.set(e.id, endpointHeadingDeg(posAt, 0, false, step));
    endHead.set(e.id, endpointHeadingDeg(posAt, e.length, true, step));
    startGrade.set(e.id, endpointGrade(posAt, 0, false, step));
    endGrade.set(e.id, endpointGrade(posAt, e.length, true, step));
    startPos.set(e.id, posAt(0));
    endPos.set(e.id, posAt(e.length));
  }
  const succMainAtNode = new Map();
  for (const n of route.nodes) {
    const main = route.edges.find((e) => e.a === n.id && e.kind === "main");
    succMainAtNode.set(n.id, main ? main.id : null);
  }

  // Rule 1: junction kinks at switches (through and diverge arms).
  const switchResults = [];
  for (const sw of route.switches) {
    const hIn = endHead.get(sw.incoming);
    const kinkThrough = headingChangeDeg(hIn, startHead.get(sw.through));
    const kinkDiverge = headingChangeDeg(hIn, startHead.get(sw.diverge));
    const sT = Math.min(DIVERGE_CHECK_M, route.edges[sw.through].length);
    const sD = Math.min(DIVERGE_CHECK_M, route.edges[sw.diverge].length);
    const ptT = plainPt(route, sw.through, sT);
    const ptD = plainPt(route, sw.diverge, sD);
    const hT = headingDeg(
      plainPt(route, sw.through, Math.max(0, sT - 1)),
      plainPt(route, sw.through, Math.min(route.edges[sw.through].length, sT + 1)),
    );
    const sideVal = rightComponent(ptD.x - ptT.x, ptD.z - ptT.z, hT);
    switchResults.push({
      sw, kinkThrough, kinkDiverge, sideVal,
      side: sideVal >= 0 ? "right" : "left",
    });
    if (Math.abs(kinkThrough) > KINK_LIMIT_DEG) {
      fail("junction-kink", `switch${sw.id}-through`,
        Math.abs(kinkThrough).toFixed(2), KINK_LIMIT_DEG);
    }
    if (Math.abs(kinkDiverge) > KINK_LIMIT_DEG) {
      fail("junction-kink", `switch${sw.id}-diverge`,
        Math.abs(kinkDiverge).toFixed(2), KINK_LIMIT_DEG);
    }
  }

  // Rule 2: merge kinks into the successor main edge at each node.
  // The switch incoming -> through join is already rule 1.
  for (const e of route.edges) {
    const succ = succMainAtNode.get(e.b);
    if (succ == null) continue;
    const sw = route.switches.find((x) => x.node === e.b);
    if (sw && sw.incoming === e.id) continue;
    const kink = headingChangeDeg(endHead.get(e.id), startHead.get(succ));
    if (Math.abs(kink) > KINK_LIMIT_DEG) {
      fail("merge-kink", `edge${e.id}`, Math.abs(kink).toFixed(2), KINK_LIMIT_DEG);
    }
  }

  // Rule 3: height and grade continuity across joined edges.
  const joined = new Map();
  const addJoined = (i, o) => joined.set(`${i}>${o}`, [i, o]);
  for (const sw of route.switches) {
    addJoined(sw.incoming, sw.through);
    addJoined(sw.incoming, sw.diverge);
  }
  for (const e of route.edges) {
    const succ = succMainAtNode.get(e.b);
    if (succ != null) addJoined(e.id, succ);
  }
  const joinedPairs = [...joined.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [i, o] of joinedPairs) {
    const hDiff = Math.abs(endPos.get(i).y - startPos.get(o).y);
    if (hDiff > HEIGHT_LIMIT_M) {
      fail("height-continuity", `edge${i}-edge${o}`, hDiff.toFixed(3), HEIGHT_LIMIT_M);
    }
    const gDiff = Math.abs(endGrade.get(i) - startGrade.get(o));
    if (gDiff > GRADE_CONTINUITY_LIMIT) {
      fail("grade-continuity", `edge${i}-edge${o}`,
        gDiff.toFixed(4), GRADE_CONTINUITY_LIMIT);
    }
  }

  // Rule 4: minimum radius per edge over 10 m windows stepped 1 m,
  // covering the first and last metres of every edge. Windows are
  // also taken along the main loop across main-main joins (the
  // artificial splits of the shared master curve), attributed to
  // the edge holding the window centre. Kinked joins are gated by
  // rules 1-2, not double-counted here as curvature.
  const edgeMinR = new Map();
  for (const e of route.edges) {
    let best = null;
    for (const w of radiusWindowsOnPath(edgeSamples[e.id], RADIUS_WINDOW_M)) {
      if (!best || w.radius < best.radius) best = w;
    }
    edgeMinR.set(e.id, best
      ? { radius: best.radius, at: best.centreS }
      : { radius: Infinity, at: 0 });
  }
  {
    const firstMain = route.edges.find((e) => e.kind === "main");
    if (firstMain) {
      const segs = [];
      const seen = new Set();
      let cum = 0;
      let cur = firstMain.id;
      let closed = false;
      while (cur != null && !seen.has(cur)) {
        seen.add(cur);
        const e = route.edges[cur];
        segs.push({
          edgeId: cur, s0: 0, s1: e.length,
          pathStart: cum, pathEnd: cum + e.length,
        });
        cum += e.length;
        const nxt = route.edges.find((x) => x.a === e.b && x.kind === "main");
        cur = nxt ? nxt.id : null;
        if (cur === firstMain.id) { closed = true; break; }
      }
      if (closed && segs.length > 1) {
        const sampler = makePathSampler(route, segs);
        const loopPts = samplePath(sampler.length, (s) => sampler.posAt(s));
        for (const w of radiusWindowsOnPath(loopPts, RADIUS_WINDOW_M)) {
          const seg = sampler.segmentAt(w.centreS);
          const local = seg.s0 + (w.centreS - seg.pathStart);
          const curBest = edgeMinR.get(seg.edgeId);
          if (w.radius < curBest.radius) {
            edgeMinR.set(seg.edgeId, { radius: w.radius, at: local });
          }
        }
      }
    }
  }
  for (const e of route.edges) {
    const limit = e.kind === "main" ? RADIUS_LIMIT_MAIN_M : RADIUS_LIMIT_OTHER_M;
    const mr = edgeMinR.get(e.id);
    if (mr.radius < limit) {
      fail("radius", `edge${e.id}`, mr.radius.toFixed(1), limit);
    }
  }

  // Rule 5: absolute grade everywhere (1 m samples per edge).
  for (const e of route.edges) {
    const pts = edgeSamples[e.id];
    let maxAbs = 0;
    for (let i = 0; i < pts.length; i++) {
      let g = 0;
      if (pts.length < 2) break;
      if (i === 0) {
        g = (pts[1].y - pts[0].y) / (pts[1].s - pts[0].s);
      } else if (i === pts.length - 1) {
        const n = pts.length;
        g = (pts[n - 1].y - pts[n - 2].y) / (pts[n - 1].s - pts[n - 2].s);
      } else {
        g = (pts[i + 1].y - pts[i - 1].y) / (pts[i + 1].s - pts[i - 1].s);
      }
      if (Math.abs(g) > maxAbs) maxAbs = Math.abs(g);
    }
    if (maxAbs > GRADE_LIMIT) {
      fail("grade", `edge${e.id}`, maxAbs.toFixed(4), GRADE_LIMIT);
    }
  }

  // Shared 2 m segment polylines (plan view) for rules 6 and 7.
  const segs2 = [];
  for (const e of route.edges) {
    const ss = [];
    for (let k = 0; k * SEGMENT_STEP_M < e.length; k++) ss.push(k * SEGMENT_STEP_M);
    ss.push(e.length);
    const pts = ss.map((s) => plainPt(route, e.id, s));
    for (let i = 0; i + 1 < pts.length; i++) {
      segs2.push({
        edge: e.id, index: i,
        s0: pts[i].s, s1: pts[i + 1].s, a: pts[i], b: pts[i + 1],
      });
    }
  }
  // Candidate segment pairs sharing a grid cell (bbox expanded by
  // `expand`), deduplicated. Crossing pairs share the cell holding
  // the crossing point; clearance pairs share a cell of the
  // expanded bbox overlap.
  const gridCandidates = (cellSize, expand) => {
    const grid = new Map();
    segs2.forEach((sg, idx) => {
      const minX = Math.min(sg.a.x, sg.b.x) - expand;
      const maxX = Math.max(sg.a.x, sg.b.x) + expand;
      const minZ = Math.min(sg.a.z, sg.b.z) - expand;
      const maxZ = Math.max(sg.a.z, sg.b.z) + expand;
      for (let ix = Math.floor(minX / cellSize); ix <= Math.floor(maxX / cellSize); ix++) {
        for (let iz = Math.floor(minZ / cellSize); iz <= Math.floor(maxZ / cellSize); iz++) {
          const key = `${ix},${iz}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(idx);
        }
      }
    });
    const seen = new Set();
    const out = [];
    for (const list of grid.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = Math.min(list[i], list[j]);
          const b = Math.max(list[i], list[j]);
          const key = a * segs2.length + b;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push([a, b]);
        }
      }
    }
    return out;
  };
  const sharedNodesOf = (e1, e2) => {
    const A = route.edges[e1], B = route.edges[e2];
    return [A.a, A.b].filter((n) => n === B.a || n === B.b);
  };
  const nodePoint = new Map();
  for (const n of route.nodes) {
    const inc = route.edges.find((e) => e.a === n.id || e.b === n.id);
    if (!inc) continue;
    const s = inc.a === n.id ? 0 : inc.length;
    const p = plainPt(route, inc.id, s);
    nodePoint.set(n.id, { x: p.x, z: p.z });
  }
  const distToNodeAlong = (edgeId, s, node) => {
    const e = route.edges[edgeId];
    if (e.a === node) return s;
    if (e.b === node) return e.length - s;
    return Infinity;
  };

  // Rule 6: no crossings in plan view, except at a shared node
  // where both segments actually end at that node.
  {
    const counts = new Map();
    for (const [ia, ib] of gridCandidates(8, 0)) {
      const A = segs2[ia], B = segs2[ib];
      if (A.edge === B.edge && Math.abs(A.index - B.index) <= 1) continue;
      const hit = segmentsIntersectXZ(A.a, A.b, B.a, B.b);
      if (!hit) continue;
      let exempt = false;
      if (A.edge !== B.edge) {
        for (const n of sharedNodesOf(A.edge, B.edge)) {
          const np = nodePoint.get(n);
          if (!np) continue;
          if (Math.hypot(hit.x - np.x, hit.z - np.z) > NODE_MATCH_TOL_M) continue;
          const aAt = Math.hypot(A.a.x - np.x, A.a.z - np.z) <= NODE_MATCH_TOL_M
            || Math.hypot(A.b.x - np.x, A.b.z - np.z) <= NODE_MATCH_TOL_M;
          const bAt = Math.hypot(B.a.x - np.x, B.a.z - np.z) <= NODE_MATCH_TOL_M
            || Math.hypot(B.b.x - np.x, B.b.z - np.z) <= NODE_MATCH_TOL_M;
          if (aAt && bAt) { exempt = true; break; }
        }
      }
      if (exempt) continue;
      const lo = Math.min(A.edge, B.edge), hi = Math.max(A.edge, B.edge);
      const key = `${lo}-${hi}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const keys = [...counts.keys()].sort((a, b) => {
      const pa = a.split("-").map(Number), pb = b.split("-").map(Number);
      return pa[0] - pb[0] || pa[1] - pb[1];
    });
    for (const key of keys) fail("crossing", `edge${key}`, counts.get(key), 0);
  }

  // Rule 7: clearance >= 12 m outside turnout zones. A close pair
  // is exempt only when both closest points lie within 180 m
  // along-track of a node shared by the two edges. Self-clearance
  // ignores point pairs less than 150 m apart along the track.
  {
    const pairMin = new Map();
    const selfMin = new Map();
    for (const [ia, ib] of gridCandidates(CLEARANCE_LIMIT_M, CLEARANCE_LIMIT_M)) {
      const A = segs2[ia], B = segs2[ib];
      const close = segmentSegmentClosest(A.a, A.b, B.a, B.b);
      if (close.dist >= CLEARANCE_LIMIT_M) continue;
      const sA = A.s0 + (A.s1 - A.s0) * close.t;
      const sB = B.s0 + (B.s1 - B.s0) * close.u;
      if (A.edge === B.edge) {
        if (Math.abs(sA - sB) < SELF_CLEARANCE_IGNORE_M) continue;
        const cur = selfMin.get(A.edge);
        if (cur == null || close.dist < cur) selfMin.set(A.edge, close.dist);
      } else {
        const exempt = sharedNodesOf(A.edge, B.edge).some(
          (n) => distToNodeAlong(A.edge, sA, n) <= TURNOUT_ZONE_M
            && distToNodeAlong(B.edge, sB, n) <= TURNOUT_ZONE_M,
        );
        if (exempt) continue;
        const lo = Math.min(A.edge, B.edge), hi = Math.max(A.edge, B.edge);
        const key = `${lo}-${hi}`;
        const cur = pairMin.get(key);
        if (cur == null || close.dist < cur) pairMin.set(key, close.dist);
      }
    }
    const byPair = (map, rule, subjectOf) => {
      const keys = [...map.keys()].sort((a, b) => {
        if (typeof a === "number") return a - b;
        const pa = a.split("-").map(Number), pb = b.split("-").map(Number);
        return pa[0] - pb[0] || pa[1] - pb[1];
      });
      for (const key of keys) {
        fail(rule, subjectOf(key), map.get(key).toFixed(2), CLEARANCE_LIMIT_M);
      }
    };
    byPair(pairMin, "clearance", (k) => `edge${k}`);
    byPair(selfMin, "self-clearance", (k) => `edge${k}`);
  }
  // Rule 7 (turnout zones): at every node, separation between
  // points at equal along-track distance from the node along two
  // incident edges must grow (not dip) out to the zone limit.
  for (const n of route.nodes) {
    const incident = route.edges.filter((e) => e.a === n.id || e.b === n.id);
    const fromNodePt = (e, d) =>
      plainPt(route, e.id, e.a === n.id ? d : e.length - d);
    for (let i = 0; i < incident.length; i++) {
      for (let j = i + 1; j < incident.length; j++) {
        const ea = incident[i], eb = incident[j];
        const maxD = Math.min(TURNOUT_ZONE_M, ea.length, eb.length);
        const ds = [];
        for (let d = 0; d < maxD; d += TURNOUT_STEP_M) ds.push(d);
        ds.push(maxD);
        let prev = null;
        let worstDip = 0;
        for (const d of ds) {
          const pa = fromNodePt(ea, d);
          const pb = fromNodePt(eb, d);
          const sep = Math.hypot(pa.x - pb.x, pa.z - pb.z);
          if (prev != null && prev - sep > worstDip) worstDip = prev - sep;
          prev = sep;
        }
        if (worstDip > TURNOUT_DIP_TOL_M) {
          fail("turnout-growth", `edge${ea.id}-edge${eb.id}@node${n.id}`,
            worstDip.toFixed(2), 0);
        }
      }
    }
  }

  // Rule 8: all points within +-800 m on x and z.
  for (const e of route.edges) {
    let mx = 0;
    for (const p of edgeSamples[e.id]) {
      mx = Math.max(mx, Math.abs(p.x), Math.abs(p.z));
    }
    if (mx > BOUND_LIMIT_M) {
      fail("bounds", `edge${e.id}`, mx.toFixed(1), BOUND_LIMIT_M);
    }
  }

  // Rule 9: every switch visibly diverges by 90 m past the node.
  for (const r of switchResults) {
    if (Math.abs(r.sideVal) < DIVERGE_MIN_SIDE_M) {
      fail("diverge-separation", `switch${r.sw.id}-diverge`,
        Math.abs(r.sideVal).toFixed(2), DIVERGE_MIN_SIDE_M);
    }
  }

  // Rule 10: at least 100 m behind every station (its own edge or
  // predecessor edges) with radius >= 150 m throughout.
  route.stations.forEach((st, idx) => {
    const subject = `station${idx}-${slug(st.name)}`;
    const behind = buildBehindPath(route, st);
    if (behind.length < STATION_BEHIND_M - 1e-9) {
      fail("station-behind", subject, behind.length.toFixed(1), STATION_BEHIND_M);
      return;
    }
    const behindStart = behind.length - STATION_BEHIND_M;
    const extra = [];
    for (let s = behindStart; s <= behind.length - RADIUS_WINDOW_M + 1e-9; s += SAMPLE_STEP_M) {
      extra.push(s, s + RADIUS_WINDOW_M);
    }
    const pts = samplePath(behind.length, (s) => behind.sampler.posAt(s), extra);
    let minR = Infinity;
    for (const w of radiusWindowsOnPath(pts, RADIUS_WINDOW_M)) {
      if (w.startS >= behindStart - 1e-6 && w.endS <= behind.length + 1e-6) {
        if (w.radius < minR) minR = w.radius;
      }
    }
    if (minR < STATION_RADIUS_LIMIT_M) {
      fail("station-radius", subject,
        Number.isFinite(minR) ? minR.toFixed(1) : "Infinity",
        STATION_RADIUS_LIMIT_M);
    }
  });

  // Rule 11: the 8 stations in order, reachable from Sunnybrook
  // by outgoing edges, and exactly 5 switches.
  const stationNames = route.stations.map((s) => s.name);
  if (stationNames.length !== EXPECTED_STATIONS.length) {
    fail("stations", "stations", stationNames.length, EXPECTED_STATIONS.length);
  }
  EXPECTED_STATIONS.forEach((expected, i) => {
    if (stationNames[i] !== expected) {
      fail("stations", `station${i}-${slug(expected)}`,
        stationNames.indexOf(expected), i);
    }
  });
  const sunnyIdx = stationNames.indexOf("Sunnybrook");
  if (sunnyIdx >= 0) {
    const sa = route.stations[sunnyIdx].at;
    const startEdge = route.edges[sa.edge];
    const startNode = sa.s <= 0 ? startEdge.a
      : sa.s >= startEdge.length ? startEdge.b : startEdge.a;
    const reachable = new Set([startNode]);
    const queue = [startNode];
    while (queue.length) {
      const node = queue.shift();
      for (const e of route.edges) {
        if (e.a === node && !reachable.has(e.b)) {
          reachable.add(e.b);
          queue.push(e.b);
        }
      }
    }
    route.stations.forEach((st, i) => {
      const e = route.edges[st.at.edge];
      const ok = reachable.has(e.a)
        || (st.at.s >= e.length && reachable.has(e.b));
      if (!ok) {
        fail("station-reachable", `station${i}-${slug(st.name)}`, 0, 1);
      }
    });
  }
  if (route.switches.length !== EXPECTED_SWITCH_COUNT) {
    fail("switch-count", "switches", route.switches.length, EXPECTED_SWITCH_COUNT);
  }

  // Output: one compact line per edge, one per switch, then every
  // violation. PASS only when there are no violations.
  for (const e of route.edges) {
    const limit = e.kind === "main" ? RADIUS_LIMIT_MAIN_M : RADIUS_LIMIT_OTHER_M;
    const mr = edgeMinR.get(e.id);
    const minRStr = Number.isFinite(mr.radius) ? mr.radius.toFixed(1) : "Infinity";
    console.log(
      `edge ${e.id} ${e.kind} len=${e.length.toFixed(1)} minR=${minRStr} at=${mr.at.toFixed(1)} limit=${limit}`,
    );
  }
  for (const r of switchResults) {
    console.log(
      `switch ${r.sw.id} node=${r.sw.node} throughKink=${fmt2(r.kinkThrough)} divergeKink=${fmt2(r.kinkDiverge)} diverge=${r.side}`,
    );
  }
  for (const v of violations) console.log(v);
  if (!violations.length) console.log("PASS");
  return violations.length && !reportOnly ? 1 : 0;
}

const argv = new Set(process.argv.slice(2));
if (argv.has("--self-test")) {
  process.exitCode = runSelfTest();
} else {
  process.exitCode = await runChecks(argv.has("--report-only"));
}
