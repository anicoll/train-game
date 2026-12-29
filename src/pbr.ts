import * as THREE from "three";

// CC0 PBR texture sets from Poly Haven (see assets/ATTRIBUTION.md), shipped
// under public/textures/<id>/{diffuse,nor_gl,rough}.jpg at 1k.
const BASE = `${import.meta.env.BASE_URL}textures/`;
const loader = new THREE.TextureLoader();
const whiteCanvas = (() => {
  const c = document.createElement("canvas");
  c.width = 1; c.height = 1;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 1, 1);
  return c;
})();

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture | null;
}

const cache = new Map<string, PbrSet>();

function loadTex(url: string, srgb: boolean, rx: number, ry: number): THREE.Texture {
  const t = loader.load(url, undefined, undefined, () => {
    t.image = whiteCanvas;
    t.needsUpdate = true;
  });
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function pbrSet(id: string, rx = 1, ry = 1, rough = true): PbrSet {
  const key = `${id}|${rx}|${ry}|${rough ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const set: PbrSet = {
    map: loadTex(`${BASE}${id}/diffuse.jpg`, true, rx, ry),
    normalMap: loadTex(`${BASE}${id}/nor_gl.jpg`, false, rx, ry),
    roughnessMap: rough ? loadTex(`${BASE}${id}/rough.jpg`, false, rx, ry) : null,
  };
  cache.set(key, set);
  return set;
}

export function pbrMaterial(
  id: string,
  opts: { rx?: number; ry?: number; rough?: number; color?: number; withRoughMap?: boolean } = {},
): THREE.MeshStandardMaterial {
  const set = pbrSet(id, opts.rx ?? 1, opts.ry ?? 1, opts.withRoughMap ?? true);
  return new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: set.roughnessMap ?? undefined,
    roughness: opts.rough ?? 1.0,
    metalness: 0,
    envMapIntensity: 1.3,
    color: opts.color ?? 0xffffff,
  });
}
