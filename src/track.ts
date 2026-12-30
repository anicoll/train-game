import * as THREE from "three";
import { canThrow as canThrowPure } from "./sim";

// Track graph: the main loop (straights with clothoid corners)
// split into interval edges between station/junction nodes, plus
// the Eastfield chord branch (J-East -> Rejoin, limit 18), the
// City branch (J-City -> Riverton, limit 22, east detour to City
// Central), the Seaside branch (J-Sea -> Sunnybrook, limit 16,
// west detour to Pier Head) and the Mountain branch (J-Mtn ->
// Oakham, limit 18, northern outer loop through tunnel 2, the
// lake viaduct and Falls Halt), all built from straights, arcs
// and easements starting and ending tangent at their nodes, plus
// the Sunnybrook depot spur (Sunnybrook -> Buffer, dead end)
// leaving forward to the left. Runtime state is
// TrainLoc {edge, s (edge-local, canonical a->b), dir (+1 in host
// play; -1 only as a query facing for reverse travel on the spur)}.
//
// Switch successor semantics are per (incoming edge at node):
// plain/merge nodes have a fixed exit; at a switch node the
// designated incoming edge exits via the selected arm. locAhead
// (positive) follows current selections; distAlongPath with
// optimistic=true takes the shortest graph path (precomputed
// node-distance matrices, O(1) per query). Negative locAhead /
// locBehind walk the recorded travel history tail-ward (the rigid
// train string along the path actually travelled), falling back to
// the stateless inverse walk when the query loc is not the history
// head. The host records motion via advanceWithHistory and calls
// seedHistory on teleports/resets. Build-time callers compose
// locAtS (master milepost -> main-loop loc, also the ?s= start
// mapping) with the loc/edge APIs.

export type NodeId = number;
export type EdgeId = number;
export type SwitchId = number;
export type SwitchArm = "through" | "diverge";

export interface Anchor {
  edge: EdgeId;
  s: number;
}

export interface TrainLoc {
  edge: EdgeId;
  s: number;
  dir: 1 | -1;
}

export interface TrackNode {
  id: NodeId;
  s: number;
  stationIdx: number;
}

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  loc: TrainLoc;
}

export interface TrackEdge {
  id: EdgeId;
  a: NodeId;
  b: NodeId;
  s0: number;
  length: number;
  kind: "main" | "branch" | "spur";
  speedLimit: number;
  heightAt(sLocal: number): number;
  samples: TrackSample[];
}

// A switch at a node: when the train arrives via `incoming`, it
// leaves via `through` or `diverge` (outgoing edge ids) per
// `selected`. At Sunnybrook, through = next main edge and
// diverge = spur; at J-East, through = J->Riverton main arm and
// diverge = Eastfield branch.
export interface SwitchDef {
  id: SwitchId;
  node: NodeId;
  incoming: EdgeId;
  through: EdgeId;
  diverge: EdgeId;
  selected: SwitchArm;
}

export interface StationDef {
  name: string;
  color: string;
  at: Anchor;
  side: 1 | -1;
  timetable: boolean;
}

export interface CrossingDef {
  at: Anchor;
}

// One tunnel bore span on one edge (edge-local s0l..s1l).
// route.tunnels[0] is the main-line tunnel.
export interface TunnelSpan {
  edge: EdgeId;
  s0l: number;
  s1l: number;
  a0: Anchor;
  a1: Anchor;
}
export type TunnelDef = TunnelSpan;

// Mountain lake basin: gaussian-cosine dip in the terrain
// functions (world.groundBase + scenery.approxGround) centred
// here; the water disc sits at waterY. The centre sits south of
// the mountain descent leg, so the leg crosses on a viaduct.
export const MOUNTAIN_LAKE = { x: 130, z: -640, radius: 130, depth: 3, waterY: -1.5 };

export interface JunctionAhead {
  node: NodeId;
  dist: number;
  switchId: SwitchId;
}

interface HistSeg {
  edge: EdgeId;
  s0: number;
  s1: number;
}

// Railway alignment elements: [kind, len, R, sgn] with kind 0 =
// straight, 1 = easement-in (curvature 0 -> sgn/R), 2 = arc,
// 3 = easement-out (curvature sgn/R -> 0). Signed curvature ramps
// linearly along easements, so heading and curvature are continuous
// at every element join. Alignments are integrated at <=1 m steps
// into sample lists; positions interpolate linearly between samples.
type El = [number, number, number, number];
const S = (len: number): El => [0, len, 1, 1];
function curveEls(R: number, Le: number, ddeg: number): El[] {
  const sg = ddeg >= 0 ? 1 : -1;
  const arc = (Math.abs(ddeg) * Math.PI / 180 - Le / R) * R;
  return [[1, Le, R, sg], [2, arc, R, sg], [3, Le, R, sg]];
}
function elDpsi(k: number, len: number, R: number, sg: number, tau: number): number {
  if (k === 0) return 0;
  if (k === 2) return sg * len / R * tau;
  if (k === 1) return sg * len / (2 * R) * tau * tau;
  return sg * len / (2 * R) * (2 * tau - tau * tau);
}
interface Samp { ss: number[]; xs: number[]; zs: number[]; psis: number[]; len: number; bounds: number[] }
function buildSamp(els: El[], x0: number, z0: number, psi0: number): Samp {
  const ss = [0], xs = [x0], zs = [z0], psis = [psi0], bounds = [0];
  let x = x0, z = z0, ps = psi0, s = 0;
  for (const [k, len, R, sg] of els) {
    if (len <= 0) { bounds.push(s); continue; }
    const n = Math.max(1, Math.ceil(len)), ds = len / n;
    for (let i = 0; i < n; i++) {
      const pm = ps + elDpsi(k, len, R, sg, (i + 0.5) / n);
      x += ds * Math.cos(pm); z += ds * Math.sin(pm); s += ds;
      ss.push(s); xs.push(x); zs.push(z); psis.push(ps + elDpsi(k, len, R, sg, (i + 1) / n));
    }
    ps += elDpsi(k, len, R, sg, 1); bounds.push(s);
  }
  return { ss, xs, zs, psis, len: s, bounds };
}
interface SampPt { x: number; z: number; psi: number }
// Interpolated position and heading at sample-s, clamped to the ends.
function sampAt(samp: Samp, s: number, out: SampPt): SampPt {
  const { ss, xs, zs, psis } = samp;
  let lo = 1, hi = ss.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ss[mid] < s) lo = mid + 1; else hi = mid; }
  const i = lo - 1, f = Math.min(1, Math.max(0, (s - ss[i]) / (ss[lo] - ss[i])));
  const mix = (a: number[]) => a[i] + f * (a[lo] - a[i]);
  out.x = mix(xs); out.z = mix(zs); out.psi = mix(psis);
  return out;
}
// Cubic Hermite height profile matching endpoint height+grade, plus
// a sin^2 bump (zero value and slope at both ends).
function hermite(h0: number, g0: number, h1: number, g1: number, len: number, bump: number, s: number): number {
  const t = Math.min(1, Math.max(0, s / len)), t2 = t * t, t3 = t2 * t;
  const sn = Math.sin(Math.PI * t);
  return (2 * t3 - 3 * t2 + 1) * h0 + (t3 - 2 * t2 + t) * len * g0
    + (-2 * t3 + 3 * t2) * h1 + (t3 - t2) * len * g1 + bump * sn * sn;
}
const cumEls = (els: El[], k: number) => els.slice(0, k).reduce((a, e) => a + e[1], 0);

