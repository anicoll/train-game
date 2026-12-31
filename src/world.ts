import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { Sky } from "three/addons/objects/Sky.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pbrMaterial, pbrSet } from "./pbr";
import { fuse } from "./fuse";

function mergeGeoParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(parts)!;
}
import { route, MOUNTAIN_LAKE } from "./track";
import { groundAt, hideFar } from "./scenery";
import type { Anchor, StationDef, TrainLoc, TunnelSpan } from "./track";
import { mulberry32, signTexture, glowTexture, speedSignTexture, waterfallTexture } from "./textures";

function std(color: number, rough = 0.8, metal = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

const smooth = (a: number, b: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Perf gate (Phase 3a fix, generalised 3b/3c): branch furniture
// (city + seaside + mountain chunks/piers/signs/switches) only
// draws within its gate radius of the train (track ahead of the
// cab always inside). City/seaside/mountain track content uses
// 250 m (waterfall group too); the pier-head deck and
// lighthouse use 450 m (like station rigs); the water/sand
// planes and lake disc use 900 m (few tris each, horizon
// scenery); the tunnel-2 complex gates at 300 m (see
// buildTunnelSpan).
const BRANCH_GATE_M = 250;

// Shared build-time scratch (builders run sequentially).
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();

// Postcards (Phase 3f): five landmarks, mask bits 0..4 in order,
// as [name, collect anchor, signed lateral offset along sideAt].
// Station cards sit 2.4 m to the platform side at 2.4 m height,
// Pier Head's card floats at the pier deck end (35 m out over the
// water, deck local +X), and the Waterfall card sits on the
// lake-viaduct section (mountainLakeS, the track point nearest the
// lake centre) on the falls side (positive lateral there faces
// the falls on the south shore at (130,-522)).
export const POSTCARDS: Array<[string, Anchor, number]> = [
  ["City Central", route.stations[2].at, -2.4],
  ["Pier Head", route.stations[6].at, -35],
  ["Waterfall", { edge: route.mountainEdge, s: route.mountainLakeS }, 2.4],
  ["Eastfield", route.stations[5].at, 2.4],
  ["Falls Halt", route.stations[7].at, -2.4],
];

// Time of day (Phase 3g, #35): preset rows are
// [sunCol, sunI, sunWet, hemiSky, hemiGnd, hemiI, hemiWet, fogCol, fogD,
// fogWet, zenith, horizon, groundGlow, phiDeg, thetaDeg, exposure, env, lampMul].
// Row 0 is the daylight rig (buildSky reads this row; main rain
// lerps from todSunI/todHemiI snapshots taken from it).
type TodP = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
const TODP: TodP[] = [
  [0xfff0d2, 3.4, 1.15, 0xcfe0f2, 0x86a353, 0.6, 0.22, 0xc9e0ef, 0.0006, 0.0019, 0x2f7bd6, 0xcfe7f7, 0xa9b98a, 43, -128, 0.95, 0.7, 1],
  [0xffb066, 2.5, 0.9, 0xf2c9a0, 0x8a7a52, 0.28, 0.16, 0xe8c9a8, 0.00085, 0.0021, 0x5a6fae, 0xf7c489, 0xb98a5e, 76, -112, 0.8, 0.48, 1.6],
  [0x8fb0e8, 0.45, 0.2, 0x5a76b8, 0x2c3a34, 0.38, 0.24, 0x1c2a44, 0.0011, 0.0024, 0x050d22, 0x1b2c4c, 0x1c2a30, 58, -70, 1.05, 0.16, 3],
];


interface PassengerAnim {
  fig: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  mode: "board" | "alight";
  active: boolean;
}

interface StationRig {
  at: Anchor;
  group: THREE.Group;
  ring: THREE.Mesh;
  waiting: THREE.Group[];
  anims: PassengerAnim[];
  sigRed: THREE.MeshStandardMaterial;
  sigGreen: THREE.MeshStandardMaterial;
}

interface SwitchRig {
  swId: number;
  blade: THREE.Mesh;
  lamp: THREE.Mesh;
  lastSel: string;
}

function profileStrip(
  offsets: Array<[number, number]>,
  yBase: number,
  s0: number,
  s1: number,
  steps: number,
  uvLen = 10,
  edgeId = -1,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const sd = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const s = s0 + (i / steps) * (s1 - s0);
    const l: TrainLoc = edgeId >= 0 ? { edge: edgeId, s, dir: 1 } : route.locAtS(s);
    route.posAtEdgeS(l.edge, l.s, p);
    route.sideAt(l, sd);
    for (const [off, dy] of offsets) {
      pos.push(p.x + sd.x * off, p.y + yBase + dy, p.z + sd.z * off);
      uv.push(s / uvLen, off / uvLen);
    }
    if (i < steps) {
      const a = i * offsets.length;
      const b = a + offsets.length;
      for (let j = 0; j < offsets.length - 1; j++) {
        idx.push(a + j, b + j, a + j + 1, b + j, b + j + 1, a + j + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class World {
  group = new THREE.Group();
  sun!: THREE.DirectionalLight;
  sunDir = new THREE.Vector3(-0.45, 0.62, -0.35).normalize();
  rainSky = { value: 0 };
  hemi!: THREE.HemisphereLight;
  tunnelDark = 0;
  wetMaterials: THREE.MeshStandardMaterial[] = [];
  private stations: StationRig[] = [];
  private rnd = mulberry32(99);
  private time = 0;
  passengersAnimating = false;
  onBoard: (() => void) | null = null; // a passenger has stepped aboard
  private confetti!: THREE.InstancedMesh;
  private confettiBits: Array<{ p: THREE.Vector3; v: THREE.Vector3; spin: number }> = [];
  private confettiT = Infinity;
  private sleepers: THREE.Mesh[] = []; // and rails
  private tunnelGroup = new THREE.Group();
  private _tp = new THREE.Vector3();
  // NaN x/z: first-frame motion delta is NaN, which compares false.
  private _prevTp = new THREE.Vector3(NaN, 0, NaN);
  private _snap = new THREE.Vector3();
  private _sd = new THREE.Vector3();
  private _doorLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
  private _flipLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
  private switchRigs: SwitchRig[] = [];
  // Branch track chunks, signs, switch rigs, piers, water/sand,
  // pier deck and lighthouse distance-gated in update() (like
  // station rigs): the NE and west branches are in the start
  // cab's forward frustum, and ungated branch content breaches
  // the perf budgets at the start/Oakham/J-East viewpoints.
  private branchGate: Array<{ o: THREE.Object3D; x: number; z: number; r: number }> = [];
  private cards: THREE.Mesh[] = [];
  private pierMesh: THREE.InstancedMesh | null = null;
  private pierPos: Array<{ x: number; z: number }> = [];
  private waterMat: THREE.MeshStandardMaterial | null = null;
  // Tunnel-2 exit portal s (edge-local on the mountain edge):
  // the lake corridor special in groundAt starts just before it.
  private mtnS1l = route.tunnels.find((t) => t.edge === route.mountainEdge)?.s1l ?? Infinity;
  private getWaterMat(): THREE.MeshStandardMaterial {
    if (!this.waterMat) {
      this.waterMat = new THREE.MeshStandardMaterial({ color: 0x2f7fb8, roughness: 0.32, metalness: 0.0 });
      this.wetMaterials.push(this.waterMat);
    }
    return this.waterMat;
  }
  private lampGreenMat = new THREE.MeshStandardMaterial({ color: 0x0b3316, emissive: 0x2aff66, emissiveIntensity: 2.2, roughness: 0.4 });
  private lampAmberMat = new THREE.MeshStandardMaterial({ color: 0x332200, emissive: 0xffb03a, emissiveIntensity: 2.2, roughness: 0.4 });
  private todLamps: Array<[THREE.MeshStandardMaterial, number]> = [];
  private domeU: Record<string, THREE.IUniform> | null = null;
  todLamp = 1;
  todSunI = 3.4; todSunWet = 1.15; todHemiI = 0.6; todHemiWet = 0.22;
  todFogD = 0.0006; todFogWet = 0.0019; todEnv = 0.7;
  private todT = 1;
  private _todFrom: TodP = TODP[0];
  private _todTo: TodP = TODP[0];
  private _ta = new THREE.Color();
  private _tb = new THREE.Color();

  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.todLamps.push([this.lampGreenMat, 2.2], [this.lampAmberMat, 2.2]);
  }

  // Chunked build: yields between major steps so the title HUD paints and
  // weak browsers keep making progress instead of blocking on one task.
  async build(yieldFrame: () => Promise<void>): Promise<void> {
    this.buildSky(this.scene, this.renderer);
    await yieldFrame();
    this.buildTerrain();
    await yieldFrame();
    this.buildTrack();
    await yieldFrame();
    for (const st of route.stations) {
      this.buildStationLoc(st);
      await yieldFrame();
    }
    this.buildTunnel();
  }

  private buildSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const t0 = TODP[0];
    const phi = THREE.MathUtils.degToRad(t0[13]);
    const theta = THREE.MathUtils.degToRad(t0[14]);
    this.sunDir.setFromSphericalCoords(1, phi, theta).normalize();
    const makeSky = (scale: number): Sky => {
      const sky = new Sky();
      sky.scale.setScalar(scale);
      const u = sky.material.uniforms;
      u.turbidity.value = 2.0;
      u.rayleigh.value = 2.6;
      u.mieCoefficient.value = 0.0011;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.copy(this.sunDir);
      return sky;
    };
    // Visible sky: controlled photographic gradient (the physical Sky washed
    // to near-white at our sun elevation under ACES). The Sky addon below is
    // used only to bake the PMREM environment, which drives PBR reflections.
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(3400, 32, 18),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: {
          uRain: this.rainSky,
          sunDir: { value: this.sunDir },
          zenith: { value: new THREE.Color(t0[10]) },
          horizon: { value: new THREE.Color(t0[11]) },
          groundGlow: { value: new THREE.Color(t0[12]) },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `
          varying vec3 vDir; uniform vec3 sunDir; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 groundGlow; uniform float uRain;
          void main(){
            float h = clamp(vDir.y, -1.0, 1.0);
            vec3 zen = mix(zenith, vec3(0.107, 0.147, 0.196), uRain);
            vec3 hor = mix(horizon, vec3(0.342, 0.420, 0.491), uRain);
            vec3 col = h > 0.0 ? mix(hor, zen, pow(h, 0.62)) : mix(hor, groundGlow, clamp(-h*3.0,0.0,1.0));
            float d = max(dot(vDir, sunDir), 0.0);
            float sunAmt = 1.0 - uRain * 0.88;
            col += vec3(1.0, 0.95, 0.82) * pow(d, 900.0) * 4.0 * sunAmt;
            col += vec3(1.0, 0.92, 0.72) * pow(d, 24.0) * 0.36 * sunAmt;
            col += vec3(0.9, 0.88, 0.75) * pow(d, 3.0) * 0.08 * sunAmt;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    scene.add(dome);
    this.domeU = (dome.material as THREE.ShaderMaterial).uniforms;
    const envScene = new THREE.Scene();
    envScene.add(makeSky(50));
    const groundDisc = new THREE.Mesh(
      new THREE.CircleGeometry(45, 24),
      new THREE.MeshBasicMaterial({ color: 0x7f9c4f }),
    );
    groundDisc.rotation.x = -Math.PI / 2;
    groundDisc.position.y = -3;
    envScene.add(groundDisc);
    const gen = new THREE.PMREMGenerator(renderer);
    scene.environment = gen.fromScene(envScene, 0.04).texture;
    scene.environmentIntensity = t0[16];
    gen.dispose();
    renderer.toneMappingExposure = t0[15];
    scene.fog = new THREE.FogExp2(t0[7], t0[8]);
    this.hemi = new THREE.HemisphereLight(t0[3], t0[4], t0[5]);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(t0[0], t0[1]);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -65; sc.right = 65; sc.top = 65; sc.bottom = -65;
    sc.near = 100; sc.far = 460;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.15;
    this.sun.position.copy(this.sunDir.clone().multiplyScalar(260));
    this.sun.position.y = Math.max(this.sun.position.y, 60);
    scene.add(this.sun, this.sun.target);
  }

  private buildTerrain(): void {
    const size = 1750;
    const seg = 150;
    const tiles = 5;
    const tileSeg = seg / tiles;
    const tileSize = size / tiles;
    const geos: THREE.BufferGeometry[] = [];
    for (let tile = 0; tile < tiles * tiles; tile++) {
    const tx = (tile / tiles) | 0;
    const tz = tile % tiles;
    const geo = new THREE.PlaneGeometry(tileSize, tileSize, tileSeg, tileSeg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(-size / 2 + tileSize / 2 + tx * tileSize, 0, -size / 2 + tileSize / 2 + tz * tileSize);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const hash = (x: number, z: number) => {
      const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const cA = new THREE.Color(0xffffff);
    const cB = new THREE.Color(0xb9a06a);
    const cC = new THREE.Color(0x8fae62);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const gb = groundAt(x, z);
      pos.setY(i, gb.y);
      const fieldN = Math.sin(x * 0.004 + z * 0.003 + 1.3) + Math.sin(x * 0.0013 - z * 0.005 + 4.0);
      tmp.copy(cA);
      if (gb.d > 45) {
        if (fieldN > 1.05) tmp.lerp(cB, Math.min(0.7, (fieldN - 1.05) * 0.9));
        else if (fieldN < -1.15) tmp.lerp(cC, Math.min(0.55, (-fieldN - 1.15) * 0.7));
      }
      const jitter = 0.94 + hash(x * 0.7, z * 0.7) * 0.1;
      colors[i * 3] = tmp.r * jitter;
      colors[i * 3 + 1] = tmp.g * jitter;
      colors[i * 3 + 2] = tmp.b * jitter;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geos.push(geo);
    }
    // Average normals at shared tile edges so the tiling is invisible.
    const acc = new Map<string, [number, number, number]>();
    for (const g of geos) {
      const p = g.attributes.position as THREE.BufferAttribute;
      const n = g.attributes.normal as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const key = `${p.getX(i).toFixed(1)}|${p.getZ(i).toFixed(1)}`;
        const a = acc.get(key) ?? [0, 0, 0];
        a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i);
        acc.set(key, a);
      }
    }
    for (const g of geos) {
      const p = g.attributes.position as THREE.BufferAttribute;
      const n = g.attributes.normal as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const a = acc.get(`${p.getX(i).toFixed(1)}|${p.getZ(i).toFixed(1)}`)!;
        const l = Math.hypot(a[0], a[1], a[2]) || 1;
        n.setXYZ(i, a[0] / l, a[1] / l, a[2] / l);
      }
      n.needsUpdate = true;
    }
    const dirtTex = pbrSet("dirt", 1, 1, false).map;
    const groundMat = pbrMaterial("grass_ground", { rx: 220, ry: 220, rough: 0.96, color: 0xb5d18f });
    groundMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDirtMap = { value: dirtTex };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWp;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWp;\nuniform sampler2D uDirtMap;")
        .replace("#include <map_fragment>", `#include <map_fragment>
          float slopeT = smoothstep(0.84, 0.62, normalize(vNormal).y);
          float nBig = sin(vWp.x * 0.004 + sin(vWp.z * 0.003) * 2.0) * 0.5 + 0.5;
          vec4 dirtCol = texture2D(uDirtMap, vWp.xz * 0.14);
          float dirtAmt = clamp(slopeT * 0.8 + smoothstep(0.84, 0.97, nBig) * 0.3, 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, dirtCol.rgb * 1.2, dirtAmt);`);
    };
    if (groundMat.map) groundMat.map.anisotropy = 4;
    this.wetMaterials.push(groundMat);
    for (const g of geos) {
      const ground = new THREE.Mesh(g, groundMat);
      ground.receiveShadow = true;
      this.group.add(ground);
    }
  }

  private buildTrack(): void {
    const L = route.length;
    const chunkLen = 260;
    const nCh = Math.ceil(L / chunkLen);
    const rings = Math.max(2, Math.round(500 / nCh));
    const ballastMat = pbrMaterial("gravel", { rough: 1.0 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0xd6dade, roughness: 0.3, metalness: 1.0 });
    this.wetMaterials.push(railMat);
    const ballastProfile: Array<[number, number]> = [[-2.7, 0], [-1.4, 0.09], [1.4, 0.09], [2.7, 0]];
    const railProfiles: Array<Array<[number, number]>> = [-0.75, 0.75].map((off) => [
      [off - 0.075, 0.28], [off - 0.075, 0.31], [off - 0.02, 0.33], [off - 0.018, 0.39],
      [off - 0.036, 0.412], [off - 0.03, 0.446], [off + 0.03, 0.446], [off + 0.036, 0.412],
      [off + 0.018, 0.39], [off + 0.02, 0.33], [off + 0.075, 0.31], [off + 0.075, 0.28],
    ]);
    for (let c = 0; c < nCh; c++) {
      const s0 = c * chunkLen;
      const s1 = Math.min(L, (c + 1) * chunkLen);
      const ballast = new THREE.Mesh(profileStrip(ballastProfile, 0.08, s0, s1, rings, 3), ballastMat);
      ballast.receiveShadow = true;
      this.group.add(ballast);
      const rails = new THREE.Mesh(
        mergeGeoParts(railProfiles.map((profile) => profileStrip(profile, 0, s0, s1, rings))),
        railMat,
      );
      rails.receiveShadow = true;
      this.group.add(rails);
      this.sleepers.push(rails);
    }
    const sleeperGeo = new THREE.BoxGeometry(2.6, 0.14, 0.25);
    const sleeperMat = pbrMaterial("concrete", { rough: 0.95 });
    const spacing = 0.65;
    const count = Math.floor(route.length / spacing);
    const sCount = 16;
    const buckets: Array<Array<{ m: THREE.Matrix4; c: THREE.Color }>> = Array.from({ length: sCount }, () => []);
    for (let i = 0; i < count; i++) {
      const s = i * spacing;
      const l = route.locAtS(s);
      const p = route.posAtLoc(l);
      const t = route.tanAtCanon(l);
      e.set(0, Math.atan2(t.x, t.z), 0);
      q.setFromEuler(e);
      m4.compose(new THREE.Vector3(p.x, p.y + 0.22, p.z), q, new THREE.Vector3(1, 1, 1));
      const shadeS = 0.72 + ((i * 2654435761) % 100) / 100 * 0.38;
      const b = Math.min(sCount - 1, Math.floor((s / route.length) * sCount));
      buckets[b].push({ m: m4.clone(), c: new THREE.Color(shadeS, shadeS * 0.97, shadeS * 0.92) });
    }
    for (const bucket of buckets) {
      if (!bucket.length) continue;
      const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, bucket.length);
      this.sleepers.push(inst);
      bucket.forEach((it, i) => { inst.setMatrixAt(i, it.m); inst.setColorAt(i, it.c); });
      inst.receiveShadow = true;
      this.group.add(inst);
    }
    // Branch + spur track: chunked at <=120 m per ribbon/sleeper
    // mesh so frustum culling works (start-view tris headroom is
    // tight; unchunked long ribbons would always draw).
    const edgeChunk = 110;
    const locScratch: TrainLoc = { edge: 0, s: 0, dir: 1 };
    const tanScratch = new THREE.Vector3();
    let shadeIdx = count;
    for (const eid of [route.branchEdge, route.cityEdge, route.seasideEdge, route.mountainEdge, route.spurEdge]) {
      const edge = route.edges[eid];
      const nChE = Math.max(1, Math.ceil(edge.length / edgeChunk));
      for (let c = 0; c < nChE; c++) {
        const s0 = c * edgeChunk;
        const s1 = Math.min(edge.length, (c + 1) * edgeChunk);
        const steps = Math.max(4, Math.round((s1 - s0) / 4));
        const ballast = new THREE.Mesh(profileStrip(ballastProfile, 0.08, s0, s1, steps, 3, eid), ballastMat);
        ballast.receiveShadow = true;
        this.group.add(ballast);
        const chunkMeshes: THREE.Mesh[] = [ballast];
        const rails = new THREE.Mesh(
          mergeGeoParts(railProfiles.map((profile) => profileStrip(profile, 0, s0, s1, steps, 10, eid))),
          railMat,
        );
        rails.receiveShadow = true;
        this.group.add(rails);
        chunkMeshes.push(rails);
        if (eid === route.cityEdge || eid === route.seasideEdge || eid === route.mountainEdge) {
          const mid = route.posAtEdgeS(eid, (s0 + s1) / 2, new THREE.Vector3());
          for (const m of chunkMeshes) this.branchGate.push({ o: m, x: mid.x, z: mid.z, r: BRANCH_GATE_M });
        } else this.sleepers.push(rails);
      }
      const eBuckets: Array<Array<{ m: THREE.Matrix4; c: THREE.Color }>> = [];
      const cntE = Math.floor(edge.length / spacing);
      for (let i = 0; i <= cntE; i++) {
        const s = Math.min(edge.length, i * spacing);
        locScratch.edge = eid;
        locScratch.s = s;
        const p = route.posAtEdgeS(eid, s, new THREE.Vector3());
        const t = route.tanAtCanon(locScratch, tanScratch);
        e.set(0, Math.atan2(t.x, t.z), 0);
        q.setFromEuler(e);
        m4.compose(new THREE.Vector3(p.x, p.y + 0.22, p.z), q, new THREE.Vector3(1, 1, 1));
        const shadeS = 0.72 + ((shadeIdx * 2654435761) % 100) / 100 * 0.38;
        shadeIdx++;
        const b = Math.min(eBuckets.length, Math.floor(s / 100));
        while (eBuckets.length <= b) eBuckets.push([]);
        eBuckets[b].push({ m: m4.clone(), c: new THREE.Color(shadeS, shadeS * 0.97, shadeS * 0.92) });
      }
      eBuckets.forEach((bucket, bi) => {
        if (!bucket.length) return;
        const inst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, bucket.length);
        this.sleepers.push(inst);
        bucket.forEach((it, i) => { inst.setMatrixAt(i, it.m); inst.setColorAt(i, it.c); });
        inst.computeBoundingSphere();
        inst.receiveShadow = true;
        this.group.add(inst);
        if (eid === route.cityEdge || eid === route.seasideEdge || eid === route.mountainEdge) {
          const mid = route.posAtEdgeS(eid, Math.min(edge.length, bi * 100 + 50), new THREE.Vector3());
          this.branchGate.push({ o: inst, x: mid.x, z: mid.z, r: BRANCH_GATE_M });
        }
      });
    }
    // City piers (~30 m spacing, cap 24, >2.5 m clear, 7.5 m across
    // so the bent reads from chase/cab angles); seaside causeway
    // piers (~14 m, cap 48, >1.4 m); lake viaduct piers from just
    // past the tunnel-2 exit portal across the lake basin
    // (~30 m, cap 20, >2.5 m over the dipped ground).
    const cityPiers = this.buildPiers(route.cityEdge, 15, route.edges[route.cityEdge].length, 30, 24, 2.5, 7.5, 2.4, false);
    if (cityPiers) {
      this.pierMesh = cityPiers;
      this.pierPos = [];
      for (let i = 0; i < cityPiers.count; i++) {
        cityPiers.getMatrixAt(i, m4);
        this.pierPos.push({ x: m4.elements[12], z: m4.elements[14] });
      }
    }
    this.buildPiers(route.seasideEdge, 10, route.edges[route.seasideEdge].length, 14, 48, 1.4, 5.6, 1.8, true);
    this.buildPiers(route.mountainEdge, this.mtnS1l + 12, route.mountainLakeS + 175, 30, 20, 2.5, 6.5, 2.2, true);
    this.buildSeaside();
    this.buildMountainDressing();
    this.buildSwitchVisuals();
    this.buildSpeedSigns();
    this.buildBufferStop();
    this.buildDepotShed();
    this.buildPostcards();
  }

  // Postcard cards (Phase 3f): one shared thin box geometry and one
  // shared star-badge canvas texture (the speed-sign face) for all
  // five cards, double-sided basic material. Each card gates at
  // 250 m via branchGate like branch furniture, so no card uploads
  // at the start viewpoints; collected cards carry userData.done
  // and stay hidden forever (the gate honours it in update).
  private buildPostcards(): void {
    const geo = new THREE.BoxGeometry(1.6, 1.1, 0.08);
    const mat = new THREE.MeshBasicMaterial({ map: speedSignTexture("★"), side: THREE.DoubleSide });
    for (const [, at, lat] of POSTCARDS) {
      const m = new THREE.Mesh(geo, mat);
      this.trackPointLoc({ edge: at.edge, s: at.s, dir: 1 }, lat, 2.4, m.position);
      this.cards.push(m);
      this.group.add(m);
      this.branchGate.push({ o: m, x: m.position.x, z: m.position.z, r: BRANCH_GATE_M });
    }
  }

  // Hide every card whose bit is set in the mask (startup restore
  // and per-collect refresh; idempotent).
  setCards(mask: number): void {
    this.cards.forEach((c, i) => {
      if (mask >> i & 1) c.userData.done = true, c.visible = false;
    });
  }

  // Viaduct/causeway piers: one instanced box per pier along an
  // edge span, only where the track runs more than minClear above
  // the (corridor-adjusted) ground (scenery.groundAt), so piers
  // sit on the rendered terrain. Gate pushes the instanced mesh into
  // branchGate (city piers gate via pierPos in update instead).
  private buildPiers(eid: number, sStart: number, sEnd: number, step: number, cap: number, minClear: number, w: number, d: number, gate: boolean): THREE.InstancedMesh | null {
    const edge = route.edges[eid];
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = std(0x9aa0a3, 0.95, 0.0);
    const mats: THREE.Matrix4[] = [];
    const loc: TrainLoc = { edge: eid, s: 0, dir: 1 };
    for (let s = sStart; s < Math.min(edge.length, sEnd) && mats.length < cap; s += step) {
      loc.s = s;
      const p = route.posAtEdgeS(eid, s, new THREE.Vector3());
      const gy = groundAt(p.x, p.z).y;
      if (p.y - gy <= minClear) continue;
      const top = p.y - 0.05;
      const bot = gy - 0.6;
      const tan = route.tanAtCanon(loc, new THREE.Vector3());
      e.set(0, Math.atan2(tan.x, tan.z), 0);
      q.setFromEuler(e);
      mats.push(new THREE.Matrix4().compose(
        new THREE.Vector3(p.x, (top + bot) / 2, p.z), q,
        new THREE.Vector3(w, top - bot, d),
      ));
    }
    if (!mats.length) return null;
    const inst = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.computeBoundingSphere();
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.group.add(inst);
    if (gate) {
      const bs = inst.boundingSphere;
      if (bs) this.branchGate.push({
        o: inst, x: bs.center.x, z: bs.center.z, r: BRANCH_GATE_M + bs.radius,
      });
    }
    return inst;
  }

  // Mountain lake + waterfall dressing (Phase 3c): one water
  // disc (r=132, shared seaside water material, gated 900 m) and
  // the waterfall cliff at (130,-522) on the lake's south shore,
  // facing north across the water towards the viaduct: an
  // instanced dodecahedron rock face, a streak-textured fall
  // plane, a foam disc at the base and one mist sprite (existing
  // glow texture). Static; no new lights. The group is gated at
  // 250 m like the branch track content.
  private buildMountainDressing(): void {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(132, 48), this.getWaterMat());
    disc.geometry.rotateX(-Math.PI / 2);
    disc.position.set(MOUNTAIN_LAKE.x, MOUNTAIN_LAKE.waterY, MOUNTAIN_LAKE.z);
    this.group.add(disc);
    this.branchGate.push({ o: disc, x: MOUNTAIN_LAKE.x, z: MOUNTAIN_LAKE.z, r: 900 });

    const wx = 130, wz = -522;
    const wf = new THREE.Group();
    const baseY = groundAt(wx, wz).y;
    wf.position.set(wx, baseY, wz);
    wf.lookAt(130, baseY, -737);
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = std(0x8d9299, 0.95, 0.0);
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 10);
    {
      const rndR = mulberry32(555385);
      for (let i = 0; i < 10; i++) {
        const lx = -11 + (i % 5) * 5.5 + (rndR() - 0.5) * 3;
        const ly = 3 + Math.floor(i / 5) * 13 + rndR() * 5;
        const lz = (rndR() - 0.5) * 4 - 1;
        const sc = 5.5 + rndR() * 4.5;
        e.set(rndR() * 0.7, rndR() * Math.PI * 2, rndR() * 0.7);
        q.setFromEuler(e);
        m4.compose(new THREE.Vector3(lx, ly, lz), q, new THREE.Vector3(sc, sc * (0.9 + rndR() * 0.5), sc));
        rocks.setMatrixAt(i, m4);
      }
    }
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    wf.add(rocks);
    const fall = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 34),
      new THREE.MeshBasicMaterial({ map: waterfallTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    fall.position.set(0, 14, 11);
    wf.add(fall);
    const foam = new THREE.Mesh(
      new THREE.CircleGeometry(7, 24),
      new THREE.MeshStandardMaterial({ color: 0xf4fbff, roughness: 0.6, transparent: true, opacity: 0.85 }),
    );
    foam.geometry.rotateX(-Math.PI / 2);
    foam.position.set(0, MOUNTAIN_LAKE.waterY + 0.12 - baseY, 13);
    wf.add(foam);
    const mist = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xeaf6ff, transparent: true, opacity: 0.35, depthWrite: false,
    }));
    mist.scale.setScalar(17);
    mist.position.set(0, MOUNTAIN_LAKE.waterY + 2.5 - baseY, 14);
    wf.add(mist);
    this.group.add(wf);
    this.branchGate.push({ o: wf, x: wx, z: wz, r: 250 });
  }

  // Seaside shore dressing (Phase 3b): one water plane (x<-600,
  // y=-1.4) and one sand strip plane (y=-0.7, x -760..-560) whose
  // surfaces the sloped terrain pokes through as the shoreline,
  // the Pier Head wooden deck on instanced posts extending 30 m
  // west from the platform over the shore, and the lighthouse at
  // (-745, 215) with an instanced boulder cluster at its base.
  // Shared materials throughout; the lamp is emissive only (no
  // new light). All gated in update() via branchGate.
  private buildSeaside(): void {
    const waterMat = this.getWaterMat();
    const water = new THREE.Mesh(new THREE.PlaneGeometry(275, 1750), waterMat);
    water.geometry.rotateX(-Math.PI / 2);
    water.position.set(-737.5, -1.4, 0);
    water.frustumCulled = false;
    this.group.add(water);
    this.branchGate.push({ o: water, x: -737.5, z: 0, r: 900 });
    const sandMat = std(0xd9c28f, 1.0, 0.0);
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(200, 1750, 25, 100), sandMat);
    sand.geometry.rotateX(-Math.PI / 2);
    sand.position.set(-660, -0.7, 0);
    // Dip the beach under the railway so it never buries the rails.
    const sandPos = sand.geometry.attributes.position;
    for (let i = 0; i < sandPos.count; i++) {
      const t = route.nearestTrack(sandPos.getX(i) - 660, sandPos.getZ(i));
      if (t.d < 24) sandPos.setY(i, Math.min(0, t.y - 0.4));
    }
    sand.frustumCulled = false;
    sand.receiveShadow = true;
    this.group.add(sand);
    this.branchGate.push({ o: sand, x: -660, z: 0, r: 900 });

    // Pier deck at Pier Head: local frame at the station anchor
    // (local +Z = tangent, local +X = -sideAt = platform side for
    // side -1), deck extends local +X (west) 30 m from the
    // platform edge at platform-top height.
    const st = route.stations.find((s) => s.name === "Pier Head")!;
    const anchorLoc: TrainLoc = { edge: st.at.edge, s: st.at.s, dir: 1 };
    const anchorP = route.posAt(anchorLoc, new THREE.Vector3());
    const deckGrp = new THREE.Group();
    deckGrp.position.copy(anchorP);
    deckGrp.quaternion.copy(this.frameQuatLoc(anchorLoc, new THREE.Quaternion()));
    const woodMat = std(0x8a6a48, 0.9, 0.0);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(30, 0.3, 4.6), woodMat);
    deck.position.set(20.3, 0.93, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    deckGrp.add(deck);
    {
      const postGeo = new THREE.CylinderGeometry(0.18, 0.18, 1, 8);
      const postMat = std(0x6b4e33, 0.95, 0.0);
      const postPos: Array<[number, number]> = [];
      for (const px of [8, 14, 20, 26, 32]) for (const pz of [-1.9, 1.9]) postPos.push([px, pz]);
      const posts = new THREE.InstancedMesh(postGeo, postMat, postPos.length);
      const bottomY = -1.6 - anchorP.y;
      const topY = 0.8;
      postPos.forEach(([px, pz], i) => {
        m4.compose(
          new THREE.Vector3(px, (topY + bottomY) / 2, pz),
          new THREE.Quaternion(),
          new THREE.Vector3(1, topY - bottomY, 1),
        );
        posts.setMatrixAt(i, m4);
      });
      posts.castShadow = true;
      deckGrp.add(posts);
    }
    this.group.add(deckGrp);
    this.branchGate.push({ o: deckGrp, x: anchorP.x, z: anchorP.z, r: 450 });

    // Lighthouse at (-745, 215).
    const lh = new THREE.Group();
    const lhBaseY = -1.2;
    lh.position.set(-745, lhBaseY, 215);
    const whiteMat = std(0xf2efe8, 0.7, 0.0);
    const redMat = std(0xc23b2e, 0.7, 0.0);
    const darkMat = std(0x2b2f36, 0.65, 0.4);
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.3, 1.4, 14), darkMat);
    plinth.position.y = 0.7;
    plinth.castShadow = true; plinth.receiveShadow = true;
    lh.add(plinth);
    let ly = 1.4;
    for (let i = 0; i < 4; i++) {
      const rBot = 2.25 - i * 0.22;
      const rTop = rBot - 0.22;
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(rTop, rBot, 3.1, 14),
        i % 2 === 0 ? whiteMat : redMat,
      );
      band.position.y = ly + 1.55;
      band.castShadow = true; band.receiveShadow = true;
      lh.add(band);
      ly += 3.1;
    }
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 1.55, 0.55, 14), darkMat);
    gallery.position.y = ly + 0.28;
    gallery.castShadow = true;
    lh.add(gallery);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(1.78, 0.07, 6, 20), darkMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = ly + 1.25;
    lh.add(rail);
    const lhLampMat = new THREE.MeshStandardMaterial({ color: 0x59471a, emissive: 0xffe9a8, emissiveIntensity: 2.2, roughness: 0.35 });
    this.todLamps.push([lhLampMat, 2.2]);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.58, 14, 12), lhLampMat);
    lamp.position.y = ly + 1.05;
    lh.add(lamp);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.65, 1.3, 14), redMat);
    cap.position.y = ly + 2.15;
    cap.castShadow = true;
    lh.add(cap);
    {
      const rockGeo = new THREE.IcosahedronGeometry(1, 0);
      const rockMat = std(0x8d9299, 0.95, 0.0);
      const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 10);
      const rndR = mulberry32(745115);
      for (let i = 0; i < 10; i++) {
        const a = rndR() * Math.PI * 2;
        const rr = 3.4 + rndR() * 3.6;
        const sc = 0.5 + rndR() * 1.1;
        e.set(rndR() * 0.6, rndR() * Math.PI * 2, rndR() * 0.6);
        q.setFromEuler(e);
        m4.compose(
          new THREE.Vector3(Math.cos(a) * rr, 0.5 * sc, Math.sin(a) * rr), q,
          new THREE.Vector3(sc, sc * (0.6 + rndR() * 0.4), sc),
        );
        rocks.setMatrixAt(i, m4);
      }
      rocks.castShadow = true; rocks.receiveShadow = true;
      lh.add(rocks);
    }
    this.group.add(lh);
    this.branchGate.push({ o: lh, x: -745, z: 215, r: 450 });
  }

  // Points at each switch node: two thin blade boxes rotating
  // +/-0.07 rad by selection, plus a lamp post whose sphere
  // swaps emissive material (green = through, amber = diverge).
  // Shared materials; no new lights.
  private buildSwitchVisuals(): void {
    const steel = std(0x8a9099, 0.4, 0.8);
    const poleMat = std(0x39414a, 0.5, 0.6);
    const bladeGeo = new THREE.BoxGeometry(0.1, 0.05, 1.7);
    const bladeGeoL = bladeGeo.clone(); bladeGeoL.translate(-0.75, 0, 0);
    const bladeGeoR = bladeGeo.clone(); bladeGeoR.translate(0.75, 0, 0);
    const mergedBladeGeo = mergeGeoParts([bladeGeoL, bladeGeoR]);
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 3.4, 8);
    const lampGeo = new THREE.SphereGeometry(0.22, 12, 10);
    const tmpT = new THREE.Vector3();
    for (const sw of route.switches) {
      const inEdge = route.edges[sw.incoming];
      const nodeLoc: TrainLoc = { edge: sw.incoming, s: inEdge.length, dir: 1 };
      const p = route.posAtEdgeS(sw.incoming, inEdge.length, new THREE.Vector3());
      const tan = route.tanAtCanon(nodeLoc, tmpT);
      const g = new THREE.Group();
      g.position.copy(p);
      g.rotation.y = Math.atan2(tan.x, tan.z);
      const blade = new THREE.Mesh(mergedBladeGeo, steel);
      blade.position.set(0, 0.34, 2.2);
      blade.castShadow = true;
      g.add(blade);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(3.4, 1.7, 2.5);
      pole.castShadow = true;
      g.add(pole);
      const lamp = new THREE.Mesh(lampGeo, this.lampGreenMat);
      lamp.position.set(3.4, 3.55, 2.5);
      g.add(lamp);
      this.group.add(g);
      this.switchRigs.push({ swId: sw.id, blade, lamp, lastSel: "" });
      this.branchGate.push({ o: g, x: p.x, z: p.z, r: BRANCH_GATE_M });
    }
    this.syncSwitchVisuals();
  }

  // Branch speed-limit signs (Phase 2b2): '18' on the approach to
  // J-East on the diverge side, '30' just past the rejoin merge on
  // the main line. Board + post per sign (shared geometries and post
  // material; one canvas-texture material per number), each mesh
  // frustum-culled like the switch visuals, so they only draw when
  // in view. Lat offsets are measured along route.sideAt (local +X
  // of the yaw-rotated group is -sideAt, hence the negation). No new
  // lights.
  private buildSpeedSigns(): void {
    const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 2.7, 8);
    const boardGeo = new THREE.PlaneGeometry(1.5, 1.5);
    const postMat = std(0x8a9099, 0.5, 0.7);
    const mkBoardMat = (text: string) => new THREE.MeshStandardMaterial({
      map: speedSignTexture(text), transparent: true, roughness: 0.55, side: THREE.DoubleSide,
    });
    const addSign = (loc: TrainLoc, sideLat: number, mat: THREE.Material) => {
      const p = route.posAtEdgeS(loc.edge, loc.s, new THREE.Vector3());
      const tan = route.tanAtCanon(loc, new THREE.Vector3());
      // Swap sides if another line runs where the sign would stand.
      const sd = route.sideAt(loc, new THREE.Vector3());
      if (route.nearestTrack(p.x + sd.x * sideLat, p.z + sd.z * sideLat).d < 3) sideLat = -sideLat;
      const g = new THREE.Group();
      g.position.copy(p);
      g.rotation.y = Math.atan2(tan.x, tan.z);
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(-sideLat, 1.35, 0);
      post.castShadow = true;
      g.add(post);
      const board = new THREE.Mesh(boardGeo, mat);
      board.position.set(-sideLat, 2.55, -0.05);
      board.rotation.y = Math.PI; // face back toward approaching trains
      g.add(board);
      this.group.add(g);
      this.branchGate.push({ o: g, x: p.x, z: p.z, r: BRANCH_GATE_M });
    };
    const jEast = route.switches.find((sw) => sw.node === route.jEastNode)!;
    const inEdge = route.edges[jEast.incoming];
    const nodeLoc: TrainLoc = { edge: jEast.incoming, s: inEdge.length, dir: 1 };
    const nodeP = route.posAtEdgeS(jEast.incoming, inEdge.length, new THREE.Vector3());
    const branchP = route.posAtEdgeS(route.branchEdge, 12, new THREE.Vector3());
    const sdJ = route.sideAt(nodeLoc, new THREE.Vector3());
    const lat18 = ((branchP.x - nodeP.x) * sdJ.x + (branchP.z - nodeP.z) * sdJ.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: jEast.incoming, s: Math.max(0, inEdge.length - 45), dir: 1 }, lat18, mkBoardMat("18"));
    const mainOut = route.edges.find((e) => e.a === route.rejoinNode && e.kind === "main")!;
    const outLoc: TrainLoc = { edge: mainOut.id, s: 0, dir: 1 };
    const rejoinP = route.posAtEdgeS(mainOut.id, 0, new THREE.Vector3());
    const branchEndP = route.posAtEdgeS(route.branchEdge, route.edges[route.branchEdge].length - 12, new THREE.Vector3());
    const sdR = route.sideAt(outLoc, new THREE.Vector3());
    const lat30 = ((branchEndP.x - rejoinP.x) * sdR.x + (branchEndP.z - rejoinP.z) * sdR.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: mainOut.id, s: 35, dir: 1 }, lat30, mkBoardMat("30"));
    // City branch (Phase 3a): '22' on the approach to J-City on the
    // diverge side, '30' just past the Riverton merge on the main
    // line (city side). J-East 18 / rejoin 30 signs above unchanged.
    const jCity = route.switches.find((sw) => sw.node === route.jCityNode)!;
    const cInEdge = route.edges[jCity.incoming];
    const cNodeLoc: TrainLoc = { edge: jCity.incoming, s: cInEdge.length, dir: 1 };
    const cNodeP = route.posAtEdgeS(jCity.incoming, cInEdge.length, new THREE.Vector3());
    const cityP = route.posAtEdgeS(route.cityEdge, 12, new THREE.Vector3());
    const sdJC = route.sideAt(cNodeLoc, new THREE.Vector3());
    const lat22 = ((cityP.x - cNodeP.x) * sdJC.x + (cityP.z - cNodeP.z) * sdJC.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: jCity.incoming, s: Math.max(0, cInEdge.length - 45), dir: 1 }, lat22, mkBoardMat("22"));
    const rivStation = route.stations.find((st) => st.name === "Riverton")!;
    const rivOut = route.edges[rivStation.at.edge];
    const rivOutLoc: TrainLoc = { edge: rivOut.id, s: 0, dir: 1 };
    const rivP = route.posAtEdgeS(rivOut.id, 0, new THREE.Vector3());
    const cityEdgeLen = route.edges[route.cityEdge].length;
    const cityEndP = route.posAtEdgeS(route.cityEdge, cityEdgeLen - 12, new THREE.Vector3());
    const sdRiv = route.sideAt(rivOutLoc, new THREE.Vector3());
    const lat30Riv = ((cityEndP.x - rivP.x) * sdRiv.x + (cityEndP.z - rivP.z) * sdRiv.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: rivOut.id, s: 35, dir: 1 }, lat30Riv, mkBoardMat("30"));
    // Seaside branch (Phase 3b): '16' on the approach to J-Sea on
    // the diverge side, '30' just past the Sunnybrook merge on
    // the main line (seaside side; no such sign existed there).
    // City 22/30 and Eastfield 18/30 signs above unchanged.
    const jSea = route.switches.find((sw) => sw.node === route.jSeaNode)!;
    const sInEdge = route.edges[jSea.incoming];
    const sNodeLoc: TrainLoc = { edge: jSea.incoming, s: sInEdge.length, dir: 1 };
    const sNodeP = route.posAtEdgeS(jSea.incoming, sInEdge.length, new THREE.Vector3());
    const seaP = route.posAtEdgeS(route.seasideEdge, 12, new THREE.Vector3());
    const sdJSea = route.sideAt(sNodeLoc, new THREE.Vector3());
    const lat16 = ((seaP.x - sNodeP.x) * sdJSea.x + (seaP.z - sNodeP.z) * sdJSea.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: jSea.incoming, s: Math.max(0, sInEdge.length - 45), dir: 1 }, lat16, mkBoardMat("16"));
    const sunOut = route.edges.find((e) => e.a === route.sunnybrookNode && e.kind === "main")!;
    const sunOutLoc: TrainLoc = { edge: sunOut.id, s: 0, dir: 1 };
    const sunP = route.posAtEdgeS(sunOut.id, 0, new THREE.Vector3());
    const seaEdgeLen = route.edges[route.seasideEdge].length;
    const seaEndP = route.posAtEdgeS(route.seasideEdge, seaEdgeLen - 12, new THREE.Vector3());
    const sdSun = route.sideAt(sunOutLoc, new THREE.Vector3());
    const lat30Sea = ((seaEndP.x - sunP.x) * sdSun.x + (seaEndP.z - sunP.z) * sdSun.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: sunOut.id, s: 35, dir: 1 }, lat30Sea, mkBoardMat("30"));
    // Mountain branch (Phase 3c): '18' on the approach to J-Mtn
    // on the diverge side, '30' just past the Oakham merge on
    // the main line (mountain side).
    const jMtn = route.switches.find((sw) => sw.node === route.jMtnNode)!;
    const mInEdge = route.edges[jMtn.incoming];
    const mNodeLoc: TrainLoc = { edge: jMtn.incoming, s: mInEdge.length, dir: 1 };
    const mNodeP = route.posAtEdgeS(jMtn.incoming, mInEdge.length, new THREE.Vector3());
    const mtnP = route.posAtEdgeS(route.mountainEdge, 12, new THREE.Vector3());
    const sdJM = route.sideAt(mNodeLoc, new THREE.Vector3());
    const lat18M = ((mtnP.x - mNodeP.x) * sdJM.x + (mtnP.z - mNodeP.z) * sdJM.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: jMtn.incoming, s: Math.max(0, mInEdge.length - 45), dir: 1 }, lat18M, mkBoardMat("18"));
    const oakStation = route.stations.find((st) => st.name === "Oakham")!;
    const oakOut = route.edges[oakStation.at.edge];
    const oakOutLoc: TrainLoc = { edge: oakOut.id, s: 0, dir: 1 };
    const oakP = route.posAtEdgeS(oakOut.id, 0, new THREE.Vector3());
    const mtnEdgeLen = route.edges[route.mountainEdge].length;
    const mtnEndP = route.posAtEdgeS(route.mountainEdge, mtnEdgeLen - 12, new THREE.Vector3());
    const sdOak = route.sideAt(oakOutLoc, new THREE.Vector3());
    const lat30Oak = ((mtnEndP.x - oakP.x) * sdOak.x + (mtnEndP.z - oakP.z) * sdOak.z >= 0 ? 1 : -1) * 4.4;
    addSign({ edge: oakOut.id, s: 35, dir: 1 }, lat30Oak, mkBoardMat("30"));
  }

  private syncSwitchVisuals(): void {
    for (const rig of this.switchRigs) {
      const sel = route.switchById(rig.swId).selected;
      if (sel === rig.lastSel) continue;
      rig.lastSel = sel;
      const ang = sel === "through" ? 0.07 : -0.07;
      rig.blade.rotation.y = ang;
      rig.lamp.material = sel === "through" ? this.lampGreenMat : this.lampAmberMat;
    }
  }

  // Buffer stop at the spur dead end: crossbeam + struts facing
  // the arriving train.
  private buildBufferStop(): void {
    const spur = route.edges[route.spurEdge];
    const p = route.posAtEdgeS(route.spurEdge, spur.length, new THREE.Vector3());
    const tan = route.tanAtCanon({ edge: route.spurEdge, s: spur.length }, new THREE.Vector3());
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = Math.atan2(tan.x, tan.z);
    const beamMat = std(0x8a2f26, 0.6, 0.3);
    const darkMat = std(0x2b2f36, 0.7, 0.5);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 0.35), beamMat);
    cross.position.set(0, 0.95, -0.3);
    cross.castShadow = true;
    g.add(cross);
    for (const sx of [-0.85, 0.85]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.15, 0.25), darkMat);
      post.position.set(sx, 0.55, -0.3);
      post.castShadow = true;
      g.add(post);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.9, 0.22), darkMat);
      strut.position.set(sx, 0.6, 0.55);
      strut.rotation.x = 0.75;
      strut.castShadow = true;
      g.add(strut);
    }
    this.group.add(g);
  }

  // Depot shed beside the spur end (Phase 3d, #32 completion): a
  // brick walls box, a pitched-roof prism, a dark door inset on the
  // track-facing wall and a DEPOT sign plane, plus a merged crate
  // stack and barrel cluster at the far gable end (6 meshes total).
  // Placement is derived from the spur itself: anchor 20 m before
  // the buffer, centre offset 24 m along sideAt (the right-hand
  // side of the arriving train, away from the main loop — numeric
  // probe: ~85 m clear of the main curve there), so with a 9 m
  // deep shed the track-facing wall sits ~19.5 m from the spur
  // centreline (>= 15 m clear). Local frame: +Z along the spur
  // tangent toward the buffer, +X toward the track. The whole
  // group gates at 250 m via branchGate like the branch furniture
  // (at the Sunnybrook start viewpoint it is inside 250 m but
  // behind the cab view, so start draw calls are unchanged).
  private buildDepotShed(): void {
    const spur = route.edges[route.spurEdge];
    const anchorLoc: TrainLoc = { edge: route.spurEdge, s: Math.max(0, spur.length - 20), dir: 1 };
    const p = route.posAt(anchorLoc, new THREE.Vector3());
    const tan = route.tanAtCanon(anchorLoc, new THREE.Vector3());
    const side = route.sideAt(anchorLoc, new THREE.Vector3());
    const centre = p.clone().addScaledVector(side, 24);
    const gy = groundAt(centre.x, centre.z).y;
    const g = new THREE.Group();
    g.name = "depotShed";
    g.position.set(centre.x, gy - 1.0, centre.z);
    g.rotation.y = Math.atan2(tan.x, tan.z);
    const W = 9; // depth across (local X, toward track)
    const L = 15; // length along the spur (local Z)
    const wallH = 4.2;
    const walls = new THREE.Mesh(
      new THREE.BoxGeometry(W, wallH, L),
      pbrMaterial("brick_4", { rx: 3, ry: 1.6, withRoughMap: false, rough: 0.92 }),
    );
    walls.position.y = wallH / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    g.add(walls);
    // Pitched roof: closed triangular prism (two slopes + two
    // gables), non-indexed so computeVertexNormals gives flat facets.
    {
      const hw = (W + 1.2) / 2;
      const hl = (L + 1.2) / 2;
      const hh = 2.3;
      const A: [number, number, number] = [-hw, 0, -hl];
      const B: [number, number, number] = [hw, 0, -hl];
      const C: [number, number, number] = [0, hh, -hl];
      const D2: [number, number, number] = [-hw, 0, hl];
      const E: [number, number, number] = [hw, 0, hl];
      const F: [number, number, number] = [0, hh, hl];
      const tris: Array<[number, number, number]> = [
        A, C, F, A, F, D2, // left slope
        B, E, F, B, F, C, // right slope
        A, B, C, // front gable
        E, D2, F, // back gable
      ];
      const pos: number[] = [];
      for (const t of tris) pos.push(t[0], t[1], t[2]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const roofMat = std(0x6e4a3a, 0.9, 0.0);
      roofMat.side = THREE.DoubleSide;
      const roof = new THREE.Mesh(geo, roofMat);
      roof.position.y = wallH;
      roof.castShadow = true;
      roof.receiveShadow = true;
      g.add(roof);
    }
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 3.8), std(0x1c1a17, 0.95, 0.0));
    door.position.set(W / 2 + 0.03, 1.6, 0);
    door.castShadow = true;
    g.add(door);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(5.4, 1.35),
      new THREE.MeshStandardMaterial({ map: signTexture("DEPOT", "#14555a"), roughness: 0.6 }),
    );
    sign.position.set(W / 2 + 0.18, 3.62, 0);
    sign.rotation.y = Math.PI / 2;
    g.add(sign);
    {
      const crateParts: THREE.BufferGeometry[] = [];
      const crateAt = (x: number, y: number, z: number, s: number) => {
        const cg = new THREE.BoxGeometry(s, s, s);
        cg.translate(x, y, z);
        crateParts.push(cg);
      };
      crateAt(1.4, 0.65, L / 2 + 1.7, 1.3);
      crateAt(1.5, 0.55, L / 2 + 3.1, 1.1);
      crateAt(1.45, 1.85, L / 2 + 2.1, 1.1);
      const crates = new THREE.Mesh(mergeGeoParts(crateParts), std(0x8a6a48, 0.9, 0.0));
      crates.castShadow = true;
      crates.receiveShadow = true;
      g.add(crates);
      // Barrels dropped (Phase 3d perf fix): startTrackside geometry
      // budget had exactly one geometry of headroom after the shed.
    }
    this.group.add(g);
    this.branchGate.push({ o: g, x: centre.x, z: centre.z, r: BRANCH_GATE_M });
  }

  private figure(rnd: () => number, beach = false): THREE.Group {
    const g = new THREE.Group();
    const coat = beach
      ? new THREE.Color().setHSL(rnd(), 0.75, 0.52 + rnd() * 0.14)
      : new THREE.Color().setHSL(rnd(), 0.8, 0.55);
    const lift = beach ? 0 : 0.12;
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.21, 0.72, 3, 10),
      new THREE.MeshStandardMaterial({ color: coat, roughness: 0.85 }),
    );
    body.position.y = 0.78 + lift;
    body.castShadow = true;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 14, 12),
      std(new THREE.Color().setHSL(0.08, 0.45, 0.55 + rnd() * 0.2).getHex(), 0.7),
    );
    head.position.y = 1.52 + lift;
    head.castShadow = true;
    g.add(body, head);
    if (!beach) {
      const legGeo = new THREE.BoxGeometry(0.13, 0.42, 0.15);
      const legs = new THREE.Mesh(mergeGeoParts([legGeo.clone().translate(-0.1, 0.21, 0), legGeo.clone().translate(0.1, 0.21, 0)]), std(0x2b3446, 0.85));
      legs.castShadow = true;
      g.add(legs);
    }
    if (rnd() > 0.55) {
      const hat = beach
        ? new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.29, 0.06, 12), std(0xe8d28a, 0.9))
        : new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.14, 12), std(0x33302c, 0.9));
      hat.position.y = (beach ? 1.63 : 1.66) + lift;
      g.add(hat);
    }
    if (beach) {
      // Beach props in hand positions (body capsule sides):
      // a small bucket in the right hand, and most figures also
      // carry a tiny spade (handle + blade) in the left hand.
      const bucket = new THREE.Mesh(
        new THREE.CylinderGeometry(0.1, 0.075, 0.16, 10),
        std(rnd() > 0.5 ? 0xd23b2a : 0x2f6fb8, 0.6),
      );
      bucket.position.set(0.33, 0.68, 0.06);
      bucket.castShadow = true;
      g.add(bucket);
      if (rnd() > 0.3) {
        const spade = new THREE.Group();
        const grip = new THREE.Mesh(
          new THREE.CylinderGeometry(0.018, 0.018, 0.24, 6),
          std(0xd9a441, 0.7),
        );
        grip.rotation.z = 0.5;
        spade.add(grip);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.03), std(0xe85d4a, 0.6));
        blade.position.set(-0.07, -0.16, 0);
        blade.rotation.z = 0.5;
        spade.add(blade);
        fuse(spade);
        spade.position.set(-0.33, 0.72, 0.06);
        g.add(spade);
      }
    }
    fuse(g);
    const sc = 1.05 + rnd() * 0.3;
    g.scale.setScalar(sc);
    return g;
  }

  private frameQuatLoc(loc: TrainLoc, out = new THREE.Quaternion()): THREE.Quaternion {
    const t = route.tanAtCanon(loc, new THREE.Vector3());
    const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), t).normalize();
    const y = new THREE.Vector3().crossVectors(t, x).normalize();
    return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, t));
  }

  // World point at a loc, lateral offset along sideAt (platform
  // side positive), dy above the track point. Lateral stays horizontal so
  // distances to the train are constant on grades.
  private trackPointLoc(loc: TrainLoc, lat: number, dy: number, out = new THREE.Vector3()): THREE.Vector3 {
    const p = route.posAt(loc, out);
    const sd = route.sideAt(loc, this._sd);
    out.set(p.x + sd.x * lat, p.y + dy, p.z + sd.z * lat);
    return out;
  }


  // Station builder: furniture laid out by facing-distance
  // offsets from the station anchor.
  private buildStationLoc(st: StationDef): void {
    const anchorLoc: TrainLoc = { edge: st.at.edge, s: st.at.s, dir: 1 };
    const rnd = mulberry32(1000 + ((((route.edges[st.at.edge].s0 + st.at.s) % route.length) * 10) | 0));
    const g = new THREE.Group();
    const brick = pbrMaterial("brick_4", { rx: 3, ry: 1.6, withRoughMap: false, rough: 0.92 });
    const fq = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const scratchLoc: TrainLoc = { edge: 0, s: 0, dir: 1 };
    const locAt = (ds: number): TrainLoc => route.locAhead(anchorLoc, ds, scratchLoc);
    // Honour StationDef.side: lat offsets mirror to the platform
    // side (City Central side -1 faces the NE skyline).
    const tp = (l: TrainLoc, lat: number, dy: number, out = new THREE.Vector3()): THREE.Vector3 =>
      this.trackPointLoc(l, lat * st.side, dy, out);
    const segGeo = (ds: number, lat: number, dy: number, w: number, h: number, len: number): THREE.BufferGeometry => {
      const l = locAt(ds);
      this.frameQuatLoc(l, fq);
      m4.compose(tp(l, lat, dy, new THREE.Vector3()), fq, one);
      const geo = new THREE.BoxGeometry(w, h, len);
      geo.applyMatrix4(m4);
      return geo;
    };
    const platParts: THREE.BufferGeometry[] = [];
    const edgeParts: THREE.BufferGeometry[] = [];
    for (let ds = 44; ds >= -108; ds -= 4) {
      platParts.push(segGeo(ds, 3.6, 0.49, 3.4, 1.18, 4.15));
      edgeParts.push(segGeo(ds, 2.06, 1.11, 0.3, 0.05, 4.15));
    }
    const platform = new THREE.Mesh(mergeGeoParts(platParts), pbrMaterial("concrete", { rx: 6, ry: 1 }));
    platform.receiveShadow = true; platform.castShadow = true;
    g.add(platform);
    g.add(new THREE.Mesh(mergeGeoParts(edgeParts), std(0xe8b33a, 0.7)));
    if (st === route.stations[2]) {
      // City apron: dark asphalt under the platform, so the towers
      // meet hardstanding instead of bare grass facets.
      const l = locAt(-16);
      this.frameQuatLoc(l, fq);
      m4.compose(tp(l, 2, 0.1, new THREE.Vector3()), fq, one);
      const geo = new THREE.PlaneGeometry(18, 52);
      geo.rotateX(-Math.PI / 2);
      geo.applyMatrix4(m4);
      g.add(new THREE.Mesh(geo, std(0x3d4249, 0.95)));
    }
    const roofMat = std(0x4c5560, 0.6, 0.3);
    this.wetMaterials.push(roofMat);
    const roofParts: THREE.BufferGeometry[] = [];
    for (let ds = 10; ds >= -74; ds -= 8) {
      roofParts.push(segGeo(ds, 4.15, 3.55, 3.8, 0.14, 8.2));
    }
    const roof = new THREE.Mesh(mergeGeoParts(roofParts), roofMat);
    roof.castShadow = true;
    g.add(roof);
    {
      const colParts: THREE.BufferGeometry[] = [];
      const lampParts: THREE.BufferGeometry[] = [];
      for (let ds = 10; ds >= -74; ds -= 14) {
        const cp = tp(locAt(ds), 5.05, 2.33, new THREE.Vector3());
        const cg = new THREE.CylinderGeometry(0.09, 0.09, 2.5, 8);
        cg.translate(cp.x, cp.y, cp.z);
        colParts.push(cg);
        const lp = tp(locAt(ds), 5.05, 3.32, new THREE.Vector3());
        const lg = new THREE.SphereGeometry(0.16, 10, 8);
        lg.translate(lp.x, lp.y, lp.z);
        lampParts.push(lg);
      }
      const cols = new THREE.Mesh(mergeGeoParts(colParts), std(0x39414a, 0.5, 0.6));
      cols.castShadow = true;
      g.add(cols);
      const slMat = new THREE.MeshStandardMaterial({ color: 0xfff3d0, emissive: 0xffca7a, emissiveIntensity: 0.7 });
      this.todLamps.push([slMat, 0.7]);
      g.add(new THREE.Mesh(mergeGeoParts(lampParts), slMat));
    }
    const signMat = new THREE.MeshStandardMaterial({ map: signTexture(st.name, st.color), roughness: 0.6 });
    const signParts: THREE.BufferGeometry[] = [];
    for (const ds of [-14, -58]) {
      const sign = new THREE.Object3D();
      sign.position.copy(tp(locAt(ds), 2.1, 2.9));
      const lookT = tp(locAt(ds), -4, 2.9, new THREE.Vector3());
      sign.lookAt(lookT.x, lookT.y, lookT.z);
      const back = new THREE.Object3D();
      back.position.copy(tp(locAt(ds), 4.35, 2.9));
      const lookB = tp(locAt(ds), 10, 2.9, new THREE.Vector3());
      back.lookAt(lookB.x, lookB.y, lookB.z);
      for (const o of [sign, back]) {
        o.updateMatrix();
        signParts.push(new THREE.PlaneGeometry(7.5, 1.15).applyMatrix4(o.matrix));
      }
    }
    g.add(new THREE.Mesh(mergeGeoParts(signParts), signMat));
    {
      const bGrp = new THREE.Group();
      bGrp.position.copy(tp(locAt(-40), 9.3, 1.8));
      bGrp.quaternion.copy(this.frameQuatLoc(locAt(-40), new THREE.Quaternion()));
      const building = new THREE.Mesh(new RoundedBoxGeometry(4.5, 4.2, 10, 2, 0.08), brick);
      building.castShadow = true; building.receiveShadow = true;
      bGrp.add(building);
      const broof = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 3.4, 1.7, 4, 1), pbrMaterial("clay_roof_tiles", { rx: 4, ry: 2 }));
      broof.rotation.y = Math.PI / 4;
      broof.scale.set(1, 1, 1.9);
      broof.position.set(0, 2.9, 0);
      broof.castShadow = true;
      bGrp.add(broof);
      g.add(bGrp);
    }
    {
      const benchParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 5; i++) {
        benchParts.push(segGeo(-64 + i * 13, 4.7, 1.5, 0.55, 0.12, 2.2));
      }
      const benches = new THREE.Mesh(mergeGeoParts(benchParts), std(0x5a4632, 0.85));
      benches.castShadow = true;
      g.add(benches);
    }
    {
      const fenceMat = std(0x5a4632, 0.9);
      const fenceParts: THREE.BufferGeometry[] = [];
      for (let ds = 44; ds >= -106; ds -= 3) {
        const pp = this.trackPointLoc(locAt(ds), 5.85, 1.5, new THREE.Vector3());
        const post = new THREE.BoxGeometry(0.09, 1.15, 0.09);
        post.translate(pp.x, pp.y, pp.z);
        fenceParts.push(post);
      }
      for (let ds = 41; ds >= -103; ds -= 6) {
        fenceParts.push(segGeo(ds, 5.85, 1.45, 0.05, 0.09, 6.1));
        fenceParts.push(segGeo(ds, 5.85, 1.85, 0.05, 0.09, 6.1));
      }
      const fence = new THREE.Mesh(mergeGeoParts(fenceParts), fenceMat);
      fence.castShadow = true;
      g.add(fence);
    }
    const sigGroup = new THREE.Group();
    sigGroup.position.copy(tp(locAt(52), -2.7, 0));
    sigGroup.quaternion.copy(this.frameQuatLoc(locAt(52), new THREE.Quaternion()));
    const sigPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.9, 8), std(0x8a9099, 0.5, 0.7));
    sigPole.position.y = 1.95;
    sigPole.castShadow = true;
    sigGroup.add(sigPole);
    const sigHead = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.0, 0.3), std(0x14171a, 0.6, 0.3));
    sigHead.position.y = 3.45;
    sigHead.castShadow = true;
    sigGroup.add(sigHead);
    const mkLamp = (y: number, color: number) => {
      const m = new THREE.MeshStandardMaterial({ color: 0x20181a, emissive: color, emissiveIntensity: 0.08, roughness: 0.4 });
      const lampMesh = new THREE.Mesh(new THREE.CircleGeometry(0.115, 18), m);
      lampMesh.position.set(0, y, -0.16);
      lampMesh.rotation.y = Math.PI;
      sigGroup.add(lampMesh);
      return m;
    };
    const sigGreenMat = mkLamp(3.68, 0x2aff66);
    const sigRedMat = mkLamp(3.24, 0xff2a1a);
    fuse(sigGroup);
    g.add(sigGroup);
    fuse(g, [roofMat]);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.3, 40),
      new THREE.MeshBasicMaterial({ color: 0x7fe388, transparent: true, opacity: 0.0, side: THREE.DoubleSide }),
    );
    ring.position.copy(tp(anchorLoc, 3.55, 1.12));
    ring.quaternion.copy(this.frameQuatLoc(anchorLoc, new THREE.Quaternion()))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
    g.add(ring);
    const waiting: THREE.Group[] = [];
    const nWait = 4 + ((rnd() * 4) | 0);
    for (let i = 0; i < nWait; i++) {
      const fig = this.figure(rnd, st.name === "Pier Head");
      const dsPos = -46 + rnd() * 44;
      const l = locAt(dsPos);
      fig.position.copy(tp(l, 2.7 + rnd() * 2.1, 1.08));
      const sdW = route.sideAt(l);
      fig.rotation.y = Math.atan2(-sdW.x, -sdW.z);
      fig.userData.loc = { ...l };
      fig.userData.baseY = fig.position.y;
      g.add(fig);
      waiting.push(fig);
    }
    this.group.add(g);
    this.stations.push({ at: st.at, group: g, ring, waiting, anims: [], sigRed: sigRedMat, sigGreen: sigGreenMat });
  }

  serveStation(idx: number, trainLoc: TrainLoc): { boarded: number; alighted: number } {
    const rig = this.stations[idx];
    const sideSign = route.stations[idx].side;
    const doorLocs: TrainLoc[] = [];
    for (const off of [0, -21, -42, -63]) for (const dz of [-5.4, 5.4]) doorLocs.push(route.locAhead(trainLoc, off + dz));
    let boarded = 0;
    for (const fig of rig.waiting) {
      const fsLoc = fig.userData.loc as Anchor;
      let best = doorLocs[0];
      let bd = Infinity;
      for (const dl of doorLocs) { const d = Math.abs(route.signedDistTo(dl, fsLoc)); if (d < bd) { bd = d; best = dl; } }
      rig.anims.push({
        fig, from: fig.position.clone(),
        to: this.trackPointLoc(best, 1.98 * sideSign, 1.08, new THREE.Vector3()),
        t: 0, dur: 2.2 + this.rnd() * 1.4, mode: "board", active: true,
      });
      boarded++;
    }
    rig.waiting = [];
    const nAlight = 3 + ((this.rnd() * 4) | 0);
    for (let i = 0; i < nAlight; i++) {
      const fig = this.figure(this.rnd, route.stations[idx].name === "Pier Head");
      const dl = doorLocs[(this.rnd() * doorLocs.length) | 0];
      fig.position.copy(this.trackPointLoc(dl, 1.98 * sideSign, 1.08));
      fig.userData.baseY = fig.position.y;
      rig.group.add(fig);
      rig.anims.push({
        fig, from: fig.position.clone(),
        to: this.trackPointLoc(route.locAhead(dl, -6 + this.rnd() * 12, this._doorLoc), (3.4 + this.rnd() * 1.6) * sideSign, 1.08, new THREE.Vector3()),
        t: 0, dur: 2.5 + this.rnd() * 1.5, mode: "alight", active: true,
      });
    }
    return { boarded, alighted: nAlight };
  }

  // Paper confetti ahead of the windscreen (seen from the cab) and
  // along the platform (seen from outside). More stars, more paper.
  celebrate(loc: TrainLoc, side: number, stars: number): void {
    if (!this.confetti) {
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      this.confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.24, 0.15), mat, 180);
      this.confetti.frustumCulled = false;
      const hues = [0xf2c230, 0xe5483a, 0x2f9e5b, 0x2f7bd6, 0xf27fb0, 0xffffff];
      const c = new THREE.Color();
      for (let i = 0; i < 180; i++) this.confetti.setColorAt(i, c.setHex(hues[(i >> 2) % hues.length]));
      this.scene.add(this.confetti);
    }
    const from = [[15, 2], [15, -2], [-8, 3.2], [-30, 3.2]].map(([ds, lat]) => this.trackPointLoc(route.locAhead(loc, ds), lat * side, 1.2));
    this.confettiBits = [];
    for (let i = 0; i < stars * 60; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = 0.4 + Math.random() * 2;
      this.confettiBits.push({
        p: from[i % 4].clone(),
        v: new THREE.Vector3(Math.cos(a) * out, 5 + Math.random() * 4.5, Math.sin(a) * out),
        spin: 3 + Math.random() * 8,
      });
    }
    this.confetti.count = this.confettiBits.length;
    this.confettiT = 0;
  }

  private updateConfetti(dt: number): void {
    if (this.confettiT > 5) {
      if (this.confetti) this.confetti.visible = false;
      return;
    }
    this.confettiT += dt;
    this.confetti.visible = true;
    this.passengersAnimating = true;
    const sc = new THREE.Vector3().setScalar(Math.min(1, (5 - this.confettiT) * 1.5));
    this.confettiBits.forEach((b, i) => {
      // Paper: shoots up, then drag holds it to a slow flutter down.
      b.v.y = Math.max(-1.3, b.v.y - 7 * dt);
      b.p.addScaledVector(b.v, dt);
      const t = this.confettiT * b.spin + i;
      e.set(t, t * 0.7, i);
      this.confetti.setMatrixAt(i, m4.compose(b.p, q.setFromEuler(e), sc));
    });
    this.confetti.instanceMatrix.needsUpdate = true;
  }

  resetStations(): void {
    this.confettiT = Infinity;
    for (let i = 0; i < this.stations.length; i++) {
      const rig = this.stations[i];
      for (const fig of rig.waiting) rig.group.remove(fig);
      for (const an of rig.anims) rig.group.remove(an.fig);
      rig.waiting = [];
      rig.anims = [];
      this.respawnWaiting(i);
    }
  }

  respawnWaiting(idx: number): void {
    const rig = this.stations[idx];
    const rnd = mulberry32(5000 + idx * 131 + ((this.rnd() * 100000) | 0));
    const n = 3 + ((rnd() * 4) | 0);
    const anchorLoc: TrainLoc = { edge: rig.at.edge, s: rig.at.s, dir: 1 };
    const locScratch: TrainLoc = { edge: 0, s: 0, dir: 1 };
    for (let i = 0; i < n; i++) {
      const fig = this.figure(rnd, route.stations[idx].name === "Pier Head");
      const dsPos = -46 + rnd() * 44;
      const l = route.locAhead(anchorLoc, dsPos, locScratch);
      fig.position.copy(this.trackPointLoc(l, (2.7 + rnd() * 2.1) * route.stations[idx].side, 1.08));
      const sdW = route.sideAt(l);
      fig.rotation.y = Math.atan2(-sdW.x, -sdW.z);
      fig.userData.loc = { ...l };
      fig.userData.baseY = fig.position.y;
      rig.group.add(fig);
      rig.waiting.push(fig);
    }
  }

  // Tunnel builder, parametrised per span (Phase 3c): route.tunnels
  // [0] is the main tunnel with the original geometry (edge-local
  // sampling on a main edge reduces to the old master-sampling)
  // and stays ungated (hill skyline); [1] reuses the same
  // tube/headwall/hill-shell/lamp/rib build for the mountain
  // bore but is distance-gated at 300 m from the span midpoint
  // (its concrete/brick/glow texture sets would otherwise upload
  // in the start-viewpoint frustum fringe and breach the
  // geometry/texture budgets there; 300 m keeps the whole bore
  // complex on screen well before either portal).
  private buildTunnel(): void {
    this.group.add(this.tunnelGroup);
    for (const span of route.tunnels) this.buildTunnelSpan(span);
  }

  private buildTunnelSpan(span: TunnelSpan): void {
    const s0 = span.s0l;
    const s1 = span.s1l;
    const gateSpan = span.edge === route.mountainEdge;
    const gateMid = route.posAtEdgeS(span.edge, (s0 + s1) / 2, new THREE.Vector3());
    const addTun = (o: THREE.Object3D) => {
      this.tunnelGroup.add(o);
      if (gateSpan) this.branchGate.push({ o, x: gateMid.x, z: gateMid.z, r: 300 });
    };
    // Ribs and lamps only show from inside or at a portal.
    const addInner = (o: THREE.Object3D) => {
      this.tunnelGroup.add(o);
      this.branchGate.push({ o, x: gateMid.x, z: gateMid.z, r: (s1 - s0) / 2 + 200 });
    };
    const edgeLen = route.edges[span.edge].length;
    const pts: THREE.Vector3[] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const sLocal = THREE.MathUtils.clamp(s0 - 1.2 + ((s1 - s0 + 2.4) * i) / steps, 0, edgeLen);
      const p = route.posAtEdgeS(span.edge, sLocal, new THREE.Vector3());
      p.y += 0.1;
      pts.push(p);
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const conc = pbrSet("concrete", 36, 2, true);
    const tubeMat = new THREE.MeshStandardMaterial({
      map: conc.map, normalMap: conc.normalMap, roughnessMap: conc.roughnessMap ?? undefined,
      roughness: 0.95, side: THREE.DoubleSide,
    });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 5.6, 20, false), tubeMat);
    tube.receiveShadow = false;
    addTun(tube);
    {
      const ringParts: THREE.BufferGeometry[] = [];
      for (let sPos = s0 + 8; sPos < s1 - 4; sPos += 11) {
        const pp = route.posAtEdgeS(span.edge, sPos, new THREE.Vector3());
        const tt = route.tanAtCanon({ edge: span.edge, s: sPos }, new THREE.Vector3());
        const ringGeo = new THREE.TorusGeometry(5.56, 0.09, 6, 22, Math.PI);
        const m4 = new THREE.Matrix4().compose(
          new THREE.Vector3(pp.x, pp.y + 0.1, pp.z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(tt.x, tt.z), 0)),
          new THREE.Vector3(1, 1, 1),
        );
        ringGeo.applyMatrix4(m4);
        ringParts.push(ringGeo);
      }
      const rings = new THREE.Mesh(mergeGeoParts(ringParts), std(0x3f454e, 0.95));
      addInner(rings);
    }
    const glowTex = glowTexture();
    const lampParts: THREE.BufferGeometry[] = [];
    for (let s = s0 + 14; s < s1 - 8; s += 25) {
      const loc: TrainLoc = { edge: span.edge, s, dir: 1 };
      const lamp = new THREE.Object3D();
      lamp.position.copy(this.trackPointLoc(loc, -4.3, 3.95, new THREE.Vector3()));
      const tanL = route.tanAtCanon(loc, new THREE.Vector3());
      lamp.rotation.y = Math.atan2(tanL.x, tanL.z) + Math.PI / 2;
      lamp.updateMatrix();
      lampParts.push(new THREE.BoxGeometry(1.5, 0.16, 0.5).applyMatrix4(lamp.matrix));
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xffbe78, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      sp.scale.setScalar(7);
      sp.position.copy(lamp.position);
      addInner(sp);
    }
    addInner(new THREE.Mesh(
      mergeGeoParts(lampParts),
      new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb46b, emissiveIntensity: 2.4 }),
    ));
    // Hill over the bore: a lofted shell following the curve, ending in
    // vertical earth curtains at the portal planes (skipping the bore
    // opening). The heightfield terrain alone cannot form a portal face —
    // it cliffed across the bore, so the train drove into a dirt wall.
    const domeAt = (sPos: number, lat: number): number => {
      const dPortal = Math.min(sPos - s0, s1 - sPos);
      const H = 15 + 11 * smooth(0, 42, dPortal);
      const t = Math.min(1, Math.abs(lat) / 58);
      return H * Math.pow(Math.cos((Math.PI / 2) * t), 0.75);
    };
    const lats = [-70, -58, -48, -39, -31, -24, -18, -13, -9, -6, -3, 0, 3, 6, 9, 13, 18, 24, 31, 39, 48, 58, 70];
    const hillPoint = (sPos: number, lat: number, out: THREE.Vector3): THREE.Vector3 => {
      const p = route.posAtEdgeS(span.edge, sPos, out);
      const sd = route.sideAt({ edge: span.edge, s: sPos });
      const x = p.x + sd.x * lat;
      const z = p.z + sd.z * lat;
      let y = groundAt(x, z).y + domeAt(sPos, lat);
      if (Math.abs(lat) >= 58) y -= 0.35;
      out.set(x, y, z);
      return out;
    };
    {
      const rings = 33;
      const hPos: number[] = [];
      const hUv: number[] = [];
      const hIdx: number[] = [];
      const tmp = new THREE.Vector3();
      for (let i = 0; i < rings; i++) {
        const sPos = s0 + ((s1 - s0) * i) / (rings - 1);
        for (const lat of lats) {
          hillPoint(sPos, lat, tmp);
          hPos.push(tmp.x, tmp.y, tmp.z);
          hUv.push((route.edges[span.edge].s0 + sPos) / 2.2, lat / 2.2);
        }
        if (i > 0) {
          const a = (i - 1) * lats.length;
          const b = i * lats.length;
          for (let j = 0; j < lats.length - 1; j++) hIdx.push(a + j, a + j + 1, b + j, b + j, a + j + 1, b + j + 1);
        }
      }
      const hGeo = new THREE.BufferGeometry();
      hGeo.setAttribute("position", new THREE.Float32BufferAttribute(hPos, 3));
      hGeo.setAttribute("uv", new THREE.Float32BufferAttribute(hUv, 2));
      hGeo.setIndex(hIdx);
      hGeo.computeVertexNormals();
      const nrm = hGeo.attributes.normal as THREE.BufferAttribute;
      const cols = new Float32Array(nrm.count * 3);
      const dirtC = new THREE.Color(0x8f7a58);
      const cc = new THREE.Color();
      for (let i = 0; i < nrm.count; i++) {
        const dirtAmt = THREE.MathUtils.clamp((0.82 - nrm.getY(i)) * 2.4, 0, 0.85);
        cc.setRGB(1, 1, 1).lerp(dirtC, dirtAmt);
        const hv = Math.sin(hPos[i * 3] * 12.9898 + hPos[i * 3 + 2] * 78.233) * 43758.5453;
        const j = 0.93 + (hv - Math.floor(hv)) * 0.12;
        cols[i * 3] = cc.r * j;
        cols[i * 3 + 1] = cc.g * j;
        cols[i * 3 + 2] = cc.b * j;
      }
      hGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      const hillMat = pbrMaterial("grass_ground", { rough: 0.96, color: 0xb5d18f });
      hillMat.vertexColors = true;
      this.wetMaterials.push(hillMat);
      const hill = new THREE.Mesh(hGeo, hillMat);
      hill.castShadow = true;
      hill.receiveShadow = true;
      addTun(hill);
    }
    {
      const curtMat = new THREE.MeshStandardMaterial({ color: 0x8f7a58, roughness: 1, side: THREE.DoubleSide });
      this.wetMaterials.push(curtMat);
      const tmp = new THREE.Vector3();
      for (const sEnd of [s0, s1]) {
        const cPos: number[] = [];
        const cIdx: number[] = [];
        for (const lat of lats) {
          hillPoint(sEnd, lat, tmp);
          cPos.push(tmp.x, tmp.y, tmp.z);
          cPos.push(tmp.x, groundAt(tmp.x, tmp.z).y - 0.5, tmp.z);
        }
        for (let j = 0; j < lats.length - 1; j++) {
          if (Math.abs(lats[j]) < 6 || Math.abs(lats[j + 1]) < 6) continue;
          const a = j * 2;
          const b = a + 2;
          cIdx.push(a, b, a + 1, b, b + 1, a + 1);
        }
        const cGeo = new THREE.BufferGeometry();
        cGeo.setAttribute("position", new THREE.Float32BufferAttribute(cPos, 3));
        cGeo.setIndex(cIdx);
        cGeo.computeVertexNormals();
        const curt = new THREE.Mesh(cGeo, curtMat);
        curt.castShadow = true;
        curt.receiveShadow = true;
        addTun(curt);
      }
    }
    // Portal headwalls: stone face shaped to the hill profile (top edge
    // buried in the shell) with an arched hole the tube passes through.
    const stone = pbrMaterial("brick_4", { rx: 0.85, ry: 0.85, withRoughMap: false, rough: 0.95, color: 0xa8adb3 });
    for (const [sEnd, isEntry] of [[s0, true], [s1, false]] as Array<[number, boolean]>) {
      const endLoc: TrainLoc = { edge: span.edge, s: sEnd, dir: 1 };
      const p = route.posAtEdgeS(span.edge, sEnd, new THREE.Vector3());
      const profAt = (shapeX: number): number => {
        const lat = -shapeX;
        const sd = route.sideAt(endLoc);
        const x = p.x + sd.x * lat;
        const z = p.z + sd.z * lat;
        return groundAt(x, z).y + domeAt(sEnd, lat) - p.y + 1.3;
      };
      const shape = new THREE.Shape();
      shape.moveTo(-20, -2);
      shape.lineTo(-20, profAt(-20));
      for (let sx = -18; sx <= 18; sx += 3) shape.lineTo(sx, profAt(sx));
      shape.lineTo(20, profAt(20));
      shape.lineTo(20, -2);
      shape.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-5.95, -2);
      hole.lineTo(-5.95, 0.1);
      hole.absarc(0, 0.1, 5.95, Math.PI, 0, true);
      hole.lineTo(5.95, -2);
      hole.closePath();
      shape.holes.push(hole);
      const grp = new THREE.Group();
      grp.position.copy(p);
      grp.quaternion.copy(this.frameQuatLoc(endLoc, new THREE.Quaternion()));
      const wall = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 1.8, bevelEnabled: false }), stone);
      wall.position.z = -0.9;
      wall.castShadow = true;
      wall.receiveShadow = true;
      grp.add(wall);
      const plateShape = new THREE.Shape();
      plateShape.moveTo(-6.5, -1.2);
      plateShape.lineTo(-6.5, 0.1);
      plateShape.absarc(0, 0.1, 6.5, Math.PI, 0, true);
      plateShape.lineTo(6.5, -1.2);
      plateShape.closePath();
      const plateHole = new THREE.Path();
      plateHole.moveTo(-5.5, -1.2);
      plateHole.lineTo(-5.5, 0.1);
      plateHole.absarc(0, 0.1, 5.5, Math.PI, 0, true);
      plateHole.lineTo(5.5, -1.2);
      plateHole.closePath();
      plateShape.holes.push(plateHole);
      const plate = new THREE.Mesh(new THREE.ExtrudeGeometry(plateShape, { depth: 0.22, bevelEnabled: false }), stone);
      plate.position.z = isEntry ? -1.12 : 0.9;
      plate.castShadow = true;
      grp.add(plate);
      addTun(grp);
    }
  }

  setTod(i: number, instant = false): void {
    if (!this.sun || !this.hemi) return;
    this._todFrom = this.todSnapshot();
    this._todTo = TODP[i] ?? TODP[0];
    this.todT = instant ? 1 : 0;
    if (instant) this.applyTod(1);
  }

  todActive(): boolean { return this.todT < 1; }

  updateTod(dt: number): void {
    if (this.todT >= 1) return;
    this.todT = Math.min(1, this.todT + dt / 1.5);
    this.applyTod(this.todT);
  }

  private lcTod(c: THREE.Color, a: number, b: number, k: number): void {
    c.lerpColors(this._ta.setHex(a), this._tb.setHex(b), k);
  }

  private todSnapshot(): TodP {
    const phi = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(this.sunDir.y, -1, 1)));
    const th = THREE.MathUtils.radToDeg(Math.atan2(this.sunDir.x, this.sunDir.z));
    const fog = this.scene.fog as THREE.FogExp2 | null;
    const u = this.domeU;
    const uc = (key: string, fallback: number) => (u ? (u[key].value as THREE.Color).getHex() : fallback);
    return [
      this.sun.color.getHex(), this.todSunI, this.todSunWet,
      this.hemi.color.getHex(), this.hemi.groundColor.getHex(), this.todHemiI, this.todHemiWet,
      fog ? fog.color.getHex() : 0xc9e0ef, this.todFogD, this.todFogWet,
      uc("zenith", 0x2f7bd6), uc("horizon", 0xcfe7f7), uc("groundGlow", 0xa9b98a),
      phi, th, this.renderer.toneMappingExposure, this.todEnv, this.todLamp,
    ];
  }

  private applyTod(kRaw: number): void {
    const k = kRaw * kRaw * (3 - 2 * kRaw);
    const f = this._todFrom, t = this._todTo, L = THREE.MathUtils.lerp;
    this.lcTod(this.sun.color, f[0], t[0], k);
    this.lcTod(this.hemi.color, f[3], t[3], k);
    this.lcTod(this.hemi.groundColor, f[4], t[4], k);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) this.lcTod(fog.color, f[7], t[7], k);
    if (this.domeU) {
      this.lcTod(this.domeU.zenith.value as THREE.Color, f[10], t[10], k);
      this.lcTod(this.domeU.horizon.value as THREE.Color, f[11], t[11], k);
      this.lcTod(this.domeU.groundGlow.value as THREE.Color, f[12], t[12], k);
    }
    this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(L(f[13], t[13], k)), THREE.MathUtils.degToRad(L(f[14], t[14], k))).normalize();
    this.todSunI = L(f[1], t[1], k); this.todSunWet = L(f[2], t[2], k);
    this.todHemiI = L(f[5], t[5], k); this.todHemiWet = L(f[6], t[6], k);
    this.todFogD = L(f[8], t[8], k); this.todFogWet = L(f[9], t[9], k);
    this.todEnv = L(f[16], t[16], k);
    this.todLamp = L(f[17], t[17], k);
    for (const [m, b] of this.todLamps) m.emissiveIntensity = b * this.todLamp;
    this.renderer.toneMappingExposure = L(f[15], t[15], k);
    this.sun.position.copy(this._snap).addScaledVector(this.sunDir, 260);
    this.sun.target.position.copy(this._snap);
  }

  setWet(on: boolean): void {
    for (const m of this.wetMaterials) {
      m.roughness = on ? Math.max(0.12, m.roughness * 0.45) : (m === this.wetMaterials[0] ? 0.95 : m.roughness);
    }
    if (!on) for (const m of this.wetMaterials) m.roughness = m.userData.dry ?? m.roughness;
  }

  rememberDry(): void {
    for (const m of this.wetMaterials) m.userData.dry = m.roughness;
  }

  update(dt: number, trainLoc: TrainLoc, targetStation: number, signalGreen = true): void {
    this.time += dt;
    this.updateTod(dt);
    const tp = route.posAt(trainLoc, this._tp);
    hideFar(this.sleepers, 450, tp);
    const mdx = tp.x - this._prevTp.x;
    const mdz = tp.z - this._prevTp.z;
    const trainMoving = mdx * mdx + mdz * mdz > 1e-8;
    this._prevTp.copy(tp);
    for (const g of this.branchGate) {
      const dx = tp.x - g.x;
      const dz = tp.z - g.z;
      const vis = !g.o.userData.done && dx * dx + dz * dz < g.r * g.r;
      if (g.o.visible !== vis) g.o.visible = vis;
    }
    // Postcards spin slowly, only while gate-visible (collected
    // cards are done-hidden and never reach this).
    for (const c of this.cards) if (c.visible) c.rotation.y += dt * 1.2;
    if (this.pierMesh) {
      let nearPier = false;
      for (const pp of this.pierPos) {
        const dx = tp.x - pp.x;
        const dz = tp.z - pp.z;
        if (dx * dx + dz * dz < BRANCH_GATE_M * BRANCH_GATE_M) { nearPier = true; break; }
      }
      if (this.pierMesh.visible !== nearPier) this.pierMesh.visible = nearPier;
    }
    const snapped = this._snap.set(Math.round(tp.x * 2) / 2, tp.y, Math.round(tp.z * 2) / 2);
    this.sun.position.copy(snapped).addScaledVector(this.sunDir, 260);
    this.sun.target.position.copy(snapped);
    const inT = route.inTunnel(trainLoc) ? 1 : 0;
    this.tunnelDark += (inT - this.tunnelDark) * Math.min(1, dt * 3);
    // tunnelGroup (hill, headwalls, tube) stays visible: the hill is part
    // of the skyline from anywhere on the loop and distance-gating it
    // popped the whole mountain in/out.
    this.passengersAnimating = false;
    this.updateConfetti(dt);
    this.syncSwitchVisuals();
    for (let i = 0; i < this.stations.length; i++) {
      const rig = this.stations[i];
      // Station range gate: shortest graph distance either
      // facing. Main-loop rigs use 650 m; off-loop rigs
      // (Eastfield/Pier Head) 400 m, tighter so Pier Head
      // (441 m flipped from Sunnybrook, with its beach figures)
      // stays out of the start trackside frustum while Eastfield
      // (~230 m flipped) is unaffected.
      this._flipLoc.edge = trainLoc.edge;
      this._flipLoc.s = trainLoc.s;
      this._flipLoc.dir = trainLoc.dir === 1 ? -1 : 1;
      const d1 = route.distAlongPath(trainLoc, rig.at, true);
      const d2 = route.distAlongPath(this._flipLoc, rig.at, true);
      const dNear = Math.min(d1, d2);
      const vis = dNear < (route.edges[rig.at.edge].kind === "main" ? 650 : 400);
      if (rig.group.visible !== vis) rig.group.visible = vis;
      if (rig.anims.length > 0) this.passengersAnimating = true;
      rig.sigGreen.emissiveIntensity = signalGreen ? 2.8 * this.todLamp : 0.08;
      rig.sigRed.emissiveIntensity = signalGreen ? 0.08 : 2.8 * this.todLamp;
      const ringMat = rig.ring.material as THREE.MeshBasicMaterial;
      rig.ring.visible = i === targetStation;
      ringMat.opacity = i === targetStation ? 0.55 + 0.4 * Math.sin(this.time * 4) : 0.0;
      const sc = 1 + (i === targetStation ? 0.12 * Math.sin(this.time * 4) : 0);
      rig.ring.scale.set(sc, sc, 1);
      for (let a = rig.anims.length - 1; a >= 0; a--) {
        const an = rig.anims[a];
        if (!an.active) continue;
        an.t += dt;
        const k = Math.min(1, an.t / an.dur);
        an.fig.position.lerpVectors(an.from, an.to, k);
        an.fig.position.y += Math.abs(Math.sin(an.t * 9)) * 0.05;
        const dx = an.to.x - an.from.x;
        const dz = an.to.z - an.from.z;
        if (dx * dx + dz * dz > 0.01) an.fig.rotation.y = Math.atan2(dx, dz);
        if (an.mode === "board" && k > 0.85) an.fig.scale.multiplyScalar(0.9);
        if (k >= 1) {
          an.active = false;
          rig.group.remove(an.fig);
          rig.anims.splice(a, 1);
          if (an.mode === "board") this.onBoard?.();
        }
      }
      const nearTrain = dNear < 90;
      for (let wi = 0; wi < rig.waiting.length; wi++) {
        const fig = rig.waiting[wi];
        fig.position.y = fig.userData.baseY as number;
        if (nearTrain && trainMoving) {
          fig.position.y += Math.abs(Math.sin(this.time * 5 + wi * 1.7)) * 0.13;
          this.passengersAnimating = true;
        }
      }
    }
  }
}
