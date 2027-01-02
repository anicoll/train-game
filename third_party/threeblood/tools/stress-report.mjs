#!/usr/bin/env node
// Writes the stress comparison page from the measured rows.
//   node tools/stress-report.mjs <out.html> [--watch]    --watch writes it again every 10 s
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rowDirs = [join(root, 'docs/performance/rows'),
  join(process.env.THREERUST || join(homedir(), 'projects/threerust'), 'docs/performance/rows')]
const [out, flag] = process.argv.slice(2)
if (!out) throw Error('usage: stress-report.mjs <out.html> [--watch]')

const needed = 3 // valid runs per engine
const gate = [
  { title: 'Native Linux, one thread', note: 'Vulkan, no browser. Each engine does its frame work on one thread.', arms: [['threeblood-native', 'ThreeBlood', 'Blood, 1 thread', 'Vulkan'], ['threerust', 'threerust', 'Rust, 1 thread', 'Vulkan'], ['godot', 'Godot 4.7', 'C++, default: 1 busy thread', 'Vulkan'], ['threenative-native-1t', 'ThreeNative desktop', 'V8 and C++, 1 thread + 1 helper', 'Vulkan']] },
  { title: 'Native Linux, multithread', note: 'Vulkan, no browser. threerust has no multithreaded version yet.', arms: [['threeblood-native-mt', 'ThreeBlood', 'Blood, 2 threads', 'Vulkan'], ['godot-mt', 'Godot 4.7', 'C++, separate render thread', 'Vulkan'], ['threenative-native', 'ThreeNative desktop', 'V8 and C++, multithread', 'Vulkan'], ['threenative-native-redraw', 'ThreeNative, no shadow cache', 'V8 and C++, multithread', 'Vulkan']] },
  { title: 'Browser, one thread', note: 'The same Chromium for every engine', arms: [['threeblood', 'ThreeBlood', 'Wasm, 1 thread', 'WebGPU'], ['r188', 'Three.js r188', 'JavaScript, 1 thread', 'WebGPU'], ['threenative-web-1t', 'ThreeNative web', 'Wasm, 1 thread', 'WebGPU']] },
  { title: 'Browser, multithread', note: 'The same Chromium for every engine. Three.js has no multithreaded version.', arms: [['threeblood-mt', 'ThreeBlood', 'Wasm, 2 threads', 'WebGPU'], ['threenative-web', 'ThreeNative web', 'Wasm, multithread', 'WebGPU'], ['threenative-web-redraw', 'ThreeNative, no shadow cache', 'Wasm, multithread', 'WebGPU']] },
]
// Full stress lab, plain "stress" preset with 8 layers. Copied from threenative-engine docs/stress-loop/ledger.json
// (matchedRuntime and rows 357, 359). "systems" and "extended" rows have more layers and stay out.
const lab = [
  { title: 'Native desktop', rows: [
    { name: 'Godot 4.7', runtime: 'C++', api: 'Vulkan', fps: 274.134, frameP95: 4.583, source: 'PRD-945 reference' },
    { name: 'ThreeNative desktop', runtime: 'V8 and C++, multithread', api: 'Vulkan', fps: 211, frameP95: 6.201, source: 'PRD-945, guarded culling candidate' },
    { name: 'Unreal 5.8.3', runtime: 'C++', api: 'Vulkan', fps: 81.235, frameP95: 13.792, gpuP50: 11.829, source: 'Ledger row 359, 2026-11-11, settings matched to ThreeNative' }] },
  { title: 'Browser', rows: [
    { name: 'ThreeNative web', runtime: 'Wasm, multithread', api: 'WebGPU', fps: 177.95, frameP95: 8.075, source: 'PRD-945' },
    { name: 'Godot 4.7 web', runtime: 'Wasm, multithread', api: 'WebGL 2', fps: 100.849, frameP95: 11.605, source: 'PRD-945 reference' },
    { name: 'Three.js', runtime: 'JavaScript, 1 thread', api: 'WebGPU', fps: 84.15, frameP95: 17.29, gpuP50: 0.73, source: 'Ledger row 357, 2026-11-11, one 4096 shadow map' }] },
]
const metrics = [['fps', 'FPS', 1], ['frameP95', 'Frame p95', -1], ['cpuP50', 'CPU p50', -1], ['gpuP50', 'GPU p50', -1]]

const median = v => { const s = v.filter(Number.isFinite).sort((a, b) => a - b), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : undefined }
const round = (v, digits) => (Math.round(v * 10 ** digits + 1e-6) / 10 ** digits).toFixed(digits)
const html = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
const show = (key, v) => v == null ? '<span class="none">no data</span>' : key === 'fps' ? round(v, 1) : round(v, 2) + ' ms'

