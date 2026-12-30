// Simulation core interface. The authoritative implementation is Blood
// (blood/main.blood, compiled to WASM). stepPhysicsTs is an identical-math
// fallback used only until/where the WASM module is unavailable; the two
// are kept in sync by blood/main.blood tests and the checks in playtest.md.
// Buffer layout (f32 x 14, ABI 4): 0 dt, 1 power, 2 brake, 3 s, 4 v
// (signed canonical velocity u), 5 grade (canonical), 6 doors01,
// 7 trackLen (0 in graph mode: the host owns wrap/edge transfer),
// 8 out s, 9 out v, 10 out accel, 11 version, 12 reverse01,
// 13 speedLimit (0 = legacy 30). ABI 3 buffers were 12 slots; the
// Blood side length-checks slots 12/13, so short buffers read as
// reverse off + legacy limit.
// ABI gates: tg_step is only used when tg_abi() >= 4 (signed-velocity
// physics). An older sim.wasm falls back to the TS mirror below,
// which implements identical signed behaviour. tg_assist/tg_stop stay
// per-export feature-detects (present since ABI 3, buffer-frozen);
// tg_emerg is only used when tg_abi() >= 3 (its power_cmd argument
// did not exist in ABI 2).

export const BRAKE_DECEL = 2.8;

export interface SimInput {
  dt: number;
  power: number;
  brake: number;
  doors: boolean;
  grade: number;
  reverse?: boolean;
  speedLimit?: number;
}
export interface SimState {
  s: number;
  v: number;
  accel: number;
}

export function stepPhysicsTs(inp: SimInput, st: SimState, trackLen: number, out?: SimState): SimState {
  const limit = inp.speedLimit && inp.speedLimit > 0 ? inp.speedLimit : 30;
  const reverse = inp.reverse === true;
  const effPower = inp.brake > 0.02 || inp.doors ? 0 : inp.power;
  let tractive: number;
  if (reverse) {
    const rm = st.v < 0 ? -st.v : 0;
    const rh = rm >= 2.5 ? 0 : 1 - rm / 2.5;
    tractive = -effPower * 1.15 * rh;
  } else {
    const headroom = st.v >= limit ? 0 : 1 - st.v / limit;
    tractive = effPower * 1.15 * headroom;
  }
  const drag = st.v >= 0 ? 0.0035 * st.v * st.v + 0.015 * st.v : -0.0035 * st.v * st.v + 0.015 * st.v;
  let accel = tractive - drag - 9.81 * inp.grade;
  if (st.v > 0) accel -= inp.brake * BRAKE_DECEL;
  else if (st.v < 0) accel += inp.brake * BRAKE_DECEL;
  let v2 = st.v + accel * inp.dt;
  if (inp.brake > 0.05 && st.v !== 0 && ((st.v > 0 && v2 < 0) || (st.v < 0 && v2 > 0))) v2 = 0;
  if (reverse) { if (v2 < -2.5) v2 = -2.5; }
  else if (v2 < 0) v2 = 0;
  let s2 = st.s + v2 * inp.dt;
  if (trackLen > 0) {
    if (s2 >= trackLen) s2 -= trackLen;
    else if (s2 < 0) s2 += trackLen;
  }
  const o = out ?? { s: 0, v: 0, accel: 0 };
  o.s = s2; o.v = v2; o.accel = accel;
  return o;
}

// Station assist (kid-friendly): once the driver brakes at all for the
// target station, a closed-loop controller tops the brake UP to the
// stopping profile that lands on the station point, but never reduces
// the driver's brake — full lever always means full BRAKE_DECEL.
// Power is added only under a gentle brake hold (<= 0.35) so an uphill
// drag stall does not stop short. Releasing the brake (lever to power)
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
    if (net >= 0) return { brake: Math.max(brake, Math.min(1, net / BRAKE_DECEL)), power: 0 };
    if (brake > 0.35) return { brake, power: 0 };
    const headroom = v >= 30 ? 0.01 : 1 - v / 30;
    return { brake: 0, power: Math.min(1, -net / (1.15 * headroom)) };
  }
  return { brake, power };
}

// Semi-implicit integration with the same drag/grade/brake terms as
// stepPhysicsTs (power=0), dt=0.05, <=8000 steps, capped at 4000 m.
// Mirrors Blood stopping_distance() in blood/main.blood.
export function stoppingDistance(v: number, grade: number, brakeLevel: number): number {
  if (v <= 0) return 0;
  let vv = v;
  let dist = 0;
  for (let i = 0; i < 8000; i++) {
    if (vv <= 0) break;
    const drag = 0.0035 * vv * vv + 0.015 * vv;
    const accel = -drag - 9.81 * grade - brakeLevel * BRAKE_DECEL;
    let v2 = vv + accel * 0.05;
    if (brakeLevel > 0.05 && vv > 0 && v2 < 0) v2 = 0;
    if (v2 < 0) v2 = 0;
    dist += v2 * 0.05;
    if (dist >= 4000) return 4000;
    vv = v2;
  }
  return dist;
}

