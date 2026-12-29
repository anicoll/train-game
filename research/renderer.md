# Renderer research — near-photographic look on school Chromebooks

Three.js r180 (`package.json`), WebGL2. Current build (`src/main.ts`, `src/world.ts`):
canvas `antialias:true`, DPR capped 1.5, ACES exposure 1.06, PCFSoft 2048² shadow map in a
±90 m box following the train, custom gradient dome + PMREM from that dome, linear
`Fog(0xc7d8e8, 185, 980)`. Terrain 1750 m across, camera far 5200. Colour textures already
use `SRGBColorSpace` (`src/textures.ts:24`) — no change needed there.

## 1. Sky addon + PMREM vs gradient dome

`three/addons/objects/Sky.js` is the Preetham analytic sky (uniform defaults: turbidity 2,
rayleigh 1, mieCoefficient 0.005, mieDirectionalG 0.8, `sunPosition`). The official r180
`webgl_shaders_sky.html` example sets the sun by spherical coordinates —
`phi = degToRad(90 − elevation)`, `theta = degToRad(azimuth)` — with turbidity 10,
rayleigh 3, ACES exposure 0.5.

It beats the dome (`src/world.ts:89`) because the dome's horizon is one fixed colour in all
directions and its sun is `pow(d,700)` (shimmer-prone), while Sky brightens the horizon
toward the sun, falls off physically to the zenith, and yields a PMREM environment that
matches the visible sky — the main driver of realistic metal/glass (§5).

Scale warning: the example uses `sky.scale` 450000 with camera far 2,000,000. Ours is 5200,
so use scale **4000** (the shader normalises direction; scale only needs to fit inside far,
and ±2000 m covers the terrain). Don't raise far instead — near is 0.1, and depth precision
is worth more.

Crisp-midday values, keeping today's sun `(-0.45, 0.62, -0.35)` = elevation ≈47°,
azimuth ≈−128°, but clearing the example's haze: turbidity **6**, rayleigh **2.5**,
mieCoefficient **0.003**, mieDirectionalG **0.8**.

Environment exactly as in the official r180 `webgl_shaders_ocean.html`: Sky into a temp
scene, `pmremGenerator.fromScene(envScene)`, assign `scene.environment`, move Sky back,
dispose the old target. Keep our sigma 0.04. One-off startup cost; sun is static, so
PMREM never re-renders. Sky output is HDR-bright, so compensate: exposure **0.65**,
`scene.environmentIntensity` **0.45**, sun intensity **3.0**, hemisphere 0.85→**0.25**
(PMREM now supplies ambient IBL; full hemisphere would double-light everything flat).

## 2. Shadows on a moving train

Today: 2048² over 180 m ≈ **8.8 cm/texel**, nothing beyond ±90 m from the train, and the
unsnapped following frustum makes edges crawl.

- **Tight follow (phase 1, recommended).** Keep PCFSoft, one 2048² depth pass; shrink the
  ortho box to **±65 m** (≈5.9 cm/texel) on the train and snap the shadow camera to the
  texel grid each frame to stop swimming. Sun at `train + sunDir×260`, near **100**, far
  **460** (today 20/520 wastes depth range). Normal bias 0.6 m detaches contact shadows;
  start at **0.15**, bias **−0.0002**. `shadow.radius` is only consumed by VSM's blur
  materials (`WebGLShadowMap.js`) — under PCFSoft it does nothing.
- **CSM (phase 2).** `three/addons/csm/CSM.js`: cascades default 3, 2048² *per cascade*,
  split mode `'practical'` (default), `lightDirection` = Sky sun, `maxFar` **650**.
  Near cascade ≈3 cm/texel, far cascades carry shadows to the horizon — no ±90 m pop-out.
  Cost is casters rendered into up to three depth maps (each culled to its slice), roughly
  2–3× one depth pass; measure on a Chromebook before committing. CSM supplies its own light.