// Periodic in u (2 and 6 cycles), so height and grade are continuous
// across the u=0/1 seam. Amplitudes cap the main-loop grade at ~0.016.
export function heightAtU(u: number): number {
  return 2.3 * Math.sin(u * Math.PI * 4 + 0.6) + 0.45 * Math.sin(u * Math.PI * 12 + 2.0);
}

const HIST_KEEP = 280; // metres of travel history retained
const SWITCH_LOCK_EXTENT = 84; // train length across a node locks it
const SWITCH_THROW_RANGE = 300; // actionable window ahead (facing)

class TrackGraph {
  length: number; // master (main-loop) length
  graphSpan: number = 0; // sum of all edge lengths; unreachable sentinel
  nodes: TrackNode[] = [];
  edges: TrackEdge[] = [];
  stations: StationDef[] = [];
  crossings: CrossingDef[] = [];
  switches: SwitchDef[] = [];
  tunnels: TunnelSpan[] = [];
  mountainLakeS = 0; // edge-local s of the mountain-edge point nearest the lake centre
  samples: TrackSample[] = [];
  jEastNode: NodeId = -1;
  jCityNode: NodeId = -1;
  jSeaNode: NodeId = -1;
  jMtnNode: NodeId = -1;
  rejoinNode: NodeId = -1;
  sunnybrookNode: NodeId = -1;
  bufferNode: NodeId = -1;
  branchEdge: EdgeId = -1;
  cityEdge: EdgeId = -1;
  seasideEdge: EdgeId = -1;
  mountainEdge: EdgeId = -1;
  spurEdge: EdgeId = -1;
  private outEdges: EdgeId[][] = [];
  private inEdges: EdgeId[][] = [];
  private fwdNodeDist: number[][] = [];
  private bwdNodeDist: number[][] = [];
  private hist: HistSeg[] = [];
  private histLen = 0;
  private _sdFrom: TrainLoc = { edge: 0, s: 0, dir: 1 };
  // Exact spatial grid over the samples (see nearestTrack). Cell size and
  // ring cap bound the worst case at roughly one brute-force scan.
  private static readonly CELL = 64;
  private static readonly MAX_RING = 2;
  private grid: number[][] = [];
  private gridMinI = 0;
  private gridMinJ = 0;
  private gridW = 0;
  private gridH = 0;
  private _ta = new THREE.Vector3();
  private _tb = new THREE.Vector3();
  private _tt = new THREE.Vector3();
  mainSamp!: Samp;
  sunS = 0; // sample-s of Sunnybrook on the main alignment
  samp: Array<Samp | null> = []; // per-edge alignments (null for main)
  private _sx = { x: 0, z: 0, psi: 0 };

