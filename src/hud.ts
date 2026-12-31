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

const ic = (p: string) => `<svg class="ic" viewBox="0 0 24 24">${p}</svg>`;
// Seconds between stars popping in on the arrival card.
export const STAR_STEP_S = 0.4;
const STAR = ic('<path d="M12 3l2.6 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.3 2.8 1-6.1L3.3 9.4l6.1-.8z"/>');
const PAX = ic('<circle cx="12" cy="8" r="3.4"/><path d="M5 20c1-3.6 3.6-5.6 7-5.6s6 2 7 5.6"/>');
const UMBRELLA = ic('<path d="M12 3a8 8 0 0 1 8 8H4a8 8 0 0 1 8-8z"/><path d="M12 11v5.5a2.5 2.5 0 0 0 5 0"/>');
const MUSIC = ic('<path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>');
const CAMERA = ic('<rect x="3" y="7" width="18" height="13" rx="3"/><circle cx="12" cy="13.5" r="3.2"/><path d="M9 7l1.2-2.2h3.6L15 7"/>');
const PAUSE = ic('<path d="M8 5v14M16 5v14"/>');
const HORN = ic('<path d="M4 10v4h3l7 4V6l-7 4H4z"/><path d="M17.5 9a4 4 0 0 1 0 6"/>');
const LIGHT = ic('<circle cx="12" cy="12" r="3.6"/><path d="M12 2.5v2.7M12 18.8v2.7M2.5 12h2.7M18.8 12h2.7M4.8 4.8l1.9 1.9M17.3 17.3l1.9 1.9M19.2 4.8l-1.9 1.9M6.7 17.3l-1.9 1.9"/>');
const DOORS = ic('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M12 3v18M9.3 12h.1M14.6 12h.1"/>');
const STOP = ic('<path d="M8 21V6a1.5 1.5 0 0 1 3 0v5V4.8a1.5 1.5 0 0 1 3 0v5.7V5.8a1.5 1.5 0 0 1 3 0V12V8.5a1.5 1.5 0 0 1 3 0V15c0 3-1 6-4 6H8z"/>');
const REV = ic('<path d="M4 8h12M13.5 4.8L16.7 8l-3.2 3.2M20 16H8M10.5 12.8L7.3 16l3.2 3.2"/>');
const LEFT = ic('<path d="M19 12H6m0 0l4.8-4.8M6 12l4.8 4.8"/>');
const RIGHT = ic('<path d="M5 12h13m0 0l-4.8-4.8M18 12l-4.8 4.8"/>');
const UP = ic('<path d="M12 19V6m0 0l-4.8 4.8M12 6l4.8 4.8"/>');
const DOWN = ic('<path d="M12 5v13m0 0l-4.8-4.8M12 18l4.8-4.8"/>');
const TICK = ic('<path d="M4.5 12.8l4.8 4.8L19.5 6.8"/>');
const PLAY = ic('<path d="M7 4.8l11 7.2-11 7.2z"/>');
const TICKBADGE = `<span class="tickBadge">${TICK}</span>`;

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
  private emergState = "off";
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
  private coachTarget: "power" | "brake" | "doors" | "horn" | "lights" | "stop" | null = null;
  private toastText: string | null = null;
  private toastDrawn: string | null = null;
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
    const topBtn = el("button", "leverEnd leverUp", "POWER");
    const lever = el("div", "lever");
    lever.innerHTML = `<div class="slot"></div><div class="centerNotch" aria-hidden="true"></div><div class="ticks"><i></i><i></i><i></i><i></i><i></i></div>`;
    const handle = el("div", "handle");
    lever.appendChild(handle);
    this.powerHandle = handle;
    const botBtn = el("button", "leverEnd leverDown", "BRAKE");
    const ends = el("div", "leverEnds");
    ends.append(topBtn, botBtn);
    wrap.append(lever, ends);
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
    const stars = el("div", "panel chip", `<span class="starIc">${STAR}</span><span id="starsN">0</span>`);
    const pax = el("div", "panel chip", `<span class="paxIc">${PAX}</span><span id="paxN">0</span>`);
    pax.setAttribute("role", "img");
    pax.setAttribute("aria-label", "Passengers");
    this.starsEl = stars.querySelector("#starsN")!;
    this.paxEl = pax.querySelector("#paxN")!;
    this.rainBtn = el("button", "iconbtn", UMBRELLA) as HTMLButtonElement;
    this.rainBtn.title = "Toggle rain (weather)";
    this.soundBtn = el("button", "iconbtn on", MUSIC) as HTMLButtonElement;
    this.soundBtn.title = "Sound on/off (M)";
    const camBtn = el("button", "iconbtn", CAMERA) as HTMLButtonElement;
    camBtn.title = "Change camera (C)";
    camBtn.setAttribute("aria-label", "Change camera");
    const pauseBtn = el("button", "iconbtn", PAUSE) as HTMLButtonElement;
    pauseBtn.title = "Pause / help (P)";
    pauseBtn.setAttribute("aria-label", "Pause");
    this.rainBtn.addEventListener("click", () => this.cb.onRain());
    this.soundBtn.addEventListener("click", () => this.cb.onSound());
    camBtn.addEventListener("click", () => this.cb.onCamera());
    pauseBtn.addEventListener("click", () => this.cb.onPause());
    const chips = el("div", "topChips");
    chips.append(stars, pax);
    const iconRow = el("div", "topIcons");
    iconRow.append(this.rainBtn, this.soundBtn, camBtn, pauseBtn);
    topRight.append(chips, iconRow);
    this.gameHud.appendChild(topRight);

    this.coachEl = el("div");
    this.coachEl.id = "coach";
    this.gameHud.appendChild(this.coachEl);

    const toastEl = el("div");
    toastEl.id = "toast";
    this.toastEl = toastEl;
    this.gameHud.appendChild(toastEl);

    this.bannerEl = el("div");
    this.bannerEl.id = "junctionBanner";
    this.gameHud.appendChild(this.bannerEl);

    const bottomBar = el("div");
    bottomBar.id = "bottomBar";
    this.gameHud.appendChild(bottomBar);

    const speedo = el("div");
    speedo.id = "speedo";
    const ticks = [0, 25, 50, 75, 100].map((v) => {
      const a = (135 + (v / 100) * 270) * Math.PI / 180;
      return `<text class="speedTickLabel" x="${(100 + 56 * Math.cos(a)).toFixed(1)}" y="${(100 + 56 * Math.sin(a) + 4.5).toFixed(1)}">${v}</text>`;
    }).join("");
    speedo.innerHTML = `
      <svg viewBox="0 0 200 200">
        <path class="track" d="M 46.26 153.74 A 76 76 0 1 1 153.74 153.74"/>
        <path id="speedArc" d="M 46.26 153.74 A 76 76 0 1 1 153.74 153.74" stroke="#3fa65a" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
        ${ticks}
      </svg>
      <div id="speedLimit">LIMIT</div><div id="speedNum">0</div><div id="speedUnit">km/h</div>`;
    this.speedArc = speedo.querySelector("#speedArc")!;
    this.speedNum = speedo.querySelector("#speedNum")!;
    this.speedoEl = speedo;
    this.limitEl = speedo.querySelector("#speedLimit")!;
    bottomBar.appendChild(speedo);

    const verbs = el("div", "verblabels");
    this.hornBtn = el("button", "verb", `<span class="glyph">${HORN}</span><span>HORN</span><span class="keyhint">Space</span>`) as HTMLButtonElement;
    this.hornBtn.id = "btnHorn";
    this.lightsBtn = el("button", "verb", `<span class="glyph">${LIGHT}</span><span>LIGHTS</span><span class="keyhint">L</span>`) as HTMLButtonElement;
    this.lightsBtn.id = "btnLights";
    this.doorsBtn = el("button", "verb", `<span class="glyph">${DOORS}</span><span>DOORS</span><span class="keyhint">Enter</span>`) as HTMLButtonElement;
    this.doorsBtn.id = "btnDoors";
    this.emergBtn = el("button", "verb", `<span class="glyph">${STOP}</span><span class="vlabel">STOP</span><span class="keyhint">Shift</span>`) as HTMLButtonElement;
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
    this.reverseBtn = el("button", "verb", `<span class="glyph">${REV}</span><span class="vlabel">REVERSE</span>`) as HTMLButtonElement;
    this.reverseBtn.id = "btnReverse";
    this.reverseBtn.title = "Toggle reverse drive (depot spur)";
    this.reverseBtn.style.display = "none";
    this.reverseLabel = this.reverseBtn.querySelector(".vlabel")!;
    this.reverseBtn.addEventListener("click", () => this.cb.onToggleReverse());
    verbs.append(this.hornBtn, this.lightsBtn, this.doorsBtn, this.emergBtn, this.reverseBtn);
    bottomBar.appendChild(verbs);
    bottomBar.appendChild(this.leverWrap());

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
    this.gameHud.appendChild(this.jobPanel);

    const minimapEl = el("div", "panel");
    minimapEl.id = "minimap";
    minimapEl.innerHTML = `<div class="mapTitle">ROUTE MAP</div><svg id="mapSvg" viewBox="0 0 260 180" preserveAspectRatio="xMidYMid meet" aria-label="Route minimap"></svg>`;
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
        <button class="bigbtn" id="playTime" disabled>${PLAY}<span>Timetable Ride</span></button>
        <button class="bigbtn alt" id="playFree" disabled>${PLAY}<span>Free Roam</span></button>
      </div>
      <div class="credit" id="loadLabel">Building the railway…</div>
      <div class="howrow">
        <span><b>${UP}</b><b>${DOWN}</b> arrow keys — or drag the lever with the mouse</span>
        <span><b>Space</b> horn when held</span>
        <span><b>L</b> lights in tunnels</span>
        <span><b>Shift</b> emergency brake on / off</span>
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
          <button class="bigbtn" id="resumeBtn">${PLAY}<span>Keep driving</span></button>
          <button class="bigbtn alt" id="restartBtn">Restart ride</button>
        </div>
        <div class="pauseCols">
          <div class="keys">
            <b>${UP}</b> push lever up — faster<br/>
            <b>${DOWN}</b> push lever back — brake<br/>
            <b>Space</b> hold to sound the horn<br/>
            <b>L</b> lights<br/>
            <b>Shift</b> emergency brake on / off<br/>
            <b>Enter</b>/<b>D</b> doors at stations<br/>
            <b>C</b> camera<br/>
            <b>W</b> rain on/off<br/>
            <b>M</b> sound<br/>
            <b>R</b> back to last station<br/>
            <b>P</b>/<b>Esc</b> resume
          </div>
          <div class="stamps" id="stampBook"></div>
        </div>
        <div class="todWrap"><div class="todTitle">TIME OF DAY</div><div class="todBtns"><button class="todBtn" id="tod0">Day</button><button class="todBtn" id="tod1">Golden hour</button><button class="todBtn" id="tod2">Night</button></div><p class="todHint" id="todHint"></p></div>
        <p class="credit" id="pauseLivery">Livery: Classic Teal</p>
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
        <button class="bigbtn" id="keepBtn">${PLAY}<span>Keep driving</span></button>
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
    const col = kmh > 82 ? "#d9443a" : kmh > 58 ? "#e9b44c" : "#3fa65a";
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

  // Little bounce on a chip when its number goes up.
  bumpChip(which: "stars" | "pax"): void {
    const chip = (which === "stars" ? this.starsEl : this.paxEl).parentElement!;
    chip.getAnimations().forEach((a) => a.cancel());
    chip.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], 260);
  }

  // The card shown when the doors open at a station. Star i pops in
  // STAR_STEP_S * i after the first, in time with audio.celebrate.
  arrive(won: [boolean, boolean, boolean], note: string): void {
    const n = won.filter(Boolean).length;
    const label = ["Stopped", "Gentle", "Horn or lights"];
    this.toastText = `<div class="arrTitle">${["You made it!", "Great stop!", "Perfect stop!"][n - 1]}</div>
      <div class="arrStars">${won.map((w, i) => `<span class="${w ? "on" : ""}" style="animation-delay:${0.15 + i * STAR_STEP_S}s">${STAR}<i>${label[i]}</i></span>`).join("")}</div>
      <div class="arrNote">${note}</div>`;
    this.refreshSlot();
  }
  setCoreLabel(s: string): void { document.querySelector("#pauseCore")!.textContent = s; }
  setLightsOn(on: boolean): void { this.lightsBtn.classList.toggle("active", on); }
  // The STOP button doubles as its own release once the train is still.
  setEmergency(state: "off" | "stopping" | "stopped"): void {
    if (state === this.emergState) return;
    this.emergState = state;
    this.emergBtn.classList.toggle("active", state === "stopping");
    this.emergBtn.classList.toggle("release", state === "stopped");
    this.emergBtn.querySelector(".vlabel")!.textContent = { off: "STOP", stopping: "STOPPING", stopped: "RELEASE" }[state];
    this.emergBtn.title = state === "off" ? "Emergency brake (Shift)" : "Release the emergency brake (Shift)";
  }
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
    this.btnRouteDiverge.innerHTML = `<span class="glyph">${side === "left" ? LEFT : RIGHT}</span><span>${state.divergeLabel}</span>${TICKBADGE}`;
    this.btnRouteThrough.innerHTML = `<span class="glyph">${UP}</span><span>${state.throughLabel}</span>${TICKBADGE}`;
    this.btnRouteDiverge.classList.toggle("small", state.divergeLabel.length >= 9);
    this.btnRouteThrough.classList.toggle("small", state.throughLabel.length >= 9);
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
    const vw = 260;
    const vh = Math.round(Math.min(210, Math.max(140, 32 + (vw - 44) * ((maxZ - minZ) / Math.max(1, maxX - minX)))));
    // Inset plot area leaves room for full-name labels around the
    // edges. The world is y-up with x right, so from above -z is
    // up: small z maps to small py (top) via (z - minZ).
    const pl = 28, pt = 16, pw = vw - 44, ph = vh - 32;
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
      const c = svgEl(svg, "circle", { class: j.selected === "diverge" ? "mapJn div" : "mapJn", cx: px.toFixed(1), cy: py.toFixed(1), r: "4.5", id: `mapJunction-${j.switchId}` });
      this.mapJunctionEls.set(j.switchId, c);
    }
    // Full-name labels: one fixed side per place (dx, dy, anchor),
    // chosen so no label meets another label, a junction dot, or
    // the svg edge. Riverton and Eastfield dots nearly coincide,
    // so their labels sit on opposite sides.
    const LABELS: Record<string, [number, number, string]> = {
      Sunnybrook: [2, 20, "start"], Oakham: [12, 4, "start"],
      "City Central": [-10, -6, "end"], Riverton: [0, 26, "middle"],
      Eastfield: [-10, 4, "end"], "Pier Head": [0, 20, "middle"],
      Hillcrest: [0, 16, "middle"], "Falls Halt": [0, -12, "middle"],
      Depot: [-10, 4, "end"],
    };
    const addLabel = (name: string, px: number, py: number) => {
      const [dx, dy, anchor] = LABELS[name] ?? [8, 4, "start"];
      const tEl = svgEl(svg, "text", { class: "mapLabel", x: (px + dx).toFixed(1), y: (py + dy).toFixed(1), "text-anchor": anchor });
      tEl.textContent = name;
    };
    for (const s of data.stations) {
      const [px, py] = this.mapXY(s.x, s.z);
      const c = svgEl(svg, "circle", { class: s.timetable ? "mapSt" : "mapSt free", cx: px.toFixed(1), cy: py.toFixed(1), r: "5", style: `--c:${s.color}` });
      this.stationDots.set(s.name, c);
      addLabel(s.name, px, py);
    }
    const spur = data.edges.find((e) => e.kind === "spur");
    if (spur && spur.points.length) {
      const [wx, wz] = spur.points[spur.points.length - 1];
      const [px, py] = this.mapXY(wx, wz);
      svgEl(svg, "circle", { class: "mapDepot", cx: px.toFixed(1), cy: py.toFixed(1), r: "5" });
      addLabel("Depot", px, py);
    }
    this.mapDotEl = svgEl(svg, "circle", { cx: "-50", cy: "-50", r: "7", id: "mapDot" });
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
      b.innerHTML = `<span class="liveryChip" style="background: linear-gradient(90deg, ${opt.body} 62%, ${opt.accent} 62%)"></span><span>${opt.name}</span><span class="liveryKey">${i + 1}</span>${TICKBADGE}`;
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
    this.stampsEl.innerHTML = names.map((nm, i) => (mask >> i & 1
      ? `<div class="stampRow"><span class="stampOn">${STAR}</span><span>${nm}</span></div>`
      : `<div class="stampRow"><span class="stampOff"></span><span>${nm}</span></div>`)).join("");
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
  setSoundOn(on: boolean): void { this.soundBtn.classList.toggle("on", on); }

  setRainGlass(on: boolean): void {
    if (on === this.hudCache.rain) return;
    this.hudCache.rain = on;
    this.rainGlass.classList.toggle("on", on);
  }

  coach(text: string | null, target: "power" | "brake" | "doors" | "horn" | "lights" | "stop" | null): void {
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
        : this.coachTarget === "doors" ? "#btnDoors" : this.coachTarget === "stop" ? "#btnEmergency" : this.coachTarget === "horn" ? "#btnHorn" : "#btnLights";
      document.querySelector(sel)?.classList.add("highlight");
    }
    if (occ === "banner" && this.bannerStored) {
      const txt = this.bannerStored.replace(/[\u25c0\u25b6]/g, "").replace(/\s+/g, " ").trim();
      if (this.bannerEl.textContent !== txt) this.bannerEl.innerHTML = `<span class="glyph">${UP}</span><span>${txt}</span>`;
    }
    this.bannerEl.classList.toggle("show", occ === "banner");
    if (occ === "toast" && this.toastText) {
      const card = this.toastText.startsWith("<");
      if (this.toastDrawn !== this.toastText) {
        this.toastDrawn = this.toastText;
        this.toastEl.classList.toggle("arrive", card);
        if (card) this.toastEl.innerHTML = this.toastText;
        else this.toastEl.textContent = this.toastText;
      }
      this.toastEl.classList.add("show");
      window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => { this.toastText = this.toastDrawn = null; this.refreshSlot(); }, card ? 5000 : 2600);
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
      this.winStats.innerHTML = `You visited every station, earned <span class="winStar">${STAR}</span> <span class="winStarCount">0</span> stars and carried <span class="winPaxCount">0</span> passengers. Great driving, conductor!`;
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