- **Avoid:** VSM (blur passes plus light bleeding through thin geometry — train, rails),
  and a single 4096² map (4× texels/memory; bandwidth is better spent on CSM/MSAA).

## 3. Fog and atmosphere

Core three offers only linear `Fog` and `FogExp2` (`1 − exp(−(density·depth)²)`,
`FogExp2.js`); there is no height fog. Linear fog ends in a hard 100% wall at 980 m —
terrain edge is ~875 m from centre, so the world visibly ends — and its single colour
can't follow a horizon that brightens toward the sun. Switch to `FogExp2`, colour sampled
from the Sky horizon: **0xbccfe0**, density **0.00065** (≈12% fog at 600 m, ≈35% at
1000 m, ≈70% at the terrain edge — aerial perspective without white-out). Rain: lerp
density to **0.0019**, replacing today's near/far lerp (`src/main.ts:483`).

Height fog (mist pooling low, thinning with altitude) needs either camera-height density
scaling (two lines, approximate) or an `onBeforeCompile` patch to the fog chunk
(per-fragment cost trivial, but custom shader surface on every material). Do the former
now; take the latter only if valley mist becomes a feature.

## 4. Anti-aliasing (WebGL2)

`antialias:true` is hardware MSAA on the default framebuffer ("the default MSAA",
`WebGLRenderer.js`) — no extra passes, cost paid as memory bandwidth. At DPR ≤1.5 on
typical 1366×768 Chromebook panels this is the right primary AA; keep direct rendering.

Catch: canvas MSAA does not carry into `EffectComposer`, whose default targets are
HalfFloat with `samples: 0`. Under a composer, pass
`new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 })`
(samples clamped to `capabilities.maxSamples`, WebGL2 only) to restore hardware AA,
at 4× colour/depth traffic for the buffer pair.

Post alternatives: **FXAA** — one pass, cheapest, but softens textures/signage; needs
sRGB input so it runs *after* `OutputPass` (`OutputPass.js`). **SMAA**
(`SMAAPass.js`, edges+weights+blend targets) — sharper, works in linear space so before
`OutputPass` per its docstring, ≈2–3× FXAA cost, still small. **TAA**
(`TAARenderPass.js`) — its docstring admits "no reprojection… no TRAA": accumulated
jittered frames ghost badly in a fast cab view and need resets on every cab/chase/trackside
cut. **SSAA** renders the scene repeatedly. Verdict: canvas MSAA direct by default;
composer+MSAA4+`OutputPass` if post is adopted, SMAA only for surviving specular shimmer,
FXAA only as low-end toggle, TAA/SSAA never.

## 5. Materials and environment intensity

Key r180 behaviour (`Scene.js`; renderer wiring in `three.module.js`): for materials with
no own `envMap`, the renderer drives `envMapIntensity` from `scene.environmentIntensity`.
Per-material `envMapIntensity` is ignored for scene-environment lighting — tune the scene
value once (§1). To boost one class (glass), set `material.envMap = scene.environment`
explicitly, then its `envMapIntensity` applies.

Metalness is binary in practice (docs: non-metals 0, metals 1). Today's defaults
(`src/train.ts:9` metalness 0.25, livery 0.35) sit in the muddy middle — a big part of the
flat look. Prescription:

- **Paint:** metalness **0**, roughness **0.38**, `MeshPhysicalMaterial` clearcoat **0.7**,
  clearcoatRoughness **0.18** — cheap specular layer on a few train meshes.
- **Bare metal:** metalness **1.0**; rails roughness **0.3** (today 0.92/0.32, close),
  wheels/bogies 0.45.
- **Glass** (today opacity 0.16, roughness 0.06, `src/train.ts:187` — nearly invisible):
  tint **0x7e9db3**, roughness **0.04**, opacity **0.32**, keep `depthWrite:false`, explicit
  envMap at `envMapIntensity 1.6` so windows mirror the sky. Never `transmission` — it
  renders the opaque scene into a target; fake it with opacity.