  constructor() {
    // Main loop: straights joined by R185 clothoid corners (45 m
    // easements), built from the Rejoin point heading west. Node
    // mileposts are alignment sample-s values converted to
    // Sunnybrook-relative s. Branch alignments start/end exactly at
    // main-loop sample points with the main-loop heading there, so
    // every junction and merge is tangent by construction.
    const corner = curveEls(185, 40, 90);
    const mainEls: El[] = [
      S(507.8), ...corner, S(347.8), ...corner,
      S(507.8), ...corner, S(347.8), ...corner,
    ];
    const mainSamp = buildSamp(mainEls, 253.9, 379.25, Math.PI);
    this.mainSamp = mainSamp;
    this.length = mainSamp.len;
    const L = this.length;
    const bnd = mainSamp.bounds;
    const easD = 40 / (2 * 185);
    const corOff = (fromDeg: number, toDeg: number) =>
      40 + 185 * ((toDeg - fromDeg) * Math.PI / 180 - easD);
    const sHillS = 333.9;
    const sJSeaS = bnd[1] + corOff(180, 225);
    const sSunnyS = bnd[5] + corOff(270, 330);
    const sJMS = bnd[8];
    const sOakS = bnd[9] + corOff(0, 30);
    const sJCS = bnd[9] + corOff(0, 50), sJES = bnd[12] + 153.9, sRivS = bnd[12] + 330;
    this.sunS = sSunnyS;
    const tsOf = (ss: number) => (((ss - sSunnyS) % L) + L) % L;
    const defs = [
      { key: "sunny", s: sSunnyS, st: 0 }, { key: "jmtn", s: sJMS, st: -1 },
      { key: "oak", s: sOakS, st: 1 }, { key: "jcity", s: sJCS, st: -1 },
      { key: "jeast", s: sJES, st: -1 }, { key: "riv", s: sRivS, st: 2 },
      { key: "rejoin", s: 0, st: -1 }, { key: "hill", s: sHillS, st: 3 },
      { key: "jsea", s: sJSeaS, st: -1 },
    ].map((d) => ({ ...d, ts: tsOf(d.s) })).sort((a, b) => a.ts - b.ts);
    this.nodes = defs.map((d, i) => ({ id: i, s: d.ts, stationIdx: d.st }));
    const nodeOf = (k: string) => defs.findIndex((d) => d.key === k);
    const nSunny = nodeOf("sunny"), nJMtn = nodeOf("jmtn"), nOak = nodeOf("oak");
    const nJCity = nodeOf("jcity"), nJEast = nodeOf("jeast"), nRiv = nodeOf("riv");
    const nRejoin = nodeOf("rejoin"), nHill = nodeOf("hill"), nJSea = nodeOf("jsea");
    this.sunnybrookNode = nSunny; this.jMtnNode = nJMtn; this.jCityNode = nJCity;
    this.jEastNode = nJEast; this.rejoinNode = nRejoin; this.jSeaNode = nJSea;
    this.bufferNode = this.nodes.length;
    this.nodes.push({ id: this.bufferNode, s: 0, stationIdx: -1 });
    this.edges = [];
    this.samp = [];
    for (let i = 0; i < 9; i++) {
      const a = this.nodes[i], b = this.nodes[(i + 1) % 9];
      const len = i < 8 ? b.s - a.s : b.s + L - a.s;
      this.edges.push({
        id: i, a: a.id, b: b.id, s0: a.s, length: len, kind: "main", speedLimit: 30,
        heightAt: (sl: number) => heightAtU(((a.s + sl) % L) / L), samples: [],
      });
      this.samp.push(null);
    }
    const mainEdgeByEnds = (a: NodeId, b: NodeId): EdgeId =>
      this.edges.find((e) => e.a === a && e.b === b)!.id;
    const mainPt = (ss: number) => sampAt(mainSamp, ((ss % L) + L) % L, { x: 0, z: 0, psi: 0 });
    const MH = (ss: number) => heightAtU(tsOf(ss) / L);
    const MG = (ss: number) => {
      const u = tsOf(ss) / L;
      return (2.3 * 4 * Math.PI * Math.cos(4 * Math.PI * u + 0.6)
        + 0.45 * 12 * Math.PI * Math.cos(12 * Math.PI * u + 2.0)) / L;
    };
    const addEdge = (els: El[], sA: number, sB: number, a: NodeId, b: NodeId,
      kind: "branch" | "spur", speed: number, bump: number): EdgeId => {
      const p0 = mainPt(sA);
      const samp = buildSamp(els, p0.x, p0.z, p0.psi);
      const len = samp.len;
      const h0 = MH(sA), g0 = MG(sA);
      let h1 = MH(sB), g1 = MG(sB);
      if (kind === "spur") { h1 = h0 + g0 * len * 0.55; g1 = 0; }
      const id = this.edges.length;
      this.edges.push({
        id, a, b, s0: tsOf(sA), length: len, kind, speedLimit: speed,
        heightAt: (sl: number) => hermite(h0, g0, h1, g1, len, bump, sl), samples: [],
      });
      this.samp.push(samp);
      return id;
    };
    // Eastfield chord inside the loop (J-East -> Rejoin).
    const elsE: El[] = [
      ...curveEls(170, 28, 19.44), S(239.34),
      [1, 32, 112, 1], [2, 89.94, 112, 1], [2, 32, 112, 1],
    ];
    this.branchEdge = addEdge(elsE, sJES, 0, nJEast, nRejoin, "branch", 18, 1.0);
    // City branch: east side out to the NE apex, back south into
    // Riverton. City Central sits on the southern descent leg.
    const elsC: El[] = [
      ...curveEls(150, 40, -50), S(79.229), ...curveEls(110, 40, 160), S(139.572), ...curveEls(110, 40, -70),
    ];
    this.cityEdge = addEdge(elsC, sJCS, sRivS, nJCity, nRiv, "branch", 22, 6.0);
    // Seaside branch: west bulge past Pier Head, rejoining at
    // Sunnybrook tangent.
    const elsS: El[] = [
      ...curveEls(155, 42, -25), S(89.32), ...curveEls(165, 45, 70),
      S(126.29), ...curveEls(200, 48, 75), S(99.14),
      [1, 48, 220, -1], [2, 33.55, 220, -1],
    ];
    this.seasideEdge = addEdge(elsS, sJSeaS, sSunnyS, nJSea, nSunny, "branch", 16, 1.5);
    // Mountain outer loop: tangent off J-Mtn, tunnel-2 straight,
    // lake viaduct, Falls Halt, tangent into Oakham.
    const elsM: El[] = [
      ...curveEls(165, 45, -65), S(161.602), ...curveEls(130, 45, 145), S(131.421), ...curveEls(130, 45, -50),
    ];
    this.mountainEdge = addEdge(elsM, sJMS, sOakS, nJMtn, nOak, "branch", 18, 4.0);
    // Depot spur: forward off Sunnybrook, peeling left (outside,
    // clear of the platform side) to the buffer.
    const elsSpur: El[] = [S(40), ...curveEls(150, 40, -50), S(45), ...curveEls(150, 40, -40)];
    this.spurEdge = addEdge(elsSpur, sSunnyS, sSunnyS, nSunny, this.bufferNode, "spur", 30, 0.5);
    this.graphSpan = this.edges.reduce((acc, e) => acc + e.length, 0);
    // Nearest mountain-edge s to the lake centre (viaduct crossing).
    {
      let bd = Infinity;
      this.mountainLakeS = 0;
      const mLen = this.edges[this.mountainEdge].length;
      for (let sPos = 0; sPos <= mLen; sPos += 2) {
        const p = this.posAtEdgeS(this.mountainEdge, sPos, new THREE.Vector3());
        const d = (p.x - MOUNTAIN_LAKE.x) ** 2 + (p.z - MOUNTAIN_LAKE.z) ** 2;
        if (d < bd) { bd = d; this.mountainLakeS = sPos; }
      }
    }
    // Switches: 0 Eastfield, 1 depot, 2 City, 3 Seaside, 4 Mountain.
    this.switches = [
      {
        id: 0, node: nJEast,
        incoming: mainEdgeByEnds(nJCity, nJEast),
        through: mainEdgeByEnds(nJEast, nRiv),
        diverge: this.branchEdge, selected: "through",
      },
      {
        id: 1, node: nSunny,
        incoming: mainEdgeByEnds(nJSea, nSunny),
        through: mainEdgeByEnds(nSunny, nJMtn),
        diverge: this.spurEdge, selected: "through",
      },
      {
        id: 2, node: nJCity,
        incoming: mainEdgeByEnds(nOak, nJCity),
        through: mainEdgeByEnds(nJCity, nJEast),
        diverge: this.cityEdge, selected: "through",
      },
      {
        id: 3, node: nJSea,
        incoming: mainEdgeByEnds(nHill, nJSea),
        through: mainEdgeByEnds(nJSea, nSunny),
        diverge: this.seasideEdge, selected: "through",
      },
      {
        id: 4, node: nJMtn,
        incoming: mainEdgeByEnds(nSunny, nJMtn),
        through: mainEdgeByEnds(nJMtn, nOak),
        diverge: this.mountainEdge, selected: "through",
      },
    ];

    this.outEdges = this.nodes.map((n) => this.edges.filter((e) => e.a === n.id).map((e) => e.id));
    this.inEdges = this.nodes.map((n) => this.edges.filter((e) => e.b === n.id).map((e) => e.id));
    this.fwdNodeDist = this.computeNodeDist(false);
    this.bwdNodeDist = this.computeNodeDist(true);

    // Station order is the timetable itinerary order; Eastfield,
    // Pier Head and Falls Halt are freeroam-only.
    const mkStation = (name: string, color: string, at: Anchor, side: 1 | -1, timetable: boolean): StationDef => {
      return { name, color, at, side, timetable };
    };
    const cityS = cumEls(elsC, 7) + 125;
    const eastS = cumEls(elsE, 3) + 85;
    const pierS = cumEls(elsS, 7) + 130;
    const fallsS = cumEls(elsM, 7) + 118;
    this.stations = [
      mkStation("Sunnybrook", "#14555a", { edge: mainEdgeByEnds(nSunny, nJMtn), s: 0 }, 1, true),
      mkStation("Oakham", "#9e2b25", { edge: mainEdgeByEnds(nOak, nJCity), s: 0 }, 1, true),
      mkStation("City Central", "#31578f", { edge: this.cityEdge, s: cityS }, -1, true),
      mkStation("Riverton", "#2d5a3d", { edge: mainEdgeByEnds(nRiv, nRejoin), s: 0 }, 1, true),
      mkStation("Hillcrest", "#7a4a8c", { edge: mainEdgeByEnds(nHill, nJSea), s: 0 }, 1, true),
      mkStation("Eastfield", "#b7791f", { edge: this.branchEdge, s: eastS }, 1, false),
      mkStation("Pier Head", "#1b7f8e", { edge: this.seasideEdge, s: pierS }, -1, false),
      mkStation("Falls Halt", "#4a7d8c", { edge: this.mountainEdge, s: fallsS }, -1, false),
    ];
    this.crossings = [0.16, 0.7].map((frac) => ({ at: this.locAtS(frac * L) }));
    {
      // Main tunnel: 150 m of the south straight on Rejoin->Hillcrest.
      const e6 = mainEdgeByEnds(nRejoin, nHill);
      const mainSpan: TunnelSpan = {
        edge: e6, s0l: 83.9, s1l: 233.9,
        a0: { edge: e6, s: 83.9 }, a1: { edge: e6, s: 233.9 },
      };
      // Tunnel 2: the 120 m mountain straight after the first curve.
      const mS0 = cumEls(elsM, 3) + 20;
      const mtnSpan: TunnelSpan = {
        edge: this.mountainEdge, s0l: mS0, s1l: mS0 + 120,
        a0: { edge: this.mountainEdge, s: mS0 },
        a1: { edge: this.mountainEdge, s: mS0 + 120 },
      };
      this.tunnels = [mainSpan, mtnSpan];
    }

    const n = 460;
    for (let i = 0; i < n; i++) {
      const loc = this.locAtS((i / n) * L);
      const p = this.posAtLoc(loc, new THREE.Vector3());
      const sample: TrackSample = { x: p.x, y: p.y, z: p.z, loc };
      this.samples.push(sample);
      this.edges[loc.edge].samples.push(sample);
    }
    for (const e of this.edges) {
      if (e.kind === "main") continue;
      const cnt = Math.ceil(e.length / 4);
      for (let i = 0; i < cnt; i++) {
        const loc: TrainLoc = { edge: e.id, s: (i / cnt) * e.length, dir: 1 };
        const p = this.posAtLoc(loc, new THREE.Vector3());
        const sample: TrackSample = { x: p.x, y: p.y, z: p.z, loc };
        this.samples.push(sample);
        e.samples.push(sample);
      }
    }
    const cell = TrackGraph.CELL;
    let minI = Infinity, maxI = -Infinity, minJ = Infinity, maxJ = -Infinity;
    for (const p of this.samples) {
      minI = Math.min(minI, Math.floor(p.x / cell));
      maxI = Math.max(maxI, Math.floor(p.x / cell));
      minJ = Math.min(minJ, Math.floor(p.z / cell));
      maxJ = Math.max(maxJ, Math.floor(p.z / cell));
    }
    this.gridMinI = minI;
    this.gridMinJ = minJ;
    this.gridW = maxI - minI + 1;
    this.gridH = maxJ - minJ + 1;
    this.grid = Array.from({ length: this.gridW * this.gridH }, () => [] as number[]);
    this.samples.forEach((p, i) => {
      const gx = Math.floor(p.x / cell) - minI;
      const gz = Math.floor(p.z / cell) - minJ;
      this.grid[gz * this.gridW + gx].push(i);
    });
  }