export function harshBand(peakBrakeDecel: number): number {
  if (peakBrakeDecel < 1.4) return 0;
  if (peakBrakeDecel < 2.2) return 1;
  return 2;
}

export function emergencyRelease(v: number, brakeCmd: number, powerCmd: number, latched: boolean): boolean {
  return latched && v <= 0.05 && brakeCmd <= 0.02 && powerCmd <= 0.02;
}

export function stationStars(gentle: boolean, contextual: boolean): number {
  return 1 + (gentle ? 1 : 0) + (contextual ? 1 : 0);
}

// Switch throw gate (Phase 2b1): throw applies only when the train
// is not locked over the node and the junction is actionable
// (within 300 m ahead facing, or the spur-entry switch while on
// the spur — the host folds that exception into distAheadOk).
// Mirrors Blood can_throw/tg_switch.
export function canThrow(locked: boolean, distAheadOk: boolean): boolean {
  return !locked && distAheadOk;
}

// Reverse-mode gate: toggles only at standstill on spur edges.
// edgeKind codes: 0 main, 1 branch, 2 spur. facingSpeed is the
// signed facing velocity. Standstill band +-0.05 m/s (same
// tolerance as emergencyRelease). Mirrors Blood
// reverse_allowed/tg_rev.
export function reverseAllowed(edgeKind: number, facingSpeed: number): boolean {
  return edgeKind === 2 && facingSpeed <= 0.05 && facingSpeed >= -0.05;
}

// Automatic routing: 0 = set through, -1 = manual (freeroam).
// Mirrors Blood auto_route.
export function autoRoute(timetable: boolean): number {
  return timetable ? 0 : -1;
}

// Junction-ahead warning gate (Phase 2b2): warn inside the 200 m
// prompt band when a junction is ahead on the facing path.
// distFacing <= 0 (at/past the node) stays silent.
// Mirrors Blood junction_warn/tg_jwarn.
export function junctionWarn(distFacing: number, inRange: boolean): boolean {
  return inRange && distFacing > 0 && distFacing <= 200;
}

// Overspeed band (Phase 2b2): 0 = at or under limit + 1 m/s, 1 = over.
// limit <= 0 means the legacy 30. Mirrors Blood overspeed_band/tg_over.
export function overspeedBand(speed: number, limit: number): number {
  const lim = limit > 0 ? limit : 30;
  return speed > lim + 1 ? 1 : 0;
}

// Freeroam jobs (Phase 3e): offer every second serve while nothing
// is loaded and no offer is outstanding; destination cycles over all
// stations except origin and previous destination. Events:
// 1 accept, 2 deliver, 3 decline. Mirrors Blood job_*/tg_job.
export function jobOffer(loaded: boolean, offerOut: boolean, sc: number): boolean {
  return !loaded && !offerOut && sc % 2 === 0;
}
export function jobDestIndex(sc: number, origin: number, prev: number, n: number): number {
  if (n < 2) return -1;
  const skip2 = prev >= 0 && prev !== origin && prev < n;
  const count = skip2 ? n - 2 : n - 1;
  const want = ((sc % count) + count) % count;
  let c = 0;
  for (let i = 0; i < n; i++) {
    if (i === origin || (skip2 && i === prev)) continue;
    if (c === want) return i;
    c++;
  }
  return -1;
}
export interface JobOut { ld: number; od: number; done: boolean }
export function jobTransition(ld: number, od: number, ev: number, at: boolean): JobOut {
  if (ev === 1 && ld < 0 && od >= 0) return { ld: od, od: -1, done: false };
  if (ev === 2 && ld >= 0 && at) return { ld: -1, od, done: true };
  if (ev === 3) return { ld, od: -1, done: false };
  return { ld, od, done: false };
}
// Postcard/stamp bitmask pick (Phase 3f): collect (mode 0) adds bit
// idx (0..4) only within 30 m inclusive; stamp (mode 1) adds bit idx
// (0..7). Already-picked and out-of-range return 0. Mirrors Blood
// collect_pick/stamp_pick/tg_coll.
const collPick = (mask: number, idx: number, max: number, ok: boolean): number =>
  idx >= 0 && idx <= max && ok && !(mask >> idx & 1) ? mask | (1 << idx) : 0;
export interface JobIn { op: number; ev?: number; sc?: number; org?: number; prev?: number; n?: number; at?: boolean; ld: number; od: number }
export interface JobResult { off: boolean; dst: number; ld: number; od: number; done: boolean }