- Ground/ballast roughness ~0.95 is already physical; brighter PMREM gives correct sky
  ambient with no hemisphere help.

## 6. Post-processing: cheap vs traps

Cheap: exposure/ACES as today; under a composer `OutputPass` is mandatory and last (it
applies renderer tone mapping + sRGB; omitting it washes out or double-darkens).
Vignette: one fullscreen `VignetteShader` pass (`offset`/`darkness`), or free as a CSS
radial-gradient overlay — prefer CSS on Chromebooks. Keep chains ≤3 passes; each is a
fullscreen read+write at DPR 1.5.

Traps: `UnrealBloomPass` (mip-chain blurs; Sky's HDR sun disc blooms across the sky),
`SSAO/SAO/GTAO` and `SSRPass` (screen-space, noisy, expensive integrated; `EffectComposer.js`
steers modern effects to WebGPU), `BokehPass`, `FilmPass` grain (wrong for photography).
None earns its milliseconds here.

## Recipe

```ts
// renderer (src/main.ts)
new THREE.WebGLRenderer({ antialias: true });            // direct render, canvas MSAA
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.65;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// sky + environment (replaces dome in src/world.ts:87)
sky.scale.setScalar(4000);                               // < camera far 5200
turbidity 6, rayleigh 2.5, mieCoefficient 0.003, mieDirectionalG 0.8
sun from elevation 47, azimuth -128 (setFromSphericalCoords(1, phi, theta))
scene.environment = pmrem.fromScene(envScene, 0.04).texture;   // once at startup
scene.environmentIntensity = 0.45;

// lights
sun.intensity 3.0 (0xfff2e0), positioned train + sunDir*260
hemisphere.intensity 0.25

// shadows phase 1: mapSize 2048, ortho ±65 m, near 100, far 460,
//   bias -0.0002, normalBias 0.15, texel-snapped follow
// shadows phase 2 (optional): CSM cascades 3, 2048/cascade, maxFar 650, 'practical'

// fog
new THREE.FogExp2(0xbccfe0, 0.00065);                    // rain -> density 0.0019

// materials: paint metalness 0 / rough 0.38 / clearcoat .7/.18;
//   steel metalness 1 / rough .3 rails, .45 wheels;
//   glass 0x7e9db3, rough .04, opacity .32, envMapIntensity 1.6 (explicit envMap)

// post: none by default. With composer: RT {HalfFloatType, samples:4}
//   -> [SMAA?] -> OutputPass last; vignette via CSS overlay
```

## Perf budget

Stable 30 fps floor on the slowest school hardware, 60 where possible (≤16.7 ms ideal,
≤33 ms worst case) at DPR ≤1.5. Guide: main scene pass ≈6–9 ms GPU, shadow depth ≈2–3 ms
(phase 1) or ≈4–7 ms (CSM — measure), post ≤2 ms (OutputPass ≈0.5 ms, SMAA ≈1–2 ms;
estimates — verify on a real Chromebook). Fallback ladder: DPR 1.5→1.25→1.0, drop
SMAA/composer, CSM→tight-follow, shadow 2048→1024. Never spend budget on bloom, SSAA/
SSAO/SSR, TAA or 4096² shadows.

## Sources opened

r180 local installs: `objects/Sky.js`, `csm/CSM.js`,
`postprocessing/{EffectComposer,OutputPass,SMAAPass,FXAAPass,TAARenderPass}.js`,
`shaders/VignetteShader.js`, `src/scenes/{Scene,Fog,FogExp2}.js`,
`src/renderers/{WebGLRenderer,webgl/WebGLShadowMap}.js`.
Official r180 examples on GitHub: `webgl_shaders_sky.html`, `webgl_shaders_ocean.html`,
`webgl_shadowmap.html`. Build values from `src/main.ts`, `src/world.ts`, `src/train.ts`,
`src/textures.ts`.
