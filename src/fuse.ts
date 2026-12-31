import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.08 });

// Merges the plain-coloured meshes sitting directly in `g` into one mesh
// (one draw call), baking each colour into the vertices. Textured, glowing
// and transparent meshes, nested groups and anything in `keep` are left alone.
export function fuse(g: THREE.Object3D, keep: THREE.Material[] = []): void {
  const parts: THREE.BufferGeometry[] = [];
  const used: THREE.Mesh[] = [];
  for (const o of g.children) {
    if (!(o instanceof THREE.Mesh) || o.children.length) continue;
    const m = o.material as THREE.MeshStandardMaterial;
    if (!m.isMeshStandardMaterial || m.map || m.transparent || m.emissive.getHex() || keep.includes(m)) continue;
    o.updateMatrix();
    const geo: THREE.BufferGeometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geo.applyMatrix4(o.matrix);
    const n = geo.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) m.color.toArray(c, i * 3);
    geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
    parts.push(geo);
    used.push(o);
  }
  if (used.length < 2) return;
  const all = new THREE.Mesh(mergeGeometries(parts)!, paint);
  all.castShadow = used.some((o) => o.castShadow);
  g.remove(...used);
  g.add(all);
}
