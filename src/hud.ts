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
  private emergBtn!: HTMLButtonElement;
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
  private minimapEl!: HTMLElement;
  private mapSvg!: SVGSVGElement;
  private mapDotEl: SVGCircleElement | null = null;
  private mapJunctionEls = new Map<number, SVGCircleElement>();
  private mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number; vw: number; vh: number } | null = null;
  private mapBuilt = false;
  private bannerEl!: HTMLElement;
  private bannerCache: string | null = null;
  private speedoEl!: HTMLElement;
  private limitEl!: HTMLElement;
  private overCache = "";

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
    const topBtn = el("button", "leverEnd leverUp", topLabel);
    const lever = el("div", "lever");
    lever.innerHTML = `<div class="slot"></div><div class="centerNotch" aria-hidden="true"></div><div class="ticks"><i></i><i></i><i></i><i></i><i></i></div>`;
    const handle = el("div", "handle");
    lever.appendChild(handle);
    const botBtn = el("button", "leverEnd leverDown", botLabel);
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

  private injectPolishStyles(): void {
    if (document.getElementById("hudPolishStyles")) return;
    const style = document.createElement("style");
    style.id = "hudPolishStyles";
    style.textContent = `
#speedArc { transition: filter 0.2s ease; }
.speedTick { stroke: rgba(255,255,255,0.92); stroke-width: 3; stroke-linecap: round; }
.speedTickMinor { stroke: rgba(255,255,255,0.5); stroke-width: 2; stroke-linecap: round; }
.speedTickLabel { fill: rgba(255,255,255,0.9); font-size: 12px; font-weight: 800; }
#stationCard.inzone { animation: hudZonePulse 0.9s ease-in-out infinite alternate; }
@keyframes hudZonePulse { from { box-shadow: 0 8px 24px rgba(0,0,0,0.35), 0 0 0 2px rgba(127,227,136,0.35); } to { box-shadow: 0 8px 24px rgba(0,0,0,0.35), 0 0 18px 4px rgba(127,227,136,0.55); } }
#stationCard.inzone #stBar { animation: hudBarPulse 0.9s ease-in-out infinite alternate; }
@keyframes hudBarPulse { from { filter: brightness(1); } to { filter: brightness(1.45) drop-shadow(0 0 5px rgba(127,227,136,0.9)); } }
#stationCard.inzone .meta { color: #c2f7cb; animation: hudMetaPulse 0.9s ease-in-out infinite alternate; }
@keyframes hudMetaPulse { from { opacity: 0.8; } to { opacity: 1; } }
.verb, .iconbtn, .bigbtn, .leverEnd { transition: transform 0.08s ease, box-shadow 0.15s ease, background 0.15s ease, border-color 0.15s ease; }
.verb:active, .iconbtn:active, .bigbtn:active, .leverEnd:active { transform: scale(0.92) translateY(2px); }
#btnHorn.active { box-shadow: 0 0 0 3px rgba(255,180,107,0.55), 0 0 20px rgba(255,180,107,0.65), 0 8px 20px rgba(0,0,0,0.35); }
#btnEmergency { border-color: rgba(255,90,80,0.75); background: linear-gradient(180deg, rgba(150,30,24,0.85), rgba(96,16,12,0.85)); color: #ffd9d4; }
#btnEmergency.active { box-shadow: 0 0 0 3px rgba(255,60,50,0.7), 0 0 22px rgba(255,60,50,0.8), 0 8px 20px rgba(0,0,0,0.35); animation: hudEmergPulse 0.7s ease-in-out infinite alternate; }
@keyframes hudEmergPulse { from { filter: brightness(1); } to { filter: brightness(1.5); } }
#btnLights.active, #btnDoors.active { box-shadow: 0 0 0 3px rgba(127,227,136,0.5), 0 0 20px rgba(127,227,136,0.6), 0 8px 20px rgba(0,0,0,0.35); }
#btnDoors.needed { animation: hudNeededPulse 0.8s ease-in-out infinite alternate; }
@keyframes hudNeededPulse { from { box-shadow: 0 0 0 0 rgba(255,209,102,0.5); } to { box-shadow: 0 0 0 6px rgba(255,209,102,0.12); } }
#routePanel { position: absolute; bottom: 122px; left: 50%; transform: translateX(-50%); z-index: 17; text-align: center; padding: 10px 14px; }
#routePanel .routeTitle { font-weight: 900; font-size: 13px; letter-spacing: 0.6px; margin-bottom: 8px; }
#routePanel .routeBtns { display: flex; gap: 10px; }
.routeBtn { padding: 12px 18px; font-size: 16px; border-radius: 14px; }
.routeBtn.selected { box-shadow: 0 0 0 3px #ffd166, 0 8px 20px rgba(0,0,0,0.4); }
.routeBtn:disabled { opacity: 0.55; }
#jobPanel { position: absolute; bottom: 196px; left: 50%; transform: translateX(-50%); z-index: 18; text-align: center; padding: 10px 14px; max-width: 94vw; }
#jobPanel .jobText { font-weight: 900; font-size: 16px; margin-bottom: 8px; }
#jobPanel .jobBtns { display: flex; gap: 10px; justify-content: center; }
#minimap { position: absolute; left: 12px; top: 88px; z-index: 16; padding: 8px 10px 6px; width: 174px; pointer-events: none; }
#minimap .mapTitle { font-size: 11px; font-weight: 900; letter-spacing: 1.5px; color: #ffd166; text-align: center; margin-bottom: 4px; }
#mapSvg { width: 100%; height: auto; display: block; }
#mapSvg .mapLabel { fill: #eaf2fa; font-size: 7px; font-weight: 800; stroke: rgba(8,14,22,0.85); stroke-width: 2.2; paint-order: stroke; }
#junctionBanner { position: absolute; top: 174px; left: 50%; transform: translateX(-50%); z-index: 26; padding: 10px 20px; font-size: 17px; font-weight: 900; color: #ffe1a8; border-color: rgba(255,176,58,0.65); background: rgba(58,38,8,0.85); display: none; max-width: 92vw; text-align: center; pointer-events: none; }
#junctionBanner.show { display: block; }
#speedo.overspeed #speedNum { color: #ff6b5e; text-shadow: 0 0 12px rgba(255,60,40,0.85), 0 2px 6px rgba(0,0,0,0.6); }
#speedo.overspeed #speedUnit { color: #ffb0a6; }
#speedLimit { display: none; margin-top: 2px; font-size: 13px; font-weight: 900; letter-spacing: 1px; color: #ff8a7a; text-shadow: 0 1px 4px rgba(0,0,0,0.65); }
#speedo.overspeed #speedLimit { display: block; }
@media (max-width: 640px) { #minimap { width: 128px; top: 76px; left: 8px; } #junctionBanner { top: 158px; font-size: 14px; } }
#btnReverse.active { box-shadow: 0 0 0 3px rgba(255,176,58,0.7), 0 0 20px rgba(255,176,58,0.6), 0 8px 20px rgba(0,0,0,0.35); background: rgba(120,70,10,0.85); }
#liveryPanel { position: absolute; top: 168px; left: 50%; transform: translateX(-50%); z-index: 17; text-align: center; padding: 10px 14px; max-width: 94vw; }
#liveryPanel .liveryTitle { font-weight: 900; font-size: 13px; letter-spacing: 0.6px; margin-bottom: 8px; }
#liveryPanel .liveryBtns { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.liveryBtn { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 92px; min-height: 52px; padding: 8px 10px; font-size: 14px; font-weight: 900; border-radius: 14px; background: rgba(255,255,255,0.10); border: 2px solid rgba(255,255,255,0.22); color: #fff; }
.liveryBtn.selected { box-shadow: 0 0 0 3px #ffd166, 0 8px 20px rgba(0,0,0,0.4); border-color: #ffd166; }
.liveryBtn .liveryChip { display: block; width: 34px; height: 18px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.55); }
.liveryBtn .liveryKey { font-size: 11px; font-weight: 800; color: #9fd8ff; }
@media (max-width: 640px) { #liveryPanel { top: 150px; } .liveryBtn { min-width: 76px; font-size: 12px; } }
#coach.show { animation: hudCoachIn 0.32s cubic-bezier(0.2, 1.2, 0.4, 1) both; }
@keyframes hudCoachIn { from { opacity: 0; transform: translate(-50%, -12px) scale(0.94); } to { opacity: 1; transform: translate(-50%, 0) scale(1); } }
#winScreen.show .card { animation: hudWinPop 0.5s cubic-bezier(0.2, 1.35, 0.4, 1) both; }
@keyframes hudWinPop { from { opacity: 0; transform: scale(0.82) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
.winStarCount { display: inline-block; color: #ffd166; font-weight: 900; }
.winPaxCount { display: inline-block; color: #9fd8ff; font-weight: 900; }
.lever .centerNotch { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 34px; height: 5px; border-radius: 3px; background: #ffd166; box-shadow: 0 0 8px rgba(255,209,102,0.85), 0 0 0 2px rgba(10,16,24,0.35); pointer-events: none; }
.lever .centerNotch::before, .lever .centerNotch::after { content: ""; position: absolute; top: 50%; width: 8px; height: 8px; border-radius: 50%; background: #ffd166; transform: translateY(-50%); }
.lever .centerNotch::before { left: -12px; }
.lever .centerNotch::after { right: -12px; }
#powerWrap .leverEnd { min-width: 92px; letter-spacing: 0.6px; }
#powerWrap .leverUp { border-color: #7fe388; color: #c8f7cf; background: rgba(28,110,52,0.55); }
#powerWrap .leverDown { border-color: #ff9a8a; color: #ffd2c9; background: rgba(158,43,37,0.5); }
@media (prefers-reduced-motion: reduce) { #stationCard.inzone, #stationCard.inzone #stBar, #stationCard.inzone .meta, #btnDoors.needed, #coach.show, #winScreen.show .card { animation: none !important; } }
`;
    document.head.appendChild(style);
  }

  private build(): void {
    const root = document.body;
    this.injectPolishStyles();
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
        <line class="speedTick" x1="40" y1="155" x2="12" y2="155"/>
        <line class="speedTickMinor" x1="41" y1="110" x2="28" y2="104"/>
        <line class="speedTick" x1="72" y1="77" x2="52" y2="57"/>
        <line class="speedTickMinor" x1="105" y1="46" x2="100" y2="33"/>
        <line class="speedTick" x1="150" y1="45" x2="150" y2="17"/>
        <line class="speedTickMinor" x1="195" y1="46" x2="200" y2="33"/>
        <line class="speedTick" x1="228" y1="77" x2="248" y2="57"/>
        <line class="speedTickMinor" x1="259" y1="110" x2="272" y2="104"/>
        <line class="speedTick" x1="260" y1="155" x2="288" y2="155"/>
        <text class="speedTickLabel" x="88" y="93" text-anchor="middle">25</text>
        <text class="speedTickLabel" x="150" y="67" text-anchor="middle">50</text>
        <text class="speedTickLabel" x="212" y="93" text-anchor="middle">75</text>
        <text x="34" y="148" fill="#fff" font-size="15" font-weight="800">slow</text>
        <text x="232" y="148" fill="#fff" font-size="15" font-weight="800">fast</text>
      </svg>
      <div id="speedNum">0</div><div id="speedUnit">km/h</div><div id="speedLimit">LIMIT</div>`;
    this.speedArc = speedo.querySelector("#speedArc")!;
    this.speedNum = speedo.querySelector("#speedNum")!;
    this.speedoEl = speedo;
    this.limitEl = speedo.querySelector("#speedLimit")!;
    this.gameHud.appendChild(speedo);

    this.gameHud.appendChild(this.leverWrap("powerWrap", "", "", "power", "▲ POWER", "▼ BRAKE"));

    const verbs = el("div", "verblabels");
    this.hornBtn = el("button", "verb", `<span class="glyph">♪</span><span>HORN</span>`) as HTMLButtonElement;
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
    this.gameHud.appendChild(verbs);

    this.routePanel = el("div", "panel");
    this.routePanel.id = "routePanel";
    this.routePanel.innerHTML = `<div class="routeTitle" id="routeTitle">Junction</div><div class="routeBtns"><button class="bigbtn routeBtn" id="btnRouteDiverge">◀</button><button class="bigbtn routeBtn" id="btnRouteThrough">▶</button></div>`;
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
    this.jobPanel.innerHTML = `<div class="jobText" id="jobText"></div><div class="jobBtns"><button class="bigbtn routeBtn" id="btnJobYes">Accept</button><button class="bigbtn routeBtn" id="btnJobNo">Not now</button></div>`;
    this.jobPanel.style.display = "none";
    this.jobText = this.jobPanel.querySelector("#jobText")!;
    this.jobPanel.querySelector("#btnJobYes")!.addEventListener("click", () => this.cb.onJob(true));
    this.jobPanel.querySelector("#btnJobNo")!.addEventListener("click", () => this.cb.onJob(false));
    this.gameHud.appendChild(this.jobPanel);

    this.minimapEl = el("div", "panel");
    this.minimapEl.id = "minimap";
    this.minimapEl.innerHTML = `<div class="mapTitle">ROUTE MAP</div><svg id="mapSvg" viewBox="0 0 200 124" preserveAspectRatio="xMidYMid meet" aria-label="Route minimap"></svg>`;
    this.mapSvg = this.minimapEl.querySelector("#mapSvg")! as unknown as SVGSVGElement;
    this.gameHud.appendChild(this.minimapEl);

    this.bannerEl = el("div", "panel");
    this.bannerEl.id = "junctionBanner";
    this.gameHud.appendChild(this.bannerEl);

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
        <div class="keys">
          <b>↑</b> push lever up — faster &nbsp; <b>↓</b> push lever back — brake<br/>
          <b>Space</b> hold to sound the horn<br/>
          <b>L</b> lights &nbsp; <b>Shift</b> emergency brake &nbsp; <b>Enter</b>/<b>D</b> doors at stations<br/>
          <b>C</b> camera &nbsp; <b>W</b> rain on/off &nbsp; <b>M</b> sound<br/>
          <b>R</b> back to last station &nbsp; <b>P</b>/<b>Esc</b> resume
        </div>
        <p class="credit" id="pauseLivery">Livery: Classic Teal</p>
        <p class="credit" id="pauseCore">Simulation core: starting…</p>
        <div>
          <button class="bigbtn" id="resumeBtn">▶ Keep driving</button>
          <button class="bigbtn alt" id="restartBtn">Restart ride</button>
        </div>
      </div>`;
    this.pauseLiveryEl = this.pauseEl.querySelector("#pauseLivery");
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
  setEmergency(on: boolean): void { this.emergBtn?.classList.toggle("active", on); }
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
    this.jobPanel.style.display = text ? "" : "none";
    if (text) this.jobText.textContent = text;
  }

  setRoutePanel(state: RoutePanelState): void {
    const key = [state.visible ? 1 : 0, state.title, state.divergeLabel, state.throughLabel, state.selected, state.disabled ? 1 : 0, state.switchId].join("|");
    if (key === this.routeCache) return;
    this.routeCache = key;
    this.routeSwitchId = state.switchId;
    this.routePanel.style.display = state.visible ? "" : "none";
    if (!state.visible) return;
    this.routeTitle.textContent = state.title;
    this.btnRouteDiverge.textContent = `◀ ${state.divergeLabel}`;
    this.btnRouteThrough.textContent = `${state.throughLabel} ▶`;
    this.btnRouteDiverge.classList.toggle("selected", state.selected === "diverge");
    this.btnRouteThrough.classList.toggle("selected", state.selected === "through");
    this.btnRouteDiverge.disabled = state.disabled;
    this.btnRouteThrough.disabled = state.disabled;
    if (state.switchId >= 0) this.setJunctionSelected(state.switchId, state.selected);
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
    const vh = Math.round(Math.min(190, Math.max(70, vw * ((maxZ - minZ) / Math.max(1, maxX - minX)))));
    this.mapBounds = { minX, maxX, minZ, maxZ, vw, vh };
    const svg = this.mapSvg;
    svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
    const NS = "http://www.w3.org/2000/svg";
    const edgesG = document.createElementNS(NS, "g");
    for (const e of data.edges) {
      const pl = document.createElementNS(NS, "polyline");
      const pts: string[] = [];
      for (const [x, z] of e.points) {
        const px = ((x - minX) / (maxX - minX)) * vw;
        const py = ((maxZ - z) / (maxZ - minZ)) * vh;
        pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
      }
      pl.setAttribute("points", pts.join(" "));
      pl.setAttribute("fill", "none");
      pl.setAttribute("stroke-linejoin", "round");
      pl.setAttribute("stroke-linecap", "round");
      if (e.kind === "branch") {
        pl.setAttribute("stroke", "#ffb03a"); pl.setAttribute("stroke-width", "2.4");
      } else if (e.kind === "spur") {
        pl.setAttribute("stroke", "#9fd8ff"); pl.setAttribute("stroke-width", "1.8"); pl.setAttribute("stroke-dasharray", "4 3");
      } else {
        pl.setAttribute("stroke", "#dfe9f2"); pl.setAttribute("stroke-width", "2.2");
      }
      edgesG.appendChild(pl);
    }
    svg.appendChild(edgesG);
    for (const j of data.junctions) {
      const c = document.createElementNS(NS, "circle");
      const px = ((j.x - minX) / (maxX - minX)) * vw;
      const py = ((maxZ - j.z) / (maxZ - minZ)) * vh;
      c.setAttribute("cx", px.toFixed(1)); c.setAttribute("cy", py.toFixed(1)); c.setAttribute("r", "4.2");
      c.setAttribute("stroke", "#0b1620"); c.setAttribute("stroke-width", "1.4");
      c.setAttribute("fill", j.selected === "through" ? "#7fe388" : "#ffb03a");
      c.id = `mapJunction-${j.switchId}`;
      svg.appendChild(c);
      this.mapJunctionEls.set(j.switchId, c as unknown as SVGCircleElement);
    }
    for (const s of data.stations) {
      const px = ((s.x - minX) / (maxX - minX)) * vw;
      const py = ((maxZ - s.z) / (maxZ - minZ)) * vh;
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", px.toFixed(1)); c.setAttribute("cy", py.toFixed(1)); c.setAttribute("r", "3.4");
      if (s.timetable) {
        c.setAttribute("fill", s.color); c.setAttribute("stroke", "#ffffff"); c.setAttribute("stroke-width", "1.1");
      } else {
        c.setAttribute("fill", "rgba(16,24,34,0.92)"); c.setAttribute("stroke", s.color); c.setAttribute("stroke-width", "1.8");
      }
      svg.appendChild(c);
      const t = document.createElementNS(NS, "text");
      // Freeroam (Eastfield) label sits below-left of its dot, clear
      // of the Hillcrest label cluster at the top of the loop.
      if (s.timetable) {
        t.setAttribute("x", (px + 5).toFixed(1)); t.setAttribute("y", (py - 4).toFixed(1));
      } else {
        t.setAttribute("x", (px - 5).toFixed(1)); t.setAttribute("y", (py + 11).toFixed(1));
        t.setAttribute("text-anchor", "end");
      }
      t.setAttribute("class", "mapLabel");
      t.textContent = s.short;
      svg.appendChild(t);
    }
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", "0"); dot.setAttribute("cy", "0"); dot.setAttribute("r", "4");
    dot.setAttribute("fill", "#ff5347"); dot.setAttribute("stroke", "#ffffff"); dot.setAttribute("stroke-width", "1.6");
    dot.id = "mapDot";
    svg.appendChild(dot);
    this.mapDotEl = dot as unknown as SVGCircleElement;
  }

  setJunctionSelected(switchId: number, arm: "through" | "diverge"): void {
    const c = this.mapJunctionEls.get(switchId);
    if (c) c.setAttribute("fill", arm === "through" ? "#7fe388" : "#ffb03a");
  }

  // World XZ -> normalized minimap coords (0..1 across the viewBox).
  projectToMap(x: number, z: number, out: MapPoint): MapPoint {
    const b = this.mapBounds;
    if (!b) { out.nx = 0.5; out.ny = 0.5; return out; }
    out.nx = (x - b.minX) / (b.maxX - b.minX);
    out.ny = (b.maxZ - z) / (b.maxZ - b.minZ);
    return out;
  }

  setMapDot(nx: number, ny: number): void {
    if (!this.mapDotEl || !this.mapBounds) return;
    this.mapDotEl.setAttribute("cx", (nx * this.mapBounds.vw).toFixed(1));
    this.mapDotEl.setAttribute("cy", (ny * this.mapBounds.vh).toFixed(1));
  }

  setJunctionBanner(text: string | null): void {
    if (text === this.bannerCache) return;
    this.bannerCache = text;
    if (text) {
      this.bannerEl.textContent = text;
      this.bannerEl.classList.add("show");
    } else {
      this.bannerEl.classList.remove("show");
    }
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
    if (!text) {
      this.coachEl.classList.remove("show");
      this.coachEl.innerHTML = "";
    } else {
      this.coachEl.classList.remove("show");
      this.coachEl.innerHTML = `<span class="dot"></span><span>${text}</span>`;
      void this.coachEl.offsetWidth;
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

function THREEClamp(v: number): number {
  return Math.min(1, Math.max(0, v));
}
