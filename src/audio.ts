import { STAR_STEP_S } from "./hud";

// Fully synthesized WebAudio: horn, engine, clickety-clack, bell, dings, rain.
export class TrainAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private brakeGain: GainNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private crossingBellOn = false;
  private crossingBellTimer: number | null = null;
  private crossingBellHigh = false;
  private prevBrake = 0;
  private hornNodes: OscillatorNode[] = [];
  private hornGain: GainNode | null = null;
  muted = false;

  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 180;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain).connect(this.master);
    const noise = this.noiseSource();
    noise.loop = true;
    noise.connect(this.engineFilter);
    noise.start();
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = "highpass";
    rainFilter.frequency.value = 1400;
    const rainSrc = this.noiseSource();
    rainSrc.loop = true;
    rainSrc.connect(rainFilter).connect(this.rainGain).connect(this.master);
    rainSrc.start();
    this.brakeFilter = ctx.createBiquadFilter();
    this.brakeFilter.type = "bandpass";
    this.brakeFilter.frequency.value = 850;
    this.brakeFilter.Q.value = 2.2;
    this.brakeGain = ctx.createGain();
    this.brakeGain.gain.value = 0;
    const brakeSrc = this.noiseSource();
    brakeSrc.loop = true;
    brakeSrc.connect(this.brakeFilter).connect(this.brakeGain).connect(this.master);
    brakeSrc.start();
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 400;
    const windSrc = this.noiseSource();
    windSrc.loop = true;
    windSrc.connect(windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();
  }

  private noiseSource(): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  setDriving(power: number, speed: number): void {
    if (!this.ctx || !this.engineGain || !this.engineFilter) return;
    const t = this.ctx.currentTime;
    const level = Math.min(0.3, power * 0.22 + speed * 0.004);
    this.engineGain.gain.setTargetAtTime(level, t, 0.15);
    this.engineFilter.frequency.setTargetAtTime(160 + power * 260 + speed * 6, t, 0.2);
  }

  setBraking(brake: number, speed: number): void {
    if (!this.ctx || !this.brakeGain || !this.brakeFilter) return;
    const t = this.ctx.currentTime;
    const amt = Math.max(0, Math.min(1, brake));
    const spd = Math.max(0, speed);
    // Brake squeal: grows with brake effort and speed, warbles a little,
    // and fades out as the train stops (held brakes at rest are silent).
    const sf = Math.min(1, spd / 10);
    this.brakeGain.gain.setTargetAtTime(amt * sf * 0.09, t, 0.08);
    const wob = Math.sin(t * 6.3) * 90 + Math.sin(t * 17.7) * 35;
    this.brakeFilter.frequency.setTargetAtTime(680 + spd * 26 + wob * amt, t, 0.06);
    if (amt > 0.04 && this.prevBrake <= 0.04) this.brakeHiss();
    this.prevBrake = amt;
  }

  private brakeHiss(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = 2600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.13, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.4);
  }

  setRain(on: boolean): void {
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(on ? 0.14 : 0, this.ctx.currentTime, 0.4);
  }

  setWind(speed: number): void {
    if (!this.ctx || !this.windGain) return;
    const spd = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const norm = Math.min(1, spd / 25);
    this.windGain.gain.setTargetAtTime(norm * norm * 0.12, this.ctx.currentTime, 0.3);
  }

  hornStart(): void {
    this.ensure();
    if (!this.ctx || !this.master || this.hornNodes.length) return;
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = 1100;
    g.connect(f).connect(this.master);
    for (const hz of [233, 294, 349]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz * (1 + (Math.random() - 0.5) * 0.004);
      o.connect(g);
      o.start();
      this.hornNodes.push(o);
    }
    g.gain.setTargetAtTime(0.22, ctx.currentTime, 0.04);
    this.hornGain = g;
  }

  hornStop(): void {
    if (!this.ctx || !this.hornGain) return;
    const t = this.ctx.currentTime;
    this.hornGain.gain.setTargetAtTime(0, t, 0.06);
    const nodes = this.hornNodes;
    window.setTimeout(() => nodes.forEach((n) => { try { n.stop(); } catch { /* already stopped */ } }), 350);
    this.hornNodes = [];
    this.hornGain = null;
  }

  private blip(freq: number, dur: number, type: OscillatorType, vol: number, when = 0): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  clickety(): void {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (const off of [0, 0.09]) {
      const src = this.noiseSource();
      const f = ctx.createBiquadFilter();
      f.type = "bandpass"; f.frequency.value = 900; f.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16, t + off);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.07);
      src.connect(f).connect(g).connect(this.master);
      src.start(t + off); src.stop(t + off + 0.1);
    }
  }

  bell(): void {
    this.blip(880, 0.5, "sine", 0.14);
    this.blip(1318, 0.35, "sine", 0.08, 0.02);
  }

  ding(): void {
    this.blip(1175, 0.4, "sine", 0.16);
    this.blip(1568, 0.5, "sine", 0.12, 0.12);
  }

  doorWarning(): void {
    this.blip(784, 0.15, "square", 0.09);
    this.blip(587, 0.2, "square", 0.09, 0.27);
  }

  setCrossingBell(on: boolean): void {
    this.crossingBellOn = on;
    if (!on) {
      if (this.crossingBellTimer !== null) {
        window.clearTimeout(this.crossingBellTimer);
        this.crossingBellTimer = null;
      }
      return;
    }
    this.ensure();
    if (this.crossingBellTimer !== null) return;
    this.scheduleCrossingStrike();
  }

  private scheduleCrossingStrike(): void {
    if (!this.crossingBellOn) return;
    if (this.ctx && this.master) {
      this.crossingBellHigh = !this.crossingBellHigh;
      const freq = this.crossingBellHigh ? 880 : 659;
      this.blip(freq, 0.38, "sine", 0.11);
      this.blip(freq * 2, 0.22, "sine", 0.04);
    }
    this.crossingBellTimer = window.setTimeout(() => {
      this.crossingBellTimer = null;
      this.scheduleCrossingStrike();
    }, 420);
  }

  notch(): void {
    this.blip(220, 0.08, "square", 0.05);
  }

  // One rising note per star, a flourish for all three, and applause.
  celebrate(stars = 3): void {
    for (let i = 0; i < stars; i++) this.blip([659, 784, 1047][i], 0.5, "triangle", 0.17, 0.15 + i * STAR_STEP_S);
    if (stars === 3) [1047, 1319, 1568, 2093].forEach((f, i) => this.blip(f, 0.5, "triangle", 0.1, 1.2 + i * 0.09));
    this.applause(0.6 + stars * 0.5);
  }

  private applause(dur: number): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + 0.3;
    const band = this.ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 1500;
    band.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    for (let t = 0; t < dur; t += 0.03 + Math.random() * 0.05) {
      g.gain.setValueAtTime((0.05 + Math.random() * 0.08) * (1 - t / dur), t0 + t);
      g.gain.exponentialRampToValueAtTime(0.002, t0 + t + 0.028);
    }
    g.gain.setValueAtTime(0, t0 + dur + 0.05);
    const src = this.noiseSource();
    src.loop = true;
    src.connect(band).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.1);
  }

  // A passenger stepping aboard; each one sounds a step higher.
  hopOn(nth: number): void {
    this.blip(523 * Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16][nth % 8] / 12), 0.18, "sine", 0.1);
  }
}
