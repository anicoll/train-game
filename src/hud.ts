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
  onEmergency(): void;
  onLights(): void;
  onDoors(): void;
  onLever(kind: "power" | "brake", value: number): void;
  onThrowSwitch(id: number, arm: "through" | "diverge"): void;
  onToggleReverse(): void;
  onLivery(index: number): void;
  onJob(accept: boolean): void;
  onTod(index: number): void;
}

// Depot livery swatch data (Phase 3d): main supplies the palette
// names/colours from train.ts; hud only renders chips + names.
export interface LiveryOption {
  name: string;
  body: string;
  accent: string;
}

// Minimap data contract (Phase 2b2): main passes world XZ once via
// setMinimap; hud projects into the SVG viewBox, memoizes the bounds,
// and afterwards only moves the train dot via setMapDot(nx, ny) with
// normalized coords from projectToMap (no per-frame allocation when
// the caller reuses the out object).
export interface MinimapEdge {
  points: Array<[number, number]>; // world [x, z] polyline (edge samples)
  kind: "main" | "branch" | "spur";
}
export interface MinimapStation {
  name: string;
  short: string;
  x: number;
  z: number;
  color: string;
  timetable: boolean;
}
export interface MinimapJunction {
  switchId: number;
  x: number;
  z: number;
  selected: "through" | "diverge";
}
export interface MinimapData {
  edges: MinimapEdge[];
  stations: MinimapStation[];
  junctions: MinimapJunction[];
}
export interface MapPoint { nx: number; ny: number }

export interface RoutePanelState {
  visible: boolean;
  title: string;
  divergeLabel: string;
  throughLabel: string;
  selected: "through" | "diverge";
  disabled: boolean;
  switchId: number;
  // Which side the diverge button (and its arrow) appears on; the
  // through button takes the other side with an up arrow. Default left.
  divergeSide?: "left" | "right";
}

