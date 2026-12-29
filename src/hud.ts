export type PlayMode = "timetable" | "free";

export interface HudCallbacks {
  onPlay(mode: PlayMode): void;
  onResume(): void;
  onRestart(): void;
  onKeepDriving(): void;
  onCamera(): void;
  onRain(): void;
  onSound(): void;
  onPause(): void;
  onHorn(down: boolean): void;
  onLights(): void;
  onDoors(): void;
  onLever(kind: "power" | "brake", value: number): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

export class Hud {
  power = 0;
  brake = 0;
  lever = 0; // single reverser: -1 full brake .. +1 full power
  private cb: HudCallbacks;
  private brakeHandle!: HTMLElement;
  private powerHandle!: HTMLElement;
  private speedArc!: SVGPathElement;
  private speedNum!: HTMLElement;
  private stName!: HTMLElement;
  private stMeta!: HTMLElement;
  private stBar!: HTMLElement;
  private stCard!: HTMLElement;
  private stNextEl!: HTMLElement;
  private hudCache = { speed: -1, arc: -1, arcCol: "", name: "", next: "", pct: -1, meta: "", zone: null as boolean | null, doors: "", rain: null as boolean | null };
  private coachEl!: HTMLElement;
  private toastTimer = 0;
  private hornBtn!: HTMLButtonElement;
  private lightsBtn!: HTMLButtonElement;
  private doorsBtn!: HTMLButtonElement;
  private rainGlass!: HTMLElement;
  private titleEl!: HTMLElement;
  private pauseEl!: HTMLElement;
  private winEl!: HTMLElement;
  private winStats!: HTMLElement;
  private coreEl!: HTMLElement;
  private starsEl!: HTMLElement;
  private paxEl!: HTMLElement;
  private rainBtn!: HTMLButtonElement;
  private soundBtn!: HTMLButtonElement;

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.build();
  }

  private leverWrap(id: string, tag: string, tagCls: string, kind: "power" | "brake", topLabel: string, botLabel: string): HTMLElement {
    const wrap = el("div", "leverWrap", "");
    wrap.id = id;
    const tagEl = el("div", "tag", tag);
    void tagCls;
    if (!tag) tagEl.style.display = "none";
    const topBtn = el("button", "leverEnd", topLabel);
    const lever = el("div", "lever");
    lever.innerHTML = `<div class="slot"></div><div class="ticks"><i></i><i></i><i></i><i></i><i></i></div>`;
    const handle = el("div", "handle");
    lever.appendChild(handle);
    const botBtn = el("button", "leverEnd", botLabel);
    wrap.append(tagEl, topBtn, lever, botBtn);
    if (kind === "brake") this.brakeHandle = handle; else this.powerHandle = handle;
    const apply = (clientY: number) => {
      const r = lever.getBoundingClientRect();
      const ratio = (clientY - r.top) / r.height;
      this.setLeverValue(1 - 2 * ratio);
    };
    lever.addEventListener("pointerdown", (ev) => {
      lever.setPointerCapture(ev.pointerId);
      apply(ev.clientY);
      const move = (e: PointerEvent) => apply(e.clientY);
      const up = () => {
        lever.removeEventListener("pointermove", move);
        lever.removeEventListener("pointerup", up);
        lever.removeEventListener("pointercancel", up);
      };
      lever.addEventListener("pointermove", move);
      lever.addEventListener("pointerup", up);
      lever.addEventListener("pointercancel", up);
    });
    topBtn.addEventListener("click", () => this.setLeverValue(this.lever + 0.2));
    botBtn.addEventListener("click", () => this.setLeverValue(this.lever - 0.2));
    topBtn.setAttribute("aria-label", kind + " increase");
    botBtn.setAttribute("aria-label", kind + " decrease");
    return wrap;
  }

  private gameHud!: HTMLElement;

  setGameHudVisible(on: boolean): void {
    this.gameHud?.classList.toggle("hudHidden", !on);
  }