function measured() {
  let scenes = {}
  try { scenes = JSON.parse(readFileSync(join(root, 'docs/performance/scene.json'))) } catch {} // no engine checked yet
  const read = dir => !existsSync(dir) ? [] : ( readdirSync(dir).filter(f => f.endsWith('.json'))
    .flatMap(f => { try { return [JSON.parse(readFileSync(join(dir, f)))] } catch { return [] } })) // a row being written
  const [own, other] = rowDirs.map(read)
  return (arm, name, runtime, api) => {
    const valid = [...own, ...other].filter(r => r.arm === arm && r.void === null)
    // Runs of this repo's session win over older runs of threerust's own session.
    const final = rows => rows.filter(r => r.arm === arm && r.void === null && /^\d+$/.test(r.run))
    const numbered = final(own).length ? final(own) : final(other)
    const used = numbered.length ? numbered : valid
    const row = { name, runtime, api, runs: numbered.length, early: used.length && !numbered.length, scene: scenes[arm] }
    if (!used.length) return row
    for (const [key] of metrics) row[key] = median(used.map(r => r[key]))
    const fps = used.map(r => r.fps)
    row.source = (row.early ? 'Early, not final: ' : '') + (used.length > 1 ? `${used.length} runs, FPS ${Math.min(...fps)} to ${Math.max(...fps)}` : '1 run') + `, ${used.at(-1).date}` + (used.at(-1).note ? `, ${used.at(-1).note}` : '')
    return row
  }
}

const pct = v => (Math.floor(v * 1000) / 10).toFixed(1) + '%' // floor: 99.96% is not 100%
function sceneCell(r) {
  if (!r.scene) return '<td>–<small>not checked</small></td>'
  const near = Math.min(r.scene.close ?? 0, r.scene['close, 15 s later'] ?? 1)
  const same = r.scene.far >= 0.99 && near >= 0.98 && r.scene.people >= 0.9, exact = same && near >= 0.99
  return `<td class="${same ? 'best' : 'differs'}">${exact ? '✓ Same' : same ? '✓ Same, shadow edges differ' : '⚠ Same objects, other lighting'}<small>${pct(r.scene.far)} pixels, people ${pct(r.scene.people)}</small></td>`
}

function table(rows, final, checked) {
  const have = rows.filter(r => r.fps !== undefined).sort((a, b) => b.fps - a.fps)
  const waiting = rows.filter(r => r.fps === undefined)
  const best = Object.fromEntries(metrics.map(([k, , sign]) => {
    const values = have.map(r => r[k]).filter(Number.isFinite)
    return [k, values.length > 1 ? (sign > 0 ? Math.max(...values) : Math.min(...values)) : undefined]
  }))
  const compared = have.length > 1
  const badge = final ? '🏆 Winner' : '▲ Leads so far'
  const body = have.map((r, i) => {
    const won = compared && i === 0
    const gap = compared && i ? `<span class="chip lose">▼ ${(100 * (1 - r.fps / have[0].fps)).toFixed(0)}% behind</span>` : ''
    return `<tr class="${won ? 'won' : ''}"><th scope="row"><b>${html(r.name)}</b>${won ? `<span class="chip win">${badge}</span>` : gap}
<small>${html(r.source || '')}</small></th><td>${r.api}<small>${r.runtime}</small></td>${checked ? sceneCell(r) : ''}
<td class="plot" title="${html(r.name)}: ${r.fps.toFixed(1)} FPS"><i class="${r.name === 'ThreeBlood' ? 'us' : ''}" style="width:${(100 * r.fps / have[0].fps).toFixed(1)}%"></i></td>
${metrics.map(([k]) => `<td class="${best[k] !== undefined && r[k] === best[k] ? 'best' : ''}">${best[k] !== undefined && r[k] === best[k] ? '✓ ' : ''}${show(k, r[k])}</td>`).join('')}</tr>`
  }).join('') + waiting.map(r => `<tr class="wait"><th scope="row"><b>${html(r.name)}</b><span class="chip">Waiting for its first run</span></th><td>${r.api}<small>${r.runtime}</small></td>${checked ? sceneCell(r) : ''}<td class="plot"></td>${metrics.map(() => '<td>–</td>').join('')}</tr>`).join('')
  return `<div class="scroll"><table${checked ? ' class="matched"' : ''}><thead><tr><th>Engine</th><th>Runs on</th>${checked ? '<th>Scene against r188</th>' : ''}<th class="plot">FPS bar</th>${metrics.map(([, label, sign]) => `<th>${label}<small>${sign > 0 ? 'higher wins' : 'lower wins'}</small></th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
}

