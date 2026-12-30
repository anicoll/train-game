import * as THREE from "three";

export interface StationDef {
  name: string;
  frac: number;
  s: number;
  color: string;
}
export interface CrossingDef {
  frac: number;
  s: number;
}
export interface TunnelDef {
  s0: number;
  s1: number;
  len: number;
}

const PTS: Array<[number, number]> = [
  [-340, -60], [-180, -215], [80, -255], [300, -175], [405, 10],
  [300, 195], [60, 255], [-220, 215], [-395, 95],
];

export function heightAtU(u: number): number {
  return 3.0 * Math.sin(u * Math.PI * 4 + 0.6) + 1.1 * Math.sin(u * Math.PI * 11 + 2.0);
}

class Route {
  curve: THREE.CatmullRomCurve3;
  length: number;
  stations: StationDef[] = [];
  crossings: CrossingDef[] = [];
  tunnel: TunnelDef = { s0: 0, s1: 0, len: 0 };
  samples: THREE.Vector3[] = [];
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
    const names = ["Sunnybrook", "Oakham", "Riverton", "Hillcrest"];
    const colors = ["#14555a", "#9e2b25", "#2d5a3d", "#7a4a8c"];
    const fracs = [0.02, 0.27, 0.52, 0.785];
    this.stations = fracs.map((frac, i) => ({ name: names[i], frac, s: frac * this.length, color: colors[i] }));
    this.crossings = [0.16, 0.4].map((frac) => ({ frac, s: frac * this.length }));
    this.tunnel = { s0: 0.635 * this.length, s1: 0.715 * this.length, len: 0 };
    this.tunnel.len = this.tunnel.s1 - this.tunnel.s0;
    const n = 460;
    for (let i = 0; i < n; i++) {
      this.samples.push(this.posAt((i / n) * this.length));
    }
    // Bucket samples into the spatial grid used by nearestTrack.
    const cell = Route.CELL;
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

  posAt(s: number, out?: THREE.Vector3): THREE.Vector3 {
    const u = this.uAt(s);
    const p = this.curve.getPointAt(u, out);
    p.y = heightAtU(u);
    return p;
  }

  tanAt(s: number, out?: THREE.Vector3): THREE.Vector3 {
    const a = this.posAt(s - 2, this._ta);
    const b = this.posAt(s + 2, this._tb);
    const r = out ?? new THREE.Vector3();
    return r.copy(b).sub(a).normalize();
  }

  sideAt(s: number, out?: THREE.Vector3): THREE.Vector3 {
    const t = this.tanAt(s, this._tt);
    const r = out ?? new THREE.Vector3();
    r.set(-t.z, 0, t.x);
    return r.normalize();
  }

  gradeAt(s: number): number {
    // posAt(s).y is heightAtU(uAt(s)) by construction, so the grade needs
    // no curve evaluations or allocations (this runs every physics substep).
    return (heightAtU(this.uAt(s + 3)) - heightAtU(this.uAt(s - 3))) / 6;
  }

  distAhead(from: number, to: number): number {
    return this.wrap(to - from);
  }

  inTunnel(s: number): boolean {
    const w = this.wrap(s);
    return w >= this.tunnel.s0 && w <= this.tunnel.s1;
  }

  nearTunnelAhead(s: number, within = 90): boolean {
    const d = this.distAhead(s, this.tunnel.s0);
    return d < within || this.inTunnel(s);
  }

  distToTrack(x: number, z: number): number {
    return this.nearestTrack(x, z).d;
  }

  nearestTrack(x: number, z: number): { d: number; y: number; s: number } {
    // Exact nearest sample via expanding grid rings. Ties keep the lowest
    // sample index, matching a brute-force scan that only replaces on `<`.
    // A ring stops the search once every unexplored cell is provably
    // farther than the current best (strictly, so an equal-distance lower
    // index outside cannot be missed). Queries still unresolved after
    // MAX_RING fall back to a full scan, which bounds the worst case near
    // the old brute-force cost; queries whose cell is more than MAX_RING
    // cells outside the grid bounding box skip the rings entirely.
    const cell = Route.CELL;
    const samples = this.samples;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    let best = Infinity;
    let bi = -1;
    const gx0 = cx - this.gridMinI;
    const gz0 = cz - this.gridMinJ;
    const outX = gx0 < 0 ? -gx0 : gx0 >= this.gridW ? gx0 - this.gridW + 1 : 0;
    const outZ = gz0 < 0 ? -gz0 : gz0 >= this.gridH ? gz0 - this.gridH + 1 : 0;
    if (Math.max(outX, outZ) <= Route.MAX_RING) {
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
      for (let r = 0; r <= Route.MAX_RING && !settled; r++) {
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
        return { d: Math.sqrt(best), y: bp.y, s: (bi / samples.length) * this.length };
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
    return { d: Math.sqrt(best), y: bp.y, s: (bi / samples.length) * this.length };
  }
}

export const route = new Route();