  private build(): void {
    const root = document.body;
    this.gameHud = el("div", "hudHidden");
    this.gameHud.id = "gameHud";
    root.appendChild(this.gameHud);
    this.rainGlass = el("div", "", "");
    this.rainGlass.id = "rainGlass";
    root.appendChild(this.rainGlass);

    const topLeft = el("div", "panel");
    topLeft.id = "topLeft";
    topLeft.innerHTML = `<div class="logo">Little Conductor Line</div>`;
    this.coreEl = document.createElement("div");
    this.gameHud.appendChild(topLeft);

    const card = el("div", "panel");
    card.id = "stationCard";
    card.innerHTML = `<div class="next" id="stNext">NEXT STATION</div><div class="name" id="stName">Sunnybrook</div><div class="barwrap"><div class="bar" id="stBar"></div></div><div class="meta" id="stMeta">—</div>`;
    this.stCard = card;
    this.stName = card.querySelector("#stName")!;
    this.stMeta = card.querySelector("#stMeta")!;
    this.stBar = card.querySelector("#stBar")!;
    this.stNextEl = card.querySelector("#stNext")!;
    this.gameHud.appendChild(card);

    const topRight = el("div");
    topRight.id = "topRight";
    const stars = el("div", "panel chip", `<span class="star">★</span><span id="starsN">0</span>`);
    const pax = el("div", "panel chip", `<span>●</span><span id="paxN">0</span>`);
    this.starsEl = stars.querySelector("#starsN")!;
    this.paxEl = pax.querySelector("#paxN")!;
    this.rainBtn = el("button", "iconbtn", "☂") as HTMLButtonElement;
    this.rainBtn.title = "Toggle rain (weather)";
    this.soundBtn = el("button", "iconbtn on", "♪") as HTMLButtonElement;
    this.soundBtn.title = "Sound on/off (M)";
    const camBtn = el("button", "iconbtn", "▣") as HTMLButtonElement;
    camBtn.title = "Change camera (C)";
    const pauseBtn = el("button", "iconbtn", "❚❚") as HTMLButtonElement;
    pauseBtn.title = "Pause / help (P)";
    this.rainBtn.addEventListener("click", () => this.cb.onRain());
    this.soundBtn.addEventListener("click", () => this.cb.onSound());
    camBtn.addEventListener("click", () => this.cb.onCamera());
    pauseBtn.addEventListener("click", () => this.cb.onPause());
    topRight.append(stars, pax, this.rainBtn, this.soundBtn, camBtn, pauseBtn);
    this.gameHud.appendChild(topRight);

    this.coachEl = el("div", "panel");
    this.coachEl.id = "coach";
    this.gameHud.appendChild(this.coachEl);

    const toastEl = el("div", "panel");
    toastEl.id = "toast";
    this.gameHud.appendChild(toastEl);

    const speedo = el("div");
    speedo.id = "speedo";
    speedo.innerHTML = `
      <svg viewBox="0 0 300 165">
        <path d="M 30 155 A 125 125 0 0 1 270 155" fill="none" stroke="rgba(10,16,24,0.55)" stroke-width="26" stroke-linecap="round"/>
        <path id="speedArc" d="M 30 155 A 125 125 0 0 1 270 155" fill="none" stroke="#7fe388" stroke-width="16" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
        <text x="34" y="148" fill="#fff" font-size="15" font-weight="800">slow</text>
        <text x="232" y="148" fill="#fff" font-size="15" font-weight="800">fast</text>
      </svg>
      <div id="speedNum">0</div><div id="speedUnit">km/h</div>`;
    this.speedArc = speedo.querySelector("#speedArc")!;
    this.speedNum = speedo.querySelector("#speedNum")!;
    this.gameHud.appendChild(speedo);

    this.gameHud.appendChild(this.leverWrap("powerWrap", "", "", "power", "▲ GO", "▼ BRAKE"));

    const verbs = el("div", "verblabels");
    this.hornBtn = el("button", "verb", `<span class="glyph">♪</span><span>HORN</span>`) as HTMLButtonElement;
    this.hornBtn.id = "btnHorn";
    this.lightsBtn = el("button", "verb", `<span class="glyph">☀</span><span>LIGHTS</span>`) as HTMLButtonElement;
    this.lightsBtn.id = "btnLights";
    this.doorsBtn = el("button", "verb", `<span class="glyph">▥</span><span>DOORS</span>`) as HTMLButtonElement;
    this.doorsBtn.id = "btnDoors";
    const hornDown = (e: Event) => { e.preventDefault(); this.cb.onHorn(true); this.hornBtn.classList.add("active"); };
    const hornUp = () => { this.cb.onHorn(false); this.hornBtn.classList.remove("active"); };
    this.hornBtn.addEventListener("pointerdown", hornDown);
    this.hornBtn.addEventListener("pointerup", hornUp);
    this.hornBtn.addEventListener("pointerleave", hornUp);
    this.hornBtn.addEventListener("pointercancel", hornUp);
    this.lightsBtn.addEventListener("click", () => this.cb.onLights());
    this.doorsBtn.addEventListener("click", () => this.cb.onDoors());
    verbs.append(this.hornBtn, this.lightsBtn, this.doorsBtn);
    this.gameHud.appendChild(verbs);

    this.buildOverlays(root);
    this.syncLevers();
  }