  private computeNodeDist(backward: boolean): number[][] {
    const N = this.nodes.length;
    const dist: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(Infinity));
    for (let src = 0; src < N; src++) {
      const d = dist[src];
      const done = new Array<boolean>(N).fill(false);
      d[src] = 0;
      for (let iter = 0; iter < N; iter++) {
        let u = -1;
        let best = Infinity;
        for (let i = 0; i < N; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
        if (u < 0) break;
        done[u] = true;
        const nexts = backward ? this.inEdges[u] : this.outEdges[u];
        for (const eid of nexts) {
          const e = this.edges[eid];
          const v = backward ? e.a : e.b;
          if (d[u] + e.length < d[v]) d[v] = d[u] + e.length;
        }
      }
    }
    return dist;
  }

  // Location at a master milepost on the main loop (the ?s= start
  // mapping and build-time master stepping). Main edges only.
  locAtS(masterS: number, dir: 1 | -1 = 1): TrainLoc {
    const L = this.length;
    const m = ((masterS % L) + L) % L;
    for (const e of this.edges) {
      if (e.kind !== "main") continue;
      let d = m - e.s0;
      if (d < 0) d += L;
      if (d < e.length) return { edge: e.id, s: d, dir };
    }
    return { edge: 0, s: 0, dir };
  }