type WasmExports = {
  memory: WebAssembly.Memory;
  blood_alloc: (len: number, align: number) => number;
  blood_free?: (ptr: number, len: number) => void;
  tg_step: (ptr: number, len: number) => number;
  tg_stars: (flags: number) => number;
  tg_version: () => number;
  tg_abi?: () => number;
  tg_stop?: (ptr: number, len: number) => number;
  tg_assist?: (ptr: number, len: number) => number;
  tg_harsh?: (peak: number) => number;
  tg_emerg?: (v: number, brakeCmd: number, powerCmd: number, latched: number) => number;
  tg_switch?: (locked: number, dist_ahead_ok: number) => number;
  tg_rev?: (edge_kind: number, facing_speed: number) => number;
  tg_jwarn?: (dist_facing: number, in_range: number) => number;
  tg_over?: (speed: number, limit: number) => number;
  tg_job?: (ptr: number, len: number) => number;
  tg_coll?: (ptr: number, len: number) => number;
  __wasm_call_ctors?: () => void;
  [k: string]: unknown;
};

export class BloodSim {
  private ex: WasmExports | null = null;
  private ptr = 0;
  private buf: Float32Array | null = null;
  ready = false;
  abi = 0;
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
      if (ex.tg_version() !== 27) return false;
      const abi = typeof ex.tg_abi === "function" ? ex.tg_abi() : 0;
      this.abi = abi;
      // 14 f32 slots (ABI 4 buffer). Allocating the larger buffer
      // against an older WASM is harmless; short buffers are handled
      // by the Blood-side length check.
      this.ptr = ex.blood_alloc(56, 4) >>> 0;
      if (this.ptr === 0) return false;
      this.ex = ex;
      if (abi < 4) {
        // tg_step is gated on ABI >= 4 (signed velocity): keep the
        // bundle for the tg_assist/tg_stop/tg_emerg feature-detects,
        // but the TS mirror runs the physics step.
        this.ready = false;
        this.label = abi < 2
          ? "TypeScript mirror sim (Blood WASM predates ABI 2)"
          : `TypeScript mirror sim (Blood WASM ABI ${abi} predates ABI 4)`;
        return true;
      }
      this.ready = true;
      this.label = `Blood/WASM sim core v0.0.27 (ABI ${abi})`;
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
        this.faulted();
      }
    }
    return stationStars(gentle, contextual);
  }

  private bufView(): Float32Array | null {
    if (!this.ex || this.ptr === 0) return null;
    if (!this.buf || this.buf.buffer !== this.ex.memory.buffer) {
      this.buf = new Float32Array(this.ex.memory.buffer, this.ptr, 14);
    }
    return this.buf;
  }

  private faulted(): void {
    this.ready = false;
    this.ex = null;
    this.buf = null;
    this.label = "TypeScript mirror sim (Blood WASM faulted)";
  }

  assist(inp: StationAssistInput, out?: { brake: number; power: number }): { brake: number; power: number } {
    const o = out ?? { brake: 0, power: 0 };
    if (this.ex && typeof this.ex.tg_assist === "function") {
      try {
        const buf = this.bufView();
        if (buf) {
          buf[0] = inp.brake; buf[1] = inp.power; buf[2] = inp.v;
          buf[3] = inp.signedDist; buf[4] = inp.grade;
          if (this.ex.tg_assist(this.ptr, 5) === 1) {
            o.brake = buf[0]; o.power = buf[1];
            return o;
          }
        }
      } catch {
        this.faulted();
      }
    }
    const r = stationAssist(inp);
    o.brake = r.brake; o.power = r.power;
    return o;
  }

  stoppingDistance(v: number, grade: number, brakeLevel: number): number {
    if (this.ex && typeof this.ex.tg_stop === "function") {
      try {
        const buf = this.bufView();
        if (buf) {
          buf[0] = v; buf[1] = grade; buf[2] = brakeLevel;
          if (this.ex.tg_stop(this.ptr, 3) === 1) return buf[0];
        }
      } catch {
        this.faulted();
      }
    }
    return stoppingDistance(v, grade, brakeLevel);
  }

  harshBand(peak: number): number {
    if (this.ex && typeof this.ex.tg_harsh === "function") {
      try {
        return this.ex.tg_harsh(peak);
      } catch {
        this.faulted();
      }
    }
    return harshBand(peak);
  }

  emergencyRelease(v: number, brakeCmd: number, powerCmd: number, latched: boolean): boolean {
    if (this.abi >= 3 && this.ex && typeof this.ex.tg_emerg === "function") {
      try {
        return this.ex.tg_emerg(v, brakeCmd, powerCmd, latched ? 1 : 0) === 1;
      } catch {
        this.faulted();
      }
    }
    return emergencyRelease(v, brakeCmd, powerCmd, latched);
  }

  canThrow(locked: boolean, distAheadOk: boolean): boolean {
    if (this.ex && typeof this.ex.tg_switch === "function") {
      try {
        return this.ex.tg_switch(locked ? 1 : 0, distAheadOk ? 1 : 0) === 1;
      } catch {
        this.faulted();
      }
    }
    return canThrow(locked, distAheadOk);
  }

  junctionWarn(distFacing: number, inRange: boolean): boolean {
    if (this.ex && typeof this.ex.tg_jwarn === "function") {
      try {
        return this.ex.tg_jwarn(distFacing, inRange ? 1 : 0) === 1;
      } catch {
        this.faulted();
      }
    }
    return junctionWarn(distFacing, inRange);
  }

  overspeedBand(speed: number, limit: number): number {
    if (this.ex && typeof this.ex.tg_over === "function") {
      try {
        return this.ex.tg_over(speed, limit);
      } catch {
        this.faulted();
      }
    }
    return overspeedBand(speed, limit);
  }

  job(inp: JobIn, out?: JobResult): JobResult {
    const o = out ?? { off: false, dst: -1, ld: inp.ld, od: inp.od, done: false };
    if (this.ex && typeof this.ex.tg_job === "function") {
      try {
        const buf = this.bufView();
        if (buf) {
          buf[0] = inp.op; buf[1] = inp.ev ?? 0; buf[2] = inp.sc ?? 0;
          buf[3] = inp.org ?? -1; buf[4] = inp.prev ?? -1; buf[5] = inp.n ?? 0;
          buf[6] = inp.at ? 1 : 0; buf[7] = inp.ld; buf[8] = inp.od;
          if (this.ex.tg_job(this.ptr, 14) === 1) {
            o.off = buf[0] === 1; o.dst = Math.round(buf[1]);
            o.ld = Math.round(buf[2]); o.od = Math.round(buf[3]);
            o.done = buf[4] === 1;
            return o;
          }
        }
      } catch {
        this.faulted();
      }
    }
    const t = inp.op === 0
      ? { ld: inp.ld, od: inp.od, done: false }
      : jobTransition(inp.ld, inp.od, inp.ev ?? 0, inp.at === true);
    o.ld = t.ld; o.od = t.od; o.done = t.done;
    o.off = inp.op === 0 && jobOffer(inp.ld >= 0, inp.od >= 0, inp.sc ?? 0);
    o.dst = o.off ? jobDestIndex(inp.sc ?? 0, inp.org ?? -1, inp.prev ?? -1, inp.n ?? 0) : -1;
    return o;
  }

  coll(mode: number, mask: number, idx: number, dist = 0): number {
    if (this.ex && typeof this.ex.tg_coll === "function") {
      try {
        const buf = this.bufView();
        if (buf) {
          buf[0] = mode; buf[1] = idx; buf[2] = dist; buf[3] = mask;
          if (this.ex.tg_coll(this.ptr, 4) === 1) return buf[0] | 0;
        }
      } catch {
        this.faulted();
      }
    }
    return collPick(mask, idx, mode ? 7 : 4, mode ? true : dist >= 0 && dist <= 30);
  }

  reverseAllowed(edgeKind: number, facingSpeed: number): boolean {
    if (this.ex && typeof this.ex.tg_rev === "function") {
      try {
        return this.ex.tg_rev(edgeKind, facingSpeed) === 1;
      } catch {
        this.faulted();
      }
    }
    return reverseAllowed(edgeKind, facingSpeed);
  }

  step(inp: SimInput, st: SimState, trackLen: number, out?: SimState): SimState {
    if (!this.ready || !this.ex || this.abi < 4) return stepPhysicsTs(inp, st, trackLen, out);
    try {
      // Reuse the buffer view across calls; recreate only if the WASM
      // memory buffer object changed (memory growth detaches the old one).
      if (!this.buf || this.buf.buffer !== this.ex.memory.buffer) {
        this.buf = new Float32Array(this.ex.memory.buffer, this.ptr, 14);
      }
      const buf = this.buf;
      buf[0] = inp.dt; buf[1] = inp.power; buf[2] = inp.brake;
      buf[3] = st.s; buf[4] = st.v; buf[5] = inp.grade;
      buf[6] = inp.doors ? 1 : 0; buf[7] = trackLen;
      buf[12] = inp.reverse ? 1 : 0;
      buf[13] = inp.speedLimit && inp.speedLimit > 0 ? inp.speedLimit : 0;
      const rc = this.ex.tg_step(this.ptr, 14);
      if (rc !== 1) throw new Error("tg_step rc=" + rc);
      const o = out ?? { s: 0, v: 0, accel: 0 };
      o.s = buf[8]; o.v = buf[9]; o.accel = buf[10];
      return o;
    } catch {
      this.faulted();
      return stepPhysicsTs(inp, st, trackLen, out);
    }
  }
}
