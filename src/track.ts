import * as THREE from "three";

// Track graph (Phase 2a, spec step A): the single closed loop split
// into interval edges between station nodes (+ junction placeholder
// nodes at the future J-East/rejoin mileposts). One shared master
// CatmullRom curve backs every edge, so edge-local geometry is the
// same closed curve as the Phase 1 scalar route. Runtime state is a
// TrainLoc {edge, s (edge-local, canonical a->b), dir}; locAhead/
// locBehind/distAlongPath walk edges (single cycle here; junction
// selection arrives with the Eastfield branch in Phase 2b).
// The legacy scalar route.* API (posAt(s), stations[].s, wrap,
// distAhead, ...) remains as a shim for build-time callers only
// (world track ribbons, scenery scatter, station construction).

export type NodeId = number;
export type EdgeId = number;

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

export interface StationDef {
  name: string;
  color: string;
  at: Anchor;
  side: 1 | -1;
  frac: number;
  s: number;
}

export interface CrossingDef {
  frac: number;
  s: number;
  at: Anchor;
}

export interface TunnelDef {
  s0: number;
  s1: number;
  len: number;
  edge: EdgeId;
  s0l: number;
  s1l: number;
  a0: Anchor;
  a1: Anchor;
}

export interface JunctionAhead {
  node: NodeId;
  dist: number;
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

class TrackGraph {
  curve: THREE.CatmullRomCurve3;
  length: number;
  nodes: TrackNode[] = [];
  edges: TrackEdge[] = [];
  stations: StationDef[] = [];
  crossings: CrossingDef[] = [];
  tunnel: TunnelDef = { s0: 0, s1: 0, len: 0, edge: 0, s0l: 0, s1l: 0, a0: { edge: 0, s: 0 }, a1: { edge: 0, s: 0 } };
  samples: TrackSample[] = [];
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
    // Junction placeholder mileposts (spec step A): J-East u~0.34 and
    // the branch rejoin u~0.60. No switch behaviour until Phase 2b.
    const junctionFracs = [0.34, 0.6];
    const nodeSpecs: Array<{ s: number; stationIdx: number }> = [
      ...fracs.map((frac, i) => ({ s: frac * L, stationIdx: i })),
      ...junctionFracs.map((frac) => ({ s: frac * L, stationIdx: -1 })),
    ].sort((a, b) => a.s - b.s);
    this.nodes = nodeSpecs.map((n, id) => ({ id, s: n.s, stationIdx: n.stationIdx }));
    const nN = this.nodes.length;
    this.edges = this.nodes.map((node, id) => {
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

    this.stations = names.map((name, i) => {
      const node = this.nodes.find((n) => n.stationIdx === i)!;
      const at: Anchor = { edge: node.id, s: 0 };
      const st: StationDef = { name, color: colors[i], at, side: 1, frac: 0, s: 0 };
      Object.defineProperties(st, {
        s: { enumerable: true, get: () => this.masterSOf(at) },
        frac: { enumerable: true, get: () => this.masterSOf(at) / L },
      });
      return st;
    });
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
      const edge = this.edges[a0.edge];
      this.tunnel = {
        s0: s0m, s1: s1m, len: s1m - s0m,
        edge: a0.edge, s0l: a0.s, s1l: a1.s,
        a0: { edge: a0.edge, s: a0.s }, a1: { edge: a1.edge, s: a1.s },
      };
      void edge;
    }

    const n = 460;
    for (let i = 0; i < n; i++) {
      const loc = this.locAtS((i / n) * L);
      const p = this.posAtLoc(loc, new THREE.Vector3());
      const sample: TrackSample = { x: p.x, y: p.y, z: p.z, s: loc.s, loc };
      this.samples.push(sample);
      this.edges[loc.edge].samples.push(sample);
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

  wrap(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  uAt(s: number): number {
    return this.wrap(s) / this.length;
  }

  // Master (cycle) milepost of a location / anchor, in [0, length).
  masterSOf(loc: Anchor): number {
    return this.wrap(this.edges[loc.edge].s0 + loc.s);
  }

  // Location at a master milepost (scalar shim / ?s= mapping).
  locAtS(masterS: number, dir: 1 | -1 = 1): TrainLoc {
    const m = this.wrap(masterS);
    for (const e of this.edges) {
      const d = this.wrap(m - e.s0);
      if (d < e.length) return { edge: e.id, s: d, dir };
    }
    const e0 = this.edges[0];
    return { edge: e0.id, s: 0, dir };
  }

  private succEdge(e: EdgeId): EdgeId {
    return (e + 1) % this.edges.length;
  }

  private predEdge(e: EdgeId): EdgeId {
    return (e - 1 + this.edges.length) % this.edges.length;
  }

  // Advance dist metres in the facing direction (negative = behind).
  // Walks edge transfers; landing exactly on a node normalises to the
  // outgoing edge at s=0. Single cycle in 2a.
  locAhead(loc: TrainLoc, dist: number, out?: TrainLoc): TrainLoc {
    const r: TrainLoc = out ?? { edge: loc.edge, s: loc.s, dir: loc.dir };
    let e = loc.edge;
    let s = loc.s + loc.dir * dist;
    let guard = 0;
    while (s >= this.edges[e].length && guard++ < 10000) {
      s -= this.edges[e].length;
      e = this.succEdge(e);
    }
    guard = 0;
    while (s < 0 && guard++ < 10000) {
      e = this.predEdge(e);
      s += this.edges[e].length;
    }
    r.edge = e; r.s = s; r.dir = loc.dir;
    return r;
  }

  locBehind(loc: TrainLoc, dist: number, out?: TrainLoc): TrainLoc {
    return this.locAhead(loc, -dist, out);
  }

  // Forward distance along the facing direction from `from` to `to`.
  // `optimistic` (assume the taken path) is accepted for the Phase 2b
  // branch API; on the single 2a cycle there is only one path.
  distAlongPath(from: TrainLoc, to: Anchor, optimistic = true): number {
    void optimistic;
    let total = 0;
    let e = from.edge;
    let s = from.s;
    const dir = from.dir;
    for (let step = 0; step <= this.edges.length + 1; step++) {
      if (e === to.edge) {
        const d = dir > 0 ? to.s - s : s - to.s;
        if (d >= 0) return total + d;
      }
      const boundary = dir > 0 ? this.edges[e].length - s : s;
      total += boundary;
      e = dir > 0 ? this.succEdge(e) : this.predEdge(e);
      s = dir > 0 ? 0 : this.edges[e].length;
    }
    return total;
  }

  // Signed facing distance to `to`, wrapped to (-length/2, length/2]:
  // positive when `to` is ahead. Matches the legacy scalar
  // -wrapSigned(trainS - targetS) used by the station assist.
  signedDistTo(from: TrainLoc, to: Anchor): number {
    const fwd = this.distAlongPath(from, to);
    return fwd > this.length / 2 ? fwd - this.length : fwd;
  }

  // Phase 2b stub: no switch logic on the 2a cycle.
  nextJunction(_loc: TrainLoc): JunctionAhead | null {
    void _loc;
    return null;
  }

  private posAtMasterS(m: number, out?: THREE.Vector3): THREE.Vector3 {
    const u = this.uAt(m);
    const p = this.curve.getPointAt(u, out);
    p.y = heightAtU(u);
    return p;
  }

  posAtLoc(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    return this.posAtMasterS(this.masterSOf(loc), out);
  }

  posAt(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3;
  posAt(s: number, out?: THREE.Vector3): THREE.Vector3;
  posAt(x: TrainLoc | number, out?: THREE.Vector3): THREE.Vector3 {
    return typeof x === "number" ? this.posAtMasterS(x, out) : this.posAtLoc(x, out);
  }

  // Canonical (a->b) tangent, independent of facing dir.
  tanAtCanon(loc: TrainLoc, out?: THREE.Vector3): THREE.Vector3 {
    const m = this.masterSOf(loc);
    const a = this.posAtMasterS(m - 2, this._ta);
    const b = this.posAtMasterS(m + 2, this._tb);
    const r = out ?? new THREE.Vector3();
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
    // posAt(m).y is heightAtU(uAt(m)) by construction, so the grade
    // needs no curve evaluations or allocations (physics substeps).
    const m = typeof x === "number" ? x : this.masterSOf(x);
    return (heightAtU(this.uAt(m + 3)) - heightAtU(this.uAt(m - 3))) / 6;
  }

  // Legacy scalar shim (build-time / ?s= only; runtime uses loc forms).
  distAhead(from: number, to: number): number {
    return this.wrap(to - from);
  }

  inTunnel(loc: TrainLoc): boolean;
  inTunnel(s: number): boolean;
  inTunnel(x: TrainLoc | number): boolean {
    if (typeof x === "number") {
      const w = this.wrap(x);
      return w >= this.tunnel.s0 && w <= this.tunnel.s1;
    }
    return x.edge === this.tunnel.edge && x.s >= this.tunnel.s0l && x.s <= this.tunnel.s1l;
  }

  nearTunnelAhead(loc: TrainLoc, within?: number): boolean;
  nearTunnelAhead(s: number, within?: number): boolean;
  nearTunnelAhead(x: TrainLoc | number, within = 90): boolean {
    if (typeof x === "number") {
      const d = this.distAhead(x, this.tunnel.s0);
      return d < within || this.inTunnel(x);
    }
    return this.distAlongPath(x, this.tunnel.a0) < within || this.inTunnel(x);
  }

  distToTrack(x: number, z: number): number {
    return this.nearestTrack(x, z).d;
  }

  nearestTrack(x: number, z: number): { d: number; y: number; s: number; loc: TrainLoc } {
    // Exact nearest sample via expanding grid rings. Ties keep the lowest
    // sample index, matching a brute-force scan that only replaces on `<`.
    // A ring stops the search once every unexplored cell is provably
    // farther than the current best (strictly, so an equal-distance lower
    // index outside cannot be missed). Queries still unresolved after
    // MAX_RING fall back to a full scan, which bounds the worst case near
    // the old brute-force cost; queries whose cell is more than MAX_RING
    // cells outside the grid bounding box skip the rings entirely.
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
        return { d: Math.sqrt(best), y: bp.y, s: (bi / samples.length) * this.length, loc: { ...bp.loc } };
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
    return { d: Math.sqrt(best), y: bp.y, s: (bi / samples.length) * this.length, loc: { ...bp.loc } };
  }
}

export { TrackGraph };
export const route = new TrackGraph();
