import * as THREE from "three";
import { canThrow as canThrowPure } from "./sim";

// Track graph (Phase 2b1 + 3a City + 3b Seaside): the main loop
// split into interval edges between station/junction nodes, plus
// the Eastfield chord branch (J-East -> Rejoin, kind "branch",
// limit 18), the City branch (J-City -> Riverton, kind "branch",
// limit 22, NE detour to City Central merging trailing at
// Riverton), the Seaside branch (J-Sea -> Sunnybrook, kind
// "branch", limit 16, west detour to Pier Head merging trailing
// at Sunnybrook), the Mountain branch (J-Mtn at master s=250 ->
// Oakham node, kind "branch", limit 18, NW detour through tunnel
// 2, the lake viaduct and Falls Halt, merging trailing at
// Oakham; outbound is the near leg and the return the far-north
// leg, the only simple non-crossing hairpin) and the Sunnybrook
// depot spur (Sunnybrook ->
// Buffer, kind "spur", dead end), each a new CatmullRom curve
// starting/ending exactly at the
// node points it joins. Main edges share the master CatmullRom
// curve, so loop
// geometry is bit-identical to the scalar route. Runtime state is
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
// seedHistory on teleports/resets. The legacy scalar route.* API
// (posAt(s), stations[].s, wrap, distAhead, ...) remains a main-loop
// shim for build-time callers only (world ribbons, scenery scatter,
// station construction, ?s= master mapping).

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
  s: number;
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
  curve: THREE.CatmullRomCurve3;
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
  frac: number;
  s: number;
}

export interface CrossingDef {
  frac: number;
  s: number;
  at: Anchor;
}

// One tunnel bore span on one edge (edge-local s0l..s1l).
// route.tunnels[0] is the main-line tunnel (s0/s1 = master
// mileposts); route.tunnel aliases it for the scalar shim.
export interface TunnelSpan {
  s0: number;
  s1: number;
  len: number;
  edge: EdgeId;
  s0l: number;
  s1l: number;
  a0: Anchor;
  a1: Anchor;
}
export type TunnelDef = TunnelSpan;

// Mountain lake basin (Phase 3c): gaussian-cosine dip in the
// terrain functions (world.groundBase + scenery.approxGround)
// centred here; the water disc sits at waterY. Tuned by numeric
// probe: the basin centre sits 25 m south of the outbound leg
// just after the tunnel-2 exit portal, so the leg crosses the
// lake on a viaduct. (The kickoff sketch centred it at
// (-480,-380); that point lies inside the tunnel-2 bore span
// for every straight bore through the (-420,-420) hill.)
export const MOUNTAIN_LAKE = { x: -500, z: -430, radius: 130, depth: 9.5, waterY: -2.5 };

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

const PTS: Array<[number, number]> = [
  [-340, -60], [-180, -215], [80, -255], [300, -175], [405, 10],
  [300, 195], [60, 255], [-220, 215], [-395, 95],
];

// Periodic in u (2*pi*integer frequencies: 2 and 6 cycles), so height
// and grade are continuous across the u=0/1 seam. The Phase 1 second
// term used 11*pi (5.5 cycles), which jumped ~2 m at the seam and
// spiked the grade to 0.348 near s=0.
export function heightAtU(u: number): number {
  return 3.0 * Math.sin(u * Math.PI * 4 + 0.6) + 1.1 * Math.sin(u * Math.PI * 12 + 2.0);
}

const HIST_KEEP = 280; // metres of travel history retained
const SWITCH_LOCK_EXTENT = 84; // train length across a node locks it
const SWITCH_THROW_RANGE = 300; // actionable window ahead (facing)

class TrackGraph {
  curve: THREE.CatmullRomCurve3;
  length: number; // master (main-loop) length; scalar shim datum
  graphSpan: number = 0; // sum of all edge lengths; unreachable sentinel
  nodes: TrackNode[] = [];
  edges: TrackEdge[] = [];
  stations: StationDef[] = [];
  crossings: CrossingDef[] = [];
  switches: SwitchDef[] = [];
  tunnel: TunnelSpan = { s0: 0, s1: 0, len: 0, edge: 0, s0l: 0, s1l: 0, a0: { edge: 0, s: 0 }, a1: { edge: 0, s: 0 } };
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