function page() {
  const read = measured()
  const groups = gate.map(g => ({ ...g, rows: g.arms.map(arm => read(...arm)) }))
  const verdicts = groups.map(g => {
    const have = g.rows.filter(r => r.fps !== undefined).sort((a, b) => b.fps - a.fps)
    const final = g.rows.every(r => r.runs >= needed)
    const text = have.length > 1 ? `${have[0].name}` : 'No comparison yet'
    return `<div class="tile"><span>${g.title}</span><strong>${html(text)}</strong><em class="${have.length > 1 ? 'good' : ''}">${have.length > 1 ? (final ? '🏆 Winner' : '▲ Leads so far') + `, ${have[0].fps.toFixed(1)} FPS` : ''}</em><small>${g.rows.filter(r => r.runs >= needed).length} of ${g.rows.length} engines have ${needed} valid runs</small></div>`
  }).join('')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ThreeBlood stress test</title>
<style>
:root{color-scheme:light dark;--bg:#f6f6f6;--card:#fff;--ink:#191919;--soft:#666;--line:#e4e4e4;--us:#257de0;--them:#b4b4b4;--good:#0aac23;--good-ink:#006c10;--good-bg:#e6f6e8;--bad-ink:#b02728;--bad-bg:#fbe9e9}
@media(prefers-color-scheme:dark){:root{--bg:#111;--card:#191919;--ink:#efefef;--soft:#9c9c9c;--line:#303030;--us:#338ced;--them:#6b6b6b;--good-ink:#5fd873;--good-bg:#12301a;--bad-ink:#f39a9a;--bad-bg:#3a1a1b}}
*{box-sizing:border-box}body{margin:0 auto;max-width:1300px;padding:28px 20px 60px;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,sans-serif}
h1{font-size:26px;margin:0}h2{font-size:19px;margin:34px 0 2px}h3{font-size:15px;margin:18px 0 6px}p{margin:4px 0;color:var(--soft);max-width:78ch}
.tiles{display:flex;gap:12px;flex-wrap:wrap;margin:18px 0 0}.tile{flex:1 1 260px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:grid;gap:2px}
.tile strong{font-size:24px}.tile span,.tile small{color:var(--soft)}.tile em{font-style:normal;font-weight:600}.good{color:var(--good-ink)}
.key{display:flex;gap:18px;flex-wrap:wrap;margin:14px 0 0;color:var(--soft)}.key i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}table{border-collapse:collapse;width:100%;min-width:860px}
th,td{padding:10px 12px;border-top:1px solid var(--line);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}thead th{border-top:0;color:var(--soft);font-weight:500;font-size:13px}
th:first-child,th:nth-child(2),td:nth-child(2),.matched th:nth-child(3),.matched td:nth-child(3),.plot{text-align:left}tbody th{font-weight:400}small{display:block;color:var(--soft);font-size:12px;font-weight:400}.plot{width:20%}.matched .plot{width:11%}
.plot i{display:block;height:16px;background:var(--them);border-radius:0 4px 4px 0}.plot i.us{background:var(--us)}
.won{background:var(--good-bg)}.best{color:var(--good-ink);font-weight:650}.differs{color:var(--bad-ink);font-weight:650}.wait,.none{color:var(--soft)}
.chip{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:99px;font-size:12px;border:1px solid var(--line);color:var(--soft)}.win{background:var(--good);border-color:var(--good);color:#fff;font-weight:650}.win{color:#06210a}.lose{background:var(--bad-bg);border-color:transparent;color:var(--bad-ink)}
</style>
<h1>ThreeBlood stress test</h1>
<p>RTX 2080, 1280×720, 4× MSAA. Updated ${execFileSync('date', ['+%F %T']).toString().trim()}. This page reloads every 15 seconds.</p>
<div class="tiles">${verdicts}</div>
<div class="key"><span><i style="background:var(--us)"></i>ThreeBlood</span><span><i style="background:var(--them)"></i>Other engines</span><span><i style="background:var(--good)"></i>Winner, and ✓ best value in a column</span></div>
<h2>Matched scene: the threerust gate</h2>
<p>4,000 trees, 6,000 rocks, 120 houses, 600 props, 120 walking humanoids, one sun with four shadow maps. Values are the median of the valid runs. A winner needs ${needed} valid runs from every engine in the table.</p>
<p>Every ThreeBlood, Three.js and ThreeNative run starts with a picture check against Three.js r188, with a separate check of the humanoids. A run with a different scene is refused. Godot has the same objects and poses, but its lighting and shadow filters differ.</p>
${groups.map(g => `<h3>${g.title}</h3><p>${g.note}</p>${table(g.rows, g.rows.every(r => r.runs >= needed), true)}`).join('')}
<p>ThreeNative saves the shadow maps of static objects and redraws only the parts that changed. The other engines redraw all four maps in each frame. The "no shadow cache" rows show ThreeNative with the same shadow work.</p>
<p>Browser CPU time is the main thread only. Chromium also works in its GPU process, and that time is not in the number.</p>
<h2>Different scene: the full ThreeNative stress lab</h2>
<p>Do not compare these numbers with the tables above. This scene adds 300 physics bodies, 12 fires, 16 local lights, sky and post effects. These are saved results of the plain stress preset, not the extended one, and they come from different days.</p>
${lab.map(g => `<h3>${g.title}</h3>${table(g.rows, true)}`).join('')}
<script>setTimeout(() => location.reload(), 15000)</script></html>`
}

mkdirSync(dirname(resolve(out)), { recursive: true })
const write = () => writeFileSync(out, page())
write()
if (flag === '--watch') setInterval(write, 10000)
