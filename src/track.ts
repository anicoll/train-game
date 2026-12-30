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
    let best = Infinity;
    let bp = this.samples[0];
    let bi = 0;
    for (let i = 0; i < this.samples.length; i++) {
      const p = this.samples[i];
      const dx = p.x - x;
      const dz = p.z - z;
      const d = dx * dx + dz * dz;
      if (d < best) { best = d; bp = p; bi = i; }
    }
    return { d: Math.sqrt(best), y: bp.y, s: (bi / this.samples.length) * this.length };
  }
}

export const route = new Route();