  constructor() {
    const v3 = PTS.map(([x, z], i) => new THREE.Vector3(x, heightAtU(i / PTS.length), z));
    this.curve = new THREE.CatmullRomCurve3(v3, true, "catmullrom", 0.65);
    this.length = this.curve.getLength();
    const L = this.length;

    const names = ["Sunnybrook", "Oakham", "Riverton", "Hillcrest"];
    const colors = ["#14555a", "#9e2b25", "#2d5a3d", "#7a4a8c"];
    const fracs = [0.02, 0.27, 0.52, 0.785];
    // Junction mileposts: J-City at master s=655 (splits the
    // Oakham -> J-East main edge), J-East u~0.34, rejoin u~0.60,
    // J-Sea at master s=1900 (splits the Hillcrest -> Sunnybrook
    // main edge; probed position (-379, -2.88, 124)), J-Mtn at
    // master s=250 (splits the Sunnybrook -> Oakham main edge;
    // probed position (-159, 2.81, -224), 87 m before crossing 1
    // at s=337 on the through arm).
    const junctionSpecs: Array<{ s: number; stationIdx: number }> = [
      { s: 655, stationIdx: -1 },
      { s: 0.34 * L, stationIdx: -1 },
      { s: 0.6 * L, stationIdx: -1 },
      { s: 1900, stationIdx: -1 },
      { s: 250, stationIdx: -1 },
    ];
    const nodeSpecs: Array<{ s: number; stationIdx: number }> = [
      ...fracs.map((frac, i) => ({ s: frac * L, stationIdx: i })),
      ...junctionSpecs,
    ].sort((a, b) => a.s - b.s);
    this.nodes = nodeSpecs.map((n, id) => ({ id, s: n.s, stationIdx: n.stationIdx }));
    const sunnyNode = this.nodes.find((n) => n.stationIdx === 0)!;
    const jCityNode = this.nodes.find((n) => Math.abs(n.s - 655) < 0.5)!;
    const jNode = this.nodes.find((n) => Math.abs(n.s - 0.34 * L) < 0.5)!;
    const rejoinNode = this.nodes.find((n) => Math.abs(n.s - 0.6 * L) < 0.5)!;
    const jSeaNode = this.nodes.find((n) => Math.abs(n.s - 1900) < 0.5)!;
    const jMtnNode = this.nodes.find((n) => Math.abs(n.s - 250) < 0.5)!;
    this.sunnybrookNode = sunnyNode.id;
    this.jCityNode = jCityNode.id;
    this.jEastNode = jNode.id;
    this.jSeaNode = jSeaNode.id;
    this.jMtnNode = jMtnNode.id;
    this.rejoinNode = rejoinNode.id;
    this.bufferNode = this.nodes.length;
    this.nodes.push({ id: this.bufferNode, s: sunnyNode.s, stationIdx: -1 });
    const nN = nodeSpecs.length;
    this.edges = this.nodes.slice(0, nN).map((node, id) => {
      const b = this.nodes[(id + 1) % nN];
      const len = id + 1 < nN ? b.s - node.s : b.s + L - node.s;
      const edge: TrackEdge = {
        id, a: node.id, b: b.id, s0: node.s, length: len,
        kind: "main", speedLimit: 30, curve: this.curve,
        heightAt: (sLocal: number) => heightAtU(this.wrap(node.s + sLocal) / L),
        samples: [],
      };
      return edge;
    });
    const mainEdgeByEnds = (a: NodeId, b: NodeId): EdgeId =>
      this.edges.find((e) => e.a === a && e.b === b)!.id;
    const oakhamNode = this.nodes.find((n) => n.stationIdx === 1)!;
    const rivertonNode = this.nodes.find((n) => n.stationIdx === 2)!;
    const hillcrestNode = this.nodes.find((n) => n.stationIdx === 3)!;

    // Eastfield chord branch: J-East point -> inside-loop control
    // points -> rejoin point (endpoints exact). Height is a cosine
    // blend of the endpoint master heights plus a gentle sine.
    const sJ = jNode.s;
    const sR = rejoinNode.s;
    const pJ = this.posAtMasterS(sJ, new THREE.Vector3());
    const pR = this.posAtMasterS(sR, new THREE.Vector3());
    const hJ = heightAtU(sJ / L);
    const hR = heightAtU(sR / L);
    const branchPts: Array<[number, number]> = [
      [pJ.x, pJ.z], [232, -118], [210, -60], [194, 60], [205, 150], [pR.x, pR.z],
    ];
    const branchCurve = new THREE.CatmullRomCurve3(
      branchPts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "catmullrom", 0.5,
    );
    const branchLen = branchCurve.getLength();
    const branchHeightAt = (sLocal: number): number => {
      const t = THREE.MathUtils.clamp(sLocal / branchLen, 0, 1);
      const blend = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return hJ + (hR - hJ) * blend + 1.0 * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t + 0.6);
    };
    this.branchEdge = this.edges.length;
    this.edges.push({
      id: this.branchEdge, a: jNode.id, b: rejoinNode.id, s0: sJ, length: branchLen,
      kind: "branch", speedLimit: 18, curve: branchCurve,
      heightAt: branchHeightAt, samples: [],
    });

