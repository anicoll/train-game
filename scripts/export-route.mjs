// Exports train-game's track graph (src/track.ts) and terrain
// heights (src/scenery.ts groundAt) to JSON for the ThreeBlood
// Blood app in threeblood/. Run: node scripts/export-route.mjs
// Re-run whenever the track layout or terrain changes, then
// regenerate threeblood/route_data.blood with
// scripts/gen-route-blood.mjs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const tmp = path.join(root, ".route-export-bundle.mjs");
execFileSync(path.join(root, "node_modules/.bin/esbuild"), [
  path.join(root, "src/track.ts"),
  "--bundle", "--format=esm", "--platform=node",
  "--external:three", "--define:import.meta.env.BASE_URL=\"./\"", `--outfile=${tmp}-track.mjs`,
], { stdio: "inherit" });
execFileSync(path.join(root, "node_modules/.bin/esbuild"), [
  path.join(root, "src/scenery.ts"),
  "--bundle", "--format=esm", "--platform=node",
  "--external:three", "--define:import.meta.env.BASE_URL=\"./\"", `--outfile=${tmp}-scenery.mjs`,
], { stdio: "inherit" });

// pbr.ts touches document at module load; groundAt never calls it.
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ fillStyle: "", fillRect() {} }),
  }),
};
const trackMod = await import(pathToFileURL(`${tmp}-track.mjs`).href);
const sceneryMod = await import(pathToFileURL(`${tmp}-scenery.mjs`).href);
const route = trackMod.route;
const { groundAt } = sceneryMod;
const V = trackMod; // bundle exports route + types only; Vector3 via three below

import * as THREE from "three";
void V;

const r3 = (n) => Math.round(n * 1000) / 1000;
const STEP = 4;

// Main loop: master milepost -> loc -> pos/tangent, every STEP metres.
const mainLoop = [];
{
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  const n = Math.floor(route.length / STEP);
  for (let i = 0; i <= n; i++) {
    const loc = route.locAtS(i * STEP);
    route.posAtLoc(loc, p);
    route.tanAtCanon(loc, t);
    mainLoop.push([r3(p.x), r3(p.y), r3(p.z), r3(t.x), r3(t.y), r3(t.z)]);
  }
}

// Every edge (main + branches): ribbon samples with cumulative s.
const edges = route.edges.map((e) => {
  const pts = [];
  const cnt = Math.max(2, Math.ceil(e.length / STEP));
  const p = new THREE.Vector3();
  const t = new THREE.Vector3();
  for (let i = 0; i <= cnt; i++) {
    const s = (i / cnt) * e.length;
    route.posAtEdgeS(e.id, s, p);
    route.tanAtCanon({ edge: e.id, s, dir: 1 }, t);
    pts.push([r3(s), r3(p.x), r3(p.y), r3(p.z), r3(t.x), r3(t.y), r3(t.z)]);
  }
  return { id: e.id, kind: e.kind, length: r3(e.length), speedLimit: e.speedLimit, pts };
});

// Stations: position, side vector, tangent (canonical).
const stations = route.stations.map((st) => {
  const p = route.posAtLoc(st.at, new THREE.Vector3());
  const t = route.tanAtCanon(st.at, new THREE.Vector3());
  const side = route.sideAt(st.at, new THREE.Vector3());
  return {
    name: st.name, color: st.color, sideSign: st.side,
    pos: [r3(p.x), r3(p.y), r3(p.z)],
    tan: [r3(t.x), r3(t.y), r3(t.z)],
    sideVec: [r3(side.x), r3(side.y), r3(side.z)],
  };
});

const tunnels = route.tunnels.map((t) => ({ edge: t.edge, s0l: r3(t.s0l), s1l: r3(t.s1l) }));

// Terrain height grid over the world tile (1750 m square, see world.ts).
const GRID_N = 97;
const WORLD = 1750;
const ground = [];
for (let j = 0; j < GRID_N; j++) {
  for (let i = 0; i < GRID_N; i++) {
    const x = -WORLD / 2 + (i / (GRID_N - 1)) * WORLD;
    const z = -WORLD / 2 + (j / (GRID_N - 1)) * WORLD;
    ground.push(r3(groundAt(x, z).y));
  }
}

const data = {
  mainLength: r3(route.length),
  step: STEP,
  mainLoop,
  edges,
  stations,
  tunnels,
  ground: { n: GRID_N, size: WORLD, heights: ground },
};
const out = path.join(root, ".route-export.json");
fs.writeFileSync(out, JSON.stringify(data));
console.log(`exported main=${mainLoop.length} samples len=${route.length.toFixed(0)}m edges=${edges.length} stations=${stations.length} tunnels=${tunnels.length} ground=${ground.length} -> ${out}`);
fs.rmSync(`${tmp}-track.mjs`); fs.rmSync(`${tmp}-scenery.mjs`);
