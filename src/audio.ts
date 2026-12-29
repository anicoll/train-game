// Fully synthesized WebAudio: horn, engine, clickety-clack, bell, dings, rain.
export class TrainAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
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

  setRain(on: boolean): void {
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(on ? 0.14 : 0, this.ctx.currentTime, 0.4);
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

  notch(): void {
    this.blip(220, 0.08, "square", 0.05);
  }

  celebrate(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.blip(f, 0.45, "triangle", 0.16, i * 0.13));
  }
}
