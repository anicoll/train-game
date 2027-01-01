const capacity = 10004

export function submit(words, bytes, generation, count, draw) {
  if (words.length < 4 || words[0] !== 1 || words[1] !== generation ||
      words[2] !== 16 || words[3] !== count * 4 || bytes !== 16 + words[3] ||
      bytes > words.byteLength || count > 10000) throw Error('Invalid frame')
  for (let i = 0; i < count; i++) {
    if (words[i + 4] > 240 + i) throw Error('Invalid position')
  }
  for (let i = 0; i < count; i++) draw(words[i + 4])
}

export async function bridge(module) {
  if (WebAssembly.Module.imports(module).length) throw Error('Unexpected Wasm import')
  const { exports: wasm } = await WebAssembly.instantiate(module)
  wasm.__wasm_call_ctors()
  const seed = new Uint32Array(4)
  crypto.getRandomValues(seed)
  wasm.seed_math(seed[0], seed[1], seed[2], seed[3])
  const app = wasm.start()
  const input = wasm.blood_alloc(12, 16)
  const output = wasm.blood_alloc(capacity * 4, 16)
  if (!input || !output) throw Error('Frame allocation failed')
  let events, words, generation = 0
  const stats = { calls: 0, inputBytes: 0, views: 0 }
  function refresh() {
    if (events?.buffer === wasm.memory.buffer) return
    events = new Uint32Array(wasm.memory.buffer, input, 3)
    words = new Uint32Array(wasm.memory.buffer, output, capacity)
    stats.views += 2
  }
  return {
    stats, memory: wasm.memory, allocations: wasm.allocations,
    frame(x, count, draw) {
      if (!Number.isInteger(count) || count < 0 || count > 10000 ||
          !Number.isInteger(x) || x < 0 || x > 240) throw Error('Invalid input')
      refresh()
      generation = (generation + 1) >>> 0
      events[0] = generation
      events[1] = count
      events[2] = x
      stats.inputBytes += 12
      stats.calls++
      const bytes = wasm.frame(app, input, 3, output, capacity)
      refresh()
      submit(words, bytes, generation, count, draw)
    }
  }
}
