// Simulation core interface. The authoritative implementation is Blood
// (blood/main.blood, compiled to WASM). stepPhysicsTs is an identical-math
// fallback used only until/where the WASM module is unavailable; the two
// are kept in sync by blood/main.blood tests and the checks in playtest.md.
// Buffer layout (f32 x 12): 0 dt, 1 power, 2 brake, 3 s, 4 v, 5 grade,
// 6 doors01, 7 trackLen, 8 out s, 9 out v, 10 out accel, 11 version.

export interface SimInput {
  dt: number;
  power: number;
  brake: number;
  doors: boolean;
  grade: number;
}
export interface SimState {
  s: number;
  v: number;
  accel: number;
}

export function stepPhysicsTs(inp: SimInput, st: SimState, trackLen: number, out?: SimState): SimState {
  const effPower = inp.brake > 0.02 || inp.doors ? 0 : inp.power;
  const headroom = st.v >= 30 ? 0 : 1 - st.v / 30;
  const tractive = effPower * 1.15 * headroom;
  const drag = 0.0035 * st.v * st.v + 0.015 * st.v;
  let accel = tractive - drag - 9.81 * inp.grade;
  if (st.v > 0) accel -= inp.brake * 1.5;
  let v2 = st.v + accel * inp.dt;
  if (inp.brake > 0.05 && st.v > 0 && v2 < 0) v2 = 0;
  if (v2 < 0) v2 = 0;
  let s2 = st.s + v2 * inp.dt;
  if (trackLen > 0 && s2 >= trackLen) s2 -= trackLen;
  const o = out ?? { s: 0, v: 0, accel: 0 };
  o.s = s2; o.v = v2; o.accel = accel;
  return o;
}

// Station assist (kid-friendly): once the driver brakes at all for the
// target station, a closed-loop speed controller meters the train onto
// the stopping profile that lands on the station point — braking when
// ahead of profile, gentle power when below it (upgrades/drag can stall
// a brake-only profile short). Releasing the brake (lever to power)
// disengages instantly. signedDist is the signed distance to the target
// station point (positive before it, negative past it — staying engaged
// just past the point brakes the run-out to a stop); grade is the track
// grade there (positive uphill).
export interface StationAssistInput {
  brake: number;
  power: number;
  v: number;
  signedDist: number;
  grade: number;
}
export function stationAssist(inp: StationAssistInput): { brake: number; power: number } {
  const { brake, power, v, signedDist, grade } = inp;
  if (brake > 0.02 && v > 0.3 && signedDist < 300 && signedDist > -80) {
    const aDes = (v * v) / (2 * Math.max(signedDist - 2, 1));
    const dragEst = 0.0035 * v * v + 0.015 * v;
    const gradeDecel = 9.81 * grade;
    const net = aDes - dragEst - gradeDecel; // >0 needs brake, <0 needs power
    if (net >= 0) return { brake: Math.min(1, net / 1.5), power: 0 };
    const headroom = v >= 30 ? 0.01 : 1 - v / 30;
    return { brake: 0, power: Math.min(1, -net / (1.15 * headroom)) };
  }
  return { brake, power };
}

export function stationStars(gentle: boolean, contextual: boolean): number {
  return 1 + (gentle ? 1 : 0) + (contextual ? 1 : 0);
}

type WasmExports = {
  memory: WebAssembly.Memory;
  blood_alloc: (len: number, align: number) => number;
  blood_free?: (ptr: number, len: number) => void;
  tg_step: (ptr: number, len: number) => number;
  tg_stars: (flags: number) => number;
  tg_version: () => number;
  __wasm_call_ctors?: () => void;
  [k: string]: unknown;
};

export class BloodSim {
  private ex: WasmExports | null = null;
  private ptr = 0;
  private buf: Float32Array | null = null;
  ready = false;
  label = "TypeScript mirror sim (Blood WASM pending)";

  async init(url: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const bytes = await res.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as WasmExports;
      if (!ex.memory || !ex.blood_alloc || !ex.tg_step || !ex.tg_version) return false;
      ex.__wasm_call_ctors?.();
      if (ex.tg_version() !== 26) return false;
      this.ptr = ex.blood_alloc(48, 4) >>> 0;
      if (this.ptr === 0) return false;
      this.ex = ex;
      this.ready = true;
      this.label = "Blood/WASM sim core v0.0.26";
      return true;
    } catch {
      return false;
    }
  }

  stars(gentle: boolean, contextual: boolean): number {
    const flags = (gentle ? 1 : 0) + (contextual ? 2 : 0);
    if (this.ready && this.ex && typeof this.ex.tg_stars === "function") {
      try {
        return this.ex.tg_stars(flags);
      } catch {
        this.ready = false;
        this.label = "TypeScript mirror sim (Blood WASM faulted)";
      }
    }
    return stationStars(gentle, contextual);
  }

  step(inp: SimInput, st: SimState, trackLen: number, out?: SimState): SimState {
    if (!this.ready || !this.ex) return stepPhysicsTs(inp, st, trackLen, out);
    try {
      // Reuse the buffer view across calls; recreate only if the WASM
      // memory buffer object changed (memory growth detaches the old one).
      if (!this.buf || this.buf.buffer !== this.ex.memory.buffer) {
        this.buf = new Float32Array(this.ex.memory.buffer, this.ptr, 12);
      }
      const buf = this.buf;
      buf[0] = inp.dt; buf[1] = inp.power; buf[2] = inp.brake;
      buf[3] = st.s; buf[4] = st.v; buf[5] = inp.grade;
      buf[6] = inp.doors ? 1 : 0; buf[7] = trackLen;
      const rc = this.ex.tg_step(this.ptr, 12);
      if (rc !== 1) throw new Error("tg_step rc=" + rc);
      const o = out ?? { s: 0, v: 0, accel: 0 };
      o.s = buf[8]; o.v = buf[9]; o.accel = buf[10];
      return o;
    } catch {
      this.ready = false;
      this.label = "TypeScript mirror sim (Blood WASM faulted)";
      return stepPhysicsTs(inp, st, trackLen, out);
    }
  }
}
