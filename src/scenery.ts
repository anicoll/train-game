import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { route, MOUNTAIN_LAKE } from "./track";
import type { Anchor, CrossingDef, TrainLoc } from "./track";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { mulberry32, skylineTexture, cloudTexture, glowTexture, leafTexture, grassBladeTexture, leafCardTexture, crossingMarkingTexture } from "./textures";
import { pbrMaterial } from "./pbr";

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Tunnel-2 exit portal s (edge-local on the mountain edge) for
// the lake corridor special in groundAt.
const _mtnS1l = route.tunnels.find((t) => t.edge === route.mountainEdge)?.s1l ?? Infinity;

export function groundAt(x: number, z: number): { y: number; d: number } {
  const near = route.nearestTrack(x, z);
  let h = 5.5 * Math.sin(x * 0.011 + 1.7) * Math.cos(z * 0.009 + 0.4)
    + 2.4 * Math.sin(x * 0.031) * Math.sin(z * 0.027 + 2.0)
    + 12 * smooth(480, 850, Math.hypot(x, z));
  // Seaside shore: west terrain slopes down to a -3.5 seabed
  // from x=-540 to -720.
  const westT = smooth(-540, -720, x);
  h = h * (1 - westT) + (-3.5) * westT;
  // Mountain lake basin: flat bed blended in over 0.75-1.25 of
  // the radius (natural ground here is 0-15 m, so a plain dip
  // would leave dry land). depth = bed depth below water.
  const R = MOUNTAIN_LAKE.radius;
  const lw = 1 - smooth(0.75 * R, 1.25 * R, Math.hypot(x - MOUNTAIN_LAKE.x, z - MOUNTAIN_LAKE.z));
  h = h * (1 - lw) + (MOUNTAIN_LAKE.waterY - MOUNTAIN_LAKE.depth) * lw;
  const flat = smooth(13, 42, near.d);
  let target = near.y - 0.06;
  // Mountain lake section only.
  const mtnLakeCorr = near.loc.edge === route.mountainEdge
    && near.loc.s > _mtnS1l - 15 && near.loc.s < route.mountainLakeS + 180;
  if (near.loc.edge === route.cityEdge || near.loc.edge === route.seasideEdge || mtnLakeCorr) {
    // City viaduct / seaside shore corridor: terrain stays
    // natural under elevated sections so piers and the beach show.
    const clr = near.y - h;
    target -= smooth(1.5, 3.5, clr) * clr;
  }
  return { y: flat * h + (1 - flat) * target, d: near.d };
}

export function approxGround(x: number, z: number): number {
  return groundAt(x, z).y;
}

// Below-sea scatter cut: nothing grows on the west seabed
// (x < -700 and ground under the -1.4 water plane).
function inSea(x: number, gy: number): boolean {
  return x < -700 && gy < -1.2;
}

// Per-span tunnel-hill ellipses (Phase 3c): span 0 is the main
// tunnel with the original axes (132 x 80 at the span mid
// point, computed from the edge loc so it matches the old
// scalar-mid ellipse); span 1 is tunnel 2 with axes scaled to
// its 120 m bore (len/2 + 48). Explicit caller axes scale
// proportionally per span, so the main-tunnel exclusion with
// any (alongSemi, perpSemi) is unchanged.
const _tunSpans = route.tunnels.map((span, i) => {
  const midLoc: TrainLoc = { edge: span.edge, s: (span.s0l + span.s1l) / 2, dir: 1 };
  return {
    mid: route.posAtLoc(midLoc, new THREE.Vector3()),
    tan: route.tanAtCanon(midLoc, new THREE.Vector3()),
    side: route.sideAt(midLoc, new THREE.Vector3()),
    along0: i === 0 ? 132 : (span.s1l - span.s0l) / 2 + 48,
    perp0: 80,
  };
});

// Master-ring positions (edge.s0 + edge-local s, wrapped) used by
// the lineside-clearance ring checks below.
const _ringS = (at: Anchor) => (route.edges[at.edge].s0 + at.s) % route.length;
const _stRing = route.stations.map((st) => _ringS(st.at));
const _crRing = route.crossings.map((c) => _ringS(c.at));
const _tunR0 = _ringS(route.tunnels[0].a0);
const _tunR1 = _ringS(route.tunnels[0].a1);
// Distance to the nearest track sample. Samples are metres apart, so
// this can read up to ~2 m more than the true gap to the rails.
const _d2t = (x: number, z: number) => route.nearestTrack(x, z).d;
// True inside any tunnel hill footprint (+margin) or the lake
// water area: scatter must stay out, or trees/boulders bury
// into the hill shells or stand in the lake.
export function inTunnelHill(x: number, z: number, alongSemi = 132, perpSemi = 80): boolean {
  const ldx = x - MOUNTAIN_LAKE.x;
  const ldz = z - MOUNTAIN_LAKE.z;
  if (ldx * ldx + ldz * ldz < 135 * 135) return true;
  for (const span of _tunSpans) {
    const rx = x - span.mid.x;
    const rz = z - span.mid.z;
    const along = rx * span.tan.x + rz * span.tan.z;
    const perp = rx * span.side.x + rz * span.side.z;
    const a = alongSemi * (span.along0 / 132);
    const p = perpSemi * (span.perp0 / 80);
    if ((along / a) * (along / a) + (perp / p) * (perp / p) < 1) return true;
  }
  return false;
}

// Oakham approach-corridor cut (Phase 3a perf fix): scatter
// within 400 m of Oakham station is removed (tufts/bushes/
// card trees/cones) and canopy trees within 350 m are cut
// to 20%, so the corridor's instanced buckets empty and stop
// drawing at the Oakham/J-East viewpoints. Hash-based where
// partial, like the Sunnybrook tuft trim.
const _oakPos = route.posAtLoc(route.stations.find((s) => s.name === "Oakham")!.at);
function oakCut(x: number, z: number, r: number): boolean {
  const dx = x - _oakPos.x;
  const dz = z - _oakPos.z;
  return dx * dx + dz * dz < r * r;
}

function oakHash(x: number, z: number): number {
  const hv = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return hv - Math.floor(hv);
}

export const WIND_TIME = { value: 0 };