  private buildOverlays(root: HTMLElement): void {
    this.titleEl = el("div", "overlay show");
    this.titleEl.id = "titleScreen";
    this.titleEl.innerHTML = `
      <h1>Little Conductor Line</h1>
      <div class="sub">You are the train driver! Glide through tunnels, wave at cars, and pick up passengers at every station.</div>
      <div class="bigbtns">
        <button class="bigbtn" id="playTime">▶ Timetable Ride</button>
        <button class="bigbtn alt" id="playFree">Free Roam</button>
      </div>
      <div class="howrow">
        <span><b>↑ ↓</b> arrow keys — or drag the levers with mouse &amp; touch</span>
        <span><b>Space</b> horn when held</span>
        <span><b>L</b> lights in tunnels</span>
        <span><b>Enter</b> open doors at stations</span>
        <span><b>C</b> camera</span>
      </div>
      <div class="credit">Simulation core in Blood → WebAssembly · 3D world rendered in your browser</div>`;
    this.titleEl.querySelector("#playTime")!.addEventListener("click", () => this.cb.onPlay("timetable"));
    this.titleEl.querySelector("#playFree")!.addEventListener("click", () => this.cb.onPlay("free"));
    root.appendChild(this.titleEl);

    this.pauseEl = el("div", "overlay");
    this.pauseEl.id = "pauseScreen";
    this.pauseEl.innerHTML = `
      <div class="panel card">
        <h2>Paused</h2>
        <div class="keys">
          <b>↑</b> push lever up — faster &nbsp; <b>↓</b> push lever back — brake<br/>
          <b>Space</b> hold to sound the horn<br/>
          <b>L</b> lights &nbsp; <b>Enter</b>/<b>D</b> doors at stations<br/>
          <b>C</b> camera &nbsp; <b>W</b> rain on/off &nbsp; <b>M</b> sound<br/>
          <b>R</b> back to last station &nbsp; <b>P</b>/<b>Esc</b> resume
        </div>
        <p class="credit" id="pauseCore">Simulation core: starting…</p>
        <div>
          <button class="bigbtn" id="resumeBtn">▶ Keep driving</button>
          <button class="bigbtn alt" id="restartBtn">Restart ride</button>
        </div>
      </div>`;
    this.pauseEl.querySelector("#resumeBtn")!.addEventListener("click", () => this.cb.onResume());
    this.pauseEl.querySelector("#restartBtn")!.addEventListener("click", () => this.cb.onRestart());
    root.appendChild(this.pauseEl);

    this.winEl = el("div", "overlay");
    this.winEl.id = "winScreen";
    this.winEl.innerHTML = `
      <div class="panel card">
        <h2>Route complete! 🎉</h2>
        <p id="winStats">All stations visited.</p>
        <button class="bigbtn" id="keepBtn">▶ Keep driving</button>
      </div>`;
    this.winStats = this.winEl.querySelector("#winStats")!;
    this.winEl.querySelector("#keepBtn")!.addEventListener("click", () => this.cb.onKeepDriving());
    root.appendChild(this.winEl);
  }

  private syncLevers(): void {
    if (this.powerHandle) this.powerHandle.style.bottom = `${48 + this.lever * 36}%`;
  }

  setLeverValue(v: number): void {
    const nv = Math.min(1, Math.max(-1, v));
    const oldPower = this.power;
    const oldBrake = this.brake;
    this.lever = nv;
    this.power = Math.max(0, nv);
    this.brake = Math.max(0, -nv);
    if (Math.abs(this.power - oldPower) > 0.001) this.cb.onLever("power", this.power);
    if (Math.abs(this.brake - oldBrake) > 0.001) this.cb.onLever("brake", this.brake);
    this.syncLevers();
  }

  setPower(v: number): void {
    this.setLeverValue(THREEClamp(v));
  }

  setBrake(v: number): void {
    this.setLeverValue(-THREEClamp(v));
  }

  resetLevers(): void {
    this.lever = 0;
    this.power = 0;
    this.brake = 0;
    this.syncLevers();
  }

