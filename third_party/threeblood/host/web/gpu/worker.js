// Runs the Blood Wasm app in a worker and packs each frame for the page.
import { open } from './app.js'

// A packet grows when the streams and the data of a frame need more, and keeps that size.
const packets = [0, 1, 2].map(() => new SharedArrayBuffer(8 << 20))
const free = [0, 1, 2]
const READ = 4
// The reads on the way: the buffer and the place in the app by a ticket. The app can free the place when it destroys the
// buffer, and the bytes can arrive after that.
const reads = new Map()
let app, source, ticket = 0

// A packet holds the header, the three streams of src/gpu/stream.blood and the bytes of each write. Its addresses count
// from the start of the packet.
function pack(slot, header) {
  if (source?.buffer !== app.memory.buffer) source = new Uint8Array(app.memory.buffer)
  let bytes = new Uint8Array(packets[slot]), words = new Uint32Array(packets[slot])
  words.set(header)
  let cursor = 64
  const move = (at, count) => {
    const address = words[at]
    if (cursor + count > bytes.length) {
      const old = bytes
      packets[slot] = new SharedArrayBuffer(Math.max(old.length * 2, cursor + count + 3 & ~3))
      bytes = new Uint8Array(packets[slot])
      words = new Uint32Array(packets[slot])
      bytes.set(old.subarray(0, cursor))
    }
    bytes.set(source.subarray(address, address + count), cursor)
    words[at] = cursor
    cursor += (count + 3) & ~3
  }
  for (const at of [7, 10, 13]) move(at, words[at + 2] * 4)
  const start = words[10] >>> 2
  for (let at = start; at < start + words[12];) {
    const code = words[at] & 255, length = words[at] >>> 8
    if (!length) throw Error('Invalid GPU command ' + code)
    if (code === 16) move(at + 3, words[at + 5])
    else if (code === 17) move(at + 9, words[at + 11])
    else if (code === 65) move(at + 1, words[at + 3] * 4)
    else if (code === 39) {
      reads.set(++ticket, [words[at + 1], words[at + 4]])
      words[at + 4] = ticket
    }
    at += length
  }
  const from = words[13] >>> 2, gone = words.subarray(from, from + words[15])
  for (const [key, [id]] of reads) if (gone.includes(id)) reads.delete(key)
}

self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === 'init') {
      app = await open(message.width, message.height, message.close, message.time, message.features)
      postMessage({ type: 'ready', stress: app.stress })
    } else if (message.type === 'return') free.push(message.slot)
    else if (message.type === 'record') app.push(message.kind, message.payload, message.bytes)
    else if (message.type === 'read') {
      const [id, target] = reads.get(message.ticket) ?? []
      if (!reads.delete(message.ticket)) return
      new Uint8Array(app.memory.buffer).set(message.data, target)
      app.push(READ, [id])
    }
    else if (message.type === 'frame') {
      if (message.resized) app.resize(message.width, message.height)
      const header = app.frame(message.time), slot = free.shift()
      if (slot === undefined) throw Error('No free packet buffer')
      pack(slot, header)
      postMessage({ type: 'frame', slot, packet: packets[slot] })
    }
  } catch (error) {
    postMessage({ type: 'error', message: error?.message || String(error) })
  }
}