  edgeLocAt(edge: EdgeId, frac: number, dir: 1 | -1 = 1): TrainLoc {
    const f = THREE.MathUtils.clamp(frac, 0, 1);
    return { edge, s: f * this.edges[edge].length, dir };
  }

  switchById(id: SwitchId): SwitchDef {
    return this.switches[id];
  }

  switchAtNode(node: NodeId): SwitchDef | null {
    return this.switches.find((sw) => sw.node === node) ?? null;
  }

  setSwitch(id: SwitchId, arm: SwitchArm): void {
    this.switches[id].selected = arm;
  }

  // Forward (canonical+) exit edge at e.b under current selections,
  // or null at a dead end. At a switch node, arriving via the
  // designated incoming edge exits via the selected arm.
  private forwardExit(e: EdgeId): EdgeId | null {
    const node = this.edges[e].b;
    const outs = this.outEdges[node];
    if (outs.length === 0) return null;
    if (outs.length === 1) return outs[0];
    const sw = this.switchAtNode(node);
    if (sw && e === sw.incoming) return sw.selected === "through" ? sw.through : sw.diverge;
    return outs.find((id) => this.edges[id].kind === "main") ?? outs[0];
  }

  // Backward (canonical-) exit edge at e.a: invert the forward
  // mapping under current selections; merges fall back to the
  // main incoming edge (edge-id order puts main first). The
  // recorded travel history, not this, positions the real train
  // string — this serves stateless queries and history seeding.
  private backwardExit(e: EdgeId): EdgeId | null {
    const node = this.edges[e].a;
    const ins = this.inEdges[node];
    if (ins.length === 0) return null;
    if (ins.length === 1) return ins[0];
    for (const f of ins) if (this.forwardExit(f) === e) return f;
    return ins.find((id) => this.edges[id].kind === "main") ?? ins[0];
  }

  // Walk signed canonical metres from (edge, s) under current
  // selections, clamping at dead ends. Writes into out.
  private walkCanon(edge0: EdgeId, s0: number, delta: number, out: { edge: EdgeId; s: number }): void {
    let e = edge0;
    let s = s0;
    let rem = delta;
    for (let step = 0; step < this.edges.length * 3 + 8 && rem !== 0; step++) {
      const E = this.edges[e];
      const remain = rem > 0 ? E.length - s : s;
      if (Math.abs(rem) <= remain) {
        s += rem;
        rem = 0;
        break;
      }
      rem -= Math.sign(rem) * remain;
      const nx = delta > 0 ? this.forwardExit(e) : this.backwardExit(e);
      if (nx === null) {
        s = delta > 0 ? E.length : 0;
        rem = 0;
        break;
      }
      e = nx;
      s = delta > 0 ? 0 : this.edges[e].length;
    }
    // Normalise an exact node landing onto the outgoing edge.
    if (delta > 0 && s >= this.edges[e].length - 1e-9) {
      const nx = this.forwardExit(e);
      if (nx !== null) { e = nx; s = 0; }
    } else if (delta < 0 && s <= 1e-9) {
      const nx = this.backwardExit(e);
      if (nx !== null) { e = nx; s = this.edges[e].length; }
    }
    out.edge = e;
    out.s = s;
  }

  // Advance dist metres in the facing direction (negative = tail-
  // ward along the recorded travel history; see locBehindPath).
  // Positive walks follow switch selections and clamp at the
  // spur buffer dead end.
  locAhead(loc: TrainLoc, dist: number, out?: TrainLoc): TrainLoc {
    if (dist < 0) return this.locBehindPath(loc, -dist, out);
    const r: TrainLoc = out ?? { edge: loc.edge, s: loc.s, dir: loc.dir };
    const tmp = { edge: loc.edge, s: loc.s };
    this.walkCanon(loc.edge, loc.s, dist * loc.dir, tmp);
    r.edge = tmp.edge;
    r.s = tmp.s;
    r.dir = loc.dir;
    return r;
  }

  locBehind(loc: TrainLoc, dist: number, out?: TrainLoc): TrainLoc {
    return this.locBehindPath(loc, dist, out);
  }

  private atHistoryHead(loc: TrainLoc): boolean {
    const last = this.hist[this.hist.length - 1];
    return !!last && last.edge === loc.edge && Math.abs(last.s1 - loc.s) < 1e-6;
  }

  // Tail-ward distance metres from `loc` along the recorded
  // travel history (the rigid train string). When loc is not the
  // history head, falls back to the stateless facing-backward
  // walk under current selections.
  locBehindPath(loc: TrainLoc, dist: number, out?: TrainLoc): TrainLoc {
    const r: TrainLoc = out ?? { edge: loc.edge, s: loc.s, dir: loc.dir };
    if (dist <= 0) {
      r.edge = loc.edge; r.s = loc.s; r.dir = loc.dir;
      return r;
    }
    if (this.atHistoryHead(loc)) {
      let rem = dist;
      for (let i = this.hist.length - 1; i >= 0; i--) {
        const seg = this.hist[i];
        const segLen = Math.abs(seg.s1 - seg.s0);
        if (rem <= segLen) {
          const dirn = seg.s1 >= seg.s0 ? 1 : -1;
          r.edge = seg.edge;
          r.s = seg.s1 - dirn * rem;
          r.dir = loc.dir;
          return r;
        }
        rem -= segLen;
      }
      const seg0 = this.hist[0];
      const tmp = { edge: seg0.edge, s: seg0.s0 };
      this.walkCanon(seg0.edge, seg0.s0, -rem * loc.dir, tmp);
      r.edge = tmp.edge; r.s = tmp.s; r.dir = loc.dir;
      return r;
    }
    const tmp = { edge: loc.edge, s: loc.s };
    this.walkCanon(loc.edge, loc.s, -dist * loc.dir, tmp);
    r.edge = tmp.edge;
    r.s = tmp.s;
    r.dir = loc.dir;
    return r;
  }