function addWind(mat: THREE.MeshStandardMaterial, strength: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = WIND_TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          vec4 iPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float wPhase = iPos.x * 0.35 + iPos.z * 0.27;
          float wAmt = smoothstep(0.0, 1.4, transformed.y);
          transformed.x += (sin(uTime * 1.7 + wPhase) + 0.5 * sin(uTime * 3.1 + wPhase * 1.7)) * ${strength} * wAmt;
          transformed.z += cos(uTime * 1.3 + wPhase * 1.3) * ${strength} * 0.6 * wAmt;
        }`);
  };
  mat.customProgramCacheKey = () => "wind" + strength;
}

const GRID = 8;
const CELL = 220;
const CHUNKS = GRID * GRID;

function posSide(l: Anchor): [THREE.Vector3, THREE.Vector3] {
  return [route.posAtLoc(l), route.sideAt(l)];
}

function chunkOfXZ(x: number, z: number): number {
  const gx = Math.min(GRID - 1, Math.max(0, Math.floor((x + (GRID * CELL) / 2) / CELL)));
  const gz = Math.min(GRID - 1, Math.max(0, Math.floor((z + (GRID * CELL) / 2) / CELL)));
  return gz * GRID + gx;
}

function xformGeo(geo: THREE.BufferGeometry, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1),
  );
  geo.applyMatrix4(m);
  return geo;
}

function paintGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return geo;
}

interface Placed {
  m: THREE.Matrix4;
  c?: THREE.Color;
}

function makeBuckets(): Placed[][] {
  return Array.from({ length: CHUNKS }, () => []);
}

// Shared build-time scratch (builders run sequentially).
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();
const col = new THREE.Color();

function instancedFromBuckets(buckets: Placed[][], geo: THREE.BufferGeometry, mat: THREE.Material, cast = false): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = [];
  for (const b of buckets) {
    if (!b.length) continue;
    const im = new THREE.InstancedMesh(geo, mat, b.length);
    im.castShadow = cast;
    b.forEach((it, i) => {
      im.setMatrixAt(i, it.m);
      if (it.c) im.setColorAt(i, it.c);
    });
    out.push(im);
  }
  return out;
}

// Hides meshes further than limit metres from the viewer, for things
// that are only a pixel or two tall by then.
export function hideFar(meshes: THREE.Mesh[], limit: number, eye: THREE.Vector3): void {
  for (const m of meshes) m.visible = gapTo(m, eye) < limit;
}

function gapTo(m: THREE.Mesh, eye: THREE.Vector3): number {
  const o = m instanceof THREE.InstancedMesh ? m : m.geometry;
  if (!o.boundingSphere) o.computeBoundingSphere();
  return o.boundingSphere!.center.distanceTo(eye) - o.boundingSphere!.radius;
}

// Draws fewer of a chunk's trees the further off it is, one at a time so
// nothing pops: all of them within 400 m, down to 40% from 850 m.
function thinFar(meshes: THREE.InstancedMesh[], eye: THREE.Vector3): void {
  for (const im of meshes) {
    im.count = Math.ceil(im.instanceMatrix.count * THREE.MathUtils.clamp(1 - (gapTo(im, eye) - 400) / 750, 0.4, 1));
  }
}

interface CarRig {
  group: THREE.Group;
  dir: number;
  u: number;
  speed: number;
  slot: number;
  hop: number;
}

interface CrossingRig {
  at: Anchor;
  group: THREE.Group;
  px: number;
  py: number;
  pz: number;
  sideX: number;
  sideZ: number;
  barriers: THREE.Group[];
  lightMats: THREE.MeshStandardMaterial[];
  cars: CarRig[];
  active: boolean;
  angle: number;
}

export class Scenery {
  group = new THREE.Group();
  rain!: THREE.Points;
  private crossings: CrossingRig[] = [];
  private _tailLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
  private _flipLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
  private clouds: THREE.Sprite[] = [];
  private grassMeshes: THREE.InstancedMesh[] = [];
  private smallMeshes: THREE.InstancedMesh[] = []; // bushes, fences, poles, thin trunks
  private woodMeshes: THREE.InstancedMesh[] = []; // canopies
  private grassLimit = 300;
  private cityBlocks: Array<{ o: THREE.Object3D; x: number; z: number; r: number }> = [];
  private _gatePos = new THREE.Vector3();
  private todLamps: Array<[THREE.MeshStandardMaterial, number]> = [];
  private todWinMats: THREE.MeshStandardMaterial[] = [];
  private cloudMats: THREE.SpriteMaterial[] = [];
  private todMul = 1;
  private time = 0;
  private rainPos!: Float32Array;

  // Chunked build: yields between major steps so the title HUD paints and
  // weak browsers keep making progress instead of blocking on one task.
  async build(yieldFrame: () => Promise<void>): Promise<void> {
    this.buildClouds();
    await yieldFrame();
    this.buildFields();
    await yieldFrame();
    this.buildTrees();
    await yieldFrame();
    this.buildCardTrees();
    await yieldFrame();
    this.buildBushes();
    await yieldFrame();
    this.buildGrassTufts();
    await yieldFrame();
    this.buildBoulders();
    await yieldFrame();
    this.buildTownAt(route.stations.findIndex((s) => s.name === "Riverton"), 24, 200, 808, 78);
    await yieldFrame();
    this.buildTownAt(route.stations.findIndex((s) => s.name === "Oakham"), 13, 150, 909, 66);
    await yieldFrame();
    this.buildTownAt(route.stations.findIndex((s) => s.name === "Hillcrest"), 11, 140, 1010, 72);
    await yieldFrame();
    // Branch-station villages, distance-gated via
    // cityBlocks like the city blocks (visible within 250+r m).
    for (const [name, count, spread, seed, dist] of [
      ["Eastfield", 8, 110, 1111, 70],
      ["Falls Halt", 6, 90, 1212, 62],
      ["Pier Head", 7, 90, 1313, 75],
      ["City Central", 14, 170, 1414, 60],
    ] as Array<[string, number, number, number, number]>) {
      this.buildTownAt(route.stations.findIndex((s) => s.name === name), count, spread, seed, dist, 1);
      await yieldFrame();
    }
    this.buildSkyline();
    await yieldFrame();
    this.buildSkylineWest();
    await yieldFrame();
    this.buildCityBlocks();
    await yieldFrame();
    this.buildTelegraphPoles();
    await yieldFrame();
    this.buildLinesideFence();
    await yieldFrame();
    this.buildSignals();
    await yieldFrame();
    for (const c of route.crossings) {
      this.buildCrossing(c);
      await yieldFrame();
    }
    this.buildRain();
  }

  private buildClouds(): void {
    const rnd = mulberry32(7);
    for (let i = 0; i < 28; i++) {
      const tex = cloudTexture(20 + i);
      const cm = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
      this.cloudMats.push(cm);
      const sp = new THREE.Sprite(cm);
      sp.position.set(-900 + rnd() * 1800, 150 + rnd() * 90, -900 + rnd() * 1800);
      sp.scale.set(180 + rnd() * 180, 60 + rnd() * 50, 1);
      this.clouds.push(sp);
      this.group.add(sp);
    }
  }

  private onRoad(x: number, z: number): boolean {
    for (const c of route.crossings) {
      const p = route.posAtLoc(c.at);
      const side = route.sideAt(c.at);
      const dx = x - p.x;
      const dz = z - p.z;
      const along = dx * side.x + dz * side.z;
      const perp = dx * -side.z + dz * side.x;
      if (Math.abs(along) < 78 && Math.abs(perp) < 7) return true;
    }
    return false;
  }

  // Branch scatter: shared candidate+skip body
  // for the tree/bush/tuft branch loops. Edge pick weighted
  // city .34 / mountain .30 / seaside .14 / Eastfield .14 /
  // spur .08; off is a power-law lateral; skips tunnel, station
  // platform window (60 behind / 15 past anchor, platform side),
  // tunnel hill, roads, sea and anything nearer than minD to
  // any track. place(l, off, x, z, gy) returns false on its skips.

  private branchScatter(rnd: () => number, count: number, base: number, span: number, pow: number, minD: number, place: (l: TrainLoc, off: number, x: number, z: number, gy: number) => boolean): void {
    let placed = 0;
    let guard = 0;
    while (placed < count && guard++ < count * 20) {
      const er = rnd();
      const edge = er < 0.34 ? route.cityEdge : er < 0.64 ? route.mountainEdge : er < 0.78 ? route.seasideEdge : er < 0.92 ? route.branchEdge : route.spurEdge;
      const l: TrainLoc = { edge, s: rnd() * route.edges[edge].length, dir: 1 };
      const off = (base + span * Math.pow(rnd(), pow)) * (rnd() > 0.5 ? 1 : -1);
      if (route.inTunnel(l)) continue;
      const sgn: 1 | -1 = off > 0 ? 1 : -1;
      let onPlat = false;
      for (const st of route.stations) {
        if (st.at.edge !== l.edge || st.side !== sgn) continue;
        const ds = l.s - st.at.s;
        if (ds >= -60 && ds <= 15) { onPlat = true; break; }
      }
      if (onPlat) continue;
      const [p, side] = posSide(l);
      const x = p.x + side.x * off;
      const z = p.z + side.z * off;
      if (inTunnelHill(x, z) || this.onRoad(x, z)) continue;
      const gy = approxGround(x, z);
      if (inSea(x, gy)) continue;
      if (_d2t(x, z) < minD) continue;
      if (place(l, off, x, z, gy)) placed++;
    }
  }


  private buildTrees(): void {
    const rnd = mulberry32(4242);
    const trunkGeo = new THREE.CylinderGeometry(0.17, 0.3, 2.6, 6);
    trunkGeo.translate(0, 1.3, 0);
    const canopyGeo = (() => {
      const parts: THREE.BufferGeometry[] = [];
      const blob = (r: number, ox: number, oy: number, oz: number, seed: number) => {
        const geo = new THREE.IcosahedronGeometry(r, 1);
        const pp = geo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pp.count; i++) {
          const vx = pp.getX(i); const vy = pp.getY(i); const vz = pp.getZ(i);
          const len = Math.hypot(vx, vy, vz) || 1;
          const dx = vx / len; const dy = vy / len; const dz = vz / len;
          const f = 0.92 + 0.16 * Math.sin(dx * 12.9 + dy * 7.7 + dz * 9.3 + seed)
            + 0.1 * Math.sin(dx * 23.1 - dz * 17.3 + seed * 2.0);
          pp.setXYZ(i, vx * f, vy * f * 0.85, vz * f);
        }
        geo.translate(ox, oy, oz);
        parts.push(geo);
      };
      blob(1.55, 0, 0.55, 0, 5);
      blob(1.12, 1.05, -0.1, 0.35, 9);
      const merged = mergeVertices(mergeGeometries(parts)!);
      merged.computeVertexNormals();
      return merged;
    })();
    const N = 380;
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.95 });
    const canopyMat = new THREE.MeshStandardMaterial({ map: leafTexture(), roughness: 0.95 });
    addWind(canopyMat, 0.05);
    const trunkBuckets = makeBuckets();
    const canopyBuckets = makeBuckets();
    // Trackside placement body shared by the main-loop second
    // pass and the branch pass below; activeRnd swaps streams
    // for the branch pass so existing placements do not move.
    let activeRnd: () => number = rnd;
    const plant = (l: TrainLoc, off: number): boolean => {
      const [p, side] = posSide(l);
      const x = p.x + side.x * off;
      const z = p.z + side.z * off;
      if (inTunnelHill(x, z) || _d2t(x, z) < 8) return false;
      if (this.onRoad(x, z)) return false;
      if (oakCut(x, z, 350) && oakHash(x, z) < 0.8) return false;
      const gy = approxGround(x, z);
      if (inSea(x, gy)) return false;
      const sc = 1.0 + activeRnd() * 1.3;
      e.set(0, activeRnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      const b = chunkOfXZ(x, z);
      m4.compose(new THREE.Vector3(x, gy - 0.1, z), q, new THREE.Vector3(sc, sc, sc));
      trunkBuckets[b].push({ m: m4.clone() });
      m4.compose(new THREE.Vector3(x, gy + 2.35 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + activeRnd() * 0.35), sc));
      col.setHSL(0.25 + activeRnd() * 0.05, 0.28 + activeRnd() * 0.14, 0.52 + activeRnd() * 0.24);
      canopyBuckets[b].push({ m: m4.clone(), c: col.clone() });
      return true;
    };
    let placed = 0;
    let guard = 0;
    while (placed < N && guard++ < N * 30) {
      const x = -780 + rnd() * 1560;
      const z = -780 + rnd() * 1560;
      const near = route.nearestTrack(x, z);
      if (near.d < 15) continue;
      if (inTunnelHill(x, z)) continue;
      if (this.onRoad(x, z)) continue;
      if (oakCut(x, z, 350) && oakHash(x, z) < 0.8) continue;
      const gy = approxGround(x, z);
      if (inSea(x, gy)) continue;
      const sc = 1.0 + rnd() * 1.25;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      const b = chunkOfXZ(x, z);
      m4.compose(new THREE.Vector3(x, gy - 0.1, z), q, new THREE.Vector3(sc, sc, sc));
      trunkBuckets[b].push({ m: m4.clone() });
      m4.compose(new THREE.Vector3(x, gy + 2.35 * sc, z), q, new THREE.Vector3(sc, sc * (0.9 + rnd() * 0.35), sc));
      col.setHSL(0.25 + rnd() * 0.05, 0.28 + rnd() * 0.14, 0.52 + rnd() * 0.24);
      canopyBuckets[b].push({ m: m4.clone(), c: col.clone() });
      placed++;
      if (placed >= 240) break;
    }
    while (placed < N) {
      const sPos = rnd() * route.length;
      const l = route.locAtS(sPos);
      const off = (10 + rnd() * 20) * (rnd() > 0.5 ? 1 : -1);
      if (plant(l, off)) placed++;
    }
    // Branch pass: 260 more beside the branches,
    // own seed so existing placements do not move.
    activeRnd = mulberry32(9191);
    this.branchScatter(activeRnd, 260, 11, 34, 1.4, 9, (l, off) => plant(l, off));
    this.addAll(instancedFromBuckets(trunkBuckets, trunkGeo, trunkMat), false, true);
    this.addAll(instancedFromBuckets(canopyBuckets, canopyGeo, canopyMat));
    const coneGeo = (() => {
      const tiers: THREE.BufferGeometry[] = [];
      const tier = (r: number, h: number, y: number) => {
        const cg = new THREE.ConeGeometry(r, h, 8);
        cg.translate(0, y, 0);
        tiers.push(cg);
      };
      tier(1.55, 2.6, 1.3);
      tier(1.18, 2.2, 3.0);
      tier(0.78, 1.9, 4.5);
      return mergeGeometries(tiers)!;
    })();
    const coneMat = new THREE.MeshStandardMaterial({ map: leafTexture(), color: 0x8fae86, roughness: 0.95 });
    addWind(coneMat, 0.03);
    const coneBuckets = makeBuckets();
    let pc = 0;
    guard = 0;
    while (pc < 230 && guard++ < 8000) {
      const x = -780 + rnd() * 1560;
      const z = -780 + rnd() * 1560;
      const near = route.nearestTrack(x, z);
      if (near.d < 15 || this.onRoad(x, z) || inTunnelHill(x, z)) continue;
      if (oakCut(x, z, 400)) { pc++; continue; }
      const gy = approxGround(x, z);
      if (inSea(x, gy)) { pc++; continue; }
      const sc = 0.9 + rnd() * 1.2;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy + 0.9 * sc, z), q, new THREE.Vector3(sc, sc, sc));
      coneBuckets[chunkOfXZ(x, z)].push({ m: m4.clone() });
      pc++;
    }
    this.addAll(instancedFromBuckets(coneBuckets, coneGeo, coneMat));
  }

  private buildGrassTufts(): void {
    const rnd = mulberry32(777);
    const planeA = new THREE.PlaneGeometry(0.95, 0.8);
    planeA.translate(0, 0.38, 0);
    const planeB = planeA.clone();
    planeB.rotateY(Math.PI / 2);
    const tuftGeo = mergeGeometries([planeA, planeB])!;
    const tuftMat = new THREE.MeshStandardMaterial({
      map: grassBladeTexture(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1,
    });
    addWind(tuftMat, 0.13);
    const COUNT = 12500;
    const buckets = makeBuckets();
    const dropTuft = (r: () => number, x: number, z: number, gy: number) => {
      const sc = 0.55 + r() * 0.75;
      e.set(0, r() * Math.PI, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.03, z), q, new THREE.Vector3(sc, sc, sc));
      const tint = 0.72 + r() * 0.4;
      col.setHSL(0.24 + r() * 0.04, 0.4, tint);
      buckets[chunkOfXZ(x, z)].push({ m: m4.clone(), c: col.clone() });
    };
    let placed = 0;
    let guard = 0;
    // Start/Oakham-viewpoint trims (Phase 2b1/3a): branch + city
    // geometry in view from Sunnybrook/Oakham added calls/tris
    // over budget; tufts within 650 m of Sunnybrook are cut to
    // 20% (hash-based) and tufts within 350 m of Oakham station
    // (approach corridor) are removed, which empties the
    // corridor tuft buckets that otherwise draw at Oakham.
    const sunnyPos = route.posAtLoc(route.stations[0].at);
    while (placed < COUNT && guard++ < COUNT * 6) {
      const sPos = rnd() * route.length;
      const l = route.locAtS(sPos);
      const [pp, side] = posSide(l);
      const off = (2.5 + 30 * Math.pow(rnd(), 1.9)) * (rnd() > 0.5 ? 1 : -1);
      const x = pp.x + side.x * off;
      const z = pp.z + side.z * off;
      if (route.inTunnel(l) || inTunnelHill(x, z)) continue;
      if (this.onRoad(x, z)) continue;
      const dx0 = x - sunnyPos.x;
      const dz0 = z - sunnyPos.z;
      if (dx0 * dx0 + dz0 * dz0 < 650 * 650) {
        if (oakHash(x, z) < 0.8) { placed++; continue; }
      }
      if (oakCut(x, z, 400) || _d2t(x, z) < 4.3) { placed++; continue; }
      const gy = approxGround(x, z);
      if (inSea(x, gy)) { placed++; continue; }
      dropTuft(rnd, x, z, gy);
      placed++;
    }
    // Branch pass: 3600 extra beside the branches,
    // own seed; kept clear of the rails.
    const brnd = mulberry32(3838);
    this.branchScatter(brnd, 3600, 3.4, 22, 1.9, 4.3, (l, off, x, z, gy) => { dropTuft(brnd, x, z, gy); return true; });
    this.grassMeshes = instancedFromBuckets(buckets, tuftGeo, tuftMat);
    this.addAll(this.grassMeshes, true);
  }

  private buildCardTrees(): void {
    const rnd = mulberry32(31415);
    const cardParts: THREE.BufferGeometry[] = [];
    for (const ry of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      const pl = new THREE.PlaneGeometry(5.4, 4.8);
      pl.translate(0, 4.4, 0);
      pl.rotateY(ry);
      cardParts.push(pl);
    }
    const cardGeo = mergeGeometries(cardParts)!;
    const cardMat = new THREE.MeshStandardMaterial({
      map: leafCardTexture(), alphaTest: 0.38, side: THREE.DoubleSide, roughness: 0.95,
    });
    addWind(cardMat, 0.16);
    const COUNT = 820;
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.3, 3.0, 7);
    trunkGeo.translate(0, 1.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4f3d2c, roughness: 0.95 });
    const cardBuckets = makeBuckets();
    const trunkBuckets = makeBuckets();
    let placed = 0;
    let guard = 0;
    while (placed < COUNT && guard++ < COUNT * 30) {
      let x: number;
      let z: number;
      if (rnd() < 0.7) {
        const sPos = rnd() * route.length;
        const l = route.locAtS(sPos);
        const [pp, side] = posSide(l);
        const off = (12 + 52 * Math.pow(rnd(), 1.4)) * (rnd() > 0.5 ? 1 : -1);
        x = pp.x + side.x * off;
        z = pp.z + side.z * off;
        if (route.inTunnel(l) || route.nearTunnelAhead(l, 30)) continue;
      } else {
        x = -760 + rnd() * 1520;
        z = -760 + rnd() * 1520;
        if (_d2t(x, z) < 24) continue;
      }
      if (inTunnelHill(x, z)) continue;
      if (this.onRoad(x, z)) continue;
      if (_d2t(x, z) < 13) continue;
      if (oakCut(x, z, 400)) { placed++; continue; }
      const gy = approxGround(x, z);
      if (inSea(x, gy)) { placed++; continue; }
      const sc = 0.85 + rnd() * 0.9;
      e.set(0, rnd() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.08, z), q, new THREE.Vector3(sc, sc * (0.95 + rnd() * 0.3), sc));
      const b = chunkOfXZ(x, z);
      col.setHSL(0.25 + rnd() * 0.05, 0.32 + rnd() * 0.16, 0.55 + rnd() * 0.3);
      cardBuckets[b].push({ m: m4.clone(), c: col.clone() });
      trunkBuckets[b].push({ m: m4.clone() });
      placed++;
    }
    this.addAll(instancedFromBuckets(cardBuckets, cardGeo, cardMat));
    this.addAll(instancedFromBuckets(trunkBuckets, trunkGeo, trunkMat, true), false, true);
  }

  private buildBoulders(): void {
    // One known model (pre-decimated offline, 66k -> 1.6k tris), so its
    // buffer is read directly: float positions, normals and uvs for 2747
    // vertices, then 4839 32-bit indices, as listed in the .gltf beside it.
    const base = `${import.meta.env.BASE_URL}models/boulder_01/`;
    void fetch(`${base}boulder_01.bin`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((buf) => {
      const rnd = mulberry32(2718);
      const geo = new THREE.BufferGeometry();
      const f32 = (at: number, size: number) => new THREE.BufferAttribute(new Float32Array(buf, at, 2747 * size), size);
      geo.setAttribute("position", f32(0, 3));
      geo.setAttribute("normal", f32(32964, 3));
      geo.setAttribute("uv", f32(65928, 2));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, 87904, 4839), 1));
      const tl = new THREE.TextureLoader();
      const tex = (name: string) => {
        const t = tl.load(`${base}textures/boulder_01_${name}_1k.jpg`);
        t.flipY = false;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      };
      const map = tex("diff");
      map.colorSpace = THREE.SRGBColorSpace;
      const src = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        map, normalMap: tex("nor_gl"), normalScale: new THREE.Vector2(1, -1),
        roughnessMap: tex("arm"), metalness: 0, side: THREE.DoubleSide,
      }));
      src.castShadow = true;
      src.receiveShadow = true;
      let placed = 0;
      let guard = 0;
      while (placed < 7 && guard++ < 300) {
        const sPos = rnd() * route.length;
        const l = route.locAtS(sPos);
        const [pp, side] = posSide(l);
        const off = (16 + rnd() * 55) * (rnd() > 0.5 ? 1 : -1);
        const x = pp.x + side.x * off;
        const z = pp.z + side.z * off;
        if (inTunnelHill(x, z)) continue;
        if (this.onRoad(x, z)) continue;
        const clone = src.clone();
        const sc = 0.5 + rnd() * 1.1;
        clone.scale.setScalar(sc);
        clone.rotation.y = rnd() * Math.PI * 2;
        clone.position.set(x, approxGround(x, z) - 0.12 * sc, z);
        this.group.add(clone);
        placed++;
      }
    }).catch(() => { /* boulders are dressing; absence is fine */ });
  }

  private addAll(meshes: THREE.InstancedMesh[], shadow = false, small = false): void {
    for (const im of meshes) im.receiveShadow = shadow;
    (small ? this.smallMeshes : this.woodMeshes).push(...meshes);
    this.group.add(...meshes);
  }

  setGrassVisible(v: boolean): void {
    this.grassLimit = v ? 300 : -Infinity;
  }

  setCloudsVisible(v: boolean): void {
    for (const c of this.clouds) c.visible = v;
  }

  applyTod(mul: number): void {
    this.todMul = mul;
    for (const [m, b] of this.todLamps) m.emissiveIntensity = b * mul;
    const w = Math.max(0, mul - 1) * 0.45;
    for (const m of this.todWinMats) m.emissiveIntensity = w;
    const k = Math.min(1, Math.max(0, (mul - 1) / 2));
    for (const m of this.cloudMats) m.opacity = 0.9 * (1 - 0.65 * k);
  }

  private buildTownAt(stIdx: number, houseCount: number, spread: number, seed: number, dist: number, sideSign?: 1 | -1): void {
    const rnd = mulberry32(seed);
    const st2 = route.stations[stIdx];
    const [sp, side] = posSide(st2.at);
    const outward = sideSign ?? (sp.x * side.x + sp.z * side.z >= 0 ? 1 : -1);
    const cx = sp.x + side.x * outward * dist;
    const cz = sp.z + side.z * outward * dist;
    const town = new THREE.Group();
    const wallMats = ["painted_plaster_wall", "grey_plaster_02", "brick_4", "painted_plaster_wall"].map((t, i) =>
      pbrMaterial(t, { rx: 2, ry: 1, withRoughMap: false, rough: 0.92, ...(i === 3 ? { color: 0xe6d3ae } : {}) }));
    const roofMat = pbrMaterial("clay_roof_tiles", { rx: 6, ry: 2 });
    const windowMats: THREE.Matrix4[] = [];
    const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3d6034, roughness: 0.95 });
    const wallGeos: THREE.BufferGeometry[][] = wallMats.map(() => []);
    const roofGeos: THREE.BufferGeometry[] = [];
    const hedgeGeos: THREE.BufferGeometry[] = [];
    const chimGeos: THREE.BufferGeometry[] = [];
    let houses = 0;
    let guard = 0;
    while (houses < houseCount && guard++ < 1200) {
      const x = cx + (rnd() - 0.5) * spread;
      const z = cz + (rnd() - 0.5) * spread;
      if (_d2t(x, z) < 26 || this.onRoad(x, z) || inTunnelHill(x, z)) continue;
      const gy = approxGround(x, z);
      if (inSea(x, gy)) continue;
      const w = 6 + rnd() * 4;
      const h = 3 + rnd() * 2.4;
      const d = 6 + rnd() * 3.5;
      const rotY = (rnd() > 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.35;
      const houseM = new THREE.Matrix4().compose(
        new THREE.Vector3(x, gy, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      const variant = (rnd() * wallMats.length) | 0;
      const baseGeo = new RoundedBoxGeometry(w, h, d, 2, 0.07);
      baseGeo.translate(0, h / 2, 0);
      baseGeo.applyMatrix4(houseM);
      wallGeos[variant].push(baseGeo);
      const roofGeo = new THREE.ConeGeometry(Math.max(w, d) * 0.78, 1.8 + rnd() * 1.1, 4);
      roofGeo.rotateY(Math.PI / 4);
      roofGeo.scale(w / Math.max(w, d), 1, d / Math.max(w, d));
      roofGeo.translate(0, h + 1.0, 0);
      roofGeo.applyMatrix4(houseM);
      roofGeos.push(roofGeo);
      if (rnd() > 0.4) {
        const chimGeo = new THREE.BoxGeometry(0.55, 1.2, 0.55);
        chimGeo.translate(w * 0.28, h + 1.5, 0);
        chimGeo.applyMatrix4(houseM);
        chimGeos.push(chimGeo);
      }
      const hedgeGeo = new THREE.BoxGeometry(w * 0.9, 0.8, 0.5);
      hedgeGeo.translate(0, 0.4, d / 2 + 1.6);
      hedgeGeo.applyMatrix4(houseM);
      hedgeGeos.push(hedgeGeo);
      for (const faceSign of [1, -1]) {
        for (const wx of [-w * 0.28, w * 0.28]) {
          for (const wy of [h * 0.36, h * 0.68]) {
            const local = new THREE.Matrix4().compose(
              new THREE.Vector3(wx, wy, faceSign * (d / 2 + 0.04)),
              new THREE.Quaternion().setFromEuler(new THREE.Euler(0, faceSign > 0 ? 0 : Math.PI, 0)),
              new THREE.Vector3(1, 1, 1),
            );
            windowMats.push(new THREE.Matrix4().multiplyMatrices(houseM, local));
          }
        }
      }
      houses++;
    }
    wallGeos.forEach((parts, i) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(parts)!, wallMats[i]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      town.add(mesh);
    });
    if (roofGeos.length) {
      const roofs = new THREE.Mesh(mergeGeometries(roofGeos)!, roofMat);
      roofs.castShadow = true;
      town.add(roofs);
    }
    if (chimGeos.length) town.add(new THREE.Mesh(mergeGeometries(chimGeos)!, new THREE.MeshStandardMaterial({ color: 0x8a5a48, roughness: 0.9 })));
    if (hedgeGeos.length) {
      const hedges = new THREE.Mesh(mergeGeometries(hedgeGeos)!, hedgeMat);
      hedges.receiveShadow = true;
      town.add(hedges);
    }
    const winMat = new THREE.MeshStandardMaterial({ color: 0x1e2c38, roughness: 0.08, metalness: 0.1, emissive: 0xffca7a, emissiveIntensity: 0 });
    this.todWinMats.push(winMat);
    const winInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.95, 1.25, 0.07), winMat, windowMats.length);
    windowMats.forEach((m, i) => winInst.setMatrixAt(i, m));
    town.add(winInst);
    this.group.add(town);
    // Branch villages (sideSign given) are distance-gated like
    // the city blocks: visible within 250+r m of the centre.
    if (sideSign !== undefined) this.cityBlocks.push({ o: town, x: cx, z: cz, r: 100 });
  }

  // Shared skyline band (NE + west skylines): instanced tower
  // boxes with the skyline texture; identical draw order keeps
  // both bands' placements unchanged.
  private skylineBand(seed: number, cx: number, cz: number, variants: number, count: number, sx: number, sz: number, w0: number, wSpan: number, h0: number, hSpan: number, texBase: number, texStep: number): void {
    const rnd = mulberry32(seed);
    q.identity();
    for (let v = 0; v < variants; v++) {
      const mat = new THREE.MeshStandardMaterial({
        map: skylineTexture(texBase + v * texStep), color: 0xb9cbdd, roughness: 0.85,
        emissive: 0x8899aa, emissiveMap: skylineTexture(texBase + v * texStep), emissiveIntensity: 0.22,
      });
      this.todLamps.push([mat, 0.22]);
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, count);
      for (let i = 0; i < count; i++) {
        const x = cx + (rnd() - 0.5) * sx;
        const z = cz + (rnd() - 0.5) * sz;
        const w = w0 + rnd() * wSpan;
        const h = h0 + rnd() * rnd() * hSpan;
        const gy = approxGround(x, z);
        m4.compose(new THREE.Vector3(x, gy + h / 2 - 4, z), q, new THREE.Vector3(w, h, w * (0.7 + rnd() * 0.5)));
        inst.setMatrixAt(i, m4);
      }
      this.group.add(inst);
    }
  }

  private buildSkyline(): void {
    this.skylineBand(2024, 820, -740, 3, 20, 420, 320, 20, 22, 38, 115, 300, 13);
  }

  // Near-terminus city blocks by City Central: two instanced
  // meshes (24 boxes total) with the skyline texture, on the
  // skyline side of the station, always >=32 m from any track.
  private buildCityBlocks(): void {
    const st = route.stations.find((s) => s.name === "City Central")!;
    const anchorLoc: TrainLoc = { edge: st.at.edge, s: st.at.s, dir: 1 };
    const base = route.posAt(anchorLoc, new THREE.Vector3());
    const sd = route.sideAt(anchorLoc, new THREE.Vector3());
    const tn = route.tanAtCanon(anchorLoc, new THREE.Vector3());
    const dirx = sd.x * st.side;
    const dirz = sd.z * st.side;
    const rnd = mulberry32(602210);
    for (const [seed, count] of [[313, 12], [326, 12]] as Array<[number, number]>) {
      const mat = new THREE.MeshStandardMaterial({
        map: skylineTexture(seed), color: 0xb9cbdd, roughness: 0.85,
        emissive: 0x8899aa, emissiveMap: skylineTexture(seed), emissiveIntensity: 0.22,
      });
      this.todLamps.push([mat, 0.22]);
      const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, count);
      let placed = 0;
      let guard = 0;
      while (placed < count && guard++ < 400) {
        const along = (rnd() - 0.5) * 190;
        const out = 38 + rnd() * 78;
        const x = base.x + dirx * out + tn.x * along;
        const z = base.z + dirz * out + tn.z * along;
        if (_d2t(x, z) < 32) continue;
        const w = 16 + rnd() * 16;
        const h = 22 + rnd() * rnd() * 55;
        const gy = approxGround(x, z);
        e.set(0, (rnd() - 0.5) * 0.6, 0);
        q.setFromEuler(e);
        m4.compose(new THREE.Vector3(x, gy + h / 2 - 3, z), q, new THREE.Vector3(w, h, w * (0.7 + rnd() * 0.5)));
        inst.setMatrixAt(placed, m4);
        placed++;
      }
      inst.count = placed;
      inst.computeBoundingSphere();
      inst.frustumCulled = true;
      this.group.add(inst);
      const bs = inst.boundingSphere;
      if (bs) this.cityBlocks.push({ o: inst, x: bs.center.x, z: bs.center.z, r: bs.radius });
    }
  }

  private ringDiff(a: number, b: number): number {
    let fwd = (b - a) % route.length;
    if (fwd < 0) fwd += route.length;
    return Math.min(fwd, route.length - fwd);
  }

  private linesideClear(s: number): boolean {
    for (const r of _stRing) if (this.ringDiff(s, r) < 55) return false;
    for (const r of _crRing) if (this.ringDiff(s, r) < 13) return false;
    if (s > _tunR0 - 6 && s < _tunR1 + 6) return false;
    return true;
  }

  private buildFields(): void {
    const rnd = mulberry32(5150);
    const palette = [0x9db45c, 0xd3ac4e, 0x7d5c3d, 0xa9bd5f, 0x6f9a52, 0xdcc26a];
    const parts: THREE.BufferGeometry[] = [];
    let accepted = 0;
    let guard = 0;
    while (accepted < 44 && guard++ < 700) {
      const x = -720 + rnd() * 1440;
      const z = -720 + rnd() * 1440;
      if (_d2t(x, z) < 42) continue;
      if (inTunnelHill(x, z, 175, 120)) continue;
      if (this.onRoad(x, z)) continue;
      if (Math.hypot(x - 820, z + 740) < 230 || Math.hypot(x + 780, z + 560) < 210) continue;
      if (x < -620 && approxGround(x, z) < -1.0) continue;
      const w = 75 + rnd() * 55;
      const d = 55 + rnd() * 45;
      const geo = new THREE.PlaneGeometry(w, d, 5, 5);
      geo.rotateX(-Math.PI / 2);
      geo.rotateY(rnd() * Math.PI);
      geo.translate(x, 0, z);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const base = new THREE.Color(palette[(rnd() * palette.length) | 0]);
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const wx = pos.getX(i);
        const wz = pos.getZ(i);
        pos.setY(i, approxGround(wx, wz) + 0.06);
        col.copy(base).multiplyScalar(0.94 + rnd() * 0.12);
        colors[i * 3] = col.r;
        colors[i * 3 + 1] = col.g;
        colors[i * 3 + 2] = col.b;
      }
      geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      parts.push(geo);
      accepted++;
    }
    if (!parts.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildBushes(): void {
    const rnd = mulberry32(6262);
    const geo = new THREE.IcosahedronGeometry(0.8, 1);
    const pp = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pp.count; i++) {
      const vx = pp.getX(i);
      const vy = pp.getY(i);
      const vz = pp.getZ(i);
      const len = Math.hypot(vx, vy, vz) || 1;
      const f = 0.9 + 0.18 * Math.sin((vx / len) * 11.1 + (vz / len) * 8.3 + 3.7);
      pp.setXYZ(i, vx * f, vy * f * 0.62, vz * f);
    }
    geo.translate(0, 0.45, 0);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: leafTexture(), roughness: 0.95 });
    addWind(mat, 0.04);
    const buckets = makeBuckets();
    const dropBush = (r: () => number, x: number, z: number, gy: number) => {
      const sc = 0.7 + r() * 1.5;
      e.set(0, r() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.05, z), q, new THREE.Vector3(sc, sc * (0.8 + r() * 0.4), sc));
      col.setHSL(0.25 + r() * 0.05, 0.32 + r() * 0.14, 0.3 + r() * 0.18);
      buckets[chunkOfXZ(x, z)].push({ m: m4.clone(), c: col.clone() });
    };
    let placed = 0;
    let guard = 0;
    while (placed < 800 && guard++ < 800 * 20) {
      let x: number;
      let z: number;
      if (rnd() < 0.72) {
        const sPos = rnd() * route.length;
        const l = route.locAtS(sPos);
        const [p, side] = posSide(l);
        const off = (6 + 36 * Math.pow(rnd(), 1.5)) * (rnd() > 0.5 ? 1 : -1);
        x = p.x + side.x * off;
        z = p.z + side.z * off;
        if (route.inTunnel(l) && Math.abs(off) < 18) continue;
        let nearStation = false;
        for (const r of _stRing) if (this.ringDiff(sPos, r) < 26) { nearStation = true; break; }
        if (nearStation) continue;
      } else {
        x = -760 + rnd() * 1520;
        z = -760 + rnd() * 1520;
        if (_d2t(x, z) < 14) continue;
      }
      if (inTunnelHill(x, z)) continue;
      if (this.onRoad(x, z) || _d2t(x, z) < 4) continue;
      if (oakCut(x, z, 400)) { placed++; continue; }
      const gy = approxGround(x, z);
      if (inSea(x, gy)) continue;
      dropBush(rnd, x, z, gy);
      placed++;
    }
    // Branch pass: 260 extra beside the branches,
    // own seed so existing placements do not move.
    const brnd = mulberry32(1717);
    this.branchScatter(brnd, 260, 6, 26, 1.5, 9, (l, off, x, z, gy) => { dropBush(brnd, x, z, gy); return true; });
    this.addAll(instancedFromBuckets(buckets, geo, mat), true, true);
  }

  private buildSkylineWest(): void {
    this.skylineBand(7777, -780, -560, 2, 12, 300, 240, 18, 20, 30, 85, 700, 29);
  }

  private buildTelegraphPoles(): void {
    const poleGeo = (() => {
      const parts: THREE.BufferGeometry[] = [];
      const pole = new THREE.CylinderGeometry(0.09, 0.14, 6.6, 6);
      pole.translate(0, 3.3, 0);
      parts.push(pole);
      const arm1 = new THREE.BoxGeometry(1.8, 0.12, 0.12);
      arm1.translate(0, 6.05, 0);
      parts.push(arm1);
      const arm2 = new THREE.BoxGeometry(1.4, 0.11, 0.11);
      arm2.translate(0, 5.55, 0);
      parts.push(arm2);
      return mergeGeometries(parts)!;
    })();
    const mat = new THREE.MeshStandardMaterial({ color: 0x5d4a36, roughness: 0.95 });
    const buckets = makeBuckets();
    const tops: Array<{ s: number; ends: THREE.Vector3[] }> = [];
    for (let s = 2; s < route.length; s += 47) {
      if (!this.linesideClear(s)) continue;
      const l = route.locAtS(s);
      const [p, sd] = posSide(l);
      const x = p.x - sd.x * 7.4;
      const z = p.z - sd.z * 7.4;
      if (_d2t(x, z) < 4) continue;
      const gy = approxGround(x, z);
      e.set(0, Math.atan2(-sd.z, sd.x), 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(x, gy - 0.1, z), q, new THREE.Vector3(1, 1, 1));
      buckets[chunkOfXZ(x, z)].push({ m: m4.clone() });
      const ends: THREE.Vector3[] = [];
      for (const [lat, h] of [[-0.8, 6.05], [0.8, 6.05], [-0.6, 5.55], [0.6, 5.55]] as Array<[number, number]>) {
        ends.push(new THREE.Vector3(x + sd.x * lat, gy + h, z + sd.z * lat));
      }
      tops.push({ s, ends });
    }
    this.addAll(instancedFromBuckets(buckets, poleGeo, mat, true), false, true);
    const pts: number[] = [];
    for (let i = 1; i < tops.length; i++) {
      const a = tops[i - 1];
      const b = tops[i];
      if (b.s - a.s > 70) continue;
      for (let w = 0; w < 4; w++) {
        const pa = a.ends[w];
        const pb = b.ends[w];
        const SEG = 5;
        let prev: THREE.Vector3 | null = null;
        for (let k = 0; k <= SEG; k++) {
          const t = k / SEG;
          const sag = Math.sin(Math.PI * t) * (b.s - a.s) * 0.022;
          const cur = new THREE.Vector3(
            pa.x + (pb.x - pa.x) * t,
            pa.y + (pb.y - pa.y) * t - sag,
            pa.z + (pb.z - pa.z) * t,
          );
          if (prev) pts.push(prev.x, prev.y, prev.z, cur.x, cur.y, cur.z);
          prev = cur;
        }
      }
    }
    if (!pts.length) return;
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
    const wires = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x15171a, transparent: true, opacity: 0.55 }));
    wires.frustumCulled = false;
    this.group.add(wires);
  }

  private buildLinesideFence(): void {
    const step = 3.8;
    const postGeo = new THREE.BoxGeometry(0.09, 1.05, 0.09);
    postGeo.translate(0, 0.52, 0);
    const railGeo = new THREE.BoxGeometry(0.05, 0.07, step + 0.06);
    const mat = new THREE.MeshStandardMaterial({ color: 0x6b5a44, roughness: 0.95 });
    const postBuckets = makeBuckets();
    const railBuckets = makeBuckets();
    for (const sign of [-1, 1]) {
      let prev: { s: number; x: number; y: number; z: number } | null = null;
      for (let s = 0; s < route.length; s += step) {
        if (!this.linesideClear(s)) { prev = null; continue; }
        const l = route.locAtS(s);
        const [p, sd] = posSide(l);
        const tn = route.tanAtCanon(l);
        const x = p.x + sd.x * 5.4 * sign;
        const z = p.z + sd.z * 5.4 * sign;
        // Another line is closer than our own: it leaves or joins here.
        if (_d2t(x, z) < 4.9) { prev = null; continue; }
        const y = approxGround(x, z);
        e.set(0, Math.atan2(tn.x, tn.z), 0);
        q.setFromEuler(e);
        m4.compose(new THREE.Vector3(x, y - 0.05, z), q, new THREE.Vector3(1, 1, 1));
        postBuckets[chunkOfXZ(x, z)].push({ m: m4.clone() });
        if (prev && s - prev.s < step * 1.6) {
          for (const h of [0.62, 0.95]) {
            const mx = (x + prev.x) / 2;
            const mz = (z + prev.z) / 2;
            m4.compose(new THREE.Vector3(mx, (y + prev.y) / 2 + h, mz), q, new THREE.Vector3(1, 1, 1));
            railBuckets[chunkOfXZ(mx, mz)].push({ m: m4.clone() });
          }
        }
        prev = { s, x, y, z };
      }
    }
    this.addAll(instancedFromBuckets(postBuckets, postGeo, mat), true, true);
    this.addAll(instancedFromBuckets(railBuckets, railGeo, mat), true, true);
  }

  private buildSignals(): void {
    const redMat = new THREE.MeshStandardMaterial({ color: 0x330d0b, emissive: 0xff2a1a, emissiveIntensity: 0.12, roughness: 0.4 });
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x0b3316, emissive: 0x2aff66, emissiveIntensity: 1.5, roughness: 0.4 });
    this.todLamps.push([redMat, 0.12], [greenMat, 1.5]);
    const ladderParts: THREE.BufferGeometry[] = [];
    for (const lx of [-0.15, 0.15]) {
      const rail = new THREE.BoxGeometry(0.045, 3.9, 0.045);
      rail.translate(lx, 1.95, -0.24);
      ladderParts.push(rail);
    }
    for (let i = 0; i < 11; i++) {
      const rung = new THREE.BoxGeometry(0.34, 0.04, 0.04);
      rung.translate(0, 0.35 + i * 0.33, -0.24);
      ladderParts.push(rung);
    }
    const ladderGeo = mergeGeometries(ladderParts)!;
    const postGeo = new THREE.CylinderGeometry(0.07, 0.11, 4.5, 8);
    postGeo.translate(0, 2.25, 0);
    const headGeo = new THREE.BoxGeometry(0.44, 1.2, 0.3);
    headGeo.translate(0, 3.95, 0);
    const staticGeo = mergeGeometries([
      paintGeo(postGeo, 0x9aa0a6),
      paintGeo(headGeo, 0x14161a),
      paintGeo(ladderGeo, 0x9aa0a6),
    ])!;
    const template = new THREE.Group();
    const staticMesh = new THREE.Mesh(staticGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.6 }));
    staticMesh.castShadow = true;
    template.add(staticMesh);
    const lampT = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 12), redMat);
    lampT.rotation.x = Math.PI / 2;
    lampT.position.set(0, 4.28, 0.18);
    template.add(lampT);
    const lampB = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.07, 12), greenMat);
    lampB.rotation.x = Math.PI / 2;
    lampB.position.set(0, 3.66, 0.18);
    template.add(lampB);
    for (let i = 0; i < 8; i++) {
      const s = (0.075 + i * 0.117) * route.length;
      const l = route.locAtS(s);
      if (route.inTunnel(l)) continue;
      let nearStation = false;
      for (const r of _stRing) if (this.ringDiff(s, r) < 70) { nearStation = true; break; }
      if (nearStation) continue;
      const [p, sd] = posSide(l);
      const tn = route.tanAtCanon(l);
      const x = p.x + sd.x * 4.7;
      const z = p.z + sd.z * 4.7;
      const sig = template.clone(true);
      sig.position.set(x, approxGround(x, z) - 0.08, z);
      sig.rotation.y = Math.atan2(tn.x, tn.z) + Math.PI;
      this.group.add(sig);
    }
  }

  private buildCar(color: number): THREE.Group {
    const g = new THREE.Group();
    const bodyGeo = new RoundedBoxGeometry(1.82, 0.62, 4.35, 2, 0.12);
    bodyGeo.translate(0, 0.62, 0);
    const cabinGeo = new RoundedBoxGeometry(1.62, 0.58, 2.15, 2, 0.14);
    cabinGeo.translate(0, 1.18, -0.2);
    const wheelParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.85, 0.85]) {
      for (const sz of [-1.45, 1.45]) {
        const wg = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
        wg.rotateZ(Math.PI / 2);
        wg.translate(sx, 0.34, sz);
        wheelParts.push(wg);
      }
    }
    // RoundedBoxGeometry is non-indexed while cylinders are indexed;
    // mergeGeometries needs consistency, so normalise to non-indexed.
    const flat = (geo: THREE.BufferGeometry) => (geo.index ? geo.toNonIndexed() : geo);
    const carMesh = new THREE.Mesh(
      mergeGeometries([
        paintGeo(flat(bodyGeo), color),
        paintGeo(flat(cabinGeo), 0x22303d),
        paintGeo(flat(mergeGeometries(wheelParts)!), 0x1c1f23),
      ])!,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.5 }),
    );
    carMesh.castShadow = true;
    g.add(carMesh);
    const hlParts: THREE.BufferGeometry[] = [];
    for (const sx of [-0.55, 0.55]) {
      const hg = new THREE.SphereGeometry(0.11, 8, 8);
      hg.translate(sx, 0.68, 2.16);
      hlParts.push(hg);
    }
    g.add(new THREE.Mesh(mergeGeometries(hlParts)!, new THREE.MeshStandardMaterial({ color: 0xfff2cf, emissive: 0xffca7a, emissiveIntensity: 0.8 })));
    return g;
  }

  private buildCrossing(c: CrossingDef): void {
    const s = (route.edges[c.at.edge].s0 + c.at.s) % route.length;
    const rnd = mulberry32(3000 + ((s * 7) | 0));
    const [p, side] = posSide(c.at);
    const t = route.tanAtCanon(c.at);
    const g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.order = "YXZ";
    g.rotation.y = Math.atan2(t.x, t.z);
    const asphalt = pbrMaterial("asphalt_03", { rough: 0.96 });
    const roadLen = 160;
    const segN = 28;
    const roadGeo = new THREE.PlaneGeometry(6.8, roadLen, 1, segN);
    roadGeo.rotateX(-Math.PI / 2);
    {
      const pos = roadGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const wx = p.x + lx * side.x + lz * t.x;
        const wz = p.z + lx * side.z + lz * t.z;
        pos.setY(i, approxGround(wx, wz) - p.y + 0.07);
      }
      roadGeo.computeVertexNormals();
    }
    {
      const uvA = roadGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getX(i) * 2, uvA.getY(i) * 30);
    }
    const road = new THREE.Mesh(roadGeo, asphalt);
    road.rotation.y = Math.PI / 2;
    road.receiveShadow = true;
    g.add(road);
    const hatch = new THREE.Mesh(
      new THREE.PlaneGeometry(6.6, 6.4),
      new THREE.MeshStandardMaterial({ map: crossingMarkingTexture(), transparent: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1 }),
    );
    hatch.rotation.x = -Math.PI / 2;
    hatch.position.set(0, 0.15, 0);
    g.add(hatch);
    {
      const markParts: THREE.BufferGeometry[] = [];
      for (const [lx, lz] of [[-5.4, -1.7], [5.4, 1.7]] as Array<[number, number]>) {
        markParts.push(xformGeo(new THREE.PlaneGeometry(0.55, 3.1), lx, 0.14, lz, -Math.PI / 2, 0, 0));
      }
      for (let u = -roadLen / 2 + 4; u < roadLen / 2; u += 6) {
        markParts.push(xformGeo(new THREE.PlaneGeometry(0.22, 2.6), u, 0.12, 0, -Math.PI / 2, 0, Math.PI / 2));
      }
      g.add(new THREE.Mesh(mergeGeometries(markParts)!, new THREE.MeshStandardMaterial({ color: 0xe0dbc6, roughness: 0.82 })));
    }
    const rig: CrossingRig = {
      at: c.at, group: g, px: p.x, py: p.y, pz: p.z, sideX: side.x, sideZ: side.z,
      barriers: [], lightMats: [], cars: [], active: false, angle: 0,
    };
    const postStaticMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 });
    // Half barriers: one post per road direction. Each arm lies across
    // its approaching lane (along local z) just before the track, and
    // the flashing lamps face the road traffic that must stop.
    for (const cfg of [
      { px: -5.3, pz: 2.9, armDir: -1, faceX: -1 },
      { px: 5.3, pz: -2.9, armDir: 1, faceX: 1 },
    ]) {
      const post = new THREE.Group();
      post.position.set(cfg.px, 0, cfg.pz);
      const staticParts: THREE.BufferGeometry[] = [];
      staticParts.push(paintGeo(xformGeo(new THREE.CylinderGeometry(0.07, 0.09, 3.4, 8), 0, 1.7, 0), 0x8a9099));
      for (const rx of [0.7, -0.7]) {
        staticParts.push(paintGeo(xformGeo(new THREE.BoxGeometry(0.04, 1.5, 0.12), 0, 3.35, 0, rx, 0, 0), 0xe8e4da));
      }
      const lampMats: THREE.MeshStandardMaterial[] = [];
      for (const lz of [-0.28, 0.28]) {
        staticParts.push(paintGeo(xformGeo(new THREE.BoxGeometry(0.18, 0.34, 0.34), cfg.faceX * 0.1, 2.75, lz), 0x8a9099));
        const lm = new THREE.MeshStandardMaterial({ color: 0x551111, emissive: 0xff2a1a, emissiveIntensity: 0.05 });
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 14), lm);
        lamp.rotation.z = Math.PI / 2;
        lamp.position.set(cfg.faceX * 0.22, 2.75, lz);
        post.add(lamp);
        lampMats.push(lm);
      }
      const staticMesh = new THREE.Mesh(mergeGeometries(staticParts)!, postStaticMat);
      staticMesh.castShadow = true;
      post.add(staticMesh);
      rig.lightMats.push(lampMats[0], lampMats[1]);
      const pivot = new THREE.Group();
      pivot.position.set(0, 1.05, 0);
      const segParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 6; i++) {
        segParts.push(paintGeo(xformGeo(new THREE.BoxGeometry(0.07, 0.16, 0.55), 0, 0, cfg.armDir * (0.45 + i * 0.58)), i % 2 ? 0xe8e4da : 0xd23b2a));
      }
      const segMesh = new THREE.Mesh(mergeGeometries(segParts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
      segMesh.castShadow = true;
      pivot.add(segMesh);
      pivot.userData.armDir = cfg.armDir;
      post.add(pivot);
      rig.barriers.push(pivot);
      g.add(post);
    }
    const carCols = [0xb0402f, 0x2f5f8a, 0xd8d2c4, 0x3d7a4a, 0xd9a441, 0x6a4a8a];
    for (const dir of [1, -1]) {
      for (let slot = 0; slot < 2; slot++) {
        const car = this.buildCar(carCols[(rnd() * carCols.length) | 0]);
        g.add(car);
        rig.cars.push({ group: car, dir, u: dir * (30 + slot * 26 + rnd() * 10), speed: 0, slot, hop: 0 });
      }
    }
    this.group.add(g);
    this.crossings.push(rig);
  }

  private buildRain(): void {
    const N = 2200;
    this.rainPos = new Float32Array(N * 3);
    const rnd = mulberry32(13);
    for (let i = 0; i < N; i++) {
      this.rainPos[i * 3] = (rnd() - 0.5) * 90;
      this.rainPos[i * 3 + 1] = rnd() * 46;
      this.rainPos[i * 3 + 2] = (rnd() - 0.5) * 90;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
    const c = document.createElement("canvas");
    c.width = 16; c.height = 64;
    const ctx2 = c.getContext("2d")!;
    const grad = ctx2.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, "rgba(210,230,245,0)");
    grad.addColorStop(0.5, "rgba(210,230,245,0.85)");
    grad.addColorStop(1, "rgba(210,230,245,0)");
    ctx2.fillStyle = grad;
    ctx2.fillRect(6, 0, 4, 64);
    const streak = new THREE.CanvasTexture(c);
    const mat = new THREE.PointsMaterial({
      size: 1.5, map: streak, transparent: true, opacity: 0.55, color: 0xcfe2f2,
      depthWrite: false, sizeAttenuation: true,
    });
    this.rain = new THREE.Points(geo, mat);
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.group.add(this.rain);
  }

  waveAtCrossingNear(trainLoc: TrainLoc): boolean {
    for (const rig of this.crossings) {
      const ahead = route.distAlongPath(trainLoc, rig.at);
      if (ahead < 90) {
        for (const car of rig.cars) car.hop = 0.7;
        return true;
      }
    }
    return false;
  }

  nearbyMotion(trainLoc: TrainLoc): boolean {
    for (const rig of this.crossings) {
      const fwdX = route.distAlongPath(trainLoc, rig.at, true);
      this._flipLoc.edge = trainLoc.edge;
      this._flipLoc.s = trainLoc.s;
      this._flipLoc.dir = trainLoc.dir === 1 ? -1 : 1;
      const bwdX = route.distAlongPath(this._flipLoc, rig.at, true);
      if (Math.min(fwdX, bwdX) > 260) continue;
      if (rig.active) return true;
      const target = rig.active ? 0.06 : 1.35;
      if (Math.abs(rig.angle - target) > 0.01) return true;
      for (const car of rig.cars) if (car.speed > 0.05 || car.hop > 0) return true;
    }
    return false;
  }

  crossingAheadDist(trainLoc: TrainLoc): number {
    let best = Infinity;
    for (const c of route.crossings) best = Math.min(best, route.distAlongPath(trainLoc, c.at));
    return best;
  }

  update(dt: number, trainLoc: TrainLoc, rainOn: boolean, camPos: THREE.Vector3): boolean {
    this.time += dt;
    WIND_TIME.value = this.time;
    if (this.cityBlocks.length) {
      route.posAt(trainLoc, this._gatePos);
      for (const b of this.cityBlocks) {
        const dx = this._gatePos.x - b.x;
        const dz = this._gatePos.z - b.z;
        const lim = 250 + b.r;
        const vis = dx * dx + dz * dz < lim * lim;
        if (b.o.visible !== vis) b.o.visible = vis;
      }
    }
    hideFar(this.grassMeshes, this.grassLimit, camPos);
    hideFar(this.smallMeshes, 450, camPos);
    thinFar(this.woodMeshes, camPos);
    let bellEdge = false;
    for (const cloud of this.clouds) {
      cloud.position.x += dt * 2.2;
      if (cloud.position.x > 1000) cloud.position.x = -1000;
    }
    for (const rig of this.crossings) {
      const fwdX = route.distAlongPath(trainLoc, rig.at);
      this._flipLoc.edge = trainLoc.edge;
      this._flipLoc.s = trainLoc.s;
      this._flipLoc.dir = trainLoc.dir === 1 ? -1 : 1;
      const rd = Math.min(
        route.distAlongPath(trainLoc, rig.at, true),
        route.distAlongPath(this._flipLoc, rig.at, true),
      );
      const xvis = rd < 550;
      if (rig.group.visible !== xvis) rig.group.visible = xvis;
      const ahead = fwdX;
      const tailAhead = route.distAlongPath(route.locBehind(trainLoc, 74, this._tailLoc), rig.at);
      const nowActive = ahead < 175 || tailAhead < 92;
      if (nowActive && !rig.active) bellEdge = true;
      rig.active = nowActive;
      const targetAngle = nowActive ? 0.06 : 1.35;
      rig.angle += (targetAngle - rig.angle) * Math.min(1, dt * 1.8);
      for (const b of rig.barriers) b.rotation.x = -rig.angle * (b.userData.armDir as number);
      const flash = Math.sin(this.time * 7) > 0;
      rig.lightMats.forEach((m, i) => {
        const on = nowActive && (((i % 2 === 0) && flash) || ((i % 2 === 1) && !flash));
        m.emissiveIntensity = on ? 3.2 * this.todMul : 0.05;
      });
      if (xvis) for (const car of rig.cars) {
        const stopU = car.dir > 0 ? -7.2 - car.slot * 6.4 : 7.2 + car.slot * 6.4;
        let targetSpeed = 8.5;
        if (nowActive) {
          const distToStop = (stopU - car.u) * car.dir;
          if (distToStop < 14 && distToStop > -2) targetSpeed = Math.max(0, distToStop * 0.55);
          if (distToStop <= 0.2) { car.u = stopU; targetSpeed = 0; }
        }
        car.speed += (targetSpeed - car.speed) * Math.min(1, dt * 2.2);
        car.u += car.dir * car.speed * dt;
        if (car.u > 82) car.u = -82;
        if (car.u < -82) car.u = 82;
        if (car.hop > 0) car.hop -= dt;
        const lane = -car.dir * 1.7;
        const wx = rig.px + rig.sideX * car.u + -rig.sideZ * lane;
        const wz = rig.pz + rig.sideZ * car.u + rig.sideX * lane;
        const gy = approxGround(wx, wz);
        car.group.position.set(car.u, (gy - rig.py) + (car.hop > 0 ? Math.abs(Math.sin(car.hop * 14)) * 0.14 : 0), lane);
        car.group.rotation.y = car.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
    }
    this.rain.visible = rainOn;
    if (rainOn) {
      const pos = this.rainPos;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 1] -= dt * 30;
        pos[i] += dt * 3.5;
        if (pos[i + 1] < 0) {
          pos[i + 1] += 46;
          pos[i] = (Math.random() - 0.5) * 90;
          pos[i + 2] = (Math.random() - 0.5) * 90;
        }
        if (pos[i] > 45) pos[i] -= 90;
      }
      (this.rain.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      this.rain.position.set(camPos.x, camPos.y - 2, camPos.z);
    }
    return bellEdge;
  }
}