    // City branch (Phase 3a): J-City -> Riverton node, diverging NE
    // out of the loop to City Central by the NE skyline and merging
    // trailing at Riverton (single outgoing edge there, so the
    // city incoming successor is the next main edge automatically).
    // Apex control points lie on a circular arc (R~140) so the
    // heading change stays gradual (numeric probe: max adjacent
    // tangent change ~16deg per 10 m, grade <=0.02). Height is a
    // cosine blend of the endpoint master heights plus an 8 m mid
    // bump decaying to zero at both ends (elevated feel).
    const pJC = this.posAtMasterS(jCityNode.s, new THREE.Vector3());
    const hJC = heightAtU(jCityNode.s / L);
    const pRiv = this.posAtMasterS(rivertonNode.s, new THREE.Vector3());
    const hRiv = heightAtU(rivertonNode.s / L);
    const cityCtrl: Array<[number, number]> = [
      [300, -300], [440, -390], [559, -470], [594, -487], [632, -494],
      [671, -490], [707, -475], [738, -451], [761, -420], [774, -383],
      [722, -298], [658, -176], [588, -66], [524, 24], [472, 72],
      [424, 102], [388, 124],
    ];
    const cityCurve = new THREE.CatmullRomCurve3(
      [[pJC.x, pJC.z], ...cityCtrl, [pRiv.x, pRiv.z]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false, "centripetal",
    );
    const cityLen = cityCurve.getLength();
    const cityHeightAt = (sLocal: number): number => {
      const t = THREE.MathUtils.clamp(sLocal / cityLen, 0, 1);
      const blend = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return hJC + (hRiv - hJC) * blend + 8 * Math.sin(Math.PI * t);
    };
    this.cityEdge = this.edges.length;
    this.edges.push({
      id: this.cityEdge, a: jCityNode.id, b: rivertonNode.id, s0: jCityNode.s, length: cityLen,
      kind: "branch", speedLimit: 22, curve: cityCurve,
      heightAt: cityHeightAt, samples: [],
    });

    // Seaside branch (Phase 3b): J-Sea -> Sunnybrook node,
    // diverging west off the Hillcrest -> Sunnybrook main edge to
    // the Pier Head apex and merging trailing at Sunnybrook
    // (single outgoing main edge there for the seaside incoming,
    // so its successor is automatic). Control points form one
    // smooth west bulge through the apex (-680, 40) (numeric
    // probe: length ~805 m, max tangent change ~17deg per 10 m,
    // grade <=0.015, no self-intersection, bounds within the
    // +-840 terrain). Height is a cosine blend of the endpoint
    // master heights plus a gentle sine (<=1.2 m).
    const pJSea = this.posAtMasterS(jSeaNode.s, new THREE.Vector3());
    const hJSea = heightAtU(jSeaNode.s / L);
    const pSun = this.posAtMasterS(sunnyNode.s, new THREE.Vector3());
    const hSun = heightAtU(sunnyNode.s / L);
    const seaCtrl: Array<[number, number]> = [
      [-470, 105], [-560, 80], [-640, 55], [-680, 40], [-700, -10],
      [-660, -70], [-560, -120], [-460, -130], [-380, -120],
    ];
    const seaCurve = new THREE.CatmullRomCurve3(
      [[pJSea.x, pJSea.z], ...seaCtrl, [pSun.x, pSun.z]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false, "centripetal",
    );
    const seaLen = seaCurve.getLength();
    const seaHeightAt = (sLocal: number): number => {
      const t = THREE.MathUtils.clamp(sLocal / seaLen, 0, 1);
      const blend = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return hJSea + (hSun - hJSea) * blend + 1.2 * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t + 0.6);
    };
    this.seasideEdge = this.edges.length;
    this.edges.push({
      id: this.seasideEdge, a: jSeaNode.id, b: sunnyNode.id, s0: jSeaNode.s, length: seaLen,
      kind: "branch", speedLimit: 16, curve: seaCurve,
      heightAt: seaHeightAt, samples: [],
    });

    // Mountain branch (Phase 3c): J-Mtn -> Oakham node, diverging
    // NW to tunnel 2 through the hill mound at ~(-420,-420), the
    // lake viaduct just past the exit portal, Falls Halt on the
    // outbound leg after the lake, a west-end hairpin bend and a
    // far-north return leg merging trailing at Oakham (single
    // outgoing main edge there). Topology note (numeric probe):
    // a hairpin whose return leg passes south of J-Mtn or north
    // of it must cross either the outbound leg or the main loop
    // (Jordan-curve argument); the simple form is outbound = near
    // leg heading WNW, return = far-north leg, as built here.
    // Probe: length 1377 m, max kink 19deg/10m, grade <=0.011,
    // min self-distance 35 m (hairpin), bounds within +-840,
    // tunnel section straight (max deviation 0.5 m over the
    // 120 m bore), >=38 m clear of the NW skyline boxes. Height
    // is a cosine blend of the endpoint master heights plus a
    // 4 m sine bump, so the bore sits near the hill shoulder
    // height (~4.8 m vs ~4.0 m natural at the hill centre).
    const pJM = this.posAtMasterS(jMtnNode.s, new THREE.Vector3());
    const hJM = heightAtU(jMtnNode.s / L);
    const pOak2 = this.posAtMasterS(oakhamNode.s, new THREE.Vector3());
    const hOak2 = heightAtU(oakhamNode.s / L);
    const mtnCtrl: Array<[number, number]> = [
      [-225, -265], [-290, -322], [-340, -372], [-388, -398], [-436, -424],
      [-484, -450], [-532, -476], [-585, -486], [-603, -505], [-585, -540],
      [-528, -535], [-460, -512], [-380, -492], [-295, -455], [-210, -415],
      [-120, -372], [-30, -330], [55, -292], [110, -265],
    ];
    const mtnCurve = new THREE.CatmullRomCurve3(
      [[pJM.x, pJM.z], ...mtnCtrl, [pOak2.x, pOak2.z]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false, "centripetal",
    );
    const mtnLen = mtnCurve.getLength();
    const mtnHeightAt = (sLocal: number): number => {
      const t = THREE.MathUtils.clamp(sLocal / mtnLen, 0, 1);
      const blend = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return hJM + (hOak2 - hJM) * blend + 4 * Math.sin(Math.PI * t);
    };
    this.mountainEdge = this.edges.length;
    this.edges.push({
      id: this.mountainEdge, a: jMtnNode.id, b: oakhamNode.id, s0: jMtnNode.s, length: mtnLen,
      kind: "branch", speedLimit: 18, curve: mtnCurve,
      heightAt: mtnHeightAt, samples: [],
    });
    // Tunnel-2 bore: 120 m span whose centre is shifted 25 m
    // east of the hill-centre point (nearest curve point to
    // (-420,-420)), so the exit portal clears the lake crossing
    // (nearest point to MOUNTAIN_LAKE centre) by ~40 m of runs.
    let mtnS1l = 0;
    {
      const tmp = new THREE.Vector3();
      let sHill = mtnLen * 0.25;
      let bd = Infinity;
      for (let sPos = 0; sPos <= mtnLen; sPos += 2) {
        const p = this.posAtEdgeS(this.mountainEdge, sPos, tmp);
        const d = (p.x + 420) * (p.x + 420) + (p.z + 420) * (p.z + 420);
        if (d < bd) { bd = d; sHill = sPos; }
      }
      const s0l = Math.max(30, sHill - 85);
      mtnS1l = s0l + 120;
      let bdL = Infinity;
      for (let sPos = 0; sPos <= mtnLen; sPos += 2) {
        const p = this.posAtEdgeS(this.mountainEdge, sPos, tmp);
        const d = (p.x - MOUNTAIN_LAKE.x) * (p.x - MOUNTAIN_LAKE.x) + (p.z - MOUNTAIN_LAKE.z) * (p.z - MOUNTAIN_LAKE.z);
        if (d < bdL) { bdL = d; this.mountainLakeS = sPos; }
      }
    }

    // Depot spur: Sunnybrook point westward to the buffer node.
    const pS = this.posAtMasterS(sunnyNode.s, new THREE.Vector3());
    const hS = heightAtU(sunnyNode.s / L);
    const spurPts: Array<[number, number]> = [
      [pS.x, pS.z], [pS.x - 38, pS.z + 10], [pS.x - 78, pS.z + 22], [pS.x - 118, pS.z + 34],
    ];
    const spurCurve = new THREE.CatmullRomCurve3(
      spurPts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "catmullrom", 0.5,
    );
    const spurLen = spurCurve.getLength();
    const spurHeightAt = (sLocal: number): number => {
      const t = THREE.MathUtils.clamp(sLocal / spurLen, 0, 1);
      return hS + 0.8 * Math.sin(Math.PI * t);
    };
    this.spurEdge = this.edges.length;
    this.edges.push({
      id: this.spurEdge, a: sunnyNode.id, b: this.bufferNode, s0: sunnyNode.s, length: spurLen,
      kind: "spur", speedLimit: 30, curve: spurCurve,
      heightAt: spurHeightAt, samples: [],
    });
    this.graphSpan = this.edges.reduce((acc, e) => acc + e.length, 0);

    // Switches: J-East (through = main via Riverton, diverge =
    // Eastfield branch), Sunnybrook (through = next main, diverge =
    // spur), J-City (through = main toward J-East, diverge = City
    // branch), J-Sea (through = main toward Sunnybrook, diverge
    // = Seaside branch) and J-Mtn (through = main toward Oakham,
    // diverge = Mountain branch).
    this.switches = [
      {
        id: 0, node: jNode.id,
        incoming: mainEdgeByEnds(jCityNode.id, jNode.id),
        through: mainEdgeByEnds(jNode.id, rivertonNode.id),
        diverge: this.branchEdge, selected: "through",
      },
      {
        id: 1, node: sunnyNode.id,
        incoming: mainEdgeByEnds(jSeaNode.id, sunnyNode.id),
        through: mainEdgeByEnds(sunnyNode.id, jMtnNode.id),
        diverge: this.spurEdge, selected: "through",
      },
      {
        id: 2, node: jCityNode.id,
        incoming: mainEdgeByEnds(oakhamNode.id, jCityNode.id),
        through: mainEdgeByEnds(jCityNode.id, jNode.id),
        diverge: this.cityEdge, selected: "through",
      },
      {
        id: 3, node: jSeaNode.id,
        incoming: mainEdgeByEnds(hillcrestNode.id, jSeaNode.id),
        through: mainEdgeByEnds(jSeaNode.id, sunnyNode.id),
        diverge: this.seasideEdge, selected: "through",
      },
      {
        id: 4, node: jMtnNode.id,
        incoming: mainEdgeByEnds(sunnyNode.id, jMtnNode.id),
        through: mainEdgeByEnds(jMtnNode.id, oakhamNode.id),
        diverge: this.mountainEdge, selected: "through",
      },
    ];

    // Incident edge lists in edge-id order (main edges first).
    this.outEdges = this.nodes.map((n) => this.edges.filter((e) => e.a === n.id).map((e) => e.id));
    this.inEdges = this.nodes.map((n) => this.edges.filter((e) => e.b === n.id).map((e) => e.id));
    this.fwdNodeDist = this.computeNodeDist(false);
    this.bwdNodeDist = this.computeNodeDist(true);

    // Station array order is the timetable itinerary order:
    // Sunnybrook, Oakham, City Central, Riverton, Hillcrest
    // (win = serve all five). Eastfield stays freeroam-only, last.
    const mkStation = (name: string, color: string, at: Anchor, side: 1 | -1, timetable: boolean): StationDef => {
      const st: StationDef = { name, color, at, side, timetable, frac: 0, s: 0 };
      Object.defineProperties(st, {
        s: { enumerable: true, get: () => this.masterSOf(at) },
        frac: { enumerable: true, get: () => this.masterSOf(at) / L },
      });
      return st;
    };
    // City Central: nearest curve point in the mid range to the
    // planned apex anchor (620, -520); side -1 puts the platform on
    // the skyline side of the apex arc.
    let cityS = cityLen * 0.35;
    {
      const tmp = new THREE.Vector3();
      let bd = Infinity;
      for (let sPos = cityLen * 0.25; sPos <= cityLen * 0.7; sPos += 2) {
        const p = this.posAtEdgeS(this.cityEdge, sPos, tmp);
        const d = (p.x - 620) * (p.x - 620) + (p.z + 520) * (p.z + 520);
        if (d < bd) { bd = d; cityS = sPos; }
      }
    }
    // Eastfield: freeroam-only station mid-branch, nearest curve
    // point in the mid range to the planned anchor (205, 150).
    let eastS = branchLen * 0.5;
    {
      const tmp = new THREE.Vector3();
      let bd = Infinity;
      for (let sPos = branchLen * 0.35; sPos <= branchLen * 0.85; sPos += 2) {
        const p = this.posAtEdgeS(this.branchEdge, sPos, tmp);
        const d = (p.x - 205) * (p.x - 205) + (p.z - 150) * (p.z - 150);
        if (d < bd) { bd = d; eastS = sPos; }
      }
    }
    // Pier Head: freeroam-only station at the seaside apex
    // (~45% along, nearest curve point to (-695, -5) in the mid
    // range; tangent there runs south so side -1 puts the
    // platform due west, facing the water).
    let pierS = seaLen * 0.45;
    {
      const tmp = new THREE.Vector3();
      let bd = Infinity;
      for (let sPos = seaLen * 0.35; sPos <= seaLen * 0.6; sPos += 2) {
        const p = this.posAtEdgeS(this.seasideEdge, sPos, tmp);
        const d = (p.x + 695) * (p.x + 695) + (p.z + 5) * (p.z + 5);
        if (d < bd) { bd = d; pierS = sPos; }
      }
    }
    // Falls Halt: freeroam-only station on the mountain outbound
    // leg after tunnel 2 and the lake viaduct (search starts
    // 125 m past the exit portal so the platform, laid back
    // 108 m from the anchor, clears the bore), nearest curve
    // point in that range to the planned anchor (-520,-330) —
    // the simple-topology curve passes ~135 m north of that
    // sketch point (see the mountain-edge note). Tangent there
    // runs WNW, so side -1 puts the platform on the lake side.
    let fallsS = Math.min(mtnLen, mtnS1l + 160);
    {
      const tmp = new THREE.Vector3();
      let bd = Infinity;
      for (let sPos = mtnS1l + 125; sPos <= Math.min(mtnLen, mtnS1l + 340); sPos += 2) {
        const p = this.posAtEdgeS(this.mountainEdge, sPos, tmp);
        const d = (p.x + 520) * (p.x + 520) + (p.z + 330) * (p.z + 330);
        if (d < bd) { bd = d; fallsS = sPos; }
      }
    }
    this.stations = [
      mkStation(names[0], colors[0], { edge: sunnyNode.id, s: 0 }, 1, true),
      mkStation(names[1], colors[1], { edge: oakhamNode.id, s: 0 }, 1, true),
      mkStation("City Central", "#31578f", { edge: this.cityEdge, s: cityS }, -1, true),
      mkStation(names[2], colors[2], { edge: rivertonNode.id, s: 0 }, 1, true),
      mkStation(names[3], colors[3], { edge: hillcrestNode.id, s: 0 }, 1, true),
      mkStation("Eastfield", "#b7791f", { edge: this.branchEdge, s: eastS }, 1, false),
      mkStation("Pier Head", "#1b7f8e", { edge: this.seasideEdge, s: pierS }, -1, false),
      mkStation("Falls Halt", "#4a7d8c", { edge: this.mountainEdge, s: fallsS }, -1, false),
    ];
    this.crossings = [0.16, 0.4].map((frac) => {
      const at = this.locAtS(frac * L);
      const c: CrossingDef = { frac: 0, s: 0, at };
      Object.defineProperties(c, {
        s: { enumerable: true, get: () => this.masterSOf(at) },
        frac: { enumerable: true, get: () => this.masterSOf(at) / L },
      });
      return c;
    });
    {
      const s0m = 0.635 * L;
      const s1m = 0.715 * L;
      const a0 = this.locAtS(s0m);
      const a1 = this.locAtS(s1m);
      const mainSpan: TunnelSpan = {
        s0: s0m, s1: s1m, len: s1m - s0m,
        edge: a0.edge, s0l: a0.s, s1l: a1.s,
        a0: { edge: a0.edge, s: a0.s }, a1: { edge: a1.edge, s: a1.s },
      };
      const mtnS0l = mtnS1l - 120;
      const mtnSpan: TunnelSpan = {
        s0: this.masterSOf({ edge: this.mountainEdge, s: mtnS0l }),
        s1: this.masterSOf({ edge: this.mountainEdge, s: mtnS1l }),
        len: 120,
        edge: this.mountainEdge, s0l: mtnS0l, s1l: mtnS1l,
        a0: { edge: this.mountainEdge, s: mtnS0l },
        a1: { edge: this.mountainEdge, s: mtnS1l },
      };
      this.tunnels = [mainSpan, mtnSpan];
      this.tunnel = mainSpan;
    }

    const n = 460;
    for (let i = 0; i < n; i++) {
      const loc = this.locAtS((i / n) * L);
      const p = this.posAtLoc(loc, new THREE.Vector3());
      const sample: TrackSample = { x: p.x, y: p.y, z: p.z, s: loc.s, loc };
      this.samples.push(sample);
      this.edges[loc.edge].samples.push(sample);
    }
    for (const e of this.edges) {
      if (e.kind === "main") continue;
      const cnt = Math.ceil(e.length / 4);
      for (let i = 0; i < cnt; i++) {
        const loc: TrainLoc = { edge: e.id, s: (i / cnt) * e.length, dir: 1 };
        const p = this.posAtLoc(loc, new THREE.Vector3());
        const sample: TrackSample = { x: p.x, y: p.y, z: p.z, s: loc.s, loc };
        this.samples.push(sample);
        e.samples.push(sample);
      }
    }
    // Bucket samples into the spatial grid used by nearestTrack.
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

  wrap(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  uAt(s: number): number {
    return this.wrap(s) / this.length;
  }

  // Master (main-loop) milepost of a location. Exact for main
  // edges; for branch/spur edges it interpolates from the a-node
  // milepost (scalar shim only — runtime paths use locs).
  masterSOf(loc: Anchor): number {
    return this.wrap(this.edges[loc.edge].s0 + loc.s);
  }

  // Location at a master milepost on the main loop (scalar shim /
  // ?s= mapping). Main edges only.
  locAtS(masterS: number, dir: 1 | -1 = 1): TrainLoc {
    const m = this.wrap(masterS);
    for (const e of this.edges) {
      if (e.kind !== "main") continue;
      const d = this.wrap(m - e.s0);
      if (d < e.length) return { edge: e.id, s: d, dir };
    }
    const e0 = this.edges[0];
    return { edge: e0.id, s: 0, dir };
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

  // Locked over the node: the node lies within the 84 m train
  // extent ahead of or behind the loco along the facing path.
  isSwitchLocked(loc: TrainLoc, sw: SwitchDef): boolean {
    if (this.distToSwitchAhead(loc, sw) < SWITCH_LOCK_EXTENT) return true;
    return this.distPastSwitch(loc, sw) < SWITCH_LOCK_EXTENT;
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
      const d = this.distAlongPath(fromLoc, st.at, true);
      if (d > 1 && d < best) { best = d; name = st.name; }
    }
    return name;
  }

  private posAtMasterS(m: number, out?: THREE.Vector3): THREE.Vector3 {
    const u = this.uAt(m);
    const p = this.curve.getPointAt(u, out);
    p.y = heightAtU(u);
    return p;
  }

  // World point at edge-local s (canonical a->b). Main edges ride
  // the master curve; branch/spur ride their own curves with the
  // analytic edge height.
  posAtEdgeS(edge: EdgeId, sLocal: number, out?: THREE.Vector3): THREE.Vector3 {
    const e = this.edges[edge];
    if (e.kind === "main") return this.posAtMasterS(e.s0 + sLocal, out);
    const u = THREE.MathUtils.clamp(sLocal / e.length, 0, 1);
    const p = e.curve.getPointAt(u, out);
    p.y = e.heightAt(sLocal);
    return p;
  }

  posAtLoc(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    return this.posAtEdgeS(loc.edge, loc.s, out);
  }

  posAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3;
  posAt(s: number, out?: THREE.Vector3): THREE.Vector3;
  posAt(x: TrainLoc | number, out?: THREE.Vector3): THREE.Vector3 {
    return typeof x === "number" ? this.posAtMasterS(x, out) : this.posAtLoc(x, out);
  }

  // Canonical (a->b) tangent, independent of facing dir.
  tanAtCanon(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    const e = this.edges[loc.edge];
    const sA = Math.max(0, loc.s - 2);
    const sB = Math.min(e.length, loc.s + 2);
    const a = this.posAtEdgeS(loc.edge, sA, this._ta);
    const b = this.posAtEdgeS(loc.edge, sB, this._tb);
    const r = out ?? new THREE.Vector3();
    if (sB - sA < 1e-6) {
      return r.copy(e.curve.getTangentAt(THREE.MathUtils.clamp(loc.s / e.length, 0, 1)));
    }
    return r.copy(b).sub(a).normalize();
  }

  // Facing tangent (dir x canonical). Scalar form is the legacy shim.
  tanAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3;
  tanAt(s: number, out?: THREE.Vector3): THREE.Vector3;
  tanAt(x: TrainLoc | number, out?: THREE.Vector3): THREE.Vector3 {
    if (typeof x === "number") {
      const a = this.posAtMasterS(x - 2, this._ta);
      const b = this.posAtMasterS(x + 2, this._tb);
      const r = out ?? new THREE.Vector3();
      return r.copy(b).sub(a).normalize();
    }
    const t = this.tanAtCanon(x, out ?? new THREE.Vector3());
    if (x.dir < 0) t.multiplyScalar(-1);
    return t;
  }

  sideAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3;
  sideAt(s: number, out?: THREE.Vector3): THREE.Vector3;
  sideAt(x: TrainLoc | number, out?: THREE.Vector3): THREE.Vector3 {
    const t = this.tanAtCanon(typeof x === "number" ? this.locAtS(x) : x, this._tt);
    const r = out ?? new THREE.Vector3();
    r.set(-t.z, 0, t.x);
    return r.normalize();
  }

  gradeAt(loc: TrainLoc): number;
  gradeAt(s: number): number;
  gradeAt(x: TrainLoc | number): number {
    if (typeof x === "number") {
      // posAt(m).y is heightAtU(uAt(m)) by construction, so the grade
      // needs no curve evaluations or allocations (physics substeps).
      return (heightAtU(this.uAt(x + 3)) - heightAtU(this.uAt(x - 3))) / 6;
    }
    const e = this.edges[x.edge];
    const sA = Math.max(0, x.s - 3);
    const sB = Math.min(e.length, x.s + 3);
    return (e.heightAt(sB) - e.heightAt(sA)) / Math.max(1e-6, sB - sA);
  }

  // Legacy scalar shim (build-time / ?s= only; runtime uses loc forms).
  distAhead(from: number, to: number): number {
    return this.wrap(to - from);
  }

  inTunnel(loc: TrainLoc): boolean;
  inTunnel(s: number): boolean;
  inTunnel(x: TrainLoc | number): boolean {
    if (typeof x === "number") {
      // Scalar shim is master-loop only: the main tunnel span.
      const w = this.wrap(x);
      return w >= this.tunnel.s0 && w <= this.tunnel.s1;
    }
    for (const span of this.tunnels) {
      if (x.edge === span.edge && x.s >= span.s0l && x.s <= span.s1l) return true;
    }
    return false;
  }

  nearTunnelAhead(loc: TrainLoc, within?: number): boolean;
  nearTunnelAhead(s: number, within?: number): boolean;
  nearTunnelAhead(x: TrainLoc | number, within = 90): boolean {
    if (typeof x === "number") {
      const d = this.distAhead(x, this.tunnel.s0);
      return d < within || this.inTunnel(x);
    }
    if (this.inTunnel(x)) return true;
    for (const span of this.tunnels) {
      if (this.distAlongPath(x, span.a0) < within) return true;
    }
    return false;
  }

  distToTrack(x: number, z: number): number {
    return this.nearestTrack(x, z).d;
  }

  nearestTrack(x: number, z: number): { d: number; y: number; s: number; loc: TrainLoc } {
    // Exact nearest sample via expanding grid rings (samples now
    // cover main + branch + spur edges). Ties keep the lowest
    // sample index, matching a brute-force scan that only
    // replaces on `<`. The returned `s` is the scalar-shim
    // milepost (masterSOf of the winning loc); `loc` is exact.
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
        return { d: Math.sqrt(best), y: bp.y, s: this.masterSOf(bp.loc), loc: { ...bp.loc } };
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
    return { d: Math.sqrt(best), y: bp.y, s: this.masterSOf(bp.loc), loc: { ...bp.loc } };
  }
}

export { TrackGraph };
export const route = new TrackGraph();