const ICON_CAM = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="2.5" y="7" width="19" height="13" rx="3"/><circle cx="12" cy="13.5" r="3.5"/><path d="M9 7l1.5-2.5h3L15 7"/></svg>`;
const ICON_PAX = `<svg class="ic" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c1.2-4.2 4-6.5 7.5-6.5s6.3 2.3 7.5 6.5z"/></svg>`;
const ICON_HORN = `<svg class="ic" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9.5v5h3.5L12 19V5L6.5 9.5H3z"/><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;

function svgEl(parent: Element, tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent.appendChild(e);
  return e as SVGElement;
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
  private powerHandle!: HTMLElement;
  private leverWrapEl!: HTMLElement;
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
  private emergBtn!: HTMLButtonElement;
  private lightsBtn!: HTMLButtonElement;
  private doorsBtn!: HTMLButtonElement;
  private rainGlass!: HTMLElement;
  private titleEl!: HTMLElement;
  private pauseEl!: HTMLElement;
  private winEl!: HTMLElement;
  private winStats!: HTMLElement;
  private starsEl!: HTMLElement;
  private paxEl!: HTMLElement;
  private rainBtn!: HTMLButtonElement;
  private soundBtn!: HTMLButtonElement;
  private playTimeBtn!: HTMLButtonElement;
  private playFreeBtn!: HTMLButtonElement;
  private loadLabel!: HTMLElement;
  private winAnim = 0;
  private routePanel!: HTMLElement;
  private routeTitle!: HTMLElement;
  private btnRouteDiverge!: HTMLButtonElement;
  private btnRouteThrough!: HTMLButtonElement;
  private routeSwitchId = -1;
  private routeCache = "";
  private jobPanel!: HTMLElement;
  private jobText!: HTMLElement;
  private jobCache: string | null = null;
  private reverseBtn!: HTMLButtonElement;
  private reverseLabel!: HTMLElement;
  private revCache = "";
  private liveryPanel!: HTMLElement;
  private liveryBtns: HTMLButtonElement[] = [];
  private liveryCache = "";
  private pauseLiveryEl: HTMLElement | null = null;
  private todBtns: HTMLButtonElement[] = [];
  private todHint!: HTMLElement;
  private todCache = "";
  private stampsEl!: HTMLElement;
  private mapSvg!: SVGSVGElement;
  private mapDotEl: SVGElement | null = null;
  private mapJunctionEls = new Map<number, SVGElement>();
  private mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number; vw: number; vh: number; pl: number; pt: number; pw: number; ph: number } | null = null;
  private mapBuilt = false;
  private bannerEl!: HTMLElement;
  private bannerStored: string | null = null;
  private toastEl!: HTMLElement;
  private routeVisible = false;
  private coachText: string | null = null;
  private coachTarget: "power" | "brake" | "doors" | "horn" | "lights" | null = null;
  private toastText: string | null = null;
  private minimapNext = "";
  private stationDots = new Map<string, SVGElement>();
  private speedoEl!: HTMLElement;
  private limitEl!: HTMLElement;
  private overCache = "";

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.build();
  }

  private leverWrap(): HTMLElement {
    const wrap = el("div", "leverWrap", "");
    wrap.id = "powerWrap";
    wrap.dataset.state = "neutral";
    this.leverWrapEl = wrap;
    const topBtn = el("button", "leverEnd leverUp", "▲ POWER");
    const lever = el("div", "lever");
    lever.innerHTML = `<div class="slot"></div><div class="centerNotch" aria-hidden="true"></div><div class="ticks"><i></i><i></i><i></i><i></i><i></i></div>`;
    const handle = el("div", "handle");
    lever.appendChild(handle);
    this.powerHandle = handle;
    const botBtn = el("button", "leverEnd leverDown", "▼ BRAKE");
    wrap.append(topBtn, lever, botBtn);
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
    return wrap;
  }

  private gameHud!: HTMLElement;

  setGameHudVisible(on: boolean): void {
    this.gameHud.classList.toggle("hudHidden", !on);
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
    const pax = el("div", "panel chip paxChip", `${ICON_PAX}<span id="paxN">0</span>`);
    pax.setAttribute("role", "img");
    pax.setAttribute("aria-label", "Passengers");
    this.starsEl = stars.querySelector("#starsN")!;
    this.paxEl = pax.querySelector("#paxN")!;
    this.rainBtn = el("button", "iconbtn", "☂") as HTMLButtonElement;
    this.rainBtn.title = "Toggle rain (weather)";
    this.soundBtn = el("button", "iconbtn on", "♪") as HTMLButtonElement;
    this.soundBtn.title = "Sound on/off (M)";
    const camBtn = el("button", "iconbtn", ICON_CAM) as HTMLButtonElement;
    camBtn.title = "Change camera (C)";
    camBtn.setAttribute("aria-label", "Change camera");
    const pauseBtn = el("button", "iconbtn", "❚❚") as HTMLButtonElement;
    pauseBtn.title = "Pause / help (P)";
    pauseBtn.setAttribute("aria-label", "Pause");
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
    this.toastEl = toastEl;
    this.gameHud.appendChild(toastEl);

    this.bannerEl = el("div", "panel");
    this.bannerEl.id = "junctionBanner";
    this.gameHud.appendChild(this.bannerEl);

    const bottomBar = el("div");
    bottomBar.id = "bottomBar";
    this.gameHud.appendChild(bottomBar);

    const speedo = el("div");
    speedo.id = "speedo";
    speedo.innerHTML = `
      <svg viewBox="0 0 300 165">
        <path d="M 30 155 A 125 125 0 0 1 270 155" fill="none" stroke="rgba(10,16,24,0.55)" stroke-width="26" stroke-linecap="round"/>
        <path d="M 30 155 A 125 125 0 0 1 270 155" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="30" pathLength="8.06" stroke-dasharray=".06 .94"/>
        <path id="speedArc" d="M 30 155 A 125 125 0 0 1 270 155" fill="none" stroke="#7fe388" stroke-width="16" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
        <text class="speedTickLabel" x="88" y="93" text-anchor="middle">25</text>
        <text class="speedTickLabel" x="150" y="78" text-anchor="middle">50</text>
        <text class="speedTickLabel" x="212" y="93" text-anchor="middle">75</text>
      </svg>
      <div id="speedNum">0</div><div id="speedUnit">km/h</div><div id="speedLimit">LIMIT</div>`;
    this.speedArc = speedo.querySelector("#speedArc")!;
    this.speedNum = speedo.querySelector("#speedNum")!;
    this.speedoEl = speedo;
    this.limitEl = speedo.querySelector("#speedLimit")!;
    bottomBar.appendChild(speedo);

    this.gameHud.appendChild(this.leverWrap());

    const verbs = el("div", "verblabels");
    this.hornBtn = el("button", "verb", `<span class="glyph">${ICON_HORN}</span><span>HORN</span>`) as HTMLButtonElement;
    this.hornBtn.id = "btnHorn";
    this.lightsBtn = el("button", "verb", `<span class="glyph">☀</span><span>LIGHTS</span>`) as HTMLButtonElement;
    this.lightsBtn.id = "btnLights";
    this.doorsBtn = el("button", "verb", `<span class="glyph">▥</span><span>DOORS</span>`) as HTMLButtonElement;
    this.doorsBtn.id = "btnDoors";
    this.emergBtn = el("button", "verb", `<span class="glyph">🛑</span><span>STOP</span>`) as HTMLButtonElement;
    this.emergBtn.id = "btnEmergency";
    this.emergBtn.title = "Emergency brake (Shift)";
    const hornDown = (e: Event) => { e.preventDefault(); this.cb.onHorn(true); this.hornBtn.classList.add("active"); };
    const hornUp = () => { this.cb.onHorn(false); this.hornBtn.classList.remove("active"); };
    this.hornBtn.addEventListener("pointerdown", hornDown);
    this.hornBtn.addEventListener("pointerup", hornUp);
    this.hornBtn.addEventListener("pointerleave", hornUp);
    this.hornBtn.addEventListener("pointercancel", hornUp);
    this.lightsBtn.addEventListener("click", () => this.cb.onLights());
    this.doorsBtn.addEventListener("click", () => this.cb.onDoors());
    this.emergBtn.addEventListener("click", () => this.cb.onEmergency());
    this.reverseBtn = el("button", "verb", `<span class="glyph">⇄</span><span class="vlabel">REVERSE</span>`) as HTMLButtonElement;
    this.reverseBtn.id = "btnReverse";
    this.reverseBtn.title = "Toggle reverse drive (depot spur)";
    this.reverseBtn.style.display = "none";
    this.reverseLabel = this.reverseBtn.querySelector(".vlabel")!;
    this.reverseBtn.addEventListener("click", () => this.cb.onToggleReverse());
    verbs.append(this.hornBtn, this.lightsBtn, this.doorsBtn, this.emergBtn, this.reverseBtn);
    bottomBar.appendChild(verbs);

    this.routePanel = el("div", "panel");
    this.routePanel.id = "routePanel";
    this.routePanel.innerHTML = `<div class="routeTitle" id="routeTitle">Junction</div><div class="routeBtns"><button class="bigbtn routeBtn" id="btnRouteDiverge"></button><button class="bigbtn routeBtn" id="btnRouteThrough"></button></div>`;
    this.routePanel.style.display = "none";
    this.liveryPanel = el("div", "panel");
    this.liveryPanel.id = "liveryPanel";
    this.liveryPanel.innerHTML = `<div class="liveryTitle">DEPOT — PICK A LIVERY</div><div class="liveryBtns" id="liveryBtns"></div>`;
    this.liveryPanel.style.display = "none";
    this.gameHud.appendChild(this.liveryPanel);
    this.routeTitle = this.routePanel.querySelector("#routeTitle")!;
    this.btnRouteDiverge = this.routePanel.querySelector("#btnRouteDiverge")! as HTMLButtonElement;
    this.btnRouteThrough = this.routePanel.querySelector("#btnRouteThrough")! as HTMLButtonElement;
    this.btnRouteDiverge.addEventListener("click", () => { if (this.routeSwitchId >= 0) this.cb.onThrowSwitch(this.routeSwitchId, "diverge"); });
    this.btnRouteThrough.addEventListener("click", () => { if (this.routeSwitchId >= 0) this.cb.onThrowSwitch(this.routeSwitchId, "through"); });
    this.gameHud.appendChild(this.routePanel);
    this.jobPanel = el("div", "panel");
    this.jobPanel.id = "jobPanel";
    this.jobPanel.innerHTML = `<div class="jobText" id="jobText"></div><div class="jobBtns"><button class="bigbtn" id="btnJobYes">Accept</button><button class="bigbtn alt" id="btnJobNo">Not now</button></div>`;
    this.jobPanel.style.display = "none";
    this.jobText = this.jobPanel.querySelector("#jobText")!;
    this.jobPanel.querySelector("#btnJobYes")!.addEventListener("click", () => this.cb.onJob(true));
    this.jobPanel.querySelector("#btnJobNo")!.addEventListener("click", () => this.cb.onJob(false));
    bottomBar.appendChild(this.jobPanel);

    const minimapEl = el("div", "panel");
    minimapEl.id = "minimap";
    minimapEl.innerHTML = `<div class="mapTitle">ROUTE MAP</div><svg id="mapSvg" viewBox="0 0 200 124" preserveAspectRatio="xMidYMid meet" aria-label="Route minimap"></svg>`;
    this.mapSvg = minimapEl.querySelector("#mapSvg")! as unknown as SVGSVGElement;
    this.gameHud.appendChild(minimapEl);

    this.buildOverlays(root);
    this.syncLevers();
    this.refreshSlot();
  }

  private buildOverlays(root: HTMLElement): void {
    this.titleEl = el("div", "overlay show");
    this.titleEl.id = "titleScreen";
    this.titleEl.innerHTML = `
      <h1>Little Conductor Line</h1>
      <div class="sub">You are the train driver! Glide through tunnels, wave at cars, and pick up passengers at every station.</div>
      <div class="bigbtns">
        <button class="bigbtn" id="playTime" disabled>▶ Timetable Ride</button>
        <button class="bigbtn alt" id="playFree" disabled>Free Roam</button>
      </div>
      <div class="credit" id="loadLabel">Building the railway…</div>
      <div class="howrow">
        <span><b>↑ ↓</b> arrow keys — or drag the levers with mouse &amp; touch</span>
        <span><b>Space</b> horn when held</span>
        <span><b>L</b> lights in tunnels</span>
        <span><b>Shift</b> emergency brake</span>
        <span><b>Enter</b> open doors at stations</span>
        <span><b>C</b> camera</span>
      </div>
      <div class="credit">Simulation core in Blood → WebAssembly · 3D world rendered in your browser</div>`;
    this.playTimeBtn = this.titleEl.querySelector("#playTime")! as HTMLButtonElement;
    this.playFreeBtn = this.titleEl.querySelector("#playFree")! as HTMLButtonElement;
    this.loadLabel = this.titleEl.querySelector("#loadLabel")!;
    this.playTimeBtn.addEventListener("click", () => this.cb.onPlay("timetable"));
    this.playFreeBtn.addEventListener("click", () => this.cb.onPlay("free"));
    root.appendChild(this.titleEl);

    this.pauseEl = el("div", "overlay");
    this.pauseEl.id = "pauseScreen";
    this.pauseEl.innerHTML = `
      <div class="panel card">
        <h2>Paused</h2>
        <div class="pauseBtns">
          <button class="bigbtn" id="resumeBtn">▶ Keep driving</button>
          <button class="bigbtn alt" id="restartBtn">Restart ride</button>
        </div>
        <div class="keys">
          <b>↑</b> push lever up — faster &nbsp; <b>↓</b> push lever back — brake<br/>
          <b>Space</b> hold to sound the horn<br/>
          <b>L</b> lights &nbsp; <b>Shift</b> emergency brake &nbsp; <b>Enter</b>/<b>D</b> doors at stations<br/>
          <b>C</b> camera &nbsp; <b>W</b> rain on/off &nbsp; <b>M</b> sound<br/>
          <b>R</b> back to last station &nbsp; <b>P</b>/<b>Esc</b> resume
        </div>
        <div class="todWrap"><div class="todTitle">TIME OF DAY</div><div class="todBtns"><button class="todBtn" id="tod0">Day</button><button class="todBtn" id="tod1">Golden hour</button><button class="todBtn" id="tod2">Night</button></div><p class="todHint" id="todHint"></p></div>
        <p class="credit" id="pauseLivery">Livery: Classic Teal</p>
        <div class="stamps" id="stampBook"></div>
        <p class="credit" id="pauseCore">Simulation core: starting…</p>
      </div>`;
    this.pauseLiveryEl = this.pauseEl.querySelector("#pauseLivery");
    this.todBtns = ["#tod0", "#tod1", "#tod2"].map((s) => this.pauseEl.querySelector(s)! as HTMLButtonElement);
    this.todBtns.forEach((b, i) => b.addEventListener("click", () => this.cb.onTod(i)));
    this.todHint = this.pauseEl.querySelector("#todHint")!;
    this.stampsEl = this.pauseEl.querySelector("#stampBook")!;
    this.pauseEl.querySelector("#resumeBtn")!.addEventListener("click", () => this.cb.onResume());
    this.pauseEl.querySelector("#restartBtn")!.addEventListener("click", () => this.cb.onRestart());
    root.appendChild(this.pauseEl);

    this.winEl = el("div", "overlay");
    this.winEl.id = "winScreen";
    this.winEl.innerHTML = `
      <div class="panel card">
        <h2>Route complete!</h2>
        <p id="winStats">All stations visited.</p>
        <button class="bigbtn" id="keepBtn">▶ Keep driving</button>
      </div>`;
    this.winStats = this.winEl.querySelector("#winStats")!;
    this.winEl.querySelector("#keepBtn")!.addEventListener("click", () => this.cb.onKeepDriving());
    root.appendChild(this.winEl);
  }

  private syncLevers(): void {
    this.powerHandle.style.bottom = `${48 + this.lever * 36}%`;
    const st = this.lever > 0.05 ? "power" : this.lever < -0.05 ? "brake" : "neutral";
    if (this.leverWrapEl.dataset.state !== st) this.leverWrapEl.dataset.state = st;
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

  resetLevers(): void {
    this.lever = 0;
    this.power = 0;
    this.brake = 0;
    this.syncLevers();
  }

  setSpeed(kmh: number): void {
    const c = this.hudCache;
    const frac = Math.min(1, kmh / 100);
    const col = kmh > 82 ? "#ff9a5a" : kmh > 58 ? "#ffd166" : "#7fe388";
    let arcDirty = false;
    if (Math.abs(frac - c.arc) > 0.0005) {
      c.arc = frac;
      arcDirty = true;
      this.speedArc.setAttribute("stroke-dashoffset", String(100 - frac * 100));
    }
    if (col !== c.arcCol) {
      c.arcCol = col;
      arcDirty = true;
      this.speedArc.setAttribute("stroke", col);
    }
    if (arcDirty) {
      const glow = 2 + Math.max(0, frac) * 12;
      this.speedArc.style.filter = `drop-shadow(0 0 ${glow.toFixed(1)}px ${col})`;
    }
    const rounded = Math.round(kmh);
    if (rounded !== c.speed) {
      c.speed = rounded;
      this.speedNum.textContent = String(rounded);
    }
  }

  setStation(name: string, progress: number, metres: number, inZone: boolean, mode: PlayMode, aboard: boolean): void {
    const c = this.hudCache;
    if (name !== c.name) {
      c.name = name; this.stName.textContent = name;
      if (name !== this.minimapNext) {
        this.stationDots.get(this.minimapNext)?.classList.remove("next");
        this.minimapNext = name;
        this.stationDots.get(name)?.classList.add("next");
      }
    }
    const next = mode === "free" ? "STATION AHEAD" : "NEXT STATION";
    if (next !== c.next) { c.next = next; this.stNextEl.textContent = next; }
    const pct = Math.round(progress * 100);
    if (pct !== c.pct) { c.pct = pct; this.stBar.style.width = `${pct}%`; }
    const meta = aboard ? "All aboard!" : inZone ? "You are in the green zone — stop here!" : metres < 0 ? "No station here!" : metres > 1500 ? "ahead" : `${Math.round(metres)} m to go`;
    if (meta !== c.meta) { c.meta = meta; this.stMeta.textContent = meta; }
    if (inZone !== c.zone) { c.zone = inZone; this.stCard.classList.toggle("inzone", inZone); }
  }

  setStars(n: number): void { this.starsEl.textContent = String(n); }
  setPassengers(n: number): void { this.paxEl.textContent = String(n); }
  setCoreLabel(s: string): void { document.querySelector("#pauseCore")!.textContent = s; }
  setLightsOn(on: boolean): void { this.lightsBtn.classList.toggle("active", on); }
  setEmergency(on: boolean): void { this.emergBtn.classList.toggle("active", on); }
  setHornActive(on: boolean): void { this.hornBtn.classList.toggle("active", on); }
  setDoors(open: boolean, needed: boolean, locked: boolean): void {
    const key = `${open ? 1 : 0}|${needed && !open ? 1 : 0}|${locked ? 1 : 0}`;
    if (key === this.hudCache.doors) return;
    this.hudCache.doors = key;
    this.doorsBtn.classList.toggle("active", open);
    this.doorsBtn.classList.toggle("needed", needed && !open);
    this.doorsBtn.classList.toggle("locked", locked);
  }
  setJobCard(text: string | null): void {
    if (text === this.jobCache) return;
    this.jobCache = text;
    this.refreshSlot();
  }

  setRoutePanel(state: RoutePanelState): void {
    const side = state.divergeSide ?? "left";
    const key = [state.visible ? 1 : 0, state.title, state.divergeLabel, state.throughLabel, state.selected, state.disabled ? 1 : 0, state.switchId, side].join("|");
    if (key === this.routeCache) return;
    this.routeCache = key;
    this.routeSwitchId = state.switchId;
    this.routeVisible = state.visible;
    this.routePanel.style.display = state.visible ? "" : "none";
    if (!state.visible) {
      if (state.switchId >= 0) this.mapJunctionEls.get(state.switchId)?.classList.toggle("div", state.selected === "diverge");
      this.refreshSlot();
      return;
    }
    this.routePanel.dataset.side = side;
    this.routeTitle.textContent = state.title;
    this.btnRouteDiverge.textContent = state.divergeLabel;
    this.btnRouteThrough.textContent = state.throughLabel;
    this.btnRouteDiverge.classList.toggle("selected", state.selected === "diverge");
    this.btnRouteThrough.classList.toggle("selected", state.selected === "through");
    this.btnRouteDiverge.disabled = state.disabled;
    this.btnRouteThrough.disabled = state.disabled;
    if (state.switchId >= 0) this.mapJunctionEls.get(state.switchId)?.classList.toggle("div", state.selected === "diverge");
    this.refreshSlot();
  }

  // Minimap (Phase 2b2): build the static SVG once from world XZ
  // data passed by main. Timetable stations are solid dots, freeroam
  // stations (Eastfield) hollow; junction markers are green through /
  // amber diverge, kept in sync from setRoutePanel/setMinimap.
  setMinimap(data: MinimapData): void {
    if (this.mapBuilt) return;
    this.mapBuilt = true;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const grow = (x: number, z: number) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    };
    for (const e of data.edges) for (const [x, z] of e.points) grow(x, z);
    for (const s of data.stations) grow(s.x, s.z);
    for (const j of data.junctions) grow(j.x, j.z);
    if (!Number.isFinite(minX)) { minX = -1; maxX = 1; minZ = -1; maxZ = 1; }
    const padX = Math.max(1, (maxX - minX) * 0.05);
    const padZ = Math.max(1, (maxZ - minZ) * 0.05);
    minX -= padX; maxX += padX; minZ -= padZ; maxZ += padZ;
    const vw = 200;
    const vh = Math.round(Math.min(190, Math.max(92, 24 + (vw - 32) * ((maxZ - minZ) / Math.max(1, maxX - minX)))));
    // Inset plot area leaves room for labels around the edges. The
    // world is y-up with x right, so from above -z is up: small z
    // maps to small py (top of the viewBox) via (z - minZ).
    const pl = 16, pt = 12, pw = vw - 32, ph = vh - 24;
    this.mapBounds = { minX, maxX, minZ, maxZ, vw, vh, pl, pt, pw, ph };
    const svg = this.mapSvg;
    svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
    for (const e of data.edges) {
      const pts: string[] = [];
      for (const [x, z] of e.points) {
        const [px, py] = this.mapXY(x, z);
        pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
      }
      svgEl(svg, "polyline", { class: `mapEdge ${e.kind}`, points: pts.join(" ") });
    }
    for (const j of data.junctions) {
      const [px, py] = this.mapXY(j.x, j.z);
      const c = svgEl(svg, "circle", { class: j.selected === "diverge" ? "mapJn div" : "mapJn", cx: px.toFixed(1), cy: py.toFixed(1), r: "4.2", id: `mapJunction-${j.switchId}` });
      this.mapJunctionEls.set(j.switchId, c);
    }
    const placed: Array<[number, number, number, number]> = [];
    for (const s of data.stations) {
      const [px, py] = this.mapXY(s.x, s.z);
      const c = svgEl(svg, "circle", { class: s.timetable ? "mapSt" : "mapSt free", cx: px.toFixed(1), cy: py.toFixed(1), r: "3.6", style: `--c:${s.color}` });
      this.stationDots.set(s.name, c);
      // Label side is computed from the dot position: stations near
      // the left/right edge label inward, near the top/bottom label
      // away from the edge. The first candidate that stays inside
      // the viewBox and clear of labels already placed wins; if
      // none fits the station keeps its dot without a label.
      const w = s.short.length * 6.6;
      const cs: Array<[number, number, string, number, number]> = [
        [px + 6, py + 3.5, "start", px + 6, px + 6 + w],
        [px - 6, py + 3.5, "end", px - 6 - w, px - 6],
        [px, py - 6, "middle", px - w / 2, px + w / 2],
        [px, py + 13, "middle", px - w / 2, px + w / 2],
      ];
      const order = px < vw * 0.36 ? [0, 2, 3, 1] : px > vw * 0.64 ? [1, 2, 3, 0] : [2, 3, 0, 1];
      for (const i of order) {
        const [x, y, anchor, l, r] = cs[i];
        const t = y - 8.5, b = y + 2.5;
        if (l < 1.5 || r > vw - 1.5 || t < 1.5 || b > vh - 1.5) continue;
        if (placed.some(([l2, t2, r2, b2]) => l < r2 + 2 && r > l2 - 2 && t < b2 + 2 && b > t2 - 2)) continue;
        placed.push([l, t, r, b]);
        const tEl = svgEl(svg, "text", { class: "mapLabel", x: x.toFixed(1), y: y.toFixed(1), "text-anchor": anchor });
        tEl.textContent = s.short;
        break;
      }
    }
    this.mapDotEl = svgEl(svg, "circle", { cx: "-50", cy: "-50", r: "4.8", id: "mapDot" });
  }

  // World XZ -> viewBox coords (small z at the top: -z is up from above).
  private mapXY(x: number, z: number): [number, number] {
    const b = this.mapBounds!;
    return [b.pl + ((x - b.minX) / (b.maxX - b.minX)) * b.pw, b.pt + ((z - b.minZ) / (b.maxZ - b.minZ)) * b.ph];
  }

  // World XZ -> normalized minimap coords (0..1 across the viewBox).
  projectToMap(x: number, z: number, out: MapPoint): MapPoint {
    if (!this.mapBounds) { out.nx = 0.5; out.ny = 0.5; return out; }
    const [px, py] = this.mapXY(x, z);
    out.nx = px / this.mapBounds.vw;
    out.ny = py / this.mapBounds.vh;
    return out;
  }

  setMapDot(nx: number, ny: number): void {
    if (!this.mapDotEl || !this.mapBounds) return;
    this.mapDotEl.setAttribute("cx", (nx * this.mapBounds.vw).toFixed(1));
    this.mapDotEl.setAttribute("cy", (ny * this.mapBounds.vh).toFixed(1));
  }

  setJunctionBanner(text: string | null): void {
    if (text === this.bannerStored) return;
    this.bannerStored = text;
    this.refreshSlot();
  }

  setOverspeed(on: boolean, limit?: number): void {
    const key = `${on ? 1 : 0}|${limit ?? ""}`;
    if (key === this.overCache) return;
    this.overCache = key;
    this.speedoEl.classList.toggle("overspeed", on);
    if (on && limit !== undefined) this.limitEl.textContent = `LIMIT ${Math.round(limit)}`;
  }

  setReverseButton(visible: boolean, reverseMode: boolean): void {
    const key = `${visible ? 1 : 0}|${reverseMode ? 1 : 0}`;
    if (key === this.revCache) return;
    this.revCache = key;
    this.reverseBtn.style.display = visible ? "" : "none";
    this.reverseBtn.classList.toggle("active", reverseMode);
    this.reverseLabel.textContent = reverseMode ? "FORWARD" : "REVERSE";
  }

  // Depot livery panel (Phase 3d): swatch buttons are built once
  // from main's palette list; visibility/selected state is driven
  // per frame by main (stopped on the spur only), cached like the
  // route panel so steady state costs one string compare.
  setLiveryOptions(options: LiveryOption[], current: number): void {
    const wrap = this.liveryPanel.querySelector("#liveryBtns")!;
    wrap.innerHTML = "";
    this.liveryBtns = options.map((opt, i) => {
      const b = el("button", "liveryBtn") as HTMLButtonElement;
      b.type = "button";
      b.innerHTML = `<span class="liveryChip" style="background: linear-gradient(90deg, ${opt.body} 62%, ${opt.accent} 62%)"></span><span>${opt.name}</span><span class="liveryKey">${i + 1}</span>`;
      b.setAttribute("aria-label", `Livery ${opt.name}`);
      b.addEventListener("click", () => this.cb.onLivery(i));
      wrap.appendChild(b);
      b.classList.toggle("selected", i === current);
      return b;
    });
    this.liveryCache = "";
  }

  setLiveryPanel(visible: boolean, current: number): void {
    const key = `${visible ? 1 : 0}|${current}`;
    if (key === this.liveryCache) return;
    this.liveryCache = key;
    this.liveryPanel.style.display = visible ? "" : "none";
    this.liveryBtns.forEach((b, i) => b.classList.toggle("selected", i === current));
  }

  // Stamp book (Phase 3f): pause-menu lines for every station,
  // check-marked once visited (mask bit per station index).
  setStamps(mask: number, names: string[]): void {
    this.stampsEl.textContent = names.map((nm, i) => (mask >> i & 1 ? "✓ " : "○ ") + nm).join("\n");
  }

  setTod(index: number, locked: boolean): void {
    const key = `${index}|${locked ? 1 : 0}`;
    if (key === this.todCache) return;
    this.todCache = key;
    this.todBtns.forEach((b, i) => { b.classList.toggle("selected", i === index); b.disabled = locked; });
    this.todHint.textContent = locked ? "Timetable rides run in daytime — choose Free Roam for golden hour and night driving." : "";
  }

  setLiveryName(name: string): void {
    if (this.pauseLiveryEl) this.pauseLiveryEl.textContent = `Livery: ${name}`;
  }

  setRainOn(on: boolean): void { this.rainBtn.classList.toggle("on", on); }
  setSoundOn(on: boolean): void { this.soundBtn.classList.toggle("on", on); this.soundBtn.textContent = on ? "♪" : "∅"; }

  setRainGlass(on: boolean): void {
    if (on === this.hudCache.rain) return;
    this.hudCache.rain = on;
    this.rainGlass.classList.toggle("on", on);
  }

  coach(text: string | null, target: "power" | "brake" | "doors" | "horn" | "lights" | null): void {
    this.coachText = text;
    this.coachTarget = target;
    this.refreshSlot();
  }

  toast(text: string): void {
    this.toastText = text;
    this.refreshSlot();
  }

  // One message at a time in the slot under the station card, by
  // priority: safety coach > junction banner > toast > job card.
  // The banner is suppressed while the junction choice panel is
  // visible (the panel already says it). A suppressed toast waits
  // for the slot to free up. Called only when a message source
  // changes, never per frame.
  private refreshSlot(): void {
    const occ = this.coachText ? "coach"
      : this.bannerStored && !this.routeVisible ? "banner"
      : this.toastText ? "toast"
      : this.jobCache ? "job" : "none";
    if (occ === "coach" && this.coachEl.lastElementChild?.textContent !== this.coachText)
      this.coachEl.innerHTML = `<span class="dot"></span><span>${this.coachText}</span>`;
    this.coachEl.classList.toggle("show", occ === "coach");
    document.querySelector(".highlight")?.classList.remove("highlight");
    if (occ === "coach" && this.coachTarget) {
      const sel = this.coachTarget === "power" || this.coachTarget === "brake" ? "#powerWrap .lever"
        : this.coachTarget === "doors" ? "#btnDoors" : this.coachTarget === "horn" ? "#btnHorn" : "#btnLights";
      document.querySelector(sel)?.classList.add("highlight");
    }
    if (occ === "banner" && this.bannerStored && this.bannerEl.textContent !== this.bannerStored) this.bannerEl.textContent = this.bannerStored;
    this.bannerEl.classList.toggle("show", occ === "banner");
    if (occ === "toast" && this.toastText) {
      if (this.toastEl.textContent !== this.toastText) this.toastEl.textContent = this.toastText;
      this.toastEl.classList.add("show");
      window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => { this.toastText = null; this.refreshSlot(); }, 2600);
    } else {
      this.toastEl.classList.remove("show");
      window.clearTimeout(this.toastTimer);
    }
    if (occ === "job" && this.jobCache) {
      if (this.jobText.textContent !== this.jobCache) this.jobText.textContent = this.jobCache;
      this.jobPanel.style.display = "";
    } else {
      this.jobPanel.style.display = "none";
    }
  }

  // Play buttons stay disabled (with the loading label showing) until the
  // chunked world build finishes; then both flip together.
  setPlayEnabled(on: boolean): void {
    this.playTimeBtn.disabled = !on;
    this.playFreeBtn.disabled = !on;
    this.loadLabel.style.display = on ? "none" : "";
  }

  showTitle(on: boolean): void { this.titleEl.classList.toggle("show", on); }
  showPause(on: boolean): void { this.pauseEl.classList.toggle("show", on); }
  showWin(on: boolean, stars: number, pax: number): void {
    window.cancelAnimationFrame(this.winAnim);
    if (on) {
      this.winStats.innerHTML = `You visited every station, earned ★ <span class="winStarCount">0</span> stars and carried <span class="winPaxCount">0</span> passengers. Great driving, conductor!`;
      const starEl = this.winStats.querySelector(".winStarCount");
      const paxEl = this.winStats.querySelector(".winPaxCount");
      const t0 = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - t0) / 900);
        const eased = 1 - Math.pow(1 - t, 3);
        if (starEl) starEl.textContent = String(Math.round(stars * eased));
        if (paxEl) paxEl.textContent = String(Math.round(pax * eased));
        if (t < 1) this.winAnim = window.requestAnimationFrame(tick);
      };
      this.winAnim = window.requestAnimationFrame(tick);
    }
    this.winEl.classList.toggle("show", on);
  }
}