  private pushSeg(edge: EdgeId, s0: number, s1: number): void {
    if (s0 === s1) return;
    const last = this.hist[this.hist.length - 1];
    if (last && last.edge === edge && Math.abs(last.s1 - s0) < 1e-9) {
      last.s1 = s1;
    } else {
      this.hist.push({ edge, s0, s1 });
    }
    this.histLen += Math.abs(s1 - s0);
  }

  private trimHistory(): void {
    while (this.histLen > HIST_KEEP && this.hist.length > 1) {
      const seg = this.hist.shift()!;
      this.histLen -= Math.abs(seg.s1 - seg.s0);
    }
  }

  // Apply one travelled segment (loco fromS -> toS on edge) to
  // the spatial rope (tail -> loco segments ending at the loco).
  // Continuing within the head segment extends or shrinks its
  // loco end (retracing shrinks it); retracting past the head
  // segment's tail starts a fresh segment along the travelled
  // path. This is what keeps coach offsets correct when the
  // train reverses back over track it entered on.
  private applySeg(edge: EdgeId, fromS: number, toS: number): void {
    if (fromS === toS) return;
    const last = this.hist[this.hist.length - 1];
    if (last && last.edge === edge && Math.abs(last.s1 - fromS) < 1e-9) {
      const dirn = Math.sign(last.s1 - last.s0) || Math.sign(toS - fromS);
      if (Math.sign(toS - last.s0) === dirn || toS === last.s0) {
        last.s1 = toS;
        if (last.s1 === last.s0) this.hist.pop();
        return;
      }
      this.hist.pop();
      this.hist.push({ edge, s0: fromS, s1: toS });
      return;
    }
    this.hist.push({ edge, s0: fromS, s1: toS });
  }

  // Recorded-history motion: advance loc by facingDist metres
  // (signed), applying the traversed segments to the spatial
  // rope the train string positions are walked from. The host
  // calls this (not locAhead) for physics displacement.
  advanceWithHistory(loc: TrainLoc, facingDist: number): TrainLoc {
    if (facingDist === 0) return loc;
    let rem = facingDist * loc.dir; // signed canonical metres
    const canonSign = rem > 0 ? 1 : -1;
    let e = loc.edge;
    let s = loc.s;
    let guard = 0;
    while (rem !== 0 && guard++ < 32) {
      const E = this.edges[e];
      const remain = rem > 0 ? E.length - s : s;
      if (Math.abs(rem) <= remain) {
        this.applySeg(e, s, s + rem);
        s += rem;
        rem = 0;
        break;
      }
      const bs = rem > 0 ? E.length : 0;
      this.applySeg(e, s, bs);
      rem -= canonSign * remain;
      const nx = canonSign > 0 ? this.forwardExit(e) : this.backwardExit(e);
      if (nx === null) {
        s = bs;
        rem = 0;
        break;
      }
      e = nx;
      s = canonSign > 0 ? 0 : this.edges[e].length;
    }
    loc.edge = e;
    loc.s = s;
    this.histLen = 0;
    for (const sg of this.hist) this.histLen += Math.abs(sg.s1 - sg.s0);
    this.trimHistory();
    return loc;
  }

  // Seed the travel history ending at loc by walking the
  // stateless facing-backward path (teleport/reset support).
  seedHistory(loc: TrainLoc): void {
    this.hist.length = 0;
    this.histLen = 0;
    const dir = loc.dir;
    let e = loc.edge;
    let s = loc.s;
    let rem = HIST_KEEP;
    const rev: HistSeg[] = [];
    let guard = 0;
    while (rem > 0 && guard++ < 64) {
      const E = this.edges[e];
      const remainBack = dir > 0 ? s : E.length - s;
      if (remainBack <= 1e-9) {
        const nx = dir > 0 ? this.backwardExit(e) : this.forwardExit(e);
        if (nx === null) break;
        e = nx;
        s = dir > 0 ? this.edges[e].length : 0;
        continue;
      }
      const take = Math.min(rem, remainBack);
      rev.push({ edge: e, s0: s - dir * take, s1: s });
      rem -= take;
      s -= dir * take;
      if (rem > 0 && take === remainBack) {
        const nx = dir > 0 ? this.backwardExit(e) : this.forwardExit(e);
        if (nx === null) break;
        e = nx;
        s = dir > 0 ? this.edges[e].length : 0;
      }
    }
    rev.reverse();
    for (const sg of rev) this.pushSeg(sg.edge, sg.s0, sg.s1);
  }

  // Forward distance along the facing direction from `from` to
  // `to`. Selected mode (optimistic=false, default) follows the
  // taken path under current switch selections and returns
  // graphSpan when the target is not on that path (e.g. beyond
  // the spur dead end). Optimistic mode takes the shortest graph
  // path ignoring selections (precomputed node matrices).
  distAlongPath(from: TrainLoc, to: Anchor, optimistic = false): number {
    const fe = this.edges[from.edge];
    const te = this.edges[to.edge];
    if (optimistic) {
      if (from.edge === to.edge) {
        const d = from.dir > 0 ? to.s - from.s : from.s - to.s;
        if (d >= 0) return d;
      }
      if (from.dir > 0) {
        const mid = this.fwdNodeDist[fe.b][te.a];
        if (!Number.isFinite(mid)) return this.graphSpan;
        return fe.length - from.s + mid + to.s;
      }
      const mid = this.bwdNodeDist[fe.a][te.b];
      if (!Number.isFinite(mid)) return this.graphSpan;
      return from.s + mid + (te.length - to.s);
    }
    let total = 0;
    let e = from.edge;
    let s = from.s;
    const dir = from.dir;
    for (let step = 0; step < this.edges.length * 3 + 8; step++) {
      const E = this.edges[e];
      if (e === to.edge) {
        const d = dir > 0 ? to.s - s : s - to.s;
        if (d >= 0) return total + d;
      }
      total += dir > 0 ? E.length - s : s;
      if (total > this.graphSpan) return this.graphSpan;
      const nx = dir > 0 ? this.forwardExit(e) : this.backwardExit(e);
      if (nx === null) return this.graphSpan;
      e = nx;
      s = dir > 0 ? 0 : this.edges[e].length;
    }
    return this.graphSpan;
  }

