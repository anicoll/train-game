// Public API inventory of three r188 against the Blood source.
//   node tools/api-status.mjs           write docs/api/ and the README block
//   node tools/api-status.mjs --check   exit 1 when an output is stale
//   node tools/api-status.mjs --prd 013 list what is left for one PRD, exit 1 when something is
//   node tools/api-status.mjs --usage <three.js examples dir>   count the examples again
// A member is done when Blood has it, its parameters have the r188 names and order, and
// api/r188/checked/<prd>.txt names the r188 test that covers it. That file has three kinds of lines:
//   test/math.mjs: Vector3.add Vector3.sub      the test compares these members with r188
//   differs Vector3.foo: reason                 allowed signature difference, with the Blood spelling
//   skip Vector3.bar: reason                    leaves the count and stays visible in the chart.
//                                              A reason that names another PRD waits for it: the member stays open
import ts from 'typescript'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import * as three from 'three'
import * as gpu from 'three/webgpu'
import * as tsl from 'three/tsl'

process.chdir(resolve(dirname(new URL(import.meta.url).pathname), '..'))
const TYPES = 'node_modules/@types/three/'
const USAGE = 'api/r188/usage.json'
const runtime = new Set([three, gpu, tsl].flatMap(Object.keys))
const roots = new Set([three, gpu].flatMap(Object.keys))

export const PRDS = {
  '002': 'Scene graph', '003': 'Renderer', '004': 'glTF and arena', '005': 'Node core', '006': 'Add-ons and audio',
  '012': 'GPU executor', '013': 'Math and curves', '014': 'Geometry', '015': 'Textures', '016': 'Animation',
  '017': 'Cameras, picking, input', '018': 'Materials', '019': 'Lights and shadows', '020': 'Render targets and post',
  '021': 'TSL library', '022': 'Environment', '023': 'Lines, points, helpers'
}