  setSpeed(kmh: number): void {
    const c = this.hudCache;
    const frac = Math.min(1, kmh / 100);
    if (Math.abs(frac - c.arc) > 0.0005) {
      c.arc = frac;
      this.speedArc.setAttribute("stroke-dashoffset", String(100 - frac * 100));
    }
    const col = kmh > 82 ? "#ff9a5a" : kmh > 58 ? "#ffd166" : "#7fe388";
    if (col !== c.arcCol) {
      c.arcCol = col;
      this.speedArc.setAttribute("stroke", col);
    }
    const rounded = Math.round(kmh);
    if (rounded !== c.speed) {
      c.speed = rounded;
      this.speedNum.textContent = String(rounded);
    }
  }

  setStation(name: string, progress: number, metres: number, inZone: boolean, mode: PlayMode): void {
    const c = this.hudCache;
    if (name !== c.name) { c.name = name; this.stName.textContent = name; }
    const next = mode === "free" ? "STATION AHEAD" : "NEXT STATION";
    if (next !== c.next) { c.next = next; this.stNextEl.textContent = next; }
    const pct = Math.round(progress * 100);
    if (pct !== c.pct) { c.pct = pct; this.stBar.style.width = `${pct}%`; }
    const meta = inZone ? "You are in the green zone — stop here!" : `${Math.max(0, Math.round(metres))} m to go`;
    if (meta !== c.meta) { c.meta = meta; this.stMeta.textContent = meta; }
    if (inZone !== c.zone) { c.zone = inZone; this.stCard.classList.toggle("inzone", inZone); }
  }

  setStars(n: number): void { this.starsEl.textContent = String(n); }
  setPassengers(n: number): void { this.paxEl.textContent = String(n); }
  setCoreLabel(s: string): void {
    const el2 = document.querySelector("#pauseCore");
    if (el2) el2.textContent = s;
    this.coreEl.textContent = s;
  }
  setLightsOn(on: boolean): void { this.lightsBtn.classList.toggle("active", on); }
  setHornActive(on: boolean): void { this.hornBtn.classList.toggle("active", on); }
  setDoors(open: boolean, needed: boolean, locked: boolean): void {
    const key = `${open ? 1 : 0}|${needed && !open ? 1 : 0}|${locked ? 1 : 0}`;
    if (key === this.hudCache.doors) return;
    this.hudCache.doors = key;
    this.doorsBtn.classList.toggle("active", open);
    this.doorsBtn.classList.toggle("needed", needed && !open);
    this.doorsBtn.classList.toggle("locked", locked);
  }
  setRainOn(on: boolean): void { this.rainBtn.classList.toggle("on", on); }
  setSoundOn(on: boolean): void { this.soundBtn.classList.toggle("on", on); this.soundBtn.textContent = on ? "♪" : "∅"; }

  setRainGlass(on: boolean): void {
    if (on === this.hudCache.rain) return;
    this.hudCache.rain = on;
    this.rainGlass.classList.toggle("on", on);
  }

  coach(text: string | null, target: "power" | "brake" | "doors" | "horn" | "lights" | null): void {
    if (!text) {
      this.coachEl.classList.remove("show");
      this.coachEl.innerHTML = "";
    } else {
      this.coachEl.innerHTML = `<span class="dot"></span><span>${text}</span>`;
      this.coachEl.classList.add("show");
    }
    document.querySelectorAll(".highlight").forEach((e) => e.classList.remove("highlight"));
    if (target) {
      const sel = target === "power" || target === "brake" ? "#powerWrap .lever"
        : target === "doors" ? "#btnDoors" : target === "horn" ? "#btnHorn" : "#btnLights";
      document.querySelector(sel)?.classList.add("highlight");
    }
  }

  toast(text: string): void {
    const t = document.querySelector("#toast")!;
    t.textContent = text;
    t.classList.add("show");
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove("show"), 2600);
  }

  showTitle(on: boolean): void { this.titleEl.classList.toggle("show", on); }
  showPause(on: boolean): void { this.pauseEl.classList.toggle("show", on); }
  showWin(on: boolean, stars: number, pax: number): void {
    if (on) this.winStats.textContent = `You visited every station, earned ★ ${stars} stars and carried ${pax} passengers. Great driving, conductor!`;
    this.winEl.classList.toggle("show", on);
  }
}

function THREEClamp(v: number): number {
  return Math.min(1, Math.max(0, v));
}