  // Signed facing distance to `to` along the taken path:
  // positive when ahead, negative (distance back along the path)
  // when just past.
  signedDistTo(from: TrainLoc, to: Anchor): number {
    const ahead = this.distAlongPath(from, to);
    const sd = this._sdFrom;
    sd.edge = to.edge; sd.s = to.s; sd.dir = from.dir;
    const behind = this.distAlongPath(sd, { edge: from.edge, s: from.s });
    return ahead <= behind ? ahead : -behind;
  }

  // Nearest station ahead on the facing path. Returns
  // graphSpan when none is reachable (spur dead end facing).
  nearestStationAhead(from: TrainLoc, optimistic = false): { idx: number; dist: number } {
    let best = this.graphSpan;
    let idx = -1;
    for (let i = 0; i < this.stations.length; i++) {
      const d = this.distAlongPath(from, this.stations[i].at, optimistic);
      if (d < best) { best = d; idx = i; }
    }
    return { idx, dist: best };
  }

  // Nearest switch node ahead on the facing (selected) path.
  nextJunction(loc: TrainLoc): JunctionAhead | null {
    let total = 0;
    let e = loc.edge;
    let s = loc.s;
    const dir = loc.dir;
    for (let step = 0; step < this.edges.length + 2; step++) {
      const E = this.edges[e];
      const remain = dir > 0 ? E.length - s : s;
      const nodeAtEnd = dir > 0 ? E.b : E.a;
      const sw = this.switchAtNode(nodeAtEnd);
      if (sw) return { node: nodeAtEnd, dist: total + remain, switchId: sw.id };
      total += remain;
      if (total > this.graphSpan) return null;
      const nx = dir > 0 ? this.forwardExit(e) : this.backwardExit(e);
      if (nx === null) return null;
      e = nx;
      s = dir > 0 ? 0 : this.edges[e].length;
    }
    return null;
  }

  distToSwitchAhead(loc: TrainLoc, sw: SwitchDef): number {
    return this.distAlongPath(loc, { edge: sw.incoming, s: this.edges[sw.incoming].length });
  }

  private historyDistToNode(loc: TrainLoc, node: NodeId): number {
    if (!this.atHistoryHead(loc)) return Infinity;
    let acc = 0;
    for (let i = this.hist.length - 1; i >= 1; i--) {
      const seg = this.hist[i];
      acc += Math.abs(seg.s1 - seg.s0);
      const E = this.edges[seg.edge];
      const startNode = seg.s1 >= seg.s0 ? E.a : E.b;
      if (startNode === node) return acc;
    }
    return Infinity;
  }

  // Tail-ward distance from loc back to the switch node along
  // the travelled path (history; stateless fallback when loc is
  // not the history head).
  distPastSwitch(loc: TrainLoc, sw: SwitchDef): number {
    const past = this.historyDistToNode(loc, sw.node);
    if (Number.isFinite(past)) return past;
    const fromNode: TrainLoc = { edge: sw.incoming, s: this.edges[sw.incoming].length, dir: loc.dir };
    return this.distAlongPath(fromNode, { edge: loc.edge, s: loc.s });
  }

  // Locked only while physically over the node: the loco has
  // passed it and the tail is still within the 84 m train extent
  // behind (distPast in [0, 84]). Throwing any time before the
  // loco reaches the node is allowed, however close.
  isSwitchLocked(loc: TrainLoc, sw: SwitchDef): boolean {
    const past = this.distPastSwitch(loc, sw);
    return past >= 0 && past < SWITCH_LOCK_EXTENT;
  }

  // Throw gate primitives + mirror decision (the host prefers the
  // Blood-backed BloodSim.canThrow over these two values).
  // distAheadOk is true within 300 m ahead facing, or when the
  // spur-entry switch is in context while on the spur.
  tryThrowSwitch(loc: TrainLoc, id: SwitchId, distAheadOk: boolean, arm?: SwitchArm): boolean {
    const sw = this.switchById(id);
    if (!canThrowPure(this.isSwitchLocked(loc, sw), distAheadOk)) return false;
    if (arm) sw.selected = arm;
    return true;
  }

  switchThrowRange(): number {
    return SWITCH_THROW_RANGE;
  }

  // Side the diverge arm leaves on, as seen by the driver on the
  // incoming edge: compares the arms 90 m past the node, right =
  // dot(delta, (-sin h, cos h)) with h the through-arm heading.
  divergeSide(id: SwitchId): "left" | "right" {
    const sw = this.switchById(id);
    const sT = Math.min(90, this.edges[sw.through].length);
    const sD = Math.min(90, this.edges[sw.diverge].length);
    const pt = this.posAtEdgeS(sw.through, sT, new THREE.Vector3());
    const pd = this.posAtEdgeS(sw.diverge, sD, new THREE.Vector3());
    const tan = this.tanAtCanon({ edge: sw.through, s: sT }, new THREE.Vector3());
    const h = Math.atan2(tan.z, tan.x);
    const right = (pd.x - pt.x) * -Math.sin(h) + (pd.z - pt.z) * Math.cos(h);
    return right >= 0 ? "right" : "left";
  }

  // Destination station name reached via one arm of a switch
  // (optimistic nearest station from the arm's start; "Depot"
  // when the arm reaches no station, i.e. the spur).
  armDestination(id: SwitchId, arm: SwitchArm): string {
    const sw = this.switchById(id);
    const outEdge = arm === "through" ? sw.through : sw.diverge;
    const fromLoc: TrainLoc = { edge: outEdge, s: 0, dir: 1 };
    // Destination = next station strictly ahead of the arm start
    // (a station anchored at the node itself is where you are).
    let best = this.graphSpan;
    let name = "Depot";
    for (const st of this.stations) {
      // Straight on never names a branch station: reaching it takes
      // another diverge further along.
      if (arm === "through" && this.edges[st.at.edge].kind !== "main") continue;
      const d = this.distAlongPath(fromLoc, st.at, true);
      if (d > 1 && d < best) { best = d; name = st.name; }
    }
    return name;
  }