// ---------- scope ----------
// First match wins. A value of null means after v1, a string that starts with ! means out of scope.
const OWNERS = [
  [/WebGL|\/webgl|webgl-fallback|GLSL|shaders\/Shader(Lib|Chunk)|shaders\/Uniforms|RawShaderMaterial|\/ShaderMaterial|UniformsGroup\.d|\/Uniform\.d/, '!WebGL'],
  [/webxr|XRManager|XRRenderTarget/, '!WebXR'],
  [/^src\/(utils|Three\.\w+)\.d|renderers\/(common\/(Backend|InspectorBase|RendererUtils)|webgpu\/(WebGPUBackend|nodes\/))|NodeMaterialObserver|MeshDistanceMaterial/, '!internals'],
  [/PMREM/, '022'],
  [/^examples\/jsm\/(libs|inspector|transpiler|capabilities|postprocessing|shaders)\//, '!tools and WebGL passes'],
  [/^src\/audio\//, '006'],
  [/^src\/animation\//, '016'],
  [/^src\/(math|extras\/(curves|core\/(Curve|CurvePath|Path|Interpolations)))/, '013'],
  [/^src\/(geometries|extras\/)|^src\/core\/(BufferGeometry|BufferAttribute|Instanced|Interleaved|GLBuffer)/, '014'],
  [/^src\/cameras\/|^src\/core\/(Raycaster|Clock|Timer)/, '017'],
  [/^src\/core\/RenderTarget/, '020'],
  [/^src\/loaders\/(Audio|BufferGeometry|Object|Material|Animation|nodes\/\w+)Loader/, '006'],
  [/^src\/loaders\/CompressedTextureLoader/, '004'],
  [/^src\/loaders\/DataTextureLoader/, '022'],
  [/^src\/(textures|loaders)\//, '015'],
  [/^src\/scenes\/Fog/, '023'],
  [/^src\/(core|scenes)\//, '002'],
  [/^src\/objects\/(Group|Mesh|InstancedMesh|LOD)\.d/, '002'],
  [/^src\/objects\/(SkinnedMesh|Skeleton|Bone)\.d/, '016'],
  [/^src\/objects\/BatchedMesh/, '014'],
  [/^src\/objects\/ClippingGroup/, '003'],
  [/^src\/(objects|helpers)\//, '023'],
  [/^src\/lights\//, '019'],
  [/^src\/materials\/(Line|Points|Sprite)/, '023'],
  [/^src\/materials\/nodes\/(Line|Points|Sprite)/, '023'],
  [/^src\/materials\//, '018'],
  [/^src\/renderers\/common\/(RenderPipeline|PostProcessing|QuadMesh|CanvasTarget|RenderTarget)/, '020'],
  [/^src\/renderers\/common\/(CubeRenderTarget|BlendMode)/, '020'],
  [/^src\/renderers\/common\/Storage\w*Texture/, '015'],
  [/^src\/renderers\/common\/Lighting/, '019'],
  [/^src\/renderers\//, '003'],
  [/^src\/nodes\//, '021'],
  [/^src\/constants/, '012'],
  [/loaders\/(GLTF|DRACO|KTX2)Loader|utils\/SkeletonUtils/, '004'],
  [/loaders\/(HDR|UltraHDR|EXR|HDRCubeTexture)Loader|environments\/|lights\/RectAreaLight|objects\/Sky/, '022'],
  [/controls\//, '017'],
  [/csm\/|lights\/|lighting\//, '019'],
  [/tsl\/(display|utils)\//, '020'],
  [/tsl\//, '021'],
  [/^examples\/jsm\//, '006'],
  [/^src\//, '003']
]
// TSL functions that the node core itself delivers. The rest of the library is PRD-021.
const CORE_TSL = new Set(('Fn If Loop Break Continue Return Discard Switch select uniform uniformArray attribute varying texture color bool int uint float ' +
  'vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 array struct add sub mul div mod dot cross normalize mix ' +
  'sin cos abs max min pow sqrt clamp uv positionLocal positionGeometry positionWorld positionView normalLocal normalGeometry normalView normalWorld ' +
  'modelWorldMatrix modelViewMatrix cameraProjectionMatrix cameraViewMatrix cameraPosition instanceIndex vertexIndex time output nodeObject nodeProxy property').split(' '))
// An app holds the result of pass() and rtt(), and calls its methods.
const HELD = new Set(['PassNode', 'RTTNode'])
// Blood holds every node kind in Object3D, every material in Material and every light in Light.
const HOLDER = [[/^(Scene|Group|Mesh|InstancedMesh|SkinnedMesh|BatchedMesh|Bone|LOD|EventDispatcher|Camera|PerspectiveCamera|OrthographicCamera|Line|LineSegments|LineLoop|Points|Sprite|Audio|AudioListener|PositionalAudio|\w+Helper|(Ambient|Directional|Hemisphere|Point|Spot|RectArea|Sun|IESSpot|Projector)?Light|LightProbe|LightProbeGrid)$/, 'Object3D'],
  [/^(?!GLTFLoader$)\w+Loader$/, 'Loader'], [/^(?!Texture$)\w*Texture$/, 'Texture'], [/^TubeGeometry$|^InstancedBufferGeometry$/, 'BufferGeometry'],
  [/^(Float16|Instanced|Interleaved)BufferAttribute$/, 'BufferAttribute'], [/^InstancedInterleavedBuffer$/, 'InterleavedBuffer'],
  [/^Mesh\w*Material$/, 'Material'], [/^(Line\w*|Points\w*|Sprite\w*)Material$/, 'Material'], [/^(NodeMaterial|Shadow\w*Material|VolumeNodeMaterial|NodeMaterialInstance)$/, 'Material'], [/^FogExp2$/, 'Fog'], [/^DirectionalLightShadow$/, 'LightShadow'], [/^BoxGeometry$/, 'BufferGeometry'],
  [/^PhysicalLightingModel$/, 'LightingModel'], [/^Renderer$/, 'WebGPURenderer'], [/^((Clipping|Bundle)Group|QuadMesh|SkyMesh|RoomEnvironment)$/, 'Object3D'], [/^CubeRenderTarget$/, 'RenderTarget'], [/^(StorageInstanced|IndirectStorage)BufferAttribute$/, 'StorageBufferAttribute']]
// Members that need a type of a later PRD. They stay open in the list of that PRD.
const MOVED = {
  'Object3D.intersectsFrustum': '017', 'Object3D.raycast': '017', 'Object3D.toJSON': '015',
  'Mesh.getVertexAttribute': '014', 'Mesh.getVertexPosition': '014', 'Mesh.updateMorphTargets': '014',
  'InstancedMesh.boundingSphere': '014', 'InstancedMesh.computeBoundingSphere': '014',
  'InstancedMesh.morphTexture': '015', 'InstancedMesh.previousMorphTexture': '015',
  'Scene.environment': '022', 'Scene.environmentNode': '022', 'Scene.backgroundNode': '022', 'Scene.fog': '023', 'Scene.fogNode': '018',
  // PRD-003 has the draw path. The targets, tone mapping and output of a frame are PRD-020.
  'Renderer.setRenderTarget': '020', 'Renderer.getRenderTarget': '020', 'Renderer.getActiveCubeFace': '020', 'Renderer.getActiveMipmapLevel': '020',
  'Renderer.setOutputRenderTarget': '020', 'Renderer.getOutputRenderTarget': '020', 'Renderer.initRenderTarget': '020',
  'Renderer.readRenderTargetPixelsAsync': '020', 'Renderer.setMRT': '020', 'Renderer.getMRT': '020', 'Renderer.setCanvasTarget': '020',
  'Renderer.getCanvasTarget': '020', 'Renderer.toneMapping': '020', 'Renderer.toneMappingExposure': '020', 'Renderer.currentToneMapping': '020',
  'Renderer.dithering': '020', 'Renderer.currentDithering': '020', 'Renderer.needsFrameBufferTarget': '020', 'Renderer.isOutputTarget': '020',
  'Renderer.currentColorSpace': '020', 'Renderer.currentSamples': '020', 'Renderer.getOutputBufferType': '020',
  'Renderer.initTexture': '015', 'Renderer.initTextureAsync': '015', 'Renderer.copyTextureToTexture': '015',
  // A copy of the frame needs the targets of PRD-020. KTX2Loader is the user of the device features.
  'Renderer.copyFramebufferToTexture': '020', 'Renderer.hasFeature': '004',
  // A storage texture has no use before the nodes that write it.
  'StorageTexture.new': '021', 'StorageTexture.setSize': '021', 'Storage3DTexture.new': '021', 'Storage3DTexture.setSize': '021', 'Storage3DTexture.wrapR': '021',
  'Storage3DTexture.is3DTexture': '021', 'Storage3DTexture.isStorageTexture': '021', 'StorageArrayTexture.new': '021', 'StorageArrayTexture.setSize': '021', 'StorageArrayTexture.isStorageTexture': '021',
  'Renderer.lighting': '019', 'Renderer.logarithmicDepthBuffer': '018', 'Renderer.highPrecision': '018', 'Renderer.contextNode': '018',
  'Renderer.getPMREMGenerator': '022', 'Renderer.getBackgroundBlurGenerator': '022'
}

// A node that replaces a part of a material goes into the shader with the other material nodes, in part b of PRD-018.
const moved = (name, member) => MOVED[name + '.' + member] ??
  (/^(Line|Points|Sprite)\w*Material$/.test(name) && /(Node|^lights)$/.test(member) && !/^is/.test(member) ? '018' : undefined)

// ---------- inventory ----------
function inventory(usage) {
  const files = ['src', 'examples/jsm'].flatMap(d => readdirSync(TYPES + d, { recursive: true })
    .filter(f => f.endsWith('.d.ts')).map(f => TYPES + d + '/' + f)).sort()
  const program = ts.createProgram(files, { noEmit: true, skipLibCheck: true, target: 99, module: 99, moduleResolution: 100,
    lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'], types: [] })
  const checker = program.getTypeChecker()
  const groups = new Map()
  const seen = new Set()
  const hidden = p => p.name.startsWith('_') || p.name.startsWith('#') || (p.declarations ?? []).some(d =>
    ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))
  const fromThree = d => d.getSourceFile().fileName.includes(TYPES)
  function group(name, file, prd, kind) {
    const key = file + '#' + name
    if (!groups.has(key)) groups.set(key, { name, file, prd, kind, members: [], calls: {} })
    return groups.get(key)
  }
  // One list of parameter names for each r188 overload. "?" marks an optional one, "..." a rest one.
  const calls = signatures => signatures.map(s => s.getParameters().map(p => {
    const d = p.valueDeclaration
    if (!d || !ts.isParameter(d)) return p.name
    return (d.dotDotDotToken ? '...' : '') + p.name + (checker.isOptionalParameter(d) ? '?' : '')
  }))
  const callsOf = (symbol, at) => calls(checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(symbol, at)).getCallSignatures())
  for (const file of files) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file))
    if (!module) continue
    for (const entry of checker.getExportsOfModule(module)) {
      const symbol = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry
      const decl = symbol.valueDeclaration
      if (!decl || !fromThree(decl) || entry.name.startsWith('_')) continue
      const rel = decl.getSourceFile().fileName.split(TYPES)[1]
      const name = entry.name === 'default' ? rel.split('/').at(-1).replace('.d.ts', '') : entry.name
      const addon = rel.startsWith('examples/')
      if ((!addon && !(rel.startsWith('src/nodes/') ? runtime : roots).has(name)) || seen.has(rel + '#' + name)) continue
      seen.add(rel + '#' + name)
      let prd = OWNERS.find(([p]) => p.test(rel) || p.test(name))[1]
      const count = addon ? usage.addons[rel.slice(13).replace('.d.ts', '')] ?? [0, 0] : usage.names[name] ?? [0, 0]
      if (!prd.startsWith('!')) {
        // Node classes are internals of the node graph unless an example uses one by name.
        if (rel.startsWith('src/nodes/') && ts.isClassDeclaration(decl) && !count[1]) prd = HELD.has(name) ? '020' : 'later'
        if (addon && count[1] < 3) prd = 'later'
      }
      if (ts.isClassDeclaration(decl)) {
        const g = group(name, rel, prd, 'class')
        // A class in a v1 PRD stays a class even when its file also exports constants under its label.
        if (g.kind !== 'class' && !prd.startsWith('!') && prd !== 'later') { g.kind = 'class'; g.prd = prd }
        g.uses = count
        const type = checker.getDeclaredTypeOfSymbol(symbol)
        const base = decl.heritageClauses?.find(h => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]
        const inherited = new Set(base ? checker.getPropertiesOfType(checker.getTypeAtLocation(base)).map(p => p.name) : [])
        const own = checker.getPropertiesOfType(type).filter(p => !hidden(p) && !inherited.has(p.name) && p.declarations?.some(fromThree))
        const statics = checker.getPropertiesOfType(checker.getTypeOfSymbolAtLocation(symbol, decl))
          .filter(p => p.name !== 'prototype' && !hidden(p) && p.declarations?.some(fromThree) && p.parent === symbol)
        g.members.push('new', ...new Set([...own, ...statics].map(p => p.name)))
        // Static members keep their class spelling. A writable property needs a setter on the holder.
        g.statics = new Set(statics.map(p => p.name))
        g.writable = new Set(own.filter(p => !(p.flags & ts.SymbolFlags.Method) && ((p.declarations ?? []).some(d => ts.isSetAccessor(d)) ||
          !(p.flags & ts.SymbolFlags.Accessor) && !(p.declarations ?? []).some(d => ts.getCombinedModifierFlags(d) & ts.ModifierFlags.Readonly))).map(p => p.name))
        g.calls.new = calls(checker.getTypeOfSymbolAtLocation(symbol, decl).getConstructSignatures())
        for (const p of [...own, ...statics]) if (p.flags & ts.SymbolFlags.Method) g.calls[p.name] = callsOf(p, decl)
      } else if (prd.startsWith('!') || prd === 'later' || addon) {
        const g = group(rel.split('/').at(-1).replace('.d.ts', ''), rel, prd, 'functions')
        g.uses = count
        g.members.push(name)
        ;(g.free ??= new Set).add(name)
        g.calls[name] = callsOf(symbol, decl)
      } else {
        const constant = rel === 'src/constants.d.ts'
        const isTsl = rel.startsWith('src/nodes/') || (name in tsl && !(name in three))
        const owner = isTsl ? (CORE_TSL.has(name) ? '005' : '021') : prd
        const label = constant ? 'Constants' : rel.split('/').at(-1).replace('.d.ts', '')
        const g = group(label + (owner === '005' ? ' (core)' : ''), rel, owner, constant ? 'constants' : 'functions')
        g.uses = [Math.max(g.uses?.[0] ?? 0, count[0]), Math.max(g.uses?.[1] ?? 0, count[1])]
        if (name === 'MathUtils') g.members.push(...Object.keys(three.MathUtils))
        else { g.members.push(name); (g.free ??= new Set).add(name) }
        if (!constant && name !== 'MathUtils') g.calls[name] = callsOf(symbol, decl)
      }
    }
  }
  return [...groups.values()].flatMap(g => {
    const members = [...new Set(g.members)].sort(), owner = m => moved(g.name, m) ?? g.prd
    return [...new Set([g.prd, ...members.map(owner)])].map(prd => ({ ...g, prd, members: members.filter(m => owner(m) === prd) }))
  })
}

// ---------- Blood source ----------
function blood() {
  const has = new Map()
  for (const f of readdirSync('src', { recursive: true }).filter(f => f.endsWith('.blood'))) {
    const text = readFileSync('src/' + f, 'utf8')
    // The value is the receiver type and parameter names, or null for a field or constant.
    for (const m of text.matchAll(/^(?:@\w+(?:\(\w+\))? )*pub fn (?:r#)?([\w.]+)(?:<[^>]*>)?\(([^\n]*)/gm)) {
      let depth = 0, end = 0
      for (; end < m[2].length && !(depth === 0 && m[2][end] === ')'); end++) depth += '([{'.includes(m[2][end]) ? 1 : ')]}'.includes(m[2][end]) ? -1 : 0
      const params = [...m[2].slice(0, end).matchAll(/(?:^|, *)(?:mut |move )*(\w+) *:/g)].map(p => p[1])
      const receiver = m[2].match(/^(?:mut |move )*\w+ *: *(\w+)/)?.[1]
      has.set(m[1], { receiver, params })
    }
    for (const m of text.matchAll(/^pub const (\w+)/gm)) has.set(m[1], null)
    for (const m of text.matchAll(/^pub struct (\w+)(?:<[^>]*>)? \{(.*\}$|[\s\S]*?^\})/gm)) {
      has.set(m[1], null)
      for (const line of m[2].split('\n'))
        if (!/^\s*(priv|\/\/)/.test(line)) for (const p of line.matchAll(/(?:^|,)\s*(?:pub )?(\w+)\s*:/g)) if (!has.has(m[1] + '.' + p[1])) has.set(m[1] + '.' + p[1], null)
    }
  }
  return has
}
// Blood reserves the method names copy and clone. tools/lower accepts them in an app.
const RENAMED = { copy: 'copyFrom', clone: 'duplicate' }
// The name of the Blood function or field, or undefined.
function find(g, member, has) {
  // A function that the file of a class exports, such as bloom() of BloomNode.js.
  if (g.kind === 'class' && g.free?.has(member)) return has.has(member) ? member : undefined
  // A property or a method of an r188 node class is one of the Blood node handle.
  if (g.kind !== 'class') return [member, 'MathUtils.' + member, g.name + '.' + member, 'Node.' + member].find(n => has.has(n))
  const holders = HOLDER.filter(([p]) => p.test(g.name)).map(([, t]) => t)
  if (member === 'new') return has.has(g.name + '.new') ? g.name + '.new' : has.has(g.name) && !holders.length ? g.name : undefined
  const names = t => [t + '.' + member, t + '.' + RENAMED[member]]
  // An r188 static member stays as it is, as does a class with no holder.
  if (g.statics?.has(member)) return [g.name, ...holders].flatMap(names).find(n => has.has(n))
  if (!holders.length) return names(g.name).find(n => has.has(n))
  // A member of a class with a holder counts only when the holder has it as a method,
  // and for a writable property also its setter.
  const setter = t => t + '.set' + member[0].toUpperCase() + member.slice(1)
  for (const t of holders) {
    // Renderer stores public properties directly in the app's WebGPURenderer value.
    if (t === 'WebGPURenderer' && !g.calls[member] && has.get(t + '.' + member) === null) return t + '.' + member
    const name = names(t).find(n => has.get(n)?.receiver === t)
    if (!name) continue
    if (!g.writable?.has(member) || has.get(setter(t))?.receiver === t) return name
  }
  return undefined
}
const present = (g, member, has) => find(g, member, has) !== undefined
// Null when the Blood parameters equal one r188 overload by name and order. Blood keeps the receiver first.
function drift(g, member, has) {
  const wanted = (g.calls[member] ?? []).filter(c => !c.some(p => p.startsWith('...')))
  const name = find(g, member, has), mine = has.get(name)?.params
  if (!wanted.length || !mine) return null
  const method = member !== 'new' && g.kind !== 'class' && (name === g.name + '.' + member || name === 'Node.' + member)
  const own = method || g.kind === 'class' && member !== 'new' && !g.free?.has(member) && !three[g.name]?.[member] && !gpu[g.name]?.[member] ? mine.slice(1) : mine
  const plain = wanted.map(c => c.map(p => p.replace('?', '')))
  if (plain.some(c => c.join() === own.join())) return null
  return `${name}(${own.join(', ')}) is ${wanted.map(c => `(${c.join(', ')})`).join(' or ')} in r188`
}

function states(groups, has) {
  const checked = new Map()
  const problems = []
  // Two files can export one function name. "NodeUtils.hash" then names the one of that file.
  const known = new Map(groups.flatMap(g => g.members.flatMap(m => [[g.name + '.' + m, g], ...g.kind === 'class' ? [] : [[m, g]]])))
  const different = new Map(), skipped = new Map(), sources = new Map()
  const dir = 'api/r188/checked/'
  // The text of a test and of the Blood program in its folder. A listed member must occur there.
  const source = test => {
    if (!sources.has(test)) {
      const app = test.replace(/\.mjs$/, '')
      sources.set(test, readFileSync(test, 'utf8') + (existsSync(app) ? readdirSync(app, { recursive: true })
        .filter(f => /\.(blood|mjs|html)$/.test(f)).map(f => readFileSync(app + '/' + f, 'utf8')).join('\n') : ''))
    }
    return sources.get(test)
  }
  const files = readdirSync(dir).filter(f => f.endsWith('.txt')).sort()
    .map(f => [f, readFileSync(dir + f, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#'))])
  for (const [f, lines] of files) for (const line of lines) {
    const m = line.match(/^(differs|skip) (\S+):\s+(\S.*)$/)
    if (!m) continue
    if (!known.has(m[2])) problems.push(`${f}: r188 has no ${m[2]}`)
    else (m[1] === 'skip' ? skipped : different).set(m[2], m[3])
  }
  // A skip that names another PRD waits for it, so the member stays open. "as name" repeats the reason of a neighbor.
  const reason = (id, depth = 0) => {
    const text = skipped.get(id) ?? '', name = text.match(/^as (\w+)\b/)?.[1]
    const next = name && [id.split('.')[0] + '.' + name, name].find(n => n !== id && skipped.has(n))
    return next && depth < 5 ? reason(next, depth + 1) : text
  }
  // So does one that names a limit of today, or the work of another lane.
  const waiting = [...skipped.keys()].filter(id => /PRD-0\d\d|\byet\b|\bpart [a-e]\b|\b(this|another) lane\b/.test(reason(id)) && !/^PRD-0\d\d non-goal/.test(reason(id)))
  for (const id of waiting) { different.set(id, 'waits: ' + reason(id)); skipped.delete(id) }
  for (const [f, lines] of files) for (const line of lines) {
    if (/^(differs|skip) /.test(line)) { if (!/:\s+\S/.test(line)) problems.push(`${f}: no reason in "${line}"`); continue }
    const [test, rest] = line.split(/:\s+/)
    if (!existsSync(test) || !rest) { problems.push(`${f}: bad line "${line}"`); continue }
    for (const id of rest.trim().split(/\s+/)) {
      const g = known.get(id), member = id.split('.').at(-1)
      if (!g) problems.push(`${f}: r188 has no ${id}`)
      else if (!present(g, member, has)) problems.push(`${f}: Blood has no ${id}`)
      else {
        const change = drift(g, member, has)
        if (change && !different.has(id)) problems.push(`${f}: ${change}. Match it, or add "differs ${id}: reason"`)
        const word = member === 'new' ? g.name : member
        if (!new RegExp(`\\b${word}\\b`).test(source(test))) problems.push(`${f}: ${test} does not use ${id}`)
        checked.set(id, test)
      }
    }
  }
  if (problems.length) throw Error(problems.join('\n'))
  for (const g of groups) {
    g.cells = g.members.map(m => {
      const id = g.kind === 'class' ? g.name + '.' + m : m
      const left = skipped.get(g.name + '.' + m) ?? skipped.get(id)
      const state = left !== undefined ? 'skipped' : checked.has(id) ? 'done' : present(g, m, has) ? 'partial' : 'missing'
      return { m, id, state, note: left ?? different.get(id) ?? '', call: g.calls[m]?.length ? `(${g.calls[m].at(-1).join(', ')})` : '' }
    })
  }
}

// ---------- treemap ----------
// Squarified treemap (Bruls et al.), from ThreeNative scripts/unreal-port-status.ts.
function squarify(items, value, r) {
  const queue = items.map(item => ({ item, v: value(item) })).sort((a, b) => b.v - a.v)
  const out = []
  let { x0, y0 } = r
  const { x1, y1 } = r
  let rest = queue.reduce((a, q) => a + q.v, 0)
  const worst = (row, side, scale) => {
    const vs = row.map(q => q.v * scale)
    const s = vs.reduce((a, v) => a + v, 0)
    return Math.max(side * side * Math.max(...vs) / (s * s), s * s / (side * side * Math.min(...vs)))
  }
  while (queue.length) {
    const w = x1 - x0, h = y1 - y0, scale = rest > 0 ? w * h / rest : 0, side = Math.min(w, h)
    const row = queue.splice(0, 1)
    while (queue[0] && worst([...row, queue[0]], side, scale) <= worst(row, side, scale)) row.push(queue.shift())
    const sum = row.reduce((a, q) => a + q.v, 0)
    const thick = side > 0 && scale > 0 ? sum * scale / side : 0
    let off = 0
    for (const q of row) {
      const len = sum > 0 ? q.v / sum * side : 0
      out.push({ item: q.item, rect: w >= h ? { x0, y0: y0 + off, x1: x0 + thick, y1: y0 + off + len }
        : { x0: x0 + off, y0, x1: x0 + off + len, y1: y0 + thick } })
      off += len
    }
    if (w >= h) x0 += thick
    else y0 += thick
    rest -= sum
  }
  return out
}
const COLOR = { done: '#2ea043', partial: '#d29922', missing: '#6e7681', skipped: '#30363d' }
const xml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const fit = (s, px, size) => { const n = Math.floor(px / (size * 0.58)); return n < 3 ? '' : s.length <= n ? s : s.slice(0, n - 1) + '…' }
const num = v => +v.toFixed(1)
const count = (groups, state) => groups.reduce((a, g) => a + g.cells.filter(c => c.state === state).length, 0)
const live = groups => groups.reduce((a, g) => a + g.cells.length, 0) - count(groups, 'skipped')
const percent = (n, d) => d ? (Math.floor(n / d * 1000) / 10).toFixed(1) : '0.0'

function box(g, r, out) {
  const w = r.x1 - r.x0, h = r.y1 - r.y0
  out.push(`<rect x="${num(r.x0)}" y="${num(r.y0)}" width="${num(w)}" height="${num(h)}" fill="#0d1117"/>`)
  const n = g.cells.length
  const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * w / h))))
  const rows = Math.ceil(n / cols)
  // One path per state keeps the file small. Cells fill row by row, done first.
  const order = ['done', 'partial', 'missing', 'skipped']
  const paths = {}
  const cells = [...g.cells].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))
  cells.forEach((c, i) => {
    const row = Math.floor(i / cols), inRow = row === rows - 1 ? n - cols * (rows - 1) : cols
    const cw = (w - 1) / inRow, ch = (h - 1) / rows
    const x = r.x0 + 1 + (i % cols) * cw, y = r.y0 + 1 + row * ch
    paths[c.state] = (paths[c.state] ?? '') + `M${num(x)} ${num(y)}h${num(Math.max(0.6, cw - 0.8))}v${num(Math.max(0.6, ch - 0.8))}h${num(-Math.max(0.6, cw - 0.8))}z`
  })
  const done = g.cells.filter(c => c.state === 'done').length
  out.push(`<g><title>${xml(`${g.name}: ${done} of ${n} checked, used by ${g.uses?.[1] ?? 0} WebGPU examples`)}</title>` +
    Object.entries(paths).map(([s, d]) => `<path d="${d}" fill="${COLOR[s]}"/>`).join('') + '</g>')
  const label = h > 12 ? fit(g.name, w - 4, 9.5) : ''
  if (label) out.push(`<text x="${num(r.x0 + 3)}" y="${num(r.y0 + 10)}" class="l">${xml(label)}</text>`)
}
function map(groups, areas, rect, out) {
  const size = g => Math.max(g.cells.length, 2)
  const sum = gs => gs.reduce((a, g) => a + size(g), 0)
  const list = areas.map(([name, test]) => ({ name, groups: groups.filter(test) })).filter(a => a.groups.length)
  for (const { item: a, rect: r } of squarify(list, x => sum(x.groups) + 12, rect)) {
    const head = fit(`${a.name} ${percent(count(a.groups, 'done'), live(a.groups))}%`, r.x1 - r.x0 - 6, 11)
    if (head) out.push(`<text x="${num(r.x0 + 3)}" y="${num(r.y0 + 12)}" class="a">${xml(head)}</text>`)
    for (const { item: g, rect: b } of squarify(a.groups, size, { x0: r.x0 + 2, y0: r.y0 + 16, x1: r.x1 - 2, y1: r.y1 - 2 })) box(g, b, out)
  }
}
function svg(v1, later) {
  const W = 1200, H = 1010, out = []
  const title = (y, name, gs) => out.push(`<text x="8" y="${y}" class="h">${name}: ${percent(count(gs, 'done'), live(gs))}% (${count(gs, 'done')}/${live(gs)})</text>`)
  title(24, 'three.js r188 API in Blood, v1', v1)
  let x = 8
  for (const [s, t] of [['done', 'checked against r188'], ['partial', 'in Blood, not checked'], ['missing', 'missing'], ['skipped', 'skipped with a reason']]) {
    const text = `${t} ${count(v1, s)}`
    out.push(`<rect x="${x}" y="36" width="11" height="11" fill="${COLOR[s]}"/><text x="${x + 16}" y="46" class="g">${text}</text>`)
    x += 34 + text.length * 6.6
  }
  map(v1, Object.entries(PRDS).map(([id, name]) => [name, g => g.prd === id]), { x0: 6, y0: 56, x1: W - 6, y1: 780 }, out)
  title(806, 'After v1', later)
  map(later, [['Node classes', g => g.file.startsWith('src/')], ['Add-ons', g => !g.file.startsWith('src/')]], { x0: 6, y0: 814, x1: W - 6, y1: H - 6 }, out)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">
<style>.h{fill:#f0f6fc;font-size:17px}.g{fill:#c9d1d9;font-size:12px}.a{fill:#f0f6fc;font-size:11px;font-weight:600}.l{fill:#fff;font-size:9.5px;paint-order:stroke;stroke:#0d1117;stroke-width:2.5px}</style>
<rect width="${W}" height="${H}" fill="#161b22"/>
${out.join('\n')}
</svg>
`
}

// ---------- documents ----------
const MARK = { done: '[x]', partial: '[~]', missing: '[ ]', skipped: '[-]' }
function workList(id, groups, tests) {
  const own = groups.filter(g => g.prd === id).sort((a, b) => (b.uses?.[1] ?? 0) - (a.uses?.[1] ?? 0) || (b.uses?.[0] ?? 0) - (a.uses?.[0] ?? 0) || a.name.localeCompare(b.name))
  const lines = [`# PRD-${id} work list · ${PRDS[id]}`, '',
    `Generated by \`node tools/api-status.mjs\`. Do not edit. **${count(own, 'done')} of ${live(own)} members checked against r188**, ${count(own, 'partial')} in Blood but not checked.`, '',
    'Most used first. `[x]` checked, `[~]` in Blood but not checked, `[ ]` missing, `[-]` skipped. Uses count the official r188 examples: WebGPU, then all. `?` marks an optional argument: read its default in the r188 source.', '']
  for (const g of own) {
    const source = 'node_modules/three/' + g.file.replace('.d.ts', '.js')
    const test = tests[g.file.replace('.d.ts', '')]
    lines.push(`## ${g.name}`, '', `${count([g], 'done')}/${live([g])} · uses ${g.uses?.[1] ?? 0} / ${g.uses?.[0] ?? 0} · \`${source}\`${test ? ` · upstream test \`${test}\`` : ''}`, '',
      g.cells.map(c => `${MARK[c.state]} ${c.m}${c.call}${c.note ? ` (${c.note})` : ''}`).join(' · '), '')
  }
  return lines.join('\n')
}
// Every written exception: a member that is not in Blood, and a call that is not spelled as in r188.
function differences(v1) {
  const cells = v1.flatMap(g => g.cells.filter(c => c.note).map(c => ({ ...c, prd: g.prd })))
  const text = s => s.replace(/\|/g, '\\|')
  const table = list => Object.entries(PRDS).flatMap(([id, name]) => {
    const own = list.filter(c => c.prd === id).sort((a, b) => a.id < b.id ? -1 : 1)
    return own.length ? [`### ${name} (${own.length})`, '', '| r188 | In Blood |', '|---|---|', ...own.map(c => `| \`${text(c.id)}\` | ${text(c.note)} |`), ''] : []
  })
  const skipped = cells.filter(c => c.state === 'skipped'), other = cells.filter(c => c.state !== 'skipped')
  return ['# Differences from three.js r188', '',
    'Generated by `node tools/api-status.mjs` from `api/r188/checked/`. Do not edit.', '',
    `${other.length} members have another spelling in Blood, and ${skipped.length} members are left out. All other checked members have the r188 names and the r188 argument order.`, '',
    '`copy` and `clone` are `copyFrom` and `duplicate` inside the library, because Blood reserves the names. An app can write the r188 names.', '',
    '## Another spelling', '', ...table(other), '## Left out', '', ...table(skipped)].join('\n')
}
function readme(v1, later, out, usage) {
  const names = new Map()
  for (const g of [...v1, ...later, ...out]) {
    // The members of a class can be in more than one PRD. One group has the constructor.
    // A class counts as ported once its constructor is checked. One that an app does not construct needs a checked static member.
    if (g.kind === 'class') names.set(g.name, names.get(g.name) || (g.cells ?? []).some(c => c.state === 'done' && (c.m === 'new' || g.statics.has(c.m))))
    // A file of a class can export functions too, such as pass() of PassNode.js.
    for (const c of g.cells ?? []) if (g.kind !== 'class' || g.free?.has(c.m)) names.set(c.m, names.get(c.m) || c.state === 'done')
  }
  // An example imports MathUtils as one name.
  names.set('MathUtils', v1.filter(g => g.name === 'MathUtils').every(g => g.cells.every(c => c.state === 'done' || c.state === 'skipped')))
  // A page with a Blood port proves its names, so a name that is missing here is a fault of this count.
  // These stay open, and a port writes a uniform instead: reference() reads a JavaScript property by its name, and a page
  // makes its own subclass of Node with an update of a NodeUpdateType.
  const unlike = ['reference', 'Node', 'NodeUpdateType']
  for (const f of readdirSync('test/official').filter(f => f.endsWith('.html'))) {
    const text = readFileSync('test/official/' + f, 'utf8')
    // Its picture test also covers the add-ons that are not in the v1 list.
    for (const n of pageAddons(text)) names.set(n, true)
    const open = pageNames(text).filter(n => !unlike.includes(n) && !names.get(n))
    if (open.length) throw Error(`test/official/${f} has a port, but these names count as missing: ${open.join(' ')}`)
  }
  const core = usage.webgpu.map(list => list.length > 0 && list.every(n => names.get(n)))
  const ready = core.filter(Boolean).length, whole = core.filter((ok, i) => ok && usage.webgpuAddons[i].every(n => names.get(n))).length
  return `<!-- api-status:start (generated by \`node tools/api-status.mjs\`, do not edit) -->
**${percent(count(v1, 'done'), live(v1))}% of the v1 API is checked against r188** (${count(v1, 'done')} of ${live(v1)} members). ${count(v1, 'partial')} more exist in Blood without a check. ${ready} of ${usage.webgpu.length} official WebGPU examples use only ported names of three, and ${whole} of them also use only ported add-ons.

[![Status of the three.js r188 API port to Blood](docs/api/status.svg)](ROADMAP-v1.md)

One box is one class, one cell is one public member. Green cells have an r188 comparison test. The [roadmap](ROADMAP-v1.md) gives the order, and [docs/api](docs/api/) lists the work for each PRD. [Differences](docs/api/differences.md) lists each exception with its reason.
<!-- api-status:end -->`
}

// The names of three that a page uses.
function pageNames(page) {
  const used = new Set([...page.matchAll(/\bTHREE\.(\w+)/g)].map(m => m[1]))
  for (const m of page.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]three(?:\/(?:webgpu|tsl))?['"]/g))
    for (const x of m[1].split(',')) used.add(x.trim().split(/\s/)[0])
  return [...used].filter(n => runtime.has(n)).sort()
}
// The add-on names that a page uses, without its panels and its WebGPU check.
function pageAddons(page) {
  return [...page.matchAll(/import\s+([^;'"]+?)\s+from\s*['"]three\/addons\/(?!libs\/|inspector\/|capabilities\/)([^'"]+?)(?:\.js)?['"]/g)].flatMap(([, list, file]) => list.startsWith('{')
    ? list.replace(/[{}]/g, '').split(',').map(x => x.trim().split(/\s/)[0]).filter(Boolean) : [file.split('/').at(-1)]).sort()
}
function countUsage(dir) {
  const names = {}, addons = {}, webgpu = [], webgpuAddons = []
  const bump = (o, k, w) => { o[k] ??= [0, 0]; o[k][0]++; if (w) o[k][1]++ }
  for (const f of readdirSync(dir).filter(f => f.endsWith('.html')).sort()) {
    const s = readFileSync(dir + '/' + f, 'utf8'), w = f.startsWith('webgpu_')
    const mine = pageNames(s)
    for (const n of mine) bump(names, n, w)
    if (w) { webgpu.push(mine); webgpuAddons.push(pageAddons(s)) }
    for (const a of new Set([...s.matchAll(/['"]three\/addons\/([^'"]+?)(?:\.js)?['"]/g)].map(m => m[1]))) bump(addons, a, w)
  }
  const sorted = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1))
  // Upstream unit tests, by source file.
  const root = resolve(dir, '../test/unit/src'), tests = {}
  if (existsSync(root)) for (const f of readdirSync(root, { recursive: true }).filter(f => f.endsWith('.tests.js')).sort())
    tests['src/' + f.replace('.tests.js', '')] = 'test/unit/src/' + f
  return { names: sorted(names), addons: sorted(addons), tests, webgpu, webgpuAddons }
}

// ---------- run ----------
const args = process.argv.slice(2)
if (args[0] === '--usage') writeFileSync(USAGE, JSON.stringify(countUsage(args[1])).replace(/("(?:names|addons|tests|webgpu|webgpuAddons)":)/g, '\n$1') + '\n')
const usage = JSON.parse(readFileSync(USAGE, 'utf8'))
const groups = inventory(usage)
const inScope = groups.filter(g => !g.prd.startsWith('!'))
states(inScope, blood())
const v1 = inScope.filter(g => g.prd !== 'later'), later = inScope.filter(g => g.prd === 'later'), out = groups.filter(g => g.prd.startsWith('!'))
for (const g of v1) if (!PRDS[g.prd]) throw Error('No PRD for ' + g.file + ' ' + g.name)

if (args[0] === '--prd') {
  const left = v1.filter(g => g.prd === args[1]).flatMap(g => g.cells).filter(c => c.state === 'missing' || c.state === 'partial')
  if (!PRDS[args[1]]) throw Error('No PRD ' + args[1])
  console.log(left.length ? `${left.length} left in PRD-${args[1]}: ${left.map(c => c.id).join(' ')}` : `PRD-${args[1]} is complete`)
  process.exit(left.length ? 1 : 0)
}
const outputs = new Map([['docs/api/status.svg', svg(v1, later)]])
for (const id of Object.keys(PRDS)) if (v1.some(g => g.prd === id)) outputs.set(`docs/api/PRD-${id}.md`, workList(id, v1, usage.tests))
const page = readFileSync('README.md', 'utf8'), block = /<!-- api-status:start[\s\S]*?<!-- api-status:end -->/
if (!block.test(page)) throw Error('README.md has no api-status block')
outputs.set('docs/api/differences.md', differences(v1))
outputs.set('README.md', page.replace(block, () => readme(v1, later, out, usage)))

const stale = [...outputs].filter(([p, text]) => !existsSync(p) || readFileSync(p, 'utf8') !== text).map(([p]) => p)
if (!args.includes('--check')) {
  mkdirSync('docs/api', { recursive: true })
  for (const f of readdirSync('docs/api')) if (/^PRD-.*\.md$/.test(f) && !outputs.has('docs/api/' + f)) rmSync('docs/api/' + f)
  for (const p of stale) writeFileSync(p, outputs.get(p))
}
console.log(`v1 ${count(v1, 'done')}/${live(v1)} checked, ${count(v1, 'partial')} unchecked in Blood; after v1 ${live(later)}; out of scope ${out.reduce((a, g) => a + g.members.length, 0)}`)
for (const [id, name] of Object.entries(PRDS)) { const g = v1.filter(g => g.prd === id); console.log(id, name.padEnd(26), `${count(g, 'done')}/${live(g)}`, `${g.length} groups`) }
if (args.includes('--check') && stale.length) { console.error('Stale: ' + stale.join(', ') + '. Run node tools/api-status.mjs'); process.exit(1) }