  private posAtMasterS(m: number, out?: THREE.Vector3): THREE.Vector3 {
    const L = this.length;
    const mm = ((m % L) + L) % L;
    sampAt(this.mainSamp, (((mm + this.sunS) % L) + L) % L, this._sx);
    const o = out ?? new THREE.Vector3();
    o.set(this._sx.x, heightAtU(mm / L), this._sx.z);
    return o;
  }

  // World point at edge-local s (canonical a->b), interpolated from
  // the edge alignment samples; y from the analytic edge height.
  posAtEdgeS(edge: EdgeId, sLocal: number, out?: THREE.Vector3): THREE.Vector3 {
    const e = this.edges[edge];
    if (e.kind === "main") return this.posAtMasterS(e.s0 + sLocal, out);
    const o = out ?? new THREE.Vector3();
    sampAt(this.samp[edge]!, Math.min(Math.max(sLocal, 0), e.length), this._sx);
    o.set(this._sx.x, e.heightAt(sLocal), this._sx.z);
    return o;
  }

  posAtLoc(loc: Anchor, out?: THREE.Vector3): THREE.Vector3 {
    return this.posAtEdgeS(loc.edge, loc.s, out);
  }

  posAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    return this.posAtLoc(loc, out);
  }

  // Canonical (a->b) tangent, independent of facing dir.
  tanAtCanon(loc: Anchor, out?: THREE.Vector3): THREE.Vector3 {
    const e = this.edges[loc.edge];
    const sA = Math.min(Math.max(0, loc.s - 2), e.length - 4);
    const sB = Math.min(e.length, sA + 4);
    const a = this.posAtEdgeS(loc.edge, sA, this._ta);
    const b = this.posAtEdgeS(loc.edge, sB, this._tb);
    const r = out ?? new THREE.Vector3();
    return r.copy(b).sub(a).normalize();
  }

  // Facing tangent (dir x canonical).
  tanAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    const t = this.tanAtCanon(loc, out ?? new THREE.Vector3());
    if (loc.dir < 0) t.multiplyScalar(-1);
    return t;
  }

  sideAt(loc: Anchor, out?: THREE.Vector3): THREE.Vector3 {
    const t = this.tanAtCanon(loc, this._tt);
    const r = out ?? new THREE.Vector3();
    r.set(-t.z, 0, t.x);
    return r.normalize();
  }

  gradeAt(x: TrainLoc): number {
    const e = this.edges[x.edge];
    const sA = Math.max(0, x.s - 3);
    const sB = Math.min(e.length, x.s + 3);
    return (e.heightAt(sB) - e.heightAt(sA)) / Math.max(1e-6, sB - sA);
  }

  inTunnel(x: TrainLoc): boolean {
    for (const span of this.tunnels) {
      if (x.edge === span.edge && x.s >= span.s0l && x.s <= span.s1l) return true;
    }
    return false;
  }

  nearTunnelAhead(x: TrainLoc, within = 90): boolean {
    if (this.inTunnel(x)) return true;
    for (const span of this.tunnels) {
      if (this.distAlongPath(x, span.a0) < within) return true;
    }
    return false;
  }

  nearestTrack(x: number, z: number): { d: number; y: number; loc: TrainLoc } {
    // Exact nearest sample via expanding grid rings (samples now
    // cover main + branch + spur edges). Ties keep the lowest
    // sample index, matching a brute-force scan that only
    // replaces on `<`. `loc` is exact.
    const cell = TrackGraph.CELL;
    const samples = this.samples;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let best = Infinity;
    let bi = -1;
    const gx0 = cx - this.gridMinI;
    const gz0 = cz - this.gridMinJ;
    const outX = gx0 < 0 ? -gx0 : gx0 >= this.gridW ? gx0 - this.gridW + 1 : 0;
    const outZ = gz0 < 0 ? -gz0 : gz0 >= this.gridH ? gz0 - this.gridH + 1 : 0;
    if (Math.max(outX, outZ) <= TrackGraph.MAX_RING) {
      const grid = this.grid, gw = this.gridW, gh = this.gridH;
      const minI = this.gridMinI, minJ = this.gridMinJ;
      // Visit one grid cell, folding its samples into (best, bi).
      const visit = (ix: number, iz: number) => {
        const gx = ix - minI;
        if (gx < 0 || gx >= gw) return;
        const gz = iz - minJ;
        if (gz < 0 || gz >= gh) return;
        const bucket = grid[gz * gw + gx];
        for (let k = 0; k < bucket.length; k++) {
          const i = bucket[k];
          const p = samples[i];
          const dx = p.x - x;
          const dz = p.z - z;
          const d = dx * dx + dz * dz;
          if (d < best || (d === best && i < bi)) { best = d; bi = i; }
        }
      };
      let settled = false;
      for (let r = 0; r <= TrackGraph.MAX_RING && !settled; r++) {
        // Visit the perimeter cells of ring r (ring 0 is the query cell).
        if (r === 0) {
          visit(cx, cz);
        } else {
          for (let ix = cx - r; ix <= cx + r; ix++) { visit(ix, cz - r); visit(ix, cz + r); }
          for (let iz = cz - r + 1; iz <= cz + r - 1; iz++) { visit(cx - r, iz); visit(cx + r, iz); }
        }
        if (bi < 0) continue;
        const bd = Math.min(
          x - (cx - r) * cell, (cx + r + 1) * cell - x,
          z - (cz - r) * cell, (cz + r + 1) * cell - z,
        );
        if (bd * bd > best) settled = true;
      }
      if (settled) {
        const bp = samples[bi];
        return { d: Math.sqrt(best), y: bp.y, loc: { ...bp.loc } };
      }
    }
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const dx = p.x - x;
      const dz = p.z - z;
      const d = dx * dx + dz * dz;
      if (d < best || (d === best && i < bi)) { best = d; bi = i; }
    }
    const bp = samples[bi];
    return { d: Math.sqrt(best), y: bp.y, loc: { ...bp.loc } };
  }
}

export { TrackGraph };
export const route = new TrackGraph();

